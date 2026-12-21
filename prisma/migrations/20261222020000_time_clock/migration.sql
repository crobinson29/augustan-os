-- CreateTable
CREATE TABLE "time_clocks" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "time_zone" TEXT NOT NULL,
    "token_digest" TEXT NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "failed_pins" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMP(3),

    CONSTRAINT "time_clocks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "time_clock_pins" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "digest" TEXT NOT NULL,
    "set_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "set_by_id" UUID,

    CONSTRAINT "time_clock_pins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "time_punches" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "time_clock_id" UUID,
    "in_at" TIMESTAMP(3) NOT NULL,
    "out_at" TIMESTAMP(3),
    "break_started_at" TIMESTAMP(3),
    "break_minutes" INTEGER NOT NULL DEFAULT 0,
    "missed" BOOLEAN NOT NULL DEFAULT false,
    "shift_id" UUID,

    CONSTRAINT "time_punches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "time_clocks_token_digest_key" ON "time_clocks"("token_digest");

-- CreateIndex
CREATE INDEX "time_clocks_entity_id_idx" ON "time_clocks"("entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "time_clock_pins_employee_id_key" ON "time_clock_pins"("employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "time_clock_pins_entity_id_digest_key" ON "time_clock_pins"("entity_id", "digest");

-- CreateIndex
CREATE UNIQUE INDEX "time_punches_shift_id_key" ON "time_punches"("shift_id");

-- CreateIndex
CREATE INDEX "time_punches_employee_id_out_at_idx" ON "time_punches"("employee_id", "out_at");

-- CreateIndex
CREATE INDEX "time_punches_location_id_in_at_idx" ON "time_punches"("location_id", "in_at");

-- AddForeignKey
ALTER TABLE "time_clocks" ADD CONSTRAINT "time_clocks_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_clocks" ADD CONSTRAINT "time_clocks_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_clock_pins" ADD CONSTRAINT "time_clock_pins_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_clock_pins" ADD CONSTRAINT "time_clock_pins_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_punches" ADD CONSTRAINT "time_punches_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_punches" ADD CONSTRAINT "time_punches_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_punches" ADD CONSTRAINT "time_punches_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_punches" ADD CONSTRAINT "time_punches_time_clock_id_fkey" FOREIGN KEY ("time_clock_id") REFERENCES "time_clocks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_punches" ADD CONSTRAINT "time_punches_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "shifts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

