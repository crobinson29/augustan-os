// Build command on Vercel (set in vercel.json). For the live (production) site it first
// brings the online database up to date with prisma/migrations, then builds the app.
// Preview builds never touch the database layout.
import { execSync } from "node:child_process";

const run = (command) => execSync(command, { stdio: "inherit" });

if (process.env.VERCEL_ENV === "production") {
  console.log("Updating the database layout (prisma migrate deploy)…");
  run("npx prisma migrate deploy");
} else {
  console.log(`Skipping database changes for a ${process.env.VERCEL_ENV ?? "local"} build.`);
}
run("npx next build");
