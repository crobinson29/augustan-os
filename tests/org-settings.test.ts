import { describe, expect, it } from "vitest";
import { archiveShopProblem, codeTaken, memberChangeProblem, readName, readOptionalName, readShopCode } from "@/modules/org/org-settings";

describe("readName", () => {
  it("trims and squeezes spaces", () => expect(readName("  Main   Street ", "shop name")).toEqual({ value: "Main Street" }));
  it("refuses blank and too long", () => {
    expect(readName("  ", "shop name")).toEqual({ error: "Enter the shop name." });
    expect("error" in readName("x".repeat(101), "name")).toBe(true);
  });
  it("optional names may be blank", () => expect(readOptionalName("", "legal name")).toEqual({ value: null }));
});

describe("readShopCode", () => {
  it("capitalizes", () => expect(readShopCode(" s1 ")).toEqual({ value: "S1" }));
  it("blank is none", () => expect(readShopCode("")).toEqual({ value: null }));
  it("refuses odd characters", () => expect("error" in readShopCode("S 1")).toBe(true));
  it("finds a code used by another shop", () => {
    const others = [{ id: "a", code: "s1" }, { id: "b", code: null }];
    expect(codeTaken("S1", others)).toBe(true);
    expect(codeTaken("S1", others, "a")).toBe(false);
    expect(codeTaken(null, others)).toBe(false);
  });
});

describe("memberChangeProblem", () => {
  const base = { actorUserId: "me", ownerCount: 2 };
  it("lets an admin change a member", () => {
    expect(memberChangeProblem({ ...base, actorRole: "ADMIN", target: { userId: "x", role: "MEMBER" }, newRole: "VIEWER" })).toBeNull();
    expect(memberChangeProblem({ ...base, actorRole: "ADMIN", target: { userId: "x", role: "MEMBER" }, newRole: null })).toBeNull();
  });
  it("refuses members, yourself and same role", () => {
    expect(memberChangeProblem({ ...base, actorRole: "MEMBER", target: { userId: "x", role: "VIEWER" }, newRole: null })).toMatch(/Only admins/);
    expect(memberChangeProblem({ ...base, actorRole: "OWNER", target: { userId: "me", role: "OWNER" }, newRole: null })).toMatch(/remove yourself/);
    expect(memberChangeProblem({ ...base, actorRole: "OWNER", target: { userId: "me", role: "OWNER" }, newRole: "ADMIN" })).toMatch(/own role/);
    expect(memberChangeProblem({ ...base, actorRole: "ADMIN", target: { userId: "x", role: "MEMBER" }, newRole: "MEMBER" })).toMatch(/already/);
  });
  it("only owners touch owners", () => {
    expect(memberChangeProblem({ ...base, actorRole: "ADMIN", target: { userId: "x", role: "OWNER" }, newRole: null })).toMatch(/Only owners/);
    expect(memberChangeProblem({ ...base, actorRole: "ADMIN", target: { userId: "x", role: "MEMBER" }, newRole: "OWNER" })).toMatch(/Only owners/);
    expect(memberChangeProblem({ ...base, actorRole: "OWNER", target: { userId: "x", role: "OWNER" }, newRole: "ADMIN" })).toBeNull();
  });
  it("keeps one owner", () => {
    expect(memberChangeProblem({ actorUserId: "me", ownerCount: 1, actorRole: "OWNER", target: { userId: "x", role: "OWNER" }, newRole: null })).toMatch(/at least one owner/);
  });
});

describe("archiveShopProblem", () => {
  it("allows an empty shop", () => expect(archiveShopProblem({ workingEmployees: 0, activeShops: 2, activeClocks: 0 })).toBeNull());
  it("keeps the last shop", () => expect(archiveShopProblem({ workingEmployees: 0, activeShops: 1, activeClocks: 0 })).toMatch(/at least one/));
  it("refuses with staff or a clock", () => {
    expect(archiveShopProblem({ workingEmployees: 2, activeShops: 3, activeClocks: 0 })).toMatch(/2 people work/);
    expect(archiveShopProblem({ workingEmployees: 0, activeShops: 3, activeClocks: 1 })).toMatch(/time clock/);
  });
});
