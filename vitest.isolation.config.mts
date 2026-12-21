// Organization-isolation tests (npm run test:isolation): a separate local database
// (*_isolation_test), two test organizations, and the built app on port 3999.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { isolationDatabase, TEST_AUTH_SECRET, TEST_DATA_KEY } from "./tests/isolation/database";

const { url } = isolationDatabase();

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
    // "server-only" refuses to load outside Next.js; in these tests it means nothing.
    alias: [{ find: /^server-only$/, replacement: fileURLToPath(new URL("./tests/isolation/empty.ts", import.meta.url)) }],
  },
  test: {
    environment: "node",
    fsModuleCache: false,
    include: ["tests/isolation/**/*.test.ts"],
    globalSetup: ["tests/isolation/global-setup.ts"],
    // Every test process talks to the test database only.
    env: { DATABASE_URL: url, ANTHROPIC_API_KEY: "", DATA_ENCRYPTION_KEY: TEST_DATA_KEY, BETTER_AUTH_SECRET: TEST_AUTH_SECRET },
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 300_000,
  },
});
