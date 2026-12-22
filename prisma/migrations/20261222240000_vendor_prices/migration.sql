-- CreateTable
CREATE TABLE "vendor_prices" (
    "id" UUID NOT NULL,
    "contact_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "unit_cost" BIGINT NOT NULL,
    "vendor_code" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_prices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vendor_prices_item_id_idx" ON "vendor_prices"("item_id");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_prices_contact_id_item_id_key" ON "vendor_prices"("contact_id", "item_id");

-- AddForeignKey
ALTER TABLE "vendor_prices" ADD CONSTRAINT "vendor_prices_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_prices" ADD CONSTRAINT "vendor_prices_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "inventory_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

