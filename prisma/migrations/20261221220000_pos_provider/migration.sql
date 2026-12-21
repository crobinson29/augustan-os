-- CreateEnum
CREATE TYPE "PosProvider" AS ENUM ('TOAST', 'SQUARE');

-- AlterTable
ALTER TABLE "toast_connections" ADD COLUMN     "provider" "PosProvider" NOT NULL DEFAULT 'TOAST';

