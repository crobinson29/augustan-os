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
import { recordAudit } from "../src/lib/audit";
import { createDefaultChart } from "../src/modules/finance/default-chart";
import { postEntry, saveOpeningBalances } from "../src/modules/finance/post-entry";
import { buildDemoYear, DEMO_FIRST_DAY, DEMO_OPENING_DATE } from "./demo-data";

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
  if (process.argv.includes("--reset-demo")) await deleteDemoOrganization();
  else if (await hasOldDemo()) {
    console.log(
      "The demo company still has the old one-month data (November 2026 only).\n" +
        "To replace it with the full year, run:  npm run db:reset-demo\n" +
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
}

/** True if the demo company has activity but none from the year that starts in December 2025. */
async function hasOldDemo(): Promise<boolean> {
  const entity = await db.entity.findFirst({ where: { organization: { slug: DEMO_SLUG } }, select: { id: true } });
  if (!entity) return false;
  const activity = { entityId: entity.id, kind: { not: "OPENING_BALANCE" as const } };
  const [any, early] = await Promise.all([
    db.journalEntry.count({ where: activity }),
    db.journalEntry.count({ where: { ...activity, date: { lt: new Date("2026-11-01") } } }),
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
    db.journalEntry.deleteMany({ where: { entity: { organizationId: org.id } } }),
    db.organization.delete({ where: { id: org.id } }),
  ]);
  console.log(`Deleted the demo organization (${org.name}) and all its data.`);
}

/**
 * Where the demo books stood on Nov 30, 2025, the day before the demo year starts.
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
    "1010": 85000, // cash built up over the summer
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
      asOf: DEMO_OPENING_DATE,
      balances,
      actorId: null,
      source: "SEED",
    }),
  );
  console.log("Added demo opening balances as of 2025-11-30.");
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
 * A year (December 2025 to November 2026) of activity for the four demo shops, built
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
  console.log(`Added ${drafts.length} demo transactions, December 2025 to November 2026.`);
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
