-- CreateEnum
CREATE TYPE "LoanKind" AS ENUM ('LEVEL', 'FIXED_PRINCIPAL');

-- AlterEnum
ALTER TYPE "EntryKind" ADD VALUE 'LOAN_PAYMENT';

-- CreateTable
CREATE TABLE "loans" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "lender" TEXT NOT NULL DEFAULT '',
    "kind" "LoanKind" NOT NULL,
    "principal" BIGINT NOT NULL,
    "rate_milli" INTEGER NOT NULL,
    "first_payment_date" DATE NOT NULL,
    "term_months" INTEGER,
    "payment" BIGINT,
    "loan_account_id" UUID NOT NULL,
    "interest_account_id" UUID NOT NULL,
    "paid_from_account_id" UUID NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "loans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_payments" (
    "id" UUID NOT NULL,
    "loan_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "entry_id" UUID NOT NULL,
    "recorded_here" BOOLEAN NOT NULL,
    "interest_move_entry_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loan_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "loans_entity_id_idx" ON "loans"("entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "loan_payments_entry_id_key" ON "loan_payments"("entry_id");

-- CreateIndex
CREATE UNIQUE INDEX "loan_payments_interest_move_entry_id_key" ON "loan_payments"("interest_move_entry_id");

-- CreateIndex
CREATE UNIQUE INDEX "loan_payments_loan_id_number_key" ON "loan_payments"("loan_id", "number");

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_loan_account_id_fkey" FOREIGN KEY ("loan_account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_interest_account_id_fkey" FOREIGN KEY ("interest_account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_paid_from_account_id_fkey" FOREIGN KEY ("paid_from_account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_payments" ADD CONSTRAINT "loan_payments_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_payments" ADD CONSTRAINT "loan_payments_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_payments" ADD CONSTRAINT "loan_payments_interest_move_entry_id_fkey" FOREIGN KEY ("interest_move_entry_id") REFERENCES "journal_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

