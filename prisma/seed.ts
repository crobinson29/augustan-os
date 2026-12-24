/**
 * Fills a fresh development database with demo data: run with `npm run db:seed`.
 * Safe to run more than once: anything already there is left alone.
 * `npm run db:reset-demo` deletes the demo organization first and builds it again.
 *
 * The demo mirrors a small multi-location business (one company, four ice cream shops)
 * over a full year, using made-up names only. The year itself is in prisma/demo-data.ts.
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { hashPassword } from "better-auth/crypto";
import { PrismaClient } from "../src/generated/prisma/client";
import { auditJson, recordAudit } from "../src/lib/audit";
import { createDefaultChart } from "../src/modules/finance/default-chart";
import { postEntry, saveOpeningBalances } from "../src/modules/finance/post-entry";
import { recordInvoice, recordPayment, saveDraft } from "../src/modules/operations/invoice-posting";
import { buildDemoBudget, buildDemoYear, DEMO_BUDGET_YEAR, DEMO_FIRST_DAY, DEMO_OPENING_DATE, DEMO_SALES_TAX_MILLI, demoAssets, demoLoan, demoSalesTaxMemo } from "./demo-data";
import { addMonths, dueForRun, monthLabel } from "../src/modules/finance/assets";
import { buildDemoStaff, DEMO_EMPLOYER_ADDRESS, DEMO_WORK_STATE, demoPayRuns, demoTimesheet } from "./demo-staff";
import { defaultPayrollSettings } from "../src/modules/payroll/employees";
import { createPayRun, recalculatePayRun, runSettings } from "../src/modules/payroll/pay-run-data";
import { approvePayRunInBooks } from "../src/modules/payroll/payroll-posting";
import { periodEndFor } from "../src/modules/payroll/pay-runs";
import {
  buildDemoShifts,
  buildDemoTimecards,
  DEMO_TARGET_LABOR_BP,
  demoApprovedTimecardWeeks,
  demoPublishedWeeks,
  demoScheduleWeeks,
  demoTimecardWeeks,
} from "./demo-schedule";
import { demoQueueLines, demoRules } from "./demo-review";
import { DEMO_TARGET_FOOD_COST_BP, demoCountDates, demoCountLines, demoCountValue, demoItems, demoRecipes, demoSuppliers } from "./demo-inventory";
import { DEMO_ITEM_SALES_FROM, DEMO_ITEM_SALES_TO, demoItemSales, demoMenu } from "./demo-item-sales";

const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
});

const DEMO_SLUG = "demo-creamery";

const DEMO_EMAIL = "demo@augustan.test";

/** Lets the demo user sign in with DEMO_USER_PASSWORD from .env. */
async function ensureDemoLogin() {
  const password = process.env.DEMO_USER_PASSWORD;
  if (!password) {
    console.log("DEMO_USER_PASSWORD is not set in .env; the demo user cannot sign in.");
    return;
  }
  const user = await db.user.findUnique({ where: { email: DEMO_EMAIL } });
  if (!user) return;
  const hashed = await hashPassword(password);
  const existing = await db.account.findFirst({
    where: { userId: user.id, providerId: "credential" },
  });
  if (existing) {
    await db.account.update({ where: { id: existing.id }, data: { password: hashed } });
  } else {
    await db.account.create({
      data: { userId: user.id, providerId: "credential", accountId: user.id, password: hashed },
    });
  }
  console.log(`Demo login ready: ${DEMO_EMAIL} (password is DEMO_USER_PASSWORD in .env).`);
}

/** The demo login's email before the product was renamed (December 2026). */
const RENAMED_DEMO_EMAIL = "demo@atlas.test";

async function main() {
  // Moves a demo user made before the rename to the new email, so the demo login keeps working.
  const renamed = await db.user.updateMany({ where: { email: RENAMED_DEMO_EMAIL }, data: { email: DEMO_EMAIL } });
  if (renamed.count > 0) console.log(`Demo user's email changed to ${DEMO_EMAIL}.`);
  if (process.argv.includes("--reset-demo")) await deleteDemoOrganization();
  else if (await hasOldDemo()) {
    console.log(
      "The demo company still has older data (it starts after December 2024).\n" +
        "To replace it with the two full years, run:  npm run db:reset-demo\n" +
        "(This deletes the demo company only. Your own companies are not touched.)",
    );
    return;
  }
  await createDemoOrganization();
  await ensureDemoLogin();
  await ensureDemoChart();
  await ensureDemoFeeRates();
  await ensureDemoOpeningBalances();
  await ensureDemoTransactions();
  await ensureDemoInvoices();
  await ensureDemoBudget();
  await ensureDemoPayroll();
  await ensureDemoPayRuns();
  await ensureDemoOrderCounts();
  await ensureDemoInventory();
  await ensureDemoItemSales();
  await ensureDemoSchedule();
  await ensureDemoLoan();
  await ensureDemoSalesTax();
  await ensureDemoAssets();
  await ensureDemoReview();
}

/** The SBA loan as a loan record, with its 24 payments already in the books matched to it (nothing new is posted). */
async function ensureDemoLoan() {
  const entity = await db.entity.findFirst({ where: { organization: { slug: DEMO_SLUG } }, include: { accounts: { select: { id: true, code: true } } } });
  if (!entity) return;
  if ((await db.loan.count({ where: { entityId: entity.id } })) > 0) return;
  const account = (code: string) => entity.accounts.find((a) => a.code === code)?.id;
  const [loanAccount, interest, bank] = [account("2700"), account("7000"), account("1010")];
  if (!loanAccount || !interest || !bank) return;
  const entries = await db.journalEntry.findMany({ where: { entityId: entity.id, memo: demoLoan.memo, reversedBy: null }, orderBy: { date: "asc" }, select: { id: true, date: true } });
  await db.$transaction(async (tx) => {
    const loan = await tx.loan.create({
      data: {
        entityId: entity.id,
        name: demoLoan.name,
        lender: demoLoan.lender,
        kind: demoLoan.kind,
        principal: demoLoan.principal,
        rateMilli: demoLoan.rateMilli,
        firstPaymentDate: new Date(`${demoLoan.firstPaymentDate}T00:00:00Z`),
        termMonths: demoLoan.termMonths,
        payment: demoLoan.payment,
        loanAccountId: loanAccount,
        interestAccountId: interest,
        paidFromAccountId: bank,
      },
    });
    await tx.loanPayment.createMany({
      data: entries.map((e, i) => ({ loanId: loan.id, number: i + 1, date: e.date, entryId: e.id, recordedHere: false })),
    });
    await recordAudit(tx, {
      organizationId: entity.organizationId,
      actorId: null,
      action: "create",
      objectType: "Loan",
      objectId: loan.id,
      after: { name: demoLoan.name, payments: entries.length, source: "demo seed" },
    });
  });
  console.log(`Added the demo loan with ${entries.length} payments matched.`);
}

/**
 * Sales tax for the demo: filed monthly, due the 20th, 7% at every shop from the first demo day,
 * and each month's payment already in the demo books matched to its return (November 2026 is
 * left to file). The books don't change.
 */
async function ensureDemoSalesTax() {
  const entity = await db.entity.findFirst({
    where: { organization: { slug: DEMO_SLUG } },
    include: { accounts: { select: { id: true, code: true } }, locations: { select: { id: true } }, salesTaxSettings: { select: { id: true } } },
  });
  if (!entity || entity.salesTaxSettings.length > 0) return;
  const taxAccount = entity.accounts.find((a) => a.code === "2200")?.id;
  if (!taxAccount) return;
  const day = (d: string) => new Date(`${d}T00:00:00Z`);
  const months: { start: string; end: string; label: string }[] = [];
  for (let m = 0; m < 23; m++) {
    const start = new Date(Date.UTC(2024, 11 + m, 1));
    const end = new Date(Date.UTC(2024, 12 + m, 0));
    months.push({ start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10), label: start.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) });
  }
  const payments = await db.journalEntry.findMany({
    where: { entityId: entity.id, memo: { in: months.map((m) => demoSalesTaxMemo(m.label)) }, reversedBy: null },
    select: { id: true, date: true, memo: true, lines: { where: { accountId: taxAccount }, select: { debit: true, credit: true } } },
  });
  const byMemo = new Map(payments.map((p) => [p.memo, p]));
  await db.$transaction(async (tx) => {
    const settings = await tx.salesTaxSettings.create({ data: { entityId: entity.id, frequency: "MONTHLY", dueDay: 20, startDate: day(DEMO_FIRST_DAY), taxAccountId: taxAccount } });
    await tx.shopTaxRate.createMany({ data: entity.locations.map((l) => ({ locationId: l.id, settingsId: settings.id, fromDate: day(DEMO_FIRST_DAY), rateMilli: DEMO_SALES_TAX_MILLI })) });
    const filings = months.flatMap((m) => {
      const p = byMemo.get(demoSalesTaxMemo(m.label));
      if (!p) return [];
      const paid = p.lines.reduce((s, l) => s + l.debit - l.credit, 0n);
      return [{ entityId: entity.id, settingsId: settings.id, periodStart: day(m.start), periodEnd: day(m.end), collected: paid, paid, paidOn: p.date, matchedEntryId: p.id }];
    });
    await tx.salesTaxFiling.createMany({ data: filings });
    await recordAudit(tx, {
      organizationId: entity.organizationId,
      actorId: null,
      action: "create",
      objectType: "SalesTaxSettings",
      objectId: settings.id,
      after: { frequency: "MONTHLY", dueDay: 20, rateMilli: DEMO_SALES_TAX_MILLI, filings: filings.length, source: "demo seed" },
    });
    console.log(`Added demo sales tax settings and ${filings.length} filed returns.`);
  });
}

/** Each demo shop's equipment as a fixed asset, and its 24 months of depreciation matched to the demo's entries. The books don't change. */
/** December 2026 card and bank lines waiting in the review queue (nothing in the books), and two saved rules. */
async function ensureDemoReview() {
  const entity = await db.entity.findFirst({ where: { organization: { slug: DEMO_SLUG } }, include: { accounts: { select: { id: true, code: true } } } });
  if (!entity) return;
  if ((await db.importedLine.count({ where: { entityId: entity.id } })) > 0) return;
  const account = (code: string) => entity.accounts.find((a) => a.code === code)?.id;
  const lines = demoQueueLines.flatMap((l) => {
    const accountId = account(l.accountCode);
    return accountId ? [{ entityId: entity.id, accountId, date: new Date(`${l.date}T00:00:00Z`), description: l.description, amount: l.amount, ref: l.ref, fileName: "demo-december-statements.csv" }] : [];
  });
  await db.importedLine.createMany({ data: lines, skipDuplicates: true });
  const rules = demoRules.flatMap((r) => {
    const accountId = account(r.accountCode);
    return accountId ? [{ entityId: entity.id, contains: r.contains, direction: r.direction, accountId, vendor: r.vendor }] : [];
  });
  await db.categoryRule.createMany({ data: rules, skipDuplicates: true });
  console.log(`Added ${lines.length} demo lines to the review queue and ${rules.length} rules.`);
}

async function ensureDemoAssets() {
  const entity = await db.entity.findFirst({
    where: { organization: { slug: DEMO_SLUG } },
    include: { accounts: { select: { id: true, code: true } }, locations: { orderBy: { code: "asc" }, select: { id: true, name: true } } },
  });
  if (!entity) return;
  if ((await db.fixedAsset.count({ where: { entityId: entity.id } })) > 0) return;
  const account = (code: string) => entity.accounts.find((a) => a.code === code)?.id;
  const [asset, accum, expense] = [account("1500"), account("1590"), account("6900")];
  if (!asset || !accum || !expense) return;
  const day = (d: string) => new Date(`${d}T00:00:00Z`);
  const months = Array.from({ length: 24 }, (_, i) => addMonths(demoAssets.startMonth, i));
  const entries = await db.journalEntry.findMany({ where: { entityId: entity.id, memo: { in: months.map((m) => demoAssets.memo(monthLabel(m))) }, reversedBy: null }, select: { id: true, memo: true } });
  const byMemo = new Map(entries.map((e) => [e.memo, e.id]));
  await db.$transaction(
    async (tx) => {
      const assets = [];
      for (const shop of entity.locations) {
        assets.push(
          await tx.fixedAsset.create({
            data: {
              entityId: entity.id,
              locationId: shop.id,
              name: `${shop.name} shop equipment`,
              cost: demoAssets.cost,
              salvage: demoAssets.salvage,
              lifeMonths: demoAssets.lifeMonths,
              inServiceMonth: day(`${demoAssets.inServiceMonth}-01`),
              startMonth: day(`${demoAssets.startMonth}-01`),
              before: demoAssets.before,
              assetAccountId: asset,
              accumAccountId: accum,
              expenseAccountId: expense,
              note: "Freezers, dipping cabinets, counters and the point of sale.",
            },
          }),
        );
      }
      const terms = { ...demoAssets, disposedMonth: null };
      let recorded = 0n;
      let runs = 0;
      for (const month of months) {
        const matched = byMemo.get(demoAssets.memo(monthLabel(month)));
        if (!matched) break;
        const due = dueForRun(terms, month, recorded);
        recorded += due;
        await tx.depreciationRun.create({ data: { entityId: entity.id, month: day(`${month}-01`), matchedEntryId: matched, lines: { create: assets.map((a) => ({ assetId: a.id, amount: due })) } } });
        runs++;
      }
      await recordAudit(tx, { organizationId: entity.organizationId, actorId: null, action: "create", objectType: "FixedAsset", objectId: entity.id, after: { assets: assets.length, runs, source: "demo seed" } });
      console.log(`Added ${assets.length} demo fixed assets and ${runs} months of depreciation matched.`);
    },
    { timeout: 60_000 },
  );
}

/** Five weeks of demo shifts per shop (late November to late December 2026) and a 30% labor target. Not in the books. */
async function ensureDemoSchedule() {
  const entity = await db.entity.findFirst({
    where: { organization: { slug: DEMO_SLUG } },
    include: { locations: { orderBy: { code: "asc" }, select: { id: true } } },
  });
  if (!entity) return;
  if ((await db.shift.count({ where: { entityId: entity.id } })) > 0) return;
  const day = (d: string) => new Date(`${d}T00:00:00Z`);
  const text = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
  let total = 0;
  let workedTotal = 0;
  await db.$transaction(async (tx) => {
    for (const location of entity.locations) {
      const staff = await tx.employee.findMany({ where: { entityId: entity.id, locationId: location.id }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }] });
      const shifts = buildDemoShifts(staff.map((e) => ({ key: e.id, jobTitle: e.jobTitle, hiredOn: text(e.hiredOn)!, terminatedOn: text(e.terminatedOn) })));
      await tx.shift.createMany({
        data: shifts.map((sh) => ({
          entityId: entity.id,
          locationId: location.id,
          employeeId: sh.key,
          date: day(sh.date),
          startMinute: sh.start,
          endMinute: sh.end,
          breakMinutes: sh.breakMinutes,
        })),
      });
      total += shifts.length;
      // Timecards: what was actually worked in the finished weeks.
      const worked = buildDemoTimecards(shifts);
      await tx.shift.createMany({
        data: worked.map((sh) => ({
          kind: "WORKED" as const,
          entityId: entity.id,
          locationId: location.id,
          employeeId: sh.key,
          date: day(sh.date),
          startMinute: sh.start,
          endMinute: sh.end,
          breakMinutes: sh.breakMinutes,
        })),
      });
      workedTotal += worked.length;
      const weekEnd = (w: string) => new Date(day(w).getTime() + 7 * 86_400_000);
      for (const w of demoScheduleWeeks) {
        const published = (demoPublishedWeeks as readonly string[]).includes(w);
        const hasTimecards = (demoTimecardWeeks as readonly string[]).includes(w);
        const approved = (demoApprovedTimecardWeeks as readonly string[]).includes(w);
        await tx.scheduleWeek.create({
          data: {
            locationId: location.id,
            weekStart: day(w),
            savedAt: day(w),
            publishedAt: published ? day(w) : null,
            timecardsSavedAt: hasTimecards ? weekEnd(w) : null,
            timecardsApprovedAt: approved ? weekEnd(w) : null,
          },
        });
      }
    }
    await tx.entity.update({ where: { id: entity.id }, data: { targetLaborBp: DEMO_TARGET_LABOR_BP } });
    await recordAudit(tx, {
      organizationId: entity.organizationId,
      actorId: null,
      action: "create",
      objectType: "ScheduleWeek",
      objectId: entity.id,
      after: { shifts: total, source: "demo seed" },
    });
  });
  console.log(`Added ${total} demo shifts and ${workedTotal} timecard shifts.`);
}

/** True if the demo company has activity but none from its first year (December 2024 – November 2025). */
async function hasOldDemo(): Promise<boolean> {
  const entity = await db.entity.findFirst({ where: { organization: { slug: DEMO_SLUG } }, select: { id: true } });
  if (!entity) return false;
  const activity = { entityId: entity.id, kind: { not: "OPENING_BALANCE" as const } };
  const [any, early] = await Promise.all([
    db.journalEntry.count({ where: activity }),
    db.journalEntry.count({ where: { ...activity, date: { lt: new Date("2025-11-01") } } }),
  ]);
  return any > 0 && early === 0;
}

/**
 * Deletes the demo organization and everything in it (its company, shops, accounts,
 * entries and audit history), so it can be created again. Touches nothing else:
 * other organizations and the demo login itself are kept.
 */
async function deleteDemoOrganization() {
  const org = await db.organization.findUnique({ where: { slug: DEMO_SLUG } });
  if (!org) {
    console.log("No demo organization to delete.");
    return;
  }
  // Entries first: the database refuses to delete shops and accounts that journal lines
  // still point to. Both steps happen together, or not at all.
  await db.$transaction([
    // Invoices and bills point at their entries, so they go first.
    db.invoice.deleteMany({ where: { entity: { organizationId: org.id } } }),
    // Recurring bills point at vendors, which go with the organization.
    db.recurringBill.deleteMany({ where: { entity: { organizationId: org.id } } }),
    db.budget.deleteMany({ where: { entity: { organizationId: org.id } } }),
    // Pay runs point at employees, and employees at shops, which the database won't delete while they do.
    db.payRun.deleteMany({ where: { entity: { organizationId: org.id } } }),
    db.employee.deleteMany({ where: { entity: { organizationId: org.id } } }),
    // Purchase orders point at vendors and shops.
    db.purchaseOrder.deleteMany({ where: { entity: { organizationId: org.id } } }),
    // Counts point at shops, recipe lines at items: both go before the company.
    db.inventoryCount.deleteMany({ where: { entity: { organizationId: org.id } } }),
    // Waste and transfers point at items and shops.
    db.inventoryMovement.deleteMany({ where: { entity: { organizationId: org.id } } }),
    db.recipeLine.deleteMany({ where: { recipe: { entity: { organizationId: org.id } } } }),
    db.recipe.deleteMany({ where: { entity: { organizationId: org.id } } }),
    db.inventoryItem.deleteMany({ where: { entity: { organizationId: org.id } } }),
    // Loan payments and credit line activity point at entries.
    db.loan.deleteMany({ where: { entity: { organizationId: org.id } } }),
    db.creditLine.deleteMany({ where: { entity: { organizationId: org.id } } }),
    db.salesTaxFiling.deleteMany({ where: { entity: { organizationId: org.id } } }),
    db.salesTaxSettings.deleteMany({ where: { entity: { organizationId: org.id } } }),
    db.depreciationRun.deleteMany({ where: { entity: { organizationId: org.id } } }),
    db.fixedAsset.deleteMany({ where: { entity: { organizationId: org.id } } }),
    // Queue lines and rules point at accounts and entries.
    db.importedLine.deleteMany({ where: { entity: { organizationId: org.id } } }),
    db.categoryRule.deleteMany({ where: { entity: { organizationId: org.id } } }),
    db.journalEntry.deleteMany({ where: { entity: { organizationId: org.id } } }),
    db.organization.delete({ where: { id: org.id } }),
  ]);
  console.log(`Deleted the demo organization (${org.name}) and all its data.`);
}

/**
 * Where the demo books stood on Nov 30, 2024, the day before the first demo year starts.
 * (docs/samples/quickbooks-trial-balance-sample.csv shows Nov 30, 2025 in round numbers.)
 */
async function ensureDemoOpeningBalances() {
  const entity = await db.entity.findFirst({
    where: { organization: { slug: DEMO_SLUG } },
    include: { accounts: true, organization: true },
  });
  if (!entity) return;
  const existing = await db.journalEntry.count({ where: { entityId: entity.id, kind: "OPENING_BALANCE" } });
  if (existing > 0) return;
  const dollars: Record<string, number> = {
    "1000": 1200, // register floats and safe
    "1010": 70000, // cash built up over the summer
    "1300": 4500,
    "1500": 180000,
    "1590": -14320, // accumulated depreciation reduces equipment ($2,140 a month)
    "1700": 60000, // franchise fees paid to open the shops
    "1790": -6000,
    "2100": 8000,
    "2200": 3100,
    "2700": 141600,
    "3000": 50000,
  };
  const balances = Object.entries(dollars).map(([code, amount]) => {
    const account = entity.accounts.find((a) => a.code === code);
    if (!account) throw new Error(`Demo opening balances need account ${code}.`);
    return { accountId: account.id, type: account.type, amount: BigInt(amount) * 100n };
  });
  await db.$transaction((tx) =>
    saveOpeningBalances(tx, {
      organizationId: entity.organizationId,
      entityId: entity.id,
      asOf: DEMO_OPENING_DATE,
      balances,
      actorId: null,
      source: "SEED",
    }),
  );
  console.log("Added demo opening balances as of 2024-11-30.");
}

/** The demo brand charges a 6% royalty and a 2% brand marketing fund. */
async function ensureDemoFeeRates() {
  const result = await db.entity.updateMany({
    where: { organization: { slug: DEMO_SLUG }, royaltyRateBps: null, brandFundRateBps: null },
    data: { royaltyRateBps: 600, brandFundRateBps: 200 },
  });
  if (result.count > 0) console.log("Set demo franchise fees: 6% royalty, 2% brand fund.");
}

/** Gives demo companies that have no accounts yet the food franchise chart. */
async function ensureDemoChart() {
  const org = await db.organization.findUnique({
    where: { slug: DEMO_SLUG },
    include: { entities: { include: { _count: { select: { accounts: true } } } } },
  });
  if (!org) return;
  for (const entity of org.entities) {
    if (entity._count.accounts > 0) continue;
    const count = await db.$transaction((tx) =>
      createDefaultChart(tx, {
        organizationId: org.id,
        entityId: entity.id,
        templateId: "food-franchise",
        actorId: null,
      }),
    );
    console.log(`Added ${count} accounts to ${entity.name}.`);
  }
}

/**
 * Two years (December 2024 to November 2026) of activity for the four demo shops, built
 * by prisma/demo-data.ts. Runs only if the demo company has no activity yet (opening
 * balances don't count). Saved in one go: if anything fails, nothing is saved.
 */
async function ensureDemoTransactions() {
  const org = await db.organization.findUnique({
    where: { slug: DEMO_SLUG },
    include: { entities: { include: { locations: true } } },
  });
  const entity = org?.entities[0];
  if (!org || !entity) return;
  const existing = await db.journalEntry.count({ where: { entityId: entity.id, kind: { not: "OPENING_BALANCE" } } });
  if (existing > 0) return;

  const accounts = await db.ledgerAccount.findMany({ where: { entityId: entity.id } });
  const account = (code: string) => {
    const found = accounts.find((a) => a.code === code);
    if (!found) throw new Error(`Demo data needs account ${code}.`);
    return found.id;
  };
  const drafts = buildDemoYear(account, entity.locations);

  console.log(`Adding ${drafts.length} demo transactions from ${DEMO_FIRST_DAY} (about a minute)…`);
  await db.$transaction(
    async (tx) => {
      for (const d of drafts) {
        await postEntry(tx, { organizationId: org.id, entityId: entity.id, actorId: null, source: "SEED", ...d });
      }
    },
    { timeout: 600_000, maxWait: 10_000 },
  );
  console.log(`Added ${drafts.length} demo transactions, December 2024 to November 2026.`);
}

async function createDemoOrganization() {
  const existing = await db.organization.findUnique({ where: { slug: DEMO_SLUG } });
  if (existing) {
    console.log(`Demo organization already exists (${existing.name}).`);
    return;
  }

  await db.$transaction(async (tx) => {
    const user = await tx.user.upsert({
      where: { email: DEMO_EMAIL },
      update: {},
      create: { email: DEMO_EMAIL, name: "Demo Owner" },
    });

    const org = await tx.organization.create({
      // A pilot (free, no subscription) and a franchisee (franchise fees on).
      data: { name: "Demo Creamery Group", slug: DEMO_SLUG, baseCurrency: "USD", pilot: true, franchiseFeesEnabled: true },
    });

    await tx.membership.create({
      data: { userId: user.id, organizationId: org.id, role: "OWNER" },
    });

    const entity = await tx.entity.create({
      data: {
        organizationId: org.id,
        name: "Demo Creamery",
        legalName: "Demo Creamery LLC",
        currency: "USD",
      },
    });

    const audit = (objectType: string, objectId: string, after: object) =>
      recordAudit(tx, {
        organizationId: org.id,
        actorId: null,
        action: "create",
        objectType,
        objectId,
        after: auditJson(after),
      });

    await audit("Organization", org.id, org);
    await audit("Entity", entity.id, entity);

    const shops = [
      { name: "Downtown", code: "S1" },
      { name: "Riverside", code: "S2" },
      { name: "Mall", code: "S3" },
      { name: "Lakeside", code: "S4" },
    ];
    for (const shop of shops) {
      const location = await tx.location.create({ data: { entityId: entity.id, ...shop } });
      await audit("Location", location.id, location);
    }
  });

  console.log("Created demo organization with one company and four shops.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());

/**
 * A few customers and vendors with invoices and bills in November and December 2026:
 * paid, partly paid, overdue, due soon and one draft, so every screen has something to
 * show. Runs only once (when the demo has no contacts yet).
 */
async function ensureDemoInvoices() {
  const org = await db.organization.findUnique({
    where: { slug: DEMO_SLUG },
    include: { entities: { include: { locations: true, accounts: true } } },
  });
  const entity = org?.entities[0];
  if (!org || !entity) return;
  if ((await db.contact.count({ where: { organizationId: org.id } })) > 0) return;

  const account = (code: string) => {
    const found = entity.accounts.find((a) => a.code === code);
    if (!found) throw new Error(`Demo invoices need account ${code}.`);
    return found.id;
  };
  const shop = (code: string) => entity.locations.find((l) => l.code === code)?.id ?? null;
  const day = (s: string) => new Date(`${s}T00:00:00Z`);
  const ids = { organizationId: org.id, actorId: null };

  await db.$transaction(
    async (tx) => {
      type ContactData = { name: string; isCustomer?: boolean; isVendor?: boolean; email?: string; phone?: string; address?: string; paymentTermsDays?: number; notes?: string };
      const contact = (data: ContactData) => tx.contact.create({ data: { organizationId: org.id, ...data } });
      const riverside = await contact({ name: "Riverside Events Co.", isCustomer: true, email: "bookings@riverside-events.example", address: "12 River Road\nSpringfield, IL 62701", paymentTermsDays: 30 });
      const pta = await contact({ name: "Lakeside Elementary PTA", isCustomer: true, email: "pta@lakeside-elementary.example", address: "400 Shore Drive\nSpringfield, IL 62704", paymentTermsDays: 30 });
      const mall = await contact({ name: "Springfield Mall Management", isCustomer: true, email: "office@springfield-mall.example", paymentTermsDays: 14 });
      const coldChain = await contact({ name: "Cold Chain Repair Services", isVendor: true, phone: "(555) 010-4477", paymentTermsDays: 10, notes: "24/7 freezer repair line." });
      const uniforms = await contact({ name: "Uniform Works", isVendor: true, email: "orders@uniformworks.example", paymentTermsDays: 30 });
      const cleanline = await contact({ name: "Cleanline Supplies", isVendor: true, paymentTermsDays: 15 });

      type Line = { description: string; quantityMilli: number; unitPrice: bigint; accountId: string };
      const doc = async (
        kind: "INVOICE" | "BILL",
        c: { id: string },
        issue: string,
        due: string,
        location: string | null,
        lines: Line[],
        extra: { reference?: string; memo?: string; record?: boolean; payments?: [string, bigint][] } = {},
      ) => {
        const saved = await saveDraft(tx, {
          ...ids,
          draft: {
            kind,
            entityId: entity.id,
            contactId: c.id,
            reference: extra.reference ?? null,
            issueDate: day(issue),
            dueDate: day(due),
            locationId: location ? shop(location) : null,
            memo: extra.memo ?? null,
            lines,
          },
        });
        if (extra.record === false) return;
        await recordInvoice(tx, { ...ids, invoiceId: saved.id, source: "SEED" });
        for (const [date, amount] of extra.payments ?? []) {
          await recordPayment(tx, { ...ids, invoiceId: saved.id, date: day(date), amount, accountId: account("1010"), source: "SEED" });
        }
      };
      const thanks = "Please pay by check or bank transfer. Thank you for choosing Demo Creamery!";

      // Invoices (catering and events).
      await doc("INVOICE", mall, "2026-11-28", "2026-12-12", "S3", [
        { description: "Holiday party pints, assorted flavors", quantityMilli: 40_000, unitPrice: 899n, accountId: account("4100") },
      ], { memo: thanks, payments: [["2026-12-08", 35_960n]] });
      await doc("INVOICE", riverside, "2026-11-14", "2026-12-14", "S2", [
        { description: "Wedding sundae bar, 120 guests", quantityMilli: 1_000, unitPrice: 145_000n, accountId: account("4100") },
        { description: "Event staff (hours)", quantityMilli: 8_000, unitPrice: 2_200n, accountId: account("4100") },
      ], { memo: thanks, payments: [["2026-12-01", 50_000n]] });
      await doc("INVOICE", pta, "2026-12-03", "2027-01-02", "S4", [
        { description: "Ice cream social, single-scoop cups", quantityMilli: 200_000, unitPrice: 350n, accountId: account("4100") },
      ], { memo: thanks });
      await doc("INVOICE", riverside, "2026-12-16", "2027-01-15", "S2", [
        { description: "New Year's Eve dessert bar, 80 guests", quantityMilli: 1_000, unitPrice: 90_000n, accountId: account("4100") },
      ], { memo: thanks, record: false });

      // Bills from vendors.
      await doc("BILL", cleanline, "2026-11-25", "2026-12-10", null, [
        { description: "Sanitizer, gloves and paper towels", quantityMilli: 1_000, unitPrice: 21_435n, accountId: account("6410") },
      ], { reference: "CL-20931", payments: [["2026-12-09", 21_435n]] });
      await doc("BILL", coldChain, "2026-12-04", "2026-12-14", "S1", [
        { description: "Walk-in freezer compressor repair", quantityMilli: 1_000, unitPrice: 128_000n, accountId: account("6400") },
      ], { reference: "CC-5521" });
      await doc("BILL", uniforms, "2026-12-10", "2027-01-09", null, [
        { description: "Staff aprons", quantityMilli: 24_000, unitPrice: 1_450n, accountId: account("6410") },
        { description: "Embroidered caps", quantityMilli: 24_000, unitPrice: 975n, accountId: account("6410") },
      ], { reference: "UW-118" });
    },
    { timeout: 60_000 },
  );
  console.log("Added demo customers, vendors, invoices and bills.");
}

/** The owner's 2026 budget for each shop and the whole company (see buildDemoBudget). */
async function ensureDemoBudget() {
  const entity = await db.entity.findFirst({
    where: { organization: { slug: DEMO_SLUG } },
    include: { accounts: true, locations: true },
  });
  if (!entity) return;
  if (await db.budget.findUnique({ where: { entityId_year: { entityId: entity.id, year: DEMO_BUDGET_YEAR } } })) return;

  const account = (code: string) => {
    const found = entity.accounts.find((a) => a.code === code);
    if (!found) throw new Error(`The demo budget needs account ${code}.`);
    return found.id;
  };
  const shop = (code: string | null) => {
    if (code === null) return null;
    const found = entity.locations.find((l) => l.code === code);
    if (!found) throw new Error(`The demo budget needs shop ${code}.`);
    return found.id;
  };
  const lines = buildDemoBudget(entity.locations.flatMap((l) => (l.code ? [l.code] : [])));
  await db.$transaction(async (tx) => {
    const budget = await tx.budget.create({ data: { entityId: entity.id, year: DEMO_BUDGET_YEAR } });
    await tx.budgetLine.createMany({
      data: lines.map((l) => ({ budgetId: budget.id, accountId: account(l.code), locationId: shop(l.shopCode), month: l.month, amount: l.amount })),
    });
    await recordAudit(tx, {
      organizationId: entity.organizationId,
      actorId: null,
      action: "create",
      objectType: "budget",
      objectId: budget.id,
      after: { year: DEMO_BUDGET_YEAR, lines: lines.length, source: "demo seed" },
    });
  });
  console.log(`Added the demo ${DEMO_BUDGET_YEAR} budget (${lines.length} amounts).`);
}

/** Payroll settings (Mississippi, every two weeks, card tips with the paycheck) and the staff. */
async function ensureDemoPayroll() {
  const entity = await db.entity.findFirst({ where: { organization: { slug: DEMO_SLUG } }, include: { locations: true } });
  if (!entity) return;
  if (!(await db.payrollSettings.findUnique({ where: { entityId: entity.id } }))) {
    await db.payrollSettings.create({ data: { entityId: entity.id, workState: DEMO_WORK_STATE, employerAddress: DEMO_EMPLOYER_ADDRESS } });
  }
  if ((await db.employee.count({ where: { entityId: entity.id } })) > 0) return;
  const shopId = new Map(entity.locations.flatMap((l) => (l.code ? [[l.code, l.id] as const] : [])));
  const staff = buildDemoStaff([...shopId.keys()].sort());
  const day = (s: string) => new Date(`${s}T00:00:00Z`);
  await db.$transaction(async (tx) => {
    for (const p of staff) {
      const { changes, shopCode, hiredOn, terminatedOn, ...rest } = p;
      await tx.employee.create({
        data: {
          ...rest,
          entityId: entity.id,
          locationId: shopId.get(shopCode)!,
          hiredOn: day(hiredOn),
          terminatedOn: terminatedOn ? day(terminatedOn) : null,
          payChanges: { create: changes.map((c) => ({ ...c, effectiveOn: day(c.effectiveOn) })) },
        },
      });
    }
    await recordAudit(tx, {
      organizationId: entity.organizationId,
      actorId: null,
      action: "create",
      objectType: "employee",
      objectId: entity.id,
      after: { employees: staff.length, source: "demo seed" },
    });
  });
  console.log(`Added ${staff.length} demo employees.`);
}

/** Two December pay runs: the first approved (and in the books), the second a draft with hours and tips typed in. */
async function ensureDemoPayRuns() {
  const entity = await db.entity.findFirst({ where: { organization: { slug: DEMO_SLUG } } });
  if (!entity) return;
  if ((await db.payRun.count({ where: { entityId: entity.id } })) > 0) return;
  const settings = { ...defaultPayrollSettings(DEMO_WORK_STATE) };
  for (const r of demoPayRuns) {
    const ended = periodEndFor(settings.payFrequency, r.start);
    const run = runSettings(settings, r.payDate);
    if ("error" in ended || "error" in run) throw new Error("The demo pay runs need valid dates and rates.");
    await db.$transaction(async (tx) => {
      const { id } = await createPayRun(tx, {
        entityId: entity.id,
        period: { start: r.start, end: ended.end, payDate: r.payDate },
        settings,
        run,
        createdById: null,
      });
      const lines = await tx.payRunLine.findMany({ where: { payRunId: id }, include: { employee: true }, orderBy: { id: "asc" } });
      const inputs = new Map(
        lines.map((l, i) => {
          const t = demoTimesheet(l.employee, i, r.seed);
          const overtime = t.weekHours.reduce((s, h) => s + Math.max(0, h - 4000), 0);
          const total = t.weekHours[0] + t.weekHours[1];
          return [l.employeeId, { weekHours: [...t.weekHours], regularHours: total - overtime, overtimeHours: overtime, cardTips: t.cardTips, cashTips: t.cashTips }];
        }),
      );
      const done = await recalculatePayRun(tx, id, settings, inputs);
      if ("error" in done) throw new Error(done.error);
      if (r.approve) {
        const approved = await approvePayRunInBooks(tx, { organizationId: entity.organizationId, runId: id, actorId: null, source: "SEED" });
        if ("error" in approved) throw new Error(approved.error);
      }
      await recordAudit(tx, {
        organizationId: entity.organizationId,
        actorId: null,
        action: "create",
        objectType: "PayRun",
        objectId: id,
        after: { start: r.start, payDate: r.payDate, approved: r.approve, source: "demo seed" },
      });
    });
  }
  console.log(`Added ${demoPayRuns.length} demo pay runs (December 2026; the first is in the books).`);
}

/**
 * Order counts for the Daily flash's average check. The POS link saves real ones; the demo
 * makes them from each shop-day's net sales and a fixed average check per shop (a little
 * higher at weekends), so they come out the same every time.
 */
async function ensureDemoOrderCounts() {
  const entity = await db.entity.findFirst({ where: { organization: { slug: DEMO_SLUG } }, select: { id: true } });
  if (!entity) return;
  if ((await db.salesDayStat.count({ where: { location: { entityId: entity.id } } })) > 0) return;
  const added = await db.$executeRaw`
    INSERT INTO sales_day_stats (id, location_id, date, orders, source, updated_at)
    SELECT gen_random_uuid(), x.location_id, x.date,
      GREATEST(1, ROUND(x.sales::numeric / (CASE l.code WHEN 'S1' THEN 1150 WHEN 'S2' THEN 1050 WHEN 'S3' THEN 980 ELSE 1100 END
        + CASE WHEN EXTRACT(DOW FROM x.date) IN (0, 6) THEN 120 ELSE 0 END)))::int,
      'demo', now()
    FROM (
      SELECT jl.location_id, je.date, SUM(jl.credit - jl.debit) AS sales
      FROM journal_lines jl
      JOIN journal_entries je ON je.id = jl.entry_id
      JOIN ledger_accounts la ON la.id = jl.account_id
      WHERE je.entity_id = ${entity.id}::uuid AND la."group" IN ('REVENUE', 'CONTRA_REVENUE')
        AND je.kind = 'MONEY_IN' AND jl.location_id IS NOT NULL
      GROUP BY jl.location_id, je.date
      HAVING SUM(jl.credit - jl.debit) > 0
    ) x JOIN locations l ON l.id = x.location_id`;
  console.log(`Added ${added} demo order counts (shop-days).`);
}

/**
 * Demo menu item sales for November 2026 (between the October and November counts), shared out from each shop-day's
 * net sales, and the links from those POS items to the demo recipes. Not money: the books are unchanged.
 */
async function ensureDemoItemSales() {
  const entity = await db.entity.findFirst({ where: { organization: { slug: DEMO_SLUG } }, select: { id: true } });
  if (!entity) return;
  if ((await db.posItemSale.count({ where: { location: { entityId: entity.id } } })) > 0) return;
  const days = await db.$queryRaw<{ location_id: string; date: Date; sales: bigint }[]>`
    SELECT jl.location_id, je.date, SUM(jl.credit - jl.debit)::bigint AS sales
    FROM journal_lines jl
    JOIN journal_entries je ON je.id = jl.entry_id
    JOIN ledger_accounts la ON la.id = jl.account_id
    WHERE je.entity_id = ${entity.id}::uuid AND la."group" IN ('REVENUE', 'CONTRA_REVENUE') AND je.kind = 'MONEY_IN'
      AND jl.location_id IS NOT NULL AND je.date BETWEEN ${new Date(`${DEMO_ITEM_SALES_FROM}T00:00:00Z`)} AND ${new Date(`${DEMO_ITEM_SALES_TO}T00:00:00Z`)}
    GROUP BY jl.location_id, je.date
    HAVING SUM(jl.credit - jl.debit) > 0`;
  const rows = days.flatMap((d) => demoItemSales(BigInt(d.sales)).map((s) => ({ locationId: d.location_id, date: d.date, ...s, source: "demo" })));
  const recipes = await db.recipe.findMany({ where: { entityId: entity.id }, select: { id: true, name: true } });
  const recipeId = (key: string | null) => (key ? (recipes.find((r) => r.name === demoRecipes.find((x) => x.key === key)?.name)?.id ?? null) : null);
  await db.$transaction(async (tx) => {
    await tx.posItemSale.createMany({ data: rows });
    for (const m of demoMenu) {
      await tx.posMenuLink.upsert({
        where: { entityId_posItemId: { entityId: entity.id, posItemId: m.posItemId } },
        create: { entityId: entity.id, posItemId: m.posItemId, name: m.name, recipeId: recipeId(m.recipe), ignored: m.recipe === null },
        update: {},
      });
    }
  });
  console.log(`Added ${rows.length} demo menu item sales (${days.length} shop-days) and ${demoMenu.length} menu links.`);
}

/**
 * Demo items, recipes and month-end counts (October and November 2026). The counts are
 * finished without an entry, so the demo's books stay exactly as they were.
 */
async function ensureDemoInventory() {
  const entity = await db.entity.findFirst({
    where: { organization: { slug: DEMO_SLUG } },
    include: { accounts: { select: { id: true, code: true } }, locations: { orderBy: { code: "asc" }, select: { id: true } } },
  });
  if (!entity) return;
  if ((await db.inventoryItem.count({ where: { entityId: entity.id } })) > 0) return;
  const accountId = (code: string) => entity.accounts.find((a) => a.code === code)?.id ?? null;
  await db.$transaction(
    async (tx) => {
      const supplier = new Map<string, string>();
      for (const [code, v] of Object.entries(demoSuppliers)) {
        const contact =
          (await tx.contact.findFirst({ where: { organizationId: entity.organizationId, name: v.name } })) ??
          (await tx.contact.create({ data: { organizationId: entity.organizationId, name: v.name, isVendor: true, isCustomer: false, paymentTermsDays: v.terms, defaultAccountCode: code } }));
        supplier.set(code, contact.id);
      }
      const ids = new Map<string, string>();
      for (const d of demoItems) {
        const item = await tx.inventoryItem.create({
          data: {
            entityId: entity.id,
            name: d.name,
            category: d.category,
            baseUnit: d.baseUnit,
            countUnit: d.countUnit,
            sizeMilli: d.sizeMilli,
            unitCost: d.newCost ?? d.firstCost,
            accountId: accountId(d.account),
            parMilli: d.parMilli,
            vendorId: supplier.get(d.account) ?? null,
          },
        });
        ids.set(d.key, item.id);
        await tx.inventoryItemCost.create({ data: { itemId: item.id, unitCost: d.firstCost, effectiveDate: new Date("2026-06-01T00:00:00Z"), note: "Distributor price list" } });
        if (d.newCost) await tx.inventoryItemCost.create({ data: { itemId: item.id, unitCost: d.newCost, effectiveDate: new Date("2026-10-01T00:00:00Z"), note: "Price increase" } });
      }
      const recipeIds = new Map<string, string>();
      for (const r of demoRecipes) {
        const recipe = await tx.recipe.create({
          data: { entityId: entity.id, name: r.name, category: r.category, menuPrice: r.menuPrice, portionsMilli: r.portionsMilli, portionUnit: r.portionUnit },
        });
        recipeIds.set(r.key, recipe.id);
        await tx.recipeLine.createMany({
          data: r.lines.map((l, position) => ({
            recipeId: recipe.id,
            position,
            itemId: l.item ? ids.get(l.item)! : null,
            subRecipeId: l.recipe ? recipeIds.get(l.recipe)! : null,
            quantityMilli: l.quantityMilli,
          })),
        });
      }
      for (const [shopIndex, location] of entity.locations.entries()) {
        for (const date of demoCountDates) {
          const lines = demoCountLines(shopIndex, date);
          const value = demoCountValue(shopIndex, date);
          await tx.inventoryCount.create({
            data: {
              entityId: entity.id,
              locationId: location.id,
              date: new Date(`${date}T00:00:00Z`),
              status: "FINISHED",
              value,
              finishedAt: new Date(`${date}T23:00:00Z`),
              lines: { create: lines.map((l) => ({ itemId: ids.get(l.key)!, quantityMilli: l.quantityMilli, unitCost: l.unitCost })) },
            },
          });
        }
      }
      await tx.entity.update({ where: { id: entity.id }, data: { targetFoodCostBp: DEMO_TARGET_FOOD_COST_BP } });
      // One order on its way to Downtown, so Purchasing has something to receive.
      const food = demoItems.filter((d) => d.account === "5000").slice(0, 4);
      await tx.purchaseOrder.create({
        data: {
          entityId: entity.id,
          number: 1,
          contactId: supplier.get("5000")!,
          locationId: entity.locations[0]?.id ?? null,
          orderDate: new Date("2026-12-14T00:00:00Z"),
          expectedDate: new Date("2026-12-18T00:00:00Z"),
          status: "SENT",
          sentAt: new Date("2026-12-14T15:00:00Z"),
          memo: "Deliver before 10am, back door.",
          lines: {
            create: food.map((d, position) => ({
              position,
              itemId: ids.get(d.key)!,
              description: `${d.name} (${d.countUnit})`,
              quantityMilli: BigInt(Math.max(1000, Math.round(d.parMilli / 2000) * 1000)),
              unitCost: d.newCost ?? d.firstCost,
              accountId: accountId("5000")!,
            })),
          },
        },
      });
    },
    { timeout: 60_000 },
  );
  console.log(`Added ${demoItems.length} demo inventory items, ${demoRecipes.length} recipes and ${entity.locations.length * demoCountDates.length} counts.`);
}
