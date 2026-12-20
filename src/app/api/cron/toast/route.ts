import { timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { syncSummary, syncToast } from "@/modules/finance/toast-sync";

/**
 * The nightly Toast fetch. Vercel's scheduler (vercel.json "crons") calls this address with
 * "Authorization: Bearer <CRON_SECRET>"; anything else gets 401. There's no signed-in person,
 * so it acts for the organization in TOAST_ORG only, recorded as done by its owner.
 */
export const maxDuration = 60;

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET ?? "";
  if (secret.length < 16) return false; // switched off until a long secret is set
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function GET(request: Request) {
  if (!authorized(request)) return new Response("Unauthorized", { status: 401 });
  const slug = (process.env.TOAST_ORG ?? "").trim();
  const org = slug ? await db.organization.findUnique({ where: { slug }, select: { id: true, slug: true } }) : null;
  if (!org) return Response.json({ ok: false, error: "TOAST_ORG doesn't name an organization." });
  const owner = await db.membership.findFirst({
    where: { organizationId: org.id, role: "OWNER" },
    orderBy: { createdAt: "asc" },
    select: { userId: true },
  });
  if (!owner) return Response.json({ ok: false, error: "The organization has no owner." });
  const entities = await db.entity.findMany({
    where: { organizationId: org.id, archivedAt: null, locations: { some: { toastGuid: { not: null }, archivedAt: null } } },
    select: { id: true },
  });
  const results: string[] = [];
  for (const e of entities) {
    const r = await syncToast({ organizationId: org.id, organizationSlug: org.slug, entityId: e.id, actorId: owner.userId });
    results.push(syncSummary(r));
  }
  return Response.json({ ok: true, results });
}
