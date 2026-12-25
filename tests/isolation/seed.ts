/**
 * Two made-up organizations for the isolation tests, "Alpha" and "Bravo", each with an owner,
 * a company, a shop and one of every kind of record a page or download can open by ID. Every
 * name and amount of one organization is easy to spot, so a test can prove the other never
 * sees it.
 */
import { db } from "@/lib/db";
import { createPasswordUser } from "@/lib/users";
import { createDefaultChart } from "@/modules/finance/default-chart";
import { postEntry } from "@/modules/finance/post-entry";
import { saveSensitive } from "@/lib/sensitive-data";
import { formatTaxId } from "@/lib/tax-ids";
import { appKey } from "@/lib/secret-box";
import { newClockToken, pinDigest, tokenDigest } from "@/modules/scheduling/time-clock";

export type SeededOrg = {
  label: "Alpha" | "Bravo";
  organizationId: string;
  userId: string;
  email: string;
  password: string;
  entityId: string;
  locationId: string;
  /** The shop's time clock link code and the employee's PIN there (the tablet has no sign-in). */
  clockToken: string;
  clockId: string;
  pin: string;
  /** Text and amounts that only this organization's pages may show. */
  markers: string[];
  ids: {
    saleEntryId: string;
    accountId: string;
    contactId: string;
    invoiceId: string;
    billId: string;
    itemId: string;
    recipeId: string;
    countId: string;
    purchaseOrderId: string;
    employeeId: string;
    timeOffId: string;
    swapId: string;
    payRunId: string;
    reconciliationId: string;
    documentId: string;
    scanId: string;
    chatId: string;
    loanId: string;
    rateChangeId: string;
    creditLineId: string;
    scenarioId: string;
    checkPaymentId: string;
    taxRateId: string;
    taxReturnId: string;
    assetId: string;
    importedLineId: string;
    ruleId: string;
  };
};

const day = (s: string) => new Date(`${s}T00:00:00Z`);

/** A 1Ã—1 PNG, so the document has a real file. */
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000001000000010806000000" +
    "1f15c4890000000d49444154789c6300010000000500010d0a2db40000000049454e44ae426082",
  "hex",
);

async function seedOrg(label: "Alpha" | "Bravo", saleCents: bigint, ssn: string, taxId: string): Promise<SeededOrg> {
  const lower = label.toLowerCase();
  return db.$transaction(
    async (tx) => {
      const { user, temporaryPassword } = await createPasswordUser(tx, {
        name: `${label} Owner`,
        email: `owner@${lower}.isolation.test`,
      });
      const org = await tx.organization.create({ data: { name: `${label} Test Group`, slug: `${lower}-isolation-test`, staffAppEnabled: true } });
      await tx.membership.create({ data: { userId: user.id, organizationId: org.id, role: "OWNER" } });
      const entity = await tx.entity.create({ data: { organizationId: org.id, name: `${label} Foods LLC` } });
      const location = await tx.location.create({ data: { entityId: entity.id, name: `${label} Main`, code: "S1" } });
      await createDefaultChart(tx, { organizationId: org.id, entityId: entity.id, templateId: "food-franchise", actorId: user.id });
      const accounts = new Map(
        (await tx.ledgerAccount.findMany({ where: { entityId: entity.id }, select: { id: true, code: true } })).map((a) => [a.code, a.id]),
      );
      const acct = (code: string) => {
        const id = accounts.get(code);
        if (!id) throw new Error(`No account ${code}`);
        return id;
      };

      const sale = await postEntry(tx, {
        organizationId: org.id,
        entityId: entity.id,
        date: day("2026-11-10"),
        memo: `${label} sale marker`,
        kind: "MONEY_IN",
        lines: [
          { accountId: acct("1000"), locationId: location.id, debit: saleCents, credit: 0n },
          { accountId: acct("4000"), locationId: location.id, debit: 0n, credit: saleCents },
        ],
        actorId: user.id,
      });
      await postEntry(tx, {
        organizationId: org.id,
        entityId: entity.id,
        date: day("2026-11-12"),
        memo: `${label} wages marker`,
        kind: "MONEY_OUT",
        lines: [
          { accountId: acct("6000"), locationId: location.id, debit: saleCents / 4n, credit: 0n },
          { accountId: acct("1000"), locationId: location.id, debit: 0n, credit: saleCents / 4n },
        ],
        actorId: user.id,
      });

      const contact = await tx.contact.create({
        data: { organizationId: org.id, name: `${label} Vendor Co`, isVendor: true, isCustomer: true, taxIdKind: "EIN", taxIdLast4: taxId.slice(5) },
      });
      await saveSensitive(tx, { organizationId: org.id, contactId: contact.id }, taxId);
      const line = (accountId: string) => ({
        create: [{ position: 0, description: `${label} line marker`, quantityMilli: 1000, unitPrice: 4321n, amount: 4321n, accountId }],
      });
      const invoice = await tx.invoice.create({
        data: { entityId: entity.id, kind: "INVOICE", contactId: contact.id, issueDate: day("2026-11-15"), dueDate: day("2026-12-15"), lines: line(acct("4000")) },
      });
      // Online invoice payments connected (a placeholder, not a real sealed key), so disconnecting another organization's can be tried.
      await tx.invoicePaySettings.create({ data: { entityId: entity.id, credentials: "not-a-real-key", keyHint: "0000", live: false, depositAccountId: acct("1000") } });
      const bill = await tx.invoice.create({
        data: { entityId: entity.id, kind: "BILL", contactId: contact.id, issueDate: day("2026-11-15"), dueDate: day("2026-12-15"), lines: line(acct("6000")) },
      });
      // A bill payment made by check, so printing another organization's checks can be tried.
      const checkEntry = await postEntry(tx, {
        organizationId: org.id,
        entityId: entity.id,
        date: day("2026-11-20"),
        memo: `${label} check payment`,
        kind: "MONEY_OUT",
        lines: [
          { accountId: acct("6000"), locationId: location.id, debit: 1234n, credit: 0n },
          { accountId: acct("1000"), locationId: location.id, debit: 0n, credit: 1234n },
        ],
        actorId: user.id,
      });
      const checkPayment = await tx.invoicePayment.create({ data: { invoiceId: bill.id, date: day("2026-11-20"), amount: 1234n, accountId: acct("1000"), entryId: checkEntry.id, checkNumber: 101 } });

      const item = await tx.inventoryItem.create({
        data: { entityId: entity.id, name: `${label} Vanilla Tub`, baseUnit: "oz", countUnit: "tub", sizeMilli: 384000, unitCost: 4200n },
      });
      const recipe = await tx.recipe.create({ data: { entityId: entity.id, name: `${label} Sundae` } });
      const count = await tx.inventoryCount.create({ data: { entityId: entity.id, locationId: location.id, date: day("2026-11-30") } });
      const order = await tx.purchaseOrder.create({
        data: { entityId: entity.id, number: 1, contactId: contact.id, orderDate: day("2026-11-20"), memo: `${label} order marker` },
      });
      const employee = await tx.employee.create({
        data: { entityId: entity.id, locationId: location.id, firstName: label, lastName: "Employee", hourlyRate: 1500n, hiredOn: day("2026-01-05"), ssnLast4: ssn.slice(5) },
      });
      await saveSensitive(tx, { organizationId: org.id, employeeId: employee.id }, ssn);
      const clockToken = newClockToken();
      const pin = label === "Alpha" ? "2580" : "3690";
      const clock = await tx.timeClock.create({
        data: { entityId: entity.id, locationId: location.id, name: `${label} tablet`, timeZone: "America/Chicago", tokenDigest: tokenDigest(clockToken) },
      });
      const timeOff = await tx.employeeTimeOff.create({ data: { employeeId: employee.id, fromDate: day("2027-01-04"), toDate: day("2027-01-05"), note: `${label} trip` } });
      const swap = await tx.shiftSwap.create({ data: { entityId: entity.id, locationId: location.id, date: day("2027-01-06"), startMinute: 600, endMinute: 900, fromEmployeeId: employee.id, toEmployeeId: employee.id, status: "TAKEN" } });
      await tx.staffSession.create({ data: { employeeId: employee.id, digest: `${lower}-staff-session-digest`, expiresAt: new Date("2099-01-01T00:00:00Z") } });
      await tx.employeeAvailability.create({ data: { employeeId: employee.id, weekday: 1, startMinute: 540, endMinute: 1020 } });
      await tx.timeClockPin.create({ data: { entityId: entity.id, employeeId: employee.id, digest: pinDigest(pin, appKey("time-clock-pin"), entity.id) } });
      const payRun = await tx.payRun.create({
        data: {
          entityId: entity.id,
          periodStart: day("2026-11-01"),
          periodEnd: day("2026-11-14"),
          payDate: day("2026-11-20"),
          payFrequency: "BIWEEKLY",
          workState: "MS",
          cardTipPayout: "PAYCHECK",
          ratesYear: 2026,
        },
      });
      const reconciliation = await tx.bankReconciliation.create({
        data: { entityId: entity.id, accountId: acct("1000"), statementDate: day("2026-11-30"), statementBalance: 0n },
      });
      const document = await tx.document.create({
        data: {
          organizationId: org.id,
          title: `${label} Lease`,
          fileName: `${lower}-lease.png`,
          mimeType: "image/png",
          size: PNG.length,
          sha256: `${lower}`.padEnd(64, "0"),
          file: { create: { data: PNG } },
        },
      });
      await tx.aiUsage.create({ data: { organizationId: org.id, feature: "chat", model: "claude-haiku-5-5", inputTokens: 1000, outputTokens: 100, costNano: saleCents * 1000n } });
      const scan = await tx.document.create({
        data: {
          organizationId: org.id,
          entityId: entity.id,
          kind: "INVOICE_COPY",
          title: `${label} scanned bill`,
          fileName: `${lower}-bill.png`,
          mimeType: "image/png",
          size: PNG.length,
          sha256: `${lower}bill`.padEnd(64, "0"),
          readDetails: { method: "none", vendor: `${label} Vendor Co`, vendorId: null, reference: `${label}-INV-1`, issueDate: "2026-11-02", dueDate: null, termsDays: null, total: "4321", notes: [] },
          file: { create: { data: PNG } },
        },
      });
      const loan = await tx.loan.create({
        data: {
          entityId: entity.id,
          name: `${label} equipment loan`,
          kind: "LEVEL",
          principal: saleCents * 10n,
          rateMilli: 6500,
          firstPaymentDate: day("2026-12-15"),
          termMonths: 36,
          loanAccountId: acct("2700"),
          interestAccountId: acct("7000"),
          paidFromAccountId: acct("1000"),
        },
      });
      const rateChange = await tx.loanRateChange.create({ data: { loanId: loan.id, fromDate: day("2027-06-01"), rateMilli: 7250 } });
      const creditLine = await tx.creditLine.create({
        data: { entityId: entity.id, name: `${label} line of credit`, creditLimit: saleCents * 5n, startBalance: 0n, startDate: day("2026-11-01"), accountId: acct("2700"), interestAccountId: acct("7000"), bankAccountId: acct("1000") },
      });
      const scenario = await tx.forecastScenario.create({ data: { organizationId: org.id, name: `${label} busy summer`, salesBps: 300 } });
      const taxReturn = await tx.salesTaxSettings.create({ data: { entityId: entity.id, frequency: "MONTHLY", dueDay: 20, startDate: day("2026-10-01"), taxAccountId: acct("2200") } });
      const taxRate = await tx.shopTaxRate.create({ data: { locationId: location.id, settingsId: taxReturn.id, fromDate: day("2026-10-01"), rateMilli: 7000 } });
      // October filed with nothing to pay, so undoing it is something an intruder could try.
      await tx.salesTaxFiling.create({ data: { entityId: entity.id, settingsId: taxReturn.id, periodStart: day("2026-10-01"), periodEnd: day("2026-10-31"), collected: 0n, paid: 0n, paidOn: day("2026-11-20") } });
      const fixedAsset = await tx.fixedAsset.create({
        data: {
          entityId: entity.id,
          locationId: location.id,
          name: `${label} walk-in freezer`,
          taxClass: "7",
          cost: saleCents * 20n,
          lifeMonths: 60,
          inServiceMonth: day("2026-09-01"),
          startMonth: day("2026-09-01"),
          assetAccountId: acct("1500"),
          accumAccountId: acct("1590"),
          expenseAccountId: acct("6900"),
        },
      });
      // A card line waiting in the review queue and a saved rule, both named after the organization.
      const importedLine = await tx.importedLine.create({
        data: { entityId: entity.id, accountId: acct("2100"), date: day("2026-11-20"), description: `${label} private card charge`, amount: -saleCents, ref: "iso:1", fileName: `${label}-statement.csv` },
      });
      const rule = await tx.categoryRule.create({ data: { entityId: entity.id, contains: `${label.toLowerCase()} vendor`, direction: "OUT", accountId: acct("6800"), vendor: `${label} Vendor` } });
      // A card deposit (as if fetched from Square) for the shop, for the same amount as the sale.
      await tx.posPayout.create({
        data: { entityId: entity.id, locationId: location.id, externalId: `${label}-payout`, status: "PAID", amount: saleCents, madeAt: new Date(Date.now() - 2 * 86_400_000), sales: saleCents, refunds: 0n, fees: 0n, disputes: 0n, other: 0n, entriesNet: saleCents, detailsAt: new Date() },
      });
      const chat = await tx.chatMessage.create({
        data: { userId: user.id, organizationId: org.id, question: `${label} private question`, answer: `${label} private answer` },
      });

      const dollars = `${(saleCents / 100n).toLocaleString("en-US")}.${String(saleCents % 100n).padStart(2, "0")}`;
      return {
        label,
        organizationId: org.id,
        userId: user.id,
        email: user.email,
        password: temporaryPassword,
        entityId: entity.id,
        locationId: location.id,
        clockToken,
        clockId: clock.id,
        pin,
        // The SSN and tax ID in full, either way they could be written.
        markers: [label, dollars, ssn, formatTaxId("SSN", ssn), taxId, formatTaxId("EIN", taxId)],
        ids: {
          saleEntryId: sale.id,
          accountId: acct("4000"),
          contactId: contact.id,
          invoiceId: invoice.id,
          billId: bill.id,
          itemId: item.id,
          recipeId: recipe.id,
          countId: count.id,
          purchaseOrderId: order.id,
          employeeId: employee.id,
          timeOffId: timeOff.id,
          swapId: swap.id,
          payRunId: payRun.id,
          reconciliationId: reconciliation.id,
          documentId: document.id,
          scanId: scan.id,
          chatId: chat.id,
          loanId: loan.id,
          rateChangeId: rateChange.id,
          creditLineId: creditLine.id,
          scenarioId: scenario.id,
          checkPaymentId: checkPayment.id,
          taxRateId: taxRate.id,
          taxReturnId: taxReturn.id,
          assetId: fixedAsset.id,
          importedLineId: importedLine.id,
          ruleId: rule.id,
        },
      };
    },
    { timeout: 60_000 },
  );
}

/** Alpha sells $1,111.11 and Bravo $9,876.54, so either amount on the other's page is a leak. */
export async function seedTwoOrgs(): Promise<{ a: SeededOrg; b: SeededOrg }> {
  const a = await seedOrg("Alpha", 111_111n, "123451111", "123451112");
  const b = await seedOrg("Bravo", 987_654n, "234564321", "234564322");
  return { a, b };
}
