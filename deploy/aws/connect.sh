#!/usr/bin/env sh
set -eu

profile=${1:-default}
cluster=${2:-doredore-personal}
# Production runs as doredore-web, doredore-worker and doredore-call (distributed.tf);
# the single-task service (named after the cluster) is kept at zero for rollback.
case ${4:-line} in
  line)  remote=3120; default_port=13161; role=web; name=line ;;
  operator) remote=3121; default_port=13162; role=call; name=operator ;;
  audio) remote=18787; default_port=18787; role=call; name=voice ;;
  monitor) remote=13164; default_port=13164; role=worker; name=worker ;;
  *) echo 'Choose line, operator, audio, or monitor' >&2; exit 2 ;;
esac
port=${3:-$default_port}

aws_in_seoul() {
  aws --profile "$profile" --region ap-northeast-2 --no-cli-pager "$@"
}

service=$cluster
if [ "$cluster" = doredore-production ]; then
  service=doredore-$role
else
  name=line
fi
task=$(aws_in_seoul ecs list-tasks --cluster "$cluster" --service-name "$service" --desired-status RUNNING --query 'taskArns[0]' --output text)
test -n "$task" && test "$task" != None
container=$(aws_in_seoul ecs describe-tasks --cluster "$cluster" --tasks "$task" --query "tasks[0].containers[?name=='$name'].runtimeId | [0]" --output text)
test -n "$container" && test "$container" != None

aws_in_seoul ssm start-session \
  --target "ecs:${cluster}_${task##*/}_${container}" \
  --document-name AWS-StartPortForwardingSession \
  --parameters "portNumber=$remote,localPortNumber=$port"
