-- CreateEnum
CREATE TYPE "DepreciationMethod" AS ENUM ('STRAIGHT_LINE', 'DECLINING_BALANCE');

-- AlterEnum
ALTER TYPE "EntryKind" ADD VALUE 'ASSET_TRANSFER';

-- AlterTable
ALTER TABLE "fixed_assets" ADD COLUMN     "carried_accum" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "factor_bp" INTEGER NOT NULL DEFAULT 20000,
ADD COLUMN     "method" "DepreciationMethod" NOT NULL DEFAULT 'STRAIGHT_LINE',
ADD COLUMN     "split_from_id" UUID;

-- CreateTable
CREATE TABLE "asset_transfers" (
    "id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "from_location_id" UUID,
    "to_location_id" UUID,
    "entry_id" UUID NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "asset_transfers_entry_id_key" ON "asset_transfers"("entry_id");

-- CreateIndex
CREATE INDEX "asset_transfers_asset_id_date_idx" ON "asset_transfers"("asset_id", "date");

-- AddForeignKey
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_split_from_id_fkey" FOREIGN KEY ("split_from_id") REFERENCES "fixed_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_transfers" ADD CONSTRAINT "asset_transfers_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "fixed_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_transfers" ADD CONSTRAINT "asset_transfers_from_location_id_fkey" FOREIGN KEY ("from_location_id") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_transfers" ADD CONSTRAINT "asset_transfers_to_location_id_fkey" FOREIGN KEY ("to_location_id") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_transfers" ADD CONSTRAINT "asset_transfers_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

