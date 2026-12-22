// The emails people choose on Settings → Email: the Daily flash each morning and documents to
// renew on Mondays. Pure: amounts and dates come in, the subject and text go out. Tests in
// tests/digests.test.ts. Sending is in digest-data.ts (run by the nightly job).
import { formatBps } from "@/modules/finance/calculators";

type Fmt = (cents: bigint) => string;

export type FlashLine = {
  name: string;
  recorded: boolean;
  netSales: bigint;
  vsLastWeekBps: number | null;
  vsLastYearBps: number | null;
  vsBudget: bigint | null;
};
export type FlashCompany = {
  id: string;
  name: string;
  rows: FlashLine[];
  total: FlashLine;
  monthToDate: bigint;
  monthChangeBps: number | null;
};

/** "Monday, December 21, 2026". */
export function longDate(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}
function shortDate(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

const change = (bps: number | null) => (bps === null ? "n/a" : `${bps > 0 ? "+" : ""}${formatBps(bps)}`);
const money = (fmt: Fmt, c: bigint) => (c > 0n ? `+${fmt(c)}` : fmt(c));

function line(l: FlashLine, fmt: Fmt, width: number): string {
  const name = l.name.padEnd(width);
  if (!l.recorded) return `  ${name}  not in yet`;
  const parts = [`  ${name}  ${fmt(l.netSales).padStart(12)}`, `vs last week ${change(l.vsLastWeekBps)}`, `vs last year ${change(l.vsLastYearBps)}`];
  if (l.vsBudget !== null) parts.push(`vs budget ${money(fmt, l.vsBudget)}`);
  return parts.join("   ");
}

/** Whether a morning email is worth sending: at least one company has sales for the day. */
export function flashHasSales(companies: readonly FlashCompany[]): boolean {
  return companies.some((c) => c.total.recorded && c.total.netSales !== 0n);
}

export function flashEmail(p: { organizationName: string; day: string; companies: FlashCompany[]; baseUrl: string; fmt: Fmt }) {
  const withSales = p.companies.filter((c) => c.total.recorded);
  const total = withSales.reduce((s, c) => s + c.total.netSales, 0n);
  const single = withSales.length === 1 ? withSales[0].total : null;
  const subject =
    `Sales for ${shortDate(p.day)}: ${p.fmt(total)}` +
    (single?.vsLastYearBps != null ? ` (${single.vsLastYearBps >= 0 ? "up" : "down"} ${formatBps(Math.abs(single.vsLastYearBps))} on last year)` : "");
  const blocks = p.companies.map((c) => {
    const width = Math.max(5, ...c.rows.map((r) => r.name.length));
    return [
      c.name,
      line({ ...c.total, name: "Total" }, p.fmt, width),
      ...c.rows.map((r) => line(r, p.fmt, width)),
      `  Month to date ${p.fmt(c.monthToDate)} (vs last year ${change(c.monthChangeBps)})`,
      `  Details: ${p.baseUrl}/flash?entity=${c.id}&day=${p.day}`,
    ].join("\n");
  });
  const text =
    `Daily flash for ${p.organizationName.replace(/[\r\n]+/g, " ")}\nSales for ${longDate(p.day)}\n\n${blocks.join("\n\n")}\n\n` +
    `To stop these emails, untick them on Settings → Email: ${p.baseUrl}/settings/email\n\nAugustan`;
  return { subject, text };
}

export type RenewDocument = { title: string; with: string; expiresOn: string };

/** Days from `today` to `day` (negative when past). */
export function daysUntil(today: string, day: string): number {
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

/** Documents expired or expiring within this many days are in the Monday email. */
export const RENEW_WITHIN_DAYS = 30;

export function documentsToRenew<T extends RenewDocument>(docs: readonly T[], today: string): (T & { days: number })[] {
  return docs
    .map((d) => ({ ...d, days: daysUntil(today, d.expiresOn) }))
    .filter((d) => d.days <= RENEW_WITHIN_DAYS)
    .sort((a, b) => a.days - b.days || a.title.localeCompare(b.title));
}

/** Monday (UTC date) is when the documents email goes out. */
export function isMonday(day: string): boolean {
  return new Date(`${day}T12:00:00Z`).getUTCDay() === 1;
}

export function documentsEmail(p: { organizationName: string; docs: (RenewDocument & { days: number })[]; baseUrl: string }) {
  const n = p.docs.length;
  const expired = p.docs.filter((d) => d.days < 0).length;
  const subject = `${n} document${n === 1 ? "" : "s"} to renew${expired ? ` (${expired} expired)` : ""}`;
  const lines = p.docs.map((d) => {
    const when = d.days < 0 ? `expired on ${d.expiresOn}` : d.days === 0 ? "expires today" : `expires ${d.expiresOn} (in ${d.days} day${d.days === 1 ? "" : "s"})`;
    return `- ${d.title} (${d.with}): ${when}`;
  });
  const text =
    `Documents to renew for ${p.organizationName.replace(/[\r\n]+/g, " ")}\n\n${lines.join("\n")}\n\n` +
    `Ask for the renewed copies and upload them on Documents: ${p.baseUrl}/documents\n\n` +
    `To stop these emails, untick them on Settings → Email: ${p.baseUrl}/settings/email\n\nAugustan`;
  return { subject, text };
}
