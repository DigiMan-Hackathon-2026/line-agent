locals {
  secrets = {
    pilot_clinic_gemini      = { name = "doredore-personal/clinic-gemini", description = "Doredore private photo verification in Seoul" }
    pilot_drug_gemini        = { name = "doredore-personal/drug-gemini", description = "Doredore private photo verification in Seoul" }
    pilot_clinic_token       = { name = "doredore-personal/clinic-token", description = "Shared token between the local clinic API and the LINE app" }
    production_line          = { name = "doredore-production/line" }
    production_carrier       = { name = "doredore-production/carrier" }
    production_voice         = { name = "doredore-production/voice" }
    production_database      = { name = "doredore-production/database" }
    production_admin_access  = { name = "doredore-production/admin-access", description = "Private Doredore administrator login" }
    production_clinic_token  = { name = "doredore-production/clinic-token", description = "Shared token between the local clinic API and the LINE app" }
    production_drug_mfds     = { name = "doredore-production/drug-mfds", description = "MFDS drug approval information API key for Kusuri" }
    production_monitor_token = { name = "doredore-production/monitor-token" }
  }
}

# The ECS task definitions reference ARNs. Secret versions are managed in Secrets Manager.
resource "aws_secretsmanager_secret" "runtime" {
  for_each = local.secrets

  name        = each.value.name
  description = try(each.value.description, null)
  tags        = startswith(each.key, "pilot_") ? local.pilot_tags : {}

  lifecycle {
    prevent_destroy = true
    # These operation options cannot be read back from Secrets Manager.
    ignore_changes = [force_overwrite_replica_secret, recovery_window_in_days]
  }
}
