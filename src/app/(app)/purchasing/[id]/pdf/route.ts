import { requireMember } from "@/lib/session";
import { loadOrderPdf } from "@/modules/purchasing/po-email-data";

/** The purchase order as a PDF, for members of its organization only. */
export async function GET(_request: Request, ctx: RouteContext<"/purchasing/[id]/pdf">) {
  const { organization } = await requireMember();
  const { id } = await ctx.params;
  const loaded = await loadOrderPdf(organization.id, id);
  if (!loaded) return new Response("Not found", { status: 404 });
  return new Response(loaded.bytes.buffer as ArrayBuffer, {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${loaded.filename}"`, "Cache-Control": "private, no-store" },
  });
}
