-- CreateEnum
CREATE TYPE "InventoryMovementKind" AS ENUM ('WASTE', 'TRANSFER');

-- AlterEnum
ALTER TYPE "EntryKind" ADD VALUE 'STOCK_TRANSFER';

-- CreateTable
CREATE TABLE "inventory_movements" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "kind" "InventoryMovementKind" NOT NULL,
    "date" DATE NOT NULL,
    "item_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "to_location_id" UUID,
    "quantity_milli" BIGINT NOT NULL,
    "unit_cost" BIGINT NOT NULL,
    "reason" TEXT,
    "entry_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undone_at" TIMESTAMP(3),

    CONSTRAINT "inventory_movements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "inventory_movements_entry_id_key" ON "inventory_movements"("entry_id");

-- CreateIndex
CREATE INDEX "inventory_movements_entity_id_date_idx" ON "inventory_movements"("entity_id", "date");

-- CreateIndex
CREATE INDEX "inventory_movements_location_id_date_idx" ON "inventory_movements"("location_id", "date");

-- AddForeignKey
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "inventory_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_to_location_id_fkey" FOREIGN KEY ("to_location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

