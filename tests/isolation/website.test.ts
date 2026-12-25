/**
 * Through the real website (the built app on port 3999, test database): signed in as Alpha's
 * owner, nothing of Bravo's is reachable. Bravo's records by ID answer 404, and no page or
 * download shows Bravo's names or amounts, even when Bravo's IDs are put in the address.
 * Each check is paired with Alpha's own record, so a page that is simply broken can't pass.
 */
import { beforeAll, describe, expect, inject, test } from "vitest";
import type { SeededOrg } from "./seed";

const BASE = inject("baseUrl");
const { a, b } = JSON.parse(inject("seed")) as { a: SeededOrg; b: SeededOrg };

let cookie = "";

async function get(path: string): Promise<{ status: number; body: string; location: string | null }> {
  const res = await fetch(BASE + path, { headers: { cookie }, redirect: "manual" });
  return { status: res.status, body: await res.text(), location: res.headers.get("location") };
}

/**
 * Bravo's names, amounts or IDs found in a response, if any. IDs that were in the address
 * asked for don't count: pages repeat their own address back.
 */
function leaks(body: string, other: SeededOrg, path = ""): string[] {
  const found = other.markers.filter((m) => body.includes(m));
  for (const id of [other.organizationId, other.entityId, other.locationId, ...Object.values(other.ids)]) {
    if (body.includes(id) && !path.includes(id)) found.push(`id ${id}`);
  }
  return found;
}

beforeAll(async () => {
  const res = await fetch(`${BASE}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE },
    body: JSON.stringify({ email: a.email, password: a.password }),
  });
  expect(res.status, "Alpha's owner signs in").toBe(200);
  cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
});

/** Pages that open one record by its ID; {id} is replaced with Alpha's or Bravo's. */
const recordPages: [string, keyof SeededOrg["ids"]][] = [
  ["/transactions/{id}", "saleEntryId"],
  ["/transactions/{id}/edit", "saleEntryId"],
  ["/accounts/{id}", "accountId"],
  ["/customers/{id}", "contactId"],
  ["/invoices/{id}", "invoiceId"],
  ["/invoices/{id}/edit", "invoiceId"],
  ["/bills/{id}", "billId"],
  ["/bills/{id}/edit", "billId"],
  ["/inventory/items/{id}", "itemId"],
  ["/inventory/recipes/{id}", "recipeId"],
  ["/inventory/counts/{id}", "countId"],
  ["/purchasing/{id}", "purchaseOrderId"],
  ["/payroll/employees/{id}", "employeeId"],
  ["/payroll/runs/{id}", "payRunId"],
  ["/bank/reconcile/{id}", "reconciliationId"],
  ["/loans/{id}", "loanId"],
  ["/loans/{id}/edit", "loanId"],
  ["/loans/credit/{id}", "creditLineId"],
  ["/assets/{id}", "assetId"],
  ["/assets/{id}/edit", "assetId"],
];

/** Downloads that open one record by its ID. */
const recordDownloads: [string, keyof SeededOrg["ids"]][] = [
  ["/invoices/{id}/pdf", "invoiceId"],
  ["/bills/{id}/pdf", "billId"],
  ["/purchasing/{id}/pdf", "purchaseOrderId"],
  ["/documents/{id}/file", "documentId"],
];

describe("record lookups by ID", () => {
  test.each([...recordPages, ...recordDownloads])("%s: Bravo's is 404, Alpha's opens", async (pattern, key) => {
    const path = pattern.replace("{id}", b.ids[key]);
    const theirs = await get(path);
    expect(theirs.status, `${pattern} with Bravo's ID`).toBe(404);
    expect(leaks(theirs.body, b, path)).toEqual([]);
    const own = await get(pattern.replace("{id}", a.ids[key]));
    expect(own.status, `${pattern} with Alpha's own ID`).toBe(200);
  });

  test("platform admin is 404 for customers", async () => {
    const res = await get("/platform");
    expect(res.status).toBe(404);
    expect(res.body).not.toContain("Division pricing");
  });

  test("pay stubs: Bravo's run is 404", async () => {
    const path = `/payroll/runs/${b.ids.payRunId}/stubs`;
    const theirs = await get(path);
    expect(theirs.status).toBe(404);
    expect(leaks(theirs.body, b, path)).toEqual([]);
  });
});

/** Pages and downloads that list or add up data, with Bravo's company, shop or account in the address. */
const listPages = (o: SeededOrg) => {
  const e = `entity=${o.entityId}`;
  const period = "from=2026-11-01&to=2026-11-30";
  return [
    `/?${e}&${period}`,
    `/flash?${e}&date=2026-11-10`,
    `/transactions?${e}`,
    `/transactions?${e}&location=${o.locationId}&q=marker`,
    `/reports?${e}&${period}`,
    `/reports/balance-sheet?${e}&to=2026-11-30`,
    `/reports/cash-flow?${e}&${period}`,
    `/reports/budget?${e}&${period}`,
    `/reports/ledger?${e}&code=4000&${period}`,
    `/forecast?${e}`,
    `/bank?${e}`,
    `/bank/reconcile?${e}`,
    `/accounts?${e}`,
    `/accounts/expenses?${e}`,
    `/accounts/month-end?${e}`,
    `/accounts/opening-balances?${e}`,
    `/franchise-fees?${e}`,
    `/customers`,
    `/customers/1099?year=2026`,
    `/customers/1099/efile?${e}&year=2026`,
    `/bills/scan`,
    `/settings/ai`,
    `/invoices`,
    `/bills`,
    `/bills/pay?${e}`,
    `/bills/recurring`,
    `/inventory?${e}`,
    `/inventory/recipes?${e}`,
    `/inventory/counts?${e}`,
    `/purchasing?${e}`,
    `/documents`,
    `/payroll?${e}`,
    `/payroll/runs?${e}`,
    `/payroll/taxes?${e}&year=2026`,
    `/schedule?${e}&shop=${o.locationId}`,
    `/schedule/timecards?${e}&shop=${o.locationId}`,
    `/schedule/time-clock?${e}&shop=${o.locationId}`,
    `/schedule/availability?${e}&shop=${o.locationId}`,
    `/schedule/staff-app`,
    `/transactions/import?${e}&type=quickbooks`,
    `/staff`,
    `/loans?${e}`,
    `/loans/new?${e}`,
    `/sales-tax?${e}`,
    `/sales-tax/settings?${e}`,
    `/assets?${e}`,
    `/assets?${e}&taxYear=2026`,
    `/assets/new?${e}`,
    `/bank/deposits?${e}`,
    `/bookkeeping/review?${e}`,
    `/bookkeeping/review?${e}&status=IGNORED`,
    `/bookkeeping/rules?${e}`,
    `/forecast?${e}`,
    `/command`,
    `/tools`,
    `/settings`,
    `/settings/closed-days`,
    `/settings/connections?${e}`,
    "/settings/billing",
    "/plans",
    "/os",
    `/transactions/approvals`,
  ];
};

describe("pages and reports", () => {
  test.each(listPages(b))("%s shows nothing of Bravo's", async (path) => {
    const res = await get(path);
    expect([200, 307, 308], `${path} answered ${res.status}`).toContain(res.status);
    expect(leaks(res.body, b, path)).toEqual([]);
  });

  test("the dashboard, transactions and reports show Alpha's own figures", async () => {
    for (const path of ["/?from=2026-11-01&to=2026-11-30", "/transactions", "/reports?from=2026-11-01&to=2026-11-30"]) {
      const res = await get(path);
      expect(res.status).toBe(200);
      expect(res.body, path).toContain("1,111.11");
      expect(leaks(res.body, b, path)).toEqual([]);
    }
  });
});

describe("downloads", () => {
  const period = "from=2026-11-01&to=2026-11-30";
  test.each(["pl", "bs", "cf", "budget"].flatMap((report) => ["csv", "pdf"].map((format) => [report, format])))(
    "report %s as %s with Bravo's company in the address",
    async (report, format) => {
      const path = `/reports/export?report=${report}&format=${format}&entity=${b.entityId}&${period}&to=2026-11-30`;
      const res = await get(path);
      expect(res.status).toBe(200);
      expect(leaks(res.body, b, path)).toEqual([]);
    },
  );

  test("the profit & loss CSV holds Alpha's own sales", async () => {
    const res = await get(`/reports/export?report=pl&format=csv&entity=${a.entityId}&${period}`);
    expect(res.body).toContain("1111.11");
    expect(res.body).not.toContain("9876.54");
  });

  test.each([
    `/bills/pay/export?entity=${b.entityId}`,
    `/bills/checks?payments=${b.ids.checkPaymentId}`,
    `/schedule/export?entity=${b.entityId}&shop=${b.locationId}&week=2026-11-09`,
    `/payroll/taxes/export?entity=${b.entityId}&year=2026&quarter=4&file=941`,
    `/customers/1099/export?year=2026`,
    `/customers/1099/efile?entity=${b.entityId}&year=2026`,
    `/bills/scan?doc=${b.ids.scanId}`,
    `/bills/scan?entity=${b.entityId}`,
    `/customers/1099/efile/file?entity=${b.entityId}&year=2026`,
    `/sales-tax/export?entity=${b.entityId}&period=2026-11-01`,
    `/sales-tax/export?entity=${a.entityId}&return=${b.ids.taxReturnId}&period=2026-11-01`,
    `/assets/tax-export?entity=${b.entityId}&year=2026`,
  ])("%s gives nothing of Bravo's", async (path) => {
    const res = await get(path);
    expect(res.status, `${path} answered ${res.status}`).not.toBe(500);
    expect(leaks(res.body, b, path)).toEqual([]);
  });
});

describe("checks", () => {
  test("Alpha prints its own check, never Bravo's", async () => {
    const own = await get(`/bills/checks?payments=${a.ids.checkPaymentId}`);
    expect(own.status).toBe(200);
    expect(own.body.startsWith("%PDF")).toBe(true);
    expect((await get(`/bills/checks?payments=${b.ids.checkPaymentId}`)).status).toBe(404);
    const mixed = await get(`/bills/checks?payments=${a.ids.checkPaymentId},${b.ids.checkPaymentId}`);
    expect(leaks(mixed.body, b, "mixed checks")).toEqual([]);
  });
});

describe("signed out", () => {
  test("a visitor with no session gets nothing", async () => {
    for (const path of ["/", `/transactions/${b.ids.saleEntryId}`, `/documents/${b.ids.documentId}/file`, "/reports/export?report=pl&format=csv"]) {
      const res = await fetch(BASE + path, { redirect: "manual" });
      expect([307, 308, 401, 404], `${path} answered ${res.status}`).toContain(res.status);
      expect(leaks(await res.text(), b, path)).toEqual([]);
    }
  });
});
