-- CreateTable
CREATE TABLE "vendor_bank_accounts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "contact_id" UUID NOT NULL,
    "account_type" "BankAccountType" NOT NULL,
    "sealed" TEXT NOT NULL,
    "account_last4" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_bank_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_payment_files" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "created_date" DATE NOT NULL,
    "file_id_modifier" CHAR(1) NOT NULL,
    "effective_date" DATE NOT NULL,
    "entry_count" INTEGER NOT NULL,
    "total_cents" BIGINT NOT NULL,
    "entry_hash" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "sealed" TEXT,
    "filename" TEXT NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_payment_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_payment_entries" (
    "id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "contact_id" UUID NOT NULL,
    "account_last4" TEXT NOT NULL,
    "cents" BIGINT NOT NULL,

    CONSTRAINT "vendor_payment_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "vendor_bank_accounts_contact_id_key" ON "vendor_bank_accounts"("contact_id");

-- CreateIndex
CREATE INDEX "vendor_bank_accounts_organization_id_idx" ON "vendor_bank_accounts"("organization_id");

-- CreateIndex
CREATE INDEX "vendor_payment_files_entity_id_created_date_idx" ON "vendor_payment_files"("entity_id", "created_date");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_payment_entries_payment_id_key" ON "vendor_payment_entries"("payment_id");

-- CreateIndex
CREATE INDEX "vendor_payment_entries_file_id_idx" ON "vendor_payment_entries"("file_id");

-- AddForeignKey
ALTER TABLE "vendor_bank_accounts" ADD CONSTRAINT "vendor_bank_accounts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_bank_accounts" ADD CONSTRAINT "vendor_bank_accounts_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payment_files" ADD CONSTRAINT "vendor_payment_files_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payment_entries" ADD CONSTRAINT "vendor_payment_entries_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "vendor_payment_files"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payment_entries" ADD CONSTRAINT "vendor_payment_entries_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "invoice_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

