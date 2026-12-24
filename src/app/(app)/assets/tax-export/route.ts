import { recordAudit } from "@/lib/audit";
import { toCsv } from "@/lib/csv";
import { db } from "@/lib/db";
import { money, toDecimalString } from "@/lib/money";
import { requireMember } from "@/lib/session";
import { taxYearSummary } from "@/modules/finance/macrs";
import { taxAssets } from "@/modules/finance/asset-data";

/** A tax year's MACRS depreciation per asset as a CSV: ?entity=&year=. Members and above; audited. */
export async function GET(request: Request) {
  const { organization, user } = await requireMember();
  const url = new URL(request.url);
  const entityId = url.searchParams.get("entity") ?? "";
  const yearText = url.searchParams.get("year") ?? "";
  const entity = await db.entity.findFirst({ where: { id: entityId, organizationId: organization.id }, select: { id: true, name: true, currency: true } });
  if (!entity || !/^\d{4}$/.test(yearText)) return new Response("Not found", { status: 404 });
  const year = Number(yearText);
  const s = taxYearSummary(await taxAssets(organization.id, entity.id), year);
  const amount = (c: bigint) => toDecimalString(money(c, entity.currency));
  const rows: (string | number)[][] = [
    ["Company", "Tax year", "Asset", "MACRS class (years)", "Placed in service", "Rate", "Section 179", "Bonus", "MACRS", "Total", "Tax basis left"],
    ...s.assets.map((a) => [entity.name, year, a.name, a.cls, a.inService, a.year.rateText, amount(a.year.section179), amount(a.year.bonus), amount(a.year.macrs), amount(a.year.total), amount(a.year.left)]),
    [entity.name, year, "Total", "", "", "", amount(s.section179), amount(s.bonus), amount(s.total - s.section179 - s.bonus), amount(s.total), ""],
  ];
  await recordAudit(db, { organizationId: organization.id, actorId: user.id, action: "export", objectType: "TaxDepreciation", objectId: entity.id, after: { year, assets: s.assets.length } });
  return new Response(`\uFEFF${toCsv(rows)}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="Tax depreciation ${year}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
