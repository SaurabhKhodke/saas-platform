# OpsPulse — OCI Deployment, Backup & Rollback Runbook (Phase 7)

This runbook describes the containerized staging and production deployment architecture targeting Ubuntu-based Oracle Cloud Infrastructure (OCI) compute instances and Oracle Cloud Infrastructure Registry (OCIR).

---

## 1. Container Images & Security Posture

All runtime images are built cleanly via multi-stage builds without copying `.env` or secrets:

- [Dockerfile.runtime](file:///Users/saurabh/Desktop/opsflow-backend/infra/docker/Dockerfile.runtime) (base: `node:24.15.0-bookworm-slim`, runs as non-root `node` uid `1000`):
  - `api` (port `4000`, healthcheck `/health/ready`)
  - `worker-bullmq` (metrics port `9401`, healthcheck `/health`)
  - `worker-outbox-relay` (metrics port `9402`, healthcheck `/health`)
  - `consumer-rabbitmq` (metrics port `9403`, healthcheck `/health`)
  - `consumer-kafka` (metrics port `9404`, healthcheck `/health`)
  - `simulator` (metrics port `9405`, optional `--profile simulation` in non-prod only)
  - `migrator` (runs `prisma migrate deploy --schema=prisma/schema.prisma`)
- [Dockerfile.web](file:///Users/saurabh/Desktop/opsflow-backend/infra/docker/Dockerfile.web) (builder: `node:24.15.0-bookworm-slim`, runtime: `nginxinc/nginx-unprivileged:1.27-alpine`, runs as uid `101` on port `8080`, healthcheck `/nginx-health`).

---

## 2. Environment Isolation (Staging vs. Production)

Use [compose.deploy.yaml](file:///Users/saurabh/Desktop/opsflow-backend/infra/compose/compose.deploy.yaml) with distinct Compose project names, environment files, volumes, and loopback HTTP ports:

| Setting | Staging | Production |
|---|---|---|
| Git branch | `development` | `master` |
| Compose project | `opspulse_staging` | `opspulse_production` |
| Env file template | [`.env.staging.example`](file:///Users/saurabh/Desktop/opsflow-backend/infra/compose/.env.staging.example) | [`.env.production.example`](file:///Users/saurabh/Desktop/opsflow-backend/infra/compose/.env.production.example) |
| Local bind port | `127.0.0.1:8081` | `127.0.0.1:8080` |
| `SIMULATION_ENABLED` | `true` (bounded synthetic load) | **`false` (permanently locked in code)** |
| `FAULT_INJECTION_ENABLED` | `false` (enable only during drills) | **`false` (permanently locked in code)** |

**Network isolation:** PostgreSQL (`5432`), Redis (`6379`), RabbitMQ (`5672`/`15672`), Kafka (`9092`), and `/metrics` bind only on internal Docker bridge networks or loopback. Only ports `80` and `443` via host Nginx ([oci-host-reverse-proxy.conf.template](file:///Users/saurabh/Desktop/opsflow-backend/infra/nginx/oci-host-reverse-proxy.conf.template)) should be opened in OCI Security Lists / NSGs.

---

## 3. Initial OCI Ubuntu VM Setup

```bash
# On the OCI Ubuntu VM:
sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2 nginx certbot python3-certbot-nginx curl
sudo usermod -aG docker "$USER"
sudo mkdir -p /opt/opspulse-staging /opt/opspulse-production
sudo chown -R "$USER":"$USER" /opt/opspulse-staging /opt/opspulse-production

# Configure host Nginx reverse proxy + TLS certificates
sudo cp infra/nginx/oci-host-reverse-proxy.conf.template /etc/nginx/sites-available/opspulse.conf
# Edit domains inside /etc/nginx/sites-available/opspulse.conf, then enable:
sudo ln -sf /etc/nginx/sites-available/opspulse.conf /etc/nginx/sites-enabled/opspulse.conf
sudo nginx -t && sudo systemctl reload nginx
```

---

## 4. Controlled Release Procedure

```bash
./scripts/deploy/deploy-stack.sh staging infra/compose/.env.staging sha-<commit_sha>
# or
./scripts/deploy/deploy-stack.sh production infra/compose/.env.production sha-<commit_sha>
```

`deploy-stack.sh` enforces:
1. Rejects bare mutable `:latest` tags.
2. Stores the prior `IMAGE_TAG` in `.opspulse-previous-release.<env>` for instant rollback.
3. Takes a pre-migration custom-format PostgreSQL backup (`pg_dump -Fc`) if tables already exist.
4. Runs `prisma migrate deploy` via the isolated `migrator` container.
5. Starts application services cleanly and polls `/health/ready` + runs [smoke-test.mjs](file:///Users/saurabh/Desktop/opsflow-backend/scripts/deploy/smoke-test.mjs).
6. Fails non-zero on unhealthy probes and triggers automatic rollback if `AUTO_ROLLBACK_ON_FAIL=true`.

---

## 5. Rollback & Backup Restoration Drills

### Rollback to previous pinned revision

```bash
./scripts/deploy/rollback-stack.sh staging infra/compose/.env.staging
# Or explicit pinned tag:
./scripts/deploy/rollback-stack.sh staging infra/compose/.env.staging sha-<previous_commit_sha>
```

### Backup creation & safe restore verification drill

```bash
# 1. Create compressed backup
./scripts/deploy/backup-postgres.sh staging infra/compose/.env.staging

# 2. Practice restore verification into disposable DB `opspulse_restore_verify` (non-destructive)
./scripts/deploy/restore-postgres.sh staging infra/compose/.env.staging backups/staging/opspulse_staging_<timestamp>.dump --verify-only
```
