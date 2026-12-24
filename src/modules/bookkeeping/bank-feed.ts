// Live bank feed through SimpleFIN (simplefin.org, protocol 2.0): pure rules, no database or network.
// The business signs up at SimpleFIN Bridge (their own small fee, paid to them), links its banks there and
// makes a one-time Setup Token. Augustan swaps it for an Access URL (read-only: transactions and balances,
// it can't move money), keeps that sealed, and reads new transactions into the Review queue, where a person
// approves each one before anything reaches the books.

/** Hosts we send a token or the Access URL to: SimpleFIN's own servers only (bridge.simplefin.org and friends). */
export const SIMPLEFIN_HOST_SUFFIX = ".simplefin.org";
/** First fetch looks back this far; later ones go back a little before the last success (late postings). */
export const FIRST_FETCH_DAYS = 60;
export const OVERLAP_DAYS = 10;
/** At most this many days per fetch. */
export const MAX_FETCH_DAYS = 60;

const DAY = 86_400_000;

/** https on a *.simplefin.org host; outside production also http on this computer (a fake bridge for tests). */
export function allowedUrl(raw: string, production: boolean): URL | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol === "https:" && (host === SIMPLEFIN_HOST_SUFFIX.slice(1) || host.endsWith(SIMPLEFIN_HOST_SUFFIX))) return url;
  if (!production && url.protocol === "http:" && (host === "127.0.0.1" || host === "localhost")) return url;
  return null;
}

/** The Setup Token from SimpleFIN Bridge (Base64 of a claim URL) → the URL to claim it at. */
export function readSetupToken(text: string, production: boolean): { claimUrl: string } | { error: string } {
  const token = text.replace(/\s+/g, "");
  if (!token) return { error: "Paste the Setup Token from SimpleFIN Bridge." };
  if (!/^[A-Za-z0-9+/_-]+=*$/.test(token)) return { error: "That doesn't look like a SimpleFIN Setup Token: copy the whole token from SimpleFIN Bridge." };
  const decoded = Buffer.from(token.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8").trim();
  const url = allowedUrl(decoded, production);
  if (!url) return { error: "That token doesn't point at SimpleFIN Bridge (https://…simplefin.org). Copy the Setup Token from bridge.simplefin.org." };
  if (url.username || url.password) return { error: "That looks like an Access URL, not a Setup Token: make a new Setup Token at SimpleFIN Bridge." };
  return { claimUrl: url.toString() };
}

export type AccessUrl = { base: string; username: string; password: string };

/** The Access URL SimpleFIN returns on a claim: https://user:pass@host/path. Fetch can't send credentials in the URL, so they're split off. */
export function readAccessUrl(text: string, production: boolean): AccessUrl | null {
  const url = allowedUrl(text.trim(), production);
  if (!url || !url.username || !url.password) return null;
  const username = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);
  url.username = "";
  url.password = "";
  url.search = "";
  url.hash = "";
  return { base: url.toString().replace(/\/+$/, ""), username, password };
}

export const basicAuth = (a: AccessUrl) => `Basic ${Buffer.from(`${a.username}:${a.password}`).toString("base64")}`;

/** GET {access}/accounts for transactions posted on or after `from` and before the day after `through` (YYYY-MM-DD, UTC days). */
export function accountsUrl(a: AccessUrl, range: { from: string; through: string } | "balances"): string {
  const q = new URLSearchParams();
  if (range === "balances") q.set("balances-only", "1");
  else {
    q.set("pending", "1");
    q.set("start-date", String(Date.parse(`${range.from}T00:00:00Z`) / 1000));
    q.set("end-date", String(Date.parse(`${range.through}T00:00:00Z`) / 1000 + 86_400));
  }
  return `${a.base}/accounts?${q}`;
}

/** Which days to fetch: 60 days back the first time, else from 10 days before the last day fetched; never more than 60 days. */
export function fetchRange(lastThrough: string | null, today: string): { from: string; through: string } {
  const t = Date.parse(`${today}T00:00:00Z`);
  const earliest = t - (MAX_FETCH_DAYS - 1) * DAY;
  let from = lastThrough ? Date.parse(`${lastThrough}T00:00:00Z`) - OVERLAP_DAYS * DAY : t - (FIRST_FETCH_DAYS - 1) * DAY;
  if (from < earliest) from = earliest;
  if (from > t) from = t;
  return { from: new Date(from).toISOString().slice(0, 10), through: today };
}

/** Text from SimpleFIN shown on screen or saved: no control characters, trimmed, at most `max` characters. */
export function clean(value: unknown, max = 200): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** A SimpleFIN amount ("-12.34", "1500", "0.005") → cents, half away from zero. Null when it isn't a number. */
export function toCents(value: unknown): bigint | null {
  const s = typeof value === "number" && Number.isFinite(value) ? String(value) : typeof value === "string" ? value.trim() : "";
  const m = /^([+-])?(\d{1,13})(?:\.(\d+))?$/.exec(s);
  if (!m) return null;
  const frac = (m[3] ?? "").padEnd(3, "0");
  let cents = BigInt(m[2]) * 100n + BigInt(frac.slice(0, 2));
  if (Number(frac[2]) >= 5) cents += 1n;
  return m[1] === "-" ? -cents : cents;
}

const dayOf = (unix: unknown): string | null =>
  typeof unix === "number" && Number.isFinite(unix) && unix > 0 ? new Date(unix * 1000).toISOString().slice(0, 10) : null;

export type FeedTransaction = { id: string; date: string; amount: bigint; description: string; pending: boolean };
export type FeedAccount = {
  id: string;
  name: string;
  orgName: string;
  currency: string;
  balance: bigint | null;
  availableBalance: bigint | null;
  balanceDate: string | null;
  transactions: FeedTransaction[];
};
export type AccountSet = { accounts: FeedAccount[]; messages: string[] };

/** The /accounts answer, checked field by field (anything malformed is left out). Messages are SimpleFIN's own, cleaned for display. */
export function readAccountSet(json: unknown): AccountSet | { error: string } {
  if (!json || typeof json !== "object" || !Array.isArray((json as { accounts?: unknown }).accounts)) {
    return { error: "SimpleFIN's answer wasn't understood." };
  }
  const o = json as { accounts: unknown[]; errlist?: unknown; errors?: unknown; connections?: unknown };
  const messages = new Set<string>();
  if (Array.isArray(o.errlist)) for (const e of o.errlist) if (e && typeof e === "object") messages.add(clean((e as { msg?: unknown }).msg, 300));
  if (Array.isArray(o.errors)) for (const e of o.errors) messages.add(clean(e, 300));
  messages.delete("");
  const connNames = new Map<string, string>();
  if (Array.isArray(o.connections))
    for (const c of o.connections) if (c && typeof c === "object") connNames.set(String((c as { conn_id?: unknown }).conn_id ?? ""), clean((c as { name?: unknown }).name, 100));
  const accounts: FeedAccount[] = [];
  for (const raw of o.accounts) {
    if (!raw || typeof raw !== "object") continue;
    const a = raw as Record<string, unknown>;
    const id = clean(a.id, 150);
    if (!id) continue;
    const org = a.org && typeof a.org === "object" ? (a.org as Record<string, unknown>) : {};
    const transactions: FeedTransaction[] = [];
    if (Array.isArray(a.transactions))
      for (const t of a.transactions) {
        if (!t || typeof t !== "object") continue;
        const r = t as Record<string, unknown>;
        const tid = clean(r.id, 150);
        const amount = toCents(r.amount);
        const date = dayOf(r.posted) ?? dayOf(r.transacted_at);
        if (!tid || amount === null || !date) continue;
        const description = clean(r.description, 300) || clean(r.payee, 300) || clean(r.memo, 300) || "Bank transaction";
        transactions.push({ id: tid, date, amount, description, pending: r.pending === true || r.posted === 0 });
      }
    accounts.push({
      id,
      name: clean(a.name, 100) || "Account",
      orgName: connNames.get(String(a.conn_id ?? "")) || clean(a.conn_name, 100) || clean(org.name, 100) || clean(org.domain, 100),
      currency: clean(a.currency, 60) || "USD",
      balance: toCents(a.balance),
      availableBalance: toCents(a["available-balance"]),
      balanceDate: dayOf(a["balance-date"]),
      transactions,
    });
  }
  return { accounts, messages: [...messages] };
}

/** The Review queue ref of a feed transaction: one per SimpleFIN transaction id. */
export const feedRef = (transactionId: string) => `sfin:${transactionId}`.slice(0, 200);

/** Transactions that go to the Review queue: posted (not pending), not $0, in the currency of the books. */
export function queueable(account: FeedAccount, currency: string): FeedTransaction[] {
  if (account.currency.toUpperCase() !== currency.toUpperCase()) return [];
  return account.transactions.filter((t) => !t.pending && t.amount !== 0n);
}

export const MAX_PENDING_SHOWN = 20;
export type PendingItem = { date: string; cents: string; description: string };
export type PendingSummary = { count: number; total: bigint; items: PendingItem[] };

/**
 * Transactions the bank shows as pending (not posted yet): never queued, only shown, since a pending line can change or vanish
 * and usually comes back with a new id once it posts. Total is signed like the bank (money out negative). Newest first, at most
 * MAX_PENDING_SHOWN listed. Nothing when the account isn't in the books' currency.
 */
export function pendingSummary(account: FeedAccount, currency: string): PendingSummary {
  if (account.currency.toUpperCase() !== currency.toUpperCase()) return { count: 0, total: 0n, items: [] };
  const pending = account.transactions.filter((t) => t.pending && t.amount !== 0n);
  const total = pending.reduce((s, t) => s + t.amount, 0n);
  const items = [...pending]
    .sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : a.date < b.date ? 1 : -1))
    .slice(0, MAX_PENDING_SHOWN)
    .map((t) => ({ date: t.date, cents: t.amount.toString(), description: t.description }));
  return { count: pending.length, total, items };
}

/** Pending items as saved (JSON), checked again when read back. */
export function readPendingItems(json: unknown): { date: string; cents: bigint; description: string }[] {
  if (!Array.isArray(json)) return [];
  const out: { date: string; cents: bigint; description: string }[] = [];
  for (const r of json.slice(0, MAX_PENDING_SHOWN)) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    if (typeof o.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(o.date) || typeof o.cents !== "string" || !/^-?\d{1,15}$/.test(o.cents)) continue;
    out.push({ date: o.date, cents: BigInt(o.cents), description: clean(o.description, 300) });
  }
  return out;
}

/** What SimpleFIN's HTTP status means for the person. */
export function statusProblem(status: number, claiming: boolean): string {
  if (claiming && status === 403)
    return "SimpleFIN says this Setup Token doesn't exist or was already used. If you didn't use it yourself, someone else may have: disable it at SimpleFIN Bridge and make a new one.";
  if (status === 402) return "SimpleFIN says payment is required: check your SimpleFIN Bridge subscription.";
  if (status === 403) return "SimpleFIN refused the connection (access revoked or the credentials changed): connect again with a new Setup Token.";
  if (status === 429) return "SimpleFIN says too many requests: try again later (the nightly fetch will catch up).";
  return `SimpleFIN answered ${status}: try again later.`;
}

/** Feed accounts are matched to bank (1000–1099) and card (2100–2199) accounts, each book account to at most one feed account. */
export function mappingProblem(
  ledgerCode: string | null,
  takenBy: string | null,
): string | null {
  if (ledgerCode === null) return null;
  const n = Number(ledgerCode);
  if (!((n >= 1000 && n <= 1099) || (n >= 2100 && n <= 2199))) return "Choose a bank or cash account (1000–1099) or a credit card (2100–2199).";
  if (takenBy) return `That account already gets ${takenBy} from the bank feed.`;
  return null;
}

/** The bank's balance next to the books' (book cents in the account's own direction: assets debit, cards credit). */
export function balanceDifference(feedBalance: bigint | null, bookBalance: bigint, isCard: boolean): bigint | null {
  if (feedBalance === null) return null;
  // SimpleFIN reports a card's balance owed as a negative number; the books show it as an amount owed.
  const bank = isCard ? -feedBalance : feedBalance;
  return bank - bookBalance;
}

/**
 * The line under a Bank page account card: the bank's balance (from the feed) against the books' balance on the
 * same day. `books` is in the account's own direction (money in the account; owed on a card); `waiting` is how many
 * of the account's statement lines still wait in the Review queue, which usually explains a difference.
 */
export function feedBalanceNote(input: {
  bank: bigint;
  bankDate: string;
  books: bigint;
  isCard: boolean;
  waiting: number;
  fmt: (cents: bigint) => string;
  /** Pending at the bank, not in this balance or the books yet. */
  pending?: { count: number; total: bigint };
}): { text: string; tone: "good" | "warn" } {
  const { bank, bankDate, books, isCard, waiting, fmt, pending } = input;
  const tail = pending && pending.count > 0 ? ` · ${pending.count} pending at the bank (${fmt(pending.total)})` : "";
  const diff = balanceDifference(bank, books, isCard) ?? 0n;
  const shown = isCard ? -bank : bank;
  const head = `Bank: ${isCard ? "owed " : ""}${fmt(shown)} on ${bankDate}`;
  if (diff === 0n) return { text: `${head} · books match${tail}`, tone: "good" };
  const size = fmt(diff < 0n ? -diff : diff);
  const side = isCard ? (diff > 0n ? `bank says ${size} more owed` : `bank says ${size} less owed`) : diff > 0n ? `books ${size} lower` : `books ${size} higher`;
  const why = waiting > 0 ? ` (${waiting} ${waiting === 1 ? "line waits" : "lines wait"} in the Review queue)` : "";
  return { text: `${head} · ${side}${why}${tail}`, tone: "warn" };
}
