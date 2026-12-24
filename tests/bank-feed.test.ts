// SimpleFIN bank feed: tokens, the Access URL, reading the account set, fetch windows and matching.
import { describe, expect, test } from "vitest";
import {
  accountsUrl,
  allowedUrl,
  balanceDifference,
  feedBalanceNote,
  basicAuth,
  clean,
  feedRef,
  fetchRange,
  mappingProblem,
  pendingSummary,
  queueable,
  readPendingItems,
  readAccessUrl,
  readAccountSet,
  readSetupToken,
  statusProblem,
  toCents,
} from "@/modules/bookkeeping/bank-feed";

const b64 = (s: string) => Buffer.from(s).toString("base64");

describe("hosts", () => {
  test("only https SimpleFIN hosts; local http only outside production", () => {
    expect(allowedUrl("https://bridge.simplefin.org/simplefin/claim/x", true)).not.toBeNull();
    expect(allowedUrl("https://beta-bridge.simplefin.org/x", true)).not.toBeNull();
    expect(allowedUrl("http://bridge.simplefin.org/x", true)).toBeNull();
    expect(allowedUrl("https://simplefin.org.evil.com/x", true)).toBeNull();
    expect(allowedUrl("https://evilsimplefin.org/x", true)).toBeNull();
    expect(allowedUrl("http://127.0.0.1:4010/claim", false)).not.toBeNull();
    expect(allowedUrl("http://127.0.0.1:4010/claim", true)).toBeNull();
    expect(allowedUrl("http://169.254.169.254/latest", false)).toBeNull();
  });
});

describe("setup tokens", () => {
  test("the demo token decodes to its claim URL", () => {
    expect(readSetupToken(b64("https://bridge.simplefin.org/simplefin/claim/demo"), true)).toEqual({ claimUrl: "https://bridge.simplefin.org/simplefin/claim/demo" });
  });
  test("spaces and line breaks from copying are ignored", () => {
    const t = b64("https://bridge.simplefin.org/simplefin/claim/abc");
    expect(readSetupToken(`  ${t.slice(0, 10)}\n${t.slice(10)} `, true)).toEqual({ claimUrl: "https://bridge.simplefin.org/simplefin/claim/abc" });
  });
  test("refuses empty, garbage, other hosts and Access URLs", () => {
    expect(readSetupToken("", true)).toHaveProperty("error");
    expect(readSetupToken("not a token!", true)).toHaveProperty("error");
    expect(readSetupToken(b64("https://example.com/claim/x"), true)).toHaveProperty("error");
    expect(readSetupToken(b64("https://u:p@bridge.simplefin.org/simplefin"), true)).toHaveProperty("error");
  });
});

describe("access URL", () => {
  test("credentials are split off the address", () => {
    const a = readAccessUrl("https://user:p%40ss@bridge.simplefin.org/simplefin", true)!;
    expect(a).toEqual({ base: "https://bridge.simplefin.org/simplefin", username: "user", password: "p@ss" });
    expect(basicAuth(a)).toBe(`Basic ${b64("user:p@ss")}`);
  });
  test("refused without credentials or on another host", () => {
    expect(readAccessUrl("https://bridge.simplefin.org/simplefin", true)).toBeNull();
    expect(readAccessUrl("https://u:p@example.com/simplefin", true)).toBeNull();
  });
  test("accounts URL: unix seconds, end the day after", () => {
    const a = { base: "https://bridge.simplefin.org/simplefin", username: "u", password: "p" };
    expect(accountsUrl(a, { from: "2026-12-01", through: "2026-12-23" })).toBe(
      "https://bridge.simplefin.org/simplefin/accounts?pending=1&start-date=1796083200&end-date=1798070400",
    );
    expect(accountsUrl(a, "balances")).toBe("https://bridge.simplefin.org/simplefin/accounts?balances-only=1");
  });
});

describe("fetch window", () => {
  test("60 days the first time", () => expect(fetchRange(null, "2026-12-23")).toEqual({ from: "2026-10-25", through: "2026-12-23" }));
  test("10 days before the last day fetched", () => expect(fetchRange("2026-12-22", "2026-12-23")).toEqual({ from: "2026-12-12", through: "2026-12-23" }));
  test("never more than 60 days", () => expect(fetchRange("2026-01-01", "2026-12-23").from).toBe("2026-10-25"));
});

describe("amounts and text", () => {
  test("decimal strings to cents", () => {
    expect(toCents("-12.34")).toBe(-1234n);
    expect(toCents("1500")).toBe(150_000n);
    expect(toCents("0.5")).toBe(50n);
    expect(toCents("0.005")).toBe(1n);
    expect(toCents("-0.004")).toBe(0n);
    expect(toCents("+3.10")).toBe(310n);
    expect(toCents("1,000.00")).toBeNull();
    expect(toCents("abc")).toBeNull();
    expect(toCents(undefined)).toBeNull();
  });
  test("control and direction characters removed, length capped", () => {
    expect(clean("AMAZON\u0000 MKTP\u202e  US")).toBe("AMAZON MKTP US");
    expect(clean("x".repeat(500), 10)).toBe("xxxxxxxxxx");
    expect(clean(42)).toBe("");
  });
});

describe("the account set", () => {
  const set = {
    errlist: [{ code: "con.auth", msg: "Chase needs you to sign in again.", conn_id: "c1" }],
    errors: ["Chase needs you to sign in again."],
    connections: [{ conn_id: "c1", name: "Chase", org_id: "o", sfin_url: "https://x" }],
    accounts: [
      {
        id: "ACT-1",
        name: "Business Checking",
        conn_id: "c1",
        currency: "USD",
        balance: "10250.75",
        "available-balance": "10000.00",
        "balance-date": 1797940800,
        transactions: [
          { id: "T1", posted: 1797768000, amount: "-45.10", description: "SYSCO FOODS" },
          { id: "T2", posted: 0, amount: "-9.99", description: "PENDING THING", pending: true },
          { id: "T3", posted: 1797854400, amount: "1200.00", description: "", payee: "Square payout" },
          { id: "T4", posted: 1797854400, amount: "0.00", description: "Zero" },
          { id: "", posted: 1797854400, amount: "5", description: "No id" },
          { id: "T5", posted: 1797854400, amount: "five", description: "Bad amount" },
        ],
      },
      { id: "ACT-2", name: "Card", org: { name: "Old bank" }, currency: "CAD", balance: "-50", "balance-date": 1797940800 },
      "junk",
    ],
  };
  test("reads accounts, balances and transactions; skips malformed ones", () => {
    const r = readAccountSet(set);
    if ("error" in r) throw new Error(r.error);
    expect(r.messages).toEqual(["Chase needs you to sign in again."]);
    expect(r.accounts).toHaveLength(2);
    const [a, b] = r.accounts;
    expect(a).toMatchObject({ id: "ACT-1", name: "Business Checking", orgName: "Chase", balance: 1_025_075n, availableBalance: 1_000_000n, balanceDate: "2026-12-22" });
    // T2 is pending with no date: left out (pending lines are never queued anyway).
    expect(a.transactions.map((t) => t.id)).toEqual(["T1", "T3", "T4"]);
    expect(a.transactions[0]).toEqual({ id: "T1", date: "2026-12-20", amount: -4510n, description: "SYSCO FOODS", pending: false });
    expect(a.transactions[1].description).toBe("Square payout");
    expect(b).toMatchObject({ orgName: "Old bank", currency: "CAD", balance: -5000n });
  });
  test("only posted, non-zero lines in the books' currency are queued", () => {
    const r = readAccountSet(set);
    if ("error" in r) throw new Error(r.error);
    expect(queueable(r.accounts[0], "usd").map((t) => t.id)).toEqual(["T1", "T3"]);
    expect(queueable(r.accounts[1], "USD")).toEqual([]);
  });
  test("an answer without accounts isn't understood", () => {
    expect(readAccountSet({ errors: [] })).toHaveProperty("error");
    expect(readAccountSet(null)).toHaveProperty("error");
  });
  test("one queue ref per SimpleFIN transaction", () => expect(feedRef("T1")).toBe("sfin:T1"));
});

describe("problems and matching", () => {
  test("a used token warns it may be compromised", () => {
    expect(statusProblem(403, true)).toMatch(/already used.*disable it at SimpleFIN Bridge/);
    expect(statusProblem(403, false)).toMatch(/connect again/);
    expect(statusProblem(402, false)).toMatch(/payment is required/);
  });
  test("only bank and card accounts, each once", () => {
    expect(mappingProblem("1010", null)).toBeNull();
    expect(mappingProblem("2110", null)).toBeNull();
    expect(mappingProblem(null, null)).toBeNull();
    expect(mappingProblem("6000", null)).toMatch(/bank or cash/);
    expect(mappingProblem("1010", "Checking")).toMatch(/already gets Checking/);
  });
  test("bank balance vs books; a card's negative balance is an amount owed", () => {
    expect(balanceDifference(100_000n, 90_000n, false)).toBe(10_000n);
    expect(balanceDifference(-5_000n, 5_000n, true)).toBe(0n);
    expect(balanceDifference(null, 5_000n, false)).toBeNull();
  });
});

describe("feedBalanceNote", () => {
  const fmt = (c: bigint) => `$${(Number(c) / 100).toFixed(2)}`;
  test("bank account matching", () => {
    expect(feedBalanceNote({ bank: 100_000n, bankDate: "Dec 22", books: 100_000n, isCard: false, waiting: 0, fmt })).toEqual({
      text: "Bank: $1000.00 on Dec 22 · books match",
      tone: "good",
    });
  });
  test("bank account with lines waiting", () => {
    expect(feedBalanceNote({ bank: 100_000n, bankDate: "Dec 22", books: 90_000n, isCard: false, waiting: 3, fmt })).toEqual({
      text: "Bank: $1000.00 on Dec 22 · books $100.00 lower (3 lines wait in the Review queue)",
      tone: "warn",
    });
    expect(feedBalanceNote({ bank: 100_000n, bankDate: "Dec 22", books: 100_500n, isCard: false, waiting: 1, fmt }).text).toBe(
      "Bank: $1000.00 on Dec 22 · books $5.00 higher (1 line waits in the Review queue)",
    );
  });
  test("card: SimpleFIN reports owed as negative", () => {
    expect(feedBalanceNote({ bank: -5_000n, bankDate: "Dec 22", books: 5_000n, isCard: true, waiting: 0, fmt }).text).toBe("Bank: owed $50.00 on Dec 22 · books match");
    expect(feedBalanceNote({ bank: -7_000n, bankDate: "Dec 22", books: 5_000n, isCard: true, waiting: 0, fmt }).text).toBe(
      "Bank: owed $70.00 on Dec 22 · bank says $20.00 more owed",
    );
    expect(feedBalanceNote({ bank: 5_000n, bankDate: "Dec 22", books: 5_000n, isCard: false, waiting: 0, fmt, pending: { count: 2, total: -1_975n } }).text).toBe(
      "Bank: $50.00 on Dec 22 · books match · 2 pending at the bank ($-19.75)",
    );
  });
});

describe("pending transactions", () => {
  const set = {
    accounts: [
      {
        id: "A",
        name: "Checking",
        currency: "USD",
        balance: "100",
        transactions: [
          { id: "P1", posted: 0, transacted_at: 1797768000, amount: "-12.50", description: "COFFEE", pending: true },
          { id: "P2", posted: 0, transacted_at: 1797854400, amount: "-7.25", description: "GAS", pending: true },
          { id: "P3", posted: 0, transacted_at: 1797854400, amount: "0", description: "HOLD", pending: true },
          { id: "T1", posted: 1797854400, amount: "-3.00", description: "POSTED" },
        ],
      },
    ],
  };
  test("are summed and listed newest first, never queued", () => {
    const r = readAccountSet(set);
    if ("error" in r) throw new Error(r.error);
    const s = pendingSummary(r.accounts[0], "USD");
    expect(s.count).toBe(2);
    expect(s.total).toBe(-1_975n);
    expect(s.items).toEqual([
      { date: "2026-12-21", cents: "-725", description: "GAS" },
      { date: "2026-12-20", cents: "-1250", description: "COFFEE" },
    ]);
    expect(queueable(r.accounts[0], "USD").map((t) => t.id)).toEqual(["T1"]);
    expect(pendingSummary(r.accounts[0], "CAD")).toEqual({ count: 0, total: 0n, items: [] });
  });
  test("saved items are checked when read back", () => {
    expect(readPendingItems([{ date: "2026-12-21", cents: "-725", description: "GAS" }, { date: "x", cents: "1" }, { date: "2026-12-21", cents: "1.5" }, null])).toEqual([
      { date: "2026-12-21", cents: -725n, description: "GAS" },
    ]);
    expect(readPendingItems("nope")).toEqual([]);
  });
});
