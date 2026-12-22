import { describe, expect, test } from "vitest";
import {
  aiPrompt,
  aiSchema,
  approvableInBulk,
  cleanVendor,
  entryFor,
  personalReason,
  pickRule,
  readAiReply,
  readDecision,
  readRule,
  ruleKeyword,
  ruleOffer,
  suggestAll,
  type QueueAccount,
  type QueueLine,
  type Rule,
  type SuggestContext,
} from "@/modules/bookkeeping/expense-agent";

const accounts: QueueAccount[] = [
  { id: "bank", code: "1010", name: "Operating bank account", type: "ASSET" },
  { id: "card", code: "2100", name: "Credit card", type: "LIABILITY" },
  { id: "food", code: "5000", name: "Food cost", type: "EXPENSE" },
  { id: "repairs", code: "6400", name: "Repairs and maintenance", type: "EXPENSE" },
  { id: "rent", code: "6200", name: "Rent", type: "EXPENSE" },
  { id: "utilities", code: "6220", name: "Utilities", type: "EXPENSE" },
  { id: "bankfees", code: "6800", name: "Bank fees", type: "EXPENSE" },
  { id: "sales", code: "4000", name: "Sales", type: "REVENUE" },
];
const shops = [
  { id: "s1", name: "Downtown", code: "S1" },
  { id: "s2", name: "Riverside", code: "S2" },
];
const line = (id: string, description: string, amount: bigint, date = "2026-12-03", accountId = "card"): QueueLine => ({ id, accountId, date, description, amount });
const ctx = (lines: QueueLine[], rules: Rule[] = [], book: SuggestContext["book"] = new Map()): SuggestContext => ({ accounts, shops, rules, lines, book });
const rule = (contains: string, accountId: string, extra: Partial<Rule> = {}): Rule => ({ id: `r-${contains}`, contains, direction: "ANY", accountId, locationId: null, vendor: null, memo: null, ...extra });

describe("vendor names", () => {
  test("bank text becomes a readable name", () => {
    expect(cleanVendor("POS PURCHASE SYSCO FOODS #4421 CHICAGO IL")).toBe("Sysco Foods");
    expect(cleanVendor("SQ *JOES BAKERY 555-1234")).toBe("Joes Bakery");
    expect(cleanVendor("AMAZON.COM*2K4LL1 AMZN.COM/BILL WA")).toBe("Amazon.com");
    expect(cleanVendor("PURCHASE AUTHORIZED ON 12/02 ACME ICE SUPPLY S586234 CARD 1234")).toBe("Acme Ice Supply");
    expect(cleanVendor("12345678")).toBe("12345678");
  });

  test("a rule looks for the vendor's first word, or the whole short name", () => {
    expect(ruleKeyword("Sysco Foods")).toBe("sysco");
    expect(ruleKeyword("Ace Co")).toBe("ace co");
  });
});

describe("rules come first", () => {
  test("the longest matching text wins, and money in/out beats either", () => {
    const rules = [rule("sysco", "food"), rule("sysco repair", "repairs"), rule("sysco", "sales", { id: "in", direction: "IN" })];
    expect(pickRule(rules, line("a", "SYSCO FOODS #1", -100n))?.accountId).toBe("food");
    expect(pickRule(rules, line("a", "SYSCO REPAIR DEPT", -100n))?.accountId).toBe("repairs");
    expect(pickRule(rules, line("a", "SYSCO REFUND", 100n))?.id).toBe("in");
    expect(pickRule(rules, line("a", "OTHER", -100n))).toBeUndefined();
  });

  test("a saved rule beats the built-in guess and the AI, with its shop, vendor and memo", () => {
    const l = { ...line("a", "COMCAST ELECTRIC 123456", -9_900n), ai: { accountId: "rent", locationId: "s2", vendor: "AI", memo: "AI", confidence: 80 } };
    const s = suggestAll(ctx([l], [rule("comcast", "utilities", { locationId: "s1", vendor: "Comcast", memo: "Internet" })])).get("a")!;
    expect(s).toMatchObject({ accountId: "utilities", locationId: "s1", vendor: "Comcast", memo: "Internet", confidence: 95, source: "rule", ruleId: "r-comcast" });
    expect(approvableInBulk(s)).toBe(true);
  });

  test("the AI's guess is used when no rule matches, capped at 85", () => {
    const l = { ...line("a", "MYSTERY VENDOR 9921", -5_000n), ai: { accountId: "repairs", locationId: "s2", vendor: "Mystery", memo: "Fixing", confidence: 99 } };
    expect(suggestAll(ctx([l])).get("a")).toMatchObject({ accountId: "repairs", locationId: "s2", vendor: "Mystery", memo: "Fixing", confidence: 85, source: "ai" });
  });

  test("an AI guess that points at the statement's own account is ignored", () => {
    const l = { ...line("a", "MYSTERY VENDOR", -5_000n), ai: { accountId: "card", locationId: null, vendor: null, memo: null, confidence: 90 } };
    expect(suggestAll(ctx([l])).get("a")?.source).toBe("none");
  });

  test("built-in guesses, with the shop named in the text; lower confidence when no shop can be told", () => {
    const withShop = suggestAll(ctx([line("a", "CITY ELECTRIC CO RIVERSIDE", -12_000n)])).get("a")!;
    expect(withShop).toMatchObject({ accountId: "utilities", locationId: "s2", confidence: 60, source: "built_in" });
    const noShop = suggestAll(ctx([line("b", "CITY ELECTRIC CO", -12_000n)])).get("b")!;
    expect(noShop).toMatchObject({ accountId: "utilities", locationId: null, confidence: 50 });
    const unknown = suggestAll(ctx([line("c", "ZQX 77", -1_000n)])).get("c")!;
    expect(unknown).toMatchObject({ accountId: null, confidence: 0, source: "none" });
    expect(approvableInBulk(unknown)).toBe(false);
  });

  test("the memo keeps the bank's text after the vendor", () => {
    expect(suggestAll(ctx([line("a", "POS PURCHASE SYSCO FOODS #4421", -100n)])).get("a")?.memo).toBe("Sysco Foods: POS PURCHASE SYSCO FOODS #4421");
  });
});

describe("flags", () => {
  test("a transfer seen on both statements is recorded once, from the lower-numbered account", () => {
    const bank = line("b", "ONLINE PAYMENT TO CARD", -50_000n, "2026-12-05", "bank");
    const card = line("c", "PAYMENT THANK YOU", 50_000n, "2026-12-06", "card");
    const s = suggestAll(ctx([bank, card]));
    expect(s.get("b")).toMatchObject({ accountId: "card", source: "transfer", confidence: 90 });
    expect(s.get("b")!.flags.map((f) => f.kind)).toEqual(["transfer"]);
    expect(approvableInBulk(s.get("b")!)).toBe(true);
    expect(s.get("c")).toMatchObject({ accountId: "bank", source: "transfer" });
    expect(s.get("c")!.flags.map((f) => f.kind)).toContain("duplicate");
    expect(approvableInBulk(s.get("c")!)).toBe(false);
  });

  test("transfer words alone pick the only card or bank account", () => {
    expect(suggestAll(ctx([line("b", "CREDIT CARD PAYMENT", -20_000n, "2026-12-05", "bank")])).get("b")).toMatchObject({ accountId: "card", confidence: 75, source: "transfer" });
    expect(suggestAll(ctx([line("c", "AUTOPAY RECEIVED", 20_000n)])).get("c")).toMatchObject({ accountId: "bank", source: "transfer" });
  });

  test("the same charge twice: the second is flagged and left out of Approve all", () => {
    const a = line("a", "ACME ICE SUPPLY", -4_200n, "2026-12-03");
    const b = line("b", "ACME  ice supply", -4_200n, "2026-12-04");
    const s = suggestAll(ctx([a, b]));
    expect(s.get("a")!.flags).toEqual([]);
    expect(s.get("b")!.flags[0].kind).toBe("duplicate");
    expect(s.get("b")!.flags[0].note).toContain("12/3");
  });

  test("a line already in the books is flagged with the entry", () => {
    const book = new Map([["card", [{ entryId: "e1", number: 42, date: "2026-12-02", memo: "Ice", amount: -4_200n }]]]);
    const s = suggestAll(ctx([line("a", "ACME ICE SUPPLY", -4_200n)], [], book)).get("a")!;
    expect(s.flags[0]).toMatchObject({ kind: "in_books", entryId: "e1" });
    expect(s.flags[0].note).toContain("JE-0042");
    expect(approvableInBulk(s)).toBe(false);
  });

  test("possible personal charges are flagged, unless a saved rule says otherwise", () => {
    expect(personalReason("NETFLIX.COM 866-579")).toBe("streaming or games");
    expect(personalReason("VENMO PAYMENT JOHN")).toBe("a payment to a person");
    expect(personalReason("SYSCO FOODS")).toBeNull();
    const flagged = suggestAll(ctx([line("a", "NETFLIX.COM", -1_599n)])).get("a")!;
    expect(flagged.flags.map((f) => f.kind)).toEqual(["personal"]);
    expect(approvableInBulk(flagged)).toBe(false);
    const ruled = suggestAll(ctx([line("a", "NETFLIX.COM", -1_599n)], [rule("netflix", "utilities")])).get("a")!;
    expect(ruled.flags).toEqual([]);
    // Money in is never "personal".
    expect(suggestAll(ctx([line("b", "VENMO CASHOUT", 1_000n)])).get("b")!.flags).toEqual([]);
  });
});

describe("approving", () => {
  const form = (values: Record<string, string>) => (name: string) => values[name] ?? null;

  test("reads a row and checks it", () => {
    const l = { id: "x", accountId: "card" };
    expect(readDecision(form({ account_x: "food", shop_x: "s1", vendor_x: "Sysco", memo_x: "Ice cream mix" }), l, accounts, shops)).toEqual({ lineId: "x", accountId: "food", locationId: "s1", vendor: "Sysco", memo: "Ice cream mix" });
    expect(readDecision(form({ memo_x: "m" }), l, accounts, shops)).toEqual({ error: "Choose an account." });
    expect(readDecision(form({ account_x: "nope", memo_x: "m" }), l, accounts, shops)).toEqual({ error: "That account isn't in this company." });
    expect(readDecision(form({ account_x: "card", memo_x: "m" }), l, accounts, shops)).toEqual({ error: "Choose a different account from the statement's own." });
    expect(readDecision(form({ account_x: "food", shop_x: "elsewhere", memo_x: "m" }), l, accounts, shops)).toEqual({ error: "That shop isn't in this company." });
    expect(readDecision(form({ account_x: "food" }), l, accounts, shops)).toEqual({ error: "Add a memo." });
  });

  test("money out on a card: the cost against the card, same shop on both lines", () => {
    expect(entryFor({ accountId: "card", amount: -4_200n }, { accountId: "food", locationId: "s1" }, accounts)).toEqual({
      kind: "MONEY_OUT",
      lines: [
        { accountId: "food", locationId: "s1", debit: 4_200n, credit: 0n },
        { accountId: "card", locationId: "s1", debit: 0n, credit: 4_200n },
      ],
    });
  });

  test("money in, and transfers between own accounts", () => {
    expect(entryFor({ accountId: "bank", amount: 10_000n }, { accountId: "sales", locationId: null }, accounts).kind).toBe("MONEY_IN");
    const t = entryFor({ accountId: "bank", amount: -50_000n }, { accountId: "card", locationId: null }, accounts);
    expect(t.kind).toBe("TRANSFER");
    expect(t.lines[0]).toEqual({ accountId: "card", locationId: null, debit: 50_000n, credit: 0n });
  });

  test("a changed suggestion offers a rule; an accepted one doesn't", () => {
    const l = line("a", "POS PURCHASE SYSCO FOODS #44", -100n);
    expect(ruleOffer(l, { accountId: "food", locationId: null, vendor: "Sysco Foods" }, { accountId: "repairs", locationId: null, source: "built_in" })).toEqual({ contains: "sysco", direction: "OUT", accountId: "food", locationId: null });
    expect(ruleOffer(l, { accountId: "food", locationId: null, vendor: "" }, { accountId: null, locationId: null, source: "none" })?.contains).toBe("sysco");
    expect(ruleOffer(l, { accountId: "food", locationId: "s1", vendor: "Sysco" }, { accountId: "food", locationId: "s1", source: "ai" })).toBeNull();
    expect(ruleOffer(l, { accountId: "food", locationId: "s2", vendor: "Sysco" }, { accountId: "food", locationId: "s1", source: "rule" })).not.toBeNull();
  });

  test("reads the rule form", () => {
    expect(readRule(form({ contains: "  SYSCO   Foods ", direction: "out", account: "food", shop: "", vendor: "Sysco" }), accounts, shops)).toEqual({ contains: "sysco foods", direction: "OUT", accountId: "food", locationId: null, vendor: "Sysco", memo: null });
    expect(readRule(form({ contains: "s", account: "food" }), accounts, shops)).toEqual({ error: "Type at least 2 letters the description must contain." });
    expect(readRule(form({ contains: "sysco", direction: "sideways", account: "food" }), accounts, shops)).toEqual({ error: "Choose money in, money out or either." });
    expect(readRule(form({ contains: "sysco" }), accounts, shops)).toEqual({ error: "Choose an account." });
  });
});

describe("asking the AI", () => {
  const lines = [line("a", "MYSTERY VENDOR 1", -5_000n), line("b", "ANOTHER ONE", 2_500n)];

  test("the prompt has only dates, amounts, descriptions, accounts and shop names", () => {
    const p = aiPrompt(lines, accounts, shops);
    expect(p.user).toContain("1. 2026-12-03 -50.00 MYSTERY VENDOR 1");
    expect(p.user).toContain("2. 2026-12-03 25.00 ANOTHER ONE");
    expect(p.user).toContain("5000 Food cost (expense)");
    expect(p.user).toContain("S2 Riverside");
    expect(p.system).toContain("A person reviews every suggestion");
  });

  test("the answer shape lists only this company's accounts and shops", () => {
    const schema = aiSchema(accounts, shops);
    expect(schema.properties.lines.items.properties.account.enum).toContain("5000");
    expect(schema.properties.lines.items.properties.shop.enum).toEqual(["", "S1", "S2"]);
  });

  test("keeps only sensible answers", () => {
    const reply = JSON.stringify({
      lines: [
        { n: 1, account: "6400", shop: "S2", vendor: "Mystery Co", memo: "Freezer fix", confidence: 140 },
        { n: 1, account: "5000", shop: "", vendor: "again", memo: "", confidence: 10 },
        { n: 2, account: "9999", shop: "", vendor: "", memo: "", confidence: 50 },
        { n: 7, account: "5000", shop: "", vendor: "", memo: "", confidence: 50 },
      ],
    });
    const got = readAiReply(reply, lines, accounts, shops);
    expect([...got.keys()]).toEqual(["a"]);
    expect(got.get("a")).toEqual({ accountId: "repairs", locationId: "s2", vendor: "Mystery Co", memo: "Freezer fix", confidence: 100 });
    expect(readAiReply("not json", lines, accounts, shops).size).toBe(0);
  });
});

describe("splitting a line", () => {
  const accounts = [
    { id: "bank", code: "1010", name: "Checking", type: "ASSET" },
    { id: "food", code: "5000", name: "Food", type: "COST_OF_SALES" },
    { id: "supplies", code: "6400", name: "Supplies", type: "EXPENSE" },
  ];
  const shops = [{ id: "s1", name: "Downtown", code: "S1" }, { id: "s2", name: "Mall", code: "S2" }];
  const cents = (t: string) => (/^\d+(\.\d{1,2})?$/.test(t) ? BigInt(Math.round(Number(t) * 100)) : null);
  const form = (v: Record<string, string>) => (n: string) => v[n] ?? null;
  test("reads parts that add up to the line", async () => {
    const { readSplit } = await import("@/modules/bookkeeping/expense-agent");
    const line = { id: "L", amount: -10000n };
    const parts = readSplit(form({ split_L_amount_0: "60", split_L_account_0: "food", split_L_shop_0: "s1", split_L_amount_1: "40.00", split_L_account_1: "supplies", split_L_shop_1: "s2" }), line, accounts, shops, cents);
    expect(parts).toEqual([{ accountId: "food", locationId: "s1", amount: 6000n }, { accountId: "supplies", locationId: "s2", amount: 4000n }]);
    expect(readSplit(form({ split_L_amount_0: "60", split_L_account_0: "food", split_L_amount_1: "30", split_L_account_1: "supplies" }), line, accounts, shops, cents)).toEqual({ error: "The parts add up to 90.00 but the line is 100.00 (10.00 short)." });
    expect(readSplit(form({ split_L_amount_0: "100", split_L_account_0: "food" }), line, accounts, shops, cents)).toEqual({ error: "A split needs at least two parts." });
    expect(readSplit(form({ split_L_amount_0: "50", split_L_account_0: "bank", split_L_amount_1: "50", split_L_account_1: "food" }), line, accounts, shops, cents)).toMatchObject({ error: expect.stringMatching(/transfer/) });
    expect(readSplit(form({ split_L_amount_0: "50", split_L_account_0: "food", split_L_shop_0: "elsewhere", split_L_amount_1: "50", split_L_account_1: "food" }), line, accounts, shops, cents)).toMatchObject({ error: expect.stringMatching(/shop/) });
  });
  test("makes one balanced entry with a line per part", async () => {
    const { splitEntryFor } = await import("@/modules/bookkeeping/expense-agent");
    const out = splitEntryFor({ accountId: "bank", amount: -10000n }, [{ accountId: "food", locationId: "s1", amount: 6000n }, { accountId: "supplies", locationId: "s2", amount: 4000n }]);
    expect(out.kind).toBe("MONEY_OUT");
    expect(out.lines).toEqual([
      { accountId: "food", locationId: "s1", debit: 6000n, credit: 0n },
      { accountId: "bank", locationId: "s1", debit: 0n, credit: 6000n },
      { accountId: "supplies", locationId: "s2", debit: 4000n, credit: 0n },
      { accountId: "bank", locationId: "s2", debit: 0n, credit: 4000n },
    ]);
    const inn = splitEntryFor({ accountId: "bank", amount: 500n }, [{ accountId: "food", locationId: null, amount: 200n }, { accountId: "supplies", locationId: null, amount: 300n }]);
    expect(inn.kind).toBe("MONEY_IN");
    expect(inn.lines[0]).toEqual({ accountId: "bank", locationId: null, debit: 200n, credit: 0n });
  });
});
