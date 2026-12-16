#!/bin/bash
# Runs ON the EC2 host (via SSM Run Command). Usage: deploy.sh <image-tag>
# Config lives in SSM Parameter Store under /bmz/*; the DB password comes from Secrets Manager.
set -euo pipefail
TAG="$1"
REGION=ap-south-1
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
REG="$ACCOUNT.dkr.ecr.$REGION.amazonaws.com"
DIR=/opt/bmz
mkdir -p "$DIR"; cd "$DIR"

p() { aws ssm get-parameter --region $REGION --name "/bmz/$1" --with-decryption --query Parameter.Value --output text; }

DB_SECRET_ARN=$(p rds-secret-arn)
DB_JSON=$(aws secretsmanager get-secret-value --region $REGION --secret-id "$DB_SECRET_ARN" --query SecretString --output text)
DB_PASS=$(echo "$DB_JSON" | python3 -c 'import sys,json,urllib.parse;print(urllib.parse.quote(json.load(sys.stdin)["password"],safe=""))')
ADMIN_HOST=$(p admin-host); API_HOST=$(p api-host); CUSTOMER_HOST=$(p customer-host)
OTP_KEY=$(aws ssm get-parameter --region $REGION --name /bmz/connectotp-secret-key --with-decryption --query Parameter.Value --output text 2>/dev/null || true)

umask 077
cat > backend.env <<ENV
NODE_ENV=production
PORT=3001
APP_ORIGIN=https://$ADMIN_HOST
API_BASE_URL=https://$ADMIN_HOST
BETTER_AUTH_URL=https://$ADMIN_HOST
TRUSTED_ORIGINS=https://$ADMIN_HOST
LOG_LEVEL=info
DATABASE_URL=postgres://bmz:$DB_PASS@$(p rds-endpoint):5432/bmz?sslmode=no-verify
REDIS_URL=redis://$(p redis-endpoint):6379
# The backend reads the (auto-rotated) database password from this secret itself, so a rotation never needs a redeploy.
DB_SECRET_ARN=$DB_SECRET_ARN
AWS_REGION=$REGION
BETTER_AUTH_SECRET=$(p better-auth-secret)
AUTH_RATE_LIMIT_ENABLED=true
PAYMENT_PROVIDER=mock
RAZORPAY_ENABLED=false
AUTOPAY_ENABLED=false
MEMBERSHIP_EXPIRY_REMINDER_DAYS=0
TEMP_PASSWORD_TTL_HOURS=24
JOBS_ENABLED=true
BACKUP_JOB_ENABLED=true
BACKUP_RETENTION_DAYS=30
BACKUP_STALE_AFTER_HOURS=26
BACKUP_S3_BUCKET=$(p s3-bucket)
EXPORT_S3_BUCKET=$(p s3-bucket)
S3_REGION=$REGION
S3_SSE_KMS_KEY_ID=$(p kms-key-id)
PASSWORD_RESET_ENABLED=false
MAIL_PROVIDER_VERIFIED=false
ENV
[ -n "$OTP_KEY" ] && echo "CONNECTOTP_SECRET_KEY=$OTP_KEY" >> backend.env
cat > caddy.env <<ENV
ADMIN_HOST=$ADMIN_HOST
API_HOST=$API_HOST
CUSTOMER_HOST=$CUSTOMER_HOST
ENV
cat > .env <<ENV
BACKEND_IMAGE=$REG/bmz-backend:$TAG
FRONTEND_IMAGE=$REG/bmz-frontend:$TAG
CUSTOMER_IMAGE=$REG/bmz-customer:$TAG
ENV

aws ecr get-login-password --region $REGION | docker login --username AWS --password-stdin "$REG" >/dev/null
COMPOSE="docker compose -f docker-compose.prod.yml"
$COMPOSE pull backend frontend customer caddy
$COMPOSE --profile tools run --rm migrate
$COMPOSE up -d --remove-orphans
sleep 8
$COMPOSE ps
curl -fsS http://127.0.0.1:3001/health/ready 2>/dev/null || $COMPOSE exec -T backend wget -qO- http://127.0.0.1:3001/health/ready
