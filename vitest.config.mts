import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Lets tests import with "@/..." paths, just like the app (from tsconfig.json).
    tsconfigPaths: true,
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "src/**/*.test.ts"],
  },
});
