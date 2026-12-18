/**
 * Creates a sign-in for one person and prints a temporary password, once.
 * Used to make the very first login on the online version (where open sign-up is off).
 * After signing in, they set up their organization and can add others from Settings.
 *
 *   npm run user:create -- --name "Jane Smith" --email jane@example.com
 *
 * Uses DATABASE_URL: from .env on this computer, or set in the terminal for the online database.
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { createPasswordUser, isEmail, normalizeEmail } from "../src/lib/users";

function arg(name: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? "").trim() : "";
}

async function main() {
  const name = arg("name");
  const email = normalizeEmail(arg("email"));
  if (name.length < 2 || !isEmail(email)) {
    console.error('Usage: npm run user:create -- --name "Jane Smith" --email jane@example.com');
    process.exit(1);
  }
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    if (await db.user.findUnique({ where: { email } })) {
      console.error(`${email} already has a login.`);
      process.exit(1);
    }
    const { temporaryPassword } = await db.$transaction((tx) => createPasswordUser(tx, { name, email }));
    const host = new URL(process.env.DATABASE_URL ?? "postgresql://unknown").hostname;
    console.log(`Created a login for ${name} <${email}> in the database at ${host}.`);
    console.log(`Temporary password (shown once): ${temporaryPassword}`);
    console.log("Sign in, set up the organization, then change the password (bottom of the menu).");
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
