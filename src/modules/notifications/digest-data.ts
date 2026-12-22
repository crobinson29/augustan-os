import "server-only";
import { db } from "@/lib/db";
import { emailConfigured, sendEmail } from "@/lib/email";
import { formatMoney } from "@/lib/money";
import { organizationHas } from "@/modules/billing/billing-data";
import { addDays } from "@/modules/finance/flash";
import { loadFlash } from "@/modules/finance/flash-data";
import { documentsEmail, documentsToRenew, flashEmail, flashHasSales, isMonday, type FlashCompany } from "./digests";

/**
 * The morning emails (nightly job /api/cron/morning-emails): yesterday's Daily flash to everyone
 * who ticked it, and on Mondays the documents to renew. Only to people still members of the
 * organization, only that organization's figures, and never twice for the same day (the outbox
 * row's kind holds the day and the person).
 */
export async function sendMorningEmails(now = new Date()): Promise<string[]> {
  if (!emailConfigured()) return ["Email isn't set up."];
  const today = now.toISOString().slice(0, 10);
  const yesterday = addDays(today, -1);
  const baseUrl = (process.env.BETTER_AUTH_URL ?? "").trim().replace(/\/+$/, "");
  const fmt = (c: bigint) => formatMoney({ amount: c, currency: "USD" });
  const done: string[] = [];

  const subs = await db.emailSubscription.findMany({
    where: { kind: isMonday(today) ? undefined : "DAILY_FLASH" },
    select: { kind: true, userId: true, organizationId: true, user: { select: { email: true } } },
  });
  const orgIds = [...new Set(subs.map((s) => s.organizationId))];
  for (const organizationId of orgIds) {
    const org = await db.organization.findUnique({
      where: { id: organizationId },
      select: { name: true, memberships: { select: { userId: true } } },
    });
    if (!org || !(await organizationHas(organizationId, "finance"))) continue;
    const members = new Set(org.memberships.map((m) => m.userId));
    const mine = subs.filter((s) => s.organizationId === organizationId && members.has(s.userId));

    const flashFor = mine.filter((s) => s.kind === "DAILY_FLASH");
    if (flashFor.length) {
      const entities = await db.entity.findMany({
        where: { organizationId, archivedAt: null, locations: { some: { archivedAt: null } } },
        orderBy: { name: "asc" },
        select: { id: true, name: true },
      });
      const companies: FlashCompany[] = [];
      for (const e of entities) {
        const f = await loadFlash(organizationId, e.id, yesterday);
        if (!f) continue;
        companies.push({ id: e.id, name: e.name, rows: f.rows, total: f.total, monthToDate: f.total.monthToDate, monthChangeBps: f.total.monthChangeBps });
      }
      if (flashHasSales(companies)) {
        const email = flashEmail({ organizationName: org.name, day: yesterday, companies, baseUrl, fmt });
        done.push(`${organizationId}: daily flash ${await sendOnce(organizationId, flashFor, `daily-flash:${yesterday}`, email)}`);
      } else done.push(`${organizationId}: no sales recorded for ${yesterday}, no flash sent`);
    }

    const docsFor = mine.filter((s) => s.kind === "DOCUMENTS");
    if (docsFor.length && isMonday(today)) {
      const docs = await db.document.findMany({
        where: { organizationId, expiresOn: { not: null } },
        select: { title: true, expiresOn: true, contact: { select: { name: true } }, entity: { select: { name: true } } },
      });
      const due = documentsToRenew(
        docs.map((d) => ({ title: d.title, expiresOn: d.expiresOn!.toISOString().slice(0, 10), with: d.contact?.name ?? d.entity?.name ?? org.name })),
        today,
      );
      if (due.length) {
        const email = documentsEmail({ organizationName: org.name, docs: due, baseUrl });
        done.push(`${organizationId}: documents ${await sendOnce(organizationId, docsFor, `doc-reminders:${today}`, email)}`);
      }
    }
  }
  return done;
}

/** Sends one email per person, skipping anyone already sent this one. Returns "sent x of y". */
async function sendOnce(
  organizationId: string,
  people: { userId: string; user: { email: string } }[],
  kindPrefix: string,
  email: { subject: string; text: string },
): Promise<string> {
  let sent = 0;
  for (const p of people) {
    const kind = `${kindPrefix}:${p.userId}`;
    if (await db.outboundEmail.findFirst({ where: { kind, sentAt: { not: null } }, select: { id: true } })) continue;
    const r = await sendEmail({ organizationId, kind, to: [p.user.email], ...email });
    if (r.sent) sent++;
    // Resend's free plan allows about 2 emails a second.
    await new Promise((res) => setTimeout(res, 550));
  }
  return `sent ${sent} of ${people.length}`;
}
