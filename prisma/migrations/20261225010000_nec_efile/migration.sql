-- CreateTable
CREATE TABLE "iris_templates" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "form" TEXT NOT NULL,
    "headers" TEXT[],
    "dashes" BOOLEAN NOT NULL DEFAULT false,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "iris_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "nec_filings" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "filed_on" DATE NOT NULL,
    "receipt_id" TEXT NOT NULL,
    "forms" INTEGER NOT NULL,
    "total" BIGINT NOT NULL,
    "note" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "nec_filings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "iris_templates_organization_id_form_key" ON "iris_templates"("organization_id", "form");

-- CreateIndex
CREATE INDEX "nec_filings_entity_id_year_idx" ON "nec_filings"("entity_id", "year");

-- AddForeignKey
ALTER TABLE "iris_templates" ADD CONSTRAINT "iris_templates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "nec_filings" ADD CONSTRAINT "nec_filings_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

