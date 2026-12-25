@AGENTS.md

# Augustan Financial Intelligence V1: instructions for Claude

Augustan OS is an AI-powered business operating system. **V1 is financial intelligence** for a
small multi-location business, built so it can grow into an enterprise product later.
The full product plan is in [docs/V1-plan.md](docs/V1-plan.md); this file is the working brief.

V1 has four parts:

1. **Dashboard**: cash, sales, costs, profit and key ratios at a glance.
2. **Chat command center**: ask questions in plain English, get answers with sources.
3. **Financial calculation tools**: exact, tested calculations that the dashboard, reports
   and chat all share.
4. **Sample company data**: one fictional company, realistic enough to demo every screen.

## Who you are working with

- The user is a **beginner programmer on Windows PowerShell**. Act as lead engineer.
- Explain each step in plain language. Define a technical term the first time you use it.
- Give terminal commands in **PowerShell** syntax, one command per code block, and say what
  each one does before the user runs it. Never use `&&` (it fails in Windows PowerShell 5.1);
  use `;` or separate blocks.
- Show findings and a plan before large changes. Don't commit or push unless asked.

## Hard rules

- **Free tiers only.** Don't add a paid service, paid plan or paid API without asking first,
  and state the cost in dollars. Prefer code we write over new packages.
- **Money is never a decimal number.** Amounts are whole cents in a `bigint`
  (see [src/lib/money.ts](src/lib/money.ts)). Percentages are basis points (600 = 6%) or are
  computed from bigints at display time only.
- **Every number is traceable.** Anything shown on the dashboard, in a report or in a chat
  answer links to the transactions or report behind it.
- **The books are append-only.** Journal entries are never edited or deleted; mistakes are
  fixed by reversing (`reverseEntry` in [post-entry.ts](src/modules/finance/post-entry.ts)),
  or edited with `correctEntry` (reverses the original on its own date and saves the new version).
  All posting goes through `postEntry`, which rejects unbalanced entries.
- **Access checks everywhere.** Every page, server action and chat tool starts with
  `requireMember()` or `requireRole()` from [src/lib/session.ts](src/lib/session.ts) and only
  reads the current organization's data. Record changes with `recordAudit`
  ([src/lib/audit.ts](src/lib/audit.ts)).
- **AI never acts alone.** The chat may read and calculate. It may *draft* a change, but a
  person must approve it before anything is recorded.
- **Tests for every calculation.** New money or ratio logic gets a Vitest test in `tests/`.
- Don't copy Palantir's product, names or branding. Borrow ideas, stay different.

## The stack (already installed: don't swap pieces out)

| Piece | What it is | Notes |
|---|---|---|
| Next.js 16.5 (App Router) + React 19.3 + TypeScript | The web app | **Newer than your training data.** Read `node_modules/next/dist/docs/` before writing Next.js code. |
| Tailwind CSS 4 | Styling | Configured through `@tailwindcss/turbopack` in `next.config.ts` |
| PostgreSQL + Prisma 7 | Database | Local PostgreSQL for development; Neon free tier online. Client is generated into `src/generated/prisma` |
| Better Auth | Sign-in (email + password) | Invite-only online unless `ALLOW_SIGNUP="true"` |
| Vitest 5 | Automatic tests | `npm test` |
| Hand-drawn SVG charts | [src/components/charts.tsx](src/components/charts.tsx) | No chart library. Follow the dataviz skill's palette |
| Vercel (Hobby) | Hosting | See [docs/DEPLOY.md](docs/DEPLOY.md) |

Next.js 16 patterns this code already uses: `src/proxy.ts` (not `middleware.ts`),
`cacheComponents: true` (wrap anything that reads the request or database in `<Suspense>`),
`searchParams` and `params` are Promises you `await`, and the global `PageProps<"/route">` type.

## Design

The approved design is [docs/design/augustan-finance-prototype.html](docs/design/augustan-finance-prototype.html)
(open it in a browser). Match its look; its numbers and sample data are made up, ours come
from the books.

- **Look:** navy sidebar (`#0b1220`), light grey page (`#f5f6f8`), white cards with a thin
  grey border and 10px corners, Inter font. Blue (`#1e6bff`) only as an accent: buttons,
  links, the active sidebar item, the main chart series. No glow, gradients or heavy
  shadows. Red, amber and green only for bad, warning and good. Light and dark mode.
- **Flow (changed 2026-12-22, user request):** Sign in / create account → the **Augustan OS home** (`/os`) → a division from
  its sidebar's **Divisions** drop-down (only Finance for now). The Finance sidebar's "‹ Augustan OS" button goes back.
- **Keep our current sidebar** (its sections and links); restyle it, don't redesign it.
- Restyle one page at a time with Tailwind classes in our existing components; no new
  packages or paid tools. Run `npm test` after each page.

## How the code is organized

| Folder | What's in it |
|---|---|
| `src/app/(app)/` | Signed-in pages: dashboard (`page.tsx`), accounts, transactions, imports, franchise fees, reports, settings |
| `src/app/(auth)/` | Sign-in, sign-up, onboarding |
| `src/modules/finance/` | Accounting logic: journal, posting, reports, imports, franchise fees, opening balances |
| `src/modules/operations/` | Customers and vendors, invoices and bills: calculations (`invoices.ts`), posting (`invoice-posting.ts`), PDF (`invoice-pdf.ts`) |
| `src/lib/` | Shared helpers: money, database, session/roles, audit, CSV |
| `src/components/` | Reusable screen pieces: sidebar, charts, forms, page header |
| `prisma/` | `schema.prisma` (tables), `migrations/`, `seed.ts` (sample data) |
| `tests/` | Vitest tests |
| `docs/` | Plan, deploy guide, sample CSV files |

Logic goes in `src/modules/`, not in pages. Pages load data, call module functions and render.
Keep pure calculations (no database) separate from data loading so they can be tested.

## Commands (PowerShell, from the project folder)

```powershell
npm install            # download the packages listed in package.json
npm run db:migrate     # create/update the database tables
npm run db:seed        # add the sample company (safe to run twice)
npm run dev            # start the app at http://localhost:3000
npm test               # run the automatic checks
npm run test:isolation # build, then prove two organizations can't see each other (local test database)
npm run lint           # check for common code mistakes
npm run build          # check the app builds for production
npm run db:studio      # browse the database in the browser
```

After editing `prisma/schema.prisma`: `npm run db:migrate -- --name what_changed`, then restart
`npm run dev`. Before saying a change is done, run `npm test`, `npm run lint` and `npm run build`.
(Vitest's disk cache is off in `vitest.config.mts` (`fsModuleCache: false`): a stale copy
made every test file fail with "reading 'config'". Keep it off. The same error still shows up
now and then on the first run after files change; running `npm test` again clears it. It happens most after `prisma generate`, a build or many changed
files, and can fail every file once more: just run it again (deleting `node_modules/.vite/vitest` doesn't prevent it). When it keeps
failing from Git Bash, run `npm test` once from PowerShell (folder `c:\Users\carso\atlas-os`): that clears it.
Shared test code lives in `tests/support/`.)

## Status: what's built and what's missing

_Checked 2026-12-21: 955 tests passing, plus 126 organization-isolation tests (`npm run test:isolation`)._

### 1. Dashboard: mostly built

Built ([src/app/(app)/page.tsx](src/app/(app)/page.tsx)): cash today, net sales, costs, net
profit with margin and change vs the period before; cost ratio tiles; 12-month sales vs costs
chart; profit by shop; date range picker; per-company or combined view; every number clicks
through.
Behind it: P&L, balance sheet, cash flow and ledger reports.

Missing:
- [x] Ratio tiles: food cost %, labor %, prime cost %, franchise fees %, each naming the
      shop that stands out (or "All shops 8.0%" when none does)
- [x] Any date range (same picker as Reports; default last month), compared with the
      period before only when the books cover all of it (`comparisonPeriod`; otherwise
      "No records before …"); 12-month chart
- [x] A question box that opens Ask Augustan
- [x] "Against budget" row: net sales, food & packaging, labor and net profit against
      budget (green better, red worse), each naming the shop that stands out
      (`budgetStandout`; profit compared in dollars, since a slow month's small profit
      budget makes percentages meaningless); stops at the end of last month when the period
      runs into the current one; one plain line when there's no budget
- [x] **Compare with last year** (asked for by the pilot): each money and ratio tile has a
      drop-down with the same days a year earlier (`priorYearPeriod`, `yearEarlier` in
      calculators.ts; "No records for the same days last year" when the books don't reach
      back), the change (profit in dollars, ratios in points) and a 12-month this year vs
      last year chart (`YearCompareChart`, data from `monthlyAccountTotals`). Cash compares
      with the same day last year. Budget tiles have none.
- [x] Restyled to the design: white cards, a **Needs attention** card (the
      `needs_attention` tool's findings, last 12 finished months, each linking to its source)

### 2. Chat command center: command mode and optional AI mode built

**Ask Augustan** (`/command`, sidebar under Finance):
- [x] **Command mode, free.** [command.ts](src/modules/finance/command.ts) (tests in
      `tests/command.test.ts`) reads a question with simple rules: picks the tool by
      keywords, finds the period ("in July", "last 3 months", "Q3"), the shop (full name or
      code) and, for what-ifs, the changes ("prices up 5%", "10% fewer customers"). Shows
      "Understood as: …", the answer card, and a "Change the details" link to the
      calculator. Unknown questions get example questions, never a guess. Costs $0.
- [x] **Trends** ("what trends are worth addressing?", "better than last year?", "labor trend
      at Lakeside"): the `trends` tool compares a period (default the last 12 finished months)
      with the same months last year, so seasons don't count. [trends.ts](src/modules/finance/trends.ts)
      (tests in `tests/trends.test.ts`): sales up or down 2%+, a shop falling 2%+ or 5 points
      behind the business, growth slowing in the last 3 months, food/labor/prime cost and net
      margin moving 1 point+ (a shop only when 1 point away from the middle shop), cost lines
      up 15%+ and 10 points faster than sales (or new, or down 15%+) by $1,000+. Worth
      addressing first, then going well; each finding has a sentence (`ToolFigure.detail`)
      and a link. On the demo: Lakeside labor +2.9 pts (12 of 12 months), new repairs cost,
      sales +8.8%, margin +1.5 pts.
- [x] Follow-ups: "and in August?", "what about the Mall?", "all shops" reuse the last
      question's tool, period and shop (shown as "Follow-up: …").
- [x] Comparing shops: two or more shops named ("Lakeside vs the Mall in July"), or words
      like "compare", "side by side", "each shop", pick `compare_shops` (shops kept in the
      order asked; none named means all). "and in August?" keeps the shops; "what about
      Riverside?" goes back to that one shop. Tools that need one shop (break-even, what-if,
      runway, forecast, franchise fees) say so instead of guessing.
- [x] "What needs attention?" (also "any problems", "red flags", "what's wrong"): the
      `needs_attention` tool, last 12 finished months by default. Findings come from
      [attention.ts](src/modules/finance/attention.ts) (tests in `tests/attention.test.ts`):
      franchise fees recorded short (months due by the 10th of the next month), a shop whose
      labor or food cost is 4+ points above the others, a month whose food cost is 2+ points
      above the median month. Missing money first, then the biggest amounts; each links to
      its source. On the demo it finds the three planted problems plus November's catering
      invoices, whose franchise fees the demo data never charged ($130.08 and $28.78).
- [x] Every chat answer is labelled: **Calculated** (rules and tools, `AnswerLabel` in
      [tool-result.tsx](src/components/tool-result.tsx)) or **AI answer**. Free mode never
      writes advice or "AI reasoning"; that only comes from AI mode, labelled as such.
- [x] **AI mode, optional, paid** (approved by the user 2026-12-18, with Haiku). The Claude
      API has **no free tier**. [ai-chat.ts](src/modules/finance/ai-chat.ts) is the pure
      part (settings, tool definitions, the tool-use loop; tests in `tests/ai-chat.test.ts`
      use a fake Claude, so they cost nothing). [ai-assistant.ts](src/modules/finance/ai-assistant.ts)
      connects it to `@anthropic-ai/sdk` and `runTool`. Off unless `ANTHROPIC_API_KEY` is
      in `.env`; model from `AUGUSTAN_AI_MODEL` (default `claude-haiku-5-5`, $0.10 / $0.50 per
      million tokens; `claude-opus-5-5` is $4 / $20). Effort "low", prompt caching on.
      "Ask" uses the free rules and calls the AI only when they can't place a question;
      "Ask AI" always uses it. Each AI answer lists the tool results it used (`toolCalls`),
      its tokens and rough cost; if the AI fails, the free answer is shown with the reason.
      Read the `claude-api` skill before changing it. Never give the AI tools that write.
- [x] Only demo data goes to an AI service: `aiSettings` allows the `demo-creamery`
      organization, plus slugs in `AI_ALLOWED_ORGS` once a real company's owner agrees.
- [x] Chat history per user and organization in the `chat_messages` table (`ChatMessage`
      in the schema). Questions post to the `ask` server action
      ([command/actions.ts](src/app/(app)/command/actions.ts)); the page shows the last 20,
      re-runs the newest answer live, and "Clear my history" deletes only your own.

### 3. Financial calculation tools: partly built

Built: P&L and balance sheet builders and `margin()`
([reports.ts](src/modules/finance/reports.ts)), account totals, monthly totals and cash
([report-data.ts](src/modules/finance/report-data.ts)), franchise fee math and checks
([franchise-fees.ts](src/modules/finance/franchise-fees.ts),
[fee-check.ts](src/modules/finance/fee-check.ts)), exact money helpers.

Missing:
- [x] [calculators.ts](src/modules/finance/calculators.ts) (tests in
      `tests/calculators.test.ts`): cost breakdown (variable vs fixed), food cost %,
      labor %, prime cost %, franchise fees %, net margin, break-even sales, average per
      day, percent change, cash runway, trailing-average forecast, what-if. Percentages
      are basis points (show with `formatRate`); "can't work it out" is `null`.
- [x] [tools.ts](src/modules/finance/tools.ts): eleven named tools, plus eight from Module 9 (profit_and_loss,
      cost_ratios, break_even, what_if, cash_runway, sales_forecast, franchise_fees,
      budget_vs_actual, compare_shops, needs_attention, trends). `compare_shops` returns a table (`ToolResult.table`,
      one column per shop, the shop that stands out in red) built by `compareShops` in
      [shop-compare.ts](src/modules/finance/shop-compare.ts) (tests in
      `tests/shop-compare.test.ts`); its "shops" input is read by `parseShops`.
      `runTool(name, input)` checks access (`requireMember`) first; each result has an
      answer, figures, method, source links and notes. Inputs are typed text read by
      [tool-inputs.ts](src/modules/finance/tool-inputs.ts) (periods like "last month",
      "July", "Q3"; shops by name or code; "+5%"), tested in `tests/tool-inputs.test.ts`.
      Try them on the **Calculators** page (`/tools`); results show with
      `ToolResultCard` ([src/components/tool-result.tsx](src/components/tool-result.tsx)),
      which the chat should reuse.
- [x] Seasonal sales forecast (`seasonalForecast`): same month last year × the last three
      months vs a year earlier; last year as it was when there's no year-earlier data (the
      demo's case); the recent average only when last year's month is missing.
- [x] Budgets and budget vs actual (M5 in the plan): tables `budgets` and
      `budget_lines` (one budget per company per calendar year; amounts per account, shop
      and month, in P&L direction) and pure calculations in
      [budgets.ts](src/modules/finance/budgets.ts) (tests in `tests/budgets.test.ts`).
      Budget entry screen `/reports/budget/edit` (admins and owners): company, year and
      shop (or "Whole company"); a grid of accounts × months; "Fill from last year ±%"
      (whole dollars), a yearly total typed in the Year column is spread over the months,
      paste from a spreadsheet. Saving goes through `saveBudget`
      ([budget-data.ts](src/modules/finance/budget-data.ts)), audited per changed account.
      **Budget vs actual** tab on Reports (`/reports/budget`): same company and date
      picker plus a shop filter; net sales / gross profit / net profit tiles, "Biggest
      misses" (`biggestMisses`), and budget, actual, difference and % per account, green
      when better than budget and red when worse. Actuals click through to the ledger;
      part months count by days. Budget lines point at shops and accounts, so anything that
      deletes a company must delete its budgets first (the demo reset does).

### 4. Sample company data: a full year built

Built ([prisma/seed.ts](prisma/seed.ts) saves what [prisma/demo-data.ts](prisma/demo-data.ts)
builds; tests in `tests/demo-data.test.ts`): **Demo Creamery Group** (fictional), one company
"Demo Creamery LLC", four ice cream shops (Downtown S1, Riverside S2, Mall S3, Lakeside S4),
food-franchise chart of accounts, 6% royalty + 2% brand fund, opening balances on
2024-11-30, and about 8,350 transactions over **two years** (sales one card and one cash entry per shop
per day since Module 2: each week's money shared out by fixed weekday weights, `splitByWeights`, so every
month's totals are exactly what the weekly version gave; order counts per shop-day for the flash), December 2024 to November 2026,
with seasons (July sells about 4× January). The first year (`demoYears`) sells about 8% less
and is built after the second from its own seed, so 2026's numbers stayed exactly the same;
Lakeside was already overstaffed then, but less. Planted findings (`demoFindings`): Riverside's July 2026
royalty is missing, Lakeside is overstaffed (labor about 39% vs 28–34%), and food cost
jumps in August 2026. A 2026 budget (`buildDemoBudget`, 712 amounts) is made from the same
plan without knowing the findings, so Budget vs actual shows them: Lakeside's hourly wages
about 35% over, August food cost about 22% over, Riverside's July royalty 100% under, and
the Mall's July repair over. `npm run db:reset-demo` deletes only the demo organization and
builds it again. Login `demo@augustan.test` (password from `.env`),
or **Try the demo** on your own computer. Sample import files are in
[docs/samples/](docs/samples/).

Missing:
- [ ] Nothing left for V1. Keep the seed safe to run twice and always producing the same
      numbers.

### Other open items from the plan

Forecasts and "what if"
scenarios (rest of M5), testing imports against the pilot's real Toast and QuickBooks files.

Built since: **year-end close** ([year-end.ts](src/modules/finance/year-end.ts), page
`/accounts/year-end`): closing entries (kind `YEAR_END_CLOSE`) and their reversals are left
out of every profit & loss figure through `notClosingEntry` (and the same rule in raw SQL);
`postEntry` refuses dates on or before `Entity.booksClosedThrough`. **M4**: customers and
vendors (`/customers`), invoices (`/invoices`) and bills (`/bills`) share one `Invoice`
table and one set of screens ([src/components/invoices/](src/components/invoices/)). Their
entries (kinds `INVOICE`, `BILL`, `PAYMENT`) can only be undone from the invoice or bill.
PDFs come from our own small writer ([src/lib/pdf.ts](src/lib/pdf.ts)), no package.

## Suggested build order

1. ~~Calculation functions + tests (part 3).~~ Done.
2. ~~12 months of sample data (part 4).~~ Done.
3. ~~Dashboard ratio tiles and date range (part 1).~~ Done.
4. ~~Tools list, Calculators page and the free command-mode chat.~~ Done.
5. ~~Seasonal sales forecast.~~ ~~Chat history and follow-up questions.~~ Done.
6. ~~Optional AI mode (approved, Haiku).~~ Done.
7. ~~Budgets and budget vs actual (M5).~~ Done.
8. ~~Budget tool for Ask Augustan.~~ Done: `budget_vs_actual` (budget words such as "budget",
   "on track", "against plan", "targets" pick it in command mode; AI mode gets it from the
   tool list). Its answer comes from `budgetAnswer`; a period running into the unfinished
   current month stops at the end of last month (`completedPeriod`), and costs of at least
   1% of budgeted sales with nothing recorded are pointed out (`nothingRecorded`).
9. ~~Dashboard budget tiles.~~ Done.
10. ~~Comparing shops in command mode.~~ Done (`compare_shops`).
11. ~~Dashboard "vs the days before" showing nonsense like ▲ 1953%.~~ Fixed (`comparisonPeriod`).
12. ~~Toast monthly summaries (the pilot's real format).~~ Done: Import → **Toast monthly
    summary** reads Toast "Sales Summary" .xlsx files (one shop, one month each; many at once)
    with our own reader [src/lib/xlsx.ts](src/lib/xlsx.ts) and
    [toast-summary.ts](src/modules/finance/toast-summary.ts) (tests in `tests/xlsx.test.ts`,
    `tests/toast-summary.test.ts`, made-up workbooks from `tests/support/make-xlsx.ts`). One
    entry per shop per month, dated its last day: gross sales (4000) and discounts (4900)
    apart, gift cards sold and used (2400), Toast's "Other"/Scan to Pay with card (1100), and
    Toast's "Unpaid orders" cents to 6950 Cash over/short (created with an audit entry if a
    company lacks it; only admins). Refs `toast-month:<shop>:<YYYY-MM>`; a shop's month is
    refused if it was imported, or its days came in through the daily import (and the other
    way round). Entries typed by hand or from the demo data are not detected. Upload limit
    raised to 4 MB (`experimental.serverActions.bodySizeLimit`). Checked against the pilot's
    48 real files (they stay in Downloads, never in git or AI mode): all read and balance.
    **Weekly too** (tab "POS Weekly / Monthly Summary"): any days within one calendar month; a week
    running into the next month is refused with how to split it (`summaryRangeProblem`). Part months
    get refs `toast-sum:<shop>:<from>:<to>` (`summaryRef`), dated the last day covered; overlaps with
    other summaries or daily imports are found through `refDays` / `rangesOverlap`, both ways.
13. ~~Trends tool.~~ Done (`trends`). **Expenses** is a tab of Chart of accounts
    (`/accounts/expenses`, tabs `Accounts` / `Expenses` from `account-tabs.tsx`; moved back from Reports
    2026-12-20 at the user's request, `/reports/expenses` redirects there in next.config.ts;
    [expenses.ts](src/modules/finance/expenses.ts), tests in `tests/expenses.test.ts`): every expense
    account with what was spent per shop, % of sales, ledger links, and Edit / Archive for admins. The
    Accounts tab lists expense accounts again like every other type.
14. ~~Editable transactions~~ (pilot request 3). Done: **Edit** on each transaction (page
    and list) opens `/transactions/[id]/edit`: the simple boxes for money in / out /
    transfer, or a line editor (any entry; simple ones can switch to it, e.g. to split between
    shops) with a running balanced check. Saving calls `correctEntry`: the original is
    reversed **on its own date** (memo "Edit of JE-…") and the new version saved with
    `JournalEntry.correctsId` (migration `entry_corrections`), source "Typed in", audited as
    "correct". Pure parts in [corrections.ts](src/modules/finance/corrections.ts) (tests in
    `tests/corrections.test.ts`): `whyNotEditable` (invoices/bills/payments, opening
    balances, year-end closes, reversals, already reversed or edited), `simpleValues`,
    `readLineRows`, `sameEntry` ("Nothing changed."), `describeChanges` ("Amount: $120.00 →
    $125.00", shown on the new version). The list hides replaced versions and their
    cancelling entries unless "Show edit history" (`?history=1`). Closed years are refused
    by postEntry.
15. Pilot set-up: the four shops are **one LLC**, so one company with four shops (like the
    demo). There is **no QuickBooks trial balance**: opening balances (bank, loans, equipment
    as of the day before the first Toast month) must be typed in on Opening balances, from
    bank statements or the accountant's balance sheet / tax return.
16. ~~Bank page~~ (pilot request 5, Plaid-like, **no Plaid**: Plaid is paid). Done: **Bank**
    (`/bank`, sidebar under Finance) shows the books, not a live feed. Account cards for bank and
    cash (assets 1000–1099) and credit cards (liabilities 2100–2199, shown as "Owed") with the
    balance and change over the dates; click one for its running balance. Money in / out (transfers
    between own accounts kept apart), net change (everything), "Where the money went / came from"
    (`byCategory`, split entries shared out by `shareOut`), and a newest-first feed with search,
    in/out and category filters, each line linking to its transaction. Pure parts in
    [bank.ts](src/modules/finance/bank.ts) (tests in `tests/bank.test.ts`). The bank import now
    reads **OFX / QFX / QBO** too (`parseOfx`, `parseBankFile` in imports.ts): refs `ofx:<FITID>`,
    so a CSV and a QFX of the same lines would both import (one kind per account); the file's
    LEDGERBAL is shown next to the books' balance in the preview. Sample
    `docs/samples/bank-statement-sample.qfx`. **Possible matches** (`possibleMatches`, `MATCH_DAYS` = 4):
    a bank line with the same amount and direction as an entry already on that account within 4 days
    (bill paid in Augustan, card payment seen in both files, hand-typed deposit) is shown with a link
    and left out by default. **Payroll** (`/payroll`, sidebar under Business)
    is a placeholder listing what's still needed; staffing per shop is known (10–15 hourly staff:
    about half at minimum wage, the rest minimum + $2, one manager minimum + $8).
17. ~~Any-POS file import~~ (pilot request 4, first half). Done: Import → **POS Daily Summary**
    (replaces "Toast daily sales"; `?type=toast` still opens it) reads a CSV from any POS.
    [pos-import.ts](src/modules/finance/pos-import.ts) (tests in `tests/pos-import.test.ts`):
    `guessMapping` finds each field's column by name (Toast, Square's Transactions CSV, Clover,
    generic), the preview shows the guesses under **Columns** and "Read again with these
    columns" re-reads with the person's choices (`map_<field>` form values, `readMapping`).
    Rows (one per day or one per payment) are added up per shop per day (`readPosFile`);
    refunds and card fees count as money out with or without a minus; a day off by up to $1.00
    goes to 6950 Cash over/short (created with an audit entry if missing, admins only), more is
    left out with the reason. Entry per shop-day (`posDayLines`): card + other less fees to
    1100, cash 1000, gift cards used/sold 2400, fees 6300, sales 4000 (net + service charges −
    refunds), tax 2200, tips 2310. Refs `pos:<shop>:<date>`; the old `toast:` refs and monthly
    summaries count as already in (and the monthly import checks both). POS files up to 3 MB.
    The bank import's guess for Square and Clover payouts is 1100. Sample
    `docs/samples/square-transactions-sample.csv`. **Toast link** (**Settings → Connections**, `/settings/connections`; was `/settings/pos` until 2026-12-21, which redirects; moved from Import 2026-12-20, `?type=toast-api` redirects there; Settings tabs from `settings-tabs.tsx`); its **2. Locations** rows (location name + POS location ID, "+ Add a location", one empty row when none is linked) follow `planLocations` in [pos-locations.ts](src/modules/finance/pos-locations.ts) (tests in `tests/pos-locations.test.ts`): a name typed in a new row links that location, a new name creates one, a linked row renames, a removed row only unlinks. **Backfill last 2 years** (under 3. Fetch sales; was 12 months until 2026-12-20): `backfillChunks(today, years = BACKFILL_YEARS = 2)` (same date two years ago to yesterday, 24 chunks of up to 31 days, newest first; days the POS has nothing for count as no sales), each chunk its own request run one after another by `runBackfill` in toast-api.ts (progress "3 of 24"; a request that runs out of time returns `resume` = "<locationId>:<date>" and the next one carries on there, via `pairsToDo`; a failed chunk is retried once from the failed shop-day, a second failure stops with which chunk). Time limit: the page sets `maxDuration = 60` (Vercel Hobby), each request spends at most 40 s on Toast (`BACKFILL_BUDGET_MS`), and `ToastClient.deadline` refuses to start a request or a 429 wait that would run past it (`ToastTimeUp`). Tests in `tests/toast-backfill.test.ts`: Toast's
    "standard API access" (read-only; each shop needs Toast RMS Essentials or higher, price unconfirmed). Each organization enters its own
    connection on the tab's **1. Connection** (admins): API hostname (only https `*.toasttab.com`; local http only
    outside production), time zone, client ID and secret. Saved per organization in `toast_connections` (migration
    `toast_connections`), the ID and secret sealed with AES-256-GCM ([secret-box.ts](src/lib/secret-box.ts), key derived
    from `BETTER_AUTH_SECRET`, the organization id bound in, so changing that secret means entering them again); only the
    last 4 of the ID are ever shown, audits record no secrets. No `TOAST_*` env vars;
    each shop's Toast restaurant GUID in `Location.toastGuid` (migration `location_toast_guid`; unique per company since `pos_id_per_company`; admins set it on
    that tab). [toast-api.ts](src/modules/finance/toast-api.ts) (pure: `toastDayTotals` from ordersBulk orders +
    that day's refunded payments; payment amount excludes the tip, so card = amount + tip; deferred items = gift
    cards sold; gratuity service charges = tips; cash rounding to over/short), [toast-client.ts](src/modules/finance/toast-client.ts)
    (sign-in, paging, 429 retry; fake fetch in tests), [toast-sync.ts](src/modules/finance/toast-sync.ts) (records
    each shop-day like a POS file, ref `pos:<shop>:<date>`; without dates looks back 14 days; at most 31 days).
    Duplicate check shared with the file imports in [sales-coverage.ts](src/modules/finance/sales-coverage.ts).
    Nightly: `/api/cron/pos-sales` (was /api/cron/toast) (vercel.json cron 11:00 UTC, `Authorization: Bearer CRON_SECRET`, acts as the org's
    owner; skipped by proxy.ts). Tests in `tests/toast-api.test.ts`. Checked end to end against a fake Toast on
    127.0.0.1 (http allowed only for localhost). **Square live is done** (section "Square live" below).
18. **Payroll** decision (2026-12-19): **calculate only**: wages, hours, tips, withholding, pay
    stubs, journal entries, and an export for tax deposits and filings. No direct deposit and
    no automatic filing. All tax rates in **one file**, updated each year. Run tests after each step.
    **Step 1 done** (calculation only, no screens yet): [tax-rates.ts](src/modules/payroll/tax-rates.ts)
    holds every rate per year (2026: IRS Pub. 15-T tables, Social Security $184,500, Medicare,
    FUTA, Illinois IL-700-T, and all 50 states + DC: minimum and tipped wages from the US DOL,
    income tax brackets from the Tax Foundation; states other than Illinois are labelled
    **estimates** until checked against their own withholding tables; local taxes not included;
    state unemployment needs the employer's own rate and wage base, except Illinois's placeholder).
    [paycheck.ts](src/modules/payroll/paycheck.ts) (tests in `tests/paycheck.test.ts`):
    `calculatePaycheck` → pay, overtime ×1.5, card and cash tips, federal (Worksheet 1A), Social
    Security, Medicare (+0.9% over $200,000), state tax, employer taxes, warnings (below the
    state's minimum wage, estimate, taxes more than the check). Employer settings to come: the
    **state** (`workState`) and how **card tips** are paid (`CardTipPayout`: PAYCHECK = with the
    biweekly direct deposit; CASH_DEPOSIT = from the day's cash, taxed but not paid again).
    Pilot facts: biweekly, hourly; cash tips kept after each shift, card tips through the POS; a
    payroll service files today; the demo uses Mississippi's (federal $7.25) minimum wage.
    **Step 2 done**: tables `employees`, `employee_pay_changes` (pay history, rows only added) and
    `payroll_settings` (one per company: work state, pay frequency, card tip payout, state
    unemployment rate and wage base, EIN and state account numbers). Pure checks in
    [employees.ts](src/modules/payroll/employees.ts) (tests in `tests/employees.test.ts`): `readEmployee`,
    `readPayChange` (promote / demote **by an amount**, never below the state minimum wage),
    `readTermination` (reason; last day up to 2 weeks ahead), `readRehire`, `rateOn(history, date)`
    (the rate of the time; null while not employed), `readPayrollSettings`, `belowMinimum`.
    `ratesOrLatest` in tax-rates.ts falls back to the newest year (screens warn). Pages (admins and
    owners only, `canSeePayroll`): `/payroll` (staff by shop, Working / Terminated / All),
    `/payroll/settings` (changing the state lists anyone now below its minimum wage),
    `/payroll/employees/new` and `/payroll/employees/[id]` (wage with **Promote / Demote / Terminate**
    under it, or Rehire; pay history; details incl. home address and W-4). Actions in
    [payroll/actions.ts](src/app/(app)/payroll/actions.ts), audited. Demo staff from
    [prisma/demo-staff.ts](prisma/demo-staff.ts) (tests in `tests/demo-staff.test.ts`): 53 working
    (S1 13, S2 11, S3 14, S4 15) plus one seasonal worker per shop who left 2026-09-12; MS, biweekly.
    Employees point at shops, so deleting a company must delete its employees first (the demo reset does).
    **Room to become the payroll service later** (asked for by the user): calculation stays separate from
    paying and filing; pay history is kept by date; employer IDs and employee home addresses are stored.
    Still missing for that (SSNs are stored now, encrypted): bank details for direct deposit, and
    pay run states beyond approved (paid, filed). Doing it for real also means ACH origination through a
    bank, IRS/state e-filing enrollment, and state money-transmitter rules: cost and legal decisions for the user.
    **Step 3 done**: tables `pay_runs` (status DRAFT / APPROVED / VOID; keeps the frequency, state,
    tip payout and rates year it used) and `pay_run_lines` (hours per week in hundredths, tips, the
    year-to-date wages used, and every calculated amount, frozen on approval). Pure logic in
    [pay-runs.ts](src/modules/payroll/pay-runs.ts) (tests in `tests/pay-runs.test.ts`): `periodEndFor`,
    `readPeriod` (no overlaps; pay date up to 31 days after), `parseHours` ("38.5" or "38:30"),
    `splitWeeklyHours` (overtime over 40 **per week**), `rateForPeriod` (rate on the last day worked;
    a mid-period change is noted on the run), `shareByHours` (to the cent), `readLine`, `paycheckFor`,
    `runTotals`, `splitWarnings`. Database side in [pay-run-data.ts](src/modules/payroll/pay-run-data.ts)
    (`createPayRun`, `recalculatePayRun`, `yearToDateWages` from approved runs, `runSettings` refuses a
    pay date whose year has no rates); `posTipsByShop` reads 2310 credits from daily POS imports.
    Pages `/payroll/runs` (start a run, list) and `/payroll/runs/[id]` (grid by shop: hours per week,
    card and cash tips; "Save and calculate"; "Share $X POS card tips by hours" when the POS import has
    tips; Approve; Delete draft; Void with a reason). Demo runs: see step 5.
    **Step 4 done**: pay stubs as PDF from our own writer. [pay-stub.ts](src/modules/payroll/pay-stub.ts)
    (tests in `tests/pay-stub.test.ts`): `stubRows` (earnings with hours and rates, taxes withheld;
    rows with nothing this period or year left out), `stubNotes` (tips paid from cash, cash tips,
    estimates, draft preview, void), `addAmounts`, `payStubPdf` (one page per person; drafts say
    "PREVIEW – NOT APPROVED"). [pay-stub-data.ts](src/modules/payroll/pay-stub-data.ts) `loadPayStubs`:
    year to date = approved checks this year up to the pay date plus this one (a void run's check
    doesn't count). Route `/payroll/runs/[id]/stubs` (all with hours or tips) and `?line=<id>` (one),
    admins and owners only. Links on the run page, each grid row ("Stub"), and a **Paychecks** list
    on the employee page. `PayrollSettings.employerAddress` (migration `employer_address`) prints
    on stubs; the demo uses "100 Demo Street" and "Demo Lane" home addresses, and no EIN.
    **Step 5 done**: approving a run posts one entry (kind `PAYROLL`, ref `payrun:<id>`, dated the
    period's last day) in the same transaction; voiding reverses it (dated today, or the entry's date
    if later). `PayRun.journalEntryId` / `voidEntryId` link them; the run page and the transaction
    page link both ways. PAYROLL entries can't be edited or reversed from Transactions, only by voiding
    the run. Lines from `payrollEntryLines` in [payroll-entry.ts](src/modules/payroll/payroll-entry.ts)
    (tests in `tests/payroll-entry.test.ts`), per shop: Dr 6000 crew wages, Dr 6010 managers' wages
    (job title contains "manager"; 6000 if the company has no 6010), Dr 6050 employer taxes, Dr 2310
    card tips paid out (Cr 1000 too when tips come from the day's cash); no shop: Cr 2300 net pay,
    taxes withheld and employer taxes. Cash tips staff kept aren't in the entry (only taxed).
    [payroll-posting.ts](src/modules/payroll/payroll-posting.ts) creates 2300/2310/6000/6050 if missing
    (audited). Once a run is recorded, the bank import guesses 2300 for payroll-service withdrawals
    (`suggestWithPayroll` in imports.ts). **Taxes bigger than the check**: `calculatePaycheck` now
    withholds at most the check (Social Security, then Medicare, then federal, then state); the rest is
    `uncollectedSocialSecurity` / `uncollectedMedicare` (stored on the line, for W-2 box 12 A/B) and
    `incomeTaxNotWithheld`, with a warning. Demo runs (`demoPayRuns`): Nov 29–Dec 12 approved and in
    the books, Dec 13–26 draft; they start after demo-data.ts's payroll (ends Nov 30), so nothing is
    counted twice.
    **Step 6 done**: **Payroll taxes** (`/payroll/taxes`, linked from Payroll; year and quarter
    pills) from **approved** runs by **pay date** (drafts in the quarter are listed, not counted).
    Pure logic in [tax-export.ts](src/modules/payroll/tax-export.ts) (tests in `tests/tax-export.test.ts`):
    `taxChecks` re-works the yearly limits from the checks in pay-date order (wages count toward the
    Social Security limit before tips), `federalDeposits`, `form941` (lines 1–12 and 16; line 7
    fractions of cents, line 9 the uncollected Social Security/Medicare), `employeesOnThe12th`,
    `form940` (quarters cut from the running total so they add up; deposit once over $500),
    `stateQuarters`, `w2s` / `w3` (boxes 1–7, 12 A/B, 15–17). Due dates in
    [tax-dates.ts](src/modules/payroll/tax-dates.ts): DC legal holidays, monthly (15th) or semiweekly
    (3 business days after the Wed–Fri / Sat–Tue period), $100,000 next-day rule, 941 end of the
    month after the quarter, 940 and W-2s Jan 31. New setting `PayrollSettings.depositSchedule`
    (MONTHLY default / SEMIWEEKLY; migration `deposit_schedule`). Five CSV downloads
    ([tax-files.ts](src/modules/payroll/tax-files.ts), route `/payroll/taxes/export?entity=&year=&quarter=&file=deposits|941|940|state|w2`,
    admins and owners, each download audited as action "export"); `toCsv` in src/lib/csv.ts quotes
    cells and defuses formulas. Not done: lines 8/11 and 13+ (sick
    pay, credits, deposits made), FUTA credit reduction, local taxes, allocated tips (box 8), state
    return forms (only totals). The demo has pay runs only in December, so Q1–Q3 2026 are empty.
    **Payroll's 6 steps are done.** **2027 rates added** (tax-rates.ts): IRS 15-T 2027 tables, Social
    Security $192,300, Illinois Line 1 $3,025 and IDES wage base $14,592 (new-employer 3.75%), and the
    16 states whose minimum wage changes January 1, 2027 (Arizona and Vermont from one source only:
    check). Other states' income tax still uses the 2026 brackets until the Tax Foundation's 2027
    table is out (about February): update `states2027` then. Oregon and DC change July 1. Add 2028
    rates each December. **Checked 2026-12-20** against the 2027 Pub. 15-T PDF (dated Dec 2, 2026): all six
    page-12 tables match. **2019 or earlier W-4s** (Worksheet 1A lines 1j–1l): `Employee.w4Form` CURRENT /
    PRE_2020 and `w4Allowances` (migration `w4_pre_2020`); $4,300 per allowance (`federal.allowance`), STANDARD
    tables only, no Head of household, Steps 2–4(b) refused, line 6 extra in Step 4(c). (Worksheet 1B is for
    pensions, not payroll.) **Mississippi 2027: 3.75%** over $10,000 (HB 1 of 2025; 4% in 2026): dor.ms.gov
    refuses automated reads, so check Pub. 89-700. Tests in `tests/withholding-2027.test.ts` (the IRS page-6
    example: $31).
    **States checked against their own formulas** (2026-12-23; `source` on a brackets entry in tax-rates.ts means not an
    estimate, so no warning): Mississippi 2026 (DOR computer payroll flowchart: head of family $3,400 / $8,000, $1,500 per
    dependent, whole dollars), Kentucky 2026 (42A003 TCF), Indiana 2026 and 2027 (Departmental Notice #1: $1,000 per
    exemption, $1,500 per dependent; 2.95% / 2.90%), North Carolina 2027 (NC-30: 3.59%, $12,750 also for married, $19,125 head
    of household, $2,500 per allowance, whole dollars), Pennsylvania (flat 3.07%). Still estimates: NC 2026 (4.09%, NC-30 not
    read), KY and MS 2027 (not published yet), Michigan (michigan.gov refuses automated reads) and the other states.
    Employees have `stateAllowances` and `stateDependents` (migration `state_allowances`; "State form allowances / dependents"
    on the employee form). Brackets now round to the nearest cent (`roundToDollar` for whole dollars). Tests in
    `tests/state-withholding.test.ts` from the states' own examples.

## Module 1: accounting core (2026-12-20; modules 1–9 follow the Restaurant365-scope list)

- **A. By shop**: Balance sheet and Cash flow have a `?view=shop` toggle (`ShopViewToggle`); each
  shop column balances (`balanceSheet(totals, {byColumn})` adds `unclosedProfitBy` and `sharedBy`).
- **B. Bank reconciliation** (`/bank/reconcile`, "Reconcile" on Bank): tables `bank_reconciliations`
  and `reconciliation_lines` (one journal line in at most one reconciliation); pure rules in
  [reconcile.ts](src/modules/finance/reconcile.ts), data in reconcile-data.ts. Bank-imported lines are
  ticked to start; Finish only at a $0.00 difference; finished lines can't be edited or reversed
  (`reverseEntry` refuses); Undo the newest (admins). Audited as "close" / "reopen".
- **D. Journal entries with approval** (off by default): Settings → **Approvals** per company
  (`Entity.approvalRequired`, `approvalMinAmount` cents; turning on needs 2+ admins/owners). While on,
  typed-in entries and edits are saved as `entry_drafts` (`draftIfNeeded` in
  [approvals-data.ts](src/modules/finance/approvals-data.ts); rules in [approvals.ts](src/modules/finance/approvals.ts),
  tests in `tests/approvals.test.ts`) and wait on **Transactions → Waiting for approval**
  (`/transactions/approvals`). An admin or owner other than the author approves (posts via `postEntry`,
  or `correctEntry` for an edit; claimed with `updateMany` so it can't post twice) or rejects with a
  reason; the author can withdraw. Imports, invoices, bills and payroll are not affected. Audited
  ("approve", "reject").
- **C. Month-end close** (Chart of accounts → **Month-end close**, `/accounts/month-end`): tables
  `month_closes`, `month_close_tasks`, `close_task_templates` (each company's own list; a generic
  starter list the first time). Automatic checks (`closeChecks` in [month-close.ts](src/modules/finance/month-close.ts),
  tests in `tests/month-close.test.ts`; data in month-close-data.ts): bank/cash/card accounts with activity
  reconciled through the month's end, nothing waiting for approval, no draft pay runs (blockers); a shop
  with no sales (warning only). Closing (admins/owners; any finished month after the last close, which
  locks the earlier ones too) sets **`Entity.monthsClosedThrough`**, separate from `booksClosedThrough`
  (year-end only): `postEntry` refuses dates on or before either, except a year-end close and its
  reversal (`ignoreMonthLock`). Owners reopen the newest closed month only.
- **Module 1 is done** (A, B, D, C, all pushed 2026-12-20). Next is Module 2 (daily sales flash): show
  the plan first.
- Audit records copied from database rows go through `auditJson` (src/lib/audit.ts): bigints become text.

## Module 2: daily sales flash (2026-12-20)

**Daily flash** (`/flash`, sidebar under Finance after Dashboard): one company, one day (default yesterday,
else the newest day when at least half the shops sold, `latestSalesDay`). Per shop and in total: net sales
(REVENUE + CONTRA_REVENUE, as on the P&L), vs the same weekday last week and last year (364 days back),
vs budget (the month's net sales budget shared by days, `budgetToDay`), orders and average check (when known),
discounts, tips (credits to 2310), cash over/short (6950, positive = short), week and month to date vs last
year (month = same calendar dates) and budget; notes (`flashNotes`: shops not in yet, ±10% days, cash ±$20);
a 14-day chart vs last year. Pure logic in [flash.ts](src/modules/finance/flash.ts) (tests in `tests/flash.test.ts`),
data in flash-data.ts (only entries with a sales line count; year-end closes left out). Figures link to the P&L
or the account ledger. **Morning email**: see Email below. New table `sales_day_stats` (orders per shop per day; the POS link saves Toast's order
count, source "pos-link"; demo "demo"). Not done: labor per day (comes with Module 6 scheduling).

## Module 3: AP automation (2026-12-21)

Bills (`/bills`) gained, with pure rules in [bills.ts](src/modules/operations/bills.ts) (tests in `tests/bills.test.ts`):
- **Duplicate check** on recording a bill: same vendor and invoice number (`normalizeRef`: case, spaces, "#") is refused;
  same vendor and total within 10 days (`SIMILAR_DAYS`) asks "Record anyway: it's a different bill" (`SimilarBillError`).
- **Bill approval** (Settings → Approvals, per company, `Entity.billApprovalRequired`, needs 2+ admins/owners): the author
  sends a draft for approval (`Invoice.submittedById/submittedAt`, `billApprovalStep`); another admin or owner approves and
  records it; editing a draft clears the submission. Bills → "Waiting for approval" lists them.
- **Vendor default account** (`Contact.defaultAccountCode`, on the contact form): new bills and imported bills start with it.
- **Pay bills** (`/bills/pay`): aging per vendor (`agingSummary`: not due, 1–30, 31–60, 61–90, 90+ days late), tick bills
  and "Pay selected in full" from one bank account and date (`payBills` in bill-pay-data.ts, all or nothing, one payment
  entry per bill, audited as `BillPaymentBatch`), and a CSV payment list (`/bills/pay/export?entity=`, audited "export").
  **ACH file** for paid bills: see "Bill payments by ACH" below.
- **Checks** (migration `check_numbers`, `InvoicePayment.checkNumber`): a bill payment can carry a check number (payment form), and Pay bills
  takes a **First check number** (one check per vendor, their bills together, numbered in vendor order: `numberChecks`). A number already on
  this account's check to another vendor is refused (`checkNumberProblem`). `/bills/checks?payments=<ids>` (members, audited "export",
  `BillChecks`) prints them ([check-pdf.ts](src/modules/operations/check-pdf.ts); rules in [checks.ts](src/modules/operations/checks.ts), tests in
  `tests/checks.test.ts`: `amountInWords`, `checkAmountText`, `checksFrom`) for check-on-top paper with the bank's MICR line already printed:
  we never print account or routing numbers. Links: "Print the checks" after paying, "Check #… Print" in a bill's payments.
- **Recurring bills** (`/bills/recurring`, table `recurring_bills`): vendor, account, shop, amount, day 1–28, start date;
  each due date becomes a draft, or is recorded when "Record straight away" is ticked and bill approval is off
  (`runRecurringBills` in recurring-bills.ts; dates claimed with `updateMany` so two runs can't double up; at most 12
  months caught up). Runs nightly in `/api/cron/pos-sales` for every organization (as its first owner) and from
  "Make due bills now". Resuming a paused one starts from today. Deleting a company must delete its recurring bills (the demo reset does).
- **Import bills** (`/bills/import`): a CSV (one row per bill line; `guessBillMapping` finds the columns, "Read again with
  these columns" overrides), grouped by vendor + invoice number; `planBillImport` matches vendors by name (new ones are
  added, audited), accounts by code or name (else the vendor's default), shops with `matchLocation`, and skips bills already
  entered. Everything comes in as drafts. Sample [docs/samples/bills-sample.csv](docs/samples/bills-sample.csv).
- Reading bill PDFs and photos: see "Read a bill". Not done (need outside services): bills by email, vendor portals.

## Module 4: inventory and recipe costing (2026-12-21)

**Inventory & recipes** (`/inventory`, sidebar under Business; tabs Items / Counts / Recipes). Pure rules in
[inventory.ts](src/modules/inventory/inventory.ts) (tests in `tests/inventory.test.ts`), database side in inventory-data.ts.
- **Items** (`inventory_items`, per company): counted/bought by a count unit (case, tub) holding `sizeMilli` recipe units
  (oz, each); `unitCost` = cents per count unit; cost account (cost of sales or expense); par. Changing a cost adds a row to
  `inventory_item_costs` (append-only, with a note). Recipe math works in hundredths of a cent (`formatHc`), rounded to
  cents only for totals.
- **Counts** (`inventory_counts`, one per shop per day; lines freeze the cost of the day): Save, then "Save and finish". Finishing
  can record the change in stock value: account 1300 (created, audited, if missing) for that shop moves to the counted value
  against a chosen cost account (`inventoryEntryLines`), entry kind **INVENTORY**, ref `inventory:<id>`, dated the count day.
  INVENTORY entries can't be edited or reversed from Transactions; **Reopen** (admins, newest finished count of the shop only)
  reverses it. Counts are finished in date order. Each finished count shows usage since the previous one (`usageSincePrevious`:
  start + charged to the items' cost accounts at that shop − end; share of the shop's net sales), and items below par.
- **Recipes** (`recipes`, `recipe_lines`): lines are items (recipe units) or other recipes (portions); `recipeCost` costs per
  portion from today's item costs and reports loops (`makesLoop` refuses them on save). Menu items (with a price) show food
  cost %, profit a portion and the price that would hit the target (`Entity.targetFoodCostBp`, entered on the Recipes tab by admins).
- Demo ([prisma/demo-inventory.ts](prisma/demo-inventory.ts), tests in `tests/demo-inventory.test.ts`): 12 items, 5 recipes
  (one prep recipe used in the sundae), counts on 2026-10-31 and 2026-11-30 per shop, **finished without entries** so the demo
  books are unchanged; target 25%. Deleting a company must delete its counts, recipe lines, recipes and items first (the demo reset does).
- **Waste & transfers** (tab `/inventory/movements`, table `inventory_movements`, migration `inventory_movements`; rules `readMovement`,
  `transferEntryLines`, `wasteByShop` in inventory.ts, data in movement-data.ts): members log **waste** (item, shop, count units,
  reason; the item's cost of the day frozen) — no books, the next count catches it, and the count page says how much of its usage
  was logged waste. A **transfer** posts entry kind **STOCK_TRANSFER** (ref `inventory-transfer:<id>`): Cr the item's cost account at
  the shop it left, Dr at the shop it went to (items need a cost account). **Undo** marks the line undone; a transfer's entry is
  reversed (admins only). STOCK_TRANSFER entries are locked in Transactions. The demo reset deletes movements before items.
- **Item costs from bills** (section "Inventory item costs" on each bill, members; migration `item_costs_from_bills`): each line gets a guessed item
  (`guessItemForLine`: the whole item name in the description, else at least half its words; the vendor's usual items win ties) or "Not an
  inventory item"; **Update item costs** adds the price each (`billCostChanges`: amount / quantity, lines for one item averaged, half up; quantities
  in the count unit) to the cost history dated the bill date, linked by `InventoryItemCost.billId` and listed on the bill. The item's current cost
  changes only when the bill is at least as new as its newest cost (`applyBillItemCosts` in bill-costs-data.ts). Never touches the books.
- **Theoretical vs actual usage** (2026-12-23; migration `pos_item_sales`): tables `pos_item_sales` (menu items sold per shop per day:
  POS item id or `name:<lowercase>`, quantity in thousandths, net sales; source pos-link / file / demo) and `pos_menu_links` (per company:
  POS item → recipe, or ignored as not food). The POS link saves item sales with each day (`toastItemSales` / `squareItemSales`). Inventory
  → **Menu items** tab (`/inventory/menu`, members): items sold in a date range with a recipe picker per row ("Not linked" / "Not food"),
  **Fetch from the POS** (up to 31 days, skips shop-days already in) and **Import a product-mix file** (CSV, columns guessed,
  `readProductMix`; replaces those days). A finished count's page shows **Theoretical vs actual** (`countUsageReport` in
  theoretical-data.ts): recipes × items sold since the previous count (`theoreticalByItem`, sub-recipes broken down) at the count's costs
  against the usage the count shows, as % of net sales; per item what it should have used, and, when deliveries are known from PO
  receipts, what was used and the difference (`usageRows`). No item sales = "missing data, not zero"; days without item sales mark it
  Incomplete; unlinked items are named. Pure rules in [theoretical.ts](src/modules/inventory/theoretical.ts) (tests in
  `tests/theoretical.test.ts`). Demo ([prisma/demo-item-sales.ts](prisma/demo-item-sales.ts)): November 2026 item sales for every shop-day
  from its net sales, linked to the demo recipes (bottled water not food). Deleting a company must delete its item sales and menu links.

## Module 5: purchasing (2026-12-21)

**Purchasing** (`/purchasing`, sidebar under Business). Pure rules in [purchasing.ts](src/modules/purchasing/purchasing.ts)
(tests in `tests/purchasing.test.ts`), database side in purchasing-data.ts, PDF in po-pdf.ts.
- **Purchase orders** (`purchase_orders`, `purchase_order_lines`; numbered per company PO-0001…, taken under an advisory lock):
  vendor, deliver-to shop, order and expected dates, note; lines are an inventory item (prefills description, cost and its cost
  account, else the vendor's default) or typed text, with quantity, cost each and account. Draft → Sent ("Mark as sent") →
  Received, or Cancelled. PDF to send at `/purchasing/[id]/pdf` (download; no email service).
- **Orders from par**: a shop's latest finished count, each item's par and **usual vendor** (`InventoryItem.vendorId`, on the item
  form) → one draft per vendor, rounded up to whole units (`suggestedOrders`, `orderQuantity`).
- **Receiving**: what arrived and the cost on the vendor's invoice per line, their invoice number and the bill date. One
  transaction makes the bill (`saveDraft`, memo "Received on PO-…", recorded straight away when ticked and bill approval is off;
  `receivingPlan`), saves what arrived on the lines (shown against what was ordered), links `PurchaseOrder.billId`, and, when
  ticked, adds changed costs to the items' cost history ("Received on PO-…").
- Demo: two fictional suppliers (`demoSuppliers`) as the items' usual vendors, and PO-0001 sent to Downtown.
- Deleting a company must delete its purchase orders first (the demo reset does).
- **Partial receipts** (migration `purchase_receipts`): each delivery is a `purchase_receipts` row (its own bill, vendor invoice number,
  bill date) with `purchase_receipt_lines`. The form defaults to what is still to come (`stillToCome`); less than ordered leaves the
  order **PARTIAL** ("Partly received", `afterReceipt`) unless "Nothing more is coming after this" is ticked; a PARTIAL order can also be
  closed with **Nothing more is coming**. Order lines keep the total arrived and the latest cost; "Billed" adds each delivery at its
  own cost. Orders received before were turned into one receipt each by the migration. PARTIAL counts as waiting in `purchase_orders`.
- **Email to <vendor>** (members, email set up): the PDF to the vendor's contact email, replies to the sender (`replyTo`,
  `purchaseOrderEmail`), outbox kind `purchase-order:<id>`; a draft becomes sent. `loadOrderPdf` in po-email-data.ts feeds the
  download and the email.
- **Price lists** (section on each vendor's page, members; table `vendor_prices`, one per vendor and item, migration `vendor_prices`): their price
  per count unit and item number for every inventory item (`readPriceList`; blank removes), "Cheaper at <vendor>" when another vendor's list
  beats it (`cheaperElsewhere`). New order lines and orders from par start at the vendor's price, else the item's cost (`orderCost`,
  `vendorPriceMap` in vendor-price-data.ts). Audited (VendorPriceList).

## Module 6: scheduling and labor (2026-12-21)

**Schedule** (`/schedule`, sidebar under Business, before Payroll). Pure rules in [schedule.ts](src/modules/scheduling/schedule.ts)
(tests in `tests/schedule.test.ts`), database side in schedule-data.ts.
- Tables `shifts` (entity, shop, employee, date, start/end minutes after midnight, the end can pass midnight, unpaid break) and
  `schedule_weeks` (one per shop per Monday: savedAt, publishedAt); `Entity.targetLaborBp` (migration `scheduling`). Shifts are
  not books: saving a week replaces that shop-week's shifts (audited as ScheduleWeek).
- Grid per shop and week: staff (home shop staff employed that week, plus anyone with shifts there or added with "Someone from
  another shop", `?add=`) × Mon–Sun cells typed as `9-17`, `9:30a-2p`, `16-22/30` (break), several per day with commas
  (`parseCell`; "9-5" means 9 to 5 pm; "18-2" runs past midnight; max 16 h). Other shops' shifts show under the cell.
- Checks (`checkSchedule`, all shops together): overlaps and days not employed (`rateOn` null) block saving; over 40 hours a week
  and less than 8 hours between shifts are warnings.
- Footer: hours per day; for admins/owners only (`canSeePayroll`): wages (`costShifts`: rate of the day, minutes past 40 a
  Monday week at 1.5×, no employer taxes or tips), sales expected (`forecastFor`: same weekday 364 days back, else the shop's
  budget for the day) and labor % (red above the company's target, set on the page by admins).
- Members and above save, "Copy last week" (only into an empty week; people no longer employed are left out), publish
  ("changed since" when saved after), and "Download for staff" (`/schedule/export`, CSV with readable times and hours, no pay, audited).
- **Daily flash** shows "Labor" per shop for the day (timecards when the shop has any that day, tagged "worked", else the schedule, tagged "scheduled"; hours, wages and % of net sales for admins/owners), from
  `scheduledLaborOn`. **Pay runs**: "Fill hours from the schedule" on a draft (intent `schedule` in `savePayRun`) puts each
  person's scheduled hours per pay week (`payWeekHours`; `periodHours` for monthly / twice-a-month) and keeps typed tips;
  people with no shifts keep their hours. "Fill hours from timecards" (intent `timecards`) does the same from worked shifts, and is
  refused until every week of the period with timecards is approved at every shop (it names them); it notes when timecards stop
  before the period ends.
- Demo ([prisma/demo-schedule.ts](prisma/demo-schedule.ts), tests in `tests/demo-schedule.test.ts`): weeks from 2026-11-23 to
  2026-12-21 (the last not published), manager Tue–Sat, shift leads two evenings, crew three 4-hour shifts; target 30%.
- **Timecards** (Schedule → **Timecards** tab, `/schedule/timecards`, tabs from `schedule-tabs.tsx`; default last week): the hours
  actually worked, typed in the same cell format, with "Sched. …" under each cell and Worked / Scheduled / Difference per person.
  Stored as `Shift.kind` = WORKED (scheduled shifts are SCHEDULED; enum `ShiftKind`, migration `timecards`); every schedule-data
  function takes the kind (default SCHEDULED). "Start from the schedule" copies the schedule when the week has none
  (`copyScheduleToTimecards`). `ScheduleWeek.timecardsSavedAt` / `timecardsApprovedAt` / `timecardsApprovedById`: admins and owners
  approve a finished week (`approveTimecards`, audited "approve"); saving again clears the approval. "Different from the schedule"
  notes from `compareWeek` in [timecards.ts](src/modules/scheduling/timecards.ts) (tests in `tests/timecards.test.ts`): no timecard,
  not scheduled, started 10+ min late/early (`LATE_MINUTES`), left early or stayed 15+ min (`LONG_MINUTES`), shift counts. Wages and
  labor % for admins/owners only. Demo: timecards for the first 4 weeks (first 3 approved), small fixed differences, every 40th
  shift missed (`buildDemoTimecards`).
- **Time clock** (Schedule → **Time clock** tab, `/schedule/time-clock`): staff clock in and out on a tablet at the shop with a
  PIN. Admins and owners make a clock link per shop (name and time zone, no default; `createTimeClock`): `/clock/<code>`, a
  32-character random code shown **once** in the form (never in an address bar or stored; only its SHA-256, `time_clocks.token_digest`),
  and turn clocks off. PINs (4–6 digits, no repeats or runs like 1234, unique per company) are set on the same tab and stored as
  an HMAC with a key from BETTER_AUTH_SECRET (`pinDigest`, table `time_clock_pins`; changing that secret means setting PINs again).
  The tablet page (src/app/clock/[token], public in proxy.ts, no index, no referrer) asks for the PIN, then offers Clock in /
  Start break / End break / Clock out (`time_punches`, one open per person under an advisory lock); clocking out makes a WORKED
  shift dated the local day it started (`punchShift`: real minutes, so DST is right; under a minute makes none) and marks the
  week's timecards saved and not approved. Five wrong PINs lock the clock for 5 minutes. A clock-in over 16 hours old is a missed
  clock-out (no shift; listed under "Forgot to clock out"). The tab also lists who is clocked in now. Rules in
  [time-clock.ts](src/modules/scheduling/time-clock.ts) (tests in `tests/time-clock.test.ts`), data in time-clock-data.ts (the only
  code that reads PINs). Audited (TimeClock, TimeClockPin, TimePunch with no actor); never the PIN or the code. The tablet's
  `clockAction` is the one server action without requireMember (listed in access-checks.test.ts). Saving a week on Timecards
  replaces its shifts, clocked ones included. `logging.serverFunctions: false` in next.config.ts: `next dev` would print typed PINs
  and SSNs. The demo has no clocks or PINs.
- **Email staff their shifts** (members, published weeks, email on): each person with shifts at the shop that week gets their own week
  (every shop, off days, hours, no pay; `staffShiftsEmail`) at the email on their employee page (`emailWeekToStaff` in schedule-email-data.ts;
  outbox kind `schedule:<shop>:<week>:<employee>:<published ms>`, so pressing again only retries failures and publishing again sends the new
  version); people without an email are named. Audited with counts only.
- **Availability** (Schedule → **Availability** tab, `/schedule/availability`, members edit; tables `employee_availability` and
  `employee_time_off`, migration `availability`): per person and weekday a box ("" any time, "off", or times like the grid, `readAvailabilityCell`;
  no rows = any time, one 0–0 row = off) and time off runs (`readTimeOff`). The schedule grid lists warnings (never blocks) for shifts on time off,
  on a day off, or outside the times (`availabilityProblems` in [availability.ts](src/modules/scheduling/availability.ts), tests in
  `tests/availability.test.ts`; data in availability-data.ts, used by `loadWeek` for SCHEDULED weeks). Audited (EmployeeAvailability with counts, EmployeeTimeOff).
- **Shift swaps on the tablet** (user choice 2026-12-22: staff use the shop tablet with their PIN, no staff accounts; table `shift_swaps`,
  migration `shift_swaps`): after the PIN, **My shifts & swaps** shows the person's scheduled shifts for 14 days in published weeks (all shops),
  their open swaps (Withdraw) and shifts coworkers offer at this clock's shop (Take). Offer (`offerProblem`: not started, ≤ 14 days, week
  published) and take (`takeProblem`: not own, employed that day, no overlap, also past midnight via `overlaps`) in [swaps.ts](src/modules/scheduling/swaps.ts)
  (tests in `tests/swaps.test.ts`); data in swap-data.ts, every tablet call through `tabletPerson` (clock code + PIN, same lock) inside the existing
  `clockAction` (no new public action). The swap keeps a copy of the shift. Schedule page → **Shift swaps**: members Approve (the matching shift
  moves to the taker, the week counts as changed since published; cancelled if the shift is gone, refused if the taker now overlaps) or Decline.
  Audited (ShiftSwap; tablet changes with no actor).
- **Staff app on phones** (user choice 2026-12-22, replacing "tablet only"): `/staff` (own layout, phone-first, add to home screen via
  public/staff/manifest.webmanifest). Staff have **no password and no Better Auth account**: `/staff/sign-in` emails a one-time link (30 min,
  used once, at most 3 an hour per person, same answer whether or not the email matched) to the email on their employee page; `/staff/link/<code>`
  only signs in on a button tap (email scanners open links), then a 60-day session of their own (tables `staff_login_tokens`, `staff_sessions`,
  only SHA-256 digests stored; cookie `augustan_staff`, httpOnly, path /staff). `Organization.staffAppEnabled` (default off, migration `staff_app`).
  Every /staff page and action starts with `requireStaff()` ([staff-session.ts](src/lib/staff-session.ts); `connection()` first), which refuses
  expired sessions, people no longer employed and organizations with the app off; a staff session never opens any other page (proxy lists /staff
  as public; access-checks.test.ts accepts requireStaff and checks staff pages import no member session or business loaders). They see their own
  shifts in **published** weeks for 27 days (all shops), who works with them (first name + last initial, same shop, overlapping, `workingWith`),
  and swaps (offer / take at their home shop / withdraw: the swap functions take a `SwapActor` (`offerAs`, `takeAs`, `withdrawAs`, `swapView`
  in swap-data.ts; the tablet builds one from the PIN). Never pay. Time zone: the home shop's time clock, else the POS connection, else UTC.
  Rules in [staff-app.ts](src/modules/scheduling/staff-app.ts) (tests in `tests/staff-app.test.ts`), data in staff-auth-data.ts and staff-view-data.ts.
  **Schedule → Staff app** tab (`/schedule/staff-app`): admins turn it on/off (audited StaffApp), email links to one person or everyone
  (outbox kind `staff-link:<employee>`, link never kept), and sign a person's phones out; everyone sees who has an email and phones signed in.
- **Fill the week automatically** (button on an empty week, members; user request 2026-12-23): `autoFillWeek` in schedule-data.ts,
  rules in [auto-schedule.ts](src/modules/scheduling/auto-schedule.ts) (tests in `tests/auto-schedule.test.ts`). The shop's usual
  shifts per weekday from its last `HISTORY_WEEKS` (4) weeks (`usualSlots`: each time and manager/crew as often as in an average
  week), or, with no recent schedule, from opening hours typed in and people per shift (`slotsFromHours`: one shift up to 8 h, else
  opening and closing halves). `sizeDay`: crew shifts added or dropped by expected sales (`forecastFor`) ÷ those weeks' average sales
  for the weekday (60–150%), and no more than the labor target allows after the manager shifts' wages; manager shifts and one shift at
  each usual time always stay (a note says when that is still over target). `assignWeek`: employed, not on time off, available, one
  shift a day, no overlap (other shops' shifts count), `REST_MINUTES` (8 h) between shifts, never over 40 h; who usually works the
  shift first, then furthest below their usual weekly hours (`usualMinutesBy`, 20 h if none), then the lower rate. Saved as a draft
  (not published), audited as ScheduleWeek "filled automatically…"; shifts nobody was free for are listed.
- Not done: photos at clock-in, location checks (the tablet stays at the shop), push notifications. Texting: see "Schedule texts".

## Module 7: forecasting (2026-12-21)

**Forecast** (`/forecast`, sidebar under Finance after Reports). Pure rules in [forecast.ts](src/modules/finance/forecast.ts)
(tests in `tests/forecast.test.ts`), database side in forecast-data.ts. Amounts in P&L direction, like budgets.
- **12-month P&L forecast** from this month on (`forecastMonths`), from the 24 finished months before today, per account
  (`forecastAccounts`): revenue accounts by season (`seasonalForecast`; more than a year ahead, two years back × the trend twice);
  discounts, cost of sales, labor (6000–6099), card and franchise fees at their share of net sales over the last 12 months; other
  costs and other income at their 12-month monthly average. Accounts with nothing in 12 months are left out. Whole company or one
  shop. Summary per month (`forecastSummary`) with last year (linked to the P&L) and the budget where there is one; every account
  with its method under "Every account and how it was forecast".
- **What if** (GET params `sales`, `food`, `labor`, `other`, % changes read by `readChange`) applied on top.
- **13-week cash forecast** (whole company only, `cashForecast`): cash today (accounts 1000–1099) + each day's share of the
  month's forecast net sales less cash costs (`cashMonths`: non-cash costs by account name, `isNonCash` = depreciation or
  amortization, left out; other income added) − open bills by due date + open invoices by due date (overdue in week 1). Lowest week
  and first week below zero (`cashLow`) on a tile. Loans, owner draws and tax payments are not included.
- **Use as the budget** (admins/owners, confirm box): `saveForecastAsBudget` writes a year's 12 forecast months (whole dollars)
  through `saveBudget` (audited) for the whole company or one shop, replacing every income and cost account. Only next year, or this
  year in January (`budgetYears`), so finished months keep their budget. Refused when the year's budget is kept the other way
  (by shop vs whole company) so nothing counts twice.
- The cash forecast takes loan principal due each week from Loans (`loanPrincipalDue`; interest is already in the costs; payments
  already past due are left out). Owner draws and tax payments are not included.
- **Saved scenarios** (table `forecast_scenarios`, per organization, unique name; migration `forecast_scenarios`): with a What if showing, members
  "Save these changes as" a name (same name replaces); each saved one links back to the page with its changes (`changeText`), says what it
  changes (`describeScenario`) and can be deleted. Audited (ForecastScenario).
- **Next 14 days** (section on /forecast, one company; whole company or one shop): expected net sales per shop per day from
  [daily-forecast.ts](src/modules/finance/daily-forecast.ts) (tests in `tests/daily-forecast.test.ts`; data in daily-forecast-data.ts):
  same weekday 364 days back × the shop's trend (`trendBp`: last 28 finished days vs a year earlier, ±50%, 0 without enough of both),
  else the budget for the day, else the same weekday's average over the last 4 weeks (`daySales`). Scheduled hours per day
  (`scheduledLaborRange` in schedule-data.ts), and for admins/owners wages and labor % against `Entity.targetLaborBp`; notes for days with
  sales expected and nobody scheduled, or labor over target (`dayNotes`).

## Module 8: documents and vendor management (2026-12-21)

**Documents** (`/documents`, sidebar under Business after Purchasing). Pure rules in
[documents.ts](src/modules/documents/documents.ts) and 1099 math in [vendors.ts](src/modules/operations/vendors.ts)
(tests in `tests/documents.test.ts`); database side in documents-data.ts and vendor-data.ts.
- Tables `documents` (kind INVOICE_COPY / RECEIPT / CONTRACT / INSURANCE / LICENSE / PERMIT / OTHER, title, expiry date, note,
  optional company, vendor/customer and invoice/bill) and `document_files` (the bytes, in Postgres: no file storage service).
  Migration `documents`. Up to 3.5 MB a file (`MAX_FILE_BYTES`, under the 4 MB upload limit) and 100 MB per organization.
- Uploads are checked by their first bytes (`detectFileType`: PDF, PNG, JPEG, WebP, HEIC), not the name; the same file twice is
  refused (SHA-256). Names that look like a W-9 / SSN / tax ID are refused (`looksSensitive`): **no W-9 uploads until files are
  encrypted**; "W-9 on file" is a checkbox on the vendor. Members upload and edit; admins delete. Audited.
- Files are served by `/documents/[id]/file` (members of the organization; `?download=1` to download) with `nosniff`; photos
  get a CSP sandbox, PDFs don't (Chrome won't show a PDF inside a sandbox).
- **Needs renewing**: anything expired or expiring within 60 days (`needsRenewal`, `EXPIRY_WARNING_DAYS`). The list has search,
  kind filter, storage used and an Edit drop-down per row.
- A documents panel (`DocumentsPanel`, src/components/documents-panel.tsx) sits on each bill, invoice and vendor/customer page.
- **Vendors**: `Contact.is1099` and `w9OnFile` (on the contact form, vendors only). The vendor page shows spend per month for
  12 months (recorded bills), paid this year and the 1099 status.
- **1099 list** (`/customers/1099`, linked from Customers & vendors): bill payments (not undone) by year per vendor; card
  payments (accounts 2100–2199, `isCardAccount`) are left out (1099-K). Needs a 1099-NEC when marked 1099 and reportable ≥
  `necThreshold(year)`: $600 for 2025, **$2,000 from 2026** (OBBBA; inflation-adjusted from 2027: add the figure to
  `NEC_THRESHOLDS` when the IRS publishes it). CSV at `/customers/1099/export?year=` (audited "export").
- Expiring documents are emailed on Mondays to those who ticked it (see Email below).
- Not done: OCR of bills. E-filing: see "1099-NEC e-filing through IRIS".

## Module 9: Ask Augustan across the business (2026-12-21)

Eight more read-only tools in [tools-business.ts](src/modules/finance/tools-business.ts) (pure parts in
[business-findings.ts](src/modules/finance/business-findings.ts), tests in `tests/business-findings.test.ts`), added to
`tools` in tools.ts, so the Calculators page, command mode and AI mode all get them. Tools now get `organizationId` and
`role` in their context (`Context`).
- `daily_sales` (the Daily flash for a day; a day with nothing recorded falls back to the latest day with sales and says so;
  a one-day "sales on …" question goes here instead of a one-day P&L), `bills_due` (overdue / next 7 days / later, vendors
  owed most), `cash_forecast` (13 weeks, lowest week), `scheduled_labor` (hours per shop for this / next / last week or a
  date's week, `readWeek`; wages and labor % vs target only for admins and owners), `menu_costs` (recipe food cost % vs
  target), `purchase_orders` (drafts, sent, late), `expiring_documents`, `vendor_1099` (a year).
- Command mode words in command.ts `toolRules` (1099/W-9, "run out of cash", schedule/shifts, "next week" + labor, expiring /
  renew / license / permit, deliveries / purchase orders, bills / payables, yesterday / today / flash, menu items / recipes).
  The schedule rule sits before budgets ("labor target" is about the schedule). These tools cover every shop; naming two
  shops gets help instead.
- **Needs attention** also reports, as of today: bills more than 30 days overdue (`billFindings`), the 13-week cash
  forecast going below zero (`cashFindings`), and documents expired or expiring within 30 days (`documentFindings`).
  New `FindingSource` kinds `bills`, `cash`, `documents`.
- The AI system prompt and the period help mention the new tools; none of them writes anything.

## Loans (2026-12-21)

**Loans** (`/loans`, sidebar under Finance after Bank; record route `/loans/{id}(/edit)?` in record-routes.ts). Pure rules in
[loans.ts](src/modules/finance/loans.ts) (tests in `tests/loans.test.ts`), database side in loan-data.ts.
- Tables `loans` (company, name, lender, kind LEVEL = same payment every month / FIXED_PRINCIPAL = same principal plus interest,
  amount, `rateMilli`, first payment date, term or payment, loan / interest / paid-from accounts, archivedAt) and `loan_payments`
  (one per schedule number; the entry, `recordedHere`, optional interest move entry). Migration `loans`.
- **Rates are thousandths of a percent** (`rateMilli`, 6875 = 6.875%): an exception to basis points, since loan rates have 3 decimals.
- `loanSchedule`: monthly interest = balance × rate / 12, rounded half up per month; LEVEL payments from an exact bigint annuity; the
  last payment clears the balance. Max 600 payments.
- **Record payment #n** (members): one entry, kind **LOAN_PAYMENT**, ref `loan:<id>:<n>`: Dr loan account principal, Dr interest, Cr
  bank. **This is payment #n** matches an entry already in the books (bank import, typed in) within 10 days (`paymentMatches`); if
  it went all to one account, the interest can be moved (ref `loan-interest:<id>:<n>`). Payments in order only. **Undo** (admins,
  newest only) reverses our own entries or unlinks a match. LOAN_PAYMENT entries can't be edited or reversed from Transactions.
- The loan page compares the books' balance of the loan account with the schedule (all loans on that account together).
- Terms and accounts are locked once a payment is recorded; Archive hides a loan.
- Ask Augustan: `loans` tool (tools-business.ts; "loan", "debt", "SBA", "mortgage", "line of credit").
- Demo (`demoLoan` in demo-data.ts): SBA loan, $141,600 at 7.5%, $1,800 principal a month from 2024-12-20; its 24 payments are
  matched to the demo's existing entries, so the books are unchanged. Deleting a company must delete its loans first (the demo reset does).
- **Extra principal payments** (table `loan_extra_payments`, migration `loan_extra_payments`): members record date, amount and bank;
  entry kind LOAN_PAYMENT (ref `loan-extra:<id>:<date>:<random>`, Dr loan account, Cr bank). `loanSchedule(terms, extras)` takes each extra
  off the balance before the first payment dated after it (same day = after that payment): same payment (or principal), fewer
  payments, less interest. `extraPaymentProblem` (above zero, not over what's owed, not before the newest recorded payment's date,
  not in the future), `undoExtraProblem` (no later payment recorded); Undo (admins) reverses. `balanceAfter` takes the extra paid.
  Matching refuses an extra's entry.
- **Lines of credit** (Loans → Lines of credit; tables `credit_lines`, `credit_line_activity`, migration `credit_lines`; rules in
  [credit-lines.ts](src/modules/finance/credit-lines.ts), tests in `tests/credit-lines.test.ts`, data in credit-line-data.ts, pages
  `/loans/credit/new` and `/loans/credit/[id]` (record route kind `creditLine`)). Admins add one: limit, optional rate (estimate only),
  what's owed when tracking starts (already in the books: no entry), liability / interest / bank accounts (locked once activity exists).
  Members record **draws** (Dr bank, Cr line), **repayments** (Dr line, Cr bank) and **interest** (Dr interest, Cr bank, or Cr line when
  added to the balance), entry kind LOAN_PAYMENT; `activityProblem` refuses going over the limit or repaying more than owed. Undo
  the newest (admins) reverses. The page compares with the books' balance of the account. The `loans` tool lists lines too.
- **Variable rates** (section "Rate changes" on the loan page; table `loan_rate_changes`, one per loan and date, migration `loan_rate_changes`):
  members add a new rate from a date (`rateChangeProblem`: 0–40%, after the newest recorded payment's date, one per date); payments due on or
  after it use it (`rateOn`). `loanSchedule(terms, extras, rateChanges)`: a LEVEL loan set by its number of payments is re-worked at each change
  (`levelPayment` of the balance over the payments left, so it still ends on time); one set by its payment keeps it (refused if it no longer
  covers the interest); FIXED_PRINCIPAL changes only interest. Nothing is posted. Remove (admins) only while no recorded payment used it
  (`removeRateProblem`). Audited (LoanRateChange). The header shows the rate now and the starting rate.

## Sales tax (2026-12-21)

**Sales tax** (`/sales-tax`, sidebar under Finance after Loans; settings at `/sales-tax/settings`). Pure rules in
[sales-tax.ts](src/modules/finance/sales-tax.ts) (tests in `tests/sales-tax.test.ts`), database side in sales-tax-data.ts.
- Tables `sales_tax_settings` (one per company: frequency MONTHLY / QUARTERLY / ANNUAL, due day of the next month, start date
  snapped to a period start, the tax account, default 2200), `shop_tax_rates` (combined rate per shop from a date; rows added when
  it changes) and `sales_tax_filings` (one per period: collected and paid, own entry or matched entry, or neither for a zero
  return). Migration `sales_tax`. Rates are thousandths of a percent like loans (9.875% = 9875), entered by admins/owners.
- **Collected** = the tax account's credits less debits per shop per day on entries with a sales line (year-end closes left
  out). **By the rate** = net sales × the shop's rate on each day (`shopPeriod`, split where a rate changes). Off by more than 2%
  (at least $5, `tolerance`) is flagged ("Check the POS tax settings, tax-free sales or the rate"). Rates never change the books.
- Periods newest first (last 24), status filed / not over yet / due / late (`periodStatus`; a due date on a weekend or federal holiday moves to the next weekday, `onOrAfterWorkday` /
  `federalHolidays` in tax-dates.ts; state-only holidays are not known).
  Tiles: owed per the books (tax account today), collected not filed (should match), next return.
- **File** the next return (members; returns in order): amount paid, date (after the period, not in the future), bank account;
  entry kind **SALES_TAX_PAYMENT**, ref `sales-tax:<entity>:<period start>`: each shop's collected tax debited at that shop, the
  bank credited, and any difference (on-time discount kept, penalty) to an income/expense account chosen (`filingLines`). Or
  **This is the payment** for an entry already in the books that debits the tax account after the period, up to 30 days past due
  (`filingMatches`). Undo the newest (admins) reverses our entry or unlinks. SALES_TAX_PAYMENT entries are locked in Transactions.
- CSV per period for the return (`/sales-tax/export?entity=&period=`, audited "export").
- Ask Augustan `sales_tax` tool ("sales tax", "tax return", "ST-1"); Needs attention reports late returns (bad) and shops off
  their rate in finished, unfiled periods (warn) (`salesTaxFindings`, source kind `sales-tax`).
- Demo: 7% on every demo sale (`DEMO_SALES_TAX_MILLI`; card and cash sales now carry a 2200 line, so bank and cash balances are
  higher than before; net sales unchanged), paid on the 20th of the next month per shop; seed files Dec 2024 to Oct 2026 as
  matched returns, November 2026 is left to file. Deleting a company must delete its filings and settings first (the demo reset does).
- **More than one return** (2026-12-24; migration `sales_tax_returns`): a company can have several returns (`SalesTaxSettings` rows with
  `name` and `position`; the first is its main return), e.g. a city tax filed apart from the state's. Each keeps its own frequency, due
  day, start, tax account, shop rates (`ShopTaxRate.settingsId`) and filings (`SalesTaxFiling.settingsId`, unique per return and period).
  Tabs on Sales tax and its settings (`return-tabs.tsx`, `?return=<id>`, "+ Add a return" = `?return=new`, admins); a return with no
  filings can be deleted. Every form carries `return`. When returns share a tax account, each shop-day's tax there is shared out by
  their rates that day (`returnShare`, `splitCollected` largest remainder, `rateOnDay` in sales-tax.ts); tax without a shop and days no
  return has a rate for go to the first return; net sales stay whole for each. Filing entries use ref
  `sales-tax:<entity>:<return>:<period start>`, lock `sales-tax:<return>`. `loadSalesTaxReturns` feeds the tool and Needs attention
  (labels "<return>, <period>" when there are several). The migration gave companies with rates but no settings a monthly return on 2200.
- Not done: state return forms or e-filing, tax-exempt sales by item (needs item-level POS data), use tax, state-only holidays.

## Fixed assets (2026-12-21)

**Fixed assets** (`/assets`, sidebar under Finance after Sales tax; record route `/assets/{id}(/edit)?` in record-routes.ts). Pure rules in
[assets.ts](src/modules/finance/assets.ts) (tests in `tests/assets.test.ts`), database side in asset-data.ts.
- Tables `fixed_assets` (company, optional shop, name, cost, salvage, life in months, in-service month, tracking start month,
  depreciation taken before tracking, asset / accumulated / expense accounts (defaults 1500 / 1590 / 6900), note, disposal),
  `depreciation_runs` (one per company per month: our entry or a matched one) and `depreciation_run_lines` (amount per asset).
  Migration `fixed_assets`.
- Straight line by month (`monthAmount`: cost less salvage shared over the life, the cents spread so the total is exact);
  `scheduledThrough` caps at depreciable − before and stops the month before a disposal. A run records, per asset, due through
  the month less what runs already recorded (`dueForRun`), so an asset added late catches up in the next run.
- **Record <month> depreciation** (members; finished months, in order): one entry, kind **DEPRECIATION**, ref
  `depreciation:<entity>:<YYYY-MM>`, dated the month end: Dr expense, Cr accumulated, by account and shop (`runLines`). Or **This is it**
  for an entry already in the books in the month or 10 days after (`runMatches`), **only when it charges exactly the month's total**
  (`matchRun` refuses otherwise, so asset pages never show depreciation the books don't have). Undo the newest (admins): reverses ours or unlinks.
- **Sold or scrapped** (admins; depreciation recorded through the month before): entry kind **ASSET_DISPOSAL**, ref `asset-disposal:<id>`:
  Dr bank (received), Dr accumulated, Cr asset cost, gain or loss to a chosen account (`disposalLines`). Undo the sale reverses it.
  DEPRECIATION and ASSET_DISPOSAL entries can't be edited or reversed from Transactions.
- Terms, accounts and shop lock once an asset is in a run or disposed; Delete only before any run.
- Ask Augustan `fixed_assets` tool ("fixed assets", "depreciation", "equipment worth").
- Demo (`demoAssets`): "<shop> shop equipment" per shop, $45,000, salvage $2,200, 80 months from May 2024, $3,580 taken before
  December 2024; its 24 months are matched to the demo's existing "Depreciation, <Month>" entries, so the books are unchanged.
  Deleting a company must delete its depreciation runs and assets first (the demo reset does).
- **Declining balance** (migration `asset_methods`; `FixedAsset.method` STRAIGHT_LINE / DECLINING_BALANCE, `factorBp` 15000 or 20000; form "Method"):
  `lifeAmounts` gives each month of the life: book value × factor / life months (half up), switching to straight line over the months left
  once bigger, never below salvage, the last month bringing it to salvage. Locked like other terms once a run includes the asset.
- **Move to another shop** (admins; table `asset_transfers`): entry kind **ASSET_TRANSFER** (ref `asset-transfer:<id>:<date>:…`): cost and
  accumulated depreciation leave the old shop and arrive at the new one (`transferLines`); later runs charge the new shop. Needs depreciation
  through the month before and no run on/after it including the asset (`readyToTakeOff`, shared with selling). Undo the newest move. Locked in Transactions.
- **Selling part** (Share (%) on Sold or scrapped, `readShare`): `splitAsset` makes the part its own asset (`splitFromId`, its share of cost,
  salvage, before and recorded depreciation, which it carries as `carriedAccum`; the rest gets the negative) and sells it. Recorded depreciation
  everywhere = run lines + `carriedAccum`. "Undo the sale" on the part merges it back (refused once later runs, moves or part sales exist).
  Undoing a month is refused when an asset in it was moved or partly sold later.
- **Tax depreciation (MACRS)** (2026-12-24; migration `asset_tax_depreciation`; never posted): per asset `taxClass` ("3"…"39", null = not
  tracked), `taxConvention` (HALF_YEAR / MID_QUARTER; 27.5 and 39 always mid-month), `taxSection179` (cents) and `taxBonusBp`, editable any
  time by admins (section "Tax depreciation (MACRS)" on the asset page, `saveAssetTaxAction`, audited FixedAssetTax). Pure rules in
  [macrs.ts](src/modules/finance/macrs.ts) (tests in `tests/macrs.test.ts`): `macrsTable` builds the Pub. 946 percentages the IRS way (200% DB
  for 3–10 years, 150% for 15–20, switching to straight line, each year rounded; reproduces Tables A-1 to A-5), `taxSchedule` (section 179 and
  bonus first, then the table × basis, the last year taking the cents left; disposal = half year / quarter fraction / mid-month, nothing in
  the year placed in service), `midQuarterRequired` (40% test), `taxYearSummary` (Form 4562 layout: Part I, line 14, line 17, line 19 by
  class). Fixed assets shows "Tax depreciation for <year>" (`?taxYear=`) with the mid-quarter warning; CSV `/assets/tax-export?entity=&year=`
  (audited "export"). Calendar tax years only; ADS, 150% election, listed property limits, section 179 income/dollar limits not checked; a
  split part starts untracked.
- Not done: impairment.

## Expense agent: review queue and rules (2026-12-21)

**Review queue** (`/bookkeeping/review`, sidebar under Finance after Transactions; tabs `Review queue` / `Rules` from
bookkeeping/tabs.tsx) and **Rules** (`/bookkeeping/rules`). Pure rules in [expense-agent.ts](src/modules/bookkeeping/expense-agent.ts)
(tests in `tests/expense-agent.test.ts`), database side in review-data.ts, the optional AI call in expense-ai.ts.
- Tables `imported_lines` (statement lines waiting: account, date, description, signed amount, the bank import's row fingerprint
  `ref`, unique per company + account + ref; status PENDING / POSTED / IGNORED; `entryId` once approved; the AI's stored
  suggestion `ai*`) and `category_rules` (description contains → account, optional shop, vendor, memo; money in / out / either;
  times used). Migration `review_queue`.
- **Add a statement**: the same CSV / OFX / QFX / QBO reader as the bank import, for any bank, cash or card account (1000–1099,
  2100–2199). Rows already queued or already in the books (same `<account>:<ref>`) are skipped. Nothing is posted.
- **Suggestions** (`suggestAll`, worked out on every page load): saved rule (95%; longest text wins, in/out beats either) →
  transfer between own accounts (opposite amount on another statement account within 3 days: 90%, recorded once from the
  lower-numbered account, the other flagged as a duplicate; or transfer words with only one card / bank to pick: 75%) → the AI's
  stored suggestion (capped at 85%) → built-in `suggestCategory` (60%, 10 less when the shop can't be told). Vendor from
  `cleanVendor`, shop from the text (`matchLocation`) or the only shop. **Flags**: duplicate (same account, amount and
  description within a day), already in the books (`possibleMatches` against entries on that account, with a link), transfer,
  possibly personal (`personalReason`: streaming, gym, payments to people, alcohol, personal care, pharmacy, entertainment,
  travel; not when a rule matched).
- **Approve selected / Approve all / Ignore selected** (members). Approve all takes only lines with an account and no duplicate,
  in-the-books or personal flag (`approvableInBulk`). Each line is its own entry (`entryFor`: MONEY_OUT / MONEY_IN, TRANSFER
  when the other account is a bank or card; same shop on both lines), source BANK_IMPORT, `externalRef` the bank import's
  fingerprint (so the bank import skips it), `:again-<n>` when re-approved after an undo; claimed with `updateMany` so it can't
  post twice; one failing line doesn't stop the others. The transaction page says "From: Review queue". **Undo** (Recorded tab)
  reverses the entry (today, or its date if later) and the line waits again; refused when the entry was edited in Transactions.
  Ignored lines can go back to waiting. Audited (ImportedLine: create, approve, archive, restore, reopen; CategoryRule).
- **Rules from corrections**: changing a suggested account or shop (or choosing one where there was none) shows "Save as a rule:
  contains [vendor's first word]" under the account, ticked when a suggestion was changed. Rules page: add, edit (members),
  delete (admins).
- **AI (optional, paid, AI mode only)**: "Ask AI about the rest" appears only when `aiSettings` is on (API key + organization
  allowed: the demo). Asks about at most 40 waiting lines no rule or transfer covers and not asked before; sends only date, amount,
  description, the chart of accounts and shop names; structured JSON output (`aiSchema`, account codes and shops as enums),
  checked by `readAiReply`. Suggestions only; the cost is shown.
- Ask Augustan `expense_review` tool ("log my December card expenses", "review queue", "uncategorized"): counts by card / bank,
  ready to approve, flags, with a link to the queue. Read-only, like every tool.
- Demo ([prisma/demo-review.ts](prisma/demo-review.ts), tests in `tests/demo-review.test.ts`): 15 December 2026 lines (card and
  bank) and two rules; 8 ready for Approve all. Deleting a company must delete its queue lines and rules first (the demo reset does).
- The isolation tests found that rule deletes and line changes trusted the company in the form: every change now also checks
  `entity.organizationId`.
- **Split** ("Split across accounts or shops" under a line's account): up to 6 parts (`MAX_SPLIT`) of amount, account and shop with a running
  "still to share out"; `readSplit` needs 2+ parts above zero adding up to the line, no bank or card accounts; approving makes one entry
  (`splitEntryFor`: each part against its account and shop, the statement account taking its share at the same shop). No rule is offered for a split.
- Not done: bank feeds (needs a paid service), receipt matching.

## Bookkeeping section, Connections and the franchise switch (2026-12-21)

- **Sidebar**: a **Bookkeeping** section under Finance: Review queue, Rules, Reconcile (`/bank/reconcile`), Journal entries
  (`/transactions`) and Month-end close (`/accounts/month-end`). Pages kept their addresses, so old links work. The active
  link is the longest matching address (`activeHref` in [nav.ts](src/lib/nav.ts), tests in `tests/nav.test.ts`), so
  /bank/reconcile lights Reconcile, not Bank. Franchise fees is no longer in the sidebar.
- **Settings → Connections** (`/settings/connections`): a status card per company (connected or not, shops linked, last
  successful fetch and the day it covered, the last problem if newer, and POS days missing in the last 60 days from
  `loadCompleteness`, closed days left out), then the POS connection panel. `syncToast` records each run in
  `pos_sync_status` (one row per company: last success, the newest day fetched, last error; migration `connections`).
- **Franchise fees switch** (`Organization.franchiseFeesEnabled`, default off for new organizations; the migration turned it
  on for every organization that existed, so the pilot's is unchanged). Admins and owners flip it on Connections
  (`setFranchiseFeesAction`, audited). Off hides the dashboard tile, the franchise fee findings in Needs attention, the
  `franchise_fees` tool's answer and the page (which says how to turn them on), and refuses recording missing fees. Nothing
  is deleted; the calculations are unchanged.

## Direct deposit (2026-12-22)

ACH/NACHA files for approved pay runs, behind a safety switch. Pure rules in [nacha.ts](src/modules/payroll/nacha.ts) (tests in
`tests/nacha.test.ts`), database side in direct-deposit-data.ts, actions in payroll/direct-deposit-actions.ts. Migration `direct_deposit`.
- **Switch** `PayrollSettings.directDepositLive` (default off for every organization, the pilot included): Payroll → Settings →
  Direct deposit; owners only, typing ENABLE (`confirmsEnable`), needs the ACH details first; audited (DirectDepositSwitch). While off a
  yellow **"Trial mode, no money will move"** banner shows and only TEST files can be made.
- **ACH details** (owners): company name (16), company ID (10), originating routing (ABA-checked), immediate destination and bank name,
  immediate origin, origin name (`readAchCompany`).
- **Employee bank accounts** (`employee_bank_accounts`, owners only, on the employee page): slot 1 gets the rest, optional slot 2 a fixed
  amount or percent (`readSplit`, `splitNet`); routing (ABA checksum, `abaValid`) and account sealed together like SSNs (context
  `employee-bank`); screens and audits show the last 4 only; blank boxes keep the saved account.
- **Pay run → Direct deposit** (`/payroll/runs/[id]/direct-deposit`, approved runs): summary before download (deposits, splits, paper checks
  for people without an account, total, effective date 2 banking days out skipping weekends and Fed holidays, `effectiveDateFor`).
  **TEST file** (GET `…/direct-deposit/file`, admins/owners): account numbers zeros, reference TESTFILE, filename TEST-DO-NOT-UPLOAD-…,
  not saved, audited "export". **Real file** only through `createDepositFileAction` (owner, switch on, ACH ready; `whyNoLiveFile`, checked
  again inside the transaction under an advisory lock): PPD batch, service class 220, codes 22/32, entry hash and control totals, blocks of 10;
  saved sealed in `direct_deposit_files` (with `direct_deposit_entries`, last 4 only) for owners to download again (`?file=<id>`), file ID
  modifier A–Z/0–9 per day, and the run gets `directDepositLockedAt`: it can no longer be voided. A second real file is a **re-issue**:
  needs a reason and the chosen paychecks.
- **Email pay stubs** shows only while live: `emailPayStubs` (stub-email-data.ts) sends each person in the run their own stub PDF to the
  email on their employee page (outbox kind `pay-stub:<line id>`; already-sent paychecks skipped, so it retries only failures; ~2 a
  second for Resend free; the page has maxDuration 60), audited with counts only.
- **Prenotes** (Payroll → Settings → Direct deposit → Prenotes; migration `prenotes`): each working employee's account shows no prenote yet /
  sent, clear from <date> (`prenoteStatus`, `PRENOTE_BANKING_DAYS` = 3) / clear. **Make prenote file** (owners, switch on, ACH ready;
  `createPrenoteFile`, same advisory lock and file ID modifiers as deposit files) builds $0 entries with codes 23 / 33 (`buildAchFile` with
  `prenote: true`, batch "PRENOTE"), saves it sealed in `prenote_files`, marks the accounts (`EmployeeBankAccount.prenoteSentAt`, cleared when
  the number changes); owners download it at `/payroll/prenotes/file?id=` (audited). Prenotes never block a deposit.
- Not done: sending files to the bank automatically (needs the bank's SFTP/API), notifications of change (C01…), debits. Returns: see below.

## Bill payments by ACH (2026-12-23)

Pay vendors with a bank file instead of checks, reusing the direct-deposit pieces and **the same safety switch**
(`PayrollSettings.directDepositLive` and the company's ACH details on Payroll → Settings → Direct deposit). Pure rules in
[vendor-ach.ts](src/modules/operations/vendor-ach.ts) (tests in `tests/vendor-ach.test.ts`), data in vendor-ach-data.ts. Migrations `vendor_ach`, `vendor_ach_cascade`.
- **Vendor bank account** (vendor page, section `#bank-account`; table `vendor_bank_accounts`, one per contact): owners enter or remove it,
  sealed like employees' (context `vendor-bank`); everyone sees type and last 4; audited with the last 4 only.
- **`buildAchFile`** gained `sec` (PPD default / CCD), `description` and `fileKind`, and per-entry `addenda` (one 705 record, CCD only;
  control records count entries + addenda; payroll files unchanged).
- **`/bills/ach?entity=&payments=`** (admins and owners; linked from Pay bills' done message as "Pay them by ACH file instead of checks";
  Pay bills now passes `paid=<payment ids>`): one CCD+ entry per vendor (`vendorAchPlan`; addenda "INV 1001, 1002 +N MORE", `addendaText`),
  left out with why: undone, paid by check, already in a real file, not paid from a bank account (10xx), no vendor account. Effective date
  2 banking days out. **TEST file** (GET `/bills/ach/file?entity=&payments=`, zeroed accounts, TEST-DO-NOT-UPLOAD-vendors-…, audited
  export). **Real file** only through `createVendorFileAction` (owner, switch on, ACH ready; `whyNoVendorFile` checked again under the
  `ach:<entity>` advisory lock): saved sealed in `vendor_payment_files` with `vendor_payment_entries` (one per payment, `paymentId`
  unique), owners download again (`?file=`). The day's file letter counts payroll, prenote and vendor files together.
- The payments are already in the books from Pay bills; the file only tells the bank to send them. Not done: re-issuing a returned payment,
  sending files to the bank automatically.

## Returned ACH payments (2026-12-24)

**Bank → Returned payments** (`/bank/returns`, tab of Bank via `GroupTabs group="banking"`; admins and owners): real direct deposit files and
vendor payment files of the last 120 days (`RETURNS_LOOKBACK_DAYS`), each line with **Record a return** (reason code from `RETURN_CODES`, R01–R31,
the date it came back, not before the file nor in the future, `returnDateProblem`). Pure rules in [ach-returns.ts](src/modules/payroll/ach-returns.ts)
(tests in `tests/ach-returns.test.ts`), data in ach-return-data.ts, under the `ach:<entity>` advisory lock. Table `ach_returns` (migration `ach_returns`;
`entryIds`, `paymentIds` as uuid arrays; `undoneAt`). New entry kind **ACH_RETURN** (locked in Transactions):
- **Paycheck**: Dr the bank account chosen (default 1010), Cr 2300 net pay (`payrollReturnLines`): the employee is owed again; then pay by check or a
  re-issue file (linked from the pay run's Direct deposit page).
- **Vendor** (one vendor in one file = all its payments): each payment's entry turned around (`vendorReturnLines`, own entry per payment since
  `InvoicePayment.undoEntryId` is unique) and the payment marked undone, so the bills are owed again. A new entry, not a reversal, so it works when
  the payment is on a finished reconciliation.
- **Undo** (with a reason) reverses them; refused once the paycheck went out again in a later file or a bill was paid again. `returnAdvice` says what
  to do next (new bank details for R02/R03/R04…, the estate for R14/R15). Audited (AchReturn, last 4 only).

## Email (Resend, 2026-12-22, user choice)

[email.ts](src/lib/email.ts) sends through Resend's HTTP API (no package) when `RESEND_API_KEY` and `EMAIL_FROM` are set (free plan:
3,000 a month, 100 a day; needs a verified domain to reach anyone but the account owner; set-up in docs/DEPLOY.md step 7). Pure parts in
[email-format.ts](src/lib/email-format.ts) (tests in `tests/email-format.test.ts`): `readFrom`, `readEmailAddress`, `resendRequest` (refuses
bad addresses and newlines in the subject), `payStubEmail` (no amounts in the text), `resendBase` (local fake via `RESEND_API_BASE` only
outside production). Every email is saved in `outbound_emails` first (attachments not kept), then marked sent or given the error. Price
notices (Platform admin) now go out once email is on. AI mode stays off on the live site (user choice 2026-12-22).
Email is **on in production** (keys added 2026-12-22).
- **Forgot password** (`/forgot-password`, link on sign-in; public in proxy.ts with `/reset-password`): Better Auth's
  `requestPasswordReset` → `sendResetPassword` in auth.ts → `sendResetPasswordEmail` ([password-links.ts](src/lib/password-links.ts)).
  Links last `RESET_LINK_MINUTES` (60), work once, sign out every session (`revokeSessionsOnPasswordReset`); `onPasswordReset` marks
  the email verified and clears a sign-in lock. Unknown emails get the same answer and no email. Without email the page says to ask an admin.
- **Invites**: Settings → Add a person has "Email them a link to choose their own password" (ticked) while email is on:
  `sendInviteEmail` makes a Better Auth reset token itself (7 days, `INVITE_LINK_DAYS`) and the link lands on
  `/reset-password?welcome=1`; the temporary password shows only if the email fails. Members list: **Email a password link** (admins;
  owners only for owners; not yourself), audited.
- The outbox never keeps a sign-in link (`savedText`, `withoutLink`).
- **Settings → Email** (`/settings/email`): on/off and the From address; admins get **Send a test email to me** (5 a day per
  organization) and the last 25 emails with sent / error (`emailKindLabel`).
- **Your emails** (same tab, every member for themselves; table `email_subscriptions`, enum `EmailDigest`, migration
  `email_subscriptions`): **Daily flash each morning** and **Documents to renew, on Mondays**. Sent by the nightly job
  `/api/cron/morning-emails` (vercel.json, 12:00 UTC, an hour after the POS fetch; CRON_SECRET like the other) through
  `sendMorningEmails` ([digest-data.ts](src/modules/notifications/digest-data.ts)): yesterday's `loadFlash` per company, only when a
  company has sales (`flashHasSales`); documents expired or within 30 days (`documentsToRenew`, `RENEW_WITHIN_DAYS`), only when
  there are some. Only to current members, only their organization's figures, finance division open; once per person per day (outbox
  kind `daily-flash:<day>:<user>` / `doc-reminders:<day>:<user>`). Texts in [digests.ts](src/modules/notifications/digests.ts)
  (tests in `tests/digests.test.ts`), each with a link to turn them off.

## Augustan OS home (2026-12-22, user request)

`/os` (route group `src/app/(os)`, its own layout and navy sidebar: Home, the **Divisions** drop-down from `divisionCards`
(open → the division's home, else Subscribe / Locked / Coming soon), Settings, Platform admin for admins) is the first
page after signing in (sign-in page and action), creating an organization (onboarding) and Stripe Checkout (`/billing/return`).
`/divisions` redirects there (next.config.ts); locked divisions send people to `/os?locked=<slug>`.
**Everything right of the sidebar is a chat** (changed 2026-12-22, user request; the agents cards are gone): messages scroll above,
a text bar at the bottom (Enter sends, Shift+Enter a new line) with a **+** button. Pure rules in
[finance-basics.ts](src/modules/os/finance-basics.ts) (tests in `tests/finance-basics.test.ts`).
- Questions post to Ask Augustan's `ask` action with `from=os` (it returns to /os; same `chat_messages` history). It answers only
  finance and the business: "what is / define / explain <term>" with no shop, period, number or "our" (`isDefinitionQuestion`, user
  choice 2026-12-22) → the definition; a question command mode places → its tool (needs Finance open); else a general finance term →
  `financeBasics` (built-in explanations, mode "basics", label **Finance basics**, with a "general information" note); else not about
  finance (`isFinanceTopic`) → `OFF_TOPIC`; else AI mode when on, or command mode's help. The AI system prompt now allows brief
  general finance explanations and declines other topics.
- **+ uploads** (members, Finance open; `uploadToChat` in (os)/os/actions.ts, data in [chat-documents.ts](src/modules/os/chat-documents.ts)):
  saved through `uploadDocument` in Documents (kind RECEIPT; same type checks and limits), a chat message with `documentId` and
  `docDetails` (migration `os_chat`). With AI mode on (allowed organizations only) the AI reads kind, vendor, date, total and number
  (structured output `docSchema`, checked by `readDocDetails`; PNG/JPEG/WebP/PDF) to fill the card. **Send to Augustan Finance**
  (`sendToFinance`) saves a DRAFT bill (vendor matched by name or added, one line to the chosen expense account, which sets the company)
  with the document attached, audited. Nothing reaches the books until someone records the bill.
- Ask Augustan's page hides upload messages. `AiAnswer` / `callsOf` moved to src/components/ai-answer.tsx.
- **"Ask Augustan AI"**: while the current chat is empty a plain white panel with that title sits above the text bar; it goes once
  a question is asked (the example chips are gone).
- **Previous conversations** (second sidebar drop-down, `previousConversations`, newest 20): table `chat_conversations` and
  `ChatMessage.conversationId` (migration `chat_conversations`). The **current chat** is the messages with no conversation; every
  query of it (OS home, Ask Augustan page, follow-ups, AI history, Clear) filters `conversationId: null`. `archiveCurrentChats`
  ([chat-history.ts](src/modules/os/chat-history.ts)) files them, one conversation per organization titled by the first question
  (`conversationTitle`), from Better Auth's before-hook on **/sign-out** and after a successful **sign-in** (sessions also end
  without the button, e.g. deploys); it never blocks signing in or out. `/os?c=<id>` shows one read-only (own conversations only),
  with Back and **Delete** (`deleteConversation`; documents uploaded in it stay). Clear chat empties only the current chat.

## Sidebar consolidated (2026-12-22, user request)

Finance: Dashboard, Ask Augustan, Reports, Chart of accounts, Bank, Sales tax. Bookkeeping: Review queue, Reconcile, Journal
entries, Month-end close. Business: Customers & vendors, Invoices, Bills, Inventory & purchasing, Documents, Schedule, Payroll.
Folded-in pages keep their addresses and became tabs, and highlight their parent (`also` in app-sidebar.tsx): Daily flash
(tab of Dashboard, `GroupTabs group="overview"` in src/components/group-tabs.tsx), Forecast and Calculators (in `ReportTabs`),
Fixed assets (in `AccountTabs`), Loans (`GroupTabs group="banking"`, Bank's own tab is "Accounts & activity"), Rules (tab of
Review queue), Purchasing (in `InventoryTabs`).

## Works on phones (2026-12-22, user request)

- Both navy sidebars (Finance, `AppSidebar`; OS home) use `CollapsibleNav` (src/components/collapsible-nav.tsx): on screens under 768px only
  the name and a **Menu** button show; it opens the whole menu and who is signed in (with Sign out), and choosing a page closes it.
- Phone rules in globals.css (`@media (max-width: 767px)`): tables in a page scroll sideways on their own (`display: block`,
  `overflow-x: auto`, `position: relative` so screen-reader labels stay inside, cells on one line), grid cells may shrink, tab and
  filter rows (`nav.flex`) wrap, text boxes are 16px (no zoom on tap). The layouts' outer box has `min-w-0`.
- Checked by opening all 82 signed-in pages plus the sign-in pages at 390px wide: nothing wider than the screen. New pages: keep
  tables as plain `<table>` and rows of links in a `nav.flex` and they follow the same rules.

## Subscriptions by division (2026-12-21)

Flow: create an account → set up the organization (Owner) → **Choose a plan** (`/plans`) → Stripe Checkout →
`/billing/return` (reads the new subscription from Stripe at once) → **Select a division** (`/divisions`). Pure rules in
[billing.ts](src/modules/billing/billing.ts) (tests in `tests/billing.test.ts`), Stripe calls over plain fetch in
[stripe-client.ts](src/modules/billing/stripe-client.ts) (no package), database side in billing-data.ts.
- Tables `divisions` (slug, name, description, status AVAILABLE / COMING_SOON, home path, order, `priceCents` a month,
  the Stripe price/product and whether they were made with a live key), `division_subscriptions` (one per organization
  and division: Stripe subscription id, status, price, period end, cancel at period end) and `stripe_events` (handled
  webhook ids). `Organization.pilot` and `stripeCustomerId`. Migration `billing`: every existing organization is a
  **pilot** (free), Finance available at $25/month, "Augustan OS Operations" coming soon. Divisions are rows: add or
  open one without code (its pages still need code; `divisionForPath` maps addresses to divisions, all Finance for now).
- **Billing is off until `STRIPE_SECRET_KEY` is set** (`billingOn`): then every available division is open. With it on,
  `divisionAccess`: coming soon → closed; pilot → open; ACTIVE / TRIALING → open; past due, unpaid, canceled, incomplete,
  paused → locked. The **proxy** sends a page of a division the organization can't open (and server actions posted to it)
  to `/divisions?locked=<slug>`; `/divisions`, `/plans`, `/settings/billing`, `/billing/*`, `/account`, sign-in pages and
  `/api/*` stay open (`OPEN_PATHS`). Open answers are cached 15 s per sign-in cookie, locked ones never. The nightly job
  skips locked organizations (`organizationHas`).
- **Checkout** (owners, `subscribeAction`): one Stripe customer per organization (name only; Checkout asks for the email),
  the division's price made the first time (product + monthly price, again when the key's mode changes), the organization
  and division in the subscription's metadata. Audited on the organization ("checkoutStarted").
- **Webhook** `/api/stripe/webhook` (public in proxy.ts): Stripe-Signature checked (`verifyStripeSignature`, HMAC-SHA256 with
  `STRIPE_WEBHOOK_SECRET`, 5 minutes, constant time; access-checks.test.ts requires it), then the subscription is **read back
  from Stripe** and saved (`syncSubscription`); repeated events do nothing; an old closed subscription never replaces an open
  one (`replacesRow`); status changes audited with no actor. Events: checkout.session.completed, customer.subscription.*,
  invoice.paid, invoice.payment_failed.
- **Settings → Billing** (`/settings/billing`): pilot note, or each subscription with status, price, renews / ends, a
  "Stripe test mode" tag, and **Manage billing** (owners) → Stripe's customer portal (`manageBillingAction`).
- Onboarding goes to `/plans` while billing is on. The demo organization is a pilot (seed). Set-up steps for the user:
  docs/DEPLOY.md step 5. Locally a fake Stripe can stand in via `STRIPE_API_BASE=http://127.0.0.1:<port>/v1` (refused in
  production, `stripeApiBase`).
- Not done: changing price for existing subscribers (Task D: platform admin), trials, coupons, taxes, per-seat pricing.

## Platform admin: division pricing (2026-12-21)

**Platform admin** (`/platform`, outside any organization; link on Select a division) for the emails in
**`PLATFORM_ADMIN_EMAILS`** only (env, comma-separated, never in code: `isPlatformAdmin` in [platform-admins.ts](src/lib/platform-admins.ts);
`requirePlatformAdmin` in platform-admin.ts; the proxy answers 404 for everyone else before the page starts; the isolation
test checks a customer gets 404). Pure rules in [pricing.ts](src/modules/billing/pricing.ts) (tests in `tests/pricing.test.ts`),
data in pricing-data.ts, actions in src/app/platform/actions.ts.
- Tables `division_cost_lines` (kind HOSTING / DATABASE / AI / STRIPE_FEES / POS_API / OTHER, label, monthly cents),
  `division_prices` (the **price history**, rows only added: old → new, the cost and paying subscribers used, Stripe price, who,
  when), `price_moves` (one per subscription per new price: WAITING_NOTICE → NOTICE_SENT → MOVED, or CANCELED / FAILED) and
  `outbound_emails` (outbox). Migrations `pricing`, `pricing_optional_price`.
- **Rule** (`priceFromCosts`): price = 2.5 × total monthly cost / paying active subscribers (pilots not counted; none counts as
  1), rounded up to the next whole dollar, at least $25 (`MIN_PRICE_CENTS`); all in bigint cents. `profitAt` gives profit and
  margin (basis points) at the current and the calculated price.
- **Apply new price** (confirm box; the figure is worked out again and must match the page): a new Stripe price on the division's
  product (`newStripePrice`; prices can't be edited in Stripe), used for new signups at once (`Division.priceCents` /
  `stripePriceId`); without a Stripe key only the price is saved (made in Stripe at the first Checkout). Each paying subscription
  gets a price move (older unfinished moves canceled). **Prices never change without this click.**
- `processPriceMoves` (right after applying, and nightly in /api/cron/pos-sales): sends the notice to the organization's owners
  (`priceNotice`) **only when email is set up** (`emailConfigured` in src/lib/email.ts: false, no service chosen yet), then the
  move is due at the first renewal at least 30 days after the email (`effectiveRenewal`); within 3 days of that renewal, while it
  is the current period's end (`moveDueNow`), the Stripe subscription item gets the new price with no proration. Without email,
  subscribers stay on their price.
- Also adds and edits divisions (name, description, status, opens at, order; the short name is set once).

## Data completeness badge (2026-12-21)

A yellow **Incomplete** badge (`CompletenessBadge`, src/components/completeness-badge.tsx) on the dashboard and the four
report tabs (P&L, balance sheet (checked for the month of its date), cash flow, budget vs actual) lists what looks missing
for the period. Rules in [completeness.ts](src/modules/finance/completeness.ts) (tests in `tests/completeness.test.ts`),
data in completeness-data.ts. It never changes a figure.
- Per shop: POS sales for every day, from the shop's first sale ever up to yesterday (monthly/weekly summary imports count
  for the days their refs cover, via `refDays`): "POS sales missing Nov 3 to 5 for Riverside". Per finished month: any
  payroll line (6000–6099) and any other cost line at each shop ("No payroll for Nov", "… at Riverside" when only some).
- Per company, per finished month: any entry with source `BANK_IMPORT` ("No bank imports for Nov"; the demo has none).
- Net margin above 60% (`HIGH_MARGIN_BPS`), for the total and each shop/company: "Check: costs may be missing (net margin …)".
- **Closed days** (Settings → **Closed days**, `/settings/closed-days`): days a shop is closed don't count as missing POS
  sales. Each shop has weekdays it is always closed (`Location.closedWeekdays`, 0 = Sunday) and other closed days (table
  `shop_closed_days`, one row per shop per day with a note; migration `shop_closed_days`), listed in runs (`groupClosedDays`) with
  Remove. Admins and owners edit; up to 62 days at a time and a year ahead (`readClosedRanges`). Each "POS sales missing" line on
  the badge has a **Shop was closed these days** button (admins) that marks its gaps closed and comes back to the same page.
  Data in closed-days-data.ts, audited (ShopClosedDay, Location). Closed days never change a figure.
- **Report downloads**: "Download CSV" / "Download PDF" under each report tab's filters → `/reports/export?report=pl|bs|cf|budget&format=…`
  (members, audited "export"). Tables built in report-export-data.ts from the same report functions as the pages; CSV and
  PDF written by report-export.ts, the badge lines at the top (`completenessLines`). The by-shop views of the balance sheet
  and cash flow download as the standard one-column view.

## No brand or company names on screen (2026-12-21, user rule)

- **"Toast" appears nowhere a user can see**: the connection is "your POS" (Settings → Connections), memos say "POS sales", the summary import is "POS Sales Summary", tab address `?type=pos-summary` (old `toast`/`toast-month` addresses redirect), sample files `pos-daily-sales-sample.csv` / `pos-sales-summary-sample.xlsx`, nightly job `/api/cron/pos-sales`, audit object `PosConnection`. Internal names (files `toast-*.ts`, `toastGuid`, refs `toast-month:`) stay: they are never shown. Migration `no_assumed_company_details` rewrote two template account descriptions.
- **Nothing about one company is assumed**: no default time zone for the POS connection (must be chosen); no default payroll state (`payroll_settings.work_state` has no default; adding staff and starting a pay run first ask for Payroll → Settings, `PAYROLL_SETTINGS_FIRST`). Checked 2026-12-21: none of the pilot's shop names (from their report file names) appears in any tracked file.

## Square live (2026-12-21)

Settings → Connections → **Your POS**: "Square (access token)" or "Other POS (client ID and secret)" (Toast, never named).
`ToastConnection.provider` (enum `PosProvider` TOAST / SQUARE, migration `pos_provider`); a Square connection keeps
`{accessToken}` sealed in `credentials` (last 4 in `clientIdHint`) and `apiHost` is always `SQUARE_HOST`
(https://connect.squareup.com: the form can't change it). Square's API costs nothing to read your own account.
- The owner makes an application at developer.squareup.com (any name) and pastes its **Production access token**; **Test
  connection** lists Square's locations with their IDs to copy into 2. Locations (`Location.toastGuid` now holds either a GUID
  or a Square location ID, `readToastGuid`).
- [square-client.ts](src/modules/finance/square-client.ts): `SquareClient` (Square-Version `SQUARE_VERSION` = 2026-11-18): GET
  /v2/locations, POST /v2/orders/search (COMPLETED, closed_at within the day, sorted by CLOSED_AT, cursor pages), GET /v2/refunds
  (COMPLETED, created that day). Days run midnight to midnight in the connection's time zone (`squareDayRange`).
- [square-api.ts](src/modules/finance/square-api.ts) `squareDayTotals` (tests in `tests/square-api.test.ts`): line items gross less
  discounts (GIFT_CARD items = gift cards sold), service charges (AUTO_GRATUITY = tips), order tax, tenders by type
  (`squareTenderField`; amount includes the tip) and Square's fees per tender; orders without line items (returns) count only
  through refunds, which lower sales and the payment type by their whole amount.
- Both POS clients extend `PosHttpClient` (deadline, 429 retries) and implement `PosSource.dayTotals`; `syncToast` picks one with
  `posClientFor`, so fetching, backfill, the nightly job and the duplicate checks are shared. Checked end to end against a fake
  Square on 127.0.0.1 (the row's api_host changed by hand; the demo rebuilt afterwards).
- Refunds don't split tax and tips back out.
- **Card deposits** (2026-12-24; Bank → **Card deposits**, `/bank/deposits`, `GroupTabs group="banking"`; migration `pos_payouts`): Square's
  payouts per linked shop (`SquareClient.payouts` GET /v2/payouts by location and created time, `payoutEntries` GET /v2/payouts/{id}/payout-entries;
  needs PAYOUTS_READ), saved read-only in `pos_payouts` (status, signed amount, arrival date, and once fetched the breakdown: card sales, refunds,
  fees, disputes, other; no entries = unknown, never zeros). Nothing is posted. Fetched by "Fetch deposits now" (members) and nightly in
  /api/cron/pos-sales after the sales (60 days the first time, then from 10 days before the newest, `payoutFetchRange`); outcome on
  `PosSyncStatus.payouts*`, audited with counts (PosPayout). Each deposit shows where it is (`depositStatuses`): in the books (a bank 1000–1099 line
  with the same signed amount from `EARLY_DAYS` 1 before to `LATE_DAYS` 4 after the arrival date, `matchPayouts` closest first, each once), waiting in
  the Review queue, on the way, failed, or not found. **Review queue**: a bank line (not a card) matching a deposit gets source `payout` ("Square
  deposit", 97%, before rules): from 1100 Card deposits in transit (`CARD_CLEARING_CODE`) at the deposit's shop, memo "Square deposit for <shop>, paid
  <date>". Pure rules in [square-payouts.ts](src/modules/finance/square-payouts.ts) (tests in `tests/square-payouts.test.ts`), data in square-payout-data.ts.
  Checked end to end against a fake Square on 127.0.0.1. Not done: item-level refunds, deposits for the other POS (no API).

## Organization isolation (2026-12-21)

Reviewed every page, server action, download route, report, export and Ask Augustan tool: each reads only the signed-in
user's organization (requireMember / requireRole, then an organization or entity filter on every query, linked IDs checked
against the company). Two gaps were found and fixed:
- **Adding a member** (Settings) looked up the email across all organizations: it showed that person's stored name and could
  pull another organization's login in. Now an email used by another organization's login is refused, and the reply only
  repeats the name typed.
- **POS location IDs** were unique across all organizations, so one organization could block (or learn of) another's ID.
  Now unique per company: `@@unique([entityId, toastGuid])` (migration `pos_id_per_company`), checked within the organization.
- **404 for other organizations' records**: with Cache Components a page that calls `notFound()` has already started
  streaming, so the status stayed 200 (the "not found" screen showed, no data). The proxy now checks addresses that open one
  record by ID (`recordRoute` in [record-routes.ts](src/lib/record-routes.ts), tests in `tests/record-routes.test.ts`; lookups in
  record-access-data.ts) and answers **404** before the page starts when the record isn't in the user's organization. Pages
  keep their own checks. New record pages under `[id]` must be added to `recordRoute`. A plain `src/app/not-found.tsx` shows.

**Isolation tests** (`npm run test:isolation`, config `vitest.isolation.config.mts`, files in `tests/isolation/`, kept out
of `npm test`): a separate local database named after `DATABASE_URL`'s plus `_isolation_test` (refuses anything not on
localhost or not ending in `_test`), emptied and given two organizations, Alpha and Bravo (seed.ts: owner, company, shop, a time
clock with a PIN, and one of every record kind; test-only `TEST_AUTH_SECRET` and `TEST_DATA_KEY`). `website.test.ts` signs in as Alpha on the built app (port 3999): Bravo's record pages and
downloads are 404 (Alpha's own are 200), and no page, report or export shows Bravo's names, amounts or IDs, even with Bravo's
company in the address. `in-process.test.ts` runs every Ask Augustan tool and the chat as Alpha, and 27 server actions with
Bravo's IDs; Bravo's rows are compared before and after. Never point it at production.

## Social Security numbers and tax IDs (2026-12-21)

Employees' SSNs (or ITINs) and vendors' tax IDs (SSN or EIN, from their W-9) are stored **encrypted** in their own table
`sensitive_ids` (one row per employee or contact; a CHECK makes it exactly one; migration `sensitive_ids`), so no ordinary
query, page, audit record, chat tool or browser form can carry them. Employee.ssnLast4 and Contact.taxIdKind / taxIdLast4
are what screens show (`maskedTaxId`: •••-••-6789, ••-•••6789; pay stubs print XXX-XX-6789).
- Checking ([tax-ids.ts](src/lib/tax-ids.ts), tests in `tests/tax-ids.test.ts`): `readSsn` (no area 000/666/9xx except ITIN
  groups, no group 00 or serial 0000), `readEin` (no unused prefixes), `readTaxIdChange` (blank keeps, Remove deletes).
- Encryption ([sensitive.ts](src/lib/sensitive.ts), pure; data in sensitive-data.ts, the only code that reads the table):
  AES-256-GCM via secret-box.ts, bound to organization + record kind + id. Key from **`DATA_ENCRYPTION_KEY`** when set,
  else BETTER_AUTH_SECRET; each value starts with which one sealed it (`d:` / `a:`), so adding the key later keeps old values
  readable. Losing the key loses the numbers (they are then shown as missing in the W-2 / 1099 files).
- Entry: the employee page (admins and owners: payroll) and the vendor page (**admins and owners** only; members see the
  last 4). Never sent back to a form after a refusal. Audits say `ssn` / `taxId`: "set", "changed" or "removed".
- In full only in two downloads: the **W-2 file** (column "Social Security number"; says how many are missing) and the
  **1099 file** ("Tax ID", admins and owners; others get "Admins and owners only"). Their audit records count the numbers.
- W-9 *uploads* are still refused: document files aren't encrypted.
- The isolation tests seed both organizations with numbers (test key `TEST_DATA_KEY`) and prove neither can read the other's.

## Sign-in security (before the first real user, 2026-12-20)

- **Passwords**: `passwordProblem` in [password-policy.ts](src/lib/password-policy.ts) (12+ characters
  with three of lower/upper/number/symbol, or 16+; not common, not the email or name) runs inside
  Better Auth's `hooks.before` in [auth.ts](src/lib/auth.ts) for sign-up, change, reset and set
  password, and in the forms for a quick hint. Temporary passwords from Settings pass it.
- **Lockout**: 5 failed sign-ins in a row lock the email for 15 minutes, then 1 hour, then 24 hours
  ([lockout.ts](src/lib/lockout.ts) rules, [lockout-data.ts](src/lib/lockout-data.ts), table
  `sign_in_locks`; Better Auth `hooks.after` counts 401s, a success deletes the row). Locked by email
  whether or not an account exists. No admin unlock screen yet: delete the row, or wait.
- **Access checks**: `tests/access-checks.test.ts` fails if a server action, download route or
  signed-in page skips requireMember/requireRole (exceptions listed in the test with reasons).
- **Secrets**: only in environment variables (`.env` locally, Vercel settings online); `.env*` is
  git-ignored except `.env.example` (blanks). History scanned 2026-12-20: no secrets in any commit.
- Security review 2026-12-20 (whole app): no findings. Note: managers' wages show per shop in the
  books (account 6010), which members and viewers can read.
- The Bank page has the bank statement import built in (same `BankImport` and actions as
  Transactions → Import), shown when one company is selected and the user is a member or above.

## Going online (decided 2026-12-19)

[docs/DEPLOY.md](docs/DEPLOY.md) is the guide (rehearsed against an empty database with the
production build). **Vercel Hobby** (free; the user moves to Pro, $20/month, once Augustan earns
money) and **Neon free**. Production starts empty: no demo company, no AI key, no ALLOW_SIGNUP;
the pilot's company is set up again online (the local copy had no transactions). First login
from `npm run user:create`; the father is added as a second Owner. Weekly pg_dump backups to the
user's Documents folder (Neon free keeps a short history).
**Updating screen on every deploy** (user rule 2026-12-20: the father is live): a production build
(`scripts/vercel-build.mjs`) first turns on the one-row `app_maintenance` flag with
`VERCEL_GIT_COMMIT_SHA` and deletes every row in `sessions` (everyone signed out), then migrates and
builds; if anything fails it turns the flag off. The proxy (`src/proxy.ts`, Node runtime) asks
`currentMaintenance` ([maintenance-data.ts](src/lib/maintenance-data.ts), cached 10 s, a database error
counts as open) and, while another version builds, answers every page with the plain "Updating" page
(503, reloads every 15 s) and every API call, sign-in included, with 503. The new version sees its own
commit (`maintenanceState` = "finish", [maintenance.ts](src/lib/maintenance.ts), tests in
`tests/maintenance.test.ts`) and turns the flag off. Flags older than 30 minutes are ignored. The
nightly POS job skips while updating. Rehearse locally with
`VERCEL_ENV=production VERCEL_GIT_COMMIT_SHA=x node -r dotenv/config scripts/vercel-build.mjs`, then turn
the flag off by hand (no commit matches locally).

## QuickBooks import (2026-12-23, user request)

Import → **QuickBooks** tab (`/transactions/import?type=quickbooks`): three cards, each a preview then a confirm, CSV or Excel
exports from QuickBooks Online or Desktop. Pure reading in [quickbooks.ts](src/modules/finance/quickbooks.ts) (tests in
`tests/quickbooks.test.ts`; its own `findColumn` keeps "#", so "Account #" isn't "Account"), actions in
transactions/import/quickbooks-actions.ts, forms in quickbooks-forms.tsx. The preview sends the file back as CSV text
(`plainCsv`, unaltered) so the confirm step reads the same rows.
- **1. Chart of accounts** (admins): the Account List report. `qbGroup` maps QuickBooks types (Bank, A/R, Credit Card,
  Income with a discount/refund detail type → CONTRA_REVENUE, Non-Posting left out…) to report groups; `planChart` matches by
  number, full name, then last part of the name, else numbers a new account in its range (`codeRange`: banks 1010–1099, cards
  2100–2199, A/R 1200s, A/P 2000s…; the QuickBooks number when it fits). Audited (LedgerAccount).
- **2. Customers and vendors** (members): Customer / Vendor Contact List; new names added, existing ones get the role and any
  blank email, phone or address (`planContacts`). Audited (Contact).
- **3. Transactions** (members): the Journal report. `parseQbJournal` groups rows into transactions (Trans # when present; else
  a dated row starts one, or, when every row repeats its date, a new one starts once the current one balances); totals and
  footers skipped; unbalanced or unreadable transactions left out with their row. Each becomes a JOURNAL entry, source
  **QUICKBOOKS_IMPORT** (migration `quickbooks_import`), ref `qb:<sha-256 of the transaction>` (`:2`, `:3` for identical ones
  in a file, `qbRefs`), memo "QuickBooks <type> <num> · <name> · <memo>". The preview maps each QuickBooks account to an
  Augustan account (matched to start; "Leave out" skips its transactions) and each class / location to a shop (default shop
  for the rest), and warns about entries already in the books for those dates that didn't come from QuickBooks and about
  opening balances dated on or after the first transaction. Closed books are left out. Recording runs at most 40 s per request
  (`BATCH_MS`; page `maxDuration = 60`) and the browser (`commitAllQb`) asks again until none are left. Sample
  [docs/samples/quickbooks-journal-sample.csv](docs/samples/quickbooks-journal-sample.csv).
- **4. Open invoices and unpaid bills** (members; 2026-12-24): QuickBooks' Open Invoices / Unpaid Bills / A/R or A/P Aging Detail report
  (`parseQbOpenItems` in [quickbooks-open.ts](src/modules/finance/quickbooks-open.ts), tests in `tests/quickbooks-open.test.ts`; names from a
  column or from group rows, Desktop style; only invoices / bills with something still owed, credits and payments listed as left out) →
  OPEN invoices or bills with **no entry** (`Invoice.openingSource = "quickbooks"`, migration `qb_open_items`): total = what is still owed,
  one line on the control account (1200 / 2000), memo with the original amount. The balances must already be in the books (step 3 or
  opening balances): the preview shows the file's total against the control account today. Already here = same name and number, or same
  name, date and amount (`planOpenItems`); new names are added as customers / vendors. They are paid like any other (Pay bills, payments,
  pay links) but can't be voided (`voidInvoice` says to write off with a journal entry). Actions in quickbooks-open-actions.ts (shared file
  reading in quickbooks-files.ts). Sample [docs/samples/quickbooks-open-invoices-sample.csv](docs/samples/quickbooks-open-invoices-sample.csv).
- **IIF files** (QuickBooks Desktop; 2026-12-24) work in steps 1–3: `readTable(form, section)` in quickbooks-files.ts turns a `.iif`
  (`looksLikeIif`, `readIif` by its "!" header rows) into the table that step already reads ([quickbooks-iif.ts](src/modules/finance/quickbooks-iif.ts),
  tests in `tests/quickbooks-iif.test.ts`): ACCNT → Account List (`iifAccountsTable`, IIF types mapped), CUST / VEND → Contact List
  (`iifContactsTable`; both in one file asks which), TRNS / SPL / ENDTRNS → Journal report (`iifJournalTable`: one Trans # per TRNS, signed
  AMOUNT split into debit / credit). The wrong step says what the file holds (`iifContents`). Sample
  [docs/samples/quickbooks-desktop-sample.iif](docs/samples/quickbooks-desktop-sample.iif).
- Opening balances from a QuickBooks trial balance stay on Opening balances. Not done: the QuickBooks API (Intuit's app review and
  metered API).

## Invoice pay links (2026-12-23, user request)

Customers pay an invoice by card through the company's **own Stripe account** (Stripe's usual card fee per payment; Augustan adds
nothing). Pure rules in [pay-links.ts](src/modules/operations/pay-links.ts) (tests in `tests/pay-links.test.ts`), database side in
pay-link-data.ts (the only code that reads the key). Migration `invoice_pay_links`.
- **Settings → Connections → Online invoice payments** (admins, per company; table `invoice_pay_settings`): a Stripe secret or restricted
  key (`readStripeKey`: sk_/rk_ test or live, never pk_), checked with Stripe before saving, sealed like the POS secrets (purpose
  `invoice-pay-stripe`, bound to organization + company), only the last 4 shown; payments land in a cash account, default **1090 Online
  payments clearing** (made, audited, if missing). Test keys show "test mode" everywhere. Disconnect removes it.
- **Invoice page → Online payment** (members, recorded open invoices): **Make a pay link** sets `Invoice.payToken` (32 random characters,
  `newPayToken`), shown to copy, and printed on the invoice PDF while something is owed. The section lists the payment pages opened
  (`invoice_checkouts`: OPEN / PAID / EXPIRED / NEEDS_REVIEW) and "Check for payment now".
- **Public pay page** `/pay/<code>` (in proxy.ts `publicPaths` and billing `OPEN_PATHS`; noindex, no referrer): the company, invoice,
  lines, balance due and **Pay $X by card** (`payAction`, exempt in access-checks.test.ts) → a Stripe Checkout session for the balance
  due (`checkoutParams`, 24 hours, metadata invoiceId). Back from Stripe (`?paid=<session>`) the session is checked at once
  (`checkReturn`: it must belong to this invoice); also nightly in /api/cron/pos-sales (`checkOpenCheckouts`, sessions of the last 3
  days) and from the invoice page. A paid session is claimed OPEN → PAID in the same transaction as `recordPayment` (source
  **ONLINE_PAYMENT**, no actor), so it records once; if it can't be recorded (overpaid, closed month) it becomes NEEDS_REVIEW with the
  reason. Stripe's fee (PaymentIntent → latest charge → balance transaction) is its own entry: Dr 6300 Card fees, Cr the deposit
  account, ref `stripe-fee:<session>`. Stripe's payout to the bank is then a transfer from 1090 (bank import or Review queue).
- Locally a fake Stripe stands in through `STRIPE_API_BASE` (as for billing). Not done: Stripe webhooks for pay links (checked by
  polling instead), ACH bank payments, partial payments chosen by the customer.
- **Email to customer** (invoice page, members, recorded invoices, email on; `emailInvoice` in invoice-email-data.ts, text `invoiceEmail` in
  email-format.ts): the invoice PDF (`loadInvoicePdf` in invoice-pdf-data.ts, shared with the download) to the contact's email, the balance
  and due date, and the pay link (made first when online payments are connected); replies go to the sender. Outbox kind
  `invoice:<id>:<ms>`; "Last emailed to … on …" under the status. Audited.

## Live bank feed: SimpleFIN (2026-12-23, user request)

New bank and card transactions come into the **Review queue** by themselves through **SimpleFIN Bridge** (simplefin.org, protocol 2.0;
the business pays SimpleFIN its own small yearly fee; Augustan reads only, it can't move money). Pure rules in
[bank-feed.ts](src/modules/bookkeeping/bank-feed.ts) (tests in `tests/bank-feed.test.ts`), database and network side in bank-feed-data.ts
(the only code that opens the Access URL), actions in settings/connections/bank-feed-actions.ts. Migration `bank_feed`.
- **Settings → Connections → Bank feed** (admins connect, match and disconnect; members fetch): paste the one-time **Setup Token**
  (`readSetupToken`: Base64 of a claim URL, only `https://*.simplefin.org`, `allowedUrl`; outside production also http on 127.0.0.1 for a fake
  bridge), POSTed once for the **Access URL** (credentials split off, `readAccessUrl`; sent as Basic auth, `redirect: "error"`), sealed in
  `bank_feed_connections` (purpose `bank-feed-simplefin`, bound to organization + company; never shown). A 403 on claiming warns the token may
  be compromised (`statusProblem`). Accounts SimpleFIN lists go in `bank_feed_accounts` with the bank's balance; each is matched to one bank
  (1000–1099) or card (2100–2199) account (`mappingProblem`, unique per book account). Unmatched accounts import nothing.
- **Fetch** (`fetchBankFeed`; "Fetch now" on Connections and the Review queue, and nightly in /api/cron/pos-sales within a 45 s budget,
  `fetchAllBankFeeds`): 60 days the first time, then from 10 days before the last day fetched, at most 60 (`fetchRange`). Posted, non-zero lines
  in the books' currency (`queueable`) become waiting `imported_lines` (ref `sfin:<transaction id>`, file name "Bank feed", no actor at night);
  already queued or in the books are skipped. **Pending** transactions (fetched with `pending=1`) are never queued: each account keeps `pendingCount`, `pendingTotal`
  and the newest 20 (`pendingItems`, from `pendingSummary`, read back with `readPendingItems`; migration `bank_feed_pending`), shown as
  "Pending at the bank" on the Review queue and after the balance note on the Bank page. SimpleFIN's own messages (`errlist`/`errors`, cleaned by `clean`) show on both pages; errors
  are kept as the last problem. Amounts are exact decimal strings → cents (`toCents`). Disconnect deletes the sealed URL; queued lines stay.
- **Bank page**: each matched account's card shows the bank's balance on its balance date against the books' balance that day
  (`feedBalanceNote`: "books match", or the difference and how many lines wait in the Review queue).
- Checked end to end against a fake SimpleFIN on 127.0.0.1 (connect, other host refused, match, double match refused, fetch 3 lines, again 0,
  reused token warned, disconnect; pending shown, not queued).

## Settings: editing the organization (2026-12-22)

Settings → Organization edits what onboarding created. Rules in [org-settings.ts](src/modules/org/org-settings.ts) (tests in
`tests/org-settings.test.ts`), actions in settings/organization-actions.ts, forms in organization-forms.tsx, all audited.
- **Rename** the organization (owners). **Companies** (admins): rename / legal name; **+ Add a company** with a chart template and
  its first shop (`createDefaultChart`, the organization's currency, up to 20). Archiving a company isn't offered (many screens list
  every company).
- **Shops** (admins): add, rename, code (`readShopCode`: capitals, unique per company, `codeTaken`), **Archive** (`archiveShopProblem`:
  not the last shop, nobody working there, no time clock on) and **Bring back**. Archived shops already drop out of pickers,
  completeness, flash and month-end checks; reports keep their history.
- **Members** (admins; owners only for owners; never yourself; never the last owner, `memberChangeProblem`): change role or
  **Remove**. Removing deletes the membership and their email subscriptions here, and signs them out everywhere when they belong
  to no other organization. Their past work stays.

## Ask Augustan v2: payroll hours, what's connected, data coverage (2026-12-23, user request)

Ask Augustan now pulls and checks source data instead of only showing reports, and never shows missing data as zero.
- **`payroll_hours`** ("pull payroll data from the POS", "last week's hours"; tools-payroll.ts, pure rules in
  [pos-hours.ts](src/modules/payroll/pos-hours.ts), tests in `tests/pos-hours.test.ts`, data in pos-hours-data.ts): reads the POS's
  time entries (Toast labor API, read-only: `ToastClient.timeEntries` / `employees`; Square: `SquareClient.timecards` (POST /v2/labor/timecards/search, workday date range in the connection's time zone, cursor pages) and `teamMembers` (POST /v2/team-members/search), read by `readSquareTimecards` (business date = local start day, minutes less unpaid breaks, OPEN = no minutes yet, wage only in the books' currency) and `readSquareTeamMembers`; the token needs TIMECARDS_READ and EMPLOYEES_READ, which a personal production token has)
  for each linked shop, with no week given the **last completed week** (Mon–Sun, said in the answer, `lastCompletedWeek`). Matches people
  by email, then name (`matchStaff`) and sets POS hours against Augustan timecards, the schedule and a pay run whose period or week is
  exactly the period (`payRunFor`; otherwise it says which dates to ask for). Exceptions (`checkHours`): shops whose entries didn't come
  in ("missing, not zero"; totals leave them out and status is **incomplete**), open clock-ins, POS people not in Augustan, differences
  over 15 minutes, over 40 hours, unapproved timecards. Estimated wages for admins/owners only. Nothing read at all → status
  **unavailable**, the reason, a next step and Augustan's own timecard hours (`totals.timecardsAll`). Always notes POS time entries
  aren't the finished payroll.
- **`data_sources`** ("what's connected"; [data-sources.ts](src/modules/finance/data-sources.ts), tests in `tests/data-sources.test.ts`):
  POS, bank feed, imports, timecards, pay runs, with dates covered and anything older than 3 days flagged stale.
- **`ToolResult`** gained `status` (complete / incomplete / unavailable), `dataUsed` (source, dates, ok / missing / problem), `nextStep`
  and `question`; `ToolResultCard` shows a badge, "Next step:" and a "Data used" list. Period tools (P&L, ratios, compare, budget,
  break-even, what-if, trends) go through `applyCoverage` in runTool: a period with no entries says so instead of $0, gaps from the
  completeness checks mark it incomplete. The schedule tool says when no schedule exists.
- AI mode's system prompt adds the same rules (intent, use `data_sources` first, never zero, explain + next step + one question).
- Chat pages have `maxDuration = 60` (POS calls). Checked end to end against a fake labor POS on 127.0.0.1 (all four shops, planted
  difference, open clock-in, unknown person; one shop answering 500; not connected; empty period).

## 1099-NEC e-filing through IRIS (2026-12-25)

**Customers & vendors → 1099 list → File in IRIS** (`/customers/1099/efile?entity=&year=`, admins and owners). FIRE closed
Nov 2026, so IRIS is the only e-file channel; the IRS posts its Taxpayer Portal CSV template in the portal each January and its
headers must match exactly, so Augustan never guesses the layout: an admin pastes the template's header row (or uploads the
template file) and Augustan fills each column it recognises in that order (`fieldFor`, `planHeaders` in
[iris-1099.ts](src/modules/operations/iris-1099.ts), tests in `tests/iris-1099.test.ts`); unknown columns stay blank and are listed,
required ones left blank are warned about, state boxes 5–7 are left blank. Table `iris_templates` (one per organization and form,
headers, TINs with dashes or not) and `nec_filings` (company, year, filed date, IRIS receipt ID, forms, total; migration `nec_efile`).
Readiness: payer (legal name, EIN and address from Payroll → Settings) and each vendor marked 1099 over the threshold (tax ID,
address `parseUsAddress`); vendors with a problem are left out of the file and named. Download `/customers/1099/efile/file`
(409 while the payer or template has a blocker; audited "export", Iris1099File; tax IDs in full). **Record the filing** with the
receipt ID (`readFiling`, audited NecFiling). Needs the business's own IRIS TCC (free, applied for at irs.gov, up to 45 days).
Not done: Copy B for vendors, corrections, state filing.

## Read a bill: PDFs and photos (2026-12-25)

**Bills → Read a bill (PDF or photo)** (`/bills/scan`, members): upload a vendor's bill; it is saved in Documents (kind INVOICE_COPY,
the company set) and read, then a review screen shows the fields next to the file; **Make a draft bill** creates a DRAFT (one line:
total, account, optional shop) with the document attached, recorded later on the bill's page as usual. Nothing reaches the books here.
- **Free reading** of PDFs with text (most emailed bills): [pdf-text.ts](src/lib/pdf-text.ts) (no package; node:zlib; objects found
  by scanning, so no xref needed; Flate, PNG predictors, object streams, page tree with inherited resources, ToUnicode CMaps with one-
  or two-byte codes, simple-font and CID widths, Tj/TJ/'/"/Td/TD/Tm/T*/cm; inline images skipped; 40 MB inflate cap; encrypted PDFs
  give no text); runs grouped into lines by baseline, columns 3 spaces apart. Tests in `tests/pdf-text.test.ts` (made-up PDFs from
  `tests/support/make-pdf.ts`). Checked against a Chrome-printed invoice.
- **Rules** in [bill-reader.ts](src/modules/operations/bill-reader.ts) (tests in `tests/bill-reader.test.ts`): vendor = the longest of
  your vendors named in the text (`matchVendor`, ignoring Inc/LLC/Co), else a guess from the letterhead (`guessVendorName`, skipping
  headings, addresses, phones and your own companies); invoice number after "Invoice No/#/Number" (`findReference`); bill date and due
  date by label (a year wrapped to the next line's column is joined); "Net 30" / "due on receipt" (`findTerms`) gives the due date;
  total from Amount/Balance/Total due, then Invoice/Grand total, then Total (never subtotal, tax, past due; `findTotal`). Each field
  comes with a note on how it was found. `readReview` checks the form.
- **Photos and scanned PDFs** are read by the AI (`readWithAi` from chat-documents.ts) only when AI mode is on for the organization
  (`aiSettings`: API key + allowed organization; paid, about a cent each); otherwise the review screen is empty to type in. The AI also
  fills fields the free reader missed.
- `Document.readDetails` (migration `bill_reading`; `StoredRead`, `fromStored` trusts nothing) holds what was read; waiting scans
  (read, no bill) are listed with Delete. Duplicate warning from `billDuplicates`. Audited (BillScan: create with which fields the person
  changed, delete). Data in bill-scan-data.ts. Not done: line items, bills by email.

## Settings → AI: owner's consent, monthly limit, spending (2026-12-25)

**Settings → AI** (`/settings/ai`, everyone sees; owners change): what AI mode adds, exactly what is sent to the Claude API (questions and
the figures/names the tools return, Review queue lines with account and shop names, bill photos, staff names with hours when asked;
never SSNs, tax IDs, bank account numbers or passwords), **Allow AI mode** (owner ticks the agreement; `Organization.aiConsentAt` /
`aiConsentById`, audited AiConsent) and **Turn AI mode off**, a **monthly limit** (`aiMonthlyCapCents`, default $5, $0–$100 by `readCap`,
audited AiCap) and spending this month (bar), by feature and for 6 months (`usageSummary`). Migration `ai_consent`.
- `aiSettings(env, slug, choice)` (ai-chat.ts, tests in `tests/ai-usage.test.ts`): no key → off; on for the demo, `AI_ALLOWED_ORGS` or an
  owner's consent; off for the rest of the month once spending reaches the limit (`overCap`, also for the demo). `aiFor(organization)`
  in [ai-usage-data.ts](src/modules/finance/ai-usage-data.ts) reads the choice and this month's spending; every AI caller uses it
  (Ask Augustan, OS chat, Review queue suggestions, chat uploads, Read a bill). `aiOffReason` says why it's off.
- Every Claude API call is recorded in `ai_usage` (feature chat / expense-review / bill-reading / chat-upload, model, tokens, `costNano`
  in billionths of a dollar from the price list, `costNano` / `formatNano`) by `recordAiUsage`, also calls that gave no usable answer.
- Production still needs `ANTHROPIC_API_KEY` in Vercel (paid; never on screen or in code) and the owner's Allow on the page.

## Schedule texts (Twilio, 2026-12-25)

Staff get their week by text. [sms.ts](src/lib/sms.ts) sends through Twilio's HTTP API (no package) when `TWILIO_ACCOUNT_SID`,
`TWILIO_AUTH_TOKEN` and `TWILIO_FROM` (or `TWILIO_MESSAGING_SERVICE_SID`) are set (paid; set-up in docs/DEPLOY.md step 8); every text is
saved in `outbound_texts` first (last 4 of the number only), then marked sent or given the error. Pure parts in
[sms-format.ts](src/lib/sms-format.ts) (tests in `tests/sms-format.test.ts`): `readUsPhone` (+1XXXXXXXXXX), `readSmsConfig` (local fake via
`TWILIO_API_BASE` on 127.0.0.1 only outside production), `twilioRequest` (Basic auth, no redirects, ≤ 600 characters), `readTwilioReply`
(21610 = replied STOP), `staffShiftsText` (only working days, "Mon 12/21 9a-5p", plain ASCII, "Reply STOP to stop texts."; no pay),
`textsChange`. Migration `staff_texts`.
- **Consent**: `Employee.phone`, `textsOptInAt` / `textsOptInBy` ("staff" or "manager"), `textsOptOutAt`. Staff turn texts on or off
  themselves in the staff app (**Text me my shifts**, ticking an agreement; `saveOwnTexts` in staff-view-data.ts); admins and owners
  record a number and that the person agreed on the employee page (section `#texts`, `saveTextsAction` in payroll/texts-actions.ts).
  Data in texts-data.ts, audited (EmployeeTexts, last 4 only). A STOP reply (Twilio 21610) sets `textsOptOutAt`; turning texts on again
  clears it as a new yes.
- **Schedule → Text staff their shifts** (members, published weeks, texting set up; `textWeekToStaff` in schedule-text-data.ts): like the
  email, each person with shifts at the shop that week who agreed and hasn't stopped; outbox kind
  `schedule-text:<shop>:<week>:<employee>:<published ms>` (pressing again only retries failures; publishing again sends the new version);
  names who isn't signed up or replied STOP. Audited with counts. Checked end to end against a fake Twilio on 127.0.0.1.
