-- CreateEnum
CREATE TYPE "TaxIdKind" AS ENUM ('SSN', 'EIN');

-- AlterTable
ALTER TABLE "contacts" ADD COLUMN     "tax_id_kind" "TaxIdKind",
ADD COLUMN     "tax_id_last4" TEXT;

-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "ssn_last4" TEXT;

-- CreateTable
CREATE TABLE "sensitive_ids" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID,
    "contact_id" UUID,
    "sealed" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sensitive_ids_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "sensitive_ids_employee_id_key" ON "sensitive_ids"("employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "sensitive_ids_contact_id_key" ON "sensitive_ids"("contact_id");

-- CreateIndex
CREATE INDEX "sensitive_ids_organization_id_idx" ON "sensitive_ids"("organization_id");

-- AddForeignKey
ALTER TABLE "sensitive_ids" ADD CONSTRAINT "sensitive_ids_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sensitive_ids" ADD CONSTRAINT "sensitive_ids_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sensitive_ids" ADD CONSTRAINT "sensitive_ids_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Each value belongs to exactly one employee or one contact.
ALTER TABLE "sensitive_ids" ADD CONSTRAINT "sensitive_ids_one_record" CHECK (num_nonnulls("employee_id", "contact_id") = 1);
