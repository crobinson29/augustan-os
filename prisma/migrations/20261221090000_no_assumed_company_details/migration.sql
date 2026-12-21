-- No company detail is assumed: a company's payroll state is always chosen on the website.
ALTER TABLE "payroll_settings" ALTER COLUMN "work_state" DROP DEFAULT;

-- Account descriptions from the chart template no longer name a POS brand.
UPDATE "ledger_accounts" SET "description" = 'E.g. the POS subscription.'
WHERE "description" = 'E.g. the Toast subscription.';
UPDATE "ledger_accounts" SET "description" = 'Small differences between what customers paid and what they owed (the POS''s "unpaid orders").'
WHERE "description" IN (
  'Small differences between what customers paid and what they owed (Toast''s "unpaid orders").'
);
