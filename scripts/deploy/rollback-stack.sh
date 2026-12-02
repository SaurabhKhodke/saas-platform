#!/usr/bin/env bash
set -euo pipefail

# Controlled OpsPulse Rollback Script
# Usage: ./scripts/deploy/rollback-stack.sh <staging|production> <env-file> [rollback-image-tag]

ENVIRONMENT="${1:-}"
ENV_FILE="${2:-}"
EXPLICIT_TAG="${3:-}"
COMPOSE_FILE="infra/compose/compose.deploy.yaml"

if [[ -z "${ENVIRONMENT}" || -z "${ENV_FILE}" ]]; then
  echo "Usage: $0 <staging|production> <env-file> [rollback-image-tag]" >&2
  exit 1
fi

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "Environment file not found: ${ENV_FILE}" >&2
  exit 1
fi

ROLLBACK_STATE_FILE=".opspulse-previous-release.${ENVIRONMENT}"
TARGET_TAG="${EXPLICIT_TAG}"

if [[ -z "${TARGET_TAG}" ]]; then
  if [[ ! -f "${ROLLBACK_STATE_FILE}" ]]; then
    echo "No rollback tag provided and ${ROLLBACK_STATE_FILE} does not exist." >&2
    exit 1
  fi
  # shellcheck disable=SC1090
  source "${ROLLBACK_STATE_FILE}"
  TARGET_TAG="${PREVIOUS_IMAGE_TAG:-}"
fi

if [[ -z "${TARGET_TAG}" || "${TARGET_TAG}" == "latest" ]]; then
  echo "Invalid rollback target tag: '${TARGET_TAG}'." >&2
  exit 1
fi

# shellcheck disable=SC1090
set -a && source "${ENV_FILE}" && set +a
PROJECT_NAME="${COMPOSE_PROJECT_NAME:-opspulse_${ENVIRONMENT}}"

export IMAGE_TAG="${TARGET_TAG}"
export DEPLOY_ENVIRONMENT="${ENVIRONMENT}"
export DEPLOYED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
export DEPLOY_STATUS="ROLLED_BACK"

sed -i.bak "s|^IMAGE_TAG=.*|IMAGE_TAG=${IMAGE_TAG}|" "${ENV_FILE}" && rm -f "${ENV_FILE}.bak"

echo "[rollback] Rolling back ${ENVIRONMENT} (${PROJECT_NAME}) to pinned image tag: ${IMAGE_TAG}..."
docker compose -p "${PROJECT_NAME}" --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" up -d --no-build api worker-bullmq worker-outbox-relay consumer-rabbitmq consumer-kafka web

GATEWAY_PORT="${PUBLIC_HTTP_BIND##*:}"
GATEWAY_HOST="${PUBLIC_HTTP_BIND%%:*}"
if [[ "${GATEWAY_HOST}" == "${GATEWAY_PORT}" || "${GATEWAY_HOST}" == "0.0.0.0" ]]; then
  GATEWAY_HOST="127.0.0.1"
fi
SMOKE_URL="http://${GATEWAY_HOST}:${GATEWAY_PORT}"

for i in $(seq 1 30); do
  if curl -fsS "${SMOKE_URL}/health/ready" >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

BASE_URL="${SMOKE_URL}" node scripts/deploy/smoke-test.mjs
echo "[rollback] Rollback to ${IMAGE_TAG} verified healthy."
