/**
 * Month-end close checklist (Module 1, part C). Pure rules: no database here.
 *
 * Each company closes its months one after another. A month's checklist has automatic
 * checks (worked out from the books) and the company's own tasks, which people tick.
 * Closing locks the books through the month's last day (Entity.monthsClosedThrough):
 * postEntry then refuses anything dated on or before it. Only owners reopen, and only
 * the newest closed month.
 */

/** "2026-11" → 2026-11-01 (UTC). */
export function monthStart(month: string): Date {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1));
}

/** "2026-11" → 2026-11-30 (UTC). */
export function monthEnd(month: string): Date {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0));
}

/** 2026-11-17 → "2026-11". */
export function monthOf(date: Date): string {
  return date.toISOString().slice(0, 7);
}

export function addMonths(month: string, n: number): string {
  const start = monthStart(month);
  return monthOf(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + n, 1)));
}

/** "2026-11" → "November 2026". */
export function monthLabel(month: string): string {
  return monthStart(month).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

export function isMonth(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

/**
 * The months that can be closed now, newest first: every finished month after the last
 * closed one (back to the first entry in the books when none is closed yet). Closing a
 * later month also locks the ones before it.
 */
export function closableMonths(input: { closedThrough: Date | null; firstEntryDate: Date | null; today: Date }): string[] {
  const lastFinished = addMonths(monthOf(input.today), -1);
  const first = input.closedThrough ? addMonths(monthOf(input.closedThrough), 1) : input.firstEntryDate ? monthOf(input.firstEntryDate) : null;
  if (!first || first > lastFinished) return [];
  const months: string[] = [];
  for (let m = lastFinished; m >= first && months.length < 36; m = addMonths(m, -1)) months.push(m);
  return months;
}

/** Which month to show first: the one after the last close, or else last month. */
export function suggestedMonth(months: string[], closedThrough: Date | null): string | null {
  if (months.length === 0) return null;
  return closedThrough ? months[months.length - 1] : months[0];
}

export type CheckInput = {
  month: string;
  /** Bank, cash and card accounts that have any lines on or before the month's end. */
  accounts: { id: string; code: string; name: string; reconciledThrough: Date | null }[];
  /** Entries waiting for approval dated on or before the month's end. */
  waitingApproval: number;
  /** Draft pay runs whose period ends on or before the month's end. */
  draftPayRuns: number;
  /** Shops in use, with how many days of sales the month has. */
  shops: { name: string; salesDays: number }[];
};

export type CloseCheck = {
  key: "reconciled" | "approvals" | "payroll" | "sales";
  label: string;
  ok: boolean;
  /** A blocker must pass before closing; a warning only needs reading. */
  blocker: boolean;
  detail: string;
  href: string;
};

export function closeChecks(input: CheckInput): CloseCheck[] {
  const end = monthEnd(input.month);
  const behind = input.accounts.filter((a) => !a.reconciledThrough || a.reconciledThrough < end);
  const noSales = input.shops.filter((s) => s.salesDays === 0);
  const day = end.toISOString().slice(0, 10);
  return [
    {
      key: "reconciled",
      label: "Bank, cash and card accounts reconciled",
      ok: behind.length === 0,
      blocker: true,
      detail:
        input.accounts.length === 0
          ? "No bank, cash or card accounts with activity."
          : behind.length === 0
            ? `All reconciled through ${day}.`
            : `Not yet reconciled through ${day}: ${behind.map((a) => `${a.code} ${a.name}`).join(", ")}.`,
      href: "/bank/reconcile",
    },
    {
      key: "approvals",
      label: "Nothing waiting for approval",
      ok: input.waitingApproval === 0,
      blocker: true,
      detail:
        input.waitingApproval === 0
          ? "No entries waiting."
          : `${input.waitingApproval} ${input.waitingApproval === 1 ? "entry is" : "entries are"} waiting for approval, dated on or before ${day}.`,
      href: "/transactions/approvals",
    },
    {
      key: "payroll",
      label: "Pay runs approved",
      ok: input.draftPayRuns === 0,
      blocker: true,
      detail:
        input.draftPayRuns === 0
          ? "No draft pay runs."
          : `${input.draftPayRuns} draft pay ${input.draftPayRuns === 1 ? "run covers" : "runs cover"} days on or before ${day}: approve or delete ${input.draftPayRuns === 1 ? "it" : "them"}.`,
      href: "/payroll/runs",
    },
    {
      key: "sales",
      label: "Sales recorded for every shop",
      ok: noSales.length === 0,
      blocker: false,
      detail:
        input.shops.length === 0
          ? "No shops set up."
          : noSales.length === 0
            ? "Every shop has sales this month."
            : `No sales this month for ${noSales.map((s) => s.name).join(", ")}. Fine if the shop was shut; otherwise import them first.`,
      href: "/transactions/import",
    },
  ];
}

/** Why the month can't be closed yet, or null. */
export function whyNotClose(checks: CloseCheck[], tasks: { title: string; done: boolean }[]): string | null {
  const failing = checks.filter((c) => c.blocker && !c.ok);
  if (failing.length > 0) return `First: ${failing.map((c) => c.label.toLowerCase()).join("; ")}.`;
  const open = tasks.filter((t) => !t.done);
  if (open.length > 0) return `Tick every task first (${open.length} left).`;
  return null;
}

/** Why this month can't be reopened, or null. Owners only; the newest closed month only. */
export function whyNotReopen(month: string, closedThrough: Date | null, role: string): string | null {
  if (role !== "OWNER") return "Only owners can reopen a month.";
  if (!closedThrough || monthEnd(month).getTime() !== closedThrough.getTime()) {
    return "Only the newest closed month can be reopened.";
  }
  return null;
}

/** A starting checklist for a company that has none yet; each company edits its own. */
export const STARTER_TASKS = [
  "Enter every bill and receipt for the month",
  "Check each shop's daily sales are all in",
  "Review the profit & loss for anything unusual",
  "Review the balance sheet: loans, card balances and sales tax owed",
];

export function readTaskTitle(raw: string): { title: string } | { error: string } {
  const title = raw.trim().replace(/\s+/g, " ");
  if (title.length < 3) return { error: "Describe the task in a few words." };
  if (title.length > 120) return { error: "Keep the task under 120 characters." };
  return { title };
}
