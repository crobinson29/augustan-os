-- CreateEnum
CREATE TYPE "CreditActivityKind" AS ENUM ('DRAW', 'REPAYMENT', 'INTEREST');

-- CreateTable
CREATE TABLE "credit_lines" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "lender" TEXT NOT NULL DEFAULT '',
    "credit_limit" BIGINT NOT NULL,
    "rate_milli" INTEGER,
    "start_balance" BIGINT NOT NULL DEFAULT 0,
    "start_date" DATE NOT NULL,
    "account_id" UUID NOT NULL,
    "interest_account_id" UUID NOT NULL,
    "bank_account_id" UUID NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "credit_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_line_activity" (
    "id" UUID NOT NULL,
    "line_id" UUID NOT NULL,
    "kind" "CreditActivityKind" NOT NULL,
    "date" DATE NOT NULL,
    "amount" BIGINT NOT NULL,
    "to_balance" BOOLEAN NOT NULL DEFAULT false,
    "entry_id" UUID NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_line_activity_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "credit_lines_entity_id_idx" ON "credit_lines"("entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "credit_line_activity_entry_id_key" ON "credit_line_activity"("entry_id");

-- CreateIndex
CREATE INDEX "credit_line_activity_line_id_date_idx" ON "credit_line_activity"("line_id", "date");

-- AddForeignKey
ALTER TABLE "credit_lines" ADD CONSTRAINT "credit_lines_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_lines" ADD CONSTRAINT "credit_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_lines" ADD CONSTRAINT "credit_lines_interest_account_id_fkey" FOREIGN KEY ("interest_account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_lines" ADD CONSTRAINT "credit_lines_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_line_activity" ADD CONSTRAINT "credit_line_activity_line_id_fkey" FOREIGN KEY ("line_id") REFERENCES "credit_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_line_activity" ADD CONSTRAINT "credit_line_activity_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

