import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { addRequirement, linkEvidence, recordEvidence, writeRequest } from "./canvas.js";
import { writeResultPage, writeSignals } from "./page.js";

describe("the result page", () => {
  it("shows the request, each requirement's source in the person's words, its result and what was not shown", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "page-"));
    await writeRequest(dir, { request: "Blink the LED twice a second <fast>.", answers: [{ question: "Cycles or changes?", answer: "two full cycles" }], stated: ['S1 | "Blink the LED twice a second" | 2 Hz'] });
    await addRequirement(dir, { title: "Blink", statement: "led0 has a period of 500 ms.", method: "simulate", from: "S1, A1" });
    await addRequirement(dir, { title: "Brightness", statement: "The LED is clearly visible.", method: "manual", from: "S1" });
    const ev = await recordEvidence(dir, { kind: "simulate", level: "simulated", ok: true, summary: "run", command: "sim", actor: "agent", detail: {} }, "out");
    await linkEvidence(dir, { requirement: "R1", evidence: ev.id, verdict: "pass", note: "PASS pin led0 period_ms: measured 500", actor: "agent", byCheck: true });
    await writeSignals(dir, { evidence: ev.id, run: { seconds: 1, pins: [{ name: "led0", ms: 0, level: 1 }, { name: "led0", ms: 250, level: 0 }], inputs: [], lines: [] }, board: { pins: [{ name: "led0", also: [], port: "gpio0", device: "gpio_emul", pin: 0, activeLow: false }, { name: "led1", also: [], port: "gpio0", device: "gpio_emul", pin: 1, activeLow: false }], buses: [] }, checks: [] });
    const r = await writeResultPage(dir, "blinky", true);
    expect(r.summary).toBe("1 of 2 requirements passed; 0 shown on real hardware.");
    const html = await readFile(r.path, "utf8");
    expect(html).toContain("Blink the LED twice a second &lt;fast&gt;.");
    expect(html).toContain("From your words &quot;Blink the LED twice a second&quot;; your answer &quot;two full cycles&quot;");
    expect(html).toContain("Shown by E1 (emulated run), simulated, not on hardware. Decided by a rule.");
    expect(html).toContain("No run has shown this yet.");
    expect(html).toContain(">Not shown<");
    expect(html).toContain("<svg");
    expect(html).toContain("<b>led0</b>");
    expect(html).not.toContain("<b>led1</b>");
    expect(html).toContain('<span class="step done">✓ Requirements checked</span>');
    expect(html).toContain('<span class="step ">○ Shown on real hardware</span>');
    expect(html).toContain('data-kind="led" data-name="led0" data-colour="red"');
    expect(await readFile((await writeResultPage(dir, "blinky", false)).path, "utf8")).toContain('<span class="step ">○ Requirements checked</span>');
  });
});
