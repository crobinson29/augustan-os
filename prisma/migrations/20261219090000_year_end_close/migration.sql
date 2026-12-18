-- AlterEnum
ALTER TYPE "EntryKind" ADD VALUE 'YEAR_END_CLOSE';

-- AlterTable
ALTER TABLE "entities" ADD COLUMN     "books_closed_through" DATE;

-- CreateTable
CREATE TABLE "year_end_closes" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "closed_through" DATE NOT NULL,
    "entry_id" UUID,
    "profit" BIGINT NOT NULL DEFAULT 0,
    "closed_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reopened_at" TIMESTAMP(3),
    "reopened_by_id" UUID,

    CONSTRAINT "year_end_closes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "year_end_closes_entry_id_key" ON "year_end_closes"("entry_id");

-- CreateIndex
CREATE INDEX "year_end_closes_entity_id_closed_through_idx" ON "year_end_closes"("entity_id", "closed_through");

-- AddForeignKey
ALTER TABLE "year_end_closes" ADD CONSTRAINT "year_end_closes_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

