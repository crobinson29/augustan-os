import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Lets tests import with "@/..." paths, just like the app (from tsconfig.json).
    tsconfigPaths: true,
  },
  test: {
    environment: "node",
    // Vitest 5 keeps prepared files in node_modules/.vitest-cache between runs. Right after
    // files change, a stale copy there sometimes made every test file fail before running
    // ("Cannot read properties of undefined (reading 'config')"). Our tests are quick
    // without the cache, so we turn it off.
    fsModuleCache: false,
    include: ["tests/**/*.test.ts", "src/**/*.test.ts"],
    // The organization-isolation tests need their own database and the built app:
    // npm run test:isolation (vitest.isolation.config.mts).
    exclude: ["tests/isolation/**", "node_modules/**"],
  },
});
