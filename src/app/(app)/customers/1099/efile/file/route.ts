import { recordAudit } from "@/lib/audit";
import { toCsv } from "@/lib/csv";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { hasBlocker, irisRows, payerProblems, templateProblems } from "@/modules/operations/iris-1099";
import { loadEfile } from "@/modules/operations/iris-data";

/**
 * The 1099-NEC upload file for the IRIS portal: the pasted template's headers, then one row per vendor
 * ready to file, tax IDs in full. Admins and owners only; audited (counts only).
 */
export async function GET(request: Request) {
  const { organization, user } = await requireRole("ADMIN");
  const params = new URL(request.url).searchParams;
  const year = Number(params.get("year"));
  if (!Number.isInteger(year) || year < 2000 || year > new Date().getUTCFullYear()) return new Response("Not found", { status: 404 });
  const data = await loadEfile(organization.id, params.get("entity") ?? "", year);
  if (!data) return new Response("Not found", { status: 404 });
  if (hasBlocker(payerProblems(data.payer)) || hasBlocker(templateProblems(data.plan))) {
    return new Response("Fix what the e-file page lists first.", { status: 409 });
  }
  const rows = irisRows(data.plan, data.payer, data.recipients, { year, dashes: data.template?.dashes ?? false });
  // The portal wants the template exactly, so no byte-order mark.
  const csv = toCsv(rows);
  await recordAudit(db, {
    organizationId: organization.id,
    actorId: user.id,
    action: "export",
    objectType: "Iris1099File",
    objectId: data.entity.id,
    after: { year, forms: rows.length - 1, taxIds: rows.length - 1 },
  });
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="1099-NEC ${year} IRIS upload.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
