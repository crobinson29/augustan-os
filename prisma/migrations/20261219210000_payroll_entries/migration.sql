-- AlterEnum
ALTER TYPE "EntryKind" ADD VALUE 'PAYROLL';

-- AlterTable
ALTER TABLE "pay_run_lines" ADD COLUMN     "uncollected_medicare" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "uncollected_social_security" BIGINT NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "pay_runs" ADD COLUMN     "journal_entry_id" UUID,
ADD COLUMN     "void_entry_id" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "pay_runs_journal_entry_id_key" ON "pay_runs"("journal_entry_id");

-- CreateIndex
CREATE UNIQUE INDEX "pay_runs_void_entry_id_key" ON "pay_runs"("void_entry_id");

-- AddForeignKey
ALTER TABLE "pay_runs" ADD CONSTRAINT "pay_runs_journal_entry_id_fkey" FOREIGN KEY ("journal_entry_id") REFERENCES "journal_entries"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_runs" ADD CONSTRAINT "pay_runs_void_entry_id_fkey" FOREIGN KEY ("void_entry_id") REFERENCES "journal_entries"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

