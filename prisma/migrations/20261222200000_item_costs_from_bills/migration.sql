-- AlterTable
ALTER TABLE "inventory_item_costs" ADD COLUMN     "bill_id" UUID;

-- AddForeignKey
ALTER TABLE "inventory_item_costs" ADD CONSTRAINT "inventory_item_costs_bill_id_fkey" FOREIGN KEY ("bill_id") REFERENCES "invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

