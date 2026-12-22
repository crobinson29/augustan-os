/** Paying bills in a batch: loading what's open and recording full payments in one go. */
import { db } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import { PostingError } from "@/modules/finance/post-entry";
import { isCashAccount } from "@/modules/finance/reports";
import { paymentPlan, type PayableBill } from "./bills";
import { numberChecks } from "./checks";
import { recordPayment } from "./invoice-posting";
import { balanceDue } from "./invoices";

/** Every recorded, unpaid bill of one company. */
export async function openBills(entityId: string): Promise<PayableBill[]> {
  const rows = await db.invoice.findMany({
    where: { entityId, kind: "BILL", status: "OPEN" },
    orderBy: [{ dueDate: "asc" }, { number: "asc" }],
    select: { id: true, number: true, reference: true, dueDate: true, total: true, amountPaid: true, status: true, contactId: true, contact: { select: { name: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    vendor: r.contact.name,
    contactId: r.contactId,
    number: r.number,
    reference: r.reference,
    dueDate: r.dueDate,
    balance: balanceDue(r),
    status: r.status,
  }));
}

/** The bank, cash and card accounts a company can pay from. */
export async function payFromAccounts(entityId: string) {
  const rows = await db.ledgerAccount.findMany({
    where: { entityId, archivedAt: null },
    orderBy: { code: "asc" },
    select: { id: true, code: true, name: true, type: true },
  });
  return rows.filter((a) => isCashAccount(a.code, a.type));
}

/** Pays each chosen bill in full from one account on one date. All or nothing. */
export async function payBills(input: {
  organizationId: string;
  entityId: string;
  billIds: string[];
  accountId: string;
  date: Date;
  actorId: string;
  /** Paying by paper check: the first check number; one check per vendor, numbered in vendor order. */
  firstCheck?: number | null;
}): Promise<{ count: number; total: bigint; paymentIds: string[]; checks: number }> {
  return db.$transaction(async (tx) => {
    const bills = await openBills(input.entityId);
    const plan = paymentPlan(input.billIds, bills);
    if ("error" in plan) throw new PostingError(plan.error);
    const vendorKey = (b: { contactId?: string; vendor: string }) => b.contactId ?? b.vendor;
    const numbers = input.firstCheck
      ? numberChecks([...plan.bills].sort((a, b) => a.vendor.localeCompare(b.vendor)).map((b) => ({ contactId: vendorKey(b) })), input.firstCheck)
      : null;
    const paymentIds: string[] = [];
    for (const b of plan.bills) {
      const payment = await recordPayment(tx, {
        checkNumber: numbers?.get(vendorKey(b)) ?? null,
        organizationId: input.organizationId,
        invoiceId: b.id,
        date: input.date,
        amount: b.balance,
        accountId: input.accountId,
        actorId: input.actorId,
      });
      paymentIds.push(payment.id);
    }
    await recordAudit(tx, {
      organizationId: input.organizationId,
      actorId: input.actorId,
      action: "create",
      objectType: "BillPaymentBatch",
      objectId: input.entityId,
      after: { bills: plan.bills.map((b) => b.id), total: plan.total.toString(), date: input.date.toISOString().slice(0, 10), ...(numbers ? { firstCheck: input.firstCheck, checks: numbers.size } : {}) },
    });
    return { count: plan.bills.length, total: plan.total, paymentIds, checks: numbers?.size ?? 0 };
  }, { timeout: 60_000 });
}
