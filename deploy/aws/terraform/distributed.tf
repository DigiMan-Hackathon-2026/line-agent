# Production split into three ECS services so each part scales and fails on its own:
#
#   web     LINE webhook: checks the signature and puts events on the SQS FIFO queue.
#   worker  Reads the queue and runs the Ansim agent with the clinic, drug and
#           matching sidecars it needs (and a monitor for its own traces).
#   call    KAT calls: operator (also the admin dashboard) and the voice bridge.
#
# The containers are the ones in tasks/production.json.tftpl, picked and adjusted
# per service here. Workers reach the call service as operator.doredore.internal.

variable "worker_line_image_digest" {
  description = "Optional LINE image digest for a worker-only rollout."
  type        = string
  default     = null

  validation {
    condition     = var.worker_line_image_digest == null || can(regex("^sha256:[0-9a-f]{64}$", var.worker_line_image_digest))
    error_message = "The worker image must be an ECR SHA-256 digest."
  }
}

variable "web_line_image_digest" {
  description = "Optional LINE image digest for the public web task."
  type        = string
  default     = null

  validation {
    condition     = var.web_line_image_digest == null || can(regex("^sha256:[0-9a-f]{64}$", var.web_line_image_digest))
    error_message = "The web image must be an ECR SHA-256 digest."
  }
}

variable "beauty_booking_liff_url" {
  description = "Optional LINE LIFF URL that enables the synthetic beauty booking preview."
  type        = string
  default     = null

  validation {
    condition     = var.beauty_booking_liff_url == null || can(regex("^https://liff\\.line\\.me/[0-9]+-[A-Za-z0-9_-]+/?$", var.beauty_booking_liff_url))
    error_message = "Use the HTTPS LIFF URL from the LINE Developers Console."
  }
}

variable "business_demo_user_sha256" {
  description = "Optional SHA-256 of the LINE user allowed to open the two business demos."
  type        = string
  sensitive   = true
  default     = null

  validation {
    condition     = var.business_demo_user_sha256 == null || can(regex("^[0-9a-f]{64}$", var.business_demo_user_sha256))
    error_message = "The LINE demo fingerprint must be a lowercase SHA-256 hex string."
  }
}

locals {
  production_containers = {
    for container in jsondecode(templatefile("${path.module}/tasks/production.json.tftpl", {
      domain        = aws_cloudfront_distribution.distribution.domain_name
      database_host = aws_db_instance.database.address
      log_group     = aws_cloudwatch_log_group.runtime["production"].name
      images        = local.task_images["production"]
      secret_arns   = { for name, secret in aws_secretsmanager_secret.runtime : name => secret.arn }
    })) : container.name => container
  }

  queue_environment = [{ name = "LINE_EVENT_QUEUE_URL", value = aws_sqs_queue.line_events.url }]
  # Settings that only make sense next to the photo sidecars.
  sidecar_settings = ["ANSIM_KURINIKKU_URL", "ANSIM_KUSURI_URL", "ANSIM_MATCHING_URL", "ANSIM_MONITOR_PORT"]

  line_container = local.production_containers["line"]
  web_line_image = var.web_line_image_digest == null ? local.line_container.image : (
    "${aws_ecr_repository.images["line"].repository_url}@${var.web_line_image_digest}"
  )
  worker_line_image = var.worker_line_image_digest == null ? local.line_container.image : (
    "${aws_ecr_repository.images["line"].repository_url}@${var.worker_line_image_digest}"
  )
  business_demo_environment = var.business_demo_user_sha256 == null ? [] : [
    { name = "ANSIM_CLINIC_DEMO_USER_SHA256", value = var.business_demo_user_sha256 }
  ]
  beauty_booking_environment = var.beauty_booking_liff_url == null ? [] : [
    { name = "ANSIM_BEAUTY_BOOKING_LIFF_URL", value = var.beauty_booking_liff_url }
  ]

  role_containers = {
    web = [merge(
      { for key, value in local.line_container : key => value if key != "dependsOn" },
      {
        image       = local.web_line_image
        environment = concat([for setting in local.line_container.environment : setting if !contains(local.sidecar_settings, setting.name)], local.queue_environment, local.beauty_booking_environment)
      },
    )]
    worker = [
      merge(local.line_container, {
        name         = "worker"
        image        = local.worker_line_image
        portMappings = []
        environment = concat(local.line_container.environment, local.queue_environment, [
          { name = "LINE_EVENT_WORKER", value = "on" },
          { name = "LINE_EVENT_WORKER_CONCURRENCY", value = "4" },
          { name = "ANSIM_CLINIC_CALL_URL", value = "http://operator.${aws_service_discovery_private_dns_namespace.internal.name}:3121" },
        ], local.business_demo_environment, local.beauty_booking_environment)
      }),
      local.production_containers["clinic"],
      merge(local.production_containers["drug"], {
        image = "${aws_ecr_repository.images["drug"].repository_url}@${local.worker_drug_image_digest}"
        secrets = concat(local.production_containers["drug"].secrets, [{
          name      = "MFDS_API_KEY"
          valueFrom = aws_secretsmanager_secret.runtime["production_drug_mfds"].arn
        }])
      }),
      local.production_containers["matching"],
      local.production_containers["monitor"],
    ]
    call = [
      merge(local.production_containers["operator"], {
        environment = [for setting in local.production_containers["operator"].environment : setting if !contains(local.sidecar_settings, setting.name)]
      }),
      local.production_containers["voice"],
    ]
  }

  roles = {
    web    = { cpu = "512", memory = "1024", min = 2, max = 4 }
    worker = { cpu = "1024", memory = "6144", min = 2, max = 6 }
    call   = { cpu = "512", memory = "2048", min = 1, max = 2 }
  }

  role_targets = {
    web  = { line = local.targets.line }
    call = { operator = local.targets.operator, voice = local.targets.voice }
  }
}

# ---- Event queue -------------------------------------------------------------

resource "aws_sqs_queue" "line_events_dead" {
  name                      = "doredore-line-events-dead.fifo"
  fifo_queue                = true
  message_retention_seconds = 345600
  sqs_managed_sse_enabled   = true
}

resource "aws_sqs_queue" "line_events" {
  name                        = "doredore-line-events.fifo"
  fifo_queue                  = true
  content_based_deduplication = false
  # Longer than one photo takes; workers extend it while they are still busy.
  visibility_timeout_seconds = 120
  message_retention_seconds  = 86400
  receive_wait_time_seconds  = 20
  sqs_managed_sse_enabled    = true
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.line_events_dead.arn
    maxReceiveCount     = 3
  })
}

resource "aws_iam_role_policy" "line_events" {
  name = "LineEventQueue"
  role = aws_iam_role.session["production"].name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["sqs:SendMessage", "sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:ChangeMessageVisibility", "sqs:GetQueueAttributes"]
      Resource = aws_sqs_queue.line_events.arn
    }]
  })
}

# ---- Private names between services ------------------------------------------

resource "aws_service_discovery_private_dns_namespace" "internal" {
  name        = "doredore.internal"
  description = "Doredore services inside the VPC"
  vpc         = local.vpc_id
}

resource "aws_service_discovery_service" "operator" {
  name = "operator"

  dns_config {
    namespace_id   = aws_service_discovery_private_dns_namespace.internal.id
    routing_policy = "MULTIVALUE"

    dns_records {
      type = "A"
      ttl  = 10
    }
  }
}

# ---- Services ----------------------------------------------------------------

resource "aws_ecs_task_definition" "role" {
  for_each = local.roles

  family                   = "doredore-${each.key}"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = each.value.cpu
  memory                   = each.value.memory
  execution_role_arn       = aws_iam_role.execution["production"].arn
  task_role_arn            = aws_iam_role.session["production"].arn

  runtime_platform {
    cpu_architecture        = "X86_64"
    operating_system_family = "LINUX"
  }

  lifecycle {
    create_before_destroy = true
  }

  container_definitions = jsonencode([
    for container in local.role_containers[each.key] : merge(local.container_defaults, container, {
      logConfiguration = merge({ secretOptions = [] }, container.logConfiguration, {
        options = merge(container.logConfiguration.options, { "awslogs-stream-prefix" = each.key })
      })
      }, can(container.linuxParameters) ? {
      linuxParameters = merge({ devices = [], tmpfs = [] }, container.linuxParameters)
    } : {})
  ])
}

resource "aws_ecs_service" "role" {
  for_each = local.roles

  name                              = "doredore-${each.key}"
  cluster                           = aws_ecs_cluster.runtime["production"].arn
  task_definition                   = "${aws_ecs_task_definition.role[each.key].family}:${aws_ecs_task_definition.role[each.key].revision}"
  desired_count                     = each.value.min
  launch_type                       = "FARGATE"
  platform_version                  = "LATEST"
  availability_zone_rebalancing     = "ENABLED"
  enable_execute_command            = true
  wait_for_steady_state             = true
  health_check_grace_period_seconds = contains(keys(local.role_targets), each.key) ? 90 : null

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  network_configuration {
    subnets          = local.egress_subnets
    security_groups  = [aws_security_group.service["task_network"].id]
    assign_public_ip = true
  }

  dynamic "load_balancer" {
    for_each = lookup(local.role_targets, each.key, {})

    content {
      target_group_arn = aws_lb_target_group.service[load_balancer.key].arn
      container_name   = load_balancer.key
      container_port   = load_balancer.value.port
    }
  }

  dynamic "service_registries" {
    for_each = each.key == "call" ? [aws_service_discovery_service.operator.arn] : []

    content {
      registry_arn = service_registries.value
    }
  }

  # Autoscaling owns the task count after the first deployment.
  lifecycle {
    ignore_changes = [desired_count]
  }

  depends_on = [aws_iam_role_policy.execution, aws_iam_role_policy.session, aws_iam_role_policy.line_events, aws_lb_listener_rule.service]
}

# ---- Autoscaling -------------------------------------------------------------

resource "aws_appautoscaling_target" "role" {
  for_each = local.roles

  service_namespace  = "ecs"
  resource_id        = "service/${aws_ecs_cluster.runtime["production"].name}/${aws_ecs_service.role[each.key].name}"
  scalable_dimension = "ecs:service:DesiredCount"
  min_capacity       = each.value.min
  max_capacity       = each.value.max
}

resource "aws_appautoscaling_policy" "cpu" {
  for_each = local.roles

  name               = "doredore-${each.key}-cpu"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = aws_appautoscaling_target.role[each.key].service_namespace
  resource_id        = aws_appautoscaling_target.role[each.key].resource_id
  scalable_dimension = aws_appautoscaling_target.role[each.key].scalable_dimension

  target_tracking_scaling_policy_configuration {
    target_value       = 60
    scale_in_cooldown  = 300
    scale_out_cooldown = 60

    predefined_metric_specification {
      predefined_metric_type = "ECSServiceAverageCPUUtilization"
    }
  }
}

# Workers also grow with the queue: about ten waiting events per worker.
resource "aws_appautoscaling_policy" "queue" {
  name               = "doredore-worker-queue"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = aws_appautoscaling_target.role["worker"].service_namespace
  resource_id        = aws_appautoscaling_target.role["worker"].resource_id
  scalable_dimension = aws_appautoscaling_target.role["worker"].scalable_dimension

  target_tracking_scaling_policy_configuration {
    target_value       = 10
    scale_in_cooldown  = 300
    scale_out_cooldown = 60

    customized_metric_specification {
      metric_name = "ApproximateNumberOfMessagesVisible"
      namespace   = "AWS/SQS"
      statistic   = "Average"

      dimensions {
        name  = "QueueName"
        value = aws_sqs_queue.line_events.name
      }
    }
  }
}

output "line_event_queue_url" {
  value = aws_sqs_queue.line_events.url
}
