import { describe, expect, it } from "vitest";
import {
  entryAmount,
  linesFromJson,
  linesToJson,
  needsApproval,
  readRejectNote,
  whyNotDecide,
  whyNotRequireApproval,
  whyNotWithdraw,
} from "@/modules/finance/approvals";

const lines = [
  { accountId: "cash", locationId: "s1", debit: 12500n, credit: 0n },
  { accountId: "sales", locationId: null, debit: 0n, credit: 12500n, memo: "note" },
];

describe("needsApproval", () => {
  it("is off by default", () => {
    expect(needsApproval({ required: false, minAmount: 0n }, lines)).toBe(false);
  });
  it("covers every entry with no minimum", () => {
    expect(needsApproval({ required: true, minAmount: 0n }, lines)).toBe(true);
  });
  it("lets entries under the minimum straight through", () => {
    expect(needsApproval({ required: true, minAmount: 12501n }, lines)).toBe(false);
    expect(needsApproval({ required: true, minAmount: 12500n }, lines)).toBe(true);
  });
  it("sizes an entry by its debits", () => {
    expect(entryAmount(lines)).toBe(12500n);
  });
});

describe("whyNotRequireApproval", () => {
  it("needs two approvers", () => {
    expect(whyNotRequireApproval(1)).toMatch(/two admins/);
    expect(whyNotRequireApproval(2)).toBeNull();
  });
});

describe("whyNotDecide", () => {
  const draft = { status: "PENDING", createdById: "amy" };
  it("lets another admin or owner decide", () => {
    expect(whyNotDecide(draft, "bob", "ADMIN")).toBeNull();
    expect(whyNotDecide(draft, "bob", "OWNER")).toBeNull();
  });
  it("refuses self-approval, even for owners", () => {
    expect(whyNotDecide(draft, "amy", "OWNER")).toMatch(/yourself/);
  });
  it("refuses members and viewers", () => {
    expect(whyNotDecide(draft, "bob", "MEMBER")).toMatch(/Only admins/);
    expect(whyNotDecide(draft, "bob", "VIEWER")).toMatch(/Only admins/);
  });
  it("refuses a draft already dealt with", () => {
    expect(whyNotDecide({ ...draft, status: "APPROVED" }, "bob", "ADMIN")).toMatch(/already/);
  });
});

describe("whyNotWithdraw", () => {
  it("only the author, while waiting", () => {
    expect(whyNotWithdraw({ status: "PENDING", createdById: "amy" }, "amy")).toBeNull();
    expect(whyNotWithdraw({ status: "PENDING", createdById: "amy" }, "bob")).toMatch(/Only the person/);
    expect(whyNotWithdraw({ status: "REJECTED", createdById: "amy" }, "amy")).toMatch(/already/);
  });
});

describe("readRejectNote", () => {
  it("requires a reason", () => {
    expect(readRejectNote("  ")).toHaveProperty("error");
    expect(readRejectNote(" Wrong shop ")).toEqual({ note: "Wrong shop" });
    expect(readRejectNote("x".repeat(501))).toHaveProperty("error");
  });
});

describe("draft lines JSON", () => {
  it("round-trips exactly", () => {
    const json = JSON.parse(JSON.stringify(linesToJson(lines)));
    expect(linesFromJson(json)).toEqual([
      { ...lines[0], memo: null },
      { ...lines[1] },
    ]);
  });
  it("rejects malformed lines", () => {
    expect(() => linesFromJson("x")).toThrow();
    expect(() => linesFromJson([{ accountId: "a", debit: "1.5", credit: "0" }])).toThrow();
    expect(() => linesFromJson([{ debit: "1", credit: "0" }])).toThrow();
  });
});
