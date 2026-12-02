-- CreateEnum
CREATE TYPE "DeploymentStatus" AS ENUM ('IN_PROGRESS', 'SUCCEEDED', 'FAILED', 'ROLLED_BACK');

-- CreateTable
CREATE TABLE "deployment_records" (
    "id" UUID NOT NULL,
    "environment" VARCHAR(32) NOT NULL,
    "commit_sha" VARCHAR(64) NOT NULL,
    "image_registry" VARCHAR(255) NOT NULL,
    "image_tag" VARCHAR(128) NOT NULL,
    "image_digest" VARCHAR(128),
    "status" "DeploymentStatus" NOT NULL DEFAULT 'SUCCEEDED',
    "deployed_by" VARCHAR(120) NOT NULL,
    "rollback_from_id" UUID,
    "smoke_test_passed" BOOLEAN NOT NULL DEFAULT false,
    "notes" VARCHAR(400),
    "health_summary" JSONB NOT NULL DEFAULT '{}',
    "is_seeded_baseline" BOOLEAN NOT NULL DEFAULT false,
    "deployed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "deployment_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "deployment_records_environment_deployed_at_idx" ON "deployment_records"("environment", "deployed_at");

-- CreateIndex
CREATE INDEX "deployment_records_status_created_at_idx" ON "deployment_records"("status", "created_at");
