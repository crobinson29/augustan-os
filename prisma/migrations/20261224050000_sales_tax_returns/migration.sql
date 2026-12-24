-- A company can have more than one sales tax return (e.g. a city tax filed apart from the state's).
-- Each return keeps its own shop rates and filings.

-- Returns get a name and an order.
ALTER TABLE "sales_tax_settings" ADD COLUMN "name" TEXT NOT NULL DEFAULT 'Sales tax',
ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;
DROP INDEX "sales_tax_settings_entity_id_key";
CREATE UNIQUE INDEX "sales_tax_settings_entity_id_name_key" ON "sales_tax_settings"("entity_id", "name");
CREATE INDEX "sales_tax_settings_entity_id_position_idx" ON "sales_tax_settings"("entity_id", "position");

-- Rates typed in before a company set up sales tax: give that company a return (monthly, due the 20th,
-- from the first rate's month, on its 2200 / sales tax account) so the rates aren't lost; nothing is filed.
INSERT INTO "sales_tax_settings" ("id", "entity_id", "frequency", "due_day", "start_date", "tax_account_id", "updated_at")
SELECT gen_random_uuid(), l.entity_id, 'MONTHLY', 20, date_trunc('month', MIN(r.from_date))::date,
  (SELECT a.id FROM "ledger_accounts" a WHERE a.entity_id = l.entity_id AND a.type = 'LIABILITY' AND a.archived_at IS NULL
     ORDER BY (a.code = '2200') DESC, (a.name ILIKE '%sales tax%') DESC, a.code LIMIT 1),
  NOW()
FROM "shop_tax_rates" r JOIN "locations" l ON l.id = r.location_id
WHERE NOT EXISTS (SELECT 1 FROM "sales_tax_settings" s WHERE s.entity_id = l.entity_id)
  AND EXISTS (SELECT 1 FROM "ledger_accounts" a WHERE a.entity_id = l.entity_id AND a.type = 'LIABILITY' AND a.archived_at IS NULL)
GROUP BY l.entity_id;

-- Rates belong to a return.
ALTER TABLE "shop_tax_rates" ADD COLUMN "settings_id" UUID;
UPDATE "shop_tax_rates" r SET "settings_id" = s.id
FROM "locations" l JOIN "sales_tax_settings" s ON s.entity_id = l.entity_id
WHERE l.id = r.location_id;
-- Only possible for a company with no liability account at all: such a rate could never be used.
DELETE FROM "shop_tax_rates" WHERE "settings_id" IS NULL;
ALTER TABLE "shop_tax_rates" ALTER COLUMN "settings_id" SET NOT NULL;
DROP INDEX "shop_tax_rates_location_id_from_date_key";
CREATE UNIQUE INDEX "shop_tax_rates_location_id_settings_id_from_date_key" ON "shop_tax_rates"("location_id", "settings_id", "from_date");
ALTER TABLE "shop_tax_rates" ADD CONSTRAINT "shop_tax_rates_settings_id_fkey" FOREIGN KEY ("settings_id") REFERENCES "sales_tax_settings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Filings belong to a return.
ALTER TABLE "sales_tax_filings" ADD COLUMN "settings_id" UUID;
UPDATE "sales_tax_filings" f SET "settings_id" = s.id FROM "sales_tax_settings" s WHERE s.entity_id = f.entity_id;
ALTER TABLE "sales_tax_filings" ALTER COLUMN "settings_id" SET NOT NULL;
DROP INDEX "sales_tax_filings_entity_id_period_start_key";
CREATE UNIQUE INDEX "sales_tax_filings_settings_id_period_start_key" ON "sales_tax_filings"("settings_id", "period_start");
CREATE INDEX "sales_tax_filings_entity_id_idx" ON "sales_tax_filings"("entity_id");
ALTER TABLE "sales_tax_filings" ADD CONSTRAINT "sales_tax_filings_settings_id_fkey" FOREIGN KEY ("settings_id") REFERENCES "sales_tax_settings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
