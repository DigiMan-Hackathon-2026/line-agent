#!/usr/bin/env sh
set -eu

profile=${1:-default}
cluster=${2:-doredore-personal}
port=${3:-13161}

aws_in_seoul() {
  aws --profile "$profile" --region ap-northeast-2 --no-cli-pager "$@"
}

task=$(aws_in_seoul ecs list-tasks --cluster "$cluster" --service-name "$cluster" --desired-status RUNNING --query 'taskArns[0]' --output text)
test -n "$task" && test "$task" != None
container=$(aws_in_seoul ecs describe-tasks --cluster "$cluster" --tasks "$task" --query "tasks[0].containers[?name=='line'].runtimeId | [0]" --output text)
test -n "$container" && test "$container" != None

aws_in_seoul ssm start-session \
  --target "ecs:${cluster}_${task##*/}_${container}" \
  --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --parameters "host=127.0.0.1,portNumber=3120,localPortNumber=$port"
