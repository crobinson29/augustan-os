import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { testVendorFile, VendorAchError, vendorFileText } from "@/modules/operations/vendor-ach-data";

/**
 * Vendor ACH file downloads.
 *  - ?entity=&payments=: a TEST file (account numbers zeroed, TEST-DO-NOT-UPLOAD), admins and owners.
 *  - ?file=<id>: a saved REAL file, owners only.
 * Real files are only ever made by createVendorFileAction; this route never makes one. Each download is audited.
 */
export async function GET(request: Request) {
  const { organization, role, user } = await requireMember();
  if (!hasRole(role, "ADMIN")) return new Response("Only admins and owners can download ACH files.", { status: 403 });
  const params = new URL(request.url).searchParams;
  const headers = (filename: string) => ({
    "Content-Type": "text/plain; charset=us-ascii",
    "Content-Disposition": `attachment; filename="${filename.replace(/[^\w.-]+/g, "")}"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  try {
    const fileId = params.get("file");
    if (fileId) {
      if (!hasRole(role, "OWNER")) return new Response("Only owners can download real ACH files.", { status: 403 });
      const file = await vendorFileText({ organizationId: organization.id, actorId: user.id, fileId });
      if (!file) return new Response("Not found", { status: 404 });
      return new Response(file.text, { headers: headers(file.filename) });
    }
    const paymentIds = (params.get("payments") ?? "").split(",").filter(Boolean).slice(0, 500);
    const file = await testVendorFile({ organizationId: organization.id, actorId: user.id, entityId: params.get("entity") ?? "", paymentIds });
    return new Response(file.text, { headers: headers(file.filename) });
  } catch (e) {
    if (e instanceof VendorAchError) return new Response(e.message, { status: 400 });
    throw e;
  }
}
