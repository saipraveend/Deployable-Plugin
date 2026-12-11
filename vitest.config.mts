import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["server/**/*.test.ts"], testTimeout: 60_000, env: { DEPLOYABLE_LL_ROOT: path.resolve("tests/fixtures/none") } },
});
