import { describe, expect, it } from "vitest";
import { auditJson } from "@/lib/audit";

describe("auditJson", () => {
  it("stores records with money in cents (bigint) and dates", () => {
    const record = { id: "e1", approvalMinAmount: 50000n, booksClosedThrough: new Date("2026-11-30T00:00:00Z"), note: null };
    expect(auditJson(record)).toEqual({ id: "e1", approvalMinAmount: "50000", booksClosedThrough: "2026-11-30T00:00:00.000Z", note: null });
  });
});
