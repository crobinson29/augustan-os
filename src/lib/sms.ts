import "server-only";
import { db } from "@/lib/db";
import { readSmsConfig, readTwilioReply, twilioRequest } from "./sms-format";

/**
 * Sends text messages through Twilio's HTTP API (no package) when TWILIO_ACCOUNT_SID,
 * TWILIO_AUTH_TOKEN and TWILIO_FROM (or TWILIO_MESSAGING_SERVICE_SID) are set. Every text is saved
 * in outbound_texts first (last 4 of the number only), then marked sent or given the error.
 */

export const smsConfigured = () => readSmsConfig(process.env) !== null;

export async function sendText(input: { organizationId: string; kind: string; to: string; body: string; employeeId?: string }): Promise<{ sent: true } | { sent: false; error: string; optedOut: boolean }> {
  const config = readSmsConfig(process.env);
  const row = await db.outboundText.create({
    data: { organizationId: input.organizationId, kind: input.kind, toLast4: input.to.slice(-4), employeeId: input.employeeId ?? null, body: input.body.slice(0, 600) },
  });
  const fail = async (error: string, optedOut = false) => {
    await db.outboundText.update({ where: { id: row.id }, data: { error } });
    return { sent: false as const, error, optedOut };
  };
  if (!config) return fail("Texting isn't set up.");
  const req = twilioRequest(config, input.to, input.body);
  if ("error" in req) return fail(req.error);
  let reply: ReturnType<typeof readTwilioReply>;
  try {
    const res = await fetch(req.url, { ...req.init, signal: AbortSignal.timeout(15_000) });
    reply = readTwilioReply(res.status, await res.json().catch(() => null));
  } catch {
    return fail("Twilio couldn't be reached.");
  }
  if ("error" in reply) return fail(reply.error, reply.optedOut);
  await db.outboundText.update({ where: { id: row.id }, data: { sentAt: new Date(), providerId: reply.sid } });
  return { sent: true };
}
