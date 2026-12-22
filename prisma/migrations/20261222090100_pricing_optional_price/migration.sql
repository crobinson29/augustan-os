-- AlterTable
ALTER TABLE "division_prices" ALTER COLUMN "stripe_price_id" DROP NOT NULL,
ALTER COLUMN "stripe_live" SET DEFAULT false;

