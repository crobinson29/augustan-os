-- AlterTable
ALTER TABLE "employee_bank_accounts" ADD COLUMN     "prenote_sent_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "prenote_files" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "created_date" DATE NOT NULL,
    "file_id_modifier" CHAR(1) NOT NULL,
    "effective_date" DATE NOT NULL,
    "entry_count" INTEGER NOT NULL,
    "sealed" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prenote_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "prenote_files_entity_id_created_date_idx" ON "prenote_files"("entity_id", "created_date");

-- AddForeignKey
ALTER TABLE "prenote_files" ADD CONSTRAINT "prenote_files_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

