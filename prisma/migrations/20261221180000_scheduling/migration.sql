-- AlterTable
ALTER TABLE "entities" ADD COLUMN     "target_labor_bp" INTEGER;

-- CreateTable
CREATE TABLE "shifts" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "start_minute" INTEGER NOT NULL,
    "end_minute" INTEGER NOT NULL,
    "break_minutes" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shifts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "schedule_weeks" (
    "id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "week_start" DATE NOT NULL,
    "saved_at" TIMESTAMP(3),
    "published_at" TIMESTAMP(3),
    "published_by_id" UUID,

    CONSTRAINT "schedule_weeks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "shifts_location_id_date_idx" ON "shifts"("location_id", "date");

-- CreateIndex
CREATE INDEX "shifts_employee_id_date_idx" ON "shifts"("employee_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "schedule_weeks_location_id_week_start_key" ON "schedule_weeks"("location_id", "week_start");

-- AddForeignKey
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_weeks" ADD CONSTRAINT "schedule_weeks_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

