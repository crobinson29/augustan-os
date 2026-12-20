-- AlterTable
ALTER TABLE "locations" ADD COLUMN     "toast_guid" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "locations_toast_guid_key" ON "locations"("toast_guid");

