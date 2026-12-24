// "What's connected": each data source Augustan has, what it provides, and whether it's fresh. Pure; tests in
// tests/data-sources.test.ts. Used by the data_sources tool, so the assistant knows where an answer can come
// from before it gives one.

export type SourceFacts = {
  today: string;
  pos: { provider: "TOAST" | "SQUARE"; shopsLinked: number; shops: number; lastSuccess: string | null; through: string | null; lastError: string | null } | null;
  bankFeed: { accounts: number; lastSuccess: string | null; lastError: string | null } | null;
  onlinePayments: boolean;
  books: { from: string; to: string } | null;
  lastBankImport: string | null;
  lastTimecards: { week: string; approved: boolean } | null;
  lastPayRun: { from: string; to: string } | null;
};

export type SourceRow = { name: string; value: string; detail?: string; status: "ok" | "partial" | "missing" | "error" };

/** Data older than this many days (from today) is called stale. */
export const STALE_DAYS = 3;
const age = (d: string, today: string) => Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 86_400_000);
const fmt = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export function describeSources(f: SourceFacts): { answer: string; rows: SourceRow[] } {
  const rows: SourceRow[] = [];
  if (!f.pos) rows.push({ name: "POS", value: "Not connected", detail: "Daily sales and time entries can't be fetched; POS files can still be imported.", status: "missing" });
  else {
    const what = f.pos.provider === "SQUARE" ? "daily sales (time cards not supported yet)" : "daily sales and time entries";
    const linked = `${f.pos.shopsLinked} of ${f.pos.shops} shops linked`;
    if (f.pos.lastError) rows.push({ name: "POS", value: "Problem", detail: `${f.pos.lastError} (${linked}; provides ${what})`, status: "error" });
    else if (!f.pos.lastSuccess) rows.push({ name: "POS", value: "Connected, never fetched", detail: `${linked}; provides ${what}`, status: "partial" });
    else {
      const stale = f.pos.through ? age(f.pos.through, f.today) > STALE_DAYS : true;
      rows.push({
        name: "POS",
        value: stale ? "Stale" : "Connected",
        detail: `Sales through ${f.pos.through ? fmt(f.pos.through) : "unknown"} (fetched ${fmt(f.pos.lastSuccess)}); ${linked}; provides ${what}`,
        status: stale || f.pos.shopsLinked < f.pos.shops ? "partial" : "ok",
      });
    }
  }
  if (!f.bankFeed) rows.push({ name: "Bank feed", value: "Not connected", detail: f.lastBankImport ? `Last bank statement imported up to ${fmt(f.lastBankImport)}` : "No bank statements imported", status: "missing" });
  else if (f.bankFeed.lastError) rows.push({ name: "Bank feed", value: "Problem", detail: f.bankFeed.lastError, status: "error" });
  else
    rows.push({
      name: "Bank feed",
      value: f.bankFeed.lastSuccess ? (age(f.bankFeed.lastSuccess, f.today) > STALE_DAYS ? "Stale" : "Connected") : "Connected, never fetched",
      detail: `${f.bankFeed.accounts} account${f.bankFeed.accounts === 1 ? "" : "s"} matched${f.bankFeed.lastSuccess ? `; fetched ${fmt(f.bankFeed.lastSuccess)}` : ""}; lines wait in the Review queue`,
      status: f.bankFeed.accounts === 0 || !f.bankFeed.lastSuccess || age(f.bankFeed.lastSuccess, f.today) > STALE_DAYS ? "partial" : "ok",
    });
  rows.push({ name: "Online invoice payments", value: f.onlinePayments ? "Connected" : "Not connected", status: f.onlinePayments ? "ok" : "missing" });
  rows.push(f.books ? { name: "Books", value: `${fmt(f.books.from)} to ${fmt(f.books.to)}`, detail: "First and last dated entries", status: "ok" } : { name: "Books", value: "Empty", detail: "No transactions recorded yet", status: "missing" });
  rows.push(
    f.lastTimecards
      ? { name: "Timecards", value: `Latest week ${fmt(f.lastTimecards.week)}`, detail: f.lastTimecards.approved ? "Approved" : "Not approved yet", status: f.lastTimecards.approved ? "ok" : "partial" }
      : { name: "Timecards", value: "None", detail: "No hours worked entered in Augustan", status: "missing" },
  );
  rows.push(
    f.lastPayRun ? { name: "Pay runs", value: `Latest approved ${fmt(f.lastPayRun.from)} to ${fmt(f.lastPayRun.to)}`, status: "ok" } : { name: "Pay runs", value: "None approved", detail: "Payroll may be done elsewhere (a payroll service)", status: "missing" },
  );
  const problems = rows.filter((r) => r.status === "error").map((r) => r.name);
  const gaps = rows.filter((r) => r.status === "missing" || r.status === "partial").map((r) => r.name);
  const answer = [
    problems.length ? `Needs attention: ${problems.join(", ")}.` : "",
    `Working: ${rows.filter((r) => r.status === "ok").map((r) => r.name).join(", ") || "nothing yet"}.`,
    gaps.length ? `Missing or partly set up: ${gaps.join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return { answer, rows };
}

// ─── Coverage on period answers ──────────────────────────────────────────────

/** What the books hold for an answer's period: for the "Data used" box and the Incomplete / unavailable status. */
export type PeriodCoverage = {
  label: string;
  /** Entries dated in the period (year-end closes left out). */
  entries: number;
  /** The books' first and last dated entries (null when empty). */
  books: { from: string; to: string } | null;
  /** Gaps found for the period, as on the Incomplete badge ("No POS sales recorded Nov 3 to 5 for Riverside"). */
  missing: readonly string[];
};

type Answer = { answer: string; status?: "complete" | "incomplete" | "unavailable"; dataUsed?: { name: string; detail: string; status: "ok" | "partial" | "missing" | "error" }[]; nextStep?: string };

/**
 * Adds what the books hold to a period answer. Nothing recorded → "unavailable" with why and what to do
 * (the figures aren't shown as zero); gaps → "incomplete", said before the answer.
 */
export function applyCoverage<T extends Answer & { figures: unknown[]; table?: unknown }>(result: T, c: PeriodCoverage): T {
  if (c.entries === 0) {
    const range = c.books ? `The books run from ${fmt(c.books.from)} to ${fmt(c.books.to)}.` : "Nothing has been recorded in the books yet.";
    return {
      ...result,
      status: "unavailable",
      answer: `Nothing is recorded in the books for ${c.label}, so there's no figure to show: that's missing data, not $0. ${range}`,
      figures: [],
      table: undefined,
      dataUsed: [{ name: "Books", detail: `${c.label}: no entries`, status: "missing" }],
      nextStep: c.books ? "Ask about a period the books cover, or import the missing months (POS sales, bank statements, bills)." : "Import POS sales, bank statements or QuickBooks first (Transactions → Import).",
    };
  }
  const dataUsed = [
    { name: "Books", detail: `${c.label}: ${c.entries.toLocaleString("en-US")} entries`, status: c.missing.length ? ("partial" as const) : ("ok" as const) },
    ...c.missing.map((m) => ({ name: "Missing", detail: m, status: "missing" as const })),
    ...(result.dataUsed ?? []),
  ];
  if (!c.missing.length) return { ...result, dataUsed };
  const shown = c.missing.slice(0, 3).join("; ") + (c.missing.length > 3 ? `; and ${c.missing.length - 3} more` : "");
  return {
    ...result,
    status: result.status === "unavailable" ? "unavailable" : "incomplete",
    answer: `Incomplete data for ${c.label}: ${shown}. Figures below leave that out.\n${result.answer}`,
    dataUsed,
    nextStep: result.nextStep ?? "Import or fetch what's missing (or mark closed days on Settings → Closed days), then ask again.",
  };
}
