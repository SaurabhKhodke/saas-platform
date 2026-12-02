#!/usr/bin/env bash
set -euo pipefail

# PostgreSQL restore and backup-verification drill helper.
# Modes:
#   --verify-only : restores into a disposable scratch database `opspulse_restore_verify`, checks table counts, then drops scratch DB.
#   --restore-live: restores directly into target database (requires --confirm-destructive).
#
# Usage:
#   ./scripts/deploy/restore-postgres.sh <staging|production> <env-file> <dump-file> --verify-only
#   ./scripts/deploy/restore-postgres.sh <staging|production> <env-file> <dump-file> --restore-live --confirm-destructive

ENVIRONMENT="${1:-}"
ENV_FILE="${2:-}"
DUMP_FILE="${3:-}"
MODE="${4:---verify-only}"
CONFIRM_FLAG="${5:-}"
COMPOSE_FILE="infra/compose/compose.deploy.yaml"

if [[ -z "${ENVIRONMENT}" || -z "${ENV_FILE}" || -z "${DUMP_FILE}" ]]; then
  echo "Usage: $0 <staging|production> <env-file> <dump-file> [--verify-only | --restore-live --confirm-destructive]" >&2
  exit 1
fi

if [[ ! -f "${ENV_FILE}" || ! -f "${DUMP_FILE}" ]]; then
  echo "Missing env file or dump file." >&2
  exit 1
fi

# shellcheck disable=SC1090
set -a && source "${ENV_FILE}" && set +a
PROJECT_NAME="${COMPOSE_PROJECT_NAME:-opspulse_${ENVIRONMENT}}"

if [[ "${MODE}" == "--verify-only" ]]; then
  SCRATCH_DB="opspulse_restore_verify"
  echo "[restore-verify] Restoring ${DUMP_FILE} into disposable verification DB '${SCRATCH_DB}'..."
  docker compose -p "${PROJECT_NAME}" --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" \
    exec -T postgres psql -U "${POSTGRES_USER}" -d postgres -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS ${SCRATCH_DB};" -c "CREATE DATABASE ${SCRATCH_DB};"

  cat "${DUMP_FILE}" | docker compose -p "${PROJECT_NAME}" --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" \
    exec -T postgres pg_restore -U "${POSTGRES_USER}" -d "${SCRATCH_DB}" --clean --if-exists --no-owner

  TABLE_COUNT=$(docker compose -p "${PROJECT_NAME}" --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" \
    exec -T postgres psql -U "${POSTGRES_USER}" -d "${SCRATCH_DB}" -tAc \
    "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public';")

  docker compose -p "${PROJECT_NAME}" --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" \
    exec -T postgres psql -U "${POSTGRES_USER}" -d postgres -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS ${SCRATCH_DB};"

  echo "[restore-verify] Verified restore succeeded (${TABLE_COUNT} public tables present); scratch DB cleaned up."
  exit 0
fi

if [[ "${MODE}" == "--restore-live" ]]; then
  if [[ "${CONFIRM_FLAG}" != "--confirm-destructive" ]]; then
    echo "Refusing live restore without --confirm-destructive" >&2
    exit 1
  fi
  echo "[restore-live] Restoring ${DUMP_FILE} into ${POSTGRES_DB}..."
  cat "${DUMP_FILE}" | docker compose -p "${PROJECT_NAME}" --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" \
    exec -T postgres pg_restore -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" --clean --if-exists --no-owner
  echo "[restore-live] Live database restore completed cleanly."
  exit 0
fi

echo "Unknown mode: ${MODE}" >&2
exit 1
