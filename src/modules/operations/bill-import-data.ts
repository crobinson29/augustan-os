/** Importing bills from a CSV file: loading what the plan needs, and saving the drafts. */
import { db } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import { matchLocation } from "@/modules/finance/imports";
import { isCashAccount } from "@/modules/finance/reports";
import { normalizeRef, planBillImport, type FileBill, type PlannedBill } from "./bills";
import { saveDraft } from "./invoice-posting";
import { PAYABLE_CODE } from "./invoices";

/** The plan for one company: what each bill in the file becomes. */
export async function planImport(organizationId: string, entityId: string, bills: FileBill[]): Promise<PlannedBill[]> {
  const [vendors, accounts, locations, existingBills] = await Promise.all([
    db.contact.findMany({
      where: { organizationId, isVendor: true, archivedAt: null },
      select: { id: true, name: true, defaultAccountCode: true, paymentTermsDays: true },
    }),
    db.ledgerAccount.findMany({
      where: { entityId, archivedAt: null, type: { in: ["EXPENSE", "ASSET"] } },
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true, type: true },
    }),
    db.location.findMany({ where: { entityId, archivedAt: null }, select: { id: true, name: true, code: true } }),
    db.invoice.findMany({
      where: { entityId, kind: "BILL", status: { not: "VOID" }, reference: { not: null } },
      select: { contactId: true, reference: true },
    }),
  ]);
  const usable = accounts.filter((a) => a.code !== PAYABLE_CODE && !isCashAccount(a.code, a.type));
  const existing = new Set(existingBills.map((b) => `${b.contactId}|${normalizeRef(b.reference)}`));
  return planBillImport(bills, vendors, usable, (text) => matchLocation(text, locations), existing);
}

/** Saves every bill the plan doesn't skip as a draft (adding new vendors). All or nothing. */
export async function importBills(organizationId: string, entityId: string, actorId: string, plan: PlannedBill[]): Promise<{ drafts: number; vendors: number }> {
  const todo = plan.filter((b) => b.skip === null);
  return db.$transaction(
    async (tx) => {
      const added = new Map<string, string>();
      for (const b of todo) {
        let contactId = b.contactId;
        if (!contactId) {
          const key = b.vendor.toLowerCase();
          contactId = added.get(key) ?? null;
          if (!contactId) {
            const contact = await tx.contact.create({ data: { organizationId, name: b.vendor, isCustomer: false, isVendor: true } });
            await recordAudit(tx, { organizationId, actorId, action: "create", objectType: "Contact", objectId: contact.id, after: { name: b.vendor, isVendor: true, from: "bill import" } });
            contactId = contact.id;
            added.set(key, contactId);
          }
        }
        await saveDraft(tx, {
          organizationId,
          actorId,
          draft: {
            kind: "BILL",
            entityId,
            contactId,
            reference: b.reference,
            issueDate: new Date(`${b.date}T00:00:00Z`),
            dueDate: new Date(`${b.dueDate}T00:00:00Z`),
            locationId: b.locationId,
            memo: "Imported from a bill file",
            lines: b.lines.map((l) => ({ description: l.description, quantityMilli: 1000, unitPrice: l.amount, accountId: l.accountId })),
          },
        });
      }
      return { drafts: todo.length, vendors: added.size };
    },
    { timeout: 60_000 },
  );
}
