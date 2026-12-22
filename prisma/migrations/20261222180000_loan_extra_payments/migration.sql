-- CreateTable
CREATE TABLE "loan_extra_payments" (
    "id" UUID NOT NULL,
    "loan_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "amount" BIGINT NOT NULL,
    "entry_id" UUID NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loan_extra_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "loan_extra_payments_entry_id_key" ON "loan_extra_payments"("entry_id");

-- CreateIndex
CREATE INDEX "loan_extra_payments_loan_id_date_idx" ON "loan_extra_payments"("loan_id", "date");

-- AddForeignKey
ALTER TABLE "loan_extra_payments" ADD CONSTRAINT "loan_extra_payments_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_extra_payments" ADD CONSTRAINT "loan_extra_payments_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

