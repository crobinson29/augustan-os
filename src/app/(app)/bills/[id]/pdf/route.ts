import { invoicePdfResponse } from "@/app/(app)/invoices/pdf-response";

export async function GET(_request: Request, ctx: RouteContext<"/bills/[id]/pdf">) {
  const { id } = await ctx.params;
  return invoicePdfResponse("BILL", id);
}
