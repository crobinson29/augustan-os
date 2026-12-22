-- AlterTable
ALTER TABLE "chat_messages" ADD COLUMN     "doc_details" JSONB,
ADD COLUMN     "document_id" UUID;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

