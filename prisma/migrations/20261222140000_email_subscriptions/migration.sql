-- CreateEnum
CREATE TYPE "EmailDigest" AS ENUM ('DAILY_FLASH', 'DOCUMENTS');

-- CreateTable
CREATE TABLE "email_subscriptions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "kind" "EmailDigest" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "email_subscriptions_kind_idx" ON "email_subscriptions"("kind");

-- CreateIndex
CREATE UNIQUE INDEX "email_subscriptions_user_id_organization_id_kind_key" ON "email_subscriptions"("user_id", "organization_id", "kind");

-- AddForeignKey
ALTER TABLE "email_subscriptions" ADD CONSTRAINT "email_subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_subscriptions" ADD CONSTRAINT "email_subscriptions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

