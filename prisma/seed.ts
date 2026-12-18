/**
 * Fills a fresh development database with demo data: run with `npm run db:seed`.
 * Safe to run more than once: if the demo organization exists, it does nothing.
 *
 * The demo mirrors a small multi-location business (one company, four shops),
 * using made-up names only.
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { hashPassword } from "better-auth/crypto";
import { PrismaClient } from "../src/generated/prisma/client";
import { recordAudit } from "../src/lib/audit";
import { createDefaultChart } from "../src/modules/finance/default-chart";
import { moneyInLines, moneyOutLines, transferLines, type LineDraft } from "../src/modules/finance/journal";
import { postEntry, saveOpeningBalances } from "../src/modules/finance/post-entry";
import { feeOn } from "../src/modules/finance/franchise-fees";

const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
});

const DEMO_SLUG = "demo-creamery";

const DEMO_EMAIL = "demo@atlas.test";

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

async function main() {
  await createDemoOrganization();
  await ensureDemoLogin();
  await ensureDemoChart();
  await ensureDemoTransactions();
  await ensureDemoFeeRates();
  await ensureDemoOpeningBalances();
}

/**
 * Where the demo books stood on Oct 31, 2026, the day before the demo data starts.
 * Matches docs/samples/quickbooks-trial-balance-sample.csv.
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
    "1010": 25000,
    "1300": 4500,
    "1500": 180000,
    "1590": -40000, // accumulated depreciation reduces equipment
    "1700": 60000, // franchise fees paid to open the shops
    "1790": -12000,
    "2100": 8000,
    "2200": 3100,
    "2700": 120000,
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
      asOf: new Date(Date.UTC(2026, 9, 31)),
      balances,
      actorId: null,
      source: "SEED",
    }),
  );
  console.log("Added demo opening balances as of 2026-10-31.");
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
 * A month (November 2026) of realistic activity for the four demo shops, so reports and
 * screens have something to show: weekly sales, cash deposits, supplies, payroll, rent,
 * card fees and franchise fees. Runs only if the demo company has no entries yet.
 * The numbers are made up but follow a fixed pattern, so every run gives the same books.
 */
async function ensureDemoTransactions() {
  const org = await db.organization.findUnique({
    where: { slug: DEMO_SLUG },
    include: { entities: { include: { locations: true, _count: { select: { entries: true } } } } },
  });
  const entity = org?.entities[0];
  if (!org || !entity || entity._count.entries > 0) return;

  const accounts = await db.ledgerAccount.findMany({ where: { entityId: entity.id } });
  const acct = (code: string) => {
    const found = accounts.find((a) => a.code === code);
    if (!found) throw new Error(`Demo data needs account ${code}.`);
    return found.id;
  };
  const cash = acct("1000"), bank = acct("1010"), card = acct("2100"), sales = acct("4000");
  const food = acct("5000"), packaging = acct("5100"), wages = acct("6000"), managers = acct("6010");
  const royalties = acct("6100"), brandFund = acct("6110"), rent = acct("6200"), cam = acct("6210");
  const cardFees = acct("6300"), software = acct("6310"), insurance = acct("6500");

  // Small fixed "random" generator, so amounts vary but are the same every run.
  let state = 20261101;
  const vary = (dollars: number, spread = 0.15) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    const factor = 1 - spread + (state / 2147483648) * spread * 2;
    return BigInt(Math.round(dollars * factor * 100));
  };
  const day = (d: number) => new Date(Date.UTC(2026, 10, d));

  type Draft = { date: Date; memo: string; kind: "MONEY_IN" | "MONEY_OUT" | "TRANSFER"; lines: LineDraft[] };
  const drafts: Draft[] = [];
  // Busier shops sell more; the mall shop sells most.
  const sizes: Record<string, number> = { S1: 1.0, S2: 0.8, S3: 1.3, S4: 0.9 };

  for (const shop of entity.locations) {
    const size = sizes[shop.code ?? ""] ?? 1;
    const at = { locationId: shop.id };
    let monthSales = 0n;
    for (const [week, end] of [[1, 7], [2, 14], [3, 21], [4, 28]] as const) {
      const cardSales = vary(6200 * size);
      const cashSales = vary(1100 * size);
      monthSales += cardSales + cashSales;
      drafts.push(
        { date: day(end), memo: `Card sales, week ${week}`, kind: "MONEY_IN", lines: moneyInLines({ ...at, amount: cardSales, depositAccountId: bank, categoryAccountId: sales }) },
        { date: day(end), memo: `Cash sales, week ${week}`, kind: "MONEY_IN", lines: moneyInLines({ ...at, amount: cashSales, depositAccountId: cash, categoryAccountId: sales }) },
        { date: day(end + 1), memo: `Cash deposit to bank, week ${week}`, kind: "TRANSFER", lines: transferLines({ ...at, amount: cashSales, fromAccountId: cash, toAccountId: bank }) },
        { date: day(end - 4), memo: "Ice cream mix & toppings (Sysco)", kind: "MONEY_OUT", lines: moneyOutLines({ ...at, amount: vary(1650 * size), paidFromAccountId: card, categoryAccountId: food }) },
      );
      if (week % 2 === 0) {
        drafts.push(
          { date: day(end - 2), memo: "Cups, cones & napkins", kind: "MONEY_OUT", lines: moneyOutLines({ ...at, amount: vary(420 * size), paidFromAccountId: card, categoryAccountId: packaging }) },
          { date: day(end), memo: `Payroll, hourly staff (period ending Nov ${end})`, kind: "MONEY_OUT", lines: moneyOutLines({ ...at, amount: vary(3400 * size, 0.08), paidFromAccountId: bank, categoryAccountId: wages }) },
        );
      }
    }
    drafts.push(
      { date: day(1), memo: "November rent", kind: "MONEY_OUT", lines: moneyOutLines({ ...at, amount: BigInt(Math.round(3800 * size)) * 100n, paidFromAccountId: bank, categoryAccountId: rent }) },
      { date: day(1), memo: "November common area charges", kind: "MONEY_OUT", lines: moneyOutLines({ ...at, amount: vary(450 * size, 0.05), paidFromAccountId: bank, categoryAccountId: cam }) },
      { date: day(30), memo: "Shop manager salary, November", kind: "MONEY_OUT", lines: moneyOutLines({ ...at, amount: 425000n, paidFromAccountId: bank, categoryAccountId: managers }) },
      { date: day(30), memo: "Card processing fees, November", kind: "MONEY_OUT", lines: moneyOutLines({ ...at, amount: (monthSales * 26n) / 1000n, paidFromAccountId: bank, categoryAccountId: cardFees }) },
      // Franchise fees: 6% royalty and 2% brand fund on the month's sales.
      { date: day(30), memo: "Franchise royalty (6% of November sales)", kind: "MONEY_OUT", lines: moneyOutLines({ ...at, amount: feeOn(monthSales, 600), paidFromAccountId: bank, categoryAccountId: royalties }) },
      { date: day(30), memo: "Brand marketing fund (2% of November sales)", kind: "MONEY_OUT", lines: moneyOutLines({ ...at, amount: feeOn(monthSales, 200), paidFromAccountId: bank, categoryAccountId: brandFund }) },
    );
  }
  drafts.push(
    { date: day(5), memo: "POS & software subscriptions", kind: "MONEY_OUT", lines: moneyOutLines({ locationId: null, amount: 54900n, paidFromAccountId: card, categoryAccountId: software }) },
    { date: day(15), memo: "Business insurance, November", kind: "MONEY_OUT", lines: moneyOutLines({ locationId: null, amount: 112000n, paidFromAccountId: bank, categoryAccountId: insurance }) },
    { date: day(25), memo: "Pay credit card balance", kind: "TRANSFER", lines: transferLines({ locationId: null, amount: 1800000n, fromAccountId: bank, toAccountId: card }) },
  );

  drafts.sort((a, b) => a.date.getTime() - b.date.getTime());
  await db.$transaction(
    async (tx) => {
      for (const d of drafts) {
        await postEntry(tx, { organizationId: org.id, entityId: entity.id, actorId: null, source: "SEED", ...d });
      }
    },
    { timeout: 120_000 },
  );
  console.log(`Added ${drafts.length} demo transactions for November 2026.`);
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
      data: { name: "Demo Creamery Group", slug: DEMO_SLUG, baseCurrency: "USD" },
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
        after: JSON.parse(JSON.stringify(after)),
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
