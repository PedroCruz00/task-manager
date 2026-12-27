output "url" {
  description = "Dirección pública de la aplicación."
  value       = "https://${azurerm_container_app.main.ingress[0].fqdn}"
}

output "resource_group" {
  description = "Grupo que contiene todo."
  value       = azurerm_resource_group.main.name
}
