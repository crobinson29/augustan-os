-- CreateEnum
CREATE TYPE "BankAccountType" AS ENUM ('CHECKING', 'SAVINGS');

-- AlterTable
ALTER TABLE "pay_runs" ADD COLUMN     "direct_deposit_locked_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "payroll_settings" ADD COLUMN     "ach_company_id" TEXT,
ADD COLUMN     "ach_company_name" TEXT,
ADD COLUMN     "ach_destination_name" TEXT,
ADD COLUMN     "ach_immediate_destination" TEXT,
ADD COLUMN     "ach_immediate_origin" TEXT,
ADD COLUMN     "ach_origin_name" TEXT,
ADD COLUMN     "ach_origin_routing" TEXT,
ADD COLUMN     "direct_deposit_live" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "direct_deposit_live_at" TIMESTAMP(3),
ADD COLUMN     "direct_deposit_live_by_id" UUID;

-- CreateTable
CREATE TABLE "employee_bank_accounts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "slot" INTEGER NOT NULL,
    "account_type" "BankAccountType" NOT NULL,
    "sealed" TEXT NOT NULL,
    "account_last4" TEXT NOT NULL,
    "split_kind" TEXT,
    "split_value" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_bank_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "direct_deposit_files" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "pay_run_id" UUID NOT NULL,
    "live" BOOLEAN NOT NULL,
    "created_date" DATE NOT NULL,
    "file_id_modifier" CHAR(1) NOT NULL,
    "effective_date" DATE NOT NULL,
    "entry_count" INTEGER NOT NULL,
    "total_cents" BIGINT NOT NULL,
    "entry_hash" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "sealed" TEXT,
    "filename" TEXT NOT NULL,
    "reissue_of_id" UUID,
    "reissue_reason" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "direct_deposit_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "direct_deposit_entries" (
    "id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "pay_run_line_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "slot" INTEGER NOT NULL,
    "account_last4" TEXT NOT NULL,
    "cents" BIGINT NOT NULL,

    CONSTRAINT "direct_deposit_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "employee_bank_accounts_organization_id_idx" ON "employee_bank_accounts"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_bank_accounts_employee_id_slot_key" ON "employee_bank_accounts"("employee_id", "slot");

-- CreateIndex
CREATE INDEX "direct_deposit_files_pay_run_id_idx" ON "direct_deposit_files"("pay_run_id");

-- CreateIndex
CREATE INDEX "direct_deposit_files_entity_id_created_date_idx" ON "direct_deposit_files"("entity_id", "created_date");

-- CreateIndex
CREATE INDEX "direct_deposit_entries_file_id_idx" ON "direct_deposit_entries"("file_id");

-- CreateIndex
CREATE INDEX "direct_deposit_entries_pay_run_line_id_idx" ON "direct_deposit_entries"("pay_run_line_id");

-- AddForeignKey
ALTER TABLE "employee_bank_accounts" ADD CONSTRAINT "employee_bank_accounts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_bank_accounts" ADD CONSTRAINT "employee_bank_accounts_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "direct_deposit_files" ADD CONSTRAINT "direct_deposit_files_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "direct_deposit_files" ADD CONSTRAINT "direct_deposit_files_pay_run_id_fkey" FOREIGN KEY ("pay_run_id") REFERENCES "pay_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "direct_deposit_files" ADD CONSTRAINT "direct_deposit_files_reissue_of_id_fkey" FOREIGN KEY ("reissue_of_id") REFERENCES "direct_deposit_files"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "direct_deposit_entries" ADD CONSTRAINT "direct_deposit_entries_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "direct_deposit_files"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- One main account and one optional second account per person.
ALTER TABLE "employee_bank_accounts" ADD CONSTRAINT "employee_bank_accounts_slot_check" CHECK ("slot" IN (1, 2));
