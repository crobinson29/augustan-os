import "server-only";
import { db } from "@/lib/db";
import type { RecordKind } from "@/lib/record-routes";

/**
 * Whether a record opened by its ID belongs to an organization. Used by the proxy to
 * answer 404 before a page starts; each page still checks for itself.
 */
export async function recordInOrganization(kind: RecordKind, id: string, organizationId: string): Promise<boolean> {
  const entity = { entity: { organizationId } };
  const where = { id };
  const found = await (() => {
    switch (kind) {
      case "entry":
        return db.journalEntry.count({ where: { ...where, ...entity } });
      case "account":
        return db.ledgerAccount.count({ where: { ...where, ...entity } });
      case "contact":
        return db.contact.count({ where: { ...where, organizationId } });
      case "invoice":
        return db.invoice.count({ where: { ...where, kind: "INVOICE", ...entity } });
      case "bill":
        return db.invoice.count({ where: { ...where, kind: "BILL", ...entity } });
      case "item":
        return db.inventoryItem.count({ where: { ...where, ...entity } });
      case "recipe":
        return db.recipe.count({ where: { ...where, ...entity } });
      case "count":
        return db.inventoryCount.count({ where: { ...where, ...entity } });
      case "purchaseOrder":
        return db.purchaseOrder.count({ where: { ...where, ...entity } });
      case "employee":
        return db.employee.count({ where: { ...where, ...entity } });
      case "payRun":
        return db.payRun.count({ where: { ...where, ...entity } });
      case "reconciliation":
        return db.bankReconciliation.count({ where: { ...where, ...entity } });
      case "document":
        return db.document.count({ where: { ...where, organizationId } });
      case "loan":
        return db.loan.count({ where: { ...where, ...entity } });
      case "creditLine":
        return db.creditLine.count({ where: { ...where, ...entity } });
      case "asset":
        return db.fixedAsset.count({ where: { ...where, ...entity } });
    }
  })();
  return found > 0;
}

/**
 * The organization the signed-in user works in (their first, as requireMember picks it),
 * or null when they have none.
 */
export async function organizationOf(userId: string): Promise<string | null> {
  const membership = await db.membership.findFirst({
    where: { userId },
    orderBy: { createdAt: "asc" },
    select: { organizationId: true },
  });
  return membership?.organizationId ?? null;
}
