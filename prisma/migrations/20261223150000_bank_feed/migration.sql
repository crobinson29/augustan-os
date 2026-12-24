-- CreateTable
CREATE TABLE "bank_feed_connections" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "credentials" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "last_success_at" TIMESTAMP(3),
    "last_through" DATE,
    "last_error" TEXT,
    "last_error_at" TIMESTAMP(3),
    "last_messages" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bank_feed_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_feed_accounts" (
    "id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "external_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "org_name" TEXT NOT NULL DEFAULT '',
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "balance" BIGINT,
    "available_balance" BIGINT,
    "balance_date" DATE,
    "ledger_account_id" UUID,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_feed_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "bank_feed_connections_entity_id_key" ON "bank_feed_connections"("entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "bank_feed_accounts_connection_id_external_id_key" ON "bank_feed_accounts"("connection_id", "external_id");

-- CreateIndex
CREATE UNIQUE INDEX "bank_feed_accounts_ledger_account_id_key" ON "bank_feed_accounts"("ledger_account_id");

-- AddForeignKey
ALTER TABLE "bank_feed_connections" ADD CONSTRAINT "bank_feed_connections_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_feed_accounts" ADD CONSTRAINT "bank_feed_accounts_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "bank_feed_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_feed_accounts" ADD CONSTRAINT "bank_feed_accounts_ledger_account_id_fkey" FOREIGN KEY ("ledger_account_id") REFERENCES "ledger_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

