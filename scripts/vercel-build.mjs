// Build command on Vercel (set in vercel.json). For the live (production) site it first
// shows everyone the "Updating" page and signs them out (src/lib/maintenance.ts), brings
// the online database up to date with prisma/migrations, then builds the app. The new
// version turns "Updating" off once it is serving. If the build fails, it is turned off
// here so the old version keeps working.
// Preview builds never touch the database.
import { execSync } from "node:child_process";
import pg from "pg";

const run = (command) => execSync(command, { stdio: "inherit" });

async function withDb(work) {
  const client = new pg.Client({ connectionString: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/** Turns "Updating" on for this commit and signs everyone out. Skipped before the table exists. */
async function startUpdating() {
  await withDb(async (db) => {
    const exists = await db.query("SELECT to_regclass('public.app_maintenance') IS NOT NULL AS ok");
    if (!exists.rows[0].ok) {
      console.log("No app_maintenance table yet: this first deploy can't show Updating.");
      return;
    }
    await db.query(
      `INSERT INTO app_maintenance (id, "on", commit_sha, started_at) VALUES (1, true, $1, now())
       ON CONFLICT (id) DO UPDATE SET "on" = true, commit_sha = $1, started_at = now()`,
      [process.env.VERCEL_GIT_COMMIT_SHA ?? null],
    );
    const signedOut = await db.query("DELETE FROM sessions");
    console.log(`Showing "Updating"; signed out ${signedOut.rowCount} session(s).`);
  });
}

async function stopUpdating() {
  await withDb(async (db) => {
    const exists = await db.query("SELECT to_regclass('public.app_maintenance') IS NOT NULL AS ok");
    if (exists.rows[0].ok) await db.query(`UPDATE app_maintenance SET "on" = false WHERE id = 1`);
  });
}

if (process.env.VERCEL_ENV === "production") {
  await startUpdating();
  try {
    console.log("Updating the database layout (prisma migrate deploy)…");
    run("npx prisma migrate deploy");
    run("npx next build");
  } catch (error) {
    console.log('Build failed: turning "Updating" off so the old version keeps working.');
    await stopUpdating().catch((e) => console.log("Could not turn Updating off:", e.message));
    throw error;
  }
} else {
  console.log(`Skipping database changes for a ${process.env.VERCEL_ENV ?? "local"} build.`);
  run("npx next build");
}
