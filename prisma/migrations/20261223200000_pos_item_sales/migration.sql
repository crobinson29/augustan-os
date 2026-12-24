-- CreateTable
CREATE TABLE "pos_item_sales" (
    "id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "pos_item_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "quantity_milli" BIGINT NOT NULL,
    "net_cents" BIGINT NOT NULL,
    "source" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_item_sales_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_menu_links" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "pos_item_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "recipe_id" UUID,
    "ignored" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_menu_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pos_item_sales_location_id_date_idx" ON "pos_item_sales"("location_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "pos_item_sales_location_id_date_pos_item_id_key" ON "pos_item_sales"("location_id", "date", "pos_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_menu_links_entity_id_pos_item_id_key" ON "pos_menu_links"("entity_id", "pos_item_id");

-- AddForeignKey
ALTER TABLE "pos_item_sales" ADD CONSTRAINT "pos_item_sales_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_menu_links" ADD CONSTRAINT "pos_menu_links_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_menu_links" ADD CONSTRAINT "pos_menu_links_recipe_id_fkey" FOREIGN KEY ("recipe_id") REFERENCES "recipes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

