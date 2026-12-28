import { defineConfig } from "vitest/config";

// Kept apart from `pnpm test`: it downloads data and can call paid services.
export default defineConfig({ test: { environment: "node", include: ["evals/real/**/*.eval.ts"] } });
