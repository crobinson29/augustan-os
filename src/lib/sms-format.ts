/**
 * Text messages (SMS) through Twilio's HTTP API, the pure parts: reading US phone numbers,
 * building the request, reading Twilio's errors, and the schedule text. No network here.
 */

/** A US phone number as +1XXXXXXXXXX, or null. Accepts "(217) 555-0142", "217.555.0142", "+1 217 555 0142". */
export function readUsPhone(text: string): string | null {
  const digits = text.replace(/[^\d+]/g, "");
  let d = digits.startsWith("+") ? digits.slice(1) : digits;
  if (/\+/.test(d)) return null;
  if (d.length === 11 && d.startsWith("1")) d = d.slice(1);
  if (!/^\d{10}$/.test(d)) return null;
  // Area code and exchange can't start with 0 or 1; N11 area codes (411, 911…) aren't numbers.
  if (/^[01]/.test(d) || /^[01]/.test(d.slice(3)) || /^\d11/.test(d)) return null;
  return `+1${d}`;
}

/** "+12175550142" → "(217) 555-0142". */
export function formatPhone(e164: string): string {
  const d = e164.replace(/^\+1/, "");
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : e164;
}

/** "•••-•••-0142": what lists and audits show. */
export const maskPhone = (e164: string) => `•••-•••-${e164.slice(-4)}`;

export type SmsConfig = { accountSid: string; authToken: string; from: string | null; messagingServiceSid: string | null; base: string };

/**
 * Texting is on when TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and either TWILIO_FROM (a number) or
 * TWILIO_MESSAGING_SERVICE_SID are set. TWILIO_API_BASE points at a local fake, outside production only.
 */
export function readSmsConfig(env: Record<string, string | undefined>): SmsConfig | null {
  const accountSid = env.TWILIO_ACCOUNT_SID?.trim() ?? "";
  const authToken = env.TWILIO_AUTH_TOKEN?.trim() ?? "";
  const from = env.TWILIO_FROM?.trim() ? readUsPhone(env.TWILIO_FROM) : null;
  const messagingServiceSid = /^MG[0-9a-f]{32}$/i.test(env.TWILIO_MESSAGING_SERVICE_SID?.trim() ?? "") ? env.TWILIO_MESSAGING_SERVICE_SID!.trim() : null;
  if (!/^AC[0-9a-f]{32}$/i.test(accountSid) || !authToken || (!from && !messagingServiceSid)) return null;
  let base = "https://api.twilio.com";
  const fake = env.TWILIO_API_BASE?.trim();
  if (fake && env.NODE_ENV !== "production" && env.VERCEL_ENV !== "production" && /^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(fake)) base = fake;
  return { accountSid, authToken, from, messagingServiceSid, base };
}

/** The HTTP request that sends one text. Refuses bodies over 4 segments' worth and bad numbers. */
export function twilioRequest(c: SmsConfig, to: string, body: string): { url: string; init: RequestInit } | { error: string } {
  if (!readUsPhone(to)) return { error: "Not a US phone number." };
  const text = body.trim();
  if (!text) return { error: "Nothing to send." };
  if (text.length > 600) return { error: "The text is too long." };
  const form = new URLSearchParams({ To: to, Body: text });
  if (c.messagingServiceSid) form.set("MessagingServiceSid", c.messagingServiceSid);
  else form.set("From", c.from!);
  return {
    url: `${c.base}/2010-04-01/Accounts/${c.accountSid}/Messages.json`,
    init: {
      method: "POST",
      headers: { Authorization: `Basic ${Buffer.from(`${c.accountSid}:${c.authToken}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      redirect: "error",
    },
  };
}

/** Twilio's answer: the message id, or the error with whether the person has opted out (replied STOP). */
export function readTwilioReply(status: number, json: unknown): { sid: string } | { error: string; optedOut: boolean } {
  const o = (typeof json === "object" && json !== null ? json : {}) as Record<string, unknown>;
  if (status >= 200 && status < 300 && typeof o.sid === "string") return { sid: o.sid };
  const code = typeof o.code === "number" ? o.code : null;
  if (code === 21610) return { error: "They replied STOP, so they can't be texted until they reply START.", optedOut: true };
  if (code === 21211 || code === 21614) return { error: "That phone number can't get texts.", optedOut: false };
  if (status === 401) return { error: "Twilio refused the account ID or auth token.", optedOut: false };
  if (status === 429) return { error: "Twilio is busy; try again in a minute.", optedOut: false };
  const message = typeof o.message === "string" ? o.message.slice(0, 160) : `HTTP ${status}`;
  return { error: `Twilio: ${message}${code ? ` (${code})` : ""}`, optedOut: false };
}

const ascii = (s: string, max: number) => s.replace(/[^\x20-\x7e]/g, "").trim().slice(0, max);

const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** 570 → "9:30a", 1020 → "5p", 1440+120 → "2a". */
function short(minutes: number): string {
  const m = minutes % 1440;
  const h = Math.floor(m / 60);
  const min = m % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${min ? `:${String(min).padStart(2, "0")}` : ""}${h < 12 ? "a" : "p"}`;
}

/**
 * One person's week as a short text: only the days they work ("Mon 12/21 9a-5p"), the shop when
 * there's more than one, and how to stop texts. Plain characters only, so it stays one or two
 * texts long. No pay.
 */
export function staffShiftsText(p: {
  company: string;
  firstName: string;
  weekStart: string;
  shifts: readonly { date: string; start: number; end: number; shopName: string }[];
}): string {
  const shops = new Set(p.shifts.map((s) => s.shopName));
  const [, wm, wd] = p.weekStart.split("-").map(Number);
  const lines = [...p.shifts]
    .sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start)
    .map((s) => {
      const d = new Date(`${s.date}T00:00:00Z`);
      return `${DAY[d.getUTCDay()]} ${d.getUTCMonth() + 1}/${d.getUTCDate()} ${short(s.start)}-${short(s.end)}${shops.size > 1 ? ` ${ascii(s.shopName, 30)}` : ""}`;
    });
  const head = `${ascii(p.company, 40)}: ${ascii(p.firstName, 30)}, your shifts for the week of ${wm}/${wd}`;
  const body = lines.length ? `${head}${shops.size === 1 ? ` at ${ascii([...shops][0], 30)}` : ""}:\n${lines.join("\n")}` : `${head}: none scheduled.`;
  return `${body}\nReply STOP to stop texts.`;
}

export type TextsState = { phone: string; textsOptInAt: Date | null; textsOptInBy: string | null; textsOptOutAt: Date | null };

/**
 * A change to someone's schedule texts: their number and whether they agreed. Turning texts on
 * records when and by whom ("staff" themselves, or a "manager" who says they agreed) and clears
 * an old STOP; a new number keeps the choice; off clears it.
 */
export function textsChange(current: TextsState, input: { phone: string; on: boolean }, by: "staff" | "manager", now: Date): { data: TextsState } | { error: string } {
  const raw = input.phone.trim();
  const phone = raw ? readUsPhone(raw) : "";
  if (phone === null) return { error: "Type a US mobile number, e.g. (217) 555-0142." };
  if (input.on && !phone) return { error: "Type the mobile number to text." };
  if (!input.on) return { data: { phone: phone ?? "", textsOptInAt: null, textsOptInBy: null, textsOptOutAt: current.textsOptOutAt } };
  const already = current.textsOptInAt && !current.textsOptOutAt;
  return { data: { phone: phone!, textsOptInAt: already ? current.textsOptInAt : now, textsOptInBy: already ? current.textsOptInBy : by, textsOptOutAt: null } };
}
