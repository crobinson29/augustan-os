# Sample import files

Made-up files for trying the import page (Transactions → Import) with the demo company.

- `toast-daily-sales-sample.csv`: Dec 1–7, 2026 for the four demo shops. One row per shop per
  day; every row adds up (card + cash + gift cards = net sales + tax + tips).
- `bank-statement-sample.csv`: Dec 1–10, 2026 for the operating bank account: Toast card
  payouts, rent, supplies, payroll, utilities, a cash deposit and fees. The last line
  ("FREEZER PRO REFRIGERATION") has no suggested category on purpose, to show choosing one.

The Toast file's columns are a best guess at Toast's daily sales export. Once we have a real
export from a shop, the importer will be adjusted to read it exactly.
