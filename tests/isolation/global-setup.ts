/**
 * Before the isolation tests: makes the test database (only ever *_isolation_test on this
 * computer), brings it up to date with the migrations, empties it, adds the two test
 * organizations, and starts the built app on port 3999 against that database. Afterwards the
 * app is stopped; the test database stays, emptied again by the next run.
 */
import { execSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import type { TestProject } from "vitest/node";
import { assertSafeTestDatabase, isolationDatabase, TEST_AUTH_SECRET, TEST_DATA_KEY } from "./database";

export const PORT = 3999;
export const BASE_URL = `http://localhost:${PORT}`;

const require = createRequire(import.meta.url);
const pg = require("pg") as typeof import("pg");

declare module "vitest" {
  export interface ProvidedContext {
    seed: string;
    baseUrl: string;
  }
}

/** The pg driver doesn't take Prisma's ?schema=public. */
const plain = (url: string) => url.replace(/\?.*$/, "");

async function prepareDatabase(url: string, name: string, adminUrl: string) {
  const admin = new pg.Client({ connectionString: plain(adminUrl) });
  await admin.connect();
  try {
    const found = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
    if (found.rowCount === 0) await admin.query(`CREATE DATABASE "${name}"`);
  } finally {
    await admin.end();
  }
  const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: url };
  delete (env as Record<string, string | undefined>).DIRECT_URL;
  execSync("npx prisma migrate deploy", { env, stdio: "pipe" });

  const client = new pg.Client({ connectionString: plain(url) });
  await client.connect();
  try {
    const db = await client.query("SELECT current_database() AS name");
    // Connected to the right place before anything is emptied.
    if (!String(db.rows[0].name).endsWith('_test')) throw new Error('Refusing to empty a database not named *_test.');
    assertSafeTestDatabase(url);
    const tables = await client.query(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'",
    );
    if (tables.rowCount) {
      await client.query(`TRUNCATE ${tables.rows.map((t) => `"${t.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`);
    }
  } finally {
    await client.end();
  }
}

async function startApp(url: string): Promise<ChildProcess> {
  if (!fs.existsSync(path.join(process.cwd(), ".next", "BUILD_ID"))) {
    throw new Error("No production build: run `npm run build` first (npm run test:isolation does).");
  }
  const next = path.join(process.cwd(), "node_modules", "next", "dist", "bin", "next");
  const child = spawn(process.execPath, [next, "start", "-p", String(PORT)], {
    env: { ...process.env, DATABASE_URL: url, BETTER_AUTH_URL: BASE_URL, ALLOW_SIGNUP: "", ANTHROPIC_API_KEY: "", DATA_ENCRYPTION_KEY: TEST_DATA_KEY, BETTER_AUTH_SECRET: TEST_AUTH_SECRET },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout?.on("data", (d) => (output += d));
  child.stderr?.on("data", (d) => (output += d));
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) throw new Error(`The app stopped while starting:\n${output}`);
    try {
      const res = await fetch(`${BASE_URL}/sign-in`);
      if (res.status === 200) return child;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  child.kill();
  throw new Error(`The app didn't start on port ${PORT}:\n${output}`);
}

export default async function setup(project: TestProject) {
  const { url, name, adminUrl } = isolationDatabase();
  process.env.DATABASE_URL = url;
  process.env.DATA_ENCRYPTION_KEY = TEST_DATA_KEY;
  process.env.BETTER_AUTH_SECRET = TEST_AUTH_SECRET;
  await prepareDatabase(url, name, adminUrl);
  const { seedTwoOrgs } = await import("./seed");
  const seed = await seedTwoOrgs();
  const { db } = await import("@/lib/db");
  await db.$disconnect();
  project.provide("seed", JSON.stringify(seed));
  project.provide("baseUrl", BASE_URL);
  const app = await startApp(url);
  return async () => {
    app.kill();
  };
}
