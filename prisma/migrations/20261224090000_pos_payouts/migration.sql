-- AlterTable
ALTER TABLE "pos_sync_status" ADD COLUMN     "payouts_error" TEXT,
ADD COLUMN     "payouts_error_at" TIMESTAMP(3),
ADD COLUMN     "payouts_fetched_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "pos_payouts" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "location_id" UUID,
    "pos_location_id" TEXT,
    "external_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "arrival_date" DATE,
    "made_at" TIMESTAMP(3) NOT NULL,
    "end_to_end_id" TEXT,
    "sales" BIGINT,
    "refunds" BIGINT,
    "fees" BIGINT,
    "disputes" BIGINT,
    "other" BIGINT,
    "entries_net" BIGINT,
    "details_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_payouts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pos_payouts_entity_id_made_at_idx" ON "pos_payouts"("entity_id", "made_at");

-- CreateIndex
CREATE UNIQUE INDEX "pos_payouts_entity_id_external_id_key" ON "pos_payouts"("entity_id", "external_id");

-- AddForeignKey
ALTER TABLE "pos_payouts" ADD CONSTRAINT "pos_payouts_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_payouts" ADD CONSTRAINT "pos_payouts_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

