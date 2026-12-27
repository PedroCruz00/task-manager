terraform {
  required_version = ">= 1.11" # Argumentos de solo escritura (write-only).

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 5.16"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.9"
    }
    time = {
      source  = "hashicorp/time"
      version = "~> 0.13"
    }
  }

  # Estado local por defecto. Para trabajar en equipo, crea antes una cuenta de
  # almacenamiento y descomenta esto:
  # backend "azurerm" {
  #   resource_group_name  = "..."
  #   storage_account_name = "..."
  #   container_name       = "tfstate"
  #   key                  = "task-manager.tfstate"
  #   use_azuread_auth     = true
  # }
}

provider "azurerm" {
  subscription_id = var.subscription_id
  features {}
}
