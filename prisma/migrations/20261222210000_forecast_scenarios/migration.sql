-- CreateTable
CREATE TABLE "forecast_scenarios" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sales_bps" INTEGER NOT NULL DEFAULT 0,
    "food_bps" INTEGER NOT NULL DEFAULT 0,
    "labor_bps" INTEGER NOT NULL DEFAULT 0,
    "other_bps" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "forecast_scenarios_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "forecast_scenarios_organization_id_name_key" ON "forecast_scenarios"("organization_id", "name");

-- AddForeignKey
ALTER TABLE "forecast_scenarios" ADD CONSTRAINT "forecast_scenarios_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

