import "server-only";
import { db } from "@/lib/db";
import { emailOn, resendRequest, type Attachment } from "@/lib/email-format";

/**
 * Outgoing email through Resend (free tier), on when RESEND_API_KEY and EMAIL_FROM are set (see
 * docs/DEPLOY.md). Every email is saved in outbound_emails first (attachments are not kept), then
 * sent; the row records when it was sent or why it failed. Callers that must not act without an
 * email (price change notices) check `sent`.
 */
export function emailConfigured(): boolean {
  return emailOn(process.env);
}

export async function sendEmail(input: {
  organizationId: string | null;
  kind: string;
  to: string[];
  subject: string;
  text: string;
  attachments?: Attachment[];
  replyTo?: string;
  /** What the outbox keeps instead of the text (e.g. without a sign-in link). */
  savedText?: string;
}): Promise<{ id: string; sent: boolean; error?: string }> {
  const row = await db.outboundEmail.create({ data: { organizationId: input.organizationId, kind: input.kind, to: input.to, subject: input.subject, text: input.savedText ?? input.text } });
  if (!emailConfigured()) return { id: row.id, sent: false, error: "Email isn't set up." };
  const req = resendRequest(process.env, input);
  let error: string | null = "error" in req ? req.error : null;
  if (!("error" in req)) {
    try {
      const res = await fetch(req.url, { ...req.init, signal: AbortSignal.timeout(15_000) });
      if (!res.ok) {
        // Resend's message, never our key or the email's text.
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        error = `The email service answered ${res.status}${body?.message ? `: ${String(body.message).slice(0, 200)}` : ""}`;
      }
    } catch {
      error = "The email service couldn't be reached.";
    }
  }
  await db.outboundEmail.update({ where: { id: row.id }, data: { attempts: { increment: 1 }, sentAt: error ? null : new Date(), error } });
  return { id: row.id, sent: !error, ...(error ? { error } : {}) };
}
