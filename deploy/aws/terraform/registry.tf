locals {
  registry_prefix = "doredore-personal-images"
  repositories    = toset(["clinic", "drug", "line", "matching", "voice"])
}

resource "aws_ecr_repository" "images" {
  for_each = local.repositories

  name                 = "${local.registry_prefix}/${each.key}"
  image_tag_mutability = "IMMUTABLE"

  lifecycle {
    prevent_destroy = true
  }
}
