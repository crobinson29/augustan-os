-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "phone" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "texts_opt_in_at" TIMESTAMP(3),
ADD COLUMN     "texts_opt_in_by" TEXT,
ADD COLUMN     "texts_opt_out_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "outbound_texts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "to_last4" TEXT NOT NULL,
    "employee_id" UUID,
    "body" TEXT NOT NULL,
    "provider_id" TEXT,
    "sent_at" TIMESTAMP(3),
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbound_texts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "outbound_texts_organization_id_kind_idx" ON "outbound_texts"("organization_id", "kind");

-- CreateIndex
CREATE INDEX "outbound_texts_organization_id_created_at_idx" ON "outbound_texts"("organization_id", "created_at");

