import { describe, expect, it } from "vitest";
import { emailOn, payStubEmail, readEmailAddress, readFrom, resendBase, resendRequest } from "@/lib/email-format";

const env = { RESEND_API_KEY: "re_test_123", EMAIL_FROM: "Augustan <pay@example.com>" };

describe("email set-up", () => {
  it("reads addresses and the sender", () => {
    expect(readEmailAddress(" Ana@Example.COM ")).toBe("ana@example.com");
    expect(readEmailAddress("not an email")).toBeNull();
    expect(readEmailAddress("a@b")).toBeNull();
    expect(readFrom("Augustan <pay@example.com>")).toBe("Augustan <pay@example.com>");
    expect(readFrom("pay@example.com")).toBe("pay@example.com");
    expect(readFrom("Bad\nName <pay@example.com>")).toBeNull();
    expect(readFrom("")).toBeNull();
  });
  it("is on only with a key and a valid sender", () => {
    expect(emailOn(env)).toBe(true);
    expect(emailOn({ RESEND_API_KEY: "re_x" })).toBe(false);
    expect(emailOn({ EMAIL_FROM: "pay@example.com" })).toBe(false);
  });
  it("uses a local fake only outside production", () => {
    expect(resendBase({ RESEND_API_BASE: "http://127.0.0.1:12112" })).toBe("http://127.0.0.1:12112");
    expect(resendBase({ RESEND_API_BASE: "http://127.0.0.1:12112", NODE_ENV: "production" })).toBe("https://api.resend.com");
    expect(resendBase({ RESEND_API_BASE: "https://evil.example" })).toBe("https://api.resend.com");
  });
});

describe("the request", () => {
  it("builds a Resend request with attachments", () => {
    const r = resendRequest(env, { to: ["Ana@Example.com"], subject: "Hello", text: "Hi", attachments: [{ filename: "stub 1.pdf", content: new Uint8Array([37, 80, 68, 70]) }] });
    if ("error" in r) throw new Error(r.error);
    expect(r.url).toBe("https://api.resend.com/emails");
    expect((r.init.headers as Record<string, string>).Authorization).toBe("Bearer re_test_123");
    const body = JSON.parse(String(r.init.body));
    expect(body).toEqual({ from: "Augustan <pay@example.com>", to: ["ana@example.com"], subject: "Hello", text: "Hi", attachments: [{ filename: "stub 1.pdf", content: "JVBERg==" }] });
  });
  it("refuses bad addresses, header injection and missing set-up", () => {
    expect(resendRequest(env, { to: ["nope"], subject: "x", text: "" })).toHaveProperty("error");
    expect(resendRequest(env, { to: ["a@example.com"], subject: "x\nBcc: b@example.com", text: "" })).toHaveProperty("error");
    expect(resendRequest({}, { to: ["a@example.com"], subject: "x", text: "" })).toHaveProperty("error");
  });
  it("keeps amounts out of the pay stub email text", () => {
    const m = payStubEmail({ companyName: "Demo Creamery LLC", firstName: "Ana", payDate: "Dec 18, 2026" });
    expect(m.subject).toBe("Your pay stub from Demo Creamery LLC (paid Dec 18, 2026)");
    expect(m.text).not.toMatch(/\$\d/);
  });
});
