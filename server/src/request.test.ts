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
    await writeRequest(dir, { request: `  ${REQUEST}  `, answers: [{ question: "Which LED?", answer: "green" }, { question: "x", answer: " " }], stated: STATED });
    const r = await readRequest(dir);
    expect(r?.request).toBe(REQUEST);
    expect(r?.answers).toEqual([{ question: "Which LED?", answer: "green" }]);
    expect(r?.stated).toEqual(STATED);
    await expect(writeRequest(dir, { request: "   " })).rejects.toThrow(/empty/);
  });

  it("keeps each requirement's source, so the rules can hold the cards to the request", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "request-"));
    await addRequirement(dir, { title: "Blink", statement: "The green LED toggles with period BLINK_PERIOD_MS.", method: "simulate", from: "S1" });
    await addRequirement(dir, { title: "Watchdog", statement: "The watchdog resets the device after 2 s.", method: "manual", from: "own" });
    const reqs = await readRequirements(dir);
    expect(reqs.map((r) => r.from)).toEqual(["S1", "own"]);
    const stated = parseStated(STATED.map((s) => `STATED: ${s}`).join("\n"));
    const findings = checkRequirements({ request: REQUEST, stated, requirements: reqs, values: [{ name: "BLINK_PERIOD_MS", value: "500", unit: "ms", from: "S1" }] });
    expect(findings.map((f) => f.kind).sort()).toEqual(["figure-lost", "no-requirement"]);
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
