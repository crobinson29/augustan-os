-- The Augustan OS home (/os) is now what "Augustan OS Operations" described (workflows and AI
-- agents across the business), so that coming-soon division goes, unless someone subscribed to it.
DELETE FROM "division_cost_lines" WHERE "division_id" IN (SELECT "id" FROM "divisions" WHERE "slug" = 'operations');
DELETE FROM "divisions" d WHERE d."slug" = 'operations'
  AND NOT EXISTS (SELECT 1 FROM "division_subscriptions" s WHERE s."division_id" = d."id")
  AND NOT EXISTS (SELECT 1 FROM "division_prices" p WHERE p."division_id" = d."id");
