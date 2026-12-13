import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { addRequirement, readRequest, readRequirements, writeRequest } from "./canvas.js";
import { asked, checkRequirements, parseStated, readSource, refsOf, withQuotes } from "./rules.js";

const REQUEST = "Blink the green LED twice a second and print the count on the serial port every 500 ms.";
const STATED = ['S1 | "Blink the green LED twice a second" | 2 Hz', 'S2 | "print the count on the serial port every 500 ms" | 500 ms'];

describe("the request record of a project used through the connector", () => {
  it("keeps the person's words, their answers and the statements", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "request-"));
    expect(await readRequest(dir)).toBeUndefined();
    await writeRequest(dir, { request: `  ${REQUEST}  `, answers: [{ question: "Which LED?", answer: "green" }], stated: STATED });
    const r = await readRequest(dir);
    expect(r?.request).toBe(REQUEST);
    expect(r?.answers).toEqual([{ question: "Which LED?", answer: "green" }]);
    expect(r?.stated).toEqual(STATED);
    await expect(writeRequest(dir, { request: "   " })).rejects.toThrow(/empty/);
    // An empty answer would renumber the ones after it, so it is refused rather than dropped.
    await expect(writeRequest(dir, { request: REQUEST, answers: [{ question: "Which LED?", answer: "green" }, { question: "x", answer: " " }] })).rejects.toThrow(/A2 is empty/);
  });

  it("keeps each requirement's source, so the rules can hold the cards to the request", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "request-"));
    await addRequirement(dir, { title: "Blink", statement: "The green LED toggles with period BLINK_PERIOD_MS.", method: "simulate", from: "S1" });
    await addRequirement(dir, { title: "Watchdog", statement: "The watchdog resets the device after 2 s.", method: "manual", from: "own" });
    const reqs = await readRequirements(dir);
    expect(reqs.map((r) => r.from)).toEqual(["S1", "own"]);
    const stated = parseStated(STATED.map((s) => `STATED: ${s}`).join("\n"));
    const findings = checkRequirements({ request: REQUEST, stated, requirements: reqs, values: [{ name: "BLINK_PERIOD_MS", value: "500", unit: "ms", from: "S1" }] });
    // S2's figure reaches no value, S2 has no requirement, and the watchdog's "2 s" is a figure nobody gave.
    expect(findings.map((f) => f.kind).sort()).toEqual(["figure-literal", "figure-lost", "no-requirement"]);
    const isAsked = (from: string) => asked(readSource(withQuotes(from, stated, REQUEST), REQUEST, 0));
    expect(isAsked("S1")).toBe(true);
    expect(isAsked("own")).toBe(false);
  });
});

describe("a requirement drawn only from context words", () => {
  it("is told apart from one drawn from a statement that asks for something", () => {
    // From a real run: "Zephyr, no board yet." was listed as context, and a requirement "Zephyr build" named it.
    const stated = parseStated(['STATED: S1 | "Blink the LED three full cycles a second" | 3 Hz', 'STATED: S2 | "Zephyr, no board yet." | context'].join("\n"));
    const onlyContext = (from: string) => { const f = refsOf(from); return f.a.length === 0 && f.s.length > 0 && f.s.every((n) => stated.find((x) => x.n === n)?.context); };
    expect(onlyContext("S2")).toBe(true);
    expect(onlyContext("S1")).toBe(false);
    expect(onlyContext("S1, S2")).toBe(false);
    expect(onlyContext("S2, A1")).toBe(false);
  });
});

describe("a verdict worked out from a run's figures", () => {
  it("stands even where the requirement also has an output pattern", async () => {
    // From a real run: 'held' was printed, a check counted it, and the pattern ^held$ then failed the requirement
    // because the run's record shows each line with its time before it.
    const dir = await mkdtemp(path.join(os.tmpdir(), "request-"));
    await addRequirement(dir, { title: "Prints held", statement: "held is printed when the button goes down.", method: "simulate", expect: "^held$", from: "S1" });
    const { recordEvidence, linkEvidence } = await import("./canvas.js");
    const ev = await recordEvidence(dir, { kind: "simulate", level: "simulated", ok: true, summary: "run", command: "sim", actor: "agent", detail: {} }, "    1000 ms  held\n");
    const byRule = await linkEvidence(dir, { requirement: "R1", evidence: ev.id, verdict: "pass", note: "PASS lines matching /^held$/ count: measured 1, required 1", actor: "agent", byCheck: true });
    expect(byRule.link).toMatchObject({ verdict: "pass", by: "check" });
    // Without a computed verdict the pattern still decides, and here it does not match the timed line.
    const byPattern = await linkEvidence(dir, { requirement: "R1", evidence: ev.id, actor: "agent" });
    expect(byPattern.link.verdict).toBe("fail");
  });
});
