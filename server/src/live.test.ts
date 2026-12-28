import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { addRequirement, fingerprint, linkEvidence, recordEvidence, writeRequest } from "./canvas.js";
import { LIVE_MACHINE_JS, liveCpu, playLive, type LiveAsk } from "./live.js";
import { LIVE_CPU_SOURCE } from "./livecpu.js";
import { isLiveRecord, livePartsOf, liveScript, liveView, type LiveParts } from "./livepage.js";
import { writeResultPage, writeSignals } from "./page.js";
import type { SignalRun } from "./signals.js";

/** Prints "OK" and a line's end, then stays where it is. */
const PRINTS_OK = Buffer.from(Uint32Array.of(0x50000537, 0x04f00593, 0x00b52223, 0x04b00593, 0x00b52223, 0x00a00593, 0x00b52223, 0x0000006f).buffer);
const pin = (name: string, n: number, activeLow = false) => ({ name, also: [], port: "gpio0", device: "gpio_emul", pin: n, activeLow });
const ask = (over: Partial<LiveAsk> = {}): LiveAsk => ({
  app: "/p", board: { pins: [pin("led0", 0), pin("sw0", 8, true), pin("sw1", 9, true)], buses: [], sensors: [{ name: "ambient_temp0", also: [], device: "deployable_ambient_temp0" }], typing: true }, seconds: 1,
  played: { steps: [{ kind: 0, device: "gpio_emul", pin: 8, atMs: 0, value: 1 }, { kind: 1, device: "adc0", pin: 0, atMs: 0, value: 500 }], sensors: [{ device: "deployable_ambient_temp0", channel: "ambient_temp", atMs: 0, value: 90, rampMs: 0 }], typed: [], script: [] }, ...over,
});
const run = (over: Partial<SignalRun> = {}): SignalRun => ({ seconds: 1, pins: [{ name: "led0", ms: 5, level: 1 }], inputs: [], lines: [], pwm: [{ name: "pwm_led1", ms: 1, periodUs: 20000, pulseUs: 1500 }], ...over });

describe("the live board", () => {
  it("carries the processor built from the source beside it", async () => {
    expect(LIVE_CPU_SOURCE).toBe(createHash("sha256").update(await readFile(new URL("../live/cpu.c", import.meta.url))).digest("hex"));
  });

  it("runs a program, and says when one stops itself", async () => {
    const p = await playLive(PRINTS_OK, ask({ seconds: 0.01 }));
    if (typeof p === "string") throw new Error(p);
    expect(p.run.lines.map((l) => l.text)).toEqual(["OK"]);
    expect(p.reachedMs).toBeGreaterThanOrEqual(10);
    // Zeros are no instruction, and there is no handler to go to.
    expect(await playLive(Buffer.alloc(64), ask({ seconds: 0.01 }))).toMatch(/stopped itself/);
  });

  it("gives every input the program uses a control, and every output its name", () => {
    const p = livePartsOf(ask(), run(), "GPIO_DT_SPEC_GET(DT_ALIAS(sw0), gpios); uart_irq_rx_enable(con);");
    expect(p.ins.map((i) => [i.k, i.n])).toEqual([["btn", "sw0"], ["ain", "ain0"], ["sen", "ambient_temp0"]]);
    // A slider holds every value the run used, though it is past the channel's usual end.
    expect(p.ins[2]).toMatchObject({ lo: -20, hi: 90, v: 90, u: "°C" });
    expect(p.outs).toEqual([{ k: "led", n: "led0", id: "pin gpio_emul 0" }, { k: "pwm", n: "pwm_led1", id: "pwm 1" }]);
    expect(p.rest).toEqual([["gpio_emul", 8, 1]]);
    expect(p.typed).toBe(true);
    expect(livePartsOf(ask(), run(), "").typed).toBe(false);
  });

  it("writes a script no text in it can end", () => {
    const s = liveScript(PRINTS_OK);
    expect(s).not.toMatch(/<\/|<!--/);
    const at = globalThis as { DEPLOYABLE_LIVE?: { worker: string } };
    new Function(s)();
    expect(at.DEPLOYABLE_LIVE!.worker).toContain(LIVE_MACHINE_JS.trim().slice(0, 60));
    expect(() => new Function(at.DEPLOYABLE_LIVE!.worker)).not.toThrow();
    delete at.DEPLOYABLE_LIVE;
    expect(liveCpu().subarray(0, 4).toString("latin1")).toBe("\0asm");
  });

  it("says what runs it, and what differed there", () => {
    const parts: LiveParts = { ins: [{ k: "btn", n: "<b>", dev: "d", pin: 1, low: false }], outs: [], names: {}, rest: [], screens: [], typed: false };
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    const html = liveView({ fingerprint: "f", parts, again: { passed: 1, of: 2, failed: ["pin led0 period_ms: measured 600"] } }, { chip: "giga", board: "giga", own: "STM32H747", colours: new Map() }, esc);
    expect(html).toContain("This is your own code, running in the page on a stand-in processor. Your board gets a build of its own, for its STM32H747.");
    expect(html).toContain("1 of its 2 checks pass here too. Not here: pin led0 period_ms: measured 600.");
    expect(html).toContain("<h2>Press the button</h2>");
    expect(html).not.toContain("swipe");
    expect(html).not.toContain("<b><");
  });

  it("is on the page only for the code it was built from", async () => {
    const dir = path.join(await mkdtemp(path.join(os.tmpdir(), "live-")), "p");
    await mkdir(dir);
    await writeRequest(dir, { request: "Blink.", answers: [], stated: ['S1 | "Blink." | -'] });
    await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\n");
    await addRequirement(dir, { title: "Blink", statement: "led0 blinks.", method: "simulate", from: "S1" });
    const now = await fingerprint(dir);
    const ev = await recordEvidence(dir, { kind: "simulate", level: "simulated", ok: true, fingerprint: now, summary: "run", command: "sim", actor: "agent", detail: {} }, "out");
    await linkEvidence(dir, { requirement: "R1", evidence: ev.id, verdict: "pass", note: "n", checks: [], actor: "agent", byCheck: true });
    await writeSignals(dir, { evidence: ev.id, run: run(), board: ask().board, checks: [] });
    const record = { fingerprint: now, parts: livePartsOf(ask(), run(), ""), again: { passed: 1, of: 1, failed: [] } };
    expect(isLiveRecord(record)).toBe(true);
    await writeFile(path.join(dir, ".deployable", "live.json"), JSON.stringify(record));
    await writeFile(path.join(dir, ".deployable", "live.js"), liveScript(PRINTS_OK));
    const r = await writeResultPage(dir, "p", true);
    const html = await readFile(r.path, "utf8");
    expect(html).toContain('<script src="live.js"></script>');
    // What can be tried is what the page opens on; the test's own run stays under its results, and is what shows where the program cannot run.
    expect(html).toContain('<div class="bench" id="live">');
    expect(html).toMatch(/id="t-try"[^>]* aria-selected="true"/);
    expect(html).toMatch(/<section class="view" id="v-reqs"[^>]* hidden>[\s\S]*Watch the test[\s\S]*<div class="bench">/);
    const one = await readFile(r.one!, "utf8");
    expect(one).not.toContain('src="live.js"');
    expect(one).toContain("globalThis.DEPLOYABLE_LIVE = {");
    // Code changed since: the live board is of other code, and leaves the page.
    await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=n\n");
    const later = await writeResultPage(dir, "p", true);
    expect(later.live).toBeUndefined();
    expect(await readFile(later.path, "utf8")).not.toContain("live.js");
    // One that could not be made is said, with why.
    await writeFile(path.join(dir, ".deployable", "live.json"), JSON.stringify({ fingerprint: await fingerprint(dir), why: "no <room>" }));
    expect(await readFile((await writeResultPage(dir, "p", true)).path, "utf8")).toContain("This one cannot be tried on the page: no &lt;room&gt;.");
  });
});
