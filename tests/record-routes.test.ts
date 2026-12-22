import { describe, expect, test } from "vitest";
import { recordRoute } from "@/lib/record-routes";

const id = "01a299f5-548f-749a-bbe2-ad9cfa14ea42";

describe("recordRoute", () => {
  test.each([
    [`/transactions/${id}`, "entry"],
    [`/transactions/${id}/edit`, "entry"],
    [`/accounts/${id}`, "account"],
    [`/customers/${id}`, "contact"],
    [`/invoices/${id}`, "invoice"],
    [`/invoices/${id}/edit`, "invoice"],
    [`/invoices/${id}/pdf`, "invoice"],
    [`/bills/${id}/pdf`, "bill"],
    [`/inventory/items/${id}`, "item"],
    [`/inventory/recipes/${id}`, "recipe"],
    [`/inventory/counts/${id}`, "count"],
    [`/purchasing/${id}/pdf`, "purchaseOrder"],
    [`/payroll/employees/${id}`, "employee"],
    [`/payroll/runs/${id}/stubs`, "payRun"],
    [`/bank/reconcile/${id}`, "reconciliation"],
    [`/documents/${id}/file`, "document"],
    [`/loans/${id}`, "loan"],
    [`/loans/${id}/edit`, "loan"],
    [`/loans/credit/${id}`, "creditLine"],
    [`/assets/${id}`, "asset"],
    [`/assets/${id}/edit`, "asset"],
  ])("%s opens a %s", (path, kind) => {
    expect(recordRoute(path)).toEqual({ kind, id });
  });

  test("upper-case IDs and a trailing slash still count", () => {
    expect(recordRoute(`/invoices/${id.toUpperCase()}/`)).toEqual({ kind: "invoice", id });
  });

  test.each([
    "/",
    "/invoices",
    "/invoices/new",
    "/customers/1099",
    "/payroll/employees/new",
    `/invoices/${id}/something`,
    `/reports/${id}`,
    `/invoices/${id}x`,
  ])("%s is not a record address", (path) => {
    expect(recordRoute(path)).toBeNull();
  });
});
