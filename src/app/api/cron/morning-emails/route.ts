import { timingSafeEqual } from "node:crypto";
import { currentMaintenance } from "@/lib/maintenance-data";
import { sendMorningEmails } from "@/modules/notifications/digest-data";

/**
 * The morning emails people chose on Settings → Email (Daily flash; documents to renew on Mondays).
 * Vercel's scheduler (vercel.json "crons", an hour after the POS sales fetch) calls this with
 * "Authorization: Bearer <CRON_SECRET>"; anything else gets 401. Safe to call twice: nobody gets
 * the same email twice.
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
  if ((await currentMaintenance()) === "updating") return Response.json({ skipped: "The site is updating." });
  return Response.json({ ok: true, results: await sendMorningEmails() });
}
