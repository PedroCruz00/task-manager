variable "subscription_id" {
  description = "Suscripción de Azure donde se crea todo."
  type        = string
}

variable "image" {
  description = "Imagen pública de la aplicación, por ejemplo ghcr.io/usuario/task-manager:sha-abc1234."
  type        = string

  validation {
    condition     = !endswith(var.image, ":latest") && strcontains(var.image, ":")
    error_message = "Usa una etiqueta inmutable (no :latest): si no, no se sabe qué hay desplegado ni se puede volver atrás."
  }
}

variable "location" {
  description = "Región. East US 2 es más barata que West Europe para estos servicios."
  type        = string
  default     = "eastus2"
}

variable "name" {
  description = "Prefijo de los recursos."
  type        = string
  default     = "taskmgr"

  validation {
    condition     = can(regex("^[a-z][a-z0-9]{2,11}$", var.name))
    error_message = "Entre 3 y 12 caracteres: minúsculas y números, empezando por letra."
  }
}

variable "min_replicas" {
  description = "0 = se apaga sin uso (más barato, con arranque en frío). 1 = siempre encendida."
  type        = number
  default     = 0

  validation {
    condition     = contains([0, 1], var.min_replicas)
    error_message = "La aplicación admite una sola réplica: la difusión y la presencia viven en memoria."
  }
}

variable "db_password_version" {
  description = "Súbelo en 1 para generar y aplicar una contraseña nueva de la base."
  type        = number
  default     = 1
}

variable "budget_email" {
  description = "Correo que recibe el aviso de gasto. Vacío = sin aviso."
  type        = string
  default     = ""
}

variable "monthly_budget" {
  description = "Presupuesto mensual del aviso, en la moneda de la suscripción. Avisa, no corta el gasto."
  type        = number
  default     = 25
}
