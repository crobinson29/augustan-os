import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

/**
 * The app's single connection to the database. Import `db` wherever data is needed
 * on the server, e.g. `const entities = await db.entity.findMany()`.
 *
 * `server-only` makes the build fail if this is ever imported into code that runs
 * in the browser, so database credentials can never leak to users.
 */

function createClient() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set. Add it to the .env file.");
  }
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

// In development, Next.js reloads code on every save; reuse one client so we don't
// open a new set of database connections each time.
const globalForDb = globalThis as unknown as { augustanDb?: PrismaClient };

export const db = globalForDb.augustanDb ?? createClient();

if (process.env.NODE_ENV !== "production") {
  globalForDb.augustanDb = db;
}
