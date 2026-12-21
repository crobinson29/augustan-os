import { recordAudit } from "@/lib/audit";
import { toCsv } from "@/lib/csv";
import { db } from "@/lib/db";
import { requireMember } from "@/lib/session";
import { completenessLines } from "@/modules/finance/completeness";
import { loadCompleteness } from "@/modules/finance/completeness-data";
import { loadScope, readPeriod } from "@/modules/finance/report-data";
import { exportCsvRows, exportPdf } from "@/modules/finance/report-export";
import { balanceSheetTable, budgetTable, cashFlowTable, exportReports, profitAndLossTable, type ExportReport } from "@/modules/finance/report-export-data";
import { quickPeriods } from "@/modules/finance/reports";

/**
 * A report tab as a download: ?report=pl|bs|cf|budget&format=csv|pdf with the page's own
 * entity, from, to (and shop for the budget). The data completeness badge is at the top.
 * Audited as "export".
 */
export async function GET(request: Request) {
  const { organization, user } = await requireMember();
  const params = new URL(request.url).searchParams;
  const report = params.get("report") as ExportReport;
  const format = params.get("format");
  if (!(report in exportReports) || (format !== "csv" && format !== "pdf")) return new Response("Not found", { status: 404 });
  const scope = await loadScope(organization.id, params.get("entity") ?? "");
  if (!scope || scope.problem) return new Response(scope?.problem ?? "No companies yet.", { status: 400 });

  const today = new Date();
  const todayText = today.toISOString().slice(0, 10);
  const { from, to } =
    report === "bs"
      ? (() => {
          const { to: on } = readPeriod(params.get("to") ?? "", params.get("to") ?? "", { from: todayText, to: todayText });
          // The balance sheet is checked for the month it falls in.
          return { from: `${on.slice(0, 7)}-01`, to: on };
        })()
      : readPeriod(params.get("from") ?? "", params.get("to") ?? "", quickPeriods(today)[1]);

  const [table, completeness] = await Promise.all([
    report === "pl"
      ? profitAndLossTable(scope, from, to)
      : report === "bs"
        ? balanceSheetTable(scope, to)
        : report === "cf"
          ? cashFlowTable(scope, from, to)
          : budgetTable(scope, from, to, params.get("shop") ?? ""),
    loadCompleteness(scope, from, to, today),
  ]);
  const badge = completenessLines(completeness);

  await recordAudit(db, {
    organizationId: organization.id,
    actorId: user.id,
    action: "export",
    objectType: "Report",
    objectId: scope.entityIds[0],
    after: { report, format, entity: scope.key, from, to, incomplete: completeness.missing.length > 0 },
  });
  const name = `${exportReports[report]} ${report === "bs" ? to : `${from} to ${to}`}`;
  if (format === "csv") {
    return new Response(`\uFEFF${toCsv(exportCsvRows(table, badge))}`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${name}.csv"`,
        "Cache-Control": "private, no-store",
      },
    });
  }
  return new Response(new Uint8Array(exportPdf(table, badge)), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${name}.pdf"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
