# OpsPulse — Local Development Guide

## Prerequisites

- **Node.js:** `24.15.0` (see `.nvmrc`)
- **pnpm:** `>= 10` (via `corepack enable` or `corepack pnpm`)
- **Docker & Docker Compose:** Running locally for PostgreSQL 16

## Step-by-Step Setup

1. **Copy environment template:**
   ```bash
   cp .env.example .env
   ```
2. **Install dependencies:**
   ```bash
   pnpm install
   ```
3. **Start PostgreSQL container and verify health:**
   ```bash
   docker compose up -d postgres
   docker compose ps
   docker compose logs postgres
   ```
4. **Generate Prisma client, run migrations, and seed demo data:**
   ```bash
   pnpm db:generate
   pnpm db:migrate
   pnpm db:seed
   ```
   *(Running `pnpm db:seed` multiple times is idempotent and creates no duplicates.)*
5. **Start API and React frontend:**
   ```bash
   pnpm dev
   ```
   - Web UI: `http://localhost:5173`
   - API: `http://localhost:4000`
   - Swagger Docs: `http://localhost:4000/api/v1/docs`
   - Health: `http://localhost:4000/health/ready`

## Verification & Database Tooling

```bash
pnpm lint         # ESLint across packages, API, web, and seed
pnpm typecheck    # Strict TypeScript checks across workspace
pnpm test         # Creates/migrates opspulse_test and runs API + Web Vitest suites
pnpm build        # Production builds for packages, API, and Web
pnpm db:status    # Prisma migration status
pnpm db:studio    # Launch Prisma Studio
```
