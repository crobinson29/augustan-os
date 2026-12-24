import { recordAudit } from "@/lib/audit";
import { toCsv } from "@/lib/csv";
import { db } from "@/lib/db";
import { money, toDecimalString } from "@/lib/money";
import { requireMember } from "@/lib/session";
import { effectiveRate, formatTaxRate } from "@/modules/finance/sales-tax";
import { salesTaxCsvRows } from "@/modules/finance/sales-tax-data";

/** One sales tax period per shop as a CSV, for filling in the return: ?entity=&return=&period=<first day>. Audited. */
export async function GET(request: Request) {
  const { organization, user } = await requireMember();
  const url = new URL(request.url);
  const entityId = url.searchParams.get("entity") ?? "";
  const period = url.searchParams.get("period") ?? "";
  const today = new Date().toISOString().slice(0, 10);
  const returnId = url.searchParams.get("return") || null;
  const found = /^\d{4}-\d{2}-\d{2}$/.test(period) ? await salesTaxCsvRows(organization.id, entityId, returnId, period, today) : null;
  if (!found) return new Response("Not found", { status: 404 });
  const { page, row } = found;
  const amount = (c: bigint | null) => (c === null ? "" : toDecimalString(money(c, page.entity.currency)));
  const rows: (string | number)[][] = [
    ["Company", "Period", "From", "To", "Shop", "Net sales", "Rate", "Tax by the rate", "Tax collected", "Collected as % of sales"],
    ...row.shops.map((s) => {
      const share = effectiveRate(s.figures.collected, s.figures.netSales);
      return [page.entity.name, row.period.label, row.period.start, row.period.end, s.name, amount(s.figures.netSales), s.figures.rateText, amount(s.figures.expected), amount(s.figures.collected), share === null ? "" : formatTaxRate(share)];
    }),
  ];
  if (row.unassigned !== 0n) rows.push([page.entity.name, row.period.label, row.period.start, row.period.end, "Not at a shop", "", "", "", amount(row.unassigned), ""]);
  rows.push([page.entity.name, row.period.label, row.period.start, row.period.end, "Total", amount(row.netSales), "", amount(row.expected === null ? null : row.expected + row.unassigned), amount(row.collected), ""]);
  await recordAudit(db, {
    organizationId: organization.id,
    actorId: user.id,
    action: "export",
    objectType: "SalesTaxPeriod",
    objectId: page.entity.id,
    after: { return: page.settings?.id ?? null, period: row.period.start },
  });
  const title = page.returns.length > 1 && page.settings ? `${page.settings.name} ${row.period.label}`.replace(/["\\\r\n]/g, "") : `Sales tax ${row.period.label}`;
  return new Response(`\uFEFF${toCsv(rows)}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${title.replace(/[^\x20-\x7e]/g, "_")}.csv"; filename*=UTF-8''${encodeURIComponent(title)}.csv`,
      "Cache-Control": "private, no-store",
    },
  });
}
