-- DropIndex
DROP INDEX "locations_toast_guid_key";

-- CreateIndex
CREATE UNIQUE INDEX "locations_entity_id_toast_guid_key" ON "locations"("entity_id", "toast_guid");

