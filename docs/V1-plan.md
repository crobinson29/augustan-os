# Augustan V1 Plan

_Last updated: 2026-12-18_

## Goal

Augustan V1 is a **financial intelligence and business management** application: the
foundation the rest of Augustan OS (AI research, company knowledge, agents, workflows,
enterprise integrations) will be built on.

## Who it is for

- **Usable by companies of any size.** A small business can sign up and use it the same day.
- **Built for large enterprises eventually.** Subsidiaries, multiple currencies, approvals,
  detailed permissions, and company sign-in (SSO) switch on as a customer needs them.

**Design rule: simple by default, powerful when switched on.** Behind the scenes there is
one system: a small company is just an organization with one entity, one currency and
basic roles.

## How Augustan is different

Augustan takes inspiration from data platforms like Palantir (a connected model of the
whole business, strong security, AI on top of real company data) but stands apart on:

1. **Finance-native, with nothing hidden.** Built around the company's books. Every number
   in every report can be clicked through to the transactions and documents behind it.
2. **AI that explains itself.** Every AI answer or suggestion shows its sources and
   reasoning. AI can draft actions, but a person approves them.
3. **Fast, self-serve setup.** Useful in days, not months, without consultants.
4. Secondary: easy to get data in and out (no lock-in), and clear published pricing.

## First trial customer

A franchisee running **4 ice cream shops** (franchise locations of a brand he doesn't own).

- **Today:** QuickBooks for the books, Toast as the register (POS).
- **Trial approach:** run Augustan alongside QuickBooks and check the numbers match before relying on it.
- **What matters most for him:**
  - profit & loss per shop and for all four combined
  - daily sales imported from Toast exports (an automatic Toast connection comes later)
  - franchise fees (royalty and marketing fees, usually a % of sales) tracked per shop
  - bank statement import
- **Still to confirm:** are the four shops one company, or each its own LLC?
- **Rough target:** a usable trial after M0–M3 plus putting the app online (about 6–9 weeks
  at a few sessions per week).

## Core concept: double-entry accounting

Every money movement is recorded in at least two accounts that balance.
Paying $100 for software means: Bank goes down $100, Software Expense goes up $100.
The system refuses any entry that doesn't balance, so the books can always be checked.
Users don't need to think in debits and credits; the screens ask simple questions.

## Foundations that apply to everything

- **Money is never stored as a decimal number** like 10.10, which computers round slightly
  wrong. We use whole cents or an exact decimal type.
- **Audit trail:** every change records who, what and when.
- **Linked records:** an invoice links to its customer, payments and journal entries,
  the early form of the Augustan "object model" that later AI features will use.
- **Organizations → entities:** each organization has one or more legal entities, and
  every record belongs to one. Customers' data is strictly separated.
- **Multi-currency ready:** every amount stores its currency.

## Milestones

Each milestone ends with something you can open and use.

### M0: Foundation
- [x] PostgreSQL database connected through Prisma (local PostgreSQL 18 for development;
      hosted free tier when we put the app online)
- [x] Sign-in and user accounts (email + password, Better Auth), with sign-up and an
      onboarding step that creates the organization, first company and locations
- [ ] Invite team members to an organization; switch between organizations
- [ ] Password reset by email (needs an email-sending service)
- [x] Organizations, entities, locations, members and roles (owner, admin, member, viewer):
      database tables and demo data
- [x] Role checks available everywhere (`src/lib/session.ts`: `requireMember`, `requireRole`);
      each new screen and action must use them
- [x] Audit log table and helper (`src/lib/audit.ts`)
- [x] App layout: sidebar navigation and page shell
- [x] Money helper with automated tests proving exact math (`src/lib/money.ts`)

### M1: Chart of accounts
- [x] Accounts grouped into Assets, Liabilities, Equity, Income, Expenses, plus report
      groups (current assets, cost of goods sold, operating expenses…)
- [x] Default list created for each new entity: "General business" or
      "Food & beverage franchise" (royalties, brand fund, gift cards, card deposits)
- [x] Add, edit, archive and restore accounts (admins and owners), all audited;
      codes follow one numbering scheme across entities (1 assets … 5–7 expenses)
- [x] Refuse changing an account's type once it has transactions (with M2)

### M2: Transactions
- [x] Simple "money in / money out / transfer" form
- [x] Balanced double-entry journal lines behind the scenes; unbalanced entries rejected
      (checked in code and again by the database)
- [ ] Original currency plus exchange rate on each transaction (later: not needed by the
      pilot, who works only in USD)
- [x] Searchable transaction list with location filter; mistakes fixed by reversing
      (entries are never edited or deleted, so the history can be trusted)
- [x] Bank statement import from CSV: columns found by name, categories suggested,
      reviewed before recording; re-importing a file never doubles anything
- [x] Toast daily sales import (card, cash, gift cards, sales, tax, tips per shop per day)
- [ ] Adjust the Toast importer to a real export from one of the pilot shops
- [x] Locations (e.g. each shop) on every transaction, for per-location reports
- [x] A month of realistic demo transactions for the four demo shops
- [x] Franchise fees (royalty / marketing % of sales) checked per location against what
      was recorded; missing fees recorded as owed to the brand
- [ ] Optional approvals (submitted → approved → recorded), off by default (later: for
      larger teams)

### M3: Reports and dashboard
- [x] Profit & Loss for any date range, with a column per shop and profit margins
- [x] Balance Sheet on any date, with a balance check
- [x] Cash flow summary (where cash came from and went)
- [x] Per-entity and combined (consolidated) views (combined needs one shared currency;
      not yet tried with real multi-company data)
- [x] Every report number clicks through to its transactions (account detail page)
- [x] Dashboard: cash, sales, costs, profit, sales vs costs by month, profit by shop
- [x] Opening balances: typed in, or filled from a QuickBooks trial balance export;
      the balancing figure goes to retained earnings
- [x] Year-end close (Chart of accounts → Year-end close): the year's profit moves into
      retained earnings and the year is locked; owners can reopen the latest close. Profit &
      loss reports leave closing entries out, so a closed year still shows what happened
- [ ] Try the trial balance import with the pilot's real QuickBooks export

### M4: Business management
- [x] Customers and vendors (shared by all companies), with what each owes you or you owe them
- [x] Invoices: drafts, recording (receivable and income), PDF download, full or partial
      payments, undoing a payment, voiding; overdue and due-soon totals
- [x] Bills: the same flow for what vendors charge you (costs and accounts payable)
- [ ] Later: emailing invoices from Augustan (needs an email service), repeating invoices,
      credit notes and discounts

### M5: Financial modeling
- [x] Budgets and budget-vs-actual: a budget per company, year, shop, account and month
      (Reports → Budget vs actual → Edit budget), compared with the books for any period
- [ ] Forecasts and "what if" scenarios

## After V1

- AI assistant that answers questions about the business in plain English, with sources
- Automatic bank connections
- Company sign-in (SSO) and security certifications (e.g. SOC 2)
- Automated workflows and AI agents (with human approval)
- Enterprise integrations
