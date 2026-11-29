locals {
  account_id = "265233844540"
  region     = "ap-northeast-2"
  pilot_tags = { Project = "doredore-personal" }
  environments = {
    production = {
      name           = "doredore-production"
      memory         = "6144"
      execution_role = "doredore-production-ExecutionRole-BO8bGjQkhKjJ"
      session_role   = "doredore-production-SessionRole-2nZuqUmumXuh"
      network        = "task_network"
      # Kept for rollback; doredore-web, -worker and -call (distributed.tf) run production.
      replicas = 0
    }
    pilot = {
      name           = "doredore-personal"
      memory         = "4096"
      execution_role = "doredore-personal-ExecutionRole-HqwPTwdYUmwg"
      session_role   = "doredore-personal-SessionRole-PBmAv7j1VT6V"
      network        = "pilot_network"
      replicas       = 0
    }
  }
  ecs_trust = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ecs-tasks.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
  production_secret_names = ["production_database", "production_line", "production_carrier", "production_voice", "production_monitor_token", "production_admin_access", "production_drug_mfds"]

  # Match the empty collections returned by ECS for existing task revisions.
  container_defaults = merge({ dockerLabels = {} }, {
    for name in [
      "command", "credentialSpecs", "dnsSearchDomains", "dnsServers", "dockerSecurityOptions", "entryPoint",
      "environment", "environmentFiles", "extraHosts", "links", "mountPoints", "portMappings", "secrets",
      "systemControls", "ulimits", "volumesFrom"
    ] : name => []
  })
}

resource "aws_ecs_cluster" "runtime" {
  for_each = local.environments

  name = each.value.name
  tags = each.key == "pilot" ? local.pilot_tags : {}
}

resource "aws_cloudwatch_log_group" "runtime" {
  for_each = local.environments

  name              = "/ecs/${each.value.name}"
  retention_in_days = 7
  tags              = each.key == "pilot" ? local.pilot_tags : {}
}

resource "aws_iam_role" "execution" {
  for_each = local.environments

  name               = each.value.execution_role
  assume_role_policy = local.ecs_trust
  tags               = each.key == "pilot" ? local.pilot_tags : {}
}

resource "aws_iam_role" "session" {
  for_each = local.environments

  name               = each.value.session_role
  assume_role_policy = local.ecs_trust
  tags               = each.key == "pilot" ? local.pilot_tags : {}
}

resource "aws_iam_role_policy" "execution" {
  for_each = local.environments

  name = "PullImagesAndLoadSecrets"
  role = aws_iam_role.execution[each.key].name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat([
      { Effect = "Allow", Action = "ecr:GetAuthorizationToken", Resource = "*" },
      {
        Effect   = "Allow"
        Action   = ["ecr:BatchCheckLayerAvailability", "ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer"]
        Resource = "arn:aws:ecr:${local.region}:${local.account_id}:repository/${local.registry_prefix}/*"
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.runtime[each.key].arn}:*"
      },
      {
        Effect   = "Allow"
        Action   = "secretsmanager:GetSecretValue"
        Resource = [for name in ["${each.key}_clinic_token", "pilot_clinic_gemini", "pilot_drug_gemini"] : aws_secretsmanager_secret.runtime[name].arn]
        }], each.key == "production" ? [{
        Effect   = "Allow"
        Action   = "secretsmanager:GetSecretValue"
        Resource = [for name in local.production_secret_names : aws_secretsmanager_secret.runtime[name].arn]
    }] : [])
  })
}

resource "aws_iam_role_policy" "session" {
  for_each = local.environments

  name = "SessionManagerChannel"
  role = aws_iam_role.session[each.key].name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = [
        "ssmmessages:CreateControlChannel", "ssmmessages:CreateDataChannel",
        "ssmmessages:OpenControlChannel", "ssmmessages:OpenDataChannel"
      ]
      Resource = "*"
    }]
  })
}

resource "aws_ecs_task_definition" "runtime" {
  for_each = local.environments

  family                   = each.value.name
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = "1024"
  memory                   = each.value.memory
  execution_role_arn       = aws_iam_role.execution[each.key].arn
  task_role_arn            = aws_iam_role.session[each.key].arn
  tags                     = each.key == "pilot" ? local.pilot_tags : {}

  runtime_platform {
    cpu_architecture        = "X86_64"
    operating_system_family = "LINUX"
  }

  lifecycle {
    create_before_destroy = true
  }

  container_definitions = jsonencode([
    for container in jsondecode(templatefile("${path.module}/tasks/${each.key}.json.tftpl", {
      domain        = aws_cloudfront_distribution.distribution.domain_name
      database_host = aws_db_instance.database.address
      log_group     = aws_cloudwatch_log_group.runtime[each.key].name
      images        = local.task_images[each.key]
      secret_arns   = { for name, secret in aws_secretsmanager_secret.runtime : name => secret.arn }
      })) : merge(local.container_defaults, container, {
      logConfiguration = merge({ secretOptions = [] }, container.logConfiguration)
      }, can(container.linuxParameters) ? {
      linuxParameters = merge({ devices = [], tmpfs = [] }, container.linuxParameters)
    } : {})
  ])
}

resource "aws_ecs_service" "runtime" {
  for_each = local.environments

  name                              = each.value.name
  cluster                           = aws_ecs_cluster.runtime[each.key].arn
  task_definition                   = "${aws_ecs_task_definition.runtime[each.key].family}:${aws_ecs_task_definition.runtime[each.key].revision}"
  desired_count                     = each.value.replicas
  launch_type                       = "FARGATE"
  platform_version                  = "LATEST"
  availability_zone_rebalancing     = "ENABLED"
  enable_execute_command            = true
  wait_for_steady_state             = each.key == "production" ? true : null
  health_check_grace_period_seconds = each.key == "production" ? 90 : null
  tags                              = each.key == "pilot" ? local.pilot_tags : {}

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  network_configuration {
    subnets          = local.egress_subnets
    security_groups  = [aws_security_group.service[each.value.network].id]
    assign_public_ip = true
  }

  dynamic "load_balancer" {
    for_each = each.key == "production" ? local.targets : {}

    content {
      target_group_arn = aws_lb_target_group.service[load_balancer.key].arn
      container_name   = load_balancer.key
      container_port   = load_balancer.value.port
    }
  }

  depends_on = [aws_iam_role_policy.execution, aws_iam_role_policy.session, aws_lb_listener_rule.service]
}
