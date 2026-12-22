-- CreateTable
CREATE TABLE "loan_rate_changes" (
    "id" UUID NOT NULL,
    "loan_id" UUID NOT NULL,
    "from_date" DATE NOT NULL,
    "rate_milli" INTEGER NOT NULL,
    "note" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loan_rate_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "loan_rate_changes_loan_id_from_date_key" ON "loan_rate_changes"("loan_id", "from_date");

-- AddForeignKey
ALTER TABLE "loan_rate_changes" ADD CONSTRAINT "loan_rate_changes_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

