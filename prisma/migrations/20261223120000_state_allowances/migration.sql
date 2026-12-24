-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "state_allowances" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "state_dependents" INTEGER NOT NULL DEFAULT 0;

