// Database side of the 1099 list (Module 8): payments on bills for a year, as VendorPayment rows.
import { db } from "@/lib/db";
import { isCardAccount, type VendorPayment } from "./vendors";

/** Bill payments (not undone) dated in `year` for the organization, optionally one company. */
export async function vendorPayments(organizationId: string, year: number, entityId?: string): Promise<VendorPayment[]> {
  const rows = await db.invoicePayment.findMany({
    where: {
      undoEntryId: null,
      date: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) },
      invoice: { kind: "BILL", entity: { organizationId, ...(entityId ? { id: entityId } : {}) } },
    },
    select: {
      date: true,
      amount: true,
      account: { select: { code: true, type: true } },
      invoice: { select: { contact: { select: { id: true, name: true, is1099: true, w9OnFile: true, taxIdKind: true, taxIdLast4: true } } } },
    },
  });
  return rows.map((r) => ({
    contactId: r.invoice.contact.id,
    name: r.invoice.contact.name,
    is1099: r.invoice.contact.is1099,
    w9OnFile: r.invoice.contact.w9OnFile,
    taxIdKind: r.invoice.contact.taxIdKind,
    taxIdLast4: r.invoice.contact.taxIdLast4,
    date: r.date.toISOString().slice(0, 10),
    amount: r.amount,
    byCard: isCardAccount(r.account),
  }));
}
