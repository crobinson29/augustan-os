/**
 * Inside the app's own code (test database): signed in as Alpha's owner, every Ask Augustan
 * tool and the chat answer only from Alpha's books, and every server action handed one of
 * Bravo's IDs changes nothing of Bravo's. Bravo's rows are compared before and after.
 */
import { afterAll, beforeAll, describe, expect, inject, test, vi } from "vitest";
import type { SeededOrg } from "./seed";

const { a, b } = JSON.parse(inject("seed")) as { a: SeededOrg; b: SeededOrg };

// Who is signed in: Alpha's owner. Everything else about sessions runs as in the app.
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {}, delete: () => {}, has: () => false }),
}));
vi.mock("@/lib/auth", () => ({
  signUpAllowed: () => false,
  auth: {
    api: {
      getSession: async () => ({ user: { id: a.userId, name: "Alpha Owner", email: a.email } }),
    },
  },
}));
vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  updateTag: () => {},
  refresh: () => {},
  cacheTag: () => {},
  cacheLife: () => {},
  unstable_cache: <T>(fn: T) => fn,
}));

const { db } = await import("@/lib/db");
const { runTool, toolList } = await import("@/modules/finance/tools");

/** Text found in a result that belongs to Bravo, leaving out what the request itself sent in. */
function leaks(value: unknown, sent: string[] = []): string[] {
  let text = JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) ?? "";
  for (const s of sent) text = text.split(s).join("");
  const found = b.markers.filter((m) => text.includes(m));
  for (const id of [b.organizationId, b.entityId, b.locationId, ...Object.values(b.ids)]) if (text.includes(id)) found.push(`id ${id}`);
  return found;
}

const json = (value: unknown) => JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? `${v}n` : v));

/** Every row of Bravo's that an action could touch, as text to compare. */
async function bravoRows(): Promise<string> {
  const entity = { entityId: b.entityId };
  const org = { organizationId: b.organizationId };
  return json(
    await Promise.all([
      db.organization.findUnique({ where: { id: b.organizationId } }),
      db.membership.findMany({ where: org, orderBy: { id: "asc" } }),
      db.user.findUnique({ where: { id: b.userId } }),
      db.entity.findUnique({ where: { id: b.entityId } }),
      db.location.findMany({ where: entity, orderBy: { id: "asc" } }),
      db.ledgerAccount.findMany({ where: entity, orderBy: { id: "asc" } }),
      db.journalEntry.findMany({ where: entity, orderBy: { id: "asc" }, include: { lines: { orderBy: { id: "asc" } } } }),
      db.contact.findMany({ where: org, orderBy: { id: "asc" } }),
      db.invoice.findMany({ where: entity, orderBy: { id: "asc" }, include: { lines: { orderBy: { id: "asc" } }, checkouts: true } }),
      db.invoicePaySettings.findMany({ where: entity }),
      db.inventoryItem.findMany({ where: entity, orderBy: { id: "asc" } }),
      db.recipe.findMany({ where: entity, orderBy: { id: "asc" }, include: { lines: true } }),
      db.inventoryCount.findMany({ where: entity, orderBy: { id: "asc" }, include: { lines: true } }),
      db.inventoryMovement.findMany({ where: entity, orderBy: { id: "asc" } }),
      db.purchaseOrder.findMany({ where: entity, orderBy: { id: "asc" }, include: { lines: true, receipts: { include: { lines: true } } } }),
      db.employee.findMany({ where: entity, orderBy: { id: "asc" }, include: { availability: { orderBy: { id: "asc" } }, timeOff: { orderBy: { id: "asc" } }, swapsOffered: { orderBy: { id: "asc" } }, staffSessions: { orderBy: { id: "asc" } }, staffLinks: { orderBy: { id: "asc" } } } }),
      db.payRun.findMany({ where: entity, orderBy: { id: "asc" }, include: { lines: true } }),
      db.bankReconciliation.findMany({ where: entity, orderBy: { id: "asc" } }),
      db.document.findMany({ where: org, orderBy: { id: "asc" } }),
      db.shift.findMany({ where: entity, orderBy: { id: "asc" } }),
      db.scheduleWeek.findMany({ where: { location: { entityId: b.entityId } }, orderBy: { id: "asc" } }),
      // The clock itself counts wrong PINs, so only what makes it Bravo's is compared.
      db.timeClock.findMany({ where: entity, orderBy: { id: "asc" }, select: { id: true, name: true, locationId: true, timeZone: true, tokenDigest: true, revokedAt: true } }),
      db.timeClockPin.findMany({ where: entity, orderBy: { id: "asc" } }),
      db.timePunch.findMany({ where: entity, orderBy: { id: "asc" } }),
      db.loan.findMany({ where: entity, orderBy: { id: "asc" }, include: { payments: true, extraPayments: true, rateChanges: true } }),
      db.creditLine.findMany({ where: entity, orderBy: { id: "asc" }, include: { activity: true } }),
      db.forecastScenario.findMany({ where: { organizationId: b.organizationId }, orderBy: { id: "asc" } }),
      db.prenoteFile.findMany({ where: entity, orderBy: { id: "asc" } }),
      db.vendorPrice.findMany({ where: { OR: [{ contact: { organizationId: b.organizationId } }, { item: entity }] }, orderBy: { id: "asc" } }),
      db.salesTaxSettings.findMany({ where: entity }),
      db.shopTaxRate.findMany({ where: { locationId: b.locationId }, orderBy: { id: "asc" } }),
      db.salesTaxFiling.findMany({ where: entity, orderBy: { id: "asc" } }),
      db.fixedAsset.findMany({ where: entity, orderBy: { id: "asc" }, include: { transfers: true } }),
      db.depreciationRun.findMany({ where: entity, orderBy: { id: "asc" }, include: { lines: true } }),
      db.importedLine.findMany({ where: entity, orderBy: { id: "asc" } }),
      db.categoryRule.findMany({ where: entity, orderBy: { id: "asc" } }),
      db.posPayout.findMany({ where: entity, orderBy: { id: "asc" } }),
      db.posSyncStatus.findMany({ where: entity }),
      db.necFiling.findMany({ where: entity, orderBy: { id: "asc" } }),
      db.irisTemplate.findMany({ where: org, orderBy: { id: "asc" } }),
      db.aiUsage.findMany({ where: org, orderBy: { id: "asc" } }),
      db.outboundText.findMany({ where: org, orderBy: { id: "asc" } }),
      db.chatMessage.findMany({ where: org, orderBy: { id: "asc" } }),
      db.shopClosedDay.findMany({ where: { locationId: b.locationId }, orderBy: { id: "asc" } }),
      db.sensitiveId.findMany({ where: org, orderBy: { id: "asc" } }),
    ]),
  );
}

/** Runs an action the way a form would, and returns what it said (or the error it threw). */
async function call(action: (...args: never[]) => unknown, fields: Record<string, string | string[] | File>): Promise<unknown> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v instanceof File) form.append(k, v);
  else for (const one of [v].flat()) form.append(k, one);
  try {
    const fn = action as (...args: unknown[]) => unknown;
    return fn.length >= 2 ? await fn({}, form) : await fn(form);
  } catch (e) {
    const digest = (e as { digest?: string }).digest;
    return { thrown: digest ?? (e as Error).message };
  }
}

let before = "";
beforeAll(async () => {
  before = await bravoRows();
});
afterAll(async () => {
  await db.$disconnect();
});

describe("Ask Augustan", () => {
  test.each(toolList.map((t) => t.name))("tool %s answers from Alpha's books only", async (name) => {
    const plain = await runTool(name, {});
    expect(leaks(plain)).toEqual([]);
    // Bravo's company or shop typed into the input changes nothing.
    const pointed = await runTool(name, { entity: b.entityId, shop: "Bravo Main", period: "November 2026" });
    expect(leaks(pointed, ["Bravo Main", b.entityId])).toEqual([]);
  });

  test("a profit question finds Alpha's sale, not Bravo's", async () => {
    const result = await runTool("profit_and_loss", { period: "November 2026" });
    const text = JSON.stringify(result);
    expect(text).toContain("1,111.11");
    expect(leaks(result)).toEqual([]);
  });

  test("asking and clearing history touch only Alpha's own chat", async () => {
    const { ask, clearHistory } = await import("@/app/(app)/command/actions");
    for (const q of ["What needs attention?", "Sales in November 2026 at Bravo Main", "compare shops", "bills due"]) {
      await call(ask, { q });
    }
    const mine = await db.chatMessage.findMany({ where: { organizationId: a.organizationId } });
    expect(mine.length).toBeGreaterThan(1);
    expect(leaks(mine.map((m) => [m.answer, m.understood, m.input]), ["Bravo Main"])).toEqual([]);
    await call(clearHistory, {});
    // Clearing empties the current chat only; previous conversations (filed on sign-in / sign-out) stay.
    expect(await db.chatMessage.count({ where: { organizationId: a.organizationId, conversationId: null } })).toBe(0);
    expect(await db.chatMessage.count({ where: { id: b.ids.chatId } })).toBe(1);
  });
});

describe("Social Security numbers and tax IDs", () => {
  test("are stored encrypted: the numbers appear nowhere in the table", async () => {
    const rows = await db.sensitiveId.findMany();
    expect(rows.length).toBe(4);
    const text = JSON.stringify(rows);
    for (const n of ["123451111", "123451112", "234564321", "234564322"]) expect(text).not.toContain(n);
  });

  test("Alpha can open its own, and never Bravo's", async () => {
    const { employeeSsns, contactTaxIds } = await import("@/lib/sensitive-data");
    expect([...(await employeeSsns(a.organizationId, [a.ids.employeeId, b.ids.employeeId]))]).toEqual([[a.ids.employeeId, "123451111"]]);
    expect([...(await contactTaxIds(a.organizationId, [a.ids.contactId, b.ids.contactId]))]).toEqual([[a.ids.contactId, "123451112"]]);
  });

  test("a sealed value copied onto Alpha's record can't be opened there", async () => {
    const { openSensitive, sealContext } = await import("@/lib/sensitive");
    const bravo = await db.sensitiveId.findFirstOrThrow({ where: { employeeId: b.ids.employeeId } });
    const env = { DATA_ENCRYPTION_KEY: process.env.DATA_ENCRYPTION_KEY };
    expect(openSensitive(bravo.sealed, sealContext(b.organizationId, "employee", b.ids.employeeId), env)).toBe("234564321");
    expect(openSensitive(bravo.sealed, sealContext(a.organizationId, "employee", a.ids.employeeId), env)).toBeNull();
  });

  test("Alpha's pages and actions never return the sealed text", async () => {
    const { loadEmployee } = await import("@/modules/payroll/payroll-data");
    const found = await loadEmployee(a.organizationId, a.ids.employeeId);
    expect(found?.employee.ssnLast4).toBe("1111");
    expect(JSON.stringify(found, (_k, v) => (typeof v === "bigint" ? String(v) : v))).not.toMatch(/"[da]:v1\./);
  });
});

describe("server actions handed Bravo's IDs", () => {
  test("change nothing of Bravo's", async () => {
    const r = (p: string) => import(p);
    const customers = await r("@/app/(app)/customers/actions");
    const transactions = await r("@/app/(app)/transactions/actions");
    const invoices = await r("@/app/(app)/invoices/actions");
    const documents = await r("@/app/(app)/documents/actions");
    const payroll = await r("@/app/(app)/payroll/actions");
    const runs = await r("@/app/(app)/payroll/runs/actions");
    const inventory = await r("@/app/(app)/inventory/actions");
    const purchasing = await r("@/app/(app)/purchasing/actions");
    const reconcile = await r("@/app/(app)/bank/reconcile/actions");
    const accounts = await r("@/app/(app)/accounts/actions");
    const closed = await r("@/app/(app)/settings/closed-days/actions");
    const settings = await r("@/app/(app)/settings/actions");
    const orgSettings = await r("@/app/(app)/settings/organization-actions");
    const pos = await r("@/app/(app)/settings/connections/toast-actions");
    const payLinks = await r("@/app/(app)/invoices/pay-link-actions");
    const paySettings = await r("@/app/(app)/settings/connections/pay-actions");
    const schedule = await r("@/app/(app)/schedule/actions");
    const availability = await r("@/app/(app)/schedule/availability/actions");
    const staffApp = await r("@/app/(app)/schedule/staff-app/actions");
    const timecards = await r("@/app/(app)/schedule/timecards/actions");
    const clock = await r("@/app/(app)/schedule/time-clock/actions");
    const loans = await r("@/app/(app)/loans/actions");
    const credit = await r("@/app/(app)/loans/credit/actions");
    const itemCosts = await r("@/app/(app)/invoices/item-cost-actions");
    const forecast = await r("@/app/(app)/forecast/actions");
    const deposits = await r("@/app/(app)/payroll/direct-deposit-actions");
    const prices = await r("@/app/(app)/customers/price-actions");
    const salesTax = await r("@/app/(app)/sales-tax/actions");
    const assets = await r("@/app/(app)/assets/actions");
    const cardDeposits = await r("@/app/(app)/bank/deposits/actions");
    const iris = await r("@/app/(app)/customers/1099/efile/actions");
    const scans = await r("@/app/(app)/bills/scan/actions");
    const aiSet = await r("@/app/(app)/settings/ai/actions");
    const texts = await r("@/app/(app)/payroll/texts-actions");
    const books = await r("@/app/(app)/bookkeeping/actions");
    const qb = await r("@/app/(app)/transactions/import/quickbooks-actions");
    const qbJournal = "Date,Type,Account,Debit,Credit\n01/02/2026,Check,Rent,5.00,\n,,Checking,,5.00\n";

    const B = b.ids;
    const bravoMembership = (await db.membership.findFirstOrThrow({ where: { organizationId: b.organizationId }, select: { id: true } })).id;
    const attempts: [string, (...args: never[]) => unknown, Record<string, string | string[] | File>][] = [
      ["archive contact", customers.setContactArchived, { id: B.contactId, archive: "yes" }],
      ["edit contact", customers.updateContact, { id: B.contactId, name: "Taken over", isVendor: "on" }],
      ["set tax ID on Bravo's vendor", customers.updateContact, { id: B.contactId, name: "Bravo Vendor Co", isVendor: "on", taxIdKind: "EIN", taxId: "12-3456789" }],
      ["remove tax ID of Bravo's vendor", customers.updateContact, { id: B.contactId, name: "Bravo Vendor Co", isVendor: "on", taxIdRemove: "on" }],
      ["set SSN on Bravo's employee", payroll.updateEmployee, { id: B.employeeId, firstName: "X", lastName: "Y", ssn: "123-45-6789", hiredOn: "2026-01-05" }],
      ["reverse entry", transactions.reverseEntryAction, { entryId: B.saleEntryId }],
      [
        "record entry in Bravo's company",
        transactions.recordEntry,
        { entityId: b.entityId, kind: "MONEY_IN", date: "2026-11-11", amount: "5.00", memo: "intruder", accountA: B.accountId, accountB: B.accountId, locationId: b.locationId },
      ],
      ["edit entry", transactions.editEntry, { entryId: B.saleEntryId, mode: "simple", amount: "1.00", date: "2026-11-10", memo: "x" }],
      ["delete invoice draft", invoices.deleteDraftAction, { id: B.invoiceId }],
      ["record bill", invoices.recordAction, { id: B.billId }],
      ["void invoice", invoices.voidAction, { id: B.invoiceId, confirm: "yes" }],
      ["pay link for Bravo's invoice", payLinks.makePayLinkAction, { id: B.invoiceId }],
      ["check Bravo's invoice for online payments", payLinks.checkPaymentsAction, { id: B.invoiceId }],
      ["connect Stripe for Bravo's company", paySettings.savePayAction, { entityId: b.entityId, key: "sk_test_taken_over_123456", depositAccountId: "" }],
      ["disconnect Bravo's Stripe", paySettings.removePayAction, { entityId: b.entityId }],
      ["pay invoice", invoices.paymentAction, { id: B.invoiceId, amount: "1.00", date: "2026-11-20", accountId: B.accountId }],
      ["edit document", documents.editDocumentAction, { id: B.documentId, title: "Taken over", kind: "OTHER" }],
      ["delete document", documents.deleteDocumentAction, { id: B.documentId }],
      ["terminate employee", payroll.terminateEmployee, { id: B.employeeId, lastDay: "2026-12-01", reason: "x" }],
      ["change pay", payroll.changePay, { id: B.employeeId, direction: "up", amount: "1.00", effectiveOn: "2026-12-01" }],
      ["approve pay run", runs.approvePayRun, { runId: B.payRunId }],
      ["delete pay run", runs.deletePayRun, { runId: B.payRunId }],
      ["archive item", inventory.archiveItemAction, { id: B.itemId, archive: "yes" }],
      ["log waste in Bravo's company", inventory.movementAction, { entityId: b.entityId, kind: "WASTE", date: "2026-12-01", itemId: B.itemId, from: b.locationId, quantity: "1" }],
      ["move Bravo's stock from our company", inventory.movementAction, { entityId: a.entityId, kind: "TRANSFER", date: "2026-12-01", itemId: B.itemId, from: b.locationId, to: a.locationId, quantity: "1" }],
      ["delete recipe", inventory.deleteRecipeAction, { id: B.recipeId }],
      ["delete count", inventory.deleteCountAction, { id: B.countId }],
      ["start count in Bravo's shop", inventory.startCountAction, { entityId: b.entityId, locationId: b.locationId, date: "2026-12-01" }],
      ["mark order sent", purchasing.orderStatusAction, { id: B.purchaseOrderId, to: "SENT" }],
      ["close Bravo's order", purchasing.orderStatusAction, { id: B.purchaseOrderId, to: "RECEIVED" }],
      ["email Bravo's order", purchasing.emailOrderAction, { id: B.purchaseOrderId }],
      ["receive Bravo's order", purchasing.receiveAction, { id: B.purchaseOrderId, billDate: "2026-12-01", finish: "on" }],
      ["discard reconciliation", reconcile.discardReconciliationAction, { id: B.reconciliationId }],
      ["archive account", accounts.setAccountArchived, { accountId: B.accountId, archive: "true" }],
      ["mark Bravo's shop closed", closed.markClosedAction, { locationId: b.locationId, from: "2026-12-24", to: "2026-12-25", note: "x" }],
      ["closed weekdays for Bravo's shop", closed.closedWeekdaysAction, { locationId: b.locationId, weekday: ["0", "1"] }],
      ["add Bravo's owner as a member", settings.addMember, { email: b.email, name: "Someone", role: "VIEWER" }],
      ["email a password link to Bravo's member", settings.emailPasswordLink, { membershipId: bravoMembership }],
      ["change the role of Bravo's member", orgSettings.changeMember, { membershipId: bravoMembership, role: "VIEWER" }],
      ["remove Bravo's member", orgSettings.changeMember, { membershipId: bravoMembership, role: "remove" }],
      ["rename Bravo's company", orgSettings.saveCompany, { id: b.entityId, name: "Taken over" }],
      ["add a shop to Bravo's company", orgSettings.saveShop, { entityId: b.entityId, name: "Taken over" }],
      ["rename Bravo's shop", orgSettings.saveShop, { entityId: a.entityId, id: b.locationId, name: "Taken over" }],
      ["archive Bravo's shop", orgSettings.setShopArchived, { id: b.locationId, archive: "1" }],
      ["link POS IDs in Bravo's company", pos.saveToastShops, { entityId: b.entityId }],
      ["price list on Bravo's vendor", prices.savePriceListAction, { contactId: b.ids.contactId, item: a.ids.itemId, [`price_${a.ids.itemId}`]: "1.00" }],
      ["Bravo's item on Alpha's price list", prices.savePriceListAction, { contactId: a.ids.contactId, item: b.ids.itemId, [`price_${b.ids.itemId}`]: "1.00" }],
      ["prenote file for Bravo's company", deposits.createPrenoteFileAction, { entityId: b.entityId }],
      ["delete Bravo's forecast scenario", forecast.deleteScenarioAction, { id: b.ids.scenarioId }],
      ["item costs from Bravo's bill", itemCosts.billItemCostsAction, { billId: b.ids.billId, line_x: a.ids.itemId }],
      ["Bravo's item costs from Alpha's bill", itemCosts.billItemCostsAction, { billId: a.ids.billId, line_x: b.ids.itemId }],
      ["approve Bravo's shift swap", schedule.decideSwapAction, { entity: a.entityId, shop: a.locationId, week: "2027-01-04", swap: b.ids.swapId, decision: "approve" }],
      ["decline Bravo's shift swap", schedule.decideSwapAction, { entity: a.entityId, shop: a.locationId, week: "2027-01-04", swap: b.ids.swapId, decision: "decline" }],
      ["sign out Bravo's staff phones", staffApp.signOutStaffAction, { employee: b.ids.employeeId }],
      ["email a staff app link to Bravo's employee", staffApp.inviteStaffAction, { employee: b.ids.employeeId }],
      ["turn the staff app off (Alpha's own switch only)", staffApp.setStaffAppAction, { enabled: "off" }],
      ["Bravo's availability", availability.saveAvailabilityAction, { entity: b.entityId, shop: b.locationId, [`a_${b.ids.employeeId}_1`]: "off" }],
      ["Bravo's availability through Alpha's company", availability.saveAvailabilityAction, { entity: a.entityId, shop: b.locationId, [`a_${b.ids.employeeId}_1`]: "off" }],
      ["time off for Bravo's employee", availability.addTimeOffAction, { entity: a.entityId, shop: a.locationId, employee: b.ids.employeeId, from: "2027-02-01", to: "2027-02-02" }],
      ["remove Bravo's time off", availability.removeTimeOffAction, { entity: a.entityId, shop: a.locationId, id: b.ids.timeOffId }],
      ["fill Bravo's week automatically", schedule.autoFillAction, { entity: b.entityId, shop: b.locationId, week: "2027-01-04", hours: "9-17", perShift: "2" }],
      ["fill Bravo's shop from Alpha's company", schedule.autoFillAction, { entity: a.entityId, shop: b.locationId, week: "2027-01-04", hours: "9-17", perShift: "2" }],
      ["email Bravo's schedule", schedule.emailScheduleAction, { entity: b.entityId, shop: b.locationId, week: "2026-11-09" }],
      ["text Bravo's schedule", schedule.textScheduleAction, { entity: b.entityId, shop: b.locationId, week: "2026-11-09" }],
      ["schedule target in Bravo's company", schedule.targetLaborAction, { entity: b.entityId, shop: b.locationId, week: "2026-11-09", target: "50" }],
      ["save timecards in Bravo's shop", timecards.saveTimecardsAction, { entity: b.entityId, shop: b.locationId, week: "2026-11-09" }],
      ["timecards from Bravo's schedule", timecards.copyScheduleAction, { entity: b.entityId, shop: b.locationId, week: "2026-11-09" }],
      ["approve Bravo's timecards", timecards.approveTimecardsAction, { entity: b.entityId, shop: b.locationId, week: "2026-11-09" }],
      ["time clock for Bravo's shop", clock.addClockAction, { shop: b.locationId, name: "Taken over", timeZone: "America/Chicago" }],
      ["turn off Bravo's time clock", clock.revokeClockAction, { clock: b.clockId }],
      ["PIN for Bravo's employee", clock.setPinAction, { shop: b.locationId, employee: b.ids.employeeId, pin: "4826" }],
      ["remove PIN of Bravo's employee", clock.setPinAction, { shop: b.locationId, employee: b.ids.employeeId, remove: "yes" }],
      ["loan in Bravo's company", loans.saveLoanAction, { entity: b.entityId, name: "Taken over", kind: "LEVEL", principal: "1000", rate: "5", firstPaymentDate: "2027-01-01", termMonths: "12", loanAccountId: "", interestAccountId: "", paidFromAccountId: "" }],
      ["change Bravo's loan", loans.saveLoanAction, { id: b.ids.loanId, entity: a.entityId, name: "Taken over", kind: "LEVEL", principal: "1000", rate: "5", firstPaymentDate: "2027-01-01", termMonths: "12" }],
      ["extra payment on Bravo's loan", loans.extraPaymentAction, { loan: b.ids.loanId, date: "2026-12-15", amount: "100", paidFrom: b.ids.accountId }],
      ["record a payment on Bravo's loan", loans.recordPaymentAction, { loan: b.ids.loanId, number: "1", date: "2026-12-15", paidFrom: b.ids.accountId }],
      ["match Bravo's loan to Bravo's entry", loans.matchPaymentAction, { loan: b.ids.loanId, number: "1", entry: b.ids.saleEntryId }],
      ["undo on Bravo's loan", loans.undoPaymentAction, { loan: b.ids.loanId }],
      ["rate change on Bravo's loan", loans.addRateChangeAction, { loan: b.ids.loanId, fromDate: "2027-03-01", rate: "9" }],
      ["remove Bravo's rate change", loans.removeRateChangeAction, { loan: b.ids.loanId, change: b.ids.rateChangeId }],
      ["remove Bravo's rate change through Alpha's loan", loans.removeRateChangeAction, { loan: a.ids.loanId, change: b.ids.rateChangeId }],
      ["archive Bravo's loan", loans.archiveLoanAction, { loan: b.ids.loanId, archive: "yes" }],
      ["draw on Bravo's line of credit", credit.creditActivityAction, { line: b.ids.creditLineId, kind: "DRAW", date: "2026-12-15", amount: "10", bank: b.ids.accountId }],
      ["undo on Bravo's line of credit", credit.undoCreditActivityAction, { line: b.ids.creditLineId }],
      ["change Bravo's line of credit", credit.updateCreditLineAction, { line: b.ids.creditLineId, name: "Taken over", limit: "1", startDate: "2026-11-01" }],
      ["archive Bravo's line of credit", credit.archiveCreditLineAction, { line: b.ids.creditLineId, archive: "yes" }],
      ["line of credit in Bravo's company", credit.createCreditLineAction, { entity: b.entityId, name: "Taken over", limit: "100", startDate: "2026-11-01" }],
      ["sales tax settings of Bravo's company", salesTax.saveSettingsAction, { entity: b.entityId, return: b.ids.taxReturnId, name: "Taken", frequency: "ANNUAL", dueDay: "5", startDate: "2026-01-01", taxAccountId: b.ids.accountId }],
      ["a new sales tax return at Bravo's company", salesTax.saveSettingsAction, { entity: b.entityId, name: "City tax", frequency: "MONTHLY", dueDay: "20", startDate: "2026-01-01", taxAccountId: b.ids.accountId }],
      ["Bravo's sales tax return from Alpha's company", salesTax.saveSettingsAction, { entity: a.entityId, return: b.ids.taxReturnId, name: "Taken", frequency: "ANNUAL", dueDay: "5", startDate: "2026-01-01", taxAccountId: a.ids.accountId }],
      ["delete Bravo's sales tax return", salesTax.deleteReturnAction, { entity: b.entityId, return: b.ids.taxReturnId }],
      ["sales tax rate at Bravo's shop", salesTax.addRateAction, { entity: a.entityId, return: a.ids.taxReturnId, location: b.locationId, fromDate: "2026-12-01", rate: "9" }],
      ["sales tax rate on Bravo's return", salesTax.addRateAction, { entity: a.entityId, return: b.ids.taxReturnId, location: a.locationId, fromDate: "2026-12-01", rate: "9" }],
      ["remove Bravo's sales tax rate", salesTax.removeRateAction, { entity: a.entityId, return: a.ids.taxReturnId, rate: b.ids.taxRateId }],
      ["file Bravo's sales tax", salesTax.recordFilingAction, { entity: b.entityId, return: b.ids.taxReturnId, period: "2026-11-01", paid: "0", paidOn: "2026-12-10", bank: b.ids.accountId }],
      ["file Bravo's return from Alpha's company", salesTax.recordFilingAction, { entity: a.entityId, return: b.ids.taxReturnId, period: "2026-11-01", paid: "0", paidOn: "2026-12-10", bank: a.ids.accountId }],
      ["match Bravo's sales tax to Bravo's entry", salesTax.matchFilingAction, { entity: b.entityId, return: b.ids.taxReturnId, period: "2026-11-01", entry: b.ids.saleEntryId }],
      ["undo Bravo's sales tax filing", salesTax.undoFilingAction, { entity: b.entityId, return: b.ids.taxReturnId }],
      ["undo Bravo's filing from Alpha's company", salesTax.undoFilingAction, { entity: a.entityId, return: b.ids.taxReturnId }],
      ["asset in Bravo's company", assets.saveAssetAction, { entity: b.entityId, name: "Taken over", cost: "100", lifeYears: "5", inService: "2026-01", assetAccountId: "", accumAccountId: "", expenseAccountId: "" }],
      ["change Bravo's asset", assets.saveAssetAction, { id: b.ids.assetId, entity: a.entityId, name: "Taken over", cost: "100", lifeYears: "5", inService: "2026-01" }],
      ["record Bravo's depreciation", assets.recordRunAction, { entity: b.entityId, month: "2026-09" }],
      ["match Bravo's depreciation", assets.matchRunAction, { entity: b.entityId, month: "2026-09", entry: b.ids.saleEntryId }],
      ["undo Bravo's depreciation", assets.undoRunAction, { entity: b.entityId }],
      ["change Bravo's tax depreciation", assets.saveAssetTaxAction, { id: b.ids.assetId, taxClass: "5", convention: "MID_QUARTER", section179: "1", bonus: "100" }],
      ["stop tracking Bravo's tax depreciation", assets.saveAssetTaxAction, { id: b.ids.assetId, taxClass: "" }],
      ["sell Bravo's asset", assets.disposeAssetAction, { asset: b.ids.assetId, date: "2026-12-01", proceeds: "1", bank: b.ids.accountId, gainLoss: b.ids.accountId }],
      ["undo sale of Bravo's asset", assets.undoDisposalAction, { asset: b.ids.assetId }],
      ["sell part of Bravo's asset", assets.disposeAssetAction, { asset: b.ids.assetId, date: "2026-12-01", share: "25", proceeds: "1", bank: b.ids.accountId, gainLoss: b.ids.accountId }],
      ["move Bravo's asset", assets.transferAssetAction, { asset: b.ids.assetId, date: "2026-12-01", to: b.locationId }],
      ["move Bravo's asset to Alpha's shop", assets.transferAssetAction, { asset: b.ids.assetId, date: "2026-12-01", to: a.locationId }],
      ["undo a move of Bravo's asset", assets.undoTransferAction, { asset: b.ids.assetId }],
      ["move Alpha's asset to Bravo's shop", assets.transferAssetAction, { asset: a.ids.assetId, date: "2026-12-01", to: b.locationId }],
      ["delete Bravo's asset", assets.deleteAssetAction, { asset: b.ids.assetId }],
      ["fetch Bravo's card deposits", cardDeposits.fetchDepositsAction, { entity: b.entityId }],
      ["texts for Bravo's employee", texts.saveTextsAction, { id: B.employeeId, phone: "(217) 555-0142", on: "on" }],
      ["turn AI on (Alpha only)", aiSet.setAiConsentAction, { on: "yes", agree: "on", organizationId: b.organizationId }],
      ["set the AI limit (Alpha only)", aiSet.setAiCapAction, { cap: "99", organizationId: b.organizationId }],
      ["make a draft from Bravo's scanned bill", scans.draftFromScanAction, { doc: B.scanId, contactId: "", newVendor: "Taken over", issueDate: "2026-11-02", total: "10.00", accountId: a.ids.accountId }],
      ["delete Bravo's scanned bill", scans.discardScanAction, { doc: B.scanId }],
      ["read a bill into Bravo's company", scans.scanBillAction, { entity: b.entityId, file: new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a])], "taken.pdf", { type: "application/pdf" }) }],
      ["record a 1099 filing for Bravo's company", iris.recordFilingAction, { entity: b.entityId, year: "2025", filedOn: "2026-02-01", receiptId: "1099-TAKEN-OVER" }],
      ["save an IRIS template (Alpha only)", iris.saveTemplateAction, { entity: b.entityId, year: "2025", headers: "Payer TIN,Recipient TIN,Box 1" }],
      ["approve Bravo's queue line in Bravo's company", books.reviewAction, { entity: b.entityId, intent: "selected", shown: b.ids.importedLineId, pick: b.ids.importedLineId, [`account_${b.ids.importedLineId}`]: b.ids.accountId, [`memo_${b.ids.importedLineId}`]: "Taken over" }],
      ["approve Bravo's queue line from Alpha's company", books.reviewAction, { entity: a.entityId, intent: "all", shown: b.ids.importedLineId, pick: b.ids.importedLineId, [`account_${b.ids.importedLineId}`]: a.ids.accountId, [`memo_${b.ids.importedLineId}`]: "Taken over" }],
      ["ignore Bravo's queue line", books.reviewAction, { entity: a.entityId, intent: "ignore", shown: b.ids.importedLineId, pick: b.ids.importedLineId }],
      ["undo Bravo's queue line", books.undoLineAction, { entity: b.entityId, line: b.ids.importedLineId }],
      ["restore Bravo's queue line", books.restoreLineAction, { entity: a.entityId, line: b.ids.importedLineId }],
      ["AI suggestions for Bravo's queue", books.suggestWithAiAction, { entity: b.entityId }],
      ["rule in Bravo's company", books.saveRuleAction, { entity: b.entityId, contains: "taken over", direction: "OUT", account: b.ids.accountId }],
      ["change Bravo's rule", books.saveRuleAction, { entity: a.entityId, id: b.ids.ruleId, contains: "taken over", direction: "OUT", account: a.ids.accountId }],
      ["delete Bravo's rule", books.deleteRuleAction, { entity: a.entityId, id: b.ids.ruleId }],
      ["delete Bravo's rule in Bravo's company", books.deleteRuleAction, { entity: b.entityId, id: b.ids.ruleId }],
      ["QuickBooks journal into Bravo's company", qb.commitQbJournal, { entityId: b.entityId, csv: qbJournal, acct_0: B.accountId, acct_1: B.accountId }],
      ["QuickBooks journal with Bravo's accounts", qb.commitQbJournal, { entityId: a.entityId, csv: qbJournal, acct_0: B.accountId, acct_1: B.accountId }],
      ["preview QuickBooks journal for Bravo's company", qb.previewQbJournal, { entityId: b.entityId, csv: qbJournal }],
      ["QuickBooks accounts into Bravo's company", qb.commitQbChart, { entityId: b.entityId, csv: "Account,Type\nTaken over,Expense\n" }],
      ["QuickBooks vendor list naming Bravo's vendor", qb.commitQbContacts, { csv: "Vendor,Email\nBravo Vendor Co,taken@example.com\n" }],
    ];

    const results: Record<string, unknown> = {};
    for (const [label, action, fields] of attempts) {
      expect(action, label).toBeTypeOf("function");
      results[label] = await call(action, fields);
    }

    expect(await bravoRows()).toBe(before);
    // Nothing an action said back reveals Bravo's records (beyond the IDs it was handed).
    for (const [label, , fields] of attempts) {
      expect(leaks(results[label], Object.values(fields).flat().filter((v): v is string => typeof v === "string")), `${label}: ${JSON.stringify(results[label])}`).toEqual([]);
    }
    // Bravo's owner was not pulled into Alpha's organization.
    expect(await db.membership.count({ where: { userId: b.userId, organizationId: a.organizationId } })).toBe(0);
  });

  test("a time clock only knows its own company's PINs", async () => {
    const { greet, punch } = await import("@/modules/scheduling/time-clock-data");
    // Each PIN works at its own company's clock (looking only, nothing recorded).
    expect(await greet(b.clockToken, b.pin)).toMatchObject({ firstName: "Bravo", state: "out" });
    expect(await greet(a.clockToken, a.pin)).toMatchObject({ firstName: "Alpha", state: "out" });
    // Alpha's PIN at Bravo's clock, and the other way round, match no one.
    for (const [token, pin] of [[b.clockToken, a.pin], [a.clockToken, b.pin]]) {
      expect(await greet(token, pin)).toHaveProperty("error");
      expect(await punch(token, pin, "in")).toHaveProperty("error");
    }
    // A made-up or mangled link opens nothing.
    expect(await greet("x".repeat(32), a.pin)).toHaveProperty("error");
    expect(await greet(`${b.clockToken.slice(0, 31)}${b.clockToken.endsWith("A") ? "B" : "A"}`, b.pin)).toHaveProperty("error");
    expect(await db.timePunch.count()).toBe(0);
    expect(await bravoRows()).toBe(before);
    await db.timeClock.updateMany({ data: { failedPins: 0, lockedUntil: null } });
  });

  test("the same actions still work on Alpha's own records", async () => {
    const customers = await import("@/app/(app)/customers/actions");
    await call(customers.setContactArchived, { id: a.ids.contactId, archive: "yes" });
    const contact = await db.contact.findUniqueOrThrow({ where: { id: a.ids.contactId } });
    expect(contact.archivedAt).not.toBeNull();

    // A new tax ID on Alpha's own vendor: saved, encrypted, and the audit log only says "changed".
    const saved = await call(customers.updateContact, { id: a.ids.contactId, name: "Alpha Vendor Co", isVendor: "on", isCustomer: "on", taxIdKind: "EIN", taxId: "12-3456789" });
    expect(saved).toEqual({ saved: true });
    expect((await db.contact.findUniqueOrThrow({ where: { id: a.ids.contactId } })).taxIdLast4).toBe("6789");
    const { contactTaxIds } = await import("@/lib/sensitive-data");
    expect((await contactTaxIds(a.organizationId, [a.ids.contactId])).get(a.ids.contactId)).toBe("123456789");
    const audit = await db.auditLog.findFirstOrThrow({ where: { objectId: a.ids.contactId, action: "update" }, orderBy: { createdAt: "desc" } });
    expect(JSON.stringify(audit)).toContain("\"taxId\":\"changed\"");
    expect(JSON.stringify(audit)).not.toContain("123456789");
    expect(JSON.stringify(audit)).not.toContain("3456789");

    // Put back, so the website tests still find it as it was.
    await call(customers.setContactArchived, { id: a.ids.contactId, archive: "no" });
    expect((await db.contact.findUniqueOrThrow({ where: { id: a.ids.contactId } })).archivedAt).toBeNull();

    expect(await bravoRows()).toBe(before);
  });
});
