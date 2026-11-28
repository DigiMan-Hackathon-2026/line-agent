locals {
  vpc_id         = "vpc-091d4e4ddec1e37ba"
  egress_subnets = ["subnet-02a928d7d81c0f1c4", "subnet-079004c63f3d5ad00"]
  private_subnets = {
    a = { zone = "ap-northeast-2a", cidr = "172.31.64.0/24" }
    b = { zone = "ap-northeast-2c", cidr = "172.31.65.0/24" }
  }
}

resource "aws_subnet" "private" {
  for_each = local.private_subnets

  vpc_id            = local.vpc_id
  availability_zone = each.value.zone
  cidr_block        = each.value.cidr
}

resource "aws_route_table" "private_routes" {
  vpc_id = local.vpc_id
}

resource "aws_route_table_association" "private" {
  for_each = aws_subnet.private

  subnet_id      = each.value.id
  route_table_id = aws_route_table.private_routes.id
}

resource "aws_security_group" "service" {
  for_each = {
    database_network      = "Doredore PostgreSQL access from application tasks and the migration bastion"
    load_balancer_network = "CloudFront access to the internal Doredore load balancer"
    task_network          = "Doredore application with ingress restricted to the internal load balancer"
    pilot_network         = "Doredore Fargate task with outbound HTTPS and no inbound ports"
  }

  vpc_id      = local.vpc_id
  description = each.value
  name = {
    database_network      = "doredore-production-network-DatabaseNetwork-CIJYxEQ4RvXm"
    load_balancer_network = "doredore-production-network-LoadBalancerNetwork-IROTSHkipQWZ"
    task_network          = "doredore-production-network-TaskNetwork-FUFQ8y3B099f"
    pilot_network         = "doredore-personal-Network-YxmqEAZn8Ax6"
  }[each.key]
  tags = each.key == "pilot_network" ? local.pilot_tags : {}

  lifecycle {
    ignore_changes = [revoke_rules_on_delete]
  }
}

locals {
  ingress = {
    task_network_3120        = { group = "task_network", from = 3120, to = 3121, peer = "load_balancer_network" }
    task_network_18787       = { group = "task_network", from = 18787, to = 18787, peer = "load_balancer_network" }
    database_network_5432    = { group = "database_network", from = 5432, to = 5432, peer = "task_network" }
    load_balancer_network_80 = { group = "load_balancer_network", from = 80, to = 80, prefix_list = "pl-22a6434b" }
    # Queue workers ask the call service (operator) to place clinic calls.
    task_network_3121_self = { group = "task_network", from = 3121, to = 3121, peer = "task_network" }
  }
  egress = {
    load_balancer_network_3120  = { group = "load_balancer_network", from = 3120, to = 3121, peer = "task_network" }
    load_balancer_network_18787 = { group = "load_balancer_network", from = 18787, to = 18787, peer = "task_network" }
    task_network_443            = { group = "task_network", from = 443, to = 443, cidr = "0.0.0.0/0" }
    task_network_3121_self      = { group = "task_network", from = 3121, to = 3121, peer = "task_network" }
    task_network_5432_a         = { group = "task_network", from = 5432, to = 5432, cidr = local.private_subnets.a.cidr }
    task_network_5432_b         = { group = "task_network", from = 5432, to = 5432, cidr = local.private_subnets.b.cidr }
    pilot_network_443           = { group = "pilot_network", from = 443, to = 443, cidr = "0.0.0.0/0" }
    database_network_all        = { group = "database_network", protocol = "-1", cidr = "0.0.0.0/0" }
  }
}

resource "aws_vpc_security_group_ingress_rule" "service" {
  for_each = local.ingress

  security_group_id            = aws_security_group.service[each.value.group].id
  ip_protocol                  = "tcp"
  from_port                    = each.value.from
  to_port                      = each.value.to
  referenced_security_group_id = try(aws_security_group.service[each.value.peer].id, null)
  prefix_list_id               = try(each.value.prefix_list, null)
}

resource "aws_vpc_security_group_egress_rule" "service" {
  for_each = local.egress

  security_group_id            = aws_security_group.service[each.value.group].id
  ip_protocol                  = try(each.value.protocol, "tcp")
  from_port                    = try(each.value.from, null)
  to_port                      = try(each.value.to, null)
  referenced_security_group_id = try(aws_security_group.service[each.value.peer].id, null)
  cidr_ipv4                    = try(each.value.cidr, null)
}
