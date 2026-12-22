-- CreateEnum
CREATE TYPE "ImportedLineStatus" AS ENUM ('PENDING', 'POSTED', 'IGNORED');

-- CreateEnum
CREATE TYPE "RuleDirection" AS ENUM ('ANY', 'IN', 'OUT');

-- CreateTable
CREATE TABLE "imported_lines" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "description" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "ref" TEXT NOT NULL,
    "file_name" TEXT,
    "status" "ImportedLineStatus" NOT NULL DEFAULT 'PENDING',
    "entry_id" UUID,
    "ai_account_id" UUID,
    "ai_location_id" UUID,
    "ai_vendor" TEXT,
    "ai_memo" TEXT,
    "ai_confidence" INTEGER,
    "ai_at" TIMESTAMP(3),
    "imported_by_id" UUID,
    "imported_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMP(3),

    CONSTRAINT "imported_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "category_rules" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "contains" TEXT NOT NULL,
    "direction" "RuleDirection" NOT NULL DEFAULT 'ANY',
    "account_id" UUID NOT NULL,
    "location_id" UUID,
    "vendor" TEXT,
    "memo" TEXT,
    "times_used" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "category_rules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "imported_lines_entry_id_key" ON "imported_lines"("entry_id");

-- CreateIndex
CREATE INDEX "imported_lines_entity_id_status_date_idx" ON "imported_lines"("entity_id", "status", "date");

-- CreateIndex
CREATE UNIQUE INDEX "imported_lines_entity_id_account_id_ref_key" ON "imported_lines"("entity_id", "account_id", "ref");

-- CreateIndex
CREATE UNIQUE INDEX "category_rules_entity_id_contains_direction_key" ON "category_rules"("entity_id", "contains", "direction");

-- AddForeignKey
ALTER TABLE "imported_lines" ADD CONSTRAINT "imported_lines_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imported_lines" ADD CONSTRAINT "imported_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imported_lines" ADD CONSTRAINT "imported_lines_ai_account_id_fkey" FOREIGN KEY ("ai_account_id") REFERENCES "ledger_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imported_lines" ADD CONSTRAINT "imported_lines_ai_location_id_fkey" FOREIGN KEY ("ai_location_id") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imported_lines" ADD CONSTRAINT "imported_lines_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "journal_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "category_rules" ADD CONSTRAINT "category_rules_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "category_rules" ADD CONSTRAINT "category_rules_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "category_rules" ADD CONSTRAINT "category_rules_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

