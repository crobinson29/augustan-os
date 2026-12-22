import { expect, test } from "vitest";
import { activeHref } from "@/lib/nav";

const hrefs = ["/", "/accounts", "/accounts/month-end", "/bank", "/bank/reconcile", "/transactions", "/bookkeeping/review", "/bookkeeping/rules"];

test("the longest matching address is the current menu item", () => {
  expect(activeHref("/", hrefs)).toBe("/");
  expect(activeHref("/bank", hrefs)).toBe("/bank");
  expect(activeHref("/bank/reconcile", hrefs)).toBe("/bank/reconcile");
  expect(activeHref("/accounts/expenses", hrefs)).toBe("/accounts");
  expect(activeHref("/accounts/month-end", hrefs)).toBe("/accounts/month-end");
  expect(activeHref("/transactions/import", hrefs)).toBe("/transactions");
  expect(activeHref("/bookkeeping/rules", hrefs)).toBe("/bookkeeping/rules");
  // A page whose name only starts the same way isn't under it.
  expect(activeHref("/bankruptcy", hrefs)).toBeNull();
  expect(activeHref("/payroll", hrefs)).toBeNull();
  expect(activeHref(null, hrefs)).toBeNull();
});
