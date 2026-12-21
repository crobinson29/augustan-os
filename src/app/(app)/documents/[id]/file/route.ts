import { db } from "@/lib/db";
import { requireMember } from "@/lib/session";
import { safeFileName } from "@/modules/documents/documents";

const extensions: Record<string, string> = {
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/heic": "heic",
};
const shownInline = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp"]);

/**
 * One document's file, for members of its organization: shown in the browser (PDFs and
 * photos) or downloaded with ?download=1. Served with no type sniffing, and photos with a
 * sandbox policy, so a file can never run as a page of the app. PDFs (checked by their first
 * bytes on upload) skip the sandbox: Chrome refuses to show a PDF inside one.
 */
export async function GET(request: Request, ctx: RouteContext<"/documents/[id]/file">) {
  const { organization } = await requireMember();
  const { id } = await ctx.params;
  const doc = await db.document.findFirst({
    where: { id, organizationId: organization.id },
    select: { title: true, fileName: true, mimeType: true, file: { select: { data: true } } },
  });
  if (!doc?.file) return new Response("Not found", { status: 404 });
  const ext = extensions[doc.mimeType];
  if (!ext) return new Response("Not found", { status: 404 });
  const download = new URL(request.url).searchParams.get("download") === "1" || !shownInline.has(doc.mimeType);
  const name = safeFileName(doc.title || doc.fileName, ext);
  return new Response(new Uint8Array(doc.file.data), {
    headers: {
      "Content-Type": doc.mimeType,
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${name}"`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": doc.mimeType === "application/pdf" ? "default-src 'none'; object-src 'self'; frame-ancestors 'self'" : "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
      "Cache-Control": "private, no-store",
    },
  });
}
