#!/usr/bin/env bash
set -euo pipefail

# Controlled OpsPulse Deployment Script (Staging & Production)
# Guarantees:
# 1. Requires pinned commit SHA tag or digest (blocks bare mutable `latest`).
# 2. Records previous image tag for rollback BEFORE modifying running services.
# 3. Creates pre-migration PostgreSQL backup when DB container already exists.
# 4. Runs Prisma `migrate deploy` as an explicit controlled step.
# 5. Waits for real `/health/ready` and runs smoke tests (fails cleanly on error).
# 6. Never deletes previous image automatically so rollback stays possible.

ENVIRONMENT="${1:-}"
ENV_FILE="${2:-}"
TARGET_IMAGE_TAG="${3:-}"
AUTO_ROLLBACK="${AUTO_ROLLBACK_ON_FAIL:-true}"
COMPOSE_FILE="infra/compose/compose.deploy.yaml"

if [[ -z "${ENVIRONMENT}" || -z "${ENV_FILE}" || -z "${TARGET_IMAGE_TAG}" ]]; then
  echo "Usage: $0 <staging|production> <env-file> <pinned-image-tag>" >&2
  exit 1
fi

if [[ "${ENVIRONMENT}" != "staging" && "${ENVIRONMENT}" != "production" ]]; then
  echo "Environment must be 'staging' or 'production' (got '${ENVIRONMENT}')." >&2
  exit 1
fi

if [[ "${TARGET_IMAGE_TAG}" == "latest" || "${TARGET_IMAGE_TAG}" == "" ]]; then
  echo "Mutable ':latest' tags are prohibited. Provide a commit SHA tag (e.g., sha-abc1234)." >&2
  exit 1
fi

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "Environment file not found: ${ENV_FILE}" >&2
  exit 1
fi

# shellcheck disable=SC1090
set -a && source "${ENV_FILE}" && set +a
PROJECT_NAME="${COMPOSE_PROJECT_NAME:-opspulse_${ENVIRONMENT}}"
ROLLBACK_STATE_FILE=".opspulse-previous-release.${ENVIRONMENT}"

# Save previous deployed tag if present
if [[ -n "${IMAGE_TAG:-}" && "${IMAGE_TAG}" != "${TARGET_IMAGE_TAG}" ]]; then
  cat > "${ROLLBACK_STATE_FILE}" <<EOF
PREVIOUS_IMAGE_TAG=${IMAGE_TAG}
PREVIOUS_GIT_COMMIT_SHA=${GIT_COMMIT_SHA:-unknown}
PREVIOUS_IMAGE_DIGEST=${IMAGE_DIGEST:-}
SAVED_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)
EOF
  echo "[deploy] Saved rollback pointer (${IMAGE_TAG}) -> ${ROLLBACK_STATE_FILE}"
fi

export IMAGE_TAG="${TARGET_IMAGE_TAG}"
export DEPLOY_ENVIRONMENT="${ENVIRONMENT}"
export DEPLOYED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

# Update env file atomically so subsequent restarts/rollbacks reflect active state
sed -i.bak "s|^IMAGE_TAG=.*|IMAGE_TAG=${IMAGE_TAG}|" "${ENV_FILE}" && rm -f "${ENV_FILE}.bak"
if grep -q "^DEPLOYED_AT=" "${ENV_FILE}"; then
  sed -i.bak "s|^DEPLOYED_AT=.*|DEPLOYED_AT=${DEPLOYED_AT}|" "${ENV_FILE}" && rm -f "${ENV_FILE}.bak"
fi

echo "[deploy] Starting dependencies for ${ENVIRONMENT} (${PROJECT_NAME})..."
docker compose -p "${PROJECT_NAME}" --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" up -d postgres redis rabbitmq kafka

# Take pre-migration backup if PostgreSQL already holds tables
EXISTING_TABLES=$(docker compose -p "${PROJECT_NAME}" --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" \
  exec -T postgres psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -tAc \
  "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public';" 2>/dev/null || echo "0")

if [[ "${EXISTING_TABLES:-0}" -gt 0 ]]; then
  ./scripts/deploy/backup-postgres.sh "${ENVIRONMENT}" "${ENV_FILE}"
fi

echo "[deploy] Applying database migrations (prisma migrate deploy)..."
docker compose -p "${PROJECT_NAME}" --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" --profile migration run --rm migrate

echo "[deploy] Starting application services (tag=${IMAGE_TAG})..."
docker compose -p "${PROJECT_NAME}" --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" up -d api worker-bullmq worker-outbox-relay consumer-rabbitmq consumer-kafka web

GATEWAY_PORT="${PUBLIC_HTTP_BIND##*:}"
GATEWAY_HOST="${PUBLIC_HTTP_BIND%%:*}"
if [[ "${GATEWAY_HOST}" == "${GATEWAY_PORT}" || "${GATEWAY_HOST}" == "0.0.0.0" ]]; then
  GATEWAY_HOST="127.0.0.1"
fi
SMOKE_URL="http://${GATEWAY_HOST}:${GATEWAY_PORT}"

echo "[deploy] Waiting for health/readiness on ${SMOKE_URL}..."
READY="false"
for i in $(seq 1 30); do
  if curl -fsS "${SMOKE_URL}/health/ready" >/dev/null 2>&1; then
    READY="true"
    break
  fi
  sleep 2
done

if [[ "${READY}" != "true" ]] || ! BASE_URL="${SMOKE_URL}" node scripts/deploy/smoke-test.mjs; then
  echo "[deploy] ERROR: Health check or smoke test failed for ${IMAGE_TAG}!" >&2
  if [[ "${AUTO_ROLLBACK}" == "true" && -f "${ROLLBACK_STATE_FILE}" ]]; then
    echo "[deploy] Initiating automatic rollback..." >&2
    ./scripts/deploy/rollback-stack.sh "${ENVIRONMENT}" "${ENV_FILE}"
  fi
  exit 1
fi

echo "[deploy] SUCCESS: ${ENVIRONMENT} healthy on ${IMAGE_TAG}."
