import { mkdirSync, rmSync } from "node:fs";

/**
 * Runs once around the whole test run. The folder named in vitest.config.mts holds what would otherwise go into the
 * person's home (the key records are signed with, the bench's pending records): made here, removed at the end.
 */
export default function setup(): () => void {
  const scratch = process.env.DEPLOYABLE_TEST_SCRATCH;
  if (!scratch) return () => undefined;
  mkdirSync(scratch, { recursive: true, mode: 0o700 });
  return () => rmSync(scratch, { recursive: true, force: true });
}
