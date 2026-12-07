variable "region" {
  type    = string
  default = "ap-south-1"
}

variable "aws_profile" {
  type    = string
  default = "bmz"
}

variable "name" {
  type    = string
  default = "bmz"
}

variable "vpc_cidr" {
  type    = string
  default = "10.20.0.0/16"
}

variable "ec2_instance_type" {
  type    = string
  default = "t3.small"
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.micro"
}

variable "db_allocated_storage" {
  type    = number
  default = 20
}

variable "redis_node_type" {
  type    = string
  default = "cache.t4g.micro"
}

variable "backup_retention_days" {
  type    = number
  default = 30
}

variable "alarm_email" {
  description = "Email for CloudWatch alarm notifications (must confirm the SNS subscription). Empty means no subscription."
  type        = string
  default     = ""
}
