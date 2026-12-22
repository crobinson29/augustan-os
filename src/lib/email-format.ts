// Outgoing email through Resend's HTTP API (resend.com; free up to 3,000 emails a month). Pure: the
// environment is passed in. Tests in tests/email-format.test.ts. Sending is in email.ts.

type Env = Record<string, string | undefined>;

/** An email address, trimmed and lower-cased, or null when it doesn't look like one. */
export function readEmailAddress(v: string | null | undefined): string | null {
  const t = (v ?? "").trim().toLowerCase();
  return /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}$/.test(t) ? t : null;
}

/** EMAIL_FROM is "Name <address>" or just an address on the domain verified in Resend. */
export function readFrom(v: string | undefined): string | null {
  const t = (v ?? "").trim();
  const m = /^(.{1,80}?)\s*<([^<>]+)>$/.exec(t);
  if (m) return readEmailAddress(m[2]) && !/[\r\n"]/.test(m[1]) ? `${m[1].trim()} <${m[2].trim()}>` : null;
  return readEmailAddress(t);
}

export const emailOn = (env: Env) => Boolean(env.RESEND_API_KEY?.trim() && readFrom(env.EMAIL_FROM));

/** Where requests go: Resend, or a local fake for testing (never in production). */
export function resendBase(env: Env): string {
  const custom = env.RESEND_API_BASE?.trim();
  if (custom && env.NODE_ENV !== "production" && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(custom)) return custom;
  return "https://api.resend.com";
}

export type Attachment = { filename: string; content: Uint8Array };
export type EmailMessage = { to: string[]; subject: string; text: string; attachments?: Attachment[] };

/** The request for one email. Refuses bad addresses or headers instead of sending them. */
export function resendRequest(env: Env, msg: EmailMessage): { url: string; init: RequestInit } | { error: string } {
  const from = readFrom(env.EMAIL_FROM);
  if (!from || !env.RESEND_API_KEY?.trim()) return { error: "Email isn't set up." };
  const to = msg.to.map(readEmailAddress);
  if (to.length === 0 || to.length > 50 || to.some((x) => !x)) return { error: "An address isn't valid." };
  if (!msg.subject.trim() || /[\r\n]/.test(msg.subject)) return { error: "The subject isn't valid." };
  const body = {
    from,
    to,
    subject: msg.subject.slice(0, 200),
    text: msg.text,
    ...(msg.attachments?.length
      ? { attachments: msg.attachments.map((a) => ({ filename: a.filename.replace(/[^\w .-]+/g, "").slice(0, 100) || "file", content: Buffer.from(a.content).toString("base64") })) }
      : {}),
  };
  return {
    url: `${resendBase(env)}/emails`,
    init: { method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY.trim()}`, "Content-Type": "application/json" }, body: JSON.stringify(body) },
  };
}

/** The pay stub email: no amounts in the text (they're in the PDF). */
export function payStubEmail(p: { companyName: string; firstName: string; payDate: string }) {
  return {
    subject: `Your pay stub from ${p.companyName} (paid ${p.payDate})`,
    text: `Hi ${p.firstName},\n\nYour pay stub for the paycheck paid ${p.payDate} is attached as a PDF.\n\nQuestions about it? Ask your manager.\n\n${p.companyName}`,
  };
}
