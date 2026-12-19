# Sample import files

Made-up files for trying the import page (Transactions → Import) with the demo company.

- `toast-daily-sales-sample.csv` (tab **POS Daily Summary**): Dec 1–7, 2026 for the four demo shops. One row per shop per
  day; every row adds up (card + cash + gift cards = net sales + tax + tips).
- `bank-statement-sample.csv`: Dec 1–10, 2026 for the operating bank account: Toast card
  payouts, rent, supplies, payroll, utilities, a cash deposit and fees. The last line
  ("FREEZER PRO REFRIGERATION") has no suggested category on purpose, to show choosing one.

- `square-transactions-sample.csv` (tab **POS Daily Summary**): a made-up Square
  "Transactions CSV" (Square Dashboard → Transactions → Export → Transactions CSV), with all of
  Square's columns, one row per payment: 25 payments at Downtown and Lakeside on Dec 8–9, 2026,
  with a discount, a gift card sold, a partial refund, a full refund and Square's card fees.
  They add up to 4 shop-days. Real shops have hundreds of payments a day; that works the same.

The POS Daily Summary tab guesses each column by its name and shows the guesses under
**Columns**, so a file from another POS (Clover, or anything with a date, net sales, tax and
payments) can be read by choosing its columns there.
- `toast-monthly-summary-sample.xlsx`: a made-up Toast "Sales Summary" for the demo's Riverside
  shop, December 2026, laid out like a real Toast export (sheets "All data", "Revenue summary",
  "Net sales summary", "Payments summary", "Unpaid orders summary"…), for the **POS Monthly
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
- `bank-statement-sample.qfx`: the same 17 bank lines as the CSV, as the Quicken file (OFX)
  many banks offer. It ends with the bank's balance on Dec 10 ($299,994.13), so the preview
  shows a balance check against the books. After importing every line (pick a category for the freezer repair), a $645.25 gap
  is left on purpose:
  the demo books have December customer payments that this file leaves out. Use
  either the CSV or the QFX, not both: the QFX lines carry the bank's own ids, so importing
  both would record every line twice.
