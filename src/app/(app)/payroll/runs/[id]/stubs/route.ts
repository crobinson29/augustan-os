import { requireMember } from "@/lib/session";
import { payStubPdf } from "@/modules/payroll/pay-stub";
import { loadPayStubs } from "@/modules/payroll/pay-stub-data";
import { canSeePayroll } from "../../../shared";

/**
 * Pay stubs as a PDF: everyone in the run, or one paycheck with ?line=<id>. Admins and
 * owners only, like the rest of payroll.
 */
export async function GET(request: Request, ctx: RouteContext<"/payroll/runs/[id]/stubs">) {
  const { organization, role } = await requireMember();
  if (!canSeePayroll(role)) return new Response("Only admins and owners can see pay stubs.", { status: 403 });
  const { id } = await ctx.params;
  const line = new URL(request.url).searchParams.get("line") ?? undefined;
  const stubs = await loadPayStubs(organization.id, id, line);
  if (!stubs) return new Response("Not found", { status: 404 });
  const name = (stubs.length === 1 ? `Pay stub ${stubs[0].employee.name} ${stubs[0].payDate}` : `Pay stubs ${stubs[0]?.payDate ?? ""}`)
    .replace(/[^\w .-]+/g, "")
    .trim();
  return new Response(payStubPdf(stubs).buffer as ArrayBuffer, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${name || "pay stubs"}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
