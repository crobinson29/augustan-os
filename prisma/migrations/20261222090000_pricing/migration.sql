-- CreateEnum
CREATE TYPE "CostKind" AS ENUM ('HOSTING', 'DATABASE', 'AI', 'STRIPE_FEES', 'POS_API', 'OTHER');

-- CreateEnum
CREATE TYPE "PriceMoveStatus" AS ENUM ('WAITING_NOTICE', 'NOTICE_SENT', 'MOVED', 'CANCELED', 'FAILED');

-- CreateTable
CREATE TABLE "division_cost_lines" (
    "id" UUID NOT NULL,
    "division_id" UUID NOT NULL,
    "kind" "CostKind" NOT NULL,
    "label" TEXT NOT NULL,
    "monthly_cents" BIGINT NOT NULL,
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "division_cost_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "division_prices" (
    "id" UUID NOT NULL,
    "division_id" UUID NOT NULL,
    "old_cents" BIGINT,
    "new_cents" BIGINT NOT NULL,
    "cost_cents" BIGINT NOT NULL,
    "subscribers" INTEGER NOT NULL,
    "stripe_price_id" TEXT NOT NULL,
    "stripe_live" BOOLEAN NOT NULL,
    "applied_by_id" UUID NOT NULL,
    "applied_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "division_prices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price_moves" (
    "id" UUID NOT NULL,
    "division_price_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "status" "PriceMoveStatus" NOT NULL DEFAULT 'WAITING_NOTICE',
    "email_id" UUID,
    "notice_sent_at" TIMESTAMP(3),
    "effective_at" TIMESTAMP(3),
    "moved_at" TIMESTAMP(3),
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "price_moves_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbound_emails" (
    "id" UUID NOT NULL,
    "organization_id" UUID,
    "kind" TEXT NOT NULL,
    "to" TEXT[],
    "subject" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "sent_at" TIMESTAMP(3),
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbound_emails_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "price_moves_division_price_id_subscription_id_key" ON "price_moves"("division_price_id", "subscription_id");

-- CreateIndex
CREATE INDEX "outbound_emails_sent_at_idx" ON "outbound_emails"("sent_at");

-- AddForeignKey
ALTER TABLE "division_cost_lines" ADD CONSTRAINT "division_cost_lines_division_id_fkey" FOREIGN KEY ("division_id") REFERENCES "divisions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "division_prices" ADD CONSTRAINT "division_prices_division_id_fkey" FOREIGN KEY ("division_id") REFERENCES "divisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_moves" ADD CONSTRAINT "price_moves_division_price_id_fkey" FOREIGN KEY ("division_price_id") REFERENCES "division_prices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_moves" ADD CONSTRAINT "price_moves_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "division_subscriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

