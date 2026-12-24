-- DropForeignKey
ALTER TABLE "vendor_payment_entries" DROP CONSTRAINT "vendor_payment_entries_payment_id_fkey";

-- AddForeignKey
ALTER TABLE "vendor_payment_entries" ADD CONSTRAINT "vendor_payment_entries_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "invoice_payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

