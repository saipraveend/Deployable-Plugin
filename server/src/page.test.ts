import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { addRequirement, linkEvidence, recordEvidence, writeRequest } from "./canvas.js";
import { writeResultPage, writeSignals } from "./page.js";

describe("the workbench page", () => {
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
    expect(html).toContain("<title>blinky workbench</title>");
    expect(html).toContain('<div class="headline">1 of 2 requirements passed</div>');
    expect(html).toContain("Blink the LED twice a second &lt;fast&gt;.");
    expect(html).toContain("From your words &quot;Blink the LED twice a second&quot;; your answer &quot;two full cycles&quot;");
    expect(html).toContain("Shown by E1 (emulated run), simulated, not on hardware. Decided by a rule.");
    expect(html).toContain('<li class="ok">pin led0 period_ms: measured 500</li>');
    expect(html).toContain("No run has shown this yet.");
    // The stages: what is done is marked done, and nothing claims the real board.
    expect(html).toContain('<li class="done"><span class="dot">✓</span><b>Requirements</b><small>2, held to your words</small></li>');
    // No board has been built for, so the two stages that belong to a real board are not shown.
    expect(html).not.toContain("<b>Board build</b>");
    expect(html).not.toContain("<b>On your board</b>");
    expect(html).toContain('<span class="wire" data-wire="led0"></span>');
    expect(html).toContain('data-kind="led" data-name="led0" data-colour="red"');
    // Built for a real board, and the person says what they saw on it.
    const built = await recordEvidence(dir, { kind: "build", level: "host", ok: true, summary: "zephyr build succeeded", command: "zephyr build", actor: "agent", detail: { system: "zephyr", board: "nucleo_g431rb" } }, "ok");
    expect(built.id).toBe("E2");
    const withBoard = await readFile((await writeResultPage(dir, "blinky", true)).path, "utf8");
    expect(withBoard).toContain('<li class="done"><span class="dot">✓</span><b>Board build</b><small>nucleo_g431rb, file ready</small></li>');
    expect(withBoard).toContain('<li class="now"><span class="dot"></span><b>On your board</b><small>copy the file on, then say what you see</small></li>');
    await linkEvidence(dir, { requirement: "R1", verdict: "pass", note: "LED blinks about twice a second", actor: "user" });
    const afterWord = await readFile((await writeResultPage(dir, "blinky", true)).path, "utf8");
    expect(afterWord).toContain("<b>On your board</b><small>1 seen by you</small>");
    expect(afterWord).toContain("On the board, you said: it works (LED blinks about twice a second)");
    expect(html).not.toContain('data-name="led1"');
    expect(html).toContain("<svg");
    const unchecked = await readFile((await writeResultPage(dir, "blinky", false)).path, "utf8");
    expect(unchecked).toContain("Not yet checked against your request");
    expect(unchecked).toContain('<li class="now"><span class="dot"></span><b>Requirements</b><small>2, not yet checked</small></li>');
  });
});
