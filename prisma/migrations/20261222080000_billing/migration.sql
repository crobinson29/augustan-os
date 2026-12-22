-- CreateEnum
CREATE TYPE "DivisionStatus" AS ENUM ('AVAILABLE', 'COMING_SOON');

-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('ACTIVE', 'TRIALING', 'PAST_DUE', 'UNPAID', 'CANCELED', 'INCOMPLETE', 'INCOMPLETE_EXPIRED', 'PAUSED');

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "pilot" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "stripe_customer_id" TEXT;

-- CreateTable
CREATE TABLE "divisions" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" "DivisionStatus" NOT NULL DEFAULT 'COMING_SOON',
    "home_path" TEXT NOT NULL DEFAULT '/',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "price_cents" BIGINT,
    "stripe_price_id" TEXT,
    "stripe_product_id" TEXT,
    "stripe_live" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "divisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "division_subscriptions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "division_id" UUID NOT NULL,
    "stripe_subscription_id" TEXT NOT NULL,
    "status" "SubscriptionStatus" NOT NULL,
    "stripe_price_id" TEXT,
    "current_period_end" TIMESTAMP(3),
    "cancel_at_period_end" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "division_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stripe_events" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stripe_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "divisions_slug_key" ON "divisions"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "division_subscriptions_stripe_subscription_id_key" ON "division_subscriptions"("stripe_subscription_id");

-- CreateIndex
CREATE UNIQUE INDEX "division_subscriptions_organization_id_division_id_key" ON "division_subscriptions"("organization_id", "division_id");

-- CreateIndex
CREATE UNIQUE INDEX "organizations_stripe_customer_id_key" ON "organizations"("stripe_customer_id");

-- AddForeignKey
ALTER TABLE "division_subscriptions" ADD CONSTRAINT "division_subscriptions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "division_subscriptions" ADD CONSTRAINT "division_subscriptions_division_id_fkey" FOREIGN KEY ("division_id") REFERENCES "divisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Every organization that existed before billing keeps using Augustan free (pilots).
UPDATE "organizations" SET "pilot" = true;

-- The divisions. Only Finance is available; more are added as rows, not code.
INSERT INTO "divisions" ("id", "slug", "name", "description", "status", "home_path", "sort_order", "price_cents", "updated_at") VALUES
  (gen_random_uuid(), 'finance', 'Augustan OS Finance', 'Books, dashboards, reports, payroll, bookkeeping and Ask Augustan', 'AVAILABLE', '/', 1, 2500, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'operations', 'Augustan OS Operations', 'Workflows and AI agents that run everyday tasks across the business', 'COMING_SOON', '/', 2, NULL, CURRENT_TIMESTAMP);
