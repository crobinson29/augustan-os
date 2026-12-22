import { describe, expect, it } from "vitest";
import { formatMoney } from "@/lib/money";
import { daysUntil, documentsEmail, documentsToRenew, flashEmail, flashHasSales, isMonday, longDate, type FlashCompany } from "@/modules/notifications/digests";

const fmt = (c: bigint) => formatMoney({ amount: c, currency: "USD" });
const shop = (name: string, cents: bigint, over: Partial<FlashCompany["total"]> = {}) => ({
  name,
  recorded: true,
  netSales: cents,
  vsLastWeekBps: 320,
  vsLastYearBps: -150,
  vsBudget: null,
  ...over,
});
const company: FlashCompany = {
  id: "e1",
  name: "Demo Creamery LLC",
  rows: [shop("Downtown", 120000n), shop("Riverside", 0n, { recorded: false })],
  total: shop("Total", 120000n, { vsBudget: 5000n }),
  monthToDate: 2500000n,
  monthChangeBps: 810,
};

describe("daily flash email", () => {
  it("subject has the day, total and change on last year", () => {
    const e = flashEmail({ organizationName: "Demo", day: "2026-12-21", companies: [company], baseUrl: "https://x.test", fmt });
    expect(e.subject).toBe("Sales for Mon, Dec 21: $1,200.00 (down 1.5% on last year)");
  });
  it("lists each shop, marks shops not in yet, and links to the flash and settings", () => {
    const e = flashEmail({ organizationName: "Demo", day: "2026-12-21", companies: [company], baseUrl: "https://x.test", fmt });
    expect(e.text).toContain("Sales for Monday, December 21, 2026");
    expect(e.text).toMatch(/Total\s+\$1,200\.00 {3}vs last week \+3\.2% {3}vs last year -1\.5% {3}vs budget \+\$50\.00/);
    expect(e.text).toMatch(/Riverside\s+not in yet/);
    expect(e.text).toContain("Month to date $25,000.00 (vs last year +8.1%)");
    expect(e.text).toContain("https://x.test/flash?entity=e1&day=2026-12-21");
    expect(e.text).toContain("https://x.test/settings/email");
  });
  it("is only worth sending when a company has sales", () => {
    expect(flashHasSales([company])).toBe(true);
    expect(flashHasSales([{ ...company, total: shop("Total", 0n, { recorded: false }) }])).toBe(false);
  });
  it("two companies: the subject adds them up without a change", () => {
    const e = flashEmail({ organizationName: "Demo", day: "2026-12-21", companies: [company, { ...company, id: "e2" }], baseUrl: "", fmt });
    expect(e.subject).toBe("Sales for Mon, Dec 21: $2,400.00");
  });
  it("long dates", () => expect(longDate("2026-01-01")).toBe("Thursday, January 1, 2026"));
});

describe("documents to renew", () => {
  const docs = [
    { title: "Liability insurance", with: "Acme Insurance", expiresOn: "2026-12-30" },
    { title: "Food permit", with: "Downtown", expiresOn: "2026-12-01" },
    { title: "Lease", with: "Landlord", expiresOn: "2027-06-01" },
    { title: "Health license", with: "Mall", expiresOn: "2026-12-21" },
  ];
  it("picks expired and within 30 days, soonest first", () => {
    const r = documentsToRenew(docs, "2026-12-21");
    expect(r.map((d) => [d.title, d.days])).toEqual([["Food permit", -20], ["Health license", 0], ["Liability insurance", 9]]);
  });
  it("the email says what expired and when", () => {
    const e = documentsEmail({ organizationName: "Demo", docs: documentsToRenew(docs, "2026-12-21"), baseUrl: "https://x.test" });
    expect(e.subject).toBe("3 documents to renew (1 expired)");
    expect(e.text).toContain("- Food permit (Downtown): expired on 2026-12-01");
    expect(e.text).toContain("- Health license (Mall): expires today");
    expect(e.text).toContain("- Liability insurance (Acme Insurance): expires 2026-12-30 (in 9 days)");
    expect(e.text).toContain("https://x.test/documents");
  });
  it("Mondays and day counts", () => {
    expect(isMonday("2026-12-21")).toBe(true);
    expect(isMonday("2026-12-22")).toBe(false);
    expect(daysUntil("2026-12-21", "2027-01-01")).toBe(11);
  });
});
