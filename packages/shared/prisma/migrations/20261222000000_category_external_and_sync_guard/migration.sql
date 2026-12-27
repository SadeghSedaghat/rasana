-- Marketplace category linkage
ALTER TABLE "Category" ADD COLUMN "externalId" TEXT,
ADD COLUMN "externalProvider" "IntegrationProvider";

CREATE UNIQUE INDEX "Category_organizationId_externalProvider_externalId_key" ON "Category"("organizationId", "externalProvider", "externalId");

-- At most one active (QUEUED/RUNNING) sync job per integration and job type.
-- This is the database-level idempotency guard for concurrent sync triggers.
CREATE UNIQUE INDEX "SyncJob_one_active_per_type" ON "SyncJob"("integrationId", "type") WHERE "status" IN ('QUEUED', 'RUNNING');
