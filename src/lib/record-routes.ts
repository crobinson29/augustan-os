/**
 * The addresses that open one record by its ID (/invoices/<id>, /payroll/runs/<id>/stubs…).
 * The proxy uses this to answer 404 before a page starts when the record isn't in the
 * signed-in person's organization. Pages check again on their own: this only fixes the
 * status code, because a page that has started streaming can no longer change it from 200.
 */

export type RecordKind =
  | "entry"
  | "account"
  | "contact"
  | "invoice"
  | "bill"
  | "item"
  | "recipe"
  | "count"
  | "purchaseOrder"
  | "employee"
  | "payRun"
  | "reconciliation"
  | "document"
  | "loan"
  | "creditLine"
  | "asset";

const UUID = "([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})";

const routes: [RegExp, RecordKind][] = (
  [
    ["/transactions/{id}(/edit)?", "entry"],
    ["/accounts/{id}", "account"],
    ["/customers/{id}", "contact"],
    ["/invoices/{id}(/edit|/pdf)?", "invoice"],
    ["/bills/{id}(/edit|/pdf)?", "bill"],
    ["/inventory/items/{id}", "item"],
    ["/inventory/recipes/{id}", "recipe"],
    ["/inventory/counts/{id}", "count"],
    ["/purchasing/{id}(/pdf)?", "purchaseOrder"],
    ["/payroll/employees/{id}", "employee"],
    ["/payroll/runs/{id}(/stubs|/direct-deposit|/direct-deposit/file)?", "payRun"],
    ["/bank/reconcile/{id}", "reconciliation"],
    ["/documents/{id}(/file)?", "document"],
    ["/loans/{id}(/edit)?", "loan"],
    ["/loans/credit/{id}", "creditLine"],
    ["/assets/{id}(/edit)?", "asset"],
  ] as const
).map(([pattern, kind]) => [new RegExp(`^${pattern.replace("{id}", UUID)}/?$`, "i"), kind]);

/** The record an address opens, or null for every other address. */
export function recordRoute(pathname: string): { kind: RecordKind; id: string } | null {
  for (const [re, kind] of routes) {
    const m = re.exec(pathname);
    if (m) return { kind, id: m[1].toLowerCase() };
  }
  return null;
}
