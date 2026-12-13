import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { addRequirement, linkEvidence, recordEvidence, writeRequest } from "./canvas.js";
import { benchData, readSignals, slimRun, tidyPaths, writeResultPage, writeSignals } from "./page.js";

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
    expect(html).toContain("Shown by E1, a simulated run on pretend pins, not on hardware. Decided by a rule from the run&#39;s own figures.");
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

  it("shows command output without the person's own folder names, which a shared page would give away", () => {
    const out = "Generating files from /Users/sam/work/blink/build/zephyr/zephyr.elf for board: nucleo_g431rb\n/Users/sam/zephyrproject/zephyr/drivers/gpio.c:12: warning";
    expect(tidyPaths(out, "/Users/sam/work/blink", "/Users/sam")).toBe("Generating files from ./build/zephyr/zephyr.elf for board: nucleo_g431rb\n~/zephyrproject/zephyr/drivers/gpio.c:12: warning");
    expect(tidyPaths("no paths here", "/", "/")).toBe("no paths here");
  });
  it("keeps a pin with a hundred thousand changes small on disk, drawn and played as before", async () => {
    // 5 s of a 10 kHz software PWM whose duty climbs from 1 to 99 %, stamped to the microsecond as the recorder
    // stamps (a million changes), then a steady second pin and a button.
    const pins: { name: string; ms: number; level: 0 | 1 }[] = [];
    for (let i = 0; i < 50_000; i++) {
      const high = 1 + Math.floor((98 * i) / 50_000);
      pins.push({ name: "led0", ms: (i * 100) / 1000, level: 1 });
      pins.push({ name: "led0", ms: (i * 100 + high) / 1000, level: 0 });
    }
    pins.push({ name: "led1", ms: 0, level: 1 }, { name: "led1", ms: 2500, level: 0 });
    const run = { seconds: 5, pins, inputs: [{ name: "sw0", ms: 0, level: 0 as const }, { name: "sw0", ms: 1000, level: 1 as const }, { name: "sw0", ms: 1100, level: 0 as const }], lines: [] };
    const raw = benchData({ evidence: "E1", run, checks: [] }, "");
    const slim = slimRun(run);
    expect(slim.pins.length).toBeLessThan(15_000);
    expect(pins.length).toBeGreaterThan(100_000);
    expect(slim.pins.filter((p) => p.name === "led1")).toEqual(pins.filter((p) => p.name === "led1"));
    expect(slim.inputs).toBe(run.inputs);
    const kept = benchData({ evidence: "E1", run: slim, checks: [] }, "");
    expect(kept.x.map((x) => x.n)).toEqual(raw.x.map((x) => x.n));
    const [a, b] = [raw.x[0]!.b!, kept.x[0]!.b!];
    expect(b).toHaveLength(a.length);
    a.forEach((v, i) => expect(Math.abs(v - b[i]!), `band ${i}: ${v} vs ${b[i]}`).toBeLessThanOrEqual(1));
    expect(kept.x[1]).toEqual(raw.x[1]);
    expect(kept.x[2]).toEqual(raw.x[2]);
    // A pin configured low and then set high at boot, both at 0 ms, starts high.
    expect(benchData({ evidence: "E1", run: { seconds: 1, pins: [{ name: "led0", ms: 0, level: 0 }, { name: "led0", ms: 0, level: 1 }, { name: "led0", ms: 500, level: 0 }], inputs: [], lines: [] }, checks: [] }, "").x[0]).toMatchObject({ v0: 1, t: [500] });
    // A pin that starts low, with a pulse in the very first slice, still starts low.
    const late = slimRun({ seconds: 1, pins: Array.from({ length: 40_002 }, (_, i) => ({ name: "led0", ms: 0.001 + i * 0.02, level: (i % 2 ? 0 : 1) as 0 | 1 })), inputs: [], lines: [] });
    expect(benchData({ evidence: "E1", run: late, checks: [] }, "").x[0]!.b![0]).toBeGreaterThan(40);
    const dir = await mkdtemp(path.join(os.tmpdir(), "page-slim-"));
    await writeSignals(dir, { evidence: "E1", run, checks: [] });
    expect((await readFile(path.join(dir, ".deployable", "signals.json"), "utf8")).length).toBeLessThan(0.2 * JSON.stringify(run).length);
    expect((await readSignals(dir))!.run.pins.length).toBe(slim.pins.length);
  });
  it("shows what a register trace found on the chip, never as a run on the board, and quotes as the person wrote them", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "page-chip-"));
    await writeRequest(dir, { request: 'Print "pressed" each time I press the button.', stated: ['S1 | "Print \\"pressed\\" each time I press the button" | -'] });
    await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\n");
    await addRequirement(dir, { title: "Press", statement: "Each press of sw0 prints pressed.", method: "simulate", from: "S1" });
    const account = "ON THE CHIP (register trace: the image built for nucleo_g431rb, run on a bare processor core for 0.2 s; this is not a run on the board):\nThe image wrote registers of: RCC, GPIOA, EXTI.\nInterrupts it enabled: EXTI15_10.";
    await recordEvidence(dir, { kind: "trace", level: "traced", ok: true, summary: "register trace", command: "trace", actor: "agent", detail: {} }, account);
    const html = await readFile((await writeResultPage(dir, "chip", true)).path, "utf8");
    expect(html).toContain("<h2>On the chip</h2>");
    expect(html).toContain("Register trace: the image built for nucleo_g431rb, run on a bare processor core for 0.2 s; this is not a run on the board (E1).");
    expect(html).toContain("<li>Interrupts it enabled: EXTI15_10.</li>");
    expect(html).toContain("your words “Print &quot;pressed&quot; each time I press the button”");
    expect(html).not.toContain("\\&quot;");
  });
});
