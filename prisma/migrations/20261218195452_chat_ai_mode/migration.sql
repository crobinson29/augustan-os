-- AlterTable
ALTER TABLE "chat_messages" ADD COLUMN     "input_tokens" INTEGER,
ADD COLUMN     "mode" TEXT NOT NULL DEFAULT 'rules',
ADD COLUMN     "model" TEXT,
ADD COLUMN     "output_tokens" INTEGER,
ADD COLUMN     "tool_calls" JSONB;
