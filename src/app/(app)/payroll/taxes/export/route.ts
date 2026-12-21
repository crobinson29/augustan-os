import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { employeeSsns } from "@/lib/sensitive-data";
import { requireMember } from "@/lib/session";
import { loadTaxYear, taxFigures } from "@/modules/payroll/tax-export-data";
import { depositsCsv, form940Csv, form941Csv, stateCsv, TAX_FILES, w2Csv, type TaxFile } from "@/modules/payroll/tax-files";
import { canSeePayroll, payrollCompany } from "../../shared";

/**
 * The tax export as CSV: ?entity=&year=&quarter=&file=deposits|941|940|state|w2.
 * Admins and owners only. Each download is audited, since the files hold everyone's pay.
 */
export async function GET(request: Request) {
  const { organization, role, user } = await requireMember();
  if (!canSeePayroll(role)) return new Response("Only admins and owners can export payroll taxes.", { status: 403 });
  const params = new URL(request.url).searchParams;
  const { entity } = await payrollCompany(organization.id, params.get("entity") ?? "");
  const year = Number(params.get("year"));
  const quarter = Number(params.get("quarter"));
  const name = params.get("file") as TaxFile;
  if (!entity || !TAX_FILES.includes(name) || !(year >= 2000 && year <= 2100) || !(quarter >= 1 && quarter <= 4)) {
    return new Response("Not found", { status: 404 });
  }
  const data = await loadTaxYear(entity.id, year);
  const f = taxFigures(data, quarter);
  // Only the W-2 file holds Social Security numbers.
  const ssns = name === "w2" ? await employeeSsns(organization.id, f.w2.map((w) => w.employeeId)) : null;
  const csv =
    name === "deposits"
      ? depositsCsv(year, quarter, f.deposits, data.employer)
      : name === "941"
        ? form941Csv(f.f941, data.employer, data.settings.depositSchedule)
        : name === "940"
          ? form940Csv(f.f940, data.employer)
          : name === "state"
            ? stateCsv(year, quarter, f.states, data.people, data.employer)
            : w2Csv(year, f.w2, data.people, data.employer, ssns ?? new Map());
  const fileName = name === "940" || name === "w2" ? `${name === "w2" ? "W-2" : "Form 940"} ${year}` : `${name === "941" ? "Form 941" : name === "state" ? "State payroll taxes" : "Federal deposits"} Q${quarter} ${year}`;
  await recordAudit(db, {
      organizationId: organization.id,
      actorId: user.id,
      action: "export",
      objectType: "PayrollTaxes",
      objectId: entity.id,
      after: { file: name, year, quarter, ...(ssns ? { socialSecurityNumbers: ssns.size } : {}) },
  });
  return new Response(`\uFEFF${csv}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
