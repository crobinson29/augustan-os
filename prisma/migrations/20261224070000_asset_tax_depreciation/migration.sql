-- AlterTable
ALTER TABLE "fixed_assets" ADD COLUMN     "tax_bonus_bp" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "tax_class" TEXT,
ADD COLUMN     "tax_convention" TEXT NOT NULL DEFAULT 'HALF_YEAR',
ADD COLUMN     "tax_section_179" BIGINT NOT NULL DEFAULT 0;

