import "server-only";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { emailConfigured, sendEmail } from "@/lib/email";
import { payStubEmail, readEmailAddress } from "@/lib/email-format";
import { isEmptyLine } from "./pay-runs";
import { payStubPdf } from "./pay-stub";
import { loadPayStubs } from "./pay-stub-data";

/**
 * Emails each person in an approved pay run their own pay stub (PDF), to the email on their employee
 * page. Only while direct deposit is live and an email service is set up (checked by the caller and
 * again here). A paycheck already emailed is skipped, so running it again only retries failures.
 * Outbox kind "pay-stub:<line id>"; the PDF itself isn't kept. Audited (counts only).
 */
export async function emailPayStubs(p: { organizationId: string; actorId: string; runId: string }) {
  if (!emailConfigured()) return { error: "No email service is set up yet." };
  const run = await db.payRun.findFirst({
    where: { id: p.runId, entity: { organizationId: p.organizationId } },
    include: { entity: { select: { name: true } }, lines: { include: { employee: { select: { firstName: true, email: true } } } } },
  });
  if (!run) return { error: "Pay run not found." };
  if (run.status !== "APPROVED") return { error: "Approve the pay run first." };
  const lines = run.lines.filter((l) => !isEmptyLine(l));
  const already = new Set(
    (await db.outboundEmail.findMany({ where: { organizationId: p.organizationId, kind: { in: lines.map((l) => `pay-stub:${l.id}`) }, sentAt: { not: null } }, select: { kind: true } })).map((e) => e.kind),
  );
  let sent = 0, skipped = 0, failed = 0;
  const noEmail: string[] = [];
  const payDate = run.payDate.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  for (const l of lines) {
    if (already.has(`pay-stub:${l.id}`)) {
      skipped++;
      continue;
    }
    const to = readEmailAddress(l.employee.email);
    if (!to) {
      noEmail.push(l.employee.firstName);
      continue;
    }
    const stubs = await loadPayStubs(p.organizationId, run.id, l.id);
    if (!stubs?.length) continue;
    const msg = payStubEmail({ companyName: run.entity.name, firstName: l.employee.firstName, payDate });
    const result = await sendEmail({
      organizationId: p.organizationId,
      kind: `pay-stub:${l.id}`,
      to: [to],
      ...msg,
      attachments: [{ filename: `Pay stub ${dayOf(run.payDate)}.pdf`, content: payStubPdf(stubs) }],
    });
    if (result.sent) sent++;
    else failed++;
    // Resend's free plan takes 2 requests a second.
    await new Promise((r) => setTimeout(r, 550));
  }
  await recordAudit(db, { organizationId: p.organizationId, actorId: p.actorId, action: "export", objectType: "PayStubEmails", objectId: run.id, after: { sent, skipped, failed, noEmail: noEmail.length } });
  return { sent, skipped, failed, noEmail };
}

const dayOf = (d: Date) => d.toISOString().slice(0, 10);
