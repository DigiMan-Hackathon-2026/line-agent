terraform {
  backend "s3" {
    bucket              = "doredore-tfstate-265233844540-ap-northeast-2"
    key                 = "doredore/terraform.tfstate"
    region              = "ap-northeast-2"
    allowed_account_ids = ["265233844540"]
    encrypt             = true
    use_lockfile        = true
  }
}
