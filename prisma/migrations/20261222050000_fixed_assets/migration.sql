-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "EntryKind" ADD VALUE 'DEPRECIATION';
ALTER TYPE "EntryKind" ADD VALUE 'ASSET_DISPOSAL';

-- CreateTable
CREATE TABLE "fixed_assets" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "location_id" UUID,
    "name" TEXT NOT NULL,
    "cost" BIGINT NOT NULL,
    "salvage" BIGINT NOT NULL DEFAULT 0,
    "life_months" INTEGER NOT NULL,
    "in_service_month" DATE NOT NULL,
    "start_month" DATE NOT NULL,
    "before" BIGINT NOT NULL DEFAULT 0,
    "asset_account_id" UUID NOT NULL,
    "accum_account_id" UUID NOT NULL,
    "expense_account_id" UUID NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "disposed_on" DATE,
    "disposal_proceeds" BIGINT,
    "disposal_entry_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fixed_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "depreciation_runs" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "entry_id" UUID,
    "matched_entry_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "depreciation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "depreciation_run_lines" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "amount" BIGINT NOT NULL,

    CONSTRAINT "depreciation_run_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "fixed_assets_disposal_entry_id_key" ON "fixed_assets"("disposal_entry_id");

-- CreateIndex
CREATE INDEX "fixed_assets_entity_id_idx" ON "fixed_assets"("entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "depreciation_runs_entry_id_key" ON "depreciation_runs"("entry_id");

-- CreateIndex
CREATE UNIQUE INDEX "depreciation_runs_matched_entry_id_key" ON "depreciation_runs"("matched_entry_id");

-- CreateIndex
CREATE UNIQUE INDEX "depreciation_runs_entity_id_month_key" ON "depreciation_runs"("entity_id", "month");

-- CreateIndex
CREATE INDEX "depreciation_run_lines_asset_id_idx" ON "depreciation_run_lines"("asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "depreciation_run_lines_run_id_asset_id_key" ON "depreciation_run_lines"("run_id", "asset_id");

-- AddForeignKey
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_asset_account_id_fkey" FOREIGN KEY ("asset_account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_accum_account_id_fkey" FOREIGN KEY ("accum_account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_expense_account_id_fkey" FOREIGN KEY ("expense_account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_disposal_entry_id_fkey" FOREIGN KEY ("disposal_entry_id") REFERENCES "journal_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "depreciation_runs" ADD CONSTRAINT "depreciation_runs_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "depreciation_runs" ADD CONSTRAINT "depreciation_runs_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "journal_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "depreciation_runs" ADD CONSTRAINT "depreciation_runs_matched_entry_id_fkey" FOREIGN KEY ("matched_entry_id") REFERENCES "journal_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "depreciation_run_lines" ADD CONSTRAINT "depreciation_run_lines_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "depreciation_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "depreciation_run_lines" ADD CONSTRAINT "depreciation_run_lines_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "fixed_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

