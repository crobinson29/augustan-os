import { recordAudit } from "@/lib/audit";
import { toCsv } from "@/lib/csv";
import { db } from "@/lib/db";
import { requireMember } from "@/lib/session";
import { vendorPayments } from "@/modules/operations/vendor-data";
import { vendor1099Csv, vendor1099s } from "@/modules/operations/vendors";

/** The vendors needing a 1099 for ?year= as CSV (amounts in dollars). Audited. */
export async function GET(request: Request) {
  const { organization, user } = await requireMember();
  const year = Number(new URL(request.url).searchParams.get("year"));
  if (!Number.isInteger(year) || year < 2000 || year > new Date().getUTCFullYear()) return new Response("Not found", { status: 404 });
  const rows = vendor1099s(await vendorPayments(organization.id, year), year);
  const dollars = (cents: bigint) => `${cents < 0n ? "-" : ""}${(cents < 0n ? -cents : cents) / 100n}.${String((cents < 0n ? -cents : cents) % 100n).padStart(2, "0")}`;
  const csv = toCsv(vendor1099Csv(rows, year, dollars));
  await recordAudit(db, {
    organizationId: organization.id,
    actorId: user.id,
    action: "export",
    objectType: "Vendor1099List",
    objectId: organization.id,
    after: { year, vendors: rows.filter((r) => r.needs1099).length },
  });
  return new Response(`\uFEFF${csv}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="1099 list ${year}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
