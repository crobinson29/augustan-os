import { describe, expect, test } from "vitest";
import { formatPhone, maskPhone, readSmsConfig, readTwilioReply, readUsPhone, staffShiftsText, textsChange, twilioRequest } from "@/lib/sms-format";

const SID = `AC${"a".repeat(32)}`;
const env = { TWILIO_ACCOUNT_SID: SID, TWILIO_AUTH_TOKEN: "tok", TWILIO_FROM: "+1 (312) 555-0100" };

describe("readUsPhone", () => {
  test.each([
    ["(217) 555-0142", "+12175550142"],
    ["217.555.0142", "+12175550142"],
    ["+1 217 555 0142", "+12175550142"],
    ["12175550142", "+12175550142"],
    ["2175550142", "+12175550142"],
    ["117 555 0142", null],
    ["217 155 0142", null],
    ["911 555 0142", null],
    ["555-0142", null],
    ["+44 20 7946 0958", null],
    ["217+5550142", null],
    ["", null],
  ])("%j → %s", (t, want) => expect(readUsPhone(t)).toBe(want));
  test("shown and masked", () => {
    expect(formatPhone("+12175550142")).toBe("(217) 555-0142");
    expect(maskPhone("+12175550142")).toBe("•••-•••-0142");
  });
});

describe("readSmsConfig", () => {
  test("needs the account, token and a sender", () => {
    expect(readSmsConfig({})).toBeNull();
    expect(readSmsConfig({ ...env, TWILIO_ACCOUNT_SID: "nope" })).toBeNull();
    expect(readSmsConfig({ ...env, TWILIO_FROM: "" })).toBeNull();
    expect(readSmsConfig(env)).toMatchObject({ from: "+13125550100", messagingServiceSid: null, base: "https://api.twilio.com" });
    expect(readSmsConfig({ ...env, TWILIO_FROM: "", TWILIO_MESSAGING_SERVICE_SID: `MG${"b".repeat(32)}` })?.messagingServiceSid).toBe(`MG${"b".repeat(32)}`);
  });
  test("a local fake only outside production, only on 127.0.0.1", () => {
    expect(readSmsConfig({ ...env, TWILIO_API_BASE: "http://127.0.0.1:4470" })?.base).toBe("http://127.0.0.1:4470");
    expect(readSmsConfig({ ...env, TWILIO_API_BASE: "http://127.0.0.1:4470", NODE_ENV: "production" })?.base).toBe("https://api.twilio.com");
    expect(readSmsConfig({ ...env, TWILIO_API_BASE: "http://evil.example:80" })?.base).toBe("https://api.twilio.com");
  });
});

describe("twilioRequest", () => {
  const c = readSmsConfig(env)!;
  test("form body with basic auth, no redirects", () => {
    const r = twilioRequest(c, "+12175550142", " Hi ");
    if ("error" in r) throw new Error(r.error);
    expect(r.url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`);
    expect(Object.fromEntries(new URLSearchParams(String(r.init.body)))).toEqual({ To: "+12175550142", Body: "Hi", From: "+13125550100" });
    expect((r.init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from(`${SID}:tok`).toString("base64")}`);
    expect(r.init.redirect).toBe("error");
  });
  test("refuses bad numbers, empty and long texts", () => {
    expect(twilioRequest(c, "555", "Hi")).toHaveProperty("error");
    expect(twilioRequest(c, "+12175550142", "  ")).toHaveProperty("error");
    expect(twilioRequest(c, "+12175550142", "x".repeat(601))).toHaveProperty("error");
  });
});

describe("readTwilioReply", () => {
  test("sent, STOP, bad number, auth", () => {
    expect(readTwilioReply(201, { sid: "SM1" })).toEqual({ sid: "SM1" });
    expect(readTwilioReply(400, { code: 21610, message: "x" })).toMatchObject({ optedOut: true });
    expect(readTwilioReply(400, { code: 21211 })).toMatchObject({ optedOut: false, error: "That phone number can't get texts." });
    expect(readTwilioReply(401, null)).toMatchObject({ error: "Twilio refused the account ID or auth token." });
    expect(readTwilioReply(500, { message: "boom", code: 20500 })).toMatchObject({ error: "Twilio: boom (20500)" });
  });
});

describe("staffShiftsText", () => {
  test("only working days, one shop named once, plain characters, STOP line", () => {
    const t = staffShiftsText({
      company: "Demo Creamery LLC",
      firstName: "Ana",
      weekStart: "2026-12-21",
      shifts: [
        { date: "2026-12-23", start: 960, end: 1320, shopName: "Downtown" },
        { date: "2026-12-21", start: 570, end: 1020, shopName: "Downtown" },
      ],
    });
    expect(t).toBe("Demo Creamery LLC: Ana, your shifts for the week of 12/21 at Downtown:\nMon 12/21 9:30a-5p\nWed 12/23 4p-10p\nReply STOP to stop texts.");
    expect(t).toMatch(/^[\x20-\x7e\n]+$/);
  });
  test("two shops: each line says where; past midnight; none scheduled", () => {
    const t = staffShiftsText({ company: "Café Co", firstName: "Bo", weekStart: "2026-12-21", shifts: [{ date: "2026-12-26", start: 1080, end: 1560, shopName: "Mall" }, { date: "2026-12-22", start: 0, end: 240, shopName: "Lakeside" }] });
    expect(t).toContain("Caf Co: Bo");
    expect(t).toContain("Tue 12/22 12a-4a Lakeside\nSat 12/26 6p-2a Mall");
    expect(staffShiftsText({ company: "X", firstName: "Y", weekStart: "2026-12-21", shifts: [] })).toBe("X: Y, your shifts for the week of 12/21: none scheduled.\nReply STOP to stop texts.");
  });
});

describe("textsChange", () => {
  const now = new Date("2026-12-24T10:00:00Z");
  const off = { phone: "", textsOptInAt: null, textsOptInBy: null, textsOptOutAt: null };
  test("turning on records when and by whom; staying on keeps the first date", () => {
    const r = textsChange(off, { phone: "(217) 555-0142", on: true }, "staff", now);
    expect(r).toEqual({ data: { phone: "+12175550142", textsOptInAt: now, textsOptInBy: "staff", textsOptOutAt: null } });
    const earlier = new Date("2026-01-01T00:00:00Z");
    const on = { phone: "+12175550142", textsOptInAt: earlier, textsOptInBy: "manager", textsOptOutAt: null };
    expect(textsChange(on, { phone: "312 555 0100", on: true }, "staff", now)).toEqual({ data: { phone: "+13125550100", textsOptInAt: earlier, textsOptInBy: "manager", textsOptOutAt: null } });
  });
  test("after STOP, turning on again is a new yes and clears the STOP", () => {
    const stopped = { phone: "+12175550142", textsOptInAt: new Date("2026-01-01"), textsOptInBy: "manager", textsOptOutAt: new Date("2026-06-01") };
    expect(textsChange(stopped, { phone: "+12175550142", on: true }, "staff", now)).toEqual({ data: { phone: "+12175550142", textsOptInAt: now, textsOptInBy: "staff", textsOptOutAt: null } });
    expect(textsChange(stopped, { phone: "", on: false }, "manager", now)).toEqual({ data: { phone: "", textsOptInAt: null, textsOptInBy: null, textsOptOutAt: stopped.textsOptOutAt } });
  });
  test("refuses a bad number, and on without one", () => {
    expect(textsChange(off, { phone: "555", on: false }, "manager", now)).toHaveProperty("error");
    expect(textsChange(off, { phone: "", on: true }, "manager", now)).toEqual({ error: "Type the mobile number to text." });
  });
});
