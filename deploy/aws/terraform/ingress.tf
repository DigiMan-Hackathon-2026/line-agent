resource "aws_lb" "load_balancer" {
  name                       = "doredo-LoadB-rq972oSh5E6z"
  internal                   = true
  load_balancer_type         = "application"
  subnets                    = [for subnet in aws_subnet.private : subnet.id]
  security_groups            = [aws_security_group.service["load_balancer_network"].id]
  idle_timeout               = 180
  drop_invalid_header_fields = false

  lifecycle {
    prevent_destroy = true
  }
}

locals {
  targets = {
    line = {
      name     = "doredo-LineT-M74SFAYNTDFB"
      port     = 3120
      check    = "/healthz"
      priority = 10
      paths    = ["/api/v1/integrations/line/webhook", "/healthz", "/", "/_next/static/*", "/favicon.ico"]
    }
    operator = {
      name     = "doredo-Opera-ZEM5APG6BUJZ"
      port     = 3121
      check    = "/healthz"
      priority = 20
      paths    = ["/api/v1/integrations/voice/attempts/*/status"]
    }
    voice = {
      name     = "doredo-Voice-BFXGN48XOUEO"
      port     = 18787
      check    = "/health"
      priority = 30
      paths    = ["/kat"]
    }
  }
}

resource "aws_lb_target_group" "service" {
  for_each = local.targets

  name                 = each.value.name
  vpc_id               = local.vpc_id
  port                 = each.value.port
  protocol             = "HTTP"
  target_type          = "ip"
  deregistration_delay = 120

  health_check {
    path                = each.value.check
    healthy_threshold   = 5
    unhealthy_threshold = 2
    timeout             = 5
    interval            = 30
    matcher             = "200"
  }
}

resource "aws_lb_listener" "listener" {
  load_balancer_arn = aws_lb.load_balancer.arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type = "fixed-response"
    fixed_response {
      status_code  = "404"
      content_type = "text/plain"
    }
  }
}

resource "aws_lb_listener_rule" "service" {
  for_each = local.targets

  listener_arn = aws_lb_listener.listener.arn
  priority     = each.value.priority

  action {
    type = "forward"
    forward {
      target_group {
        arn    = aws_lb_target_group.service[each.key].arn
        weight = 1
      }
    }
  }

  condition {
    path_pattern {
      values = each.value.paths
    }
  }
}

# The LIFF masking page, its upload and the masked images it posts into the chat run in the
# LINE app. A separate rule because one path condition takes at most five patterns.
resource "aws_lb_listener_rule" "liff" {
  listener_arn = aws_lb_listener.listener.arn
  priority     = 11

  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.service["line"].arn
  }

  condition {
    path_pattern {
      values = ["/ansim/mask", "/api/v1/integrations/line/liff/*"]
    }
  }
}

resource "aws_cloudfront_vpc_origin" "origin" {
  vpc_origin_endpoint_config {
    arn                    = aws_lb.load_balancer.arn
    http_port              = 80
    https_port             = 443
    name                   = "doredore-production-network"
    origin_protocol_policy = "http-only"

    origin_ssl_protocols {
      items    = ["SSLv3", "TLSv1"]
      quantity = 2
    }
  }
}

resource "aws_cloudfront_distribution" "distribution" {
  comment         = "Doredore LINE and KAT production gateway"
  enabled         = true
  http_version    = "http1.1"
  is_ipv6_enabled = true

  default_cache_behavior {
    allowed_methods          = ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad"
    origin_request_policy_id = "b689b0a8-53d0-40ab-baf2-68738e2966ac"
    target_origin_id         = "internal-app"
    viewer_protocol_policy   = "https-only"
  }

  origin {
    domain_name = aws_lb.load_balancer.dns_name
    origin_id   = "internal-app"

    vpc_origin_config {
      vpc_origin_id       = aws_cloudfront_vpc_origin.origin.id
      origin_read_timeout = 60
    }
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
    minimum_protocol_version       = "TLSv1"
  }

  lifecycle {
    prevent_destroy = true
  }
}
