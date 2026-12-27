import { defineConfig } from "vitest/config";

// Kept apart from `pnpm test`: these tests need a production build and free ports.
export default defineConfig({
  test: {
    environment: "node",
    include: ["integration/**/*.itest.ts"],
    fileParallelism: false,
    testTimeout: 90_000,
    hookTimeout: 120_000,
  },
});
