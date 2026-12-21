-- AlterTable
ALTER TABLE "contacts" ADD COLUMN     "default_account_code" TEXT;

-- AlterTable
ALTER TABLE "entities" ADD COLUMN     "bill_approval_required" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "submitted_at" TIMESTAMP(3),
ADD COLUMN     "submitted_by_id" UUID;

-- CreateTable
CREATE TABLE "recurring_bills" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "contact_id" UUID NOT NULL,
    "location_id" UUID,
    "account_id" UUID NOT NULL,
    "description" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "day_of_month" INTEGER NOT NULL,
    "next_date" DATE NOT NULL,
    "auto_record" BOOLEAN NOT NULL DEFAULT false,
    "paused_at" TIMESTAMP(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recurring_bills_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "recurring_bills_entity_id_idx" ON "recurring_bills"("entity_id");

-- AddForeignKey
ALTER TABLE "recurring_bills" ADD CONSTRAINT "recurring_bills_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_bills" ADD CONSTRAINT "recurring_bills_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

