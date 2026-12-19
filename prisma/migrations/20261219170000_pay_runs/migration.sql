-- CreateEnum
CREATE TYPE "PayRunStatus" AS ENUM ('DRAFT', 'APPROVED', 'VOID');

-- CreateTable
CREATE TABLE "pay_runs" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "pay_date" DATE NOT NULL,
    "status" "PayRunStatus" NOT NULL DEFAULT 'DRAFT',
    "pay_frequency" "PayFrequency" NOT NULL,
    "work_state" TEXT NOT NULL,
    "card_tip_payout" "CardTipPayout" NOT NULL,
    "rates_year" INTEGER NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "created_by_id" UUID,
    "approved_by_id" UUID,
    "approved_at" TIMESTAMP(3),
    "voided_by_id" UUID,
    "voided_at" TIMESTAMP(3),
    "void_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pay_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pay_run_lines" (
    "id" UUID NOT NULL,
    "pay_run_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "hourly_rate" BIGINT NOT NULL,
    "week_hours" INTEGER[],
    "regular_hours" INTEGER NOT NULL DEFAULT 0,
    "overtime_hours" INTEGER NOT NULL DEFAULT 0,
    "card_tips" BIGINT NOT NULL DEFAULT 0,
    "cash_tips" BIGINT NOT NULL DEFAULT 0,
    "year_to_date_wages" BIGINT NOT NULL DEFAULT 0,
    "regular_pay" BIGINT NOT NULL DEFAULT 0,
    "overtime_pay" BIGINT NOT NULL DEFAULT 0,
    "gross_pay" BIGINT NOT NULL DEFAULT 0,
    "federal_income_tax" BIGINT NOT NULL DEFAULT 0,
    "social_security" BIGINT NOT NULL DEFAULT 0,
    "medicare" BIGINT NOT NULL DEFAULT 0,
    "state_income_tax" BIGINT NOT NULL DEFAULT 0,
    "state_tax_is_estimate" BOOLEAN NOT NULL DEFAULT false,
    "net_pay" BIGINT NOT NULL DEFAULT 0,
    "card_tips_from_cash" BIGINT NOT NULL DEFAULT 0,
    "employer_social_security" BIGINT NOT NULL DEFAULT 0,
    "employer_medicare" BIGINT NOT NULL DEFAULT 0,
    "employer_futa" BIGINT NOT NULL DEFAULT 0,
    "employer_state_unemployment" BIGINT NOT NULL DEFAULT 0,
    "warnings" TEXT[],

    CONSTRAINT "pay_run_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pay_runs_entity_id_period_start_idx" ON "pay_runs"("entity_id", "period_start");

-- CreateIndex
CREATE UNIQUE INDEX "pay_run_lines_pay_run_id_employee_id_key" ON "pay_run_lines"("pay_run_id", "employee_id");

-- AddForeignKey
ALTER TABLE "pay_runs" ADD CONSTRAINT "pay_runs_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_run_lines" ADD CONSTRAINT "pay_run_lines_pay_run_id_fkey" FOREIGN KEY ("pay_run_id") REFERENCES "pay_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_run_lines" ADD CONSTRAINT "pay_run_lines_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_run_lines" ADD CONSTRAINT "pay_run_lines_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

