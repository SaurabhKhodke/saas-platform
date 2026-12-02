#!/usr/bin/env bash
set -euo pipefail

# Safe database backup helper for OpsPulse Compose deployments.
# Usage: ./scripts/deploy/backup-postgres.sh <staging|production> <env-file> [backup-dir]

ENVIRONMENT="${1:-}"
ENV_FILE="${2:-}"
BACKUP_DIR="${3:-./backups/${ENVIRONMENT}}"
COMPOSE_FILE="infra/compose/compose.deploy.yaml"

if [[ -z "${ENVIRONMENT}" || -z "${ENV_FILE}" ]]; then
  echo "Usage: $0 <staging|production> <env-file> [backup-dir]" >&2
  exit 1
fi

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "Environment file not found: ${ENV_FILE}" >&2
  exit 1
fi

# shellcheck disable=SC1090
set -a && source "${ENV_FILE}" && set +a

PROJECT_NAME="${COMPOSE_PROJECT_NAME:-opspulse_${ENVIRONMENT}}"
mkdir -p "${BACKUP_DIR}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/opspulse_${ENVIRONMENT}_${TIMESTAMP}.dump"

echo "[backup] Creating PostgreSQL custom-format backup -> ${OUT_FILE}"
docker compose -p "${PROJECT_NAME}" --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" \
  exec -T postgres pg_dump -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -Fc > "${OUT_FILE}"

if [[ ! -s "${OUT_FILE}" ]]; then
  echo "[backup] Backup file is empty: ${OUT_FILE}" >&2
  rm -f "${OUT_FILE}"
  exit 1
fi

echo "[backup] Backup complete ($(wc -c < "${OUT_FILE}" | tr -d ' ') bytes): ${OUT_FILE}"

# Retain the 10 most recent dumps cleanly
ls -1t "${BACKUP_DIR}"/opspulse_"${ENVIRONMENT}"_*.dump 2>/dev/null | tail -n +11 | xargs -r rm -f || true
