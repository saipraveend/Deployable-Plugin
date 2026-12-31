import os from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

// No test touches the person's own ~/.deployable: this computer's key and the bench's state go to a folder of this
// run, which tests/setup.ts removes when the run ends.
const scratch = path.join(os.tmpdir(), `deployable-test-${process.pid}`);
process.env.DEPLOYABLE_TEST_SCRATCH = scratch;
// The tests mean the same on a person's computer, in CI and in a Claude cloud session: one that is about the cloud says so itself.
for (const k of Object.keys(process.env)) if (/^CLAUDE_CODE_(?:REMOTE|CONTAINER)/.test(k)) delete process.env[k];

export default defineConfig({
  test: {
    include: ["server/**/*.test.ts"],
    testTimeout: 60_000,
    globalSetup: ["tests/setup.ts"],
    env: {
      DEPLOYABLE_DOWNLOADS: "yes",
      DEPLOYABLE_LL_ROOT: path.resolve("tests/fixtures/none"),
      DEPLOYABLE_KEY_FILE: path.join(scratch, "canvas-key"),
      DEPLOYABLE_STATE_DIR: path.join(scratch, "state"),
    },
  },
});
