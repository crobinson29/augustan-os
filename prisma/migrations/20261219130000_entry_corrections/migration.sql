-- AlterTable
ALTER TABLE "journal_entries" ADD COLUMN     "corrects_id" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_corrects_id_key" ON "journal_entries"("corrects_id");

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_corrects_id_fkey" FOREIGN KEY ("corrects_id") REFERENCES "journal_entries"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

