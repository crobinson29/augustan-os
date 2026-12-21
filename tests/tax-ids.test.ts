import { describe, expect, test } from "vitest";
import { formatTaxId, maskedTaxId, readEin, readSsn, readTaxIdChange } from "@/lib/tax-ids";
import { openSensitive, sealContext, sealSensitive } from "@/lib/sensitive";

describe("readSsn", () => {
  test.each(["123-45-6789", "123456789", " 123 45 6789 "])("reads %s", (t) => {
    expect(readSsn(t)).toEqual({ digits: "123456789" });
  });
  test("ITINs (9xx with a group of 50–65, 70–88, 90–92, 94–99) are accepted", () => {
    expect(readSsn("912-70-1234")).toEqual({ digits: "912701234" });
    expect(readSsn("912-93-1234")).toHaveProperty("error");
  });
  test.each(["12345678", "1234567890", "abc-de-fghi", "000-12-3456", "666-12-3456", "900-12-3456", "123-00-4567", "123-45-0000"])(
    "refuses %s",
    (t) => {
      expect(readSsn(t)).toHaveProperty("error");
    },
  );
});

describe("readEin", () => {
  test("reads 12-3456789", () => expect(readEin("12-3456789")).toEqual({ digits: "123456789" }));
  test.each(["00-1234567", "07-1234567", "89-1234567", "1234567"])("refuses %s", (t) => {
    expect(readEin(t)).toHaveProperty("error");
  });
});

describe("showing", () => {
  test("format for tax files", () => {
    expect(formatTaxId("SSN", "123456789")).toBe("123-45-6789");
    expect(formatTaxId("EIN", "123456789")).toBe("12-3456789");
  });
  test("masked on screens", () => {
    expect(maskedTaxId("SSN", "6789")).toBe("•••-••-6789");
    expect(maskedTaxId("EIN", "6789")).toBe("••-•••6789");
  });
});

describe("readTaxIdChange", () => {
  test("blank keeps, ticked removes, typed must be valid", () => {
    expect(readTaxIdChange("SSN", "  ", false)).toEqual({ keep: true });
    expect(readTaxIdChange("SSN", "123-45-6789", true)).toEqual({ remove: true });
    expect(readTaxIdChange("SSN", "123-45-6789", false)).toEqual({ digits: "123456789", last4: "6789" });
    expect(readTaxIdChange("EIN", "00-1234567", false)).toHaveProperty("error");
  });
});

describe("sealSensitive", () => {
  const auth = { BETTER_AUTH_SECRET: "a".repeat(40) };
  const both = { ...auth, DATA_ENCRYPTION_KEY: "d".repeat(40) };
  const ctx = sealContext("org-1", "employee", "emp-1");

  test("round trip, and the number never appears in the saved text", () => {
    const sealed = sealSensitive("123456789", ctx, both);
    expect(sealed.startsWith("d:")).toBe(true);
    expect(sealed).not.toContain("123456789");
    expect(openSensitive(sealed, ctx, both)).toBe("123456789");
  });

  test("another organization or record can't open it", () => {
    const sealed = sealSensitive("123456789", ctx, both);
    expect(openSensitive(sealed, sealContext("org-2", "employee", "emp-1"), both)).toBeNull();
    expect(openSensitive(sealed, sealContext("org-1", "employee", "emp-2"), both)).toBeNull();
    expect(openSensitive(sealed, sealContext("org-1", "contact", "emp-1"), both)).toBeNull();
  });

  test("without DATA_ENCRYPTION_KEY it uses the app secret, and stays readable once the key is added", () => {
    const sealed = sealSensitive("123456789", ctx, auth);
    expect(sealed.startsWith("a:")).toBe(true);
    expect(openSensitive(sealed, ctx, both)).toBe("123456789");
  });

  test("with DATA_ENCRYPTION_KEY, changing the app secret keeps numbers readable", () => {
    const sealed = sealSensitive("123456789", ctx, both);
    expect(openSensitive(sealed, ctx, { ...both, BETTER_AUTH_SECRET: "z".repeat(40) })).toBe("123456789");
  });

  test("no key at all refuses to save; damaged values open as null", () => {
    expect(() => sealSensitive("123456789", ctx, {})).toThrow();
    expect(openSensitive("x:abc", ctx, both)).toBeNull();
    expect(openSensitive("d:v1.AAAA", ctx, both)).toBeNull();
  });
});
