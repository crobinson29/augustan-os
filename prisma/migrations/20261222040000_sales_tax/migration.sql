-- CreateEnum
CREATE TYPE "SalesTaxFrequency" AS ENUM ('MONTHLY', 'QUARTERLY', 'ANNUAL');

-- AlterEnum
ALTER TYPE "EntryKind" ADD VALUE 'SALES_TAX_PAYMENT';

-- CreateTable
CREATE TABLE "sales_tax_settings" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "frequency" "SalesTaxFrequency" NOT NULL,
    "due_day" INTEGER NOT NULL,
    "start_date" DATE NOT NULL,
    "tax_account_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sales_tax_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shop_tax_rates" (
    "id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "from_date" DATE NOT NULL,
    "rate_milli" INTEGER NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shop_tax_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_tax_filings" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "collected" BIGINT NOT NULL,
    "paid" BIGINT NOT NULL,
    "paid_on" DATE NOT NULL,
    "entry_id" UUID,
    "matched_entry_id" UUID,
    "note" TEXT NOT NULL DEFAULT '',
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_tax_filings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "sales_tax_settings_entity_id_key" ON "sales_tax_settings"("entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "shop_tax_rates_location_id_from_date_key" ON "shop_tax_rates"("location_id", "from_date");

-- CreateIndex
CREATE UNIQUE INDEX "sales_tax_filings_entry_id_key" ON "sales_tax_filings"("entry_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_tax_filings_matched_entry_id_key" ON "sales_tax_filings"("matched_entry_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_tax_filings_entity_id_period_start_key" ON "sales_tax_filings"("entity_id", "period_start");

-- AddForeignKey
ALTER TABLE "sales_tax_settings" ADD CONSTRAINT "sales_tax_settings_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_tax_settings" ADD CONSTRAINT "sales_tax_settings_tax_account_id_fkey" FOREIGN KEY ("tax_account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_tax_rates" ADD CONSTRAINT "shop_tax_rates_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_tax_filings" ADD CONSTRAINT "sales_tax_filings_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_tax_filings" ADD CONSTRAINT "sales_tax_filings_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "journal_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_tax_filings" ADD CONSTRAINT "sales_tax_filings_matched_entry_id_fkey" FOREIGN KEY ("matched_entry_id") REFERENCES "journal_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

