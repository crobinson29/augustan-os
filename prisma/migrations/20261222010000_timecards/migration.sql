-- CreateEnum
CREATE TYPE "ShiftKind" AS ENUM ('SCHEDULED', 'WORKED');

-- DropIndex
DROP INDEX "shifts_employee_id_date_idx";

-- DropIndex
DROP INDEX "shifts_location_id_date_idx";

-- AlterTable
ALTER TABLE "schedule_weeks" ADD COLUMN     "timecards_approved_at" TIMESTAMP(3),
ADD COLUMN     "timecards_approved_by_id" UUID,
ADD COLUMN     "timecards_saved_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "shifts" ADD COLUMN     "kind" "ShiftKind" NOT NULL DEFAULT 'SCHEDULED';

-- CreateIndex
CREATE INDEX "shifts_location_id_kind_date_idx" ON "shifts"("location_id", "kind", "date");

-- CreateIndex
CREATE INDEX "shifts_employee_id_kind_date_idx" ON "shifts"("employee_id", "kind", "date");

-- CreateIndex
CREATE INDEX "shifts_entity_id_kind_date_idx" ON "shifts"("entity_id", "kind", "date");

