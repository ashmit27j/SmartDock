import { defineConfig } from "vitest/config";

// Model eval (eval/*.eval.ts): kept out of `pnpm test` because real runs call a model.
export default defineConfig({
  test: { include: ["eval/**/*.eval.ts"], fileParallelism: false, reporters: ["default"] },
});
