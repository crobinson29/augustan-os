/**
 * Two years of made-up activity for the demo company's four ice cream shops,
 * December 2024 to November 2026. Used by prisma/seed.ts; tested in tests/demo-data.test.ts.
 *
 * Pure code (no database): it returns the entries, and the seed saves them. The numbers
 * vary, but follow a fixed pattern, so every run gives exactly the same books.
 *
 * What the years show:
 * - Growth: the first year (Dec 2024 – Nov 2025) sells about 8% less than the second, so
 *   "compare with last year" has something to show.
 * - Seasons: busy summers, slow winters (sales in July are about 4× January's).
 * - Card and cash sales per shop for each week of the month, food bought each week,
 *   payroll on the 15th and last day, monthly rent, utilities, card fees and franchise
 *   fees; company-wide insurance, software, loan payments, depreciation and owner's draws.
 * - Three things for a demo to find (see `demoFindings`):
 *   1. Riverside's July 2026 royalty was never recorded.
 *   2. Lakeside is overstaffed: its hourly labor runs about 35% above the others (about
 *      15% in the first year, so it got worse).
 *   3. Food costs jumped in August 2026 (a dairy price spike).
 */
import { feeOn } from "../src/modules/finance/franchise-fees";
import { moneyOutLines, transferLines, type LineDraft } from "../src/modules/finance/journal";
import { taxAt } from "../src/modules/finance/sales-tax";

/** The demo's opening balances are on this day; activity starts the next day. */
export const DEMO_OPENING_DATE = new Date(Date.UTC(2024, 10, 30));
export const DEMO_FIRST_DAY = "2024-12-01";
export const DEMO_LAST_DAY = "2026-11-30";

/** Sales tax at every demo shop (thousandths of a percent): 7%, collected on each day's sales and paid on the 20th of the next month. */
export const DEMO_SALES_TAX_MILLI = 7000;
/** Memo of the demo's monthly sales tax payments, e.g. "Sales tax payment (July 2026)". */
/**
 * Each demo shop's equipment as fixed assets: $45,000 each, $2,200 salvage, 80 months from May 2024,
 * tracked from December 2024 with $3,580 already depreciated (the opening balance). 4 × $535 = the
 * $2,140 "Depreciation, <month>" entry the demo books every month, which the seed matches to each run.
 */
export const demoAssets = { cost: 4_500_000n, salvage: 220_000n, lifeMonths: 80, inServiceMonth: "2024-05", startMonth: "2024-12", before: 358_000n, memo: (monthLabel: string) => `Depreciation, ${monthLabel}` } as const;
export const demoSalesTaxMemo = (monthLabel: string) => `Sales tax payment (${monthLabel})`;

export const demoFindings = {
  missedRoyalty: { shopCode: "S2", month: "2026-07" },
  overstaffedShop: { shopCode: "S4", laborFactor: 1.35, firstYearLaborFactor: 1.15 },
  foodCostSpike: { month: "2026-08", factor: 1.2 },
} as const;

export type DemoShop = { id: string; code: string | null };

export type DemoDraft = {
  date: Date;
  memo: string;
  kind: "MONEY_IN" | "MONEY_OUT" | "TRANSFER" | "JOURNAL";
  lines: LineDraft[];
};

/** How busy each month is compared with an average month (index 0 = January). */
const season = [0.45, 0.55, 0.75, 0.95, 1.25, 1.6, 1.75, 1.6, 1.15, 0.85, 0.65, 0.55];

/**
 * The two demo years. The second (Dec 2025 – Nov 2026) is built first with the original
 * seed, so its numbers, the findings and the 2026 budget are exactly as before the first
 * year was added. `scale` is how busy the year is; the first year sold about 8% less.
 */
const demoYears = [
  { startYear: 2025, seed: 20251201, scale: 1, drawFactor: 1 },
  { startYear: 2024, seed: 20241201, scale: 0.92, drawFactor: 0.8 },
] as const;

/** Bigger shops sell more; the mall shop sells most. */
const shopSize: Record<string, number> = { S1: 1.0, S2: 0.8, S3: 1.3, S4: 0.9 };

const dollars = (n: number) => BigInt(Math.round(n * 100));
const monthOf = (d: Date) => d.toISOString().slice(0, 7);
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));
const shortDate = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const monthName = (d: Date) => d.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

/**
 * Builds both years' entries, oldest first.
 * `account(code)` turns an account code like "1010" into that account's id.
 */
export function buildDemoYear(account: (code: string) => string, shops: readonly DemoShop[]): DemoDraft[] {
  const a = {
    cash: account("1000"), bank: account("1010"), card: account("2100"), salesTax: account("2200"),
    loan: account("2700"), draws: account("3100"), sales: account("4000"),
    food: account("5000"), packaging: account("5100"),
    wages: account("6000"), managers: account("6010"), payrollTax: account("6050"),
    royalties: account("6100"), brandFund: account("6110"), localMarketing: account("6120"),
    rent: account("6200"), cam: account("6210"), utilities: account("6220"),
    cardFees: account("6300"), software: account("6310"), repairs: account("6400"),
    insurance: account("6500"), accounting: account("6600"), bankFees: account("6800"),
    depreciation: account("6900"), amortization: account("6910"), interest: account("7000"),
    accumDep: account("1590"), accumAmort: account("1790"),
  };

  // Small fixed "random" generator: amounts vary, but are the same on every run.
  let state = 0;
  const wobble = (spread: number) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return 1 - spread + (state / 2147483648) * spread * 2;
  };

  const drafts: DemoDraft[] = [];
  // Sales tax collected per month ("YYYY-MM") per shop, paid on the 20th of the next month.
  const taxCollected = new Map<string, Map<string, bigint>>();
  const addTax = (date: Date, shopId: string, tax: bigint) => {
    const byShop = taxCollected.get(monthOf(date)) ?? new Map<string, bigint>();
    byShop.set(shopId, (byShop.get(shopId) ?? 0n) + tax);
    taxCollected.set(monthOf(date), byShop);
  };
  /** A day's sales with the tax customers paid on top: money in is sales + tax, the tax owed to the state. */
  const saleLines = (locationId: string, amount: bigint, depositAccountId: string, tax: bigint): LineDraft[] => [
    { accountId: depositAccountId, locationId, debit: amount + tax, credit: 0n },
    { accountId: a.sales, locationId, debit: 0n, credit: amount },
    { accountId: a.salesTax, locationId, debit: 0n, credit: tax },
  ];
  const out = (date: Date, memo: string, locationId: string | null, amount: bigint, paidFrom: string, category: string) =>
    drafts.push({ date, memo, kind: "MONEY_OUT", lines: moneyOutLines({ locationId, amount, paidFromAccountId: paidFrom, categoryAccountId: category }) });

  // Card purchases by month, so each month's card bill can be paid on the 25th of the next.
  const cardCharges = new Map<string, bigint>();
  const onCard = (date: Date, memo: string, locationId: string | null, amount: bigint, category: string) => {
    out(date, memo, locationId, amount, a.card, category);
    cardCharges.set(monthOf(date), (cardCharges.get(monthOf(date)) ?? 0n) + amount);
  };

  // ── Each shop, one year at a time ────────────────────────────────────────────
  for (const year of demoYears) {
    state = year.seed;
    const firstYear = year.startYear === 2024;
    for (const shop of shops) {
      const code = shop.code ?? "";
      const size = shopSize[code] ?? 1;
      const at = shop.id;
      const overstaffed = code === demoFindings.overstaffedShop.shopCode;
      const laborFactor = !overstaffed
        ? 1
        : firstYear
          ? demoFindings.overstaffedShop.firstYearLaborFactor
          : demoFindings.overstaffedShop.laborFactor;

      for (let m = 0; m < 12; m++) {
        const first = utc(year.startYear, 11 + m, 1);
        const last = utc(year.startYear, 12 + m, 0);
        const day = (d: number) => utc(year.startYear, 11 + m, d);
        const lastDay = last.getUTCDate();
        const month = monthOf(first);
        const busy = season[first.getUTCMonth()] * year.scale;
        const label = monthName(first);
        const spike = month === demoFindings.foodCostSpike.month;

        // Sales are recorded for each stretch of the month (1–7, 8–14, 15–21, 22–28,
        // 29–end), so every sale and every purchase belongs to its own month.
        let sales = 0n;
        let cardSales = 0n;
        let firstHalfSales = 0n;
        for (const [start, end] of [[1, 7], [8, 14], [15, 21], [22, 28], [29, lastDay]]) {
          if (start > lastDay) continue;
          const share = (end - start + 1) / 7;
          const card = dollars(6900 * size * busy * share * wobble(0.12));
          const cash = dollars(1100 * size * busy * share * wobble(0.15));
          const stretch = card + cash;
          sales += stretch;
          cardSales += card;
          if (end <= 14) firstHalfSales += stretch;
          // One card and one cash entry per day (for the Daily flash), the stretch's money shared
          // out by fixed weekday weights: no extra random numbers, so every total stays the same.
          const days = Array.from({ length: end - start + 1 }, (_, i) => start + i);
          const weights = days.map((d) => WEEKDAY_WEIGHT[day(d).getUTCDay()]);
          const cardByDay = splitByWeights(card, weights);
          const cashByDay = splitByWeights(cash, weights);
          // Sales tax on top of each day's sales (no random numbers, so nothing else moves).
          let cashTax = 0n;
          days.forEach((d, i) => {
            const date = day(d);
            const cardTax = taxAt(cardByDay[i], DEMO_SALES_TAX_MILLI);
            const dayCashTax = taxAt(cashByDay[i], DEMO_SALES_TAX_MILLI);
            cashTax += dayCashTax;
            if (cardByDay[i] > 0n) {
              drafts.push({ date, memo: `Card sales, ${shortDate(date)}`, kind: "MONEY_IN", lines: saleLines(at, cardByDay[i], a.bank, cardTax) });
              addTax(date, at, cardTax);
            }
            if (cashByDay[i] > 0n) {
              drafts.push({ date, memo: `Cash sales, ${shortDate(date)}`, kind: "MONEY_IN", lines: saleLines(at, cashByDay[i], a.cash, dayCashTax) });
              addTax(date, at, dayCashTax);
            }
          });
          drafts.push(
            { date: day(Math.min(end + 1, lastDay)), memo: "Cash deposit to bank", kind: "TRANSFER", lines: transferLines({ locationId: at, amount: cash + cashTax, fromAccountId: a.cash, toAccountId: a.bank }) },
          );
          // Food is bought during each stretch: about 22% of its sales.
          const foodBps = Math.round(2200 * wobble(0.04) * (spike ? demoFindings.foodCostSpike.factor : 1));
          onCard(
            day(Math.min(start + 2, end)),
            spike ? "Ice cream mix & toppings (Sysco), dairy price surcharge" : "Ice cream mix & toppings (Sysco)",
            at,
            (stretch * BigInt(foodBps)) / 10000n,
            a.food,
          );
        }

        // Cups, cones and napkins twice a month: about 5.5% of sales.
        onCard(day(14), "Cups, cones & napkins", at, (firstHalfSales * 550n) / 10000n, a.packaging);
        onCard(last, "Cups, cones & napkins", at, ((sales - firstHalfSales) * 550n) / 10000n, a.packaging);

        // Hourly payroll on the 15th and the last day. Hours follow the seasons, but not
        // all the way: someone has to open every day.
        const monthHourly = 6300 * size * (0.2 + 0.8 * busy) * laborFactor;
        for (const payday of [day(15), last]) {
          const hourly = dollars((monthHourly / 2) * wobble(0.04));
          out(payday, `Payroll, hourly staff (${shortDate(payday)})`, at, hourly, a.bank, a.wages);
          out(payday, "Employer payroll taxes, hourly staff", at, (hourly * 765n) / 10000n, a.bank, a.payrollTax);
        }

        out(first, `${label} rent`, at, dollars(3200 * size), a.bank, a.rent);
        out(first, `${label} common area charges`, at, dollars(420 * size * wobble(0.05)), a.bank, a.cam);
        // Freezers and air conditioning work harder in summer.
        out(day(12), `${label} electricity & water`, at, dollars(600 * size * (0.6 + 0.4 * busy) * wobble(0.08)), a.bank, a.utilities);
        const salary = dollars(3800);
        out(last, `Shop manager salary, ${label}`, at, salary, a.bank, a.managers);
        out(last, "Employer payroll taxes, manager", at, (salary * 765n) / 10000n, a.bank, a.payrollTax);
        out(last, `Card processing fees, ${label}`, at, (cardSales * 290n) / 10000n, a.bank, a.cardFees);
        const missed = code === demoFindings.missedRoyalty.shopCode && month === demoFindings.missedRoyalty.month;
        if (!missed) out(last, `Franchise royalty (6% of ${label} sales)`, at, feeOn(sales, 600), a.bank, a.royalties);
        out(last, `Brand marketing fund (2% of ${label} sales)`, at, feeOn(sales, 200), a.bank, a.brandFund);
      }

      // Spring local marketing before the busy season.
      onCard(utc(year.startYear + 1, 3, 8), "Spring flyers & local sponsorship", at, dollars(900 * size), a.localMarketing);
    }
  }

  // One-off repair at the Mall shop in the middle of summer.
  const mall = shops.find((s) => s.code === "S3");
  if (mall) out(utc(2026, 6, 16), "Dipping cabinet compressor repair", mall.id, dollars(2450), a.bank, a.repairs);

  // ── Whole company (no shop) ────────────────────────────────────────────────
  // The SBA loan: $141,600 at 7.5% a year, $1,800 of principal each month plus interest
  // ($120,000 left when the second year starts).
  let loanBalance = dollars(141600);
  for (let m = 0; m < 24; m++) {
    const first = utc(2024, 11 + m, 1);
    const last = utc(2024, 12 + m, 0);
    const label = monthName(first);
    const day = (d: number) => utc(2024, 11 + m, d);

    onCard(day(5), "POS & software subscriptions", null, dollars(549), a.software);
    out(day(10), "Bookkeeping & payroll service", null, dollars(450), a.bank, a.accounting);
    out(day(15), `Business insurance, ${label}`, null, dollars(1120), a.bank, a.insurance);

    // Owner's draws follow the cash: nothing in winter, more in summer.
    const month = first.getUTCMonth();
    const drawFactor = m < 12 ? demoYears[1].drawFactor : demoYears[0].drawFactor;
    const draw = [0, 0, 0, 6000, 10000, 18000, 22000, 22000, 14000, 8000, 4000, 0][month] * drawFactor;
    if (draw > 0) out(day(15), "Owner's draw", null, dollars(draw), a.bank, a.draws);

    const interest = (loanBalance * 75n + 6000n) / 12000n; // 7.5% ÷ 12, to the nearest cent
    const principal = dollars(1800);
    drafts.push({
      date: day(20),
      memo: "SBA loan payment",
      kind: "JOURNAL",
      lines: [
        { accountId: a.loan, locationId: null, debit: principal, credit: 0n, memo: "Principal" },
        { accountId: a.interest, locationId: null, debit: interest, credit: 0n, memo: "Interest" },
        { accountId: a.bank, locationId: null, debit: 0n, credit: principal + interest },
      ],
    });
    loanBalance -= principal;

    // Pay last month's card bill in full (the first December pays the $8,000 carried in).
    const previous = monthOf(utc(2024, 10 + m, 1));
    const bill = m === 0 ? dollars(8000) : (cardCharges.get(previous) ?? 0n);
    if (bill > 0n) {
      drafts.push({ date: day(25), memo: "Pay credit card balance", kind: "TRANSFER", lines: transferLines({ locationId: null, amount: bill, fromAccountId: a.bank, toAccountId: a.card }) });
    }

    out(last, "Bank service fees", null, dollars(35), a.bank, a.bankFees);
    drafts.push(
      {
        date: last,
        memo: `Depreciation, ${label}`,
        kind: "JOURNAL",
        lines: [
          { accountId: a.depreciation, locationId: null, debit: dollars(2140), credit: 0n },
          { accountId: a.accumDep, locationId: null, debit: 0n, credit: dollars(2140) },
        ],
      },
      {
        date: last,
        memo: `Franchise rights amortization, ${label}`,
        kind: "JOURNAL",
        lines: [
          { accountId: a.amortization, locationId: null, debit: dollars(500), credit: 0n },
          { accountId: a.accumAmort, locationId: null, debit: 0n, credit: dollars(500) },
        ],
      },
    );
  }

  // Sales tax owed at the start, paid in the first December.
  out(utc(2024, 11, 20), "Sales tax payment (November 2024)", null, dollars(3100), a.bank, a.salesTax);

  // Each month's sales tax, paid on the 20th of the next month: each shop's tax comes off its own
  // balance. November 2026's is due after the demo ends, so it is still owed.
  for (const [month, byShop] of taxCollected) {
    const [y, m] = month.split("-").map(Number);
    const paidOn = utc(y, m, 20);
    if (paidOn.toISOString().slice(0, 10) > DEMO_LAST_DAY) continue;
    const shopLines = [...byShop].filter(([, tax]) => tax > 0n).map(([locationId, tax]): LineDraft => ({ accountId: a.salesTax, locationId, debit: tax, credit: 0n }));
    const total = shopLines.reduce((s, l) => s + l.debit, 0n);
    drafts.push({ date: paidOn, memo: demoSalesTaxMemo(monthName(utc(y, m - 1, 1))), kind: "MONEY_OUT", lines: [...shopLines, { accountId: a.bank, locationId: null, debit: 0n, credit: total }] });
  }

  // Oldest first; entries on the same day keep the order they were made in.
  return drafts
    .map((d, i) => ({ d, i }))
    .sort((x, y) => x.d.date.getTime() - y.d.date.getTime() || x.i - y.i)
    .map(({ d }) => d);
}

// ─── The 2026 budget ─────────────────────────────────────────────────────────

/**
 * The SBA loan as a loan record (Finance → Loans): the same terms as the payments above, so its
 * schedule matches the 24 payments already in the demo books to the cent (tests/demo-data.test.ts).
 */
export const demoLoan = {
  name: "SBA loan",
  lender: "Demo Community Bank",
  kind: "FIXED_PRINCIPAL" as const,
  principal: 141_600_00n,
  rateMilli: 7500,
  firstPaymentDate: "2024-12-20",
  termMonths: null,
  payment: 1_800_00n,
  memo: "SBA loan payment",
};

export const DEMO_BUDGET_YEAR = 2026;

/** One budget amount: account code, shop code (null = whole company), month 1–12, cents. */
export type DemoBudgetLine = { code: string; shopCode: string | null; month: number; amount: bigint };

/**
 * The owner's budget for 2026, made from the same plan as the demo year but without
 * knowing what went wrong: sales follow the seasons with no ups and downs, food cost is
 * 22% of sales, Lakeside is staffed like the others, and every royalty is paid. So
 * budget vs actual shows the three findings by itself: Lakeside's labor runs about 35%
 * over budget, August's food cost about 20% over, and Riverside's July royalty is missing
 * (its royalty line is 100% under budget). The Mall's July compressor repair was not
 * planned either. December 2026 has a budget but no actuals yet. Same numbers every run.
 */
export function buildDemoBudget(shopCodes: readonly string[]): DemoBudgetLine[] {
  const lines: DemoBudgetLine[] = [];
  const add = (code: string, shopCode: string | null, month: number, amount: bigint) => {
    if (amount !== 0n) lines.push({ code, shopCode, month, amount });
  };
  const hundreds = (n: number) => BigInt(Math.round(n / 100)) * 10000n; // to the nearest $100
  const share = (amount: bigint, bps: bigint) => ((amount * bps + 5000n) / 10000n / 100n) * 100n; // whole dollars

  for (const code of shopCodes) {
    const size = shopSize[code] ?? 1;
    for (let m = 1; m <= 12; m++) {
      const busy = season[m - 1];
      const days = new Date(Date.UTC(DEMO_BUDGET_YEAR, m, 0)).getUTCDate();
      const sales = hundreds(8000 * size * busy * (days / 7)); // card $6,900 + cash $1,100 a week
      const hourly = hundreds(6300 * size * (0.2 + 0.8 * busy));
      const manager = dollars(3800);
      add("4000", code, m, sales);
      add("5000", code, m, share(sales, 2200n));
      add("5100", code, m, share(sales, 550n));
      add("6000", code, m, hourly);
      add("6010", code, m, manager);
      add("6050", code, m, share(hourly + manager, 765n));
      add("6100", code, m, share(sales, 600n));
      add("6110", code, m, share(sales, 200n));
      if (m === 4) add("6120", code, m, dollars(900 * size));
      add("6200", code, m, dollars(3200 * size));
      add("6210", code, m, dollars(420 * size));
      add("6220", code, m, hundreds(600 * size * (0.6 + 0.4 * busy)));
      add("6300", code, m, share(sales, 250n)); // 2.9% of card sales, which are 86% of sales
      add("6400", code, m, dollars(100)); // a little for small repairs
    }
  }

  // Whole company: subscriptions, bookkeeping, insurance, bank fees, depreciation and
  // the loan interest on the payment schedule (balance $118,200 after January's payment).
  for (let m = 1; m <= 12; m++) {
    add("6310", null, m, dollars(549));
    add("6600", null, m, dollars(450));
    add("6500", null, m, dollars(1120));
    add("6800", null, m, dollars(35));
    add("6900", null, m, dollars(2140));
    add("6910", null, m, dollars(500));
    const balance = dollars(120000 - 1800 * m);
    add("7000", null, m, (balance * 75n + 6000n) / 12000n);
  }
  return lines;
}

/** How busy each weekday is (Sunday first), for sharing a week's sales out by day. */
const WEEKDAY_WEIGHT = [120, 80, 80, 90, 100, 125, 145];

/** An amount in cents shared out by whole-number weights; the last share takes the rounding. */
export function splitByWeights(amount: bigint, weights: readonly number[]): bigint[] {
  const total = BigInt(weights.reduce((a, b) => a + b, 0));
  const shares = weights.map((w) => (amount * BigInt(w)) / total);
  shares[shares.length - 1] += amount - shares.reduce((a, b) => a + b, 0n);
  return shares;
}
