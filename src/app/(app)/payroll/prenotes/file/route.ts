import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { DirectDepositError, prenoteFileText } from "@/modules/payroll/direct-deposit-data";

/** A saved prenote file (?id=<file>): real account numbers, so owners only. Audited as an export. */
export async function GET(request: Request) {
  const { organization, role, user } = await requireMember();
  if (!hasRole(role, "OWNER")) return new Response("Only owners can download bank files.", { status: 403 });
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
  try {
    const file = await prenoteFileText({ organizationId: organization.id, actorId: user.id, fileId: id });
    if (!file) return new Response("Not found", { status: 404 });
    return new Response(file.text, {
      headers: {
        "Content-Type": "text/plain; charset=us-ascii",
        "Content-Disposition": `attachment; filename="${file.filename.replace(/[^\w.-]+/g, "")}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof DirectDepositError) return new Response(e.message, { status: 400 });
    throw e;
  }
}
