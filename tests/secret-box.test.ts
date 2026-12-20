// Encryption of secrets saved in the database (src/lib/secret-box.ts), e.g. Toast credentials.
import { describe, expect, it } from "vitest";
import { deriveKey, open, seal } from "@/lib/secret-box";

const appSecret = "a-long-test-secret-that-is-at-least-32-chars";
const key = deriveKey(appSecret, "toast-credentials");

describe("secret box", () => {
  it("opens what it sealed, for the same organization", () => {
    const sealed = seal('{"clientId":"abc","clientSecret":"xyz"}', key, "org-1");
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(sealed).not.toContain("xyz");
    expect(open(sealed, key, "org-1")).toBe('{"clientId":"abc","clientSecret":"xyz"}');
  });

  it("each seal looks different, even of the same text", () => {
    expect(seal("same", key, "org-1")).not.toBe(seal("same", key, "org-1"));
  });

  it("can't be opened for another organization, with another key or after tampering", () => {
    const sealed = seal("secret", key, "org-1");
    expect(open(sealed, key, "org-2")).toBeNull();
    expect(open(sealed, deriveKey("another-long-secret-also-32-characters-x", "toast-credentials"), "org-1")).toBeNull();
    expect(open(sealed, deriveKey(appSecret, "another-purpose"), "org-1")).toBeNull();
    const body = sealed.slice(3);
    const flipped = `v1.${body.slice(0, -2)}${body.at(-2) === "A" ? "B" : "A"}${body.at(-1)}`;
    expect(open(flipped, key, "org-1")).toBeNull();
    expect(open("v2.abc", key, "org-1")).toBeNull();
    expect(open("not sealed", key, "org-1")).toBeNull();
  });

  it("refuses a short app secret", () => {
    expect(() => deriveKey("short", "x")).toThrow();
  });
});
