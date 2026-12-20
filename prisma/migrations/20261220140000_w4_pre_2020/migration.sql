-- CreateEnum
CREATE TYPE "W4Form" AS ENUM ('CURRENT', 'PRE_2020');

-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "w4_allowances" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "w4_form" "W4Form" NOT NULL DEFAULT 'CURRENT';

