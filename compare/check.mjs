// The harness checks itself, for free: a known good answer must meet every figure, and the code as it was with its
// planted faults must not. Usage: node compare/check.mjs [task]
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { HERE, measure, tasks } from "./lib.mjs";

let bad = 0;
const out = () => mkdtempSync(path.join(os.tmpdir(), "compare-check-"));
const jobs = tasks().filter((t) => !process.argv[2] || t.id === process.argv[2]).flatMap((t) => [["known", true], ["start", false]].map(([kind, good]) => ({ t, good, dir: kind === "known" ? path.join(HERE, "known", t.id) : path.join(HERE, "tasks", t.id, "start") }))).filter((j) => existsSync(j.dir));
await Promise.all(Array.from({ length: 3 }, async () => {
  for (let j; (j = jobs.shift()); ) {
    const at = out(), m = await measure(j.t, j.dir, at), not = m.checks.filter((c) => c.result !== "met");
    const ok = j.good ? !not.length && m.ran && m.built !== false : not.some((c) => c.result === "not met");
    if (!ok) bad++;
    console.log(`${ok ? "PASS" : "FAIL"} ${j.t.id}: ${j.good ? "the known good answer" : "the faulty code"} meets ${m.checks.length - not.length} of ${m.checks.length}${m.pictures ? `, ${m.pictures} pictures` : ""}${ok && j.good ? "" : `\n  ${[...not.map((c) => `${c.result}: ${c.says} ${c.figure ?? ""}`), ...m.notes].join("\n  ")}`}${ok ? "" : `\n  see ${at}`}`);
    if (ok) rmSync(at, { recursive: true, force: true });
  }
}));
process.exit(bad ? 1 : 0);
