-- CreateEnum
CREATE TYPE "CheckoutStatus" AS ENUM ('OPEN', 'PAID', 'EXPIRED', 'NEEDS_REVIEW');

-- AlterEnum
ALTER TYPE "EntrySource" ADD VALUE 'ONLINE_PAYMENT';

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "pay_token" TEXT;

-- CreateTable
CREATE TABLE "invoice_pay_settings" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "credentials" TEXT NOT NULL,
    "key_hint" TEXT NOT NULL,
    "live" BOOLEAN NOT NULL,
    "deposit_account_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_pay_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_checkouts" (
    "id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "session_id" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "status" "CheckoutStatus" NOT NULL DEFAULT 'OPEN',
    "payment_id" UUID,
    "fee_entry_id" UUID,
    "note" TEXT,
    "checked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_checkouts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "invoice_pay_settings_entity_id_key" ON "invoice_pay_settings"("entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_checkouts_session_id_key" ON "invoice_checkouts"("session_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_checkouts_payment_id_key" ON "invoice_checkouts"("payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_checkouts_fee_entry_id_key" ON "invoice_checkouts"("fee_entry_id");

-- CreateIndex
CREATE INDEX "invoice_checkouts_invoice_id_idx" ON "invoice_checkouts"("invoice_id");

-- CreateIndex
CREATE INDEX "invoice_checkouts_status_created_at_idx" ON "invoice_checkouts"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_pay_token_key" ON "invoices"("pay_token");

-- AddForeignKey
ALTER TABLE "invoice_pay_settings" ADD CONSTRAINT "invoice_pay_settings_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_pay_settings" ADD CONSTRAINT "invoice_pay_settings_deposit_account_id_fkey" FOREIGN KEY ("deposit_account_id") REFERENCES "ledger_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_checkouts" ADD CONSTRAINT "invoice_checkouts_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_checkouts" ADD CONSTRAINT "invoice_checkouts_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "invoice_payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

