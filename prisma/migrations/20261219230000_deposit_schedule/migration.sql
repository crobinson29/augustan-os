-- CreateEnum
CREATE TYPE "DepositSchedule" AS ENUM ('MONTHLY', 'SEMIWEEKLY');

-- AlterTable
ALTER TABLE "payroll_settings" ADD COLUMN     "deposit_schedule" "DepositSchedule" NOT NULL DEFAULT 'MONTHLY';

