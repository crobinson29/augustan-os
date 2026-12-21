/**
 * The organization-isolation tests use their own database, never the app's: the name in
 * DATABASE_URL (from .env) with "_isolation_test" added, on the same local PostgreSQL. They
 * refuse to run against anything that isn't on this computer or isn't named *_test, so they
 * can never touch production or the local demo data.
 */
import fs from "node:fs";
import path from "node:path";

export const TEST_DB_SUFFIX = "_isolation_test";
/** The encryption key for the test organizations' SSNs and tax IDs: test data only, not a secret. */
export const TEST_DATA_KEY = "isolation-tests-only-not-a-secret-0123456789";
/** The app secret for the test database (sign-in, time clock PINs): test data only, not a secret. */
export const TEST_AUTH_SECRET = "isolation-tests-only-not-the-app-secret-9876543210";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** DATABASE_URL from the environment, or from .env (the app's local database). */
function appDatabaseUrl(): string {
  if (process.env.ISOLATION_BASE_DATABASE_URL) return process.env.ISOLATION_BASE_DATABASE_URL;
  const file = path.join(process.cwd(), ".env");
  const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const match = text.match(/^DATABASE_URL="?([^"\r\n]*)"?/m);
  if (!match) throw new Error("DATABASE_URL isn't in .env: the isolation tests need a local PostgreSQL.");
  return match[1];
}

/** Throws unless the address is a local database whose name ends in _test. */
export function assertSafeTestDatabase(url: string): void {
  const u = new URL(url);
  if (!LOCAL_HOSTS.has(u.hostname)) {
    throw new Error(`Refusing to run the isolation tests against ${u.hostname}: only a database on this computer is allowed.`);
  }
  const name = decodeURIComponent(u.pathname.replace(/^\//, ""));
  if (!name.endsWith("_test")) throw new Error(`Refusing to use the database "${name}": its name must end in _test.`);
}

/** The test database's address (checked), plus the name and an address for the server to create it. */
export function isolationDatabase(): { url: string; name: string; adminUrl: string } {
  const base = new URL(appDatabaseUrl());
  if (!LOCAL_HOSTS.has(base.hostname)) {
    throw new Error("The isolation tests only run when DATABASE_URL points at this computer (never production).");
  }
  const baseName = decodeURIComponent(base.pathname.replace(/^\//, "")) || "augustan";
  const name = baseName.endsWith(TEST_DB_SUFFIX) ? baseName : `${baseName}${TEST_DB_SUFFIX}`;
  if (!/^[a-z0-9_]+$/i.test(name)) throw new Error(`Unexpected database name "${name}".`);
  const test = new URL(base);
  test.pathname = `/${name}`;
  const admin = new URL(base);
  admin.pathname = "/postgres";
  admin.search = "";
  const url = test.toString();
  assertSafeTestDatabase(url);
  return { url, name, adminUrl: admin.toString() };
}
