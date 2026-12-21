-- CreateEnum
CREATE TYPE "DraftStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN');

-- AlterTable
ALTER TABLE "entities" ADD COLUMN "approval_required" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "approval_min_amount" BIGINT NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "entry_drafts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "kind" "EntryKind" NOT NULL,
    "date" DATE NOT NULL,
    "memo" TEXT NOT NULL,
    "lines" JSONB NOT NULL,
    "amount" BIGINT NOT NULL,
    "corrects_id" UUID,
    "status" "DraftStatus" NOT NULL DEFAULT 'PENDING',
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMP(3),
    "note" TEXT,
    "journal_entry_id" UUID,

    CONSTRAINT "entry_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "entry_drafts_journal_entry_id_key" ON "entry_drafts"("journal_entry_id");

-- CreateIndex
CREATE INDEX "entry_drafts_organization_id_status_idx" ON "entry_drafts"("organization_id", "status");

-- AddForeignKey
ALTER TABLE "entry_drafts" ADD CONSTRAINT "entry_drafts_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;
