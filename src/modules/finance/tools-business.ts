/**
 * Ask Augustan across the business (Module 9): read-only tools for the daily flash, bills,
 * the cash forecast, the schedule, menu costs, purchase orders, documents and the 1099 list.
 * They join the financial tools in ./tools.ts (same shapes, same access check in runTool).
 * Pure parts in ./business-findings.ts. None of them writes anything.
 */
import "server-only";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { documentKinds } from "@/modules/documents/documents";
import { hcToCents, recipeCost } from "@/modules/inventory/inventory";
import { costBook } from "@/modules/inventory/inventory-data";
import { openBills } from "@/modules/operations/bill-pay-data";
import { vendorPayments } from "@/modules/operations/vendor-data";
import { necThreshold, vendor1099s } from "@/modules/operations/vendors";
import { formatPoNumber, poTotal } from "@/modules/purchasing/purchasing";
import { loadWeek } from "@/modules/scheduling/schedule-data";
import {
  billsAnswer,
  billsDue,
  documentFindings,
  hoursOf,
  laborAnswer,
  laborWeekSummary,
  menuAnswer,
  ordersAnswer,
  ordersSummary,
  readWeek,
} from "./business-findings";
import { formatBps } from "./calculators";
import { flashNotes } from "./flash";
import { latestSalesDay, loadFlash } from "./flash-data";
import { cashLow, NO_CHANGES } from "./forecast";
import { loadCashForecast } from "./forecast-data";
import { loanList } from "./loan-data";
import { creditLineList } from "./credit-line-data";
import { effectiveRate, formatTaxRate } from "./sales-tax";
import { loadSalesTaxReturns } from "./sales-tax-data";
import { monthLabel, usualMonthly } from "./assets";
import { loadAssets } from "./asset-data";
import { approvableInBulk, isCardAccount } from "@/modules/bookkeeping/expense-agent";
import { queueSummary } from "@/modules/bookkeeping/review-data";
import type { ReportScope } from "./report-data";
import { isInputError, parsePeriod } from "./tool-inputs";
import type { Tool, ToolFigure } from "./tools";

const periodParam = { name: "period", label: "Period", placeholder: "yesterday, 2026-11-30, this week, next week…" } as const;
const money$ = (scope: ReportScope) => (n: bigint) => formatMoney(money(n, scope.currency));
const oneCompany = (scope: ReportScope, what: string) =>
  scope.entityIds.length === 1 ? null : { error: `Choose one company first: ${what} are looked at per company.` };
const signed = (bps: number | null) => (bps === null ? "–" : `${bps >= 0 ? "+" : "−"}${formatBps(Math.abs(bps))}`);
const longDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const todayText = (today: Date) => today.toISOString().slice(0, 10);

export const dailySalesTool: Tool = {
  name: "daily_sales",
  title: "Daily sales",
  description: "One day's net sales per shop against the same weekday last week and last year, and the budget, with orders and cash over/short.",
  examples: ["how did we do yesterday", "sales on 2026-11-28"],
  params: [periodParam],
  async run({ scope, today, organizationId }, input) {
    const not = oneCompany(scope, "daily sales");
    if (not) return not;
    const entityId = scope.entityIds[0];
    const fmt = money$(scope);
    const yesterday = new Date(today.getTime() - 86_400_000).toISOString().slice(0, 10);
    const asked = input.period?.trim() ? parsePeriod(input.period, today) : null;
    if (asked && isInputError(asked)) return asked;
    // A one-day question uses that day; otherwise the newest day most shops have sold.
    let day = asked && asked.from === asked.to ? asked.from : await latestSalesDay(entityId, asked ? asked.to : yesterday);
    if (!day) return { title: "Daily sales", answer: "No sales are recorded yet.", figures: [], method: "", sources: [] };
    let flash = await loadFlash(organizationId, entityId, day);
    if (!flash) return { error: "That company wasn't found." };
    // A day with nothing in the books yet: show the newest day that has sales instead, and say so.
    const empty = !flash.rows.some((r) => r.recorded);
    const askedDay = day;
    if (empty) {
      const latest = await latestSalesDay(entityId, day);
      if (!latest) return { title: "Daily sales", answer: `No sales are recorded for ${longDay(day)}, or before it.`, figures: [], method: "", sources: [] };
      day = latest;
      flash = (await loadFlash(organizationId, entityId, day))!;
    }
    const t = flash.total;
    const vsLy = t.vsLastYearBps === null ? "" : `, ${t.vsLastYearBps >= 0 ? "up" : "down"} ${formatBps(Math.abs(t.vsLastYearBps))} on the same weekday last year`;
    const vsLw = t.vsLastWeekBps === null ? "" : ` and ${t.vsLastWeekBps >= 0 ? "up" : "down"} ${formatBps(Math.abs(t.vsLastWeekBps))} on last week`;
    const budget = t.vsBudget === null ? "" : ` That is ${fmt(t.vsBudget >= 0n ? t.vsBudget : -t.vsBudget)} ${t.vsBudget >= 0n ? "ahead of" : "behind"} the day's budget.`;
    const figures: ToolFigure[] = flash.rows.map((r) => ({
      label: r.name,
      value: r.recorded ? `${fmt(r.netSales)} (${signed(r.vsLastYearBps)} vs last year)` : "Not in yet",
      tone: !r.recorded ? "warn" : r.vsLastYearBps === null ? undefined : r.vsLastYearBps >= 0 ? "good" : "bad",
    }));
    return {
      title: `Daily sales, ${longDay(day)}`,
      answer: `${empty ? `Nothing is recorded for ${longDay(askedDay)} yet; the latest day with sales is ${longDay(day)}. ` : ""}On ${longDay(day)} the shops sold ${fmt(t.netSales)} net${vsLy}${vsLw}.${budget}`,
      figures: [{ label: "All shops", value: fmt(t.netSales) }, ...figures],
      method: "Net sales = sales less discounts and refunds, as on the profit & loss. Last week = the same weekday 7 days earlier; last year = 364 days earlier (the same weekday). The budget is the month's net sales budget shared out by days.",
      sources: [{ label: `Daily flash, ${day}`, href: `/flash?entity=${entityId}&day=${day}` }],
      notes: flashNotes(flash.rows, fmt),
    };
  },
};

export const billsTool: Tool = {
  name: "bills_due",
  title: "Bills to pay",
  description: "Recorded bills still unpaid: what's overdue, what falls due in the next 7 days, and the vendors owed most.",
  examples: ["what bills are due", "who do we owe money to"],
  params: [],
  async run({ scope, today }) {
    const not = oneCompany(scope, "bills");
    if (not) return not;
    const fmt = money$(scope);
    const bills = await openBills(scope.entityIds[0]);
    const d = billsDue(bills, todayText(today));
    return {
      title: "Bills to pay",
      answer: billsAnswer(d, fmt),
      figures: [
        { label: "Overdue", value: fmt(d.overdue), tone: d.overdue > 0n ? "bad" : undefined },
        { label: "Due in the next 7 days", value: fmt(d.thisWeek), tone: d.thisWeek > 0n ? "warn" : undefined },
        { label: "Due later", value: fmt(d.later) },
        ...d.vendors.slice(0, 5).map((v) => ({ label: v.vendor, value: fmt(v.total) })),
      ],
      method: "Recorded bills (not drafts) with money still owed, by their due date. Drafts waiting for approval aren't counted.",
      sources: [{ label: "Pay bills", href: `/bills/pay?entity=${scope.entityIds[0]}` }],
    };
  },
};

export const cashForecastTool: Tool = {
  name: "cash_forecast",
  title: "13-week cash forecast",
  description: "Cash week by week for the next 13 weeks: today's cash plus forecast sales, less costs and open bills, plus open invoices. Finds the lowest week.",
  examples: ["will we run out of cash", "cash forecast for the next 3 months"],
  params: [],
  async run({ scope, today }) {
    const not = oneCompany(scope, "cash forecasts");
    if (not) return not;
    const fmt = money$(scope);
    const { weeks, position } = await loadCashForecast(scope, todayText(today), NO_CHANGES);
    const { lowest, firstBelowZero } = cashLow(weeks);
    const end = weeks.at(-1);
    const answer = !lowest
      ? "There isn't enough history to forecast cash yet."
      : firstBelowZero
        ? `Cash is forecast to go below zero in the week of ${firstBelowZero.from} and to be lowest at ${fmt(lowest.closing)} (week of ${lowest.from}). Today: ${fmt(position.cash)}.`
        : `Cash stays above zero for the next 13 weeks: lowest ${fmt(lowest.closing)} in the week of ${lowest.from}, and about ${fmt(end!.closing)} by ${end!.to}. Today: ${fmt(position.cash)}.`;
    return {
      title: "Cash, next 13 weeks",
      answer,
      figures: [
        { label: "Cash today", value: fmt(position.cash) },
        ...(lowest ? [{ label: `Lowest (week of ${lowest.from})`, value: fmt(lowest.closing), tone: lowest.closing < 0n ? ("bad" as const) : undefined }] : []),
        ...(end ? [{ label: `In 13 weeks (${end.to})`, value: fmt(end.closing) }] : []),
        { label: "Open bills", value: fmt(position.bills.reduce((t, b) => t + b.amount, 0n)) },
        { label: "Open invoices", value: fmt(position.invoices.reduce((t, b) => t + b.amount, 0n)) },
      ],
      method:
        "Today's cash (accounts 1000–1099), plus each day's share of the month's forecast net sales, less the month's forecast costs that use cash (depreciation and amortization left out), less open bills by due date, plus open invoices by due date (overdue ones in the first week).",
      sources: [{ label: "Forecast", href: `/forecast?entity=${scope.entityIds[0]}` }],
      notes: ["Loan principal due is included (interest is already in the forecast costs). Owner draws and tax payments aren't."],
    };
  },
};

export const laborTool: Tool = {
  name: "scheduled_labor",
  title: "Scheduled labor",
  description: "Hours on the schedule for a week per shop and, for admins and owners, the wages and labor % of expected sales against the target.",
  examples: ["how many hours are scheduled next week", "is next week's schedule over the labor target"],
  params: [periodParam],
  async run({ scope, today, role }, input) {
    const not = oneCompany(scope, "schedules");
    if (not || !scope.locations) return not ?? { error: "Choose one company first." };
    const first = readWeek(input.period ?? "", todayText(today));
    if (!first) return { error: "Say which week: this week, next week, last week, or a date in it (2026-12-14)." };
    const fmt = money$(scope);
    const seesWages = hasRole(role, "ADMIN");
    const entity = await db.entity.findUnique({ where: { id: scope.entityIds[0] }, select: { targetLaborBp: true } });
    const target = entity?.targetLaborBp ?? null;
    const weeks = await Promise.all(scope.locations.map((l) => loadWeek(scope.entityIds[0], l.id, first)));
    const rows = scope.locations.map((l, i) => {
      const w = weeks[i];
      const known = w.forecast.filter((f) => f.forecast);
      return {
        shop: l.name,
        minutes: w.labor.reduce((t, d) => t + d.minutes, 0),
        wages: w.labor.reduce((t, d) => t + d.wages, 0n),
        forecastSales: known.length ? known.reduce((t, f) => t + f.forecast!.sales, 0n) : null,
      };
    });
    const weekLabel = `the week of ${first}`;
    // No schedule saved at any shop: say so, rather than a list of zero hours.
    if (rows.every((r) => r.minutes === 0)) {
      return {
        title: `Scheduled labor, week of ${first}`,
        status: "unavailable",
        answer: `No schedule is saved for ${weekLabel} at any shop, so there are no scheduled hours to show (that's missing, not zero hours).`,
        figures: [],
        dataUsed: [{ name: "Schedule", detail: `${weekLabel}: nothing saved at ${scope.locations.map((l) => l.name).join(", ")}`, status: "missing" }],
        nextStep: "Make the week's schedule on Schedule (or press Fill the week automatically), then ask again.",
        method: "Hours from the schedule (breaks taken off).",
        sources: scope.locations.map((l) => ({ label: `Schedule, ${l.name}`, href: `/schedule?entity=${scope.entityIds[0]}&shop=${l.id}&week=${first}` })),
      };
    }
    const empty = rows.filter((r) => r.minutes === 0).map((r) => r.shop);
    const s = laborWeekSummary(rows, target);
    return {
      title: `Scheduled labor, week of ${first}`,
      answer: laborAnswer(s, weekLabel, target, seesWages, fmt),
      figures: s.shops.map((r) => ({
        label: r.shop,
        value: seesWages ? `${hoursOf(r.minutes)} h, ${fmt(r.wages)}${r.laborBp === null ? "" : ` (${formatBps(r.laborBp)})`}` : `${hoursOf(r.minutes)} h`,
        tone: seesWages && r.over ? "bad" : undefined,
      })),
      ...(empty.length
        ? { status: "incomplete" as const, dataUsed: [{ name: "Schedule", detail: `No shifts saved at ${empty.join(", ")} for ${weekLabel}`, status: "partial" as const }] }
        : {}),
      method: seesWages
        ? "Hours from the schedule (breaks taken off). Wages at each person's rate on the day, minutes past 40 in a Monday-to-Sunday week at 1.5×; no employer taxes or tips. Expected sales = the same weekday 364 days earlier, else the budget."
        : "Hours from the schedule (breaks taken off). Wages show for admins and owners only.",
      sources: scope.locations.map((l) => ({ label: `Schedule, ${l.name}`, href: `/schedule?entity=${scope.entityIds[0]}&shop=${l.id}&week=${first}` })),
    };
  },
};

export const menuCostTool: Tool = {
  name: "menu_costs",
  title: "Menu food cost",
  description: "Each menu item's food cost % from its recipe and today's ingredient costs, against the target food cost.",
  examples: ["which menu items cost too much to make", "food cost of the sundae"],
  params: [],
  async run({ scope }) {
    const not = oneCompany(scope, "recipes");
    if (not) return not;
    const fmt = money$(scope);
    const [book, entity] = await Promise.all([costBook(scope.entityIds[0]), db.entity.findUnique({ where: { id: scope.entityIds[0] }, select: { targetFoodCostBp: true } })]);
    const target = entity?.targetFoodCostBp ?? null;
    const items = book.recipes
      .filter((r) => !r.archivedAt && r.menuPrice !== null)
      .map((r) => {
        const c = recipeCost(r.id, book.recipeMap, book.itemMap);
        return { name: r.name, price: r.menuPrice!, portionCents: hcToCents(c.portionHc), foodCostBp: c.foodCostBp };
      });
    const { answer, over } = menuAnswer(items, target);
    const overNames = new Set(over.map((o) => o.name));
    return {
      title: "Menu food cost",
      answer,
      figures: [...items]
        .sort((a, b) => (b.foodCostBp ?? -1) - (a.foodCostBp ?? -1))
        .map((i) => ({ label: i.name, value: `${i.foodCostBp === null ? "–" : formatBps(i.foodCostBp)} (${fmt(i.portionCents)} of ${fmt(i.price)})`, tone: overNames.has(i.name) ? ("bad" as const) : undefined })),
      method: "Cost per portion = the recipe's ingredients at today's item costs (prep recipes costed the same way) ÷ portions. Food cost % = cost per portion ÷ menu price.",
      sources: [{ label: "Recipes", href: `/inventory/recipes?entity=${scope.entityIds[0]}` }],
    };
  },
};

export const ordersTool: Tool = {
  name: "purchase_orders",
  title: "Open purchase orders",
  description: "Purchase orders not yet received: drafts not sent, orders sent and waiting, and any past their expected date.",
  examples: ["what orders are coming", "any late deliveries"],
  params: [],
  async run({ scope, today }) {
    const not = oneCompany(scope, "purchase orders");
    if (not) return not;
    const fmt = money$(scope);
    const rows = await db.purchaseOrder.findMany({
      where: { entityId: scope.entityIds[0], status: { in: ["DRAFT", "SENT", "PARTIAL"] } },
      orderBy: { number: "asc" },
      select: { id: true, number: true, status: true, expectedDate: true, contact: { select: { name: true } }, location: { select: { name: true } }, lines: { select: { quantityMilli: true, unitCost: true } } },
    });
    const orders = rows.map((o) => ({
      id: o.id,
      number: formatPoNumber(o.number),
      vendor: o.contact.name,
      shop: o.location?.name ?? "Company",
      status: o.status as "DRAFT" | "SENT" | "PARTIAL",
      expected: o.expectedDate ? o.expectedDate.toISOString().slice(0, 10) : null,
      total: poTotal(o.lines),
    }));
    const s = ordersSummary(orders, todayText(today));
    const late = new Set(s.late.map((o) => o.number));
    return {
      title: "Open purchase orders",
      answer: ordersAnswer(s, fmt),
      figures: orders.map((o) => ({
        label: `${o.number} · ${o.vendor} → ${o.shop}`,
        value: `${fmt(o.total)}, ${o.status === "DRAFT" ? "draft" : o.status === "PARTIAL" ? `partly received${o.expected ? `, expected ${o.expected}` : ""}` : `sent${o.expected ? `, expected ${o.expected}` : ""}`}`,
        href: `/purchasing/${o.id}`,
        tone: late.has(o.number) ? ("bad" as const) : undefined,
      })),
      method: "Orders still Draft or Sent. Late = sent with an expected date before today.",
      sources: [{ label: "Purchasing", href: `/purchasing?entity=${scope.entityIds[0]}` }],
    };
  },
};

export const documentsTool: Tool = {
  name: "expiring_documents",
  title: "Expiring documents",
  description: "Insurance certificates, licenses, permits and contracts that have expired or expire soon.",
  examples: ["is any insurance expiring", "which licenses need renewing"],
  params: [],
  async run({ today, organizationId }) {
    const docs = await db.document.findMany({
      where: { organizationId, expiresOn: { not: null } },
      orderBy: { expiresOn: "asc" },
      select: { id: true, title: true, kind: true, expiresOn: true, contact: { select: { name: true } }, entity: { select: { name: true } } },
    });
    const dated = docs.map((d) => ({ id: d.id, title: d.title, kind: d.kind, expiresOn: d.expiresOn!.toISOString().slice(0, 10), with: d.contact?.name ?? d.entity?.name ?? "organization" }));
    const soon = documentFindings(dated, todayText(today));
    const next = dated.filter((d) => d.expiresOn >= todayText(today)).slice(0, 3);
    return {
      title: "Expiring documents",
      answer:
        soon.length > 0
          ? `${soon.length} document${soon.length === 1 ? " needs" : "s need"} renewing: ${soon.map((f) => f.title).join("; ")}.`
          : dated.length === 0
            ? "No documents have an expiry date yet. Add insurance certificates, licenses and permits on Documents with their expiry dates."
            : `Nothing expires in the next 30 days.${next[0] ? ` The next is ${next[0].title} on ${next[0].expiresOn}.` : ""}`,
      figures: dated
        .filter((d) => soon.some((f) => f.source.kind === "documents" && f.source.id === d.id) || next.includes(d))
        .map((d) => ({
          label: `${d.title} (${documentKinds[d.kind as keyof typeof documentKinds] ?? d.kind})`,
          value: d.expiresOn,
          href: `/documents/${d.id}/file`,
          tone: d.expiresOn < todayText(today) ? ("bad" as const) : soon.some((f) => f.source.kind === "documents" && f.source.id === d.id) ? ("warn" as const) : undefined,
        })),
      method: "Documents with an expiry date; expired or expiring within 30 days count as needing renewal.",
      sources: [{ label: "Documents", href: "/documents" }],
    };
  },
};

export const vendor1099Tool: Tool = {
  name: "vendor_1099",
  title: "1099 list",
  description: "Vendors paid for services in a year by cash, check or bank transfer, and which need a Form 1099-NEC.",
  examples: ["who needs a 1099 this year", "1099s for 2025"],
  params: [{ name: "period", label: "Year", placeholder: "this year, last year, 2025" }],
  async run({ today, organizationId, scope }, input) {
    const fmt = money$(scope);
    const asked = input.period?.trim() ? parsePeriod(input.period, today) : null;
    if (asked && isInputError(asked)) return asked;
    const year = asked ? Number(asked.to.slice(0, 4)) : today.getUTCFullYear();
    const rows = vendor1099s(await vendorPayments(organizationId, year), year);
    const needed = rows.filter((r) => r.needs1099);
    const threshold = necThreshold(year);
    const noW9 = needed.filter((r) => !r.w9OnFile);
    return {
      title: `1099 list, ${year}`,
      answer:
        needed.length === 0
          ? `No vendor marked for 1099s was paid ${fmt(threshold.amount)} or more by cash, check or bank transfer in ${year}.`
          : `${needed.length} vendor${needed.length === 1 ? " needs" : "s need"} a 1099-NEC for ${year}: ${needed.map((r) => `${r.name} (${fmt(r.reportable)})`).join(", ")}.${noW9.length ? ` No W-9 on file yet for ${noW9.map((r) => r.name).join(", ")}.` : ""}`,
      figures: rows.slice(0, 10).map((r) => ({ label: r.name, value: `${fmt(r.reportable)}${r.is1099 ? "" : " (not marked 1099)"}`, href: `/customers/${r.contactId}`, tone: r.needs1099 && !r.w9OnFile ? ("warn" as const) : undefined })),
      method: `Bill payments in ${year} per vendor, less those paid by credit card (card companies report those). A 1099-NEC is needed when the vendor is marked 1099 and was paid ${fmt(threshold.amount)} or more.`,
      sources: [{ label: `1099 list, ${year}`, href: `/customers/1099?year=${year}` }],
      notes: threshold.checked ? ["Forms are due to vendors and the IRS by January 31."] : [`The ${year} threshold isn't confirmed yet; the latest known figure is used.`],
    };
  },
};

export const loansTool: Tool = {
  name: "loans",
  title: "Loans",
  description: "Every loan of the company: what is still owed by its schedule, the next payment and its date, and payments past due that aren't recorded.",
  examples: ["how much do we owe on loans", "when is the next loan payment"],
  params: [],
  async run({ scope, today, organizationId }) {
    const not = oneCompany(scope, "loans");
    if (not) return not;
    const fmt = money$(scope);
    const entityId = scope.entityIds[0];
    const list = (await loanList(organizationId, entityId, todayText(today))).filter((l) => !l.loan.archivedAt);
    const lines = (await creditLineList(organizationId, entityId)).filter((l) => !l.line.archivedAt);
    const lineFigures = lines.map((l) => ({ label: `${l.line.name} (line of credit)`, value: fmt(l.owed), detail: `Limit ${fmt(l.line.creditLimit)}`, tone: undefined as "bad" | undefined, href: `/loans/credit/${l.line.id}` }));
    const lineText = lines.length ? ` Lines of credit: ${fmt(lines.reduce((t, l) => t + l.owed, 0n))} owed of ${fmt(lines.reduce((t, l) => t + l.line.creditLimit, 0n))} in limits.` : "";
    if (list.length === 0 && lines.length > 0) {
      return { title: "Loans", answer: `No term loans are set up.${lineText}`, figures: lineFigures, method: "What's owed on a line = the balance when tracking started plus draws and interest added, less repayments.", sources: [{ label: "Loans", href: `/loans?entity=${entityId}` }] };
    }
    if (list.length === 0) {
      return { title: "Loans", answer: "No loans are set up for this company. Add one on the Loans page.", figures: [], method: "", sources: [{ label: "Loans", href: `/loans?entity=${entityId}` }] };
    }
    const owed = list.reduce((t, l) => t + l.owed, 0n);
    const late = list.filter((l) => l.late > 0);
    const soonest = list.filter((l) => l.next).sort((a, b) => a.next!.date.localeCompare(b.next!.date))[0];
    const answer =
      `${list.length === 1 ? "One loan" : `${list.length} loans`}, ${fmt(owed)} still owed by the schedule.` +
      (soonest ? ` Next payment: ${fmt(soonest.next!.payment)} on ${soonest.next!.date} (${soonest.loan.name}).` : "") +
      (late.length > 0 ? ` ${late.map((l) => `${l.loan.name} has ${l.late} past due and not recorded`).join("; ")}.` : "") +
      lineText;
    return {
      title: "Loans",
      answer,
      figures: list.map((l) => ({
        label: l.loan.name,
        value: fmt(l.owed),
        detail: l.next ? `Next ${fmt(l.next.payment)} on ${l.next.date}${l.late > 0 ? `, ${l.late} past due` : ""}` : "Paid off",
        tone: l.late > 0 ? ("bad" as const) : undefined,
        href: `/loans/${l.loan.id}`,
      })).concat(lineFigures),
      method: "Each loan's schedule from its amount, rate and term; still owed = the amount less the principal of every payment recorded or matched on the loan's page.",
      sources: [{ label: "Loans", href: `/loans?entity=${entityId}` }],
      notes: ["Past due means the schedule's date has passed and no payment is recorded or matched on the loan's page: it may be paid but not matched yet."],
    };
  },
};

export const salesTaxTool: Tool = {
  name: "sales_tax",
  title: "Sales tax",
  description: "Sales tax collected per shop against each shop's rate, the next return and when it is due, and what is owed per the books.",
  examples: ["when is the sales tax due", "how much sales tax do we owe"],
  params: [],
  async run({ scope, today, organizationId }) {
    const not = oneCompany(scope, "sales tax");
    if (not) return not;
    const fmt = money$(scope);
    const entityId = scope.entityIds[0];
    const pages = await loadSalesTaxReturns(organizationId, entityId, todayText(today));
    const sources = [{ label: "Sales tax", href: `/sales-tax?entity=${entityId}` }];
    if (pages.length === 0) return { title: "Sales tax", answer: "Sales tax isn't set up for this company yet (Finance → Sales tax).", figures: [], method: "", sources };
    const several = pages.length > 1;
    const answers: string[] = [];
    const figures: ToolFigure[] = [];
    const owedAccounts = new Map<string, bigint>();
    for (const data of pages) {
      const name = several ? `${data.settings.name}: ` : "";
      const next = data.next;
      const late = data.periods.filter((r) => r.status.kind === "late");
      owedAccounts.set(data.settings.taxAccountId, data.owed);
      answers.push(
        !next
          ? `${name}every finished period is filed.`
          : `${name}the next return is ${next.period.label}: ${fmt(next.collected)} collected, ` +
              (next.status.kind === "late" ? `late (it was due ${next.status.due}).` : "due" in next.status ? `due ${next.status.due}.` : "") +
              (late.length > 1 ? ` ${late.length} returns are late.` : ""),
      );
      if (several) sources.push({ label: data.settings.name, href: `/sales-tax?entity=${entityId}&return=${data.settings.id}` });
      for (const s of next?.shops ?? []) {
        const share = effectiveRate(s.figures.collected, s.figures.netSales);
        const off = s.figures.check === "low" || s.figures.check === "high";
        figures.push({
          label: several ? `${s.name} (${data.settings.name})` : s.name,
          value: fmt(s.figures.collected),
          detail: `${fmt(s.figures.netSales)} net sales at ${s.figures.rateText}${share === null ? "" : `, collected ${formatTaxRate(share)}`}${off ? ": doesn't match the rate" : ""}`,
          tone: off ? ("warn" as const) : undefined,
        });
      }
    }
    const owed = [...owedAccounts.values()].reduce((t, x) => t + x, 0n);
    const capital = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
    const answer = `${answers.map(capital).join(" ")} ${fmt(owed)} is owed per the books.`;
    if (figures.length === 0) figures.push({ label: "Owed per the books", value: fmt(owed) });
    const onlyNext = !several ? pages[0].next : null;
    return {
      title: onlyNext ? `Sales tax, ${onlyNext.period.label}` : "Sales tax",
      answer,
      figures,
      method: "Tax collected = the sales tax account's credits on entries with a sales line, per shop. By the rate = each shop's net sales × its rate on each day. A difference over 2% (at least $5) is pointed out.",
      sources,
    };
  },
};

export const assetsTool: Tool = {
  name: "fixed_assets",
  title: "Fixed assets",
  description: "Equipment and other fixed assets: what they cost, what they are worth on the books, monthly depreciation, and months of depreciation not recorded yet.",
  examples: ["what is our equipment worth", "is depreciation up to date"],
  params: [],
  async run({ scope, today, organizationId }) {
    const not = oneCompany(scope, "fixed assets");
    if (not) return not;
    const fmt = money$(scope);
    const entityId = scope.entityIds[0];
    const data = await loadAssets(organizationId, entityId, todayText(today));
    const sources = [{ label: "Fixed assets", href: `/assets?entity=${entityId}` }];
    const inUse = (data?.rows ?? []).filter((r) => !r.asset.disposedOn);
    if (!data || inUse.length === 0) return { title: "Fixed assets", answer: "No fixed assets are set up for this company yet (Finance → Fixed assets).", figures: [], method: "", sources };
    const cost = inUse.reduce((t, r) => t + r.asset.cost, 0n);
    const worth = inUse.reduce((t, r) => t + r.bookValue, 0n);
    const monthly = inUse.reduce((t, r) => t + usualMonthly(r.terms), 0n);
    const behind = data.next ? ` Depreciation isn\u2019t recorded from ${monthLabel(data.next)} (${data.behind} month${data.behind === 1 ? "" : "s"}).` : " Depreciation is recorded through last month.";
    return {
      title: "Fixed assets",
      answer: `${inUse.length} asset${inUse.length === 1 ? "" : "s"} in use cost ${fmt(cost)} and are worth ${fmt(worth)} on the books; depreciation is about ${fmt(monthly)} a month.${behind}`,
      figures: inUse.map((r) => ({ label: r.asset.name, value: fmt(r.bookValue), detail: `cost ${fmt(r.asset.cost)}, ${fmt(usualMonthly(r.terms))} a month`, href: `/assets/${r.asset.id}`, tone: undefined })),
      method: "Straight line (cost less salvage shared over the useful life by month) or declining balance, as set on each asset. Worth on the books = cost less depreciation taken before tracking and every month recorded.",
      sources,
    };
  },
};

export const expenseReviewTool: Tool = {
  name: "expense_review",
  title: "Expenses to review",
  description: "Bank and card lines waiting in the review queue, with suggested accounts, flags (duplicates, transfers, possible personal charges) and how many are ready to approve. It never records anything: approving happens in the review queue.",
  examples: ["log my December card expenses", "what's waiting in the review queue"],
  params: [{ name: "period", label: "Period", placeholder: "December, last month, or blank for everything waiting" }],
  async run({ today, organizationId, scope }, input) {
    const fmt = money$(scope);
    const asked = input.period?.trim() ? parsePeriod(input.period, today) : null;
    if (asked && isInputError(asked)) return asked;
    const from = asked?.from ?? "2000-01-01";
    const to = asked?.to ?? "2999-12-31";
    const companies = await queueSummary(organizationId, scope.entityIds, from, to);
    const lines = companies.flatMap((c) => c.lines.map((l) => ({ ...l, card: isCardAccount(c.accounts.find((a) => a.id === l.accountId)?.code ?? "") })));
    const when = asked ? ` from ${asked.label}` : "";
    const first = companies[0]?.entityId;
    const oneMonth: Record<string, string> = asked && asked.from.slice(0, 7) === asked.to.slice(0, 7) ? { month: asked.from.slice(0, 7) } : {};
    const link = `/bookkeeping/review?${new URLSearchParams({ ...(first ? { entity: first } : {}), ...oneMonth } as Record<string, string>)}`;
    const sources = [{ label: "Open the review queue", href: link }];
    if (lines.length === 0) {
      return { title: "Expenses to review", answer: `Nothing is waiting in the review queue${when}. Add a bank or card statement there and Augustan will suggest an account for each line.`, figures: [], method: "Counts lines imported into the review queue and not yet approved or ignored.", sources };
    }
    const spent = (ls: typeof lines) => ls.reduce((t, l) => t + (l.amount < 0n ? -l.amount : 0n), 0n);
    const card = lines.filter((l) => l.card);
    const bank = lines.filter((l) => !l.card);
    const ready = lines.filter((l) => approvableInBulk(l.suggestion));
    const byRule = lines.filter((l) => l.suggestion.source === "rule");
    const count = (k: string) => lines.filter((l) => l.suggestion.flags.some((f) => f.kind === k)).length;
    const doubtful = count("duplicate") + count("in_books");
    const parts = [
      card.length ? `${card.length} card line${card.length === 1 ? "" : "s"}${spent(card) > 0n ? ` (${fmt(spent(card))} spent)` : ""}` : "",
      bank.length ? `${bank.length} bank line${bank.length === 1 ? "" : "s"}${spent(bank) > 0n ? ` (${fmt(spent(bank))} out)` : ""}` : "",
    ].filter(Boolean);
    return {
      title: "Expenses to review",
      answer: `${parts.join(" and ")} wait for review${when}. ${ready.length} are ready for Approve all (${byRule.length} by your saved rules). Open the review queue to check and approve them: nothing is recorded until you do.`,
      figures: [
        { label: "Ready to approve", value: String(ready.length), href: link },
        { label: "Suggested by your rules", value: String(byRule.length) },
        { label: "Possible duplicates or already in the books", value: String(doubtful), tone: doubtful ? ("warn" as const) : undefined },
        { label: "Transfers between your accounts", value: String(count("transfer")) },
        { label: "Possibly personal", value: String(count("personal")), tone: count("personal") ? ("warn" as const) : undefined },
        { label: "No suggestion yet", value: String(lines.filter((l) => !l.suggestion.accountId).length) },
      ],
      method: "Each waiting line gets a suggestion: your saved rules first, then transfers between your own accounts, then AI suggestions (when AI mode is on and was asked), then the built-in guesses. Duplicates, lines already in the books and possible personal charges are flagged and left out of Approve all.",
      sources,
      notes: ["Ask Augustan only reads the queue: approving or ignoring lines happens in the review queue."],
    };
  },
};

export const businessTools = [dailySalesTool, billsTool, cashForecastTool, loansTool, salesTaxTool, assetsTool, expenseReviewTool, laborTool, menuCostTool, ordersTool, documentsTool, vendor1099Tool];

