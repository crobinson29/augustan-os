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
/** replyTo: where the recipient's reply goes (e.g. the person who sent a purchase order). */
export type EmailMessage = { to: string[]; subject: string; text: string; attachments?: Attachment[]; replyTo?: string };

/** The request for one email. Refuses bad addresses or headers instead of sending them. */
export function resendRequest(env: Env, msg: EmailMessage): { url: string; init: RequestInit } | { error: string } {
  const from = readFrom(env.EMAIL_FROM);
  if (!from || !env.RESEND_API_KEY?.trim()) return { error: "Email isn't set up." };
  const to = msg.to.map(readEmailAddress);
  if (to.length === 0 || to.length > 50 || to.some((x) => !x)) return { error: "An address isn't valid." };
  if (!msg.subject.trim() || /[\r\n]/.test(msg.subject)) return { error: "The subject isn't valid." };
  const replyTo = msg.replyTo === undefined ? null : readEmailAddress(msg.replyTo);
  if (msg.replyTo !== undefined && !replyTo) return { error: "The reply-to address isn't valid." };
  const body = {
    from,
    to,
    subject: msg.subject.slice(0, 200),
    text: msg.text,
    ...(replyTo ? { reply_to: replyTo } : {}),
    ...(msg.attachments?.length
      ? { attachments: msg.attachments.map((a) => ({ filename: a.filename.replace(/[^\w .-]+/g, "").slice(0, 100) || "file", content: Buffer.from(a.content).toString("base64") })) }
      : {}),
  };
  return {
    url: `${resendBase(env)}/emails`,
    init: { method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY.trim()}`, "Content-Type": "application/json" }, body: JSON.stringify(body) },
  };
}

/** A purchase order to a vendor; the order itself is the attached PDF. */
export function purchaseOrderEmail(p: { number: string; company: string; vendorName: string; shop: string | null; expectedDate: string | null; sentBy: string; replyTo: string }) {
  const when = p.expectedDate ? ` We'd like it by ${p.expectedDate}.` : "";
  const where = p.shop ? ` for ${p.shop}` : "";
  return {
    subject: `Purchase order ${p.number} from ${p.company}`,
    text: `Hello ${p.vendorName},\n\nPlease find our purchase order ${p.number}${where} attached as a PDF.${when}\n\nQuestions or changes? Reply to this email (it goes to ${p.sentBy} at ${p.replyTo}).\n\nThank you,\n${p.sentBy}\n${p.company}`,
  };
}

/** An invoice to a customer: the PDF attached, the balance and due date, and the pay link when there is one. */
export function invoiceEmail(p: { number: string; company: string; customerName: string; balance: string; dueDate: string; paid: boolean; payUrl: string | null; sentBy: string; replyTo: string }) {
  const body = p.paid
    ? `Please find invoice ${p.number} attached as a PDF. It's paid in full: thank you.`
    : `Please find invoice ${p.number} attached as a PDF. The balance due is ${p.balance}, due ${p.dueDate}.` +
      (p.payUrl ? `\n\nYou can pay it by card here:\n${p.payUrl}` : "");
  return {
    subject: `Invoice ${p.number} from ${p.company}`,
    text: `Hello ${p.customerName},\n\n${body}\n\nQuestions? Reply to this email (it goes to ${p.sentBy} at ${p.replyTo}).\n\nThank you,\n${p.sentBy}\n${p.company}`,
  };
}

/** The pay stub email: no amounts in the text (they're in the PDF). */
export function payStubEmail(p: { companyName: string; firstName: string; payDate: string }) {
  return {
    subject: `Your pay stub from ${p.companyName} (paid ${p.payDate})`,
    text: `Hi ${p.firstName},\n\nYour pay stub for the paycheck paid ${p.payDate} is attached as a PDF.\n\nQuestions about it? Ask your manager.\n\n${p.companyName}`,
  };
}

/** How long the links in these emails work. */
export const RESET_LINK_MINUTES = 60;
export const INVITE_LINK_DAYS = 7;

/** "Forgot password": the link to choose a new one. Works once, for an hour. */
export function passwordResetEmail(p: { name: string; url: string }) {
  return {
    subject: "Reset your Augustan password",
    text:
      `Hi ${firstName(p.name)},\n\nSomeone (hopefully you) asked to reset the password for your Augustan login. ` +
      `Choose a new password here:\n\n${p.url}\n\nThe link works once, for ${RESET_LINK_MINUTES} minutes. ` +
      `If you didn't ask for this, ignore this email: your password stays the same.\n\nAugustan`,
  };
}

/** An invite from Settings: the link to choose a password and sign in. */
export function inviteEmail(p: { name: string; organizationName: string; invitedBy: string; url: string }) {
  return {
    subject: `You've been added to ${oneLine(p.organizationName)} on Augustan`,
    text:
      `Hi ${firstName(p.name)},\n\n${oneLine(p.invitedBy)} added you to ${oneLine(p.organizationName)} on Augustan. ` +
      `Choose your password here to sign in:\n\n${p.url}\n\nThe link works once, for ${INVITE_LINK_DAYS} days. ` +
      `If it runs out, ask ${oneLine(p.invitedBy)} to send a new one.\n\nAugustan`,
  };
}

/** Settings → Email → "Send a test email to me". */
export function testEmail(p: { organizationName: string }) {
  return {
    subject: "Augustan test email",
    text: `This is a test email from Augustan for ${oneLine(p.organizationName)}.\n\nIf you can read this, email is working.\n\nAugustan`,
  };
}

/** The link in a reset or invite email is never kept in the outbox. */
export function withoutLink(text: string, url: string): string {
  return text.split(url).join("[link not saved]");
}

const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();
function firstName(name: string): string {
  return oneLine(name).split(" ")[0] || "there";
}

/** A readable name for an outbox row's kind (Settings → Email → Recent emails). */
export function emailKindLabel(kind: string): string {
  const base = kind.split(":")[0];
  return (
    {
      test: "Test email",
      invite: "Invite / password link",
      "password-reset": "Forgot password",
      "pay-stub": "Pay stub",
      "price-notice": "Price change notice",
      "daily-flash": "Daily flash",
      "doc-reminders": "Documents to renew",
      "purchase-order": "Purchase order",
      schedule: "Schedule",
      "staff-link": "Staff app sign-in link",
    }[base] ?? base
  );
}
