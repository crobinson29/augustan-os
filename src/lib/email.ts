import "server-only";
import { db } from "@/lib/db";

/**
 * Outgoing email. No email service is connected yet, so emailConfigured() is false and nothing is
 * sent: callers that must not act without an email (price change notices) wait until one is set up.
 */
export function emailConfigured(): boolean {
  return false;
}

/** Saves an email and sends it straight away when an email service is set up. */
export async function sendEmail(input: { organizationId: string | null; kind: string; to: string[]; subject: string; text: string }): Promise<{ id: string; sent: boolean }> {
  const row = await db.outboundEmail.create({ data: { organizationId: input.organizationId, kind: input.kind, to: input.to, subject: input.subject, text: input.text } });
  if (!emailConfigured()) return { id: row.id, sent: false };
  return { id: row.id, sent: false };
}
