import { appendFile, mkdir, mkdtemp, readFile, readlink, lstat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { addRequirement, canvasState, linkEvidence, recordEvidence, writeReport, writeRequest } from "./canvas.js";
import { axisTicks, benchData, hideSecrets, isEmulatedBoard, readSignals, slimRun, tidyPaths, sayCheck, writeResultPage, writeSignals } from "./page.js";
import { renderSharePage } from "./share.js";
import { writeTarget } from "./target.js";

// Whether Zephyr, and with it the boards' everyday names, is on this computer changes nothing here.
vi.mock(import("./build.js"), async (real) => ({ ...(await real()), boardFullName: () => undefined }));

describe("the workbench page", () => {
  it("shows the request, each requirement's source in the person's words, its result and what was not shown", async () => {
    const dir = path.join(await mkdtemp(path.join(os.tmpdir(), "page-")), "blinky");
    await mkdir(dir);
    await writeRequest(dir, { request: "Blink the LED twice a second, slowly, <fast>.", answers: [{ question: "Cycles or changes?", answer: "two full cycles" }], stated: ['S1 | "Blink the LED twice a second, slowly" | 2 Hz'] });
    await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\n");
    await addRequirement(dir, { title: "Blink", statement: "led0 has a period of 500 ms.", method: "simulate", from: "S1, A1" });
    await addRequirement(dir, { title: "Brightness", statement: "The LED is clearly visible.", method: "manual", from: "S1" });
    const ev = await recordEvidence(dir, { kind: "simulate", level: "simulated", ok: true, summary: "run", command: "sim", actor: "agent", detail: {} }, "out");
    await linkEvidence(dir, { requirement: "R1", evidence: ev.id, verdict: "pass", note: "PASS pin led0 period_ms: measured 500", checks: [{ text: "PASS pin led0 period_ms: measured 500", pass: true }], actor: "agent", byCheck: true });
    await writeSignals(dir, { evidence: ev.id, run: { seconds: 1, pins: [{ name: "led0", ms: 0, level: 1 }, { name: "led0", ms: 250, level: 0 }], inputs: [], lines: [{ ms: 10, text: "count 0 </script>" }] }, board: { pins: [{ name: "led0", also: [], port: "gpio0", device: "gpio_emul", pin: 0, activeLow: false }, { name: "led1", also: [], port: "gpio0", device: "gpio_emul", pin: 1, activeLow: false }], buses: [] }, checks: [] });
    // The page is named after the folder, however the caller spelled the project.
    const r = await writeResultPage(dir, "fw/blinky", true);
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
    // No board is named yet, so the hand check says what it takes and does not send the person to a board.
    expect(html).toContain("Only you can check this, on a real board. Tell Claude which board you have to get a firmware file for it.");
    expect(html).toContain('<li class="done"><b>Requirements</b><small>2, held to your words</small></li>');
    // No board named or built for, so the two stages that belong to a real board are not shown.
    expect(html).not.toContain("<b>Board build</b>");
    expect(html).not.toContain("<b>On your board</b>");
    expect(html).toContain('<span class="tr" data-n="led0"></span>');
    expect(html).toContain('<div class="part led" data-n="led0" style="--c:#ff453a">');
    expect(html).not.toContain('data-n="led1"');
    // Printed text is data: a closing script tag in it cannot end the page's data block.
    expect(html).toContain("count 0 \\u003c/script\\u003e");
    expect(html).toContain('data-ext=".conf"');

    // Built for a real board, and the person says what they saw on it.
    const built = await recordEvidence(dir, { kind: "build", level: "host", ok: true, summary: "zephyr build succeeded", command: "zephyr build", actor: "agent", detail: { system: "zephyr", board: "nucleo_g431rb" } }, "ok");
    expect(built.id).toBe("E2");
    let withBoard = await readFile((await writeResultPage(dir, "blinky", true)).path, "utf8");
    // "File ready" is said only when there is a file to copy.
    expect(withBoard).toContain('<li class="done"><b>Board build</b><small>nucleo_g431rb, built</small></li>');
    expect(withBoard).toContain("<b>On your board</b><small>program it, then say what you see</small>");
    await mkdir(path.join(dir, "build", "zephyr"), { recursive: true });
    await writeFile(path.join(dir, "build", "zephyr", "zephyr.hex"), ":00000001FF\n");
    withBoard = await readFile((await writeResultPage(dir, "blinky", true)).path, "utf8");
    expect(withBoard).toContain('<li class="done"><b>Board build</b><small>nucleo_g431rb, file ready</small></li>');
    // The drawn chip carries the board's name.
    expect(withBoard).toContain('<div class="chip"><b>nucleo_g431rb</b><small>simulated</small></div>');
    expect(withBoard).toContain('<li class="now"><b>On your board</b><small>load it, then say what you see</small></li>');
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

/** A project folder with a request, one requirement and a main file; `name` is the folder's own name. */
async function project(name = "proj"): Promise<string> {
  const dir = path.join(await mkdtemp(path.join(os.tmpdir(), "page-")), name);
  await mkdir(path.join(dir, "src"), { recursive: true });
  await writeRequest(dir, { request: "Blink the LED.", stated: ['S1 | "Blink the LED" | -'] });
  await addRequirement(dir, { title: "Blink", statement: "led0 blinks.", method: "simulate", from: "S1" });
  await writeFile(path.join(dir, "src", "main.c"), "int main(void) { return 0; }\n");
  return dir;
}
const sim = { kind: "simulate" as const, level: "simulated" as const, ok: true, summary: "native_sim: 1 s", command: "sim", actor: "agent" as const, detail: { engine: "native_sim" } };
const pageOf = async (dir: string, facts?: Parameters<typeof writeResultPage>[3]) => readFile((await writeResultPage(dir, "p", true, facts)).path, "utf8");
const plant = async (dir: string, signals: unknown) => { await mkdir(path.join(dir, ".deployable"), { recursive: true }); await writeFile(path.join(dir, ".deployable", "signals.json"), typeof signals === "string" ? signals : JSON.stringify(signals)); };
const goodRun = { seconds: 1, pins: [{ name: "led0", ms: 0, level: 1 }, { name: "led0", ms: 500, level: 0 }], inputs: [], lines: [{ ms: 10, text: "hello" }] };

describe("a signals file that came with the folder", () => {
  it("is not used at all unless every part of it has the shape Deployable writes, so nothing in it reaches the page as HTML", async () => {
    const dir = await project();
    const ev = await recordEvidence(dir, sim, "out");
    await plant(dir, { evidence: ev.id, run: { seconds: "<img src=x onerror=alert(1)>", pins: [{ name: "<svg onload=alert(1)>", ms: 0, level: 1 }], inputs: [], lines: [] }, checks: [{ text: "PASS planted", pass: true }] });
    expect(await readSignals(dir)).toBeUndefined();
    const html = await pageOf(dir);
    expect(html).not.toMatch(/<img src=x|<svg onload/);
    expect(html).not.toContain("checks measured");
    expect(html).not.toContain('id="run"');
    expect(html).not.toContain("PASS planted");
    // The run itself is in the ledger, so the stage still says it ran.
    expect(html).toContain('<li class="done"><b>Run</b><small>on pretend pins</small></li>');

    const bad: unknown[] = [
      { evidence: "E1; x", run: goodRun, checks: [] },
      { evidence: "E1", run: { ...goodRun, seconds: 0 }, checks: [] },
      { evidence: "E1", run: { ...goodRun, seconds: -1 }, checks: [] },
      { evidence: "E1", run: { ...goodRun, seconds: null }, checks: [] },
      { evidence: "E1", run: { ...goodRun, seconds: "5" }, checks: [] },
      { evidence: "E1", run: { ...goodRun, seconds: 1e9 }, checks: [] },
      { evidence: "E1", run: { ...goodRun, pins: [{ name: "led0", ms: "0", level: 1 }] }, checks: [] },
      { evidence: "E1", run: { ...goodRun, pins: [{ name: "led0", ms: 0, level: 2 }] }, checks: [] },
      { evidence: "E1", run: { ...goodRun, pins: [{ name: "x".repeat(65), ms: 0, level: 1 }] }, checks: [] },
      { evidence: "E1", run: { ...goodRun, pins: "none" }, checks: [] },
      { evidence: "E1", run: { ...goodRun, lines: [{ text: 5 }] }, checks: [] },
      { evidence: "E1", run: { ...goodRun, pwm: [{ name: "pwm_led0", ms: 0, periodUs: "x", pulseUs: 1 }] }, checks: [] },
      { evidence: "E1", run: goodRun, checks: [{ text: "PASS", pass: "yes" }] },
      { evidence: "E1", run: goodRun, checks: [], board: { pins: [{ name: 7 }] } },
      { evidence: "E1", run: goodRun },
      [],
      null,
    ];
    for (const b of bad) {
      await plant(dir, b);
      expect(await readSignals(dir), JSON.stringify(b).slice(0, 80)).toBeUndefined();
    }
    // Figures JSON cannot hold as numbers, written as a file can write them.
    for (const text of ['{"evidence":"E1","run":{"seconds":NaN,"pins":[],"inputs":[],"lines":[]},"checks":[]}', '{"evidence":"E1","run":{"seconds":1e999,"pins":[],"inputs":[],"lines":[]},"checks":[]}', "not json"]) {
      await plant(dir, text);
      expect(await readSignals(dir)).toBeUndefined();
    }
    await plant(dir, { evidence: ev.id, run: goodRun, checks: [] });
    expect((await readSignals(dir))?.run.seconds).toBe(1);
  });

  it("draws the idle bench when the run it names is not in this computer's ledger", async () => {
    const dir = await project();
    await plant(dir, { evidence: "E99", run: { ...goodRun, seconds: 5 }, checks: [{ text: "PASS pin led0 period_ms: measured 500", pass: true }] });
    expect(await readSignals(dir)).toBeDefined();
    const html = await pageOf(dir);
    expect(html).not.toContain('id="run"');
    expect(html).not.toContain("checks measured");
    expect(html).toContain("waiting for a run");
    // A build is not a run either: the bench plays only a simulated run or a recording.
    const build = await recordEvidence(dir, { kind: "build", level: "host", ok: true, summary: "built", command: "b", actor: "agent", detail: {} }, "ok");
    await plant(dir, { evidence: build.id, run: goodRun, checks: [] });
    expect(await pageOf(dir)).not.toContain('id="run"');
  });

  it("is not read through a link, and the page and the signals file replace a link left at their names", async () => {
    const dir = await project();
    const outside = path.join(path.dirname(dir), "outside");
    await mkdir(outside);
    const ev = await recordEvidence(dir, sim, "out");
    await writeFile(path.join(outside, "signals.json"), JSON.stringify({ evidence: ev.id, run: goodRun, checks: [] }));
    await writeFile(path.join(outside, "victim.html"), "untouched");
    await writeFile(path.join(outside, "secret.c"), "const char *k = \"TOP-SECRET-OUTSIDE\";\n");
    await symlink(path.join(outside, "signals.json"), path.join(dir, ".deployable", "signals.json"));
    await symlink(path.join(outside, "victim.html"), path.join(dir, ".deployable", "result.html"));
    await symlink(path.join(outside, "secret.c"), path.join(dir, "src", "extra.c"));
    await symlink(outside, path.join(dir, "include"));
    expect(await readSignals(dir)).toBeUndefined();
    const r = await writeResultPage(dir, "p", true);
    expect(await readFile(path.join(outside, "victim.html"), "utf8")).toBe("untouched");
    expect((await lstat(r.path)).isFile()).toBe(true);
    const html = await readFile(r.path, "utf8");
    expect(html).not.toContain("TOP-SECRET-OUTSIDE");
    expect(html).not.toContain("extra.c");
    expect(html).toContain("main.c");
    // Writing the run replaces the link; the file it pointed at is as it was.
    const before = await readFile(path.join(outside, "signals.json"), "utf8");
    await writeSignals(dir, { evidence: ev.id, run: { ...goodRun, seconds: 2 } as never, checks: [] });
    expect(await readFile(path.join(outside, "signals.json"), "utf8")).toBe(before);
    expect((await lstat(path.join(dir, ".deployable", "signals.json"))).isFile()).toBe(true);
    expect((await readSignals(dir))?.run.seconds).toBe(2);

    // A .deployable that is itself a link is refused: nothing is written where it leads.
    const linked = path.join(path.dirname(dir), "linked");
    const elsewhere = path.join(path.dirname(dir), "elsewhere");
    await mkdir(linked);
    await mkdir(elsewhere);
    await symlink(elsewhere, path.join(linked, ".deployable"));
    await expect(writeSignals(linked, { evidence: "E1", run: goodRun as never, checks: [] })).rejects.toThrow();
    await expect(writeResultPage(linked, "p", true)).rejects.toThrow();
    expect(await readlink(path.join(linked, ".deployable"))).toBe(elsewhere);
    await expect(lstat(path.join(elsewhere, "signals.json"))).rejects.toThrow();
    await expect(lstat(path.join(elsewhere, "result.html"))).rejects.toThrow();
  });
});

describe("a run whose length is nothing to step by", () => {
  it("never yields more axis marks than fit, whatever the length", () => {
    for (const T of [0, NaN, Infinity, -5, 1e-9, 1e-320, 5000, 1e306]) expect(axisTicks(T, 600).length, String(T)).toBeLessThanOrEqual(60);
    expect(axisTicks(5000, 600)).toEqual([0, 1000, 2000, 3000, 4000, 5000]);
    expect(axisTicks(0, 600)).toEqual([]);
    expect(axisTicks(NaN, 600)).toEqual([]);
    expect(axisTicks(1000, NaN).length).toBeGreaterThan(0);
  });
  it("is given to the page as a small positive length", () => {
    for (const seconds of [0, -3, NaN, Infinity, null, "5", undefined]) {
      const d = benchData({ evidence: "E1", run: { seconds: seconds as never, pins: [{ name: "led0", ms: 0, level: 1 }, { name: "led0", ms: 5, level: 0 }], inputs: [], lines: [] }, checks: [] }, "");
      expect(d.s, String(seconds)).toBeGreaterThan(0);
      expect(Number.isFinite(d.s)).toBe(true);
    }
    expect(benchData({ evidence: "E1", run: { seconds: 1e306, pins: [], inputs: [], lines: [] }, checks: [] }, "").s).toBeLessThanOrEqual(1e9);
    // A fast pin of such a run is still reduced without an endless loop.
    const pins = Array.from({ length: 30_000 }, (_, i) => ({ name: "led0", ms: i, level: (i % 2) as 0 | 1 }));
    expect(slimRun({ seconds: NaN, pins, inputs: [], lines: [] }).pins.length).toBeLessThan(30_000);
  });
  it("is guarded in the page's own script too, which runs the same marks the tests run", async () => {
    const dir = await project();
    const ev = await recordEvidence(dir, sim, "out");
    await writeSignals(dir, { evidence: ev.id, run: goodRun as never, checks: [] });
    const html = await pageOf(dir);
    expect(html).toContain("if(!(T>=1)||!isFinite(T))T=1;");
    expect(html).toContain("function axisTicks(T,W){if(!(T>0)||!isFinite(T))return[];");
    expect(html).not.toMatch(/for\(let ms=0;ms<=T/);
  });
});

describe("what a published page must not carry", () => {
  it("leaves out files named like secrets and hides the values of settings named like passwords, keys or tokens", async () => {
    const dir = await project();
    await writeFile(path.join(dir, "prj.conf"), 'CONFIG_GPIO=y\nCONFIG_WIFI_CREDENTIALS_STATIC_PASSWORD="hunter2"\nCONFIG_NET_SECRET_ENABLED=y\nCONFIG_MQTT_PORT=1883\n');
    await writeFile(path.join(dir, "src", "secrets.h"), '#define WIFI_PSK "in-the-secret-file"\n');
    await writeFile(path.join(dir, "src", "main.c"), '#define MQTT_PASSWORD "pw123"\n#define LED_PIN 13\n#define KEY_UP 0x52\nstatic const uint8_t aes_key[4] = { 0xDE, 0xAD,\n  0xBE, 0xEF };\nstruct cfg c = { .password = "letmein", .port = 8883 };\nint main(void) { const char *api_token = "tok-9f8e"; token = next(p); if (token == NULL) return 1; return 0; }\n');
    const html = await pageOf(dir);
    for (const secret of ["hunter2", "pw123", "in-the-secret-file", "0xDE", "0xBE", "letmein", "tok-9f8e"]) expect(html, secret).not.toContain(secret);
    expect(html).not.toContain("secrets.h");
    expect(html).toContain('CONFIG_WIFI_CREDENTIALS_STATIC_PASSWORD=&quot;(hidden)&quot;');
    expect(html).toContain("#define MQTT_PASSWORD &quot;(hidden)&quot;");
    // What is no secret stays as written.
    for (const kept of ["CONFIG_NET_SECRET_ENABLED=y", "CONFIG_MQTT_PORT=1883", "#define LED_PIN 13", "#define KEY_UP 0x52", ".port = 8883", "token = next(p)", "token == NULL", ">src/main.c<"]) expect(html, kept).toContain(kept);
    expect(html).toContain("Values of settings named like passwords, keys or tokens are shown as “(hidden)” (5 values here), and files named like secrets are left out (1 file here). The files on disk are unchanged.");
    expect(await readFile(path.join(dir, "prj.conf"), "utf8")).toContain("hunter2");
  });
  it("hides a secret's value that a failed build quoted, in every summary, error line and log end it shows, and in the report", async () => {
    const dir = await project();
    // Kconfig's own words for a settings line it refuses, and a compiler's echo of a define: each quotes the value.
    const quoted = [
      `./prj.conf:3: warning: attempt to assign the value '"hunter2secret"' to the undefined symbol WIFI_PSK_X`,
      `./prj.conf:4: warning: attempt to assign the value '"pw-9f8e"' to the undefined symbol MQTT_PASSWORD_X`,
      `./prj.conf:5: warning: attempt to assign the value '"it's-a-key"' to the undefined symbol API_KEY_X`,
      `warning: CLOUD_TOKEN (defined at Kconfig:3) was assigned the value 'tok-12345' but got the value ''`,
      `cc -DAUTH_TOKEN="tok-abcdef" -DLED_GPIO=13 -c main.c`,
      `./prj.conf:6: warning: attempt to assign the value 'y' to the undefined symbol GPIOO`,
    ];
    const secrets = ["hunter2secret", "pw-9f8e", "it's-a-key", "it&#39;s-a-key", "tok-12345", "tok-abcdef"];
    // As verify and build record a failure: the first error in the summary, the whole log kept beside it.
    await recordEvidence(dir, { kind: "simulate", level: "simulated", ok: false, summary: `native_sim: the code did not build for the simulated board: ${quoted[0]}`, command: "sim", actor: "agent", detail: { engine: "native_sim", stage: "build" } }, quoted.join("\n"));
    await recordEvidence(dir, { kind: "build", level: "host", ok: false, summary: `zephyr build failed: ${quoted[1]}; ${quoted[3]}`, command: "zephyr build", actor: "agent", detail: { system: "zephyr", board: "nucleo_g431rb" } }, `${quoted.join("\n")}\nerror: Aborting due to Kconfig warnings\n`);
    await recordEvidence(dir, { kind: "trace", level: "traced", ok: false, summary: `not traced (the board build failed: ${quoted[2]})`, command: "trace", actor: "agent", detail: {} }, quoted[2]!);
    const html = await pageOf(dir);
    for (const secret of secrets) expect(html, secret).not.toContain(secret);
    expect(html).toContain("attempt to assign the value &#39;(hidden)&#39; to the undefined symbol WIFI_PSK_X");
    expect(html).toContain("to the undefined symbol API_KEY_X");
    // A name that is no secret keeps its value: it is the fault the person has to see.
    expect(html).toContain("attempt to assign the value &#39;y&#39; to the undefined symbol GPIOO");
    expect(html).toContain("-DLED_GPIO=13");
    const report = (await writeReport(dir, "p")).markdown;
    for (const secret of secrets) expect(report, secret).not.toContain(secret);
    expect(report).toContain("to the undefined symbol WIFI_PSK_X");
    // Only what is shown is changed: the record keeps the build's own words.
    expect(await readFile(path.join(dir, ".deployable", "evidence", "E2.log"), "utf8")).toContain("hunter2secret");
  });
  it("hides by the kind of file", () => {
    expect(hideSecrets("wifi.yml", "wifi:\n  ssid: home\n  password: hunter2\n  api_key: 0123456789abcdef0123\n").text).toBe('wifi:\n  ssid: home\n  password: "(hidden)"\n  api_key: "(hidden)"\n');
    expect(hideSecrets("app.overlay", 'psk = "abc";\nstatus = "okay";').text).toBe('psk = "(hidden)";\nstatus = "okay";');
    expect(hideSecrets("src/main.c", "#define SECRET_A \\\n  \"part one\" \\\n  \"part two\"\nint x = 1;").text).toBe('#define SECRET_A "(hidden)"\nint x = 1;');
    expect(hideSecrets("src/main.c", "#define LOWPASS_ALPHA 0.2\nint passed = 3; bypass = 1;")).toEqual({ text: "#define LOWPASS_ALPHA 0.2\nint passed = 3; bypass = 1;", hidden: 0 });
    expect(hideSecrets("sdkconfig.defaults", "CONFIG_ESP_WIFI_PASSWORD=mypass\n").text).toBe('CONFIG_ESP_WIFI_PASSWORD="(hidden)"\n');
  });

  it("writes forward-slash Windows paths, and every spelling of the folder, without the account's name", () => {
    expect(tidyPaths("C:/Users/alice/proj/build", "C:\\Users\\alice\\proj", "C:\\Users\\alice")).toBe("./build");
    expect(tidyPaths("C:/Users/alice/.deployable/renode", "C:\\x", "C:\\Users\\alice")).toBe("~/.deployable/renode");
    expect(tidyPaths("C:\\Users\\alice\\proj\\src\\main.c and C:\\Users\\alice\\x", "C:\\Users\\alice\\proj", "C:\\Users\\alice")).toBe(".\\src\\main.c and ~\\x");
    // A longer name that only starts the same is another folder.
    expect(tidyPaths("/home/alice/x /home/al/y", "/work/p", "/home/al")).toBe("/home/alice/x ~/y");
  });
  it("shortens paths in every text of the record it shows, not only the build's last lines", async () => {
    const dir = await project();
    const home = os.homedir();
    expect(home.length).toBeGreaterThan(1);
    const ev = await recordEvidence(dir, { ...sim, summary: `ran with ${home}/.deployable/renode and ${dir}/build/zephyr/zephyr.exe` }, "out");
    await linkEvidence(dir, { requirement: "R1", evidence: ev.id, verdict: "pass", note: "x", checks: [{ text: `PASS read ${home}/tools/x`, pass: true }], actor: "agent", byCheck: true });
    await writeSignals(dir, { evidence: ev.id, run: { ...goodRun, lines: [{ ms: 5, text: `opened ${home}/data.bin` }] } as never, checks: [{ check: {} as never, pass: true, text: `PASS saw ${dir}/out.txt` }] });
    await recordEvidence(dir, { kind: "trace", level: "traced", ok: true, summary: "trace", command: "t", actor: "agent", detail: {} }, `ON THE CHIP (register trace):\nRead ${home}/packs/chip.svd.`);
    const html = await pageOf(dir);
    expect(html).not.toContain(home + "/");
    expect(html).not.toContain(dir);
    expect(html).toContain("~/.deployable/renode and ./build/zephyr/zephyr.exe");
    expect(html).toContain("PASS read ~/tools/x".replace("PASS ", ""));
    expect(html).toContain("opened ~/data.bin");
    expect(html).toContain("saw ./out.txt");
    expect(html).toContain("Read ~/packs/chip.svd.");
    const shared = renderSharePage("p", await canvasState(dir), new Date(0), dir);
    expect(shared).not.toContain(home + "/");
    expect(shared).toContain("~/.deployable/renode and ./build/zephyr/zephyr.exe");
  });

  it("shows no text that hides, reorders or escapes: marked where it was, and the run's data cannot end its block", async () => {
    const dir = await project();
    const rlo = "\u202E", tag = "\u{E0041}\u{E0042}", zw = "\u200B";
    await writeRequest(dir, { request: `Blink the LED${rlo} now.`, stated: [`S1 | "Blink the LED${rlo} now" | -`] });
    await addRequirement(dir, { title: `Evil${tag}`, statement: `led1 is on${zw}.`, method: "simulate", from: "S1" });
    await writeFile(path.join(dir, "src", "main.c"), `int main(void) { /* ${rlo} } */ return 0; }\n`);
    const ev = await recordEvidence(dir, { ...sim, summary: `run \x1b]0;title\x07 ok${rlo}` }, "out");
    await writeSignals(dir, { evidence: ev.id, run: { ...goodRun, pins: [{ name: `led${rlo}0`, ms: 0, level: 1 }], lines: [{ ms: 1, text: `a </script><script>alert(1)</script> <!-- ${rlo}${tag} \x1b[31mred` }] } as never, checks: [{ check: {} as never, pass: true, text: `PASS ok${tag}` }] });
    const html = await pageOf(dir);
    for (const c of [rlo, "\u{E0041}", zw, "\x1b", "\x07"]) expect(html.includes(c), `U+${c.codePointAt(0)!.toString(16)}`).toBe(false);
    expect(html).toContain("Blink the LED[1 hidden character removed] now.");
    // The source file shows the character as what it is, with a warning above the note.
    expect(html).toContain("/* ⟪U+202E⟫ } */");
    expect(html).toContain("src/main.c holds characters that draw nothing or change the order text is read in.");
    // The data block: one script element, ended only by the page.
    const block = /<script type="application\/json" id="run">([\s\S]*?)<\/script>/.exec(html)![1]!;
    expect(block).not.toMatch(/[<>&]/);
    expect(JSON.parse(block).l[0][1]).toBe("a </script><script>alert(1)</script> <!-- [3 hidden characters removed] red");
    expect(html.match(/<script/g)!.length).toBe(2);
    expect(html).toContain("unicode-bidi:isolate");
    const shared = renderSharePage(`t${rlo}`, await canvasState(dir), new Date(0));
    expect(shared.includes(rlo) || shared.includes("\x1b")).toBe(false);
    expect(shared).toContain("unicode-bidi:isolate");
  });
});

describe("records that were not made on this computer", () => {
  it("are marked in the log and said in one quiet line, and decide nothing on the page", async () => {
    const dir = await project();
    await recordEvidence(dir, sim, "out");
    const state0 = await canvasState(dir);
    // A line as another computer's Deployable would have written it: no signature of this one.
    await appendFile(path.join(dir, ".deployable", "evidence.jsonl"), JSON.stringify({ id: "E7", kind: "build", level: "host", ok: true, at: "2026-01-01T10:00:00.000Z", fingerprint: state0.fingerprint, summary: "zephyr build succeeded", command: "zephyr build", actor: "agent", detail: { system: "zephyr", board: "nucleo_g431rb" } }) + "\n");
    await plant(dir, { evidence: "E7", run: goodRun, checks: [] });
    const state = await canvasState(dir);
    expect(state.evidence.find((e) => e.id === "E7")?.foreign).toBe(true);
    const html = await pageOf(dir);
    expect(html).toContain('<li class="far"><span class="id">E7</span><b>build</b><span>zephyr build succeeded <em class="far">from another computer</em></span>');
    expect(html).toContain("1 record in this folder was not made on this computer and is not counted. Run verify again here.");
    // It is no board build and no run of this page.
    expect(html).not.toContain("<b>Board build</b>");
    expect(html).not.toContain('id="run"');
    expect(html).toContain('<li class="ok"><span class="id">E1</span>');
    const shared = renderSharePage("p", state, new Date(0));
    expect(shared).toContain("from another computer, not counted");
    expect(shared).toContain("1 record in this folder was not made on this computer and is not counted.");
    // Without such records the line is not there.
    const clean = await project();
    await recordEvidence(clean, sim, "out");
    expect(await pageOf(clean)).not.toContain("not made on this computer");
  });
});

describe("the page says what was really done", () => {
  it("says in one line that the chip trace was not made, with the reason", async () => {
    const dir = await project();
    await recordEvidence(dir, { kind: "trace", level: "traced", ok: false, summary: "register trace: not traced (no SVD for this chip: not found)", command: "trace nRF52840 build/zephyr/zephyr.elf", actor: "agent", detail: { part: "nRF52840" } }, "ON THE CHIP (register trace: the image built for nrf52840dk/nrf52840, run on a bare processor core; this is not a run on the board):\nNot traced: no SVD for this chip: not found, and not every source could be asked.");
    const html = await pageOf(dir);
    expect(html).toContain('<h2>On the chip</h2><div class="onchip"><p class="quiet">The image built for the board was not traced (E1): no SVD for this chip: not found, and not every source could be asked.</p></div>');
    // With no account kept, the reason is read from the record's own line.
    const other = await project();
    await recordEvidence(other, { kind: "trace", level: "traced", ok: false, summary: "register trace: not traced (Renode is not installed)", command: "trace", actor: "agent", detail: {} }, "");
    expect(await pageOf(other)).toContain("was not traced (E1): Renode is not installed.</p>");
  });

  it("has no board to copy a file onto when the board is an emulated one", async () => {
    expect(["qemu_cortex_m3", "native_sim", "native_sim/native/64", "qemu_x86"].every(isEmulatedBoard)).toBe(true);
    expect(["nucleo_g431rb", "nrf52840dk/nrf52840", "rpi_pico"].some(isEmulatedBoard)).toBe(false);
    const dir = await project();
    await writeTarget(dir, { board: "qemu_cortex_m3" });
    const ev = await recordEvidence(dir, sim, "out");
    await linkEvidence(dir, { requirement: "R1", evidence: ev.id, verdict: "pass", note: "x", actor: "agent", byCheck: true });
    await recordEvidence(dir, { kind: "build", level: "host", ok: true, summary: "zephyr build succeeded", command: "zephyr build", actor: "agent", detail: { system: "zephyr", board: "qemu_cortex_m3" } }, "ok");
    await mkdir(path.join(dir, "build", "zephyr"), { recursive: true });
    await writeFile(path.join(dir, "build", "zephyr", "zephyr.bin"), "x");
    const html = await pageOf(dir);
    expect(html).toContain('<li class="done"><b>Board build</b><small>qemu_cortex_m3, an emulated board</small></li>');
    expect(html).not.toContain("<b>On your board</b>");
    expect(html).not.toContain("file ready");
    expect(html).not.toMatch(/[Cc]opy the/);
    expect(html).not.toContain('class="next"');
  });

  it("shows a board build that this computer cannot make as that, and labels the chip with the planned board", async () => {
    const dir = await project();
    await writeTarget(dir, { board: "esp32s3_devkitc/esp32s3/procpu" });
    const ev = await recordEvidence(dir, sim, "out");
    await linkEvidence(dir, { requirement: "R1", evidence: ev.id, verdict: "pass", note: "x", actor: "agent", byCheck: true });
    await writeSignals(dir, { evidence: ev.id, run: goodRun as never, checks: [] });
    const pending = await pageOf(dir);
    expect(pending).toContain('<li class="wait"><b>Board build</b><small>esp32s3_devkitc/esp32s3/procpu, after the run</small></li>');
    expect(pending).toContain('<div class="chip"><b>esp32s3_devkitc/esp32s3/procpu</b><small>simulated</small></div>');
    const html = await pageOf(dir, { boardBuildBlocked: `No compiler for Xtensa chips is installed on this machine, so the program cannot be built for esp32s3_devkitc/esp32s3/procpu yet. This is not a fault in the program. To do it now run: bash ${os.homedir()}/x/install-zephyr.sh` });
    expect(html).toContain('<li class="na"><b>Board build</b><small>esp32s3_devkitc/esp32s3/procpu: not possible on this computer yet</small></li>');
    expect(html).toContain("<b>On your board</b><small>after a build on a computer that can make it</small>");
    expect(html).toContain('<p class="next"><b>Next</b> · No compiler for Xtensa chips is installed on this machine, so the program cannot be built for esp32s3_devkitc/esp32s3/procpu yet. Nothing in the code needs changing for it.</p>');
    expect(html).not.toContain("install-zephyr.sh");
    // Once it has been built for, the reason no longer applies.
    await recordEvidence(dir, { kind: "build", level: "host", ok: true, summary: "zephyr build succeeded", command: "zephyr build", actor: "agent", detail: { system: "zephyr", board: "esp32s3_devkitc/esp32s3/procpu" } }, "ok");
    expect(await pageOf(dir, { boardBuildBlocked: "No compiler." })).not.toContain("not possible on this computer");
  });

  it("calls an emulated run of bare-metal code what it is, and draws no pretend pins for it", async () => {
    const dir = await project();
    await addRequirement(dir, { title: "Count", statement: "A count is printed.", method: "simulate", from: "S1" });
    await recordEvidence(dir, { kind: "build", level: "host", ok: true, summary: "make build succeeded", command: "make build", actor: "agent", detail: { system: "make" } }, "ok");
    const ev = await recordEvidence(dir, { kind: "simulate", level: "simulated", ok: true, summary: "qemu olimex-stm32-h405: ran 5 s", command: "qemu olimex-stm32-h405 build/app.elf", actor: "agent", detail: { engine: "qemu", machine: "olimex-stm32-h405", firmware: "build/app.elf", seconds: 5 } }, "count 1\ncount 2\ncount <3>\n");
    await linkEvidence(dir, { requirement: "R2", evidence: ev.id, verdict: "pass", note: "prints", actor: "agent" });
    const html = await pageOf(dir);
    expect(html).toContain("Shown by E2, an emulated run of the program on QEMU (olimex-stm32-h405), not on hardware.");
    expect(html).toContain("Shown in an emulated run on QEMU (olimex-stm32-h405), not on real hardware.");
    expect(html).toContain('<li class="done"><b>Run</b><small>emulated on QEMU (olimex-stm32-h405)</small></li>');
    expect(html).toContain("QEMU (olimex-stm32-h405) · an emulated chip, not hardware");
    expect(html).toContain("count 1\ncount 2\ncount &lt;3&gt;</pre>");
    for (const wrong of ["pretend pins", "native_sim", "waiting for a run", "not run", 'class="part']) expect(html, wrong).not.toContain(wrong);
    expect(html).not.toContain("Name your board");
  });

  it("draws a PWM LED in the board LED's colour when its label names one", () => {
    const board = { pins: [{ name: "led0", also: [], label: "Green LED", port: "gpio0", device: "gpio_emul", pin: 0, activeLow: false }], buses: [] };
    const run = { seconds: 2, pins: [], inputs: [], lines: [], pwm: [{ name: "pwm_led0", ms: 0, periodUs: 20000, pulseUs: 0 }, { name: "pwm_led0", ms: 1000, periodUs: 20000, pulseUs: 20000 }, { name: "pwm_led1", ms: 0, periodUs: 20000, pulseUs: 100 }] };
    const d = benchData({ evidence: "E1", run, board, checks: [] }, "fade the led up and down");
    expect(d.x.find((x) => x.n === "pwm_led0")?.c).toBe("#32d74b");
    // One with no such LED keeps the colour of its place, and the person's own word for a colour still comes first.
    expect(d.x.find((x) => x.n === "pwm_led1")?.c).toMatch(/^#[0-9a-f]{6}$/);
    expect(benchData({ evidence: "E1", run, board, checks: [] }, "fade the blue pwm_led0 up").x[0]?.c).toBe("#0a84ff");
  });

  it("has no pretend-pins stage for another framework: the framework, the build, and what the board itself did", async () => {
    const dir = await project("sketch");
    await writeTarget(dir, { board: "esp32_devkitc", framework: "espidf" });
    const before = await pageOf(dir);
    expect(before).toContain('<p class="kicker">sketch · ESP-IDF firmware workbench</p>');
    expect(before).not.toContain("<b>Run</b>");
    expect(before).not.toContain("<b>Board build</b>");
    expect(before).toContain('<b>Build</b><small>not built yet</small>');
    expect(before).toContain('<li class="wait"><b>On your board</b><small>after the build</small></li>');
    expect(before).toContain("Deployable does not simulate ESP-IDF code.");
    for (const wrong of ["pretend pins", "native_sim", "simulated run"]) expect(before, wrong).not.toContain(wrong);
    await recordEvidence(dir, { kind: "build", level: "host", ok: true, summary: "platformio build succeeded", command: "platformio build", actor: "agent", detail: { system: "platformio" } }, "ok");
    const read = await recordEvidence(dir, { kind: "serial", level: "hardware", ok: true, summary: "/dev/ttyACM0: 12 bytes", command: "serial /dev/ttyACM0 115200", actor: "agent", detail: { port: "/dev/ttyACM0" } }, "tick 1\ntick 2\n");
    await linkEvidence(dir, { requirement: "R1", evidence: read.id, verdict: "pass", note: "ticks", actor: "agent" });
    const html = await pageOf(dir);
    expect(html).toContain('<li class="done"><b>Build</b><small>built with platformio</small></li>');
    expect(html).toContain('<li class="done"><b>On your board</b><small>1 shown by what the board did</small></li>');
    expect(html).toContain("Serial output read from the board");
    expect(html).toContain("tick 1\ntick 2</pre>");
    expect(html).toContain("1 shown on real hardware (1 read from the board).");
    for (const wrong of ["pretend pins", "native_sim", "simulated run", "the rest"]) expect(html, wrong).not.toContain(wrong);
  });
});

describe("a chip that was named and never traced", () => {
  const start = async (target: Parameters<typeof writeTarget>[1]) => {
    const dir = path.join(await mkdtemp(path.join(os.tmpdir(), "page-")), "fw");
    await mkdir(dir);
    await writeRequest(dir, { request: "Blink the LED twice a second.", answers: [], stated: ['S1 | "Blink the LED twice a second." | 2 Hz'] });
    await addRequirement(dir, { title: "Blink", statement: "led0 has a period of 500 ms.", method: "simulate", from: "S1" });
    await writeTarget(dir, target);
    return dir;
  };
  const page = async (dir: string, facts = {}) => readFile((await writeResultPage(dir, "fw", true, facts)).path, "utf8");

  it("says so in one line with what the trace is waiting for", async () => {
    // A chip with no board: there is no image to trace.
    expect(await page(await start({ part: "STM32G431RB" }))).toContain("<h2>On the chip</h2><div class=\"onchip\"><p class=\"quiet\">STM32G431RB was not traced: no board is named, so there is no board image to trace.</p></div>");
    const dir = await start({ board: "nucleo_g431rb", part: "STM32G431RB" });
    expect(await page(dir)).toContain("STM32G431RB was not traced: the image for nucleo_g431rb has not been built from this code yet, and the trace is of that image.");
    expect(await page(dir, { boardBuildBlocked: "No compiler for Arm chips is installed." })).toContain("was not traced: the image for nucleo_g431rb cannot be built on this computer yet");
    const built = await recordEvidence(dir, { kind: "build", level: "host", ok: true, summary: "zephyr build succeeded", command: "zephyr build", actor: "agent", detail: { system: "zephyr", board: "nucleo_g431rb" } }, "ok");
    expect(await page(dir)).toContain("was not traced: the image is traced once every requirement a run can decide has passed.");
    const run = await recordEvidence(dir, { kind: "simulate", level: "simulated", ok: true, summary: "run", command: "sim", actor: "agent", detail: { engine: "native_sim" } }, "out");
    await linkEvidence(dir, { requirement: "R1", evidence: run.id, verdict: "pass", actor: "agent", byCheck: true });
    expect(await page(dir)).toContain("was not traced: the trace of this image has not been recorded yet.");
    // Once a trace is recorded, the line gives way to its account (or to why it could not be made).
    await recordEvidence(dir, { kind: "trace", level: "traced", ok: false, summary: "register trace: not traced (no SVD for this chip)", command: "trace", actor: "agent", detail: {} }, "ON THE CHIP (x):\nNot traced: no SVD for this chip.");
    const traced = await page(dir);
    expect(traced).not.toContain("has not been recorded yet");
    expect(traced).toContain("The image built for the board was not traced");
    expect(built.ok).toBe(true);
  });

  it("is not said where no chip was named, or for another framework", async () => {
    expect(await page(await start({ board: "nucleo_g431rb" }))).not.toContain("<h2>On the chip</h2>");
    expect(await page(await start({ board: "esp32", part: "ESP32", framework: "espidf" }))).not.toContain("<h2>On the chip</h2>");
  });
});

describe("a run that decided nothing", () => {
  it("says whether the build failed or the run did not finish, also once the code has changed", async () => {
    const dir = path.join(await mkdtemp(path.join(os.tmpdir(), "page-")), "fw");
    await mkdir(dir);
    await writeRequest(dir, { request: "Blink the LED twice a second.", answers: [], stated: ['S1 | "Blink the LED twice a second." | 2 Hz'] });
    await addRequirement(dir, { title: "Blink", statement: "led0 has a period of 500 ms.", method: "simulate", from: "S1" });
    await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\n");
    await recordEvidence(dir, { kind: "simulate", level: "simulated", ok: false, summary: "native_sim: the code did not build for the simulated board: main.c:3: error: expected ';'", command: "sim", actor: "agent", detail: { engine: "native_sim", stage: "build" } }, "log");
    let html = await readFile((await writeResultPage(dir, "fw", true)).path, "utf8");
    expect(html).toContain('<li class="bad"><b>Run</b><small>the build failed</small></li>');
    expect(html).toContain("The code did not build for the simulated run, so nothing is decided yet (E1: native_sim: the code did not build for the simulated board: main.c:3: error: expected &#39;;&#39;).");
    expect(html).toContain("Claude is fixing what stopped the run.");
    expect(html).not.toContain("Nothing has been run yet.");
    await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\nCONFIG_PWM=y\n");
    html = await readFile((await writeResultPage(dir, "fw", true)).path, "utf8");
    expect(html).toContain('<li class="now"><b>Run</b><small>the build failed; the code has changed since</small></li>');
    expect(html).toContain("The code changed after the last attempt, so it needs running again.");
  });
});

describe("a check, as the page says it", () => {
  it.each([
    ["pin led0 period_ms: measured 500, required 500 within 2 %", "led0 repeats every 500 ms", "500 ± 2 %"],
    ["lines matching /^zoom/ count: measured 10, required >= 3", "“zoom” printed 10 times", "at least 3"],
    ["lines matching /^at 340 400/ count, up to 1500 ms: measured 1, required 1", "“at 340 400” printed 1 time, up to 1500 ms", "1"],
    ["pin led0 delay_ms to 1 after touch, up to 1500 ms: measured 90.8, required <= 200 (a limit: no tolerance beyond the run's 0.1 ms time step)", "led0 answers in 90.8 ms, going on after touch, up to 1500 ms", "at most 200"],
    ["pin led0 changes: measured 2, required 2", "led0 changes 2 times", "2"],
    ["PWM pwm_led0 duty_at_percent at 700 ms: measured 33.3, required 33.3 within 2 % points", "pwm_led0 duty 33.3 % at 700 ms", "33.3 ± 2 % points"],
  ])("%s", (text, what, asked) => expect(sayCheck(text)).toEqual({ what, asked }));
  it("leaves any other text as it is", () => {
    for (const t of ["pin led0 period_ms: measured 500", "pin led0 period_ms: nothing to measure: it never changed.", "the picture shows the coin"]) expect(sayCheck(t)).toBeUndefined();
  });
});
