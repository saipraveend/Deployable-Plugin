import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { addRequirement, linkEvidence, recordEvidence, writeRequest } from "./canvas.js";
import { benchData, writeResultPage, writeSignals } from "./page.js";

describe("the workbench page", () => {
  it("shows the request, each requirement's source in the person's words, its result and what was not shown", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "page-"));
    await writeRequest(dir, { request: "Blink the LED twice a second, slowly, <fast>.", answers: [{ question: "Cycles or changes?", answer: "two full cycles" }], stated: ['S1 | "Blink the LED twice a second, slowly" | 2 Hz'] });
    await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\n");
    await addRequirement(dir, { title: "Blink", statement: "led0 has a period of 500 ms.", method: "simulate", from: "S1, A1" });
    await addRequirement(dir, { title: "Brightness", statement: "The LED is clearly visible.", method: "manual", from: "S1" });
    const ev = await recordEvidence(dir, { kind: "simulate", level: "simulated", ok: true, summary: "run", command: "sim", actor: "agent", detail: {} }, "out");
    await linkEvidence(dir, { requirement: "R1", evidence: ev.id, verdict: "pass", note: "PASS pin led0 period_ms: measured 500", checks: [{ text: "PASS pin led0 period_ms: measured 500", pass: true }], actor: "agent", byCheck: true });
    await writeSignals(dir, { evidence: ev.id, run: { seconds: 1, pins: [{ name: "led0", ms: 0, level: 1 }, { name: "led0", ms: 250, level: 0 }], inputs: [], lines: [{ ms: 10, text: "count 0 </script>" }] }, board: { pins: [{ name: "led0", also: [], port: "gpio0", device: "gpio_emul", pin: 0, activeLow: false }, { name: "led1", also: [], port: "gpio0", device: "gpio_emul", pin: 1, activeLow: false }], buses: [] }, checks: [] });
    const r = await writeResultPage(dir, "blinky", true);
    expect(r.summary).toBe("1 of 2 requirements passed; 0 shown on real hardware.");
    expect(r.title).toBe("blinky workbench");
    const html = await readFile(r.path, "utf8");
    // A complete document, as a page host (an artifact) requires.
    expect(html.startsWith("<!DOCTYPE html>\n<html lang=\"en\">")).toBe(true);
    expect(html).toContain("<title>blinky workbench</title>\n<meta name=\"claude:search\"");
    expect(html).toContain("</body>\n</html>");
    expect(html).not.toMatch(/<script src=/);
    expect(html).toContain("<h1>1 of 2 requirements passed</h1>");
    expect(html).toContain("Blink the LED twice a second, slowly, &lt;fast&gt;.");
    // The source keeps the person's commas: it is built from S and A numbers, not by splitting text.
    expect(html).toContain("From your words “Blink the LED twice a second, slowly” and your answer “two full cycles”");
    expect(html).toContain("Shown by E1, emulated run in a simulated run, not on hardware. Decided by a rule from the run&#39;s own figures.");
    expect(html).toContain('<li class="ok">pin led0 period_ms: measured 500</li>');
    expect(html).toContain("Only you can check this, at the board. Tell Claude what you see.");
    expect(html).toContain('<li class="done"><b>Requirements</b><small>2, held to your words</small></li>');
    // No board named or built for, so the two stages that belong to a real board are not shown.
    expect(html).not.toContain("<b>Board build</b>");
    expect(html).not.toContain("<b>On your board</b>");
    expect(html).toContain('<span class="tr" data-n="led0"></span>');
    expect(html).toContain('<div class="part led" data-n="led0" style="--c:#ff453a">');
    expect(html).not.toContain('data-n="led1"');
    // Printed text is data: a closing script tag in it cannot end the page's data block.
    expect(html).toContain("count 0 \\u003c/script>");
    expect(html).toContain('data-ext=".conf"');

    // Built for a real board, and the person says what they saw on it.
    const built = await recordEvidence(dir, { kind: "build", level: "host", ok: true, summary: "zephyr build succeeded", command: "zephyr build", actor: "agent", detail: { system: "zephyr", board: "nucleo_g431rb" } }, "ok");
    expect(built.id).toBe("E2");
    const withBoard = await readFile((await writeResultPage(dir, "blinky", true)).path, "utf8");
    expect(withBoard).toContain('<li class="done"><b>Board build</b><small>nucleo_g431rb, file ready</small></li>');
    expect(withBoard).toContain('<li class="now"><b>On your board</b><small>copy the file on, then say what you see</small></li>');
    await linkEvidence(dir, { requirement: "R2", verdict: "pass", note: "bright from across the room", actor: "user" });
    const afterWord = await readFile((await writeResultPage(dir, "blinky", true)).path, "utf8");
    expect(afterWord).toContain("<b>On your board</b><small>1 seen by you</small>");
    expect(afterWord).toContain("You checked this at the board: it works (“bright from across the room”).");
    // A person's word is not called a recording.
    expect(afterWord).not.toContain("by a recording");

    // A later board build that failed is shown as failed, not hidden behind the earlier success.
    await recordEvidence(dir, { kind: "build", level: "host", ok: false, summary: "zephyr build failed", command: "zephyr build", actor: "agent", detail: { system: "zephyr", board: "nucleo_g431rb" } }, "error: x");
    const failedBuild = await readFile((await writeResultPage(dir, "blinky", true)).path, "utf8");
    expect(failedBuild).toContain('<li class="bad"><b>Board build</b><small>nucleo_g431rb: failed</small></li>');

    const unchecked = await readFile((await writeResultPage(dir, "blinky", false)).path, "utf8");
    expect(unchecked).toContain("Not yet checked against your request");
    expect(unchecked).toContain('<li class="now"><b>Requirements</b><small>2, not yet checked</small></li>');
  });

  it("marks a failed check as failed even where its text has no FAIL in front, and shows the parts to come before a run", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "page-"));
    await writeRequest(dir, { request: "Blink the LED; print a count.", stated: ['S1 | "Blink the LED" | -', 'S2 | "print a count" | -'] });
    await addRequirement(dir, { title: "Count", statement: "A count is printed every second.", method: "simulate", from: "S2" });
    await addRequirement(dir, { title: "Blink", statement: "led0 and sw0 are used.", method: "simulate", from: "S1" });
    const before = await readFile((await writeResultPage(dir, "p", true)).path, "utf8");
    expect(before).toContain("<h1>2 requirements ready for your approval</h1>");
    expect(before).toContain('<div class="part led" data-n="led0"');
    expect(before).toContain('<div class="part btn" data-n="sw0"');
    expect(before).not.toContain('class="tally"');
    const ev = await recordEvidence(dir, { kind: "simulate", level: "simulated", ok: true, summary: "run", command: "sim", actor: "agent", detail: {} }, "out");
    // An older record: the checks only in the note, the failing one with no FAIL in front of it.
    await linkEvidence(dir, { requirement: "R1", evidence: ev.id, verdict: "fail", note: "lines matching /^count; x/ interval_ms: nothing to measure in this run", actor: "agent", byCheck: true });
    const html = await readFile((await writeResultPage(dir, "p", true)).path, "utf8");
    expect(html).toContain('<li class="bad">lines matching /^count; x/ interval_ms: nothing to measure in this run</li>');
    expect(html).toContain("<h1>1 of 2 requirements failing</h1>");
  });

  it("keeps a fast signal's whole run as average levels, and survives channel names with regex characters", () => {
    const pins = Array.from({ length: 1000 }, (_, i) => ({ name: "LED (PA5", ms: i * 5, level: ((i + 1) % 2) as 0 | 1 }));
    const d = benchData({ evidence: "E1", run: { seconds: 5, pins, inputs: [], lines: [] }, checks: [] }, "the red led (pa5 blinks");
    const x = d.x[0]!;
    expect(x.t).toBeUndefined();
    expect(x.b).toHaveLength(240);
    // A 50 % blink reads as half on in every slice, to the end of the run.
    expect(x.b!.every((v) => v >= 45 && v <= 55)).toBe(true);
    expect(x.c).toBe("#ff453a");
  });
});
