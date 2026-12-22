-- CreateEnum
CREATE TYPE "SwapStatus" AS ENUM ('OFFERED', 'TAKEN', 'APPROVED', 'DECLINED', 'WITHDRAWN', 'CANCELED');

-- CreateTable
CREATE TABLE "shift_swaps" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "start_minute" INTEGER NOT NULL,
    "end_minute" INTEGER NOT NULL,
    "break_minutes" INTEGER NOT NULL DEFAULT 0,
    "from_employee_id" UUID NOT NULL,
    "to_employee_id" UUID,
    "status" "SwapStatus" NOT NULL DEFAULT 'OFFERED',
    "taken_at" TIMESTAMP(3),
    "decided_by_id" UUID,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shift_swaps_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "shift_swaps_location_id_status_idx" ON "shift_swaps"("location_id", "status");

-- AddForeignKey
ALTER TABLE "shift_swaps" ADD CONSTRAINT "shift_swaps_from_employee_id_fkey" FOREIGN KEY ("from_employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_swaps" ADD CONSTRAINT "shift_swaps_to_employee_id_fkey" FOREIGN KEY ("to_employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

