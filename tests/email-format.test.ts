import { describe, expect, it } from "vitest";
import { emailOn, invoiceEmail, inviteEmail, passwordResetEmail, payStubEmail, readEmailAddress, readFrom, resendBase, resendRequest, testEmail, withoutLink } from "@/lib/email-format";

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

describe("account emails", () => {
  const url = "https://example.test/api/auth/reset-password/abc123?callbackURL=%2Freset-password";
  it("the reset email carries the link and says how long it works", () => {
    const e = passwordResetEmail({ name: "Pat Lee", url });
    expect(e.text).toContain(url);
    expect(e.text).toContain("Hi Pat,");
    expect(e.text).toContain("60 minutes");
    expect(/[\r\n]/.test(e.subject)).toBe(false);
  });
  it("the invite names the organization and who added them, on one line", () => {
    const e = inviteEmail({ name: "Sam", organizationName: "Demo\nGroup", invitedBy: "Alex Kim", url });
    expect(e.subject).toBe("You've been added to Demo Group on Augustan");
    expect(e.text).toContain("Alex Kim added you to Demo Group");
    expect(e.text).toContain("7 days");
  });
  it("the outbox copy never keeps the link", () => {
    const e = passwordResetEmail({ name: "Pat", url });
    const saved = withoutLink(e.text, url);
    expect(saved).not.toContain("abc123");
    expect(saved).toContain("[link not saved]");
  });
  it("the test email names the organization", () => {
    expect(testEmail({ organizationName: "Demo Creamery Group" }).text).toContain("Demo Creamery Group");
  });
});

describe("outbox labels", () => {
  it("names each kind, ignoring the id after the colon", async () => {
    const { emailKindLabel } = await import("@/lib/email-format");
    expect(emailKindLabel("pay-stub:0190-abc")).toBe("Pay stub");
    expect(emailKindLabel("test")).toBe("Test email");
    expect(emailKindLabel("something-new")).toBe("something-new");
  });
});

describe("purchase order emails", () => {
  it("names the order, shop and date, and where replies go", async () => {
    const { purchaseOrderEmail } = await import("@/lib/email-format");
    const e = purchaseOrderEmail({ number: "PO-0007", company: "Demo Creamery LLC", vendorName: "Dairy Co", shop: "Downtown", expectedDate: "2026-12-28", sentBy: "Sam", replyTo: "sam@example.com" });
    expect(e.subject).toBe("Purchase order PO-0007 from Demo Creamery LLC");
    expect(e.text).toContain("PO-0007 for Downtown attached");
    expect(e.text).toContain("by 2026-12-28");
    expect(e.text).toContain("Sam at sam@example.com");
  });
  it("sends reply_to, and refuses a bad one", async () => {
    const { resendRequest } = await import("@/lib/email-format");
    const env = { RESEND_API_KEY: "k", EMAIL_FROM: "Augustan <no-reply@augustan.test>" };
    const r = resendRequest(env, { to: ["v@example.com"], subject: "s", text: "t", replyTo: "Sam@Example.com" });
    expect("init" in r && JSON.parse(String(r.init.body)).reply_to).toBe("sam@example.com");
    expect(resendRequest(env, { to: ["v@example.com"], subject: "s", text: "t", replyTo: "nope" })).toEqual({ error: "The reply-to address isn't valid." });
  });
});

describe("invoiceEmail", () => {
  const base = { number: "INV-0007", company: "Demo LLC", customerName: "Acme", balance: "$120.00", dueDate: "2027-01-15", sentBy: "Sam", replyTo: "sam@example.com" };
  it("open with a pay link", () => {
    const m = invoiceEmail({ ...base, paid: false, payUrl: "https://example.com/pay/abc" });
    expect(m.subject).toBe("Invoice INV-0007 from Demo LLC");
    expect(m.text).toContain("The balance due is $120.00, due 2027-01-15.");
    expect(m.text).toContain("You can pay it by card here:\nhttps://example.com/pay/abc");
    expect(m.text).toContain("it goes to Sam at sam@example.com");
  });
  it("open without a pay link", () => {
    const m = invoiceEmail({ ...base, paid: false, payUrl: null });
    expect(m.text).not.toContain("pay it by card");
  });
  it("paid: no balance, no link", () => {
    const m = invoiceEmail({ ...base, paid: true, payUrl: "https://example.com/pay/abc" });
    expect(m.text).toContain("It's paid in full");
    expect(m.text).not.toContain("balance due");
    expect(m.text).not.toContain("https://");
  });
});
