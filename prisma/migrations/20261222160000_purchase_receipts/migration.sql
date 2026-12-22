-- AlterEnum
ALTER TYPE "PurchaseOrderStatus" ADD VALUE 'PARTIAL';

-- CreateTable
CREATE TABLE "purchase_receipts" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "bill_id" UUID,
    "reference" TEXT,
    "bill_date" DATE NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "received_by_id" UUID,

    CONSTRAINT "purchase_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_receipt_lines" (
    "id" UUID NOT NULL,
    "receipt_id" UUID NOT NULL,
    "order_line_id" UUID NOT NULL,
    "quantity_milli" BIGINT NOT NULL,
    "unit_cost" BIGINT NOT NULL,

    CONSTRAINT "purchase_receipt_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "purchase_receipts_bill_id_key" ON "purchase_receipts"("bill_id");

-- CreateIndex
CREATE INDEX "purchase_receipts_order_id_idx" ON "purchase_receipts"("order_id");

-- CreateIndex
CREATE INDEX "purchase_receipt_lines_receipt_id_idx" ON "purchase_receipt_lines"("receipt_id");

-- AddForeignKey
ALTER TABLE "purchase_receipts" ADD CONSTRAINT "purchase_receipts_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_receipts" ADD CONSTRAINT "purchase_receipts_bill_id_fkey" FOREIGN KEY ("bill_id") REFERENCES "invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_receipt_lines" ADD CONSTRAINT "purchase_receipt_lines_receipt_id_fkey" FOREIGN KEY ("receipt_id") REFERENCES "purchase_receipts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_receipt_lines" ADD CONSTRAINT "purchase_receipt_lines_order_line_id_fkey" FOREIGN KEY ("order_line_id") REFERENCES "purchase_order_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Orders received before receipts existed: one receipt each, from their bill and what arrived.
INSERT INTO "purchase_receipts" ("id", "order_id", "bill_id", "reference", "bill_date", "received_at", "received_by_id")
SELECT gen_random_uuid(), o."id", o."bill_id", i."reference", i."issue_date", COALESCE(o."received_at", o."updated_at"), o."received_by_id"
FROM "purchase_orders" o JOIN "invoices" i ON i."id" = o."bill_id"
WHERE o."status" = 'RECEIVED' AND o."bill_id" IS NOT NULL;

INSERT INTO "purchase_receipt_lines" ("id", "receipt_id", "order_line_id", "quantity_milli", "unit_cost")
SELECT gen_random_uuid(), r."id", l."id", l."received_milli", COALESCE(l."received_cost", l."unit_cost")
FROM "purchase_receipts" r JOIN "purchase_order_lines" l ON l."order_id" = r."order_id"
WHERE l."received_milli" > 0;
