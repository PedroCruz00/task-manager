data "azurerm_client_config" "current" {}

resource "random_string" "suffix" {
  length  = 6
  special = false
  upper   = false
}

locals {
  suffix = "${var.name}-${random_string.suffix.result}"
  tags   = { project = "task-manager", managed_by = "terraform" }
}

resource "azurerm_resource_group" "main" {
  name     = "rg-${local.suffix}"
  location = var.location
  tags     = local.tags
}

# --- Contraseña de la base -------------------------------------------------------
# Es efímera: Terraform la genera, la entrega a PostgreSQL y a Key Vault por argumentos
# de solo escritura y la olvida. No queda ni en el plan ni en el estado.

ephemeral "random_password" "db" {
  length  = 32
  special = false # Va dentro de una URL.
}

# --- PostgreSQL ------------------------------------------------------------------

resource "azurerm_postgresql_flexible_server" "main" {
  name                = "psql-${local.suffix}"
  resource_group_name = azurerm_resource_group.main.name
  location            = azurerm_resource_group.main.location

  version    = "16"
  sku_name   = "B_Standard_B1ms" # El más pequeño disponible.
  storage_mb = 32768             # El mínimo.

  administrator_login               = "tasks"
  administrator_password_wo         = ephemeral.random_password.db.result
  administrator_password_wo_version = var.db_password_version

  backup_retention_days         = 7
  public_network_access_enabled = true
  tags                          = local.tags

  lifecycle {
    ignore_changes = [zone] # La elige Azure; sin esto cada plan propondría cambiarla.
  }
}

# 0.0.0.0 significa "servicios de Azure", no "todo internet", pero incluye los de otras
# suscripciones. Es el precio de no pagar una red virtual; quedan TLS y una contraseña
# de 32 caracteres. Está explicado en las limitaciones del README.
resource "azurerm_postgresql_flexible_server_firewall_rule" "azure" {
  name             = "azure-services"
  server_id        = azurerm_postgresql_flexible_server.main.id
  start_ip_address = "0.0.0.0"
  end_ip_address   = "0.0.0.0"
}

resource "azurerm_postgresql_flexible_server_database" "tasks" {
  name      = "tasks"
  server_id = azurerm_postgresql_flexible_server.main.id
}

# --- Secretos --------------------------------------------------------------------

resource "azurerm_key_vault" "main" {
  name                       = "kv-${local.suffix}"
  resource_group_name        = azurerm_resource_group.main.name
  location                   = azurerm_resource_group.main.location
  tenant_id                  = data.azurerm_client_config.current.tenant_id
  sku_name                   = "standard"
  rbac_authorization_enabled = true
  soft_delete_retention_days = 7
  tags                       = local.tags
}

resource "azurerm_user_assigned_identity" "app" {
  name                = "id-${local.suffix}"
  resource_group_name = azurerm_resource_group.main.name
  location            = azurerm_resource_group.main.location
  tags                = local.tags
}

resource "azurerm_role_assignment" "deployer_writes_secrets" {
  scope                = azurerm_key_vault.main.id
  role_definition_name = "Key Vault Secrets Officer"
  principal_id         = data.azurerm_client_config.current.object_id
}

resource "azurerm_role_assignment" "app_reads_secrets" {
  scope                = azurerm_key_vault.main.id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_user_assigned_identity.app.principal_id
}

resource "azurerm_key_vault_secret" "database_url" {
  name         = "database-url"
  key_vault_id = azurerm_key_vault.main.id
  value_wo = format(
    "postgres://%s:%s@%s:5432/%s?sslmode=verify-full",
    azurerm_postgresql_flexible_server.main.administrator_login,
    ephemeral.random_password.db.result,
    azurerm_postgresql_flexible_server.main.fqdn,
    azurerm_postgresql_flexible_server_database.tasks.name,
  )
  value_wo_version = var.db_password_version

  depends_on = [azurerm_role_assignment.deployer_writes_secrets]
}

# --- Aplicación ------------------------------------------------------------------

# Sin Log Analytics, para no pagar ingesta: los registros se ven en directo con
# `az containerapp logs show --follow`, pero no se conservan.
resource "azurerm_container_app_environment" "main" {
  name                = "cae-${local.suffix}"
  resource_group_name = azurerm_resource_group.main.name
  location            = azurerm_resource_group.main.location
  tags                = local.tags
}

resource "azurerm_container_app" "main" {
  name                         = "ca-${local.suffix}"
  resource_group_name          = azurerm_resource_group.main.name
  container_app_environment_id = azurerm_container_app_environment.main.id
  revision_mode                = "Single"
  tags                         = local.tags

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.app.id]
  }

  secret {
    name                = "database-url"
    identity            = azurerm_user_assigned_identity.app.id
    key_vault_secret_id = azurerm_key_vault_secret.database_url.versionless_id
  }

  ingress {
    external_enabled = true
    target_port      = 3000

    traffic_weight {
      latest_revision = true
      percentage      = 100
    }
  }

  template {
    min_replicas = var.min_replicas
    max_replicas = 1

    container {
      name   = "app"
      image  = var.image
      cpu    = 0.25
      memory = "0.5Gi"

      env {
        name        = "DATABASE_URL"
        secret_name = "database-url"
      }
      env {
        name  = "TRUST_PROXY_HOPS"
        value = "1"
      }

      startup_probe {
        transport               = "HTTP"
        port                    = 3000
        path                    = "/health"
        interval_seconds        = 3
        failure_count_threshold = 10
      }
      readiness_probe {
        transport = "HTTP"
        port      = 3000
        path      = "/health"
      }
      # TCP a propósito: /health consulta la base, y reiniciar la aplicación no arregla
      # una base caída.
      liveness_probe {
        transport = "TCP"
        port      = 3000
      }
    }
  }

  depends_on = [
    azurerm_role_assignment.app_reads_secrets,
    azurerm_postgresql_flexible_server_firewall_rule.azure,
  ]
}

# --- Aviso de gasto --------------------------------------------------------------

resource "time_static" "created" {}

resource "azurerm_consumption_budget_resource_group" "main" {
  count             = var.budget_email == "" ? 0 : 1
  name              = "budget-${local.suffix}"
  resource_group_id = azurerm_resource_group.main.id
  amount            = var.monthly_budget
  time_grain        = "Monthly"

  time_period {
    start_date = formatdate("YYYY-MM-01'T'00:00:00'Z'", time_static.created.rfc3339)
  }

  notification {
    operator       = "GreaterThan"
    threshold      = 80
    contact_emails = [var.budget_email]
  }
}
