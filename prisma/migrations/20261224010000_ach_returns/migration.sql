-- CreateEnum
CREATE TYPE "AchReturnKind" AS ENUM ('PAYROLL', 'VENDOR');

-- AlterEnum
ALTER TYPE "EntryKind" ADD VALUE 'ACH_RETURN';

-- CreateTable
CREATE TABLE "ach_returns" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "kind" "AchReturnKind" NOT NULL,
    "deposit_entry_id" UUID,
    "vendor_file_id" UUID,
    "contact_id" UUID,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "returned_on" DATE NOT NULL,
    "cents" BIGINT NOT NULL,
    "entry_ids" UUID[],
    "payment_ids" UUID[],
    "note" TEXT NOT NULL DEFAULT '',
    "undone_at" TIMESTAMP(3),
    "undo_reason" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ach_returns_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ach_returns_entity_id_returned_on_idx" ON "ach_returns"("entity_id", "returned_on");

-- CreateIndex
CREATE INDEX "ach_returns_deposit_entry_id_idx" ON "ach_returns"("deposit_entry_id");

-- CreateIndex
CREATE INDEX "ach_returns_vendor_file_id_contact_id_idx" ON "ach_returns"("vendor_file_id", "contact_id");

-- AddForeignKey
ALTER TABLE "ach_returns" ADD CONSTRAINT "ach_returns_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ach_returns" ADD CONSTRAINT "ach_returns_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

