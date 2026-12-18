// Settings for the Prisma command-line tool (migrations, seeding, Prisma Studio).
import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    // Online (Neon), migrations use the direct connection; the app uses the pooled one.
    url: process.env["DIRECT_URL"] ?? process.env["DATABASE_URL"],
  },
});
