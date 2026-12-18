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
