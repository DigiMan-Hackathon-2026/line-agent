#!/usr/bin/env sh
set -eu

profile=${1:-default}
cluster=${2:-doredore-personal}
case ${4:-line} in
  line)  remote=3120; default_port=13161 ;;
  operator) remote=3121; default_port=13162 ;;
  audio) remote=18787; default_port=18787 ;;
  monitor) remote=13164; default_port=13164 ;;
  *) echo 'Choose line, operator, audio, or monitor' >&2; exit 2 ;;
esac
port=${3:-$default_port}

aws_in_seoul() {
  aws --profile "$profile" --region ap-northeast-2 --no-cli-pager "$@"
}

task=$(aws_in_seoul ecs list-tasks --cluster "$cluster" --service-name "$cluster" --desired-status RUNNING --query 'taskArns[0]' --output text)
test -n "$task" && test "$task" != None
container=$(aws_in_seoul ecs describe-tasks --cluster "$cluster" --tasks "$task" --query "tasks[0].containers[?name=='line'].runtimeId | [0]" --output text)
test -n "$container" && test "$container" != None

aws_in_seoul ssm start-session \
  --target "ecs:${cluster}_${task##*/}_${container}" \
  --document-name AWS-StartPortForwardingSession \
  --parameters "portNumber=$remote,localPortNumber=$port"
