resource "aws_db_subnet_group" "database_subnets" {
  name        = "doredore-production-network-databasesubnets-q5ablk2mn7k4"
  description = "Private Doredore database subnets"
  subnet_ids  = [for subnet in aws_subnet.private : subnet.id]
}

resource "aws_db_instance" "database" {
  identifier                  = "doredore-production-network-database-ldi4eqweztgf"
  instance_class              = "db.t4g.micro"
  engine                      = "postgres"
  engine_version              = "18.3"
  username                    = "doredore_admin"
  manage_master_user_password = true
  allocated_storage           = 20
  storage_type                = "gp3"
  storage_encrypted           = true
  # A standby in the other private subnet's zone takes over if the primary's zone fails.
  multi_az                    = true
  publicly_accessible         = false
  db_subnet_group_name        = aws_db_subnet_group.database_subnets.name
  vpc_security_group_ids      = [aws_security_group.service["database_network"].id]
  backup_retention_period     = 7
  deletion_protection         = true
  skip_final_snapshot         = true

  lifecycle {
    prevent_destroy = true
    # The imported resource exposes the managed secret, but not these write settings.
    ignore_changes = [apply_immediately, manage_master_user_password]

    postcondition {
      condition     = length(self.master_user_secret) == 1
      error_message = "RDS must manage the master password through Secrets Manager."
    }
  }
}
