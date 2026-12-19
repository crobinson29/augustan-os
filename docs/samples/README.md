# Sample import files

Made-up files for trying the import page (Transactions → Import) with the demo company.

- `toast-daily-sales-sample.csv`: Dec 1–7, 2026 for the four demo shops. One row per shop per
  day; every row adds up (card + cash + gift cards = net sales + tax + tips).
- `bank-statement-sample.csv`: Dec 1–10, 2026 for the operating bank account: Toast card
  payouts, rent, supplies, payroll, utilities, a cash deposit and fees. The last line
  ("FREEZER PRO REFRIGERATION") has no suggested category on purpose, to show choosing one.

The Toast file's columns are a best guess at Toast's daily sales export. Once we have a real
export from a shop, the importer will be adjusted to read it exactly.
- `toast-monthly-summary-sample.xlsx`: a made-up Toast "Sales Summary" for the demo's Riverside
  shop, December 2026, laid out like a real Toast export (sheets "All data", "Revenue summary",
  "Net sales summary", "Payments summary", "Unpaid orders summary"…), for the **Toast monthly
  summary** tab. It includes discounts, gift cards sold and used, a Scan to Pay payment and
  $1.25 of unpaid orders (customers paid that much more than owed). If you have already
  imported the daily sample, Riverside's December is refused here, since its days are in.
  It was made with `toastSummarySheets` in `tests/support/make-xlsx.ts`.
- `quickbooks-trial-balance-sample.csv`: a QuickBooks-style trial balance as of Nov 30, 2025,
  for Chart of accounts → Opening balances → Fill from QuickBooks. Some names don't match
  Augustan accounts on purpose (Checking, Petty Cash, Inventory Asset, SBA Loan), to show
  choosing the account for each. The income and expense lines go into retained earnings.
  Its round numbers are made up; they no longer match the demo, whose books now start a
  year earlier (opening balances on Nov 30, 2024). Try it on a new company, not the demo.
