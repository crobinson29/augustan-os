-- AlterTable
ALTER TABLE "bank_feed_accounts" ADD COLUMN     "pending_at" TIMESTAMP(3),
ADD COLUMN     "pending_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "pending_items" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "pending_total" BIGINT NOT NULL DEFAULT 0;

