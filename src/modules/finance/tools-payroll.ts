/**
 * Ask Augustan: the payroll hours check (POS time entries against Augustan's timecards, schedule and pay
 * runs, several steps in one tool) and "what's connected" (every data source, what it provides and how
 * fresh it is). Read-only, like every tool. Pure parts in payroll/pos-hours.ts and ./data-sources.ts.
 */
import "server-only";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { fmtDay, hoursText, readHoursPeriod } from "@/modules/payroll/pos-hours";
import { loadHoursCheck } from "@/modules/payroll/pos-hours-data";
import { describeSources, type SourceFacts } from "./data-sources";
import type { DataSource, Tool, ToolFigure, ToolResult } from "./tools";

const todayText = (today: Date) => today.toISOString().slice(0, 10);
const dayText = (d: Date) => d.toISOString().slice(0, 10);

export const payrollHoursTool: Tool = {
  name: "payroll_hours",
  title: "Payroll hours check",
  description:
    "Pulls the POS's time entries (clock in / out) for a week or pay period, every shop, and checks them against Augustan's timecards, the schedule and any pay run: hours per person, exceptions (open clock-ins, people not matched, hours that differ, overtime, unapproved timecards) and, for admins and owners, estimated wages. With no period it uses the last completed Monday–Sunday week and says so. Shops whose time entries couldn't be read are listed as missing, never as zero.",
  examples: ["pull payroll data from the POS", "check last week's hours against the timecards", "reconcile payroll for 2026-11-29 to 2026-12-12"],
  params: [{ name: "period", label: "Week or pay period", placeholder: "last week, this week, 2026-12-07, 2026-11-29 to 2026-12-12" }],
  async run({ scope, today, organizationId, role }, input) {
    if (scope.entityIds.length !== 1) return { error: "Choose one company first: the payroll hours check works one company at a time." };
    const entityId = scope.entityIds[0];
    const period = readHoursPeriod(input.period, todayText(today));
    if ("error" in period) return { error: period.error };
    const seesPay = hasRole(role, "ADMIN");
    const { check, sources, payRunNote } = await loadHoursCheck(organizationId, entityId, period, seesPay);
    const fmt = (c: bigint) => formatMoney(money(c, scope.currency));
    const assumption = period.assumed ? `No week was given, so this is the last completed week, ${period.label}. ` : "";

    const dataUsed: DataSource[] = [
      sources.pos.kind === "none"
        ? { name: "POS time entries", detail: "Not connected", status: "missing" }
        : sources.pos.kind === "problem"
          ? { name: "POS time entries", detail: sources.pos.message, status: "error" }
          : {
              name: "POS time entries",
              detail: `${period.label}: ${check.covered.length ? check.covered.join(", ") : "no shop"}${check.missing.length ? `; missing ${check.missing.map((m) => `${m.shop} (${m.why})`).join(", ")}` : ""}`,
              status: check.missing.length === 0 ? "ok" : check.covered.length ? "partial" : "error",
            },
      { name: "Augustan timecards", detail: sources.timecardWeeks ? `${period.label}` : "None saved for this period", status: sources.timecardWeeks ? "ok" : "missing" },
      { name: "Schedule", detail: sources.scheduledShifts ? `${sources.scheduledShifts} shifts` : "None saved for this period", status: sources.scheduledShifts ? "ok" : "missing" },
      { name: "Pay runs", detail: check.totals.payRun !== null ? "Compared" : payRunNote ?? "No pay run for this period", status: check.totals.payRun !== null ? "ok" : "missing" },
    ];
    const links = [
      { label: "POS connection", href: `/settings/connections?entity=${entityId}` },
      { label: "Timecards", href: `/schedule/timecards?entity=${entityId}&week=${period.from}` },
      { label: "Pay runs", href: "/payroll/runs" },
    ];
    const method =
      "Time entries are read from the POS for each linked shop (read-only), counted by business date, and matched to Augustan employees by email, then by name. POS hours = regular + overtime as the POS counts them (unpaid breaks off). They're set against Augustan's timecards (worked shifts), the schedule and a pay run whose period or week is exactly this period. Hours that differ by more than 15 minutes are listed." +
      (seesPay ? " Estimated wages = POS hours × each person's rate in Augustan, minutes past 40 in a one-week period at 1.5×; no tips, taxes or other pay: for preparing payroll, not the final payroll." : "");

    // Nothing came in from the POS: say why and what to do, never an empty table of zeros.
    if (check.status === "unavailable") {
      const why =
        sources.pos.kind === "none"
          ? "the POS isn't connected to Augustan"
          : sources.pos.kind === "problem"
            ? sources.pos.message.replace(/\.$/, "")
            : check.missing.every((m) => m.why.includes("Square"))
              ? "reading time cards from Square isn't supported yet"
              : `none of the shops' time entries could be read (${check.missing.map((m) => `${m.shop}: ${m.why}`).join("; ")})`;
      const own = check.totals.timecardsAll;
      return {
        title: `Payroll hours, ${period.label}`,
        status: "unavailable",
        answer: `${assumption}I couldn't pull time entries from the POS because ${why}. Nothing is shown as zero: the hours are simply not available.${own !== null && own > 0 ? ` Augustan's own timecards for the period have ${hoursText(own)} (not checked against the POS).` : ""}`,
        figures: [],
        nextStep:
          sources.pos.kind === "none"
            ? "Connect the POS on Settings → Connections (an admin enters the API details and links each shop), then ask again."
            : check.missing.some((m) => m.why.includes("linked"))
              ? "Link each shop to its POS location under Settings → Connections → 2. Locations, then ask again."
              : "Check the POS connection on Settings → Connections (Test connection), then ask again.",
        dataUsed,
        method,
        sources: links,
      };
    }

    const exceptionsBad = check.exceptions.filter((e) => e.severity === "bad").length;
    const headline =
      check.status === "incomplete"
        ? `Incomplete: ${check.missing.length ? `no time entries from ${check.missing.map((m) => m.shop).join(", ")}` : "some clock-ins have no clock-out"}. `
        : "";
    const total = `${hoursText(check.totals.pos)} in the POS across ${check.covered.join(", ")}`;
    const vs =
      check.totals.timecards !== null ? ` vs ${hoursText(check.totals.timecards)} on Augustan timecards` : " (no Augustan timecards to compare for this period)";
    const exc = check.exceptions.length === 0 ? " No exceptions." : ` ${check.exceptions.length} exception${check.exceptions.length === 1 ? "" : "s"} to look at${exceptionsBad ? `, ${exceptionsBad} serious` : ""}.`;
    const figures: ToolFigure[] = [
      { label: "POS hours", value: hoursText(check.totals.pos), detail: check.status === "incomplete" ? "Incomplete (see below)" : undefined, tone: check.status === "incomplete" ? "warn" : undefined },
      { label: "Augustan timecards", value: check.totals.timecards === null ? "Not available" : hoursText(check.totals.timecards) },
      { label: "Pay run", value: check.totals.payRun === null ? "Not compared" : hoursText(check.totals.payRun) },
      ...(seesPay ? [{ label: "Estimated wages (POS hours)", value: check.totals.wages === null ? "Not available" : fmt(check.totals.wages), detail: check.totals.wages === null ? "Some hours or rates are missing" : "Before tips and taxes" }] : []),
      ...check.missing.map((m) => ({ label: m.shop, value: "Missing", detail: m.why, tone: "bad" as const })),
    ];
    const cell = (m: number | null) => ({ value: m === null ? "–" : hoursText(m) });
    const result: ToolResult = {
      title: `Payroll hours, ${period.label}`,
      status: check.status,
      answer: `${headline}${assumption}${total}${vs}.${exc}${check.status === "incomplete" ? " Totals leave out what's missing: they aren't the full payroll." : ""}`,
      figures,
      table: check.rows.length
        ? {
            columns: ["Shop", "POS", "Timecards", "Scheduled", "Pay run", ...(seesPay ? ["Est. wages"] : [])],
            rows: check.rows.map((r, i) => ({
              label: check.rows.filter((x) => x.name === r.name).length > 1 ? `${r.name} (${i + 1})` : r.name,
              cells: [
                { value: r.shopNames.join(", ") || "–" },
                { value: r.open ? `${hoursText(r.pos ?? 0)} + ${r.open} open` : hoursText(r.pos ?? 0), tone: r.open ? ("bad" as const) : undefined },
                cell(r.timecards),
                cell(r.scheduled),
                cell(r.payRun),
                ...(seesPay ? [{ value: r.wages === null ? "–" : fmt(r.wages) }] : []),
              ],
            })),
          }
        : undefined,
      notes: [...check.exceptions.map((e) => e.text), ...(payRunNote ? [payRunNote] : []), "POS time entries help prepare payroll; they aren't the finished payroll records."],
      dataUsed,
      nextStep: check.exceptions.length ? "Fix open clock-ins and unmatched people in the POS or on Payroll, update the timecards, then ask again." : undefined,
      method,
      sources: links,
    };
    return result;
  },
};

export const dataSourcesTool: Tool = {
  name: "data_sources",
  title: "What's connected",
  description:
    "Every source of data Augustan has for the company: the POS connection (daily sales; time entries), the bank feed, online invoice payments, imports, the books' first and last dates, timecards and pay runs, with how fresh each is and its last problem. Use it to see what can be answered and from where.",
  examples: ["what data do you have", "what's connected", "is the POS connected"],
  params: [],
  async run({ scope, organizationId, today }) {
    const entityIds = scope.entityIds;
    const [posConn, posStatus, linked, shops, feeds, pay, first, last, lastBank, lastTimecards, lastRun] = await Promise.all([
      db.toastConnection.findUnique({ where: { organizationId }, select: { provider: true } }),
      db.posSyncStatus.findMany({ where: { entityId: { in: entityIds } }, select: { lastSuccessAt: true, lastSuccessThrough: true, lastError: true, lastErrorAt: true } }),
      db.location.count({ where: { entityId: { in: entityIds }, archivedAt: null, toastGuid: { not: null } } }),
      db.location.count({ where: { entityId: { in: entityIds }, archivedAt: null } }),
      db.bankFeedConnection.findMany({ where: { entityId: { in: entityIds } }, select: { lastSuccessAt: true, lastThrough: true, lastError: true, lastErrorAt: true, accounts: { where: { ledgerAccountId: { not: null } }, select: { id: true } } } }),
      db.invoicePaySettings.count({ where: { entityId: { in: entityIds } } }),
      db.journalEntry.findFirst({ where: { entityId: { in: entityIds } }, orderBy: { date: "asc" }, select: { date: true } }),
      db.journalEntry.findFirst({ where: { entityId: { in: entityIds } }, orderBy: { date: "desc" }, select: { date: true } }),
      db.journalEntry.findFirst({ where: { entityId: { in: entityIds }, source: "BANK_IMPORT" }, orderBy: { date: "desc" }, select: { date: true } }),
      db.scheduleWeek.findFirst({ where: { location: { entityId: { in: entityIds } }, timecardsSavedAt: { not: null } }, orderBy: { weekStart: "desc" }, select: { weekStart: true, timecardsApprovedAt: true } }),
      db.payRun.findFirst({ where: { entityId: { in: entityIds }, status: "APPROVED" }, orderBy: { periodEnd: "desc" }, select: { periodStart: true, periodEnd: true } }),
    ]);
    const okPos = posStatus.filter((s) => s.lastSuccessAt).sort((a, b) => b.lastSuccessAt!.getTime() - a.lastSuccessAt!.getTime())[0];
    const errPos = posStatus.filter((s) => s.lastErrorAt).sort((a, b) => b.lastErrorAt!.getTime() - a.lastErrorAt!.getTime())[0];
    const okFeed = feeds.filter((f) => f.lastSuccessAt).sort((a, b) => b.lastSuccessAt!.getTime() - a.lastSuccessAt!.getTime())[0];
    const errFeed = feeds.filter((f) => f.lastErrorAt).sort((a, b) => b.lastErrorAt!.getTime() - a.lastErrorAt!.getTime())[0];
    const facts: SourceFacts = {
      today: todayText(today),
      pos: posConn
        ? {
            provider: posConn.provider,
            shopsLinked: linked,
            shops,
            lastSuccess: okPos?.lastSuccessAt ? dayText(okPos.lastSuccessAt) : null,
            through: okPos?.lastSuccessThrough ? dayText(okPos.lastSuccessThrough) : null,
            lastError: errPos && (!okPos?.lastSuccessAt || errPos.lastErrorAt! > okPos.lastSuccessAt) ? errPos.lastError : null,
          }
        : null,
      bankFeed: feeds.length
        ? {
            accounts: feeds.reduce((a, f) => a + f.accounts.length, 0),
            lastSuccess: okFeed?.lastSuccessAt ? dayText(okFeed.lastSuccessAt) : null,
            lastError: errFeed && (!okFeed?.lastSuccessAt || errFeed.lastErrorAt! > okFeed.lastSuccessAt) ? errFeed.lastError : null,
          }
        : null,
      onlinePayments: pay > 0,
      books: first && last ? { from: dayText(first.date), to: dayText(last.date) } : null,
      lastBankImport: lastBank ? dayText(lastBank.date) : null,
      lastTimecards: lastTimecards ? { week: dayText(lastTimecards.weekStart), approved: lastTimecards.timecardsApprovedAt !== null } : null,
      lastPayRun: lastRun ? { from: dayText(lastRun.periodStart), to: dayText(lastRun.periodEnd) } : null,
    };
    const d = describeSources(facts);
    return {
      title: "What's connected",
      answer: d.answer,
      figures: d.rows.map((r) => ({ label: r.name, value: r.value, detail: r.detail, tone: r.status === "error" ? "bad" : r.status === "missing" ? "warn" : undefined })),
      dataUsed: d.rows.map((r) => ({ name: r.name, detail: r.detail ?? r.value, status: r.status })),
      method: "Read from Augustan's settings and the books: each connection's last successful fetch and last problem, the first and last dates in the books, and the newest timecards and approved pay run.",
      sources: [
        { label: "Connections", href: "/settings/connections" },
        { label: "Journal entries", href: "/transactions" },
      ],
      notes: [`Dates as of ${fmtDay(facts.today)}.`],
    };
  },
};

export const payrollTools = [payrollHoursTool, dataSourcesTool];
