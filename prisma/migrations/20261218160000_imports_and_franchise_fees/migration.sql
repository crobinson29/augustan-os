-- AlterTable
ALTER TABLE "entities" ADD COLUMN     "brand_fund_rate_bps" INTEGER,
ADD COLUMN     "royalty_rate_bps" INTEGER;

-- AlterTable
ALTER TABLE "journal_entries" ADD COLUMN     "external_ref" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_entity_id_external_ref_key" ON "journal_entries"("entity_id", "external_ref");

