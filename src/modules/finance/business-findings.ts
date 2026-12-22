/**
 * Ask Augustan across the business (Module 9): the pure parts of the tools for bills,
 * the cash forecast, documents, scheduled labor, menu costs and purchase orders, and the
 * findings they add to "Needs attention". No database: tested in tests/business-findings.test.ts.
 */
import type { Finding } from "./attention";
import { formatBps } from "./calculators";

type Fmt = (cents: bigint) => string;
const DAY = 86_400_000;
const dayText = (d: Date) => d.toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

// ─── Bills ──────────────────────────────────────────────────────────────────

export type OpenBill = { vendor: string; dueDate: Date; balance: bigint };

/** Bills 31+ days late count as a finding (bad: a vendor may stop deliveries). */
export const LATE_BILL_DAYS = 30;

/** What's owed: overdue, due in the next 7 days, later, and the vendors owed most. */
export function billsDue(bills: readonly OpenBill[], today: string) {
  let overdue = 0n;
  let thisWeek = 0n;
  let later = 0n;
  let veryLate = 0n;
  const byVendor = new Map<string, bigint>();
  for (const b of bills) {
    const days = daysBetween(today, dayText(b.dueDate));
    if (days < 0) overdue += b.balance;
    else if (days <= 7) thisWeek += b.balance;
    else later += b.balance;
    if (-days > LATE_BILL_DAYS) veryLate += b.balance;
    byVendor.set(b.vendor, (byVendor.get(b.vendor) ?? 0n) + b.balance);
  }
  const vendors = [...byVendor.entries()]
    .map(([vendor, total]) => ({ vendor, total }))
    .sort((a, b) => (b.total > a.total ? 1 : b.total < a.total ? -1 : a.vendor.localeCompare(b.vendor)));
  return { count: bills.length, total: overdue + thisWeek + later, overdue, thisWeek, later, veryLate, vendors };
}

export function billsAnswer(d: ReturnType<typeof billsDue>, fmt: Fmt): string {
  if (d.count === 0) return "No recorded bills are waiting to be paid.";
  const parts = [`${d.count} bill${d.count === 1 ? "" : "s"} for ${fmt(d.total)} ${d.count === 1 ? "is" : "are"} waiting to be paid`];
  if (d.overdue > 0n) parts.push(`${fmt(d.overdue)} is overdue`);
  if (d.thisWeek > 0n) parts.push(`${fmt(d.thisWeek)} falls due in the next 7 days`);
  return `${parts.join("; ")}.${d.vendors[0] ? ` The most is owed to ${d.vendors[0].vendor} (${fmt(d.vendors[0].total)}).` : ""}`;
}

export function billFindings(d: ReturnType<typeof billsDue>, fmt: Fmt): Finding[] {
  if (d.veryLate <= 0n) return [];
  return [
    {
      severity: "bad",
      title: "Bills more than 30 days overdue",
      detail: `${fmt(d.veryLate)} of bills are more than ${LATE_BILL_DAYS} days past their due date: pay them or check they're right, before a vendor stops deliveries.`,
      amount: d.veryLate,
      source: { kind: "bills" },
    },
  ];
}

// ─── Cash forecast ──────────────────────────────────────────────────────────

export type CashWeekLite = { from: string; to: string; closing: bigint };

export function cashFindings(weeks: readonly CashWeekLite[], fmt: Fmt): Finding[] {
  const below = weeks.find((w) => w.closing < 0n);
  if (!below) return [];
  const lowest = weeks.reduce((a, w) => (w.closing < a.closing ? w : a), below);
  return [
    {
      severity: "bad",
      title: `Cash forecast goes below zero in the week of ${below.from}`,
      detail: `At the forecast's pace, cash runs out in the week of ${below.from} and is lowest at −${fmt(-lowest.closing)} (week of ${lowest.from}). Plan a loan, an owner deposit, or move bill payments.`,
      amount: -lowest.closing,
      source: { kind: "cash" },
    },
  ];
}

// ─── Documents ──────────────────────────────────────────────────────────────

export type DatedDocument = { id: string; title: string; kind: string; expiresOn: string; with: string };

/** Insurance, licenses, permits and contracts that have expired or expire within 30 days. */
export const DOCUMENT_FINDING_DAYS = 30;

export function documentFindings(docs: readonly DatedDocument[], today: string): Finding[] {
  return docs
    .map((d) => ({ d, days: daysBetween(today, d.expiresOn) }))
    .filter((x) => x.days <= DOCUMENT_FINDING_DAYS)
    .sort((a, b) => a.days - b.days)
    .map(({ d, days }) => ({
      severity: days < 0 ? ("bad" as const) : ("warn" as const),
      title: days < 0 ? `${d.title} has expired` : `${d.title} expires ${days === 0 ? "today" : `in ${days} day${days === 1 ? "" : "s"}`}`,
      detail: `${d.title} (${d.with}) ${days < 0 ? "expired on" : "expires on"} ${d.expiresOn}. Ask for the renewed copy and upload it on Documents.`,
      amount: 0n,
      source: { kind: "documents" as const, id: d.id },
    }));
}

// ─── Sales tax ──────────────────────────────────────────────────────────────

export type TaxReturn = {
  label: string;
  due: string;
  collected: bigint;
  late: boolean;
  /** Shops whose tax collected isn't what their rate gives (finished, unfiled periods only). */
  offShops: string[];
};

/** Sales tax returns past their due date (bad: penalties), and shops collecting the wrong tax (warn). */
export function salesTaxFindings(returns: readonly TaxReturn[], fmt: Fmt): Finding[] {
  const late = returns.filter((r) => r.late);
  const out: Finding[] = late.map((r) => ({
    severity: "bad" as const,
    title: `Sales tax for ${r.label} is late`,
    detail: `The return for ${r.label} was due ${r.due} and isn't marked as filed: ${fmt(r.collected)} was collected. File it, or match the payment on Sales tax.`,
    amount: r.collected,
    source: { kind: "sales-tax" as const },
  }));
  for (const r of returns) {
    if (r.offShops.length === 0) continue;
    out.push({
      severity: "warn",
      title: `Sales tax collected in ${r.label} doesn't match the rate at ${r.offShops.join(", ")}`,
      detail: `Check the POS tax settings, tax-free sales or the rate entered on Sales tax for ${r.offShops.join(", ")} before filing ${r.label}.`,
      amount: 0n,
      source: { kind: "sales-tax" },
    });
  }
  return out;
}

// ─── Scheduled labor ────────────────────────────────────────────────────────

export type ShopLabor = { shop: string; minutes: number; wages: bigint; forecastSales: bigint | null };

export function laborWeekSummary(rows: readonly ShopLabor[], targetBp: number | null) {
  const minutes = rows.reduce((t, r) => t + r.minutes, 0);
  const wages = rows.reduce((t, r) => t + r.wages, 0n);
  const known = rows.filter((r) => r.forecastSales !== null && r.forecastSales > 0n);
  const sales = known.reduce((t, r) => t + r.forecastSales!, 0n);
  const bp = (w: bigint, s: bigint | null) => (s !== null && s > 0n ? Number((w * 10_000n + s / 2n) / s) : null);
  const shops = rows.map((r) => ({ ...r, laborBp: bp(r.wages, r.forecastSales), over: targetBp !== null && (bp(r.wages, r.forecastSales) ?? 0) > targetBp }));
  // Wages of shops with a sales forecast only, so the % compares like with like.
  const knownWages = known.reduce((t, r) => t + r.wages, 0n);
  return { minutes, wages, sales, laborBp: known.length ? bp(knownWages, sales) : null, shops, over: shops.filter((s) => s.over) };
}

const hours = (minutes: number) => (minutes / 60).toFixed(minutes % 60 === 0 ? 0 : 1);

export function laborAnswer(s: ReturnType<typeof laborWeekSummary>, weekLabel: string, targetBp: number | null, seesWages: boolean, fmt: Fmt): string {
  if (s.minutes === 0) return `Nothing is scheduled for ${weekLabel} yet.`;
  const head = `${hours(s.minutes)} hours are scheduled for ${weekLabel}`;
  if (!seesWages) return `${head}.`;
  const pct = s.laborBp === null ? "" : `, ${formatBps(s.laborBp)} of the sales expected`;
  const target = targetBp === null ? "" : s.over.length ? ` Above the ${formatBps(targetBp)} target: ${s.over.map((o) => `${o.shop} (${formatBps(o.laborBp!)})`).join(", ")}.` : ` Every shop is within the ${formatBps(targetBp)} target.`;
  return `${head}, costing about ${fmt(s.wages)} in wages${pct}.${target}`;
}

export { hours as hoursOf };

/** "this week", "next week", "last week" or a date → the Monday of that week; null if none of those. */
export function readWeek(text: string, today: string): string | null {
  const t = text.trim().toLowerCase();
  const monday = (d: string) => {
    const dow = (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;
    return dayText(new Date(Date.parse(`${d}T00:00:00Z`) - dow * DAY));
  };
  const shift = (d: string, days: number) => dayText(new Date(Date.parse(`${d}T00:00:00Z`) + days * DAY));
  const date = /\b(\d{4}-\d{2}-\d{2})\b/.exec(t);
  if (date) return Number.isNaN(Date.parse(`${date[1]}T00:00:00Z`)) ? null : monday(date[1]);
  if (!t || /\bthis week\b|\bthe week\b|\bcurrent week\b/.test(t)) return monday(today);
  if (/\bnext week\b/.test(t)) return shift(monday(today), 7);
  if (/\blast week\b|\bprevious week\b/.test(t)) return shift(monday(today), -7);
  return null;
}

// ─── Menu food cost ─────────────────────────────────────────────────────────

export type MenuItemCost = { name: string; price: bigint; portionCents: bigint; foodCostBp: number | null };

export function menuAnswer(items: readonly MenuItemCost[], targetBp: number | null): { answer: string; over: MenuItemCost[] } {
  const costed = items.filter((i) => i.foodCostBp !== null).sort((a, b) => b.foodCostBp! - a.foodCostBp!);
  if (costed.length === 0) return { answer: "No menu items with a price and a recipe yet: add them on Inventory & recipes → Recipes.", over: [] };
  const over = targetBp === null ? [] : costed.filter((i) => i.foodCostBp! > targetBp);
  const top = costed[0];
  const head = `${costed.length} menu item${costed.length === 1 ? "" : "s"} costed; the highest food cost is ${top.name} at ${formatBps(top.foodCostBp!)}.`;
  if (targetBp === null) return { answer: `${head} Set a target food cost on the Recipes tab to see which are too high.`, over };
  return {
    answer: over.length
      ? `${head} ${over.length} ${over.length === 1 ? "is" : "are"} above the ${formatBps(targetBp)} target: ${over.map((o) => o.name).join(", ")}.`
      : `${head} All are within the ${formatBps(targetBp)} target.`,
    over,
  };
}

// ─── Purchase orders ────────────────────────────────────────────────────────

export type OpenOrder = { number: string; vendor: string; shop: string; status: "DRAFT" | "SENT" | "PARTIAL"; expected: string | null; total: bigint };

export function ordersSummary(orders: readonly OpenOrder[], today: string) {
  const drafts = orders.filter((o) => o.status === "DRAFT");
  // Partly received orders are still waiting for the rest.
  const sent = orders.filter((o) => o.status === "SENT" || o.status === "PARTIAL");
  const late = sent.filter((o) => o.expected !== null && o.expected < today);
  const sum = (os: readonly OpenOrder[]) => os.reduce((t, o) => t + o.total, 0n);
  return { drafts, sent, late, draftTotal: sum(drafts), sentTotal: sum(sent) };
}

export function ordersAnswer(s: ReturnType<typeof ordersSummary>, fmt: Fmt): string {
  if (s.drafts.length + s.sent.length === 0) return "No purchase orders are open.";
  const parts: string[] = [];
  if (s.sent.length) parts.push(`${s.sent.length} sent and waiting to arrive (${fmt(s.sentTotal)})`);
  if (s.drafts.length) parts.push(`${s.drafts.length} draft${s.drafts.length === 1 ? "" : "s"} not sent yet (${fmt(s.draftTotal)})`);
  const late = s.late.length ? ` Late: ${s.late.map((o) => `${o.number} from ${o.vendor}, expected ${o.expected}`).join("; ")}.` : "";
  return `Open purchase orders: ${parts.join(", ")}.${late}`;
}
