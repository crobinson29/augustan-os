/**
 * The expense agent's rules: suggestions for bank and card lines waiting in the review queue.
 * Pure (no database), so every rule is tested in tests/expense-agent.test.ts.
 *
 * Order for each line: a saved rule (the person said so) → money moving between the
 * business's own accounts → the AI's suggestion (only if AI mode is on and was asked) →
 * Augustan's built-in guesses. Nothing here records anything: a person approves each line.
 */
import { moneyInLines, moneyOutLines, type LineDraft } from "@/modules/finance/journal";
import { matchLocation, possibleMatches, suggestCategory, type BookLine } from "@/modules/finance/imports";
import { matchPayouts, type PayoutLike } from "@/modules/finance/square-payouts";

export type QueueAccount = { id: string; code: string; name: string; type: string };
export type QueueShop = { id: string; name: string; code: string | null };
export type AiGuess = { accountId: string | null; locationId: string | null; vendor: string | null; memo: string | null; confidence: number | null };
export type QueueLine = {
  id: string;
  accountId: string;
  date: string;
  description: string;
  /** Cents: above zero = money in, below zero = money out. */
  amount: bigint;
  ai?: AiGuess | null;
};
export type RuleDirection = "ANY" | "IN" | "OUT";
export type Rule = { id: string; contains: string; direction: RuleDirection; accountId: string; locationId: string | null; vendor: string | null; memo: string | null };

export type FlagKind = "duplicate" | "in_books" | "transfer" | "personal";
export type Flag = { kind: FlagKind; note: string; entryId?: string };
export type SuggestionSource = "payout" | "rule" | "transfer" | "ai" | "built_in" | "none";
/** A POS deposit (Square payout) a bank line can be: card money arriving from 1100 Card deposits in transit. */
export type QueuePayout = PayoutLike & { locationId: string | null; shopName: string | null };
/** The account POS sales put card money in until it's deposited. */
export const CARD_CLEARING_CODE = "1100";
export type Suggestion = {
  accountId: string | null;
  locationId: string | null;
  vendor: string;
  memo: string;
  /** 0–100: how sure Augustan is about the account. */
  confidence: number;
  source: SuggestionSource;
  ruleId?: string;
  flags: Flag[];
};

/** Bank and cash (1000–1099) and credit cards (2100–2199): the accounts statements come from. */
export const isMoneyAccount = (code: string) => /^10\d\d$/.test(code) || /^21\d\d$/.test(code);
export const isCardAccount = (code: string) => /^21\d\d$/.test(code);

const dayNo = (s: string) => Date.parse(`${s}T00:00:00Z`) / 86_400_000;
const squash = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

// ─── Vendor names ────────────────────────────────────────────────────────────

const PREFIXES =
  /^(?:pos purchase|pos debit|pos|debit card purchase|debit purchase|dbt crd \d+|purchase authorized on \d{1,2}\/\d{1,2}|purchase|checkcard \d{4}|checkcard|recurring payment|recurring|ach debit|ach credit|ach|online payment|preauthorized debit|card purchase|visa|sq ?\*|tst ?\*|paypal ?\*|pp ?\*)\s*/i;

/** A readable vendor name from bank text: "POS PURCHASE SYSCO FOODS #4421 CHICAGO IL" → "Sysco Foods". */
export function cleanVendor(description: string): string {
  let s = description.replace(/\s+/g, " ").trim();
  for (let i = 0; i < 4; i++) {
    const next = s.replace(PREFIXES, "");
    if (next === s) break;
    s = next;
  }
  // Cut at the first reference: "#1234", "*2K4LL1", a date, a token with 3+ digits, "REF", "ID:".
  const cut = s.search(/\s#|\*|\s\d{1,2}\/\d{1,2}\b|\S*\d{3,}\S*|\sref\b|\sid:/i);
  if (cut > 0) s = s.slice(0, cut);
  s = s.replace(/[\s\-–,.:;]+$/, "").trim();
  // "... CHICAGO IL": drop a trailing two-letter state when there's a name before it.
  const words = s.split(" ");
  if (words.length > 2 && /^[A-Z]{2}$/.test(words[words.length - 1])) s = words.slice(0, -2).join(" ");
  if (!s) return description.trim().slice(0, 60);
  return s
    .toLowerCase()
    .split(" ")
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ")
    .slice(0, 60);
}

/** The text a new rule should look for: the vendor's first word, or the whole name when that is short. */
export function ruleKeyword(vendor: string): string {
  const v = squash(vendor);
  const first = v.split(" ")[0] ?? "";
  return first.length >= 4 ? first : v.slice(0, 60);
}

// ─── Rules ───────────────────────────────────────────────────────────────────

const direction = (amount: bigint): RuleDirection => (amount > 0n ? "IN" : "OUT");

/** The rule for a line: the longest matching text wins, and a money-in/out rule beats "either". */
export function pickRule<R extends Rule>(rules: readonly R[], line: Pick<QueueLine, "description" | "amount">): R | undefined {
  const text = squash(line.description);
  return rules
    .filter((r) => r.contains && text.includes(squash(r.contains)) && (r.direction === "ANY" || r.direction === direction(line.amount)))
    .sort((a, b) => b.contains.length - a.contains.length || Number(b.direction !== "ANY") - Number(a.direction !== "ANY"))[0];
}

// ─── Flags ───────────────────────────────────────────────────────────────────

const TRANSFER_WORDS = /\b(?:transfer|xfer|trnsfr)\b|card payment|credit card payment|payment thank you|payment - thank you|autopay|auto pay|\bepay\b/i;

const PERSONAL: { pattern: RegExp; why: string }[] = [
  { pattern: /netflix|spotify|hulu|disney ?\+|disney plus|hbo|apple\.com\/bill|itunes|xbox|playstation|steam games/i, why: "streaming or games" },
  { pattern: /\bgym\b|fitness|peloton/i, why: "gym" },
  { pattern: /venmo|cash app|zelle/i, why: "a payment to a person" },
  { pattern: /liquor|\bwine\b|spirits|tavern|\bpub\b/i, why: "alcohol" },
  { pattern: /salon|\bspa\b|\bnails?\b|barber/i, why: "personal care" },
  { pattern: /pharmacy|\bcvs\b|walgreens/i, why: "pharmacy" },
  { pattern: /\bgolf\b|country club|cinema|theater|theatre|ticketmaster/i, why: "entertainment" },
  { pattern: /airline|airlines|\bhotel\b|airbnb|resort/i, why: "travel" },
];

/** Why a charge might be personal, or null. Only a hint: the person decides. */
export function personalReason(description: string): string | null {
  return PERSONAL.find((p) => p.pattern.test(description))?.why ?? null;
}

/** The other side of a transfer between two of the business's own accounts: opposite amount, within 3 days. */
export function transferPair(line: QueueLine, all: readonly QueueLine[]): QueueLine | undefined {
  return all.find((o) => o.id !== line.id && o.accountId !== line.accountId && o.amount === -line.amount && Math.abs(dayNo(o.date) - dayNo(line.date)) <= 3);
}

/** An earlier line on the same account with the same amount and description, a day apart at most. */
export function duplicateOf(line: QueueLine, all: readonly QueueLine[]): QueueLine | undefined {
  const text = squash(line.description);
  return all.find(
    (o) =>
      o.id !== line.id &&
      o.accountId === line.accountId &&
      o.amount === line.amount &&
      squash(o.description) === text &&
      Math.abs(dayNo(o.date) - dayNo(line.date)) <= 1 &&
      (o.date < line.date || (o.date === line.date && o.id < line.id)),
  );
}

// ─── Suggestions ─────────────────────────────────────────────────────────────

export type SuggestContext = {
  accounts: readonly QueueAccount[];
  shops: readonly QueueShop[];
  rules: readonly Rule[];
  /** Every line in the queue (any account), for transfers and duplicates. */
  lines: readonly QueueLine[];
  /** Per statement account: entries already in the books near the lines' dates (amount = debit − credit). */
  book: ReadonlyMap<string, readonly BookLine[]>;
  /** POS deposits near the lines' dates (optional: only with a Square connection). */
  payouts?: readonly QueuePayout[];
};

const money = (cents: bigint) => {
  const a = cents < 0n ? -cents : cents;
  return `$${(a / 100n).toLocaleString("en-US")}.${(a % 100n).toString().padStart(2, "0")}`;
};
const shortDate = (s: string) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;

/** Suggestions for every line, in the order given. */
export function suggestAll(ctx: SuggestContext): Map<string, Suggestion> {
  const out = new Map<string, Suggestion>();
  // Already in the books: per statement account, each recorded entry matches one line at most.
  const inBooks = new Map<string, BookLine>();
  for (const [accountId, book] of ctx.book) {
    const rows = ctx.lines.filter((l) => l.accountId === accountId);
    possibleMatches(rows, book).forEach((m, i) => m && inBooks.set(rows[i].id, m));
  }
  // POS deposits: only bank lines (not cards) not already in the books, each deposit once.
  const accountCode = new Map(ctx.accounts.map((a) => [a.id, a.code]));
  const bankLines = ctx.lines.filter((l) => {
    const code = accountCode.get(l.accountId);
    return code !== undefined && isMoneyAccount(code) && !isCardAccount(code) && !inBooks.has(l.id);
  });
  const deposits = ctx.payouts?.length ? matchPayouts(bankLines, ctx.payouts) : new Map<string, QueuePayout>();
  for (const line of ctx.lines) out.set(line.id, suggestLine(line, ctx, inBooks.get(line.id), deposits.get(line.id)));
  return out;
}

export function suggestLine(line: QueueLine, ctx: SuggestContext, booked?: BookLine, deposit?: QueuePayout): Suggestion {
  const byId = new Map(ctx.accounts.map((a) => [a.id, a]));
  const byCode = new Map(ctx.accounts.map((a) => [a.code, a]));
  const shopIds = new Set(ctx.shops.map((s) => s.id));
  const own = byId.get(line.accountId);
  const vendor = cleanVendor(line.description);
  const flags: Flag[] = [];

  if (booked) flags.push({ kind: "in_books", entryId: booked.entryId, note: `JE-${String(booked.number).padStart(4, "0")} on ${shortDate(booked.date)} already records ${money(booked.amount)} on this account ("${booked.memo}"). Ignore this line unless it's a different payment.` });
  const dup = duplicateOf(line, ctx.lines);
  if (dup) flags.push({ kind: "duplicate", note: `Same amount and description as the line on ${shortDate(dup.date)}: probably the same charge twice.` });

  const shopFromText = matchLocation(line.description, ctx.shops)?.id ?? null;
  const onlyShop = ctx.shops.length === 1 ? ctx.shops[0].id : null;
  const fallbackShop = shopFromText ?? onlyShop;
  const shopPenalty = fallbackShop || ctx.shops.length <= 1 ? 0 : 10;
  const defaultMemo = vendor && squash(vendor) !== squash(line.description) ? `${vendor}: ${line.description}` : line.description;
  const valid = (id: string | null | undefined) => (id && byId.has(id) && id !== line.accountId ? id : null);

  let result: Omit<Suggestion, "flags">;
  const rule = pickRule(ctx.rules, line);
  const pair = transferPair(line, ctx.lines);
  const words = TRANSFER_WORDS.test(line.description);
  const clearing = byCode.get(CARD_CLEARING_CODE);
  if (deposit && clearing && valid(clearing.id)) {
    const when = deposit.arrivalDate ?? deposit.createdAt.toISOString().slice(0, 10);
    result = {
      accountId: clearing.id,
      locationId: deposit.locationId && shopIds.has(deposit.locationId) ? deposit.locationId : fallbackShop,
      vendor: "Square",
      memo: `Square deposit${deposit.shopName ? ` for ${deposit.shopName}` : ""}, ${line.amount < 0n ? "taken" : "paid"} ${shortDate(when)}`,
      confidence: 97,
      source: "payout",
    };
  } else if (rule && valid(rule.accountId)) {
    result = {
      accountId: rule.accountId,
      locationId: rule.locationId && shopIds.has(rule.locationId) ? rule.locationId : fallbackShop,
      vendor: rule.vendor || vendor,
      memo: rule.memo || defaultMemo,
      confidence: 95,
      source: "rule",
      ruleId: rule.id,
    };
  } else if (pair && byId.has(pair.accountId)) {
    const other = byId.get(pair.accountId)!;
    result = { accountId: other.id, locationId: null, vendor, memo: `Transfer: ${line.description}`, confidence: 90, source: "transfer" };
    // Both statements show the same move. The line on the lower-numbered account records it; the other is left out.
    if (own && other.code < own.code) flags.push({ kind: "duplicate", note: `The same transfer is on ${other.code} ${other.name} (${shortDate(pair.date)}). Approving that line records both sides; ignore this one.` });
  } else if (words && own) {
    // "Card payment" from the bank → the card; a payment received on the card → the bank. Only when there's one choice.
    const cards = ctx.accounts.filter((a) => isCardAccount(a.code) && a.id !== own.id);
    const banks = ctx.accounts.filter((a) => isMoneyAccount(a.code) && !isCardAccount(a.code) && a.id !== own.id);
    const choice = isCardAccount(own.code) ? (banks.length === 1 ? banks[0] : null) : line.amount < 0n && cards.length === 1 ? cards[0] : null;
    result = choice
      ? { accountId: choice.id, locationId: null, vendor, memo: `Transfer: ${line.description}`, confidence: 75, source: "transfer" }
      : { accountId: null, locationId: null, vendor, memo: defaultMemo, confidence: 0, source: "none" };
  } else if (line.ai && valid(line.ai.accountId)) {
    result = {
      accountId: line.ai.accountId,
      locationId: line.ai.locationId && shopIds.has(line.ai.locationId) ? line.ai.locationId : fallbackShop,
      vendor: line.ai.vendor?.trim() || vendor,
      memo: line.ai.memo?.trim() || defaultMemo,
      confidence: Math.max(0, Math.min(85, line.ai.confidence ?? 50)),
      source: "ai",
    };
  } else {
    const code = suggestCategory(line.description, line.amount);
    const account = code ? byCode.get(code) : undefined;
    result = account && valid(account.id)
      ? { accountId: account.id, locationId: fallbackShop, vendor, memo: defaultMemo, confidence: 60 - shopPenalty, source: "built_in" }
      : { accountId: null, locationId: fallbackShop, vendor, memo: defaultMemo, confidence: 0, source: "none" };
  }

  const chosen = result.accountId ? byId.get(result.accountId) : undefined;
  if (result.source === "payout") {
    flags.push({ kind: "transfer", note: "Matches a deposit Square made: card sales already in the books moving from Card deposits in transit to the bank." });
  } else if (words || pair || (chosen && isMoneyAccount(chosen.code))) {
    flags.push({ kind: "transfer", note: "Money moving between the business's own accounts: recorded as a transfer, not income or an expense." });
  }
  const personal = line.amount < 0n ? personalReason(line.description) : null;
  if (personal && result.source !== "rule") flags.push({ kind: "personal", note: `Possibly personal (${personal}). Check before recording it as a business cost.` });
  return { ...result, flags };
}

/** "Approve all" leaves out lines a person should look at one by one. */
export function approvableInBulk(s: Suggestion): boolean {
  return !!s.accountId && !s.flags.some((f) => f.kind === "duplicate" || f.kind === "in_books" || f.kind === "personal");
}

// ─── Approving ───────────────────────────────────────────────────────────────

export type Decision = { lineId: string; accountId: string; locationId: string | null; vendor: string; memo: string };

/** Reads one row of the review table. Values come from the browser, so everything is checked. */
export function readDecision(
  get: (name: string) => string | null,
  line: Pick<QueueLine, "id" | "accountId">,
  accounts: readonly QueueAccount[],
  shops: readonly QueueShop[],
): Decision | { error: string } {
  const accountId = (get(`account_${line.id}`) ?? "").trim();
  const locationId = (get(`shop_${line.id}`) ?? "").trim() || null;
  const vendor = (get(`vendor_${line.id}`) ?? "").trim().slice(0, 80);
  const memo = (get(`memo_${line.id}`) ?? "").trim();
  if (!accountId) return { error: "Choose an account." };
  if (!accounts.some((a) => a.id === accountId)) return { error: "That account isn't in this company." };
  if (accountId === line.accountId) return { error: "Choose a different account from the statement's own." };
  if (locationId && !shops.some((s) => s.id === locationId)) return { error: "That shop isn't in this company." };
  if (!memo) return { error: "Add a memo." };
  if (memo.length > 200) return { error: "Keep the memo under 200 characters." };
  return { lineId: line.id, accountId, locationId, vendor, memo };
}

/** The entry for an approved line: the statement's account against the chosen one, same shop on both lines. */
export function entryFor(
  line: Pick<QueueLine, "accountId" | "amount">,
  decision: Pick<Decision, "accountId" | "locationId">,
  accounts: readonly QueueAccount[],
): { kind: "MONEY_IN" | "MONEY_OUT" | "TRANSFER"; lines: LineDraft[] } {
  const category = accounts.find((a) => a.id === decision.accountId);
  const amount = line.amount < 0n ? -line.amount : line.amount;
  const base = { amount, locationId: decision.locationId };
  const lines =
    line.amount > 0n
      ? moneyInLines({ ...base, depositAccountId: line.accountId, categoryAccountId: decision.accountId })
      : moneyOutLines({ ...base, paidFromAccountId: line.accountId, categoryAccountId: decision.accountId });
  const kind = category && isMoneyAccount(category.code) ? "TRANSFER" : line.amount > 0n ? "MONEY_IN" : "MONEY_OUT";
  return { kind, lines };
}

/** When a person changed a suggestion: the rule to offer saving ("contains sysco → 5000"). Null when nothing changed. */
export function ruleOffer(line: Pick<QueueLine, "description" | "amount">, decision: Pick<Decision, "accountId" | "locationId" | "vendor">, s: Pick<Suggestion, "accountId" | "locationId" | "source">) {
  if (s.source === "rule" && s.accountId === decision.accountId && s.locationId === decision.locationId) return null;
  if (s.accountId === decision.accountId && s.locationId === decision.locationId) return null;
  return { contains: ruleKeyword(decision.vendor || cleanVendor(line.description)), direction: direction(line.amount), accountId: decision.accountId, locationId: decision.locationId };
}

export type RuleInput = { contains: string; direction: RuleDirection; accountId: string; locationId: string | null; vendor: string | null; memo: string | null };

/** Reads the rule form. */
export function readRule(get: (name: string) => string | null, accounts: readonly QueueAccount[], shops: readonly QueueShop[]): RuleInput | { error: string } {
  const contains = squash(get("contains") ?? "");
  const dir = (get("direction") ?? "ANY").toUpperCase();
  const accountId = (get("account") ?? "").trim();
  const locationId = (get("shop") ?? "").trim() || null;
  const vendor = (get("vendor") ?? "").trim().slice(0, 80) || null;
  const memo = (get("memo") ?? "").trim().slice(0, 200) || null;
  if (contains.length < 2) return { error: "Type at least 2 letters the description must contain." };
  if (contains.length > 60) return { error: "Keep the text under 60 characters." };
  if (dir !== "ANY" && dir !== "IN" && dir !== "OUT") return { error: "Choose money in, money out or either." };
  const account = accounts.find((a) => a.id === accountId);
  if (!account) return { error: "Choose an account." };
  if (locationId && !shops.some((s) => s.id === locationId)) return { error: "That shop isn't in this company." };
  return { contains, direction: dir, accountId, locationId, vendor, memo };
}

// ─── Asking the AI (optional, AI mode only) ─────────────────────────────────

/** At most this many lines in one request, to keep each request small. */
export const AI_BATCH = 40;

/** What the AI sees: only the line's date, description and amount, plus the chart of accounts and shop names. */
export function aiPrompt(lines: readonly QueueLine[], accounts: readonly QueueAccount[], shops: readonly QueueShop[]) {
  const choices = accounts.map((a) => `${a.code} ${a.name} (${a.type.toLowerCase()})`);
  const system = [
    "You categorize bank and credit card statement lines for a small business's bookkeeping.",
    "For each line, pick the account it belongs to from the chart of accounts, the shop it is for (or none when it can't be told or is for the whole business), a short vendor name and a short memo.",
    "Money out is usually a cost; money in is usually sales or a refund. Payments between the business's own bank and card accounts are transfers: use that bank or card account.",
    "Confidence is 0 to 100: how sure you are of the account. Use a low number when unsure; never invent a vendor.",
    "A person reviews every suggestion before anything is recorded.",
  ].join(" ");
  const user = [
    `Chart of accounts:\n${choices.join("\n")}`,
    `Shops: ${shops.length ? shops.map((s) => s.code ? `${s.code} ${s.name}` : s.name).join("; ") : "(one location)"}`,
    `Lines (n, date, amount: negative = money out, description):\n${lines.map((l, i) => `${i + 1}. ${l.date} ${l.amount < 0n ? "-" : ""}${money(l.amount).slice(1)} ${l.description.slice(0, 200)}`).join("\n")}`,
  ].join("\n\n");
  return { system, user };
}

/** The JSON shape the AI must answer in (structured outputs). */
export function aiSchema(accounts: readonly QueueAccount[], shops: readonly QueueShop[]) {
  return {
    type: "object",
    properties: {
      lines: {
        type: "array",
        items: {
          type: "object",
          properties: {
            n: { type: "integer" },
            account: { type: "string", enum: accounts.map((a) => a.code) },
            shop: { type: "string", enum: ["", ...shops.map((s) => s.code ?? s.name)] },
            vendor: { type: "string" },
            memo: { type: "string" },
            confidence: { type: "integer" },
          },
          required: ["n", "account", "shop", "vendor", "memo", "confidence"],
          additionalProperties: false,
        },
      },
    },
    required: ["lines"],
    additionalProperties: false,
  } as const;
}

/** Reads the AI's answer, keeping only what makes sense (known accounts and shops, lines that were asked about). */
export function readAiReply(text: string, lines: readonly QueueLine[], accounts: readonly QueueAccount[], shops: readonly QueueShop[]): Map<string, AiGuess> {
  const out = new Map<string, AiGuess>();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return out;
  }
  const items = (parsed as { lines?: unknown })?.lines;
  if (!Array.isArray(items)) return out;
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const line = typeof r.n === "number" && Number.isInteger(r.n) ? lines[r.n - 1] : undefined;
    if (!line || out.has(line.id)) continue;
    const account = accounts.find((a) => a.code === r.account);
    if (!account || account.id === line.accountId) continue;
    const shop = typeof r.shop === "string" && r.shop ? shops.find((s) => (s.code ?? s.name) === r.shop) : undefined;
    const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
    const confidence = typeof r.confidence === "number" && Number.isFinite(r.confidence) ? Math.max(0, Math.min(100, Math.round(r.confidence))) : null;
    out.set(line.id, { accountId: account.id, locationId: shop?.id ?? null, vendor: text(r.vendor, 80), memo: text(r.memo, 200), confidence });
  }
  return out;
}

// ─── Splitting one line across accounts or shops ────────────────────────────

/** Most parts one statement line can be split into. */
export const MAX_SPLIT = 6;
export type SplitPart = { accountId: string; locationId: string | null; amount: bigint };

/**
 * Reads a split (split_<line>_amount_<i>, _account_<i>, _shop_<i>): at least two parts, each above
 * zero with an income or cost account (not a bank or card: that's a transfer), adding up to the line.
 */
export function readSplit(
  get: (name: string) => string | null,
  line: Pick<QueueLine, "id" | "amount">,
  accounts: readonly QueueAccount[],
  shops: readonly QueueShop[],
  parseCents: (text: string) => bigint | null,
): SplitPart[] | { error: string } {
  const parts: SplitPart[] = [];
  for (let i = 0; i < MAX_SPLIT; i++) {
    const amountText = (get(`split_${line.id}_amount_${i}`) ?? "").trim();
    const accountId = (get(`split_${line.id}_account_${i}`) ?? "").trim();
    const locationId = (get(`split_${line.id}_shop_${i}`) ?? "").trim() || null;
    if (!amountText && !accountId) continue;
    const amount = parseCents(amountText);
    if (amount === null || amount <= 0n) return { error: `Split part ${i + 1}: type an amount above zero, like 12.50.` };
    const account = accounts.find((a) => a.id === accountId);
    if (!account) return { error: `Split part ${i + 1}: choose an account.` };
    if (isMoneyAccount(account.code)) return { error: `Split part ${i + 1}: a bank or card account makes it a transfer; don't split transfers.` };
    if (locationId && !shops.some((s) => s.id === locationId)) return { error: `Split part ${i + 1}: that shop isn't in this company.` };
    parts.push({ accountId, locationId, amount });
  }
  if (parts.length < 2) return { error: "A split needs at least two parts." };
  const total = line.amount < 0n ? -line.amount : line.amount;
  const sum = parts.reduce((s, p) => s + p.amount, 0n);
  if (sum !== total) {
    const diff = total - sum;
    const show = (c: bigint) => `${c < 0n ? "-" : ""}${(c < 0n ? -c : c) / 100n}.${String((c < 0n ? -c : c) % 100n).padStart(2, "0")}`;
    return { error: `The parts add up to ${show(sum)} but the line is ${show(total)} (${diff > 0n ? `${show(diff)} short` : `${show(-diff)} over`}).` };
  }
  return parts;
}

/** One entry for a split line: each part against its account and shop, the statement account taking its share at the same shop. */
export function splitEntryFor(line: Pick<QueueLine, "accountId" | "amount">, parts: readonly SplitPart[]): { kind: "MONEY_IN" | "MONEY_OUT"; lines: LineDraft[] } {
  const lines = parts.flatMap((p) =>
    line.amount > 0n
      ? moneyInLines({ amount: p.amount, locationId: p.locationId, depositAccountId: line.accountId, categoryAccountId: p.accountId })
      : moneyOutLines({ amount: p.amount, locationId: p.locationId, paidFromAccountId: line.accountId, categoryAccountId: p.accountId }),
  );
  return { kind: line.amount > 0n ? "MONEY_IN" : "MONEY_OUT", lines };
}
