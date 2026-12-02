-- CreateTable
CREATE TABLE "analytics_event_projections" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "aggregate_type" VARCHAR(64) NOT NULL,
    "event_type" VARCHAR(100) NOT NULL,
    "event_count" INTEGER NOT NULL DEFAULT 0,
    "last_event_id" UUID,
    "last_occurred_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "analytics_event_projections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "analytics_event_projections_tenant_id_idx" ON "analytics_event_projections"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "analytics_event_projections_tenant_id_aggregate_type_event__key" ON "analytics_event_projections"("tenant_id", "aggregate_type", "event_type");

-- AddForeignKey
ALTER TABLE "analytics_event_projections" ADD CONSTRAINT "analytics_event_projections_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
