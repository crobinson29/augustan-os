-- CreateEnum
CREATE TYPE "PayFrequency" AS ENUM ('WEEKLY', 'BIWEEKLY', 'SEMIMONTHLY', 'MONTHLY');

-- CreateEnum
CREATE TYPE "CardTipPayout" AS ENUM ('PAYCHECK', 'CASH_DEPOSIT');

-- CreateEnum
CREATE TYPE "FilingStatus" AS ENUM ('SINGLE', 'MARRIED_JOINT', 'HEAD_OF_HOUSEHOLD');

-- CreateEnum
CREATE TYPE "PayChangeKind" AS ENUM ('HIRE', 'PROMOTION', 'DEMOTION', 'TERMINATION', 'REHIRE');

-- CreateTable
CREATE TABLE "payroll_settings" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "work_state" CHAR(2) NOT NULL DEFAULT 'MS',
    "pay_frequency" "PayFrequency" NOT NULL DEFAULT 'BIWEEKLY',
    "card_tip_payout" "CardTipPayout" NOT NULL DEFAULT 'PAYCHECK',
    "state_unemployment_rate_bps" INTEGER,
    "state_unemployment_wage_base" BIGINT,
    "federal_ein" TEXT,
    "state_withholding_id" TEXT,
    "state_unemployment_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payroll_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employees" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "first_name" TEXT NOT NULL,
    "last_name" TEXT NOT NULL,
    "job_title" TEXT NOT NULL DEFAULT '',
    "email" TEXT NOT NULL DEFAULT '',
    "address_line1" TEXT NOT NULL DEFAULT '',
    "address_line2" TEXT NOT NULL DEFAULT '',
    "city" TEXT NOT NULL DEFAULT '',
    "home_state" CHAR(2) NOT NULL DEFAULT '',
    "postal_code" TEXT NOT NULL DEFAULT '',
    "hourly_rate" BIGINT NOT NULL,
    "hired_on" DATE NOT NULL,
    "terminated_on" DATE,
    "termination_reason" TEXT,
    "filing_status" "FilingStatus" NOT NULL DEFAULT 'SINGLE',
    "w4_step2" BOOLEAN NOT NULL DEFAULT false,
    "w4_step3_credits" BIGINT NOT NULL DEFAULT 0,
    "w4_step4a_other" BIGINT NOT NULL DEFAULT 0,
    "w4_step4b_deduction" BIGINT NOT NULL DEFAULT 0,
    "w4_step4c_extra" BIGINT NOT NULL DEFAULT 0,
    "il_line1" INTEGER NOT NULL DEFAULT 0,
    "il_line2" INTEGER NOT NULL DEFAULT 0,
    "state_extra" BIGINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employees_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_pay_changes" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "kind" "PayChangeKind" NOT NULL,
    "effective_on" DATE NOT NULL,
    "old_rate" BIGINT,
    "new_rate" BIGINT NOT NULL,
    "old_title" TEXT,
    "new_title" TEXT,
    "note" TEXT NOT NULL DEFAULT '',
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_pay_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payroll_settings_entity_id_key" ON "payroll_settings"("entity_id");

-- CreateIndex
CREATE INDEX "employees_entity_id_terminated_on_idx" ON "employees"("entity_id", "terminated_on");

-- CreateIndex
CREATE INDEX "employee_pay_changes_employee_id_effective_on_idx" ON "employee_pay_changes"("employee_id", "effective_on");

-- AddForeignKey
ALTER TABLE "payroll_settings" ADD CONSTRAINT "payroll_settings_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_pay_changes" ADD CONSTRAINT "employee_pay_changes_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

