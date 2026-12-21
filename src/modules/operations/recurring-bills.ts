/** Recurring bills (rent, insurance, subscriptions): templates and the job that turns them into bills. */
import { db } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import { PostingError } from "@/modules/finance/post-entry";
import { dueOccurrences, firstOccurrence, readDayOfMonth, type RecurringRun } from "./bills";
import { recordInvoice, saveDraft } from "./invoice-posting";
import { dueDateFor, parsePrice } from "./invoices";

export type RecurringInput = {
  entityId: string;
  contactId: string;
  locationId: string | null;
  accountId: string;
  description: string;
  amount: string;
  dayOfMonth: string;
  startDate: Date;
  autoRecord: boolean;
};

/** Creates a recurring bill after checking every field belongs to this organization. */
export async function createRecurringBill(organizationId: string, actorId: string, input: RecurringInput) {
  const description = input.description.trim().replace(/\s+/g, " ");
  if (description.length < 2 || description.length > 200) throw new PostingError("Describe the bill (2 to 200 characters), e.g. Rent.");
  const day = readDayOfMonth(input.dayOfMonth);
  if (typeof day !== "number") throw new PostingError(day.error);
  return db.$transaction(async (tx) => {
    const entity = await tx.entity.findFirst({ where: { id: input.entityId, organizationId }, select: { id: true, currency: true } });
    if (!entity) throw new PostingError("Company not found.");
    const amount = parsePrice(input.amount, entity.currency);
    if (amount === null || amount <= 0n) throw new PostingError("Enter the amount of each bill.");
    const contact = await tx.contact.findFirst({ where: { id: input.contactId, organizationId, isVendor: true, archivedAt: null }, select: { id: true } });
    if (!contact) throw new PostingError("Choose a vendor.");
    const account = await tx.ledgerAccount.findFirst({
      where: { id: input.accountId, entityId: entity.id, archivedAt: null, type: { in: ["EXPENSE", "ASSET"] } },
      select: { id: true },
    });
    if (!account) throw new PostingError("Choose the account the bill is for.");
    if (input.locationId && !(await tx.location.count({ where: { id: input.locationId, entityId: entity.id } }))) {
      throw new PostingError("Shop not found.");
    }
    const created = await tx.recurringBill.create({
      data: {
        entityId: entity.id,
        contactId: contact.id,
        locationId: input.locationId,
        accountId: account.id,
        description,
        amount,
        dayOfMonth: day,
        nextDate: firstOccurrence(input.startDate, day),
        autoRecord: input.autoRecord,
        createdById: actorId,
      },
    });
    await recordAudit(tx, {
      organizationId,
      actorId,
      action: "create",
      objectType: "RecurringBill",
      objectId: created.id,
      after: { description, amount: amount.toString(), dayOfMonth: day, autoRecord: input.autoRecord },
    });
    return created;
  });
}

async function findTemplate(organizationId: string, id: string) {
  const t = await db.recurringBill.findFirst({ where: { id, entity: { organizationId } } });
  if (!t) throw new PostingError("Recurring bill not found.");
  return t;
}

/** Pauses or resumes. Resuming starts again from today: missed months are not caught up. */
export async function setRecurringPaused(organizationId: string, actorId: string, id: string, paused: boolean, today: Date) {
  const t = await findTemplate(organizationId, id);
  await db.$transaction(async (tx) => {
    await tx.recurringBill.update({
      where: { id: t.id },
      data: paused ? { pausedAt: new Date() } : { pausedAt: null, nextDate: t.nextDate < today ? firstOccurrence(today, t.dayOfMonth) : t.nextDate },
    });
    await recordAudit(tx, { organizationId, actorId, action: paused ? "archive" : "restore", objectType: "RecurringBill", objectId: t.id });
  });
}

/** Deletes the template only; bills already made stay. */
export async function deleteRecurringBill(organizationId: string, actorId: string, id: string) {
  const t = await findTemplate(organizationId, id);
  await db.$transaction(async (tx) => {
    await tx.recurringBill.delete({ where: { id: t.id } });
    await recordAudit(tx, {
      organizationId,
      actorId,
      action: "delete",
      objectType: "RecurringBill",
      objectId: t.id,
      before: { description: t.description, amount: t.amount.toString(), dayOfMonth: t.dayOfMonth },
    });
  });
}

/**
 * Makes every bill that has come due (dated on or before `today`) from the active templates.
 * Each becomes a draft; it is also recorded when the template says so and bill approval is off.
 * A bill that can't be recorded (e.g. its month is closed) stays a draft and is reported.
 */
export async function runRecurringBills(organizationId: string, actorId: string, today: Date): Promise<RecurringRun> {
  const templates = await db.recurringBill.findMany({
    where: { pausedAt: null, nextDate: { lte: today }, entity: { organizationId, archivedAt: null } },
    include: { contact: { select: { name: true, paymentTermsDays: true, archivedAt: true } }, entity: { select: { billApprovalRequired: true } } },
  });
  const run: RecurringRun = { created: 0, recorded: 0, problems: [] };
  for (const t of templates) {
    const { dates, next } = dueOccurrences(t.nextDate, t.dayOfMonth, today);
    let billIds: string[] = [];
    try {
      billIds = await db.$transaction(async (tx) => {
        // Claim the dates first so two runs at once can't make the same bills.
        const claimed = await tx.recurringBill.updateMany({ where: { id: t.id, nextDate: t.nextDate }, data: { nextDate: next } });
        if (claimed.count === 0) return [];
        const ids: string[] = [];
        for (const date of dates) {
          const bill = await saveDraft(tx, {
            organizationId,
            actorId,
            draft: {
              kind: "BILL",
              entityId: t.entityId,
              contactId: t.contactId,
              reference: null,
              issueDate: date,
              dueDate: dueDateFor(date, t.contact.paymentTermsDays),
              locationId: t.locationId,
              memo: `Recurring: ${t.description}`,
              lines: [{ description: t.description, quantityMilli: 1000, unitPrice: t.amount, accountId: t.accountId }],
            },
          });
          ids.push(bill.id);
        }
        return ids;
      });
    } catch (e) {
      if (!(e instanceof PostingError)) throw e;
      run.problems.push(`${t.description} (${t.contact.name}): ${e.message}`);
      continue;
    }
    run.created += billIds.length;
    if (!t.autoRecord || t.entity.billApprovalRequired) continue;
    for (const id of billIds) {
      try {
        await db.$transaction((tx) => recordInvoice(tx, { organizationId, invoiceId: id, actorId, allowSimilar: true }));
        run.recorded += 1;
      } catch (e) {
        if (!(e instanceof PostingError)) throw e;
        run.problems.push(`${t.description} (${t.contact.name}) was left as a draft: ${e.message}`);
      }
    }
  }
  return run;
}
