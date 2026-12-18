import { describe, expect, test } from "vitest";
import { hasRole } from "@/lib/roles";

describe("hasRole", () => {
  test("higher roles include everything lower roles can do", () => {
    expect(hasRole("OWNER", "ADMIN")).toBe(true);
    expect(hasRole("ADMIN", "MEMBER")).toBe(true);
    expect(hasRole("MEMBER", "VIEWER")).toBe(true);
    expect(hasRole("ADMIN", "ADMIN")).toBe(true);
  });

  test("lower roles are refused higher-level actions", () => {
    expect(hasRole("VIEWER", "MEMBER")).toBe(false);
    expect(hasRole("MEMBER", "ADMIN")).toBe(false);
    expect(hasRole("ADMIN", "OWNER")).toBe(false);
  });
});
