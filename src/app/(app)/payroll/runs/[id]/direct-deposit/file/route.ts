import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { DirectDepositError, liveDepositFileText, testDepositFile } from "@/modules/payroll/direct-deposit-data";
import { canSeePayroll } from "../../../../shared";

/**
 * Direct deposit file downloads.
 *  - No ?file: a TEST file (account numbers zeroed, TEST-DO-NOT-UPLOAD) for admins and owners.
 *  - ?file=<id>: a saved REAL file, owners only.
 * Real files are only ever made by the createDepositFileAction server action; this route never makes one.
 * Each download is audited as an export.
 */
export async function GET(request: Request, ctx: RouteContext<"/payroll/runs/[id]/direct-deposit/file">) {
  const { organization, role, user } = await requireMember();
  if (!canSeePayroll(role)) return new Response("Only admins and owners can see payroll.", { status: 403 });
  const { id } = await ctx.params;
  const fileId = new URL(request.url).searchParams.get("file");
  const headers = (filename: string) => ({
    "Content-Type": "text/plain; charset=us-ascii",
    "Content-Disposition": `attachment; filename="${filename.replace(/[^\w.-]+/g, "")}"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  try {
    if (fileId) {
      if (!hasRole(role, "OWNER")) return new Response("Only owners can download real direct deposit files.", { status: 403 });
      const file = await liveDepositFileText({ organizationId: organization.id, actorId: user.id, runId: id, fileId });
      if (!file) return new Response("Not found", { status: 404 });
      return new Response(file.text, { headers: headers(file.filename) });
    }
    const file = await testDepositFile({ organizationId: organization.id, actorId: user.id, runId: id });
    return new Response(file.text, { headers: headers(file.filename) });
  } catch (e) {
    if (e instanceof DirectDepositError) return new Response(e.message, { status: 400 });
    throw e;
  }
}
