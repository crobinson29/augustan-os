-- CreateTable
CREATE TABLE "sales_day_stats" (
    "id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "orders" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sales_day_stats_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "sales_day_stats_location_id_date_key" ON "sales_day_stats"("location_id", "date");

-- AddForeignKey
ALTER TABLE "sales_day_stats" ADD CONSTRAINT "sales_day_stats_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

