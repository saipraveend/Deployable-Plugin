import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { arduinoMissing, findZephyr, installFailure } from "./build.js";
import { linkEvidence, readEvidence, recordEvidence, writeRequest, addRequirement } from "./canvas.js";
import { frameworkOf } from "./framework.js";
import { partsReadable } from "./parts.js";
import { chipFits, compilerReason } from "./replies.js";
import { buildMcp, type BridgeOptions } from "./server.js";
import { checkSignals, eventLines, runText, type PinEvent, type SignalRun } from "./signals.js";

/**
 * One test for each finding of the second test round (F1 to F16), by its number, and a real simulated run through
 * the verify tool for the three that gave a wrong or lost answer (F1, F2, F3).
 */

const base = (root: string, mount: string): BridgeOptions => ({ host: "127.0.0.1", port: 0, token: "test-token-123456", origins: [], workspaceDir: path.join(root, ".home", "workspaces"), instruments: [], allowFlash: false, allowScpiWrite: false, mounts: { default: mount }, defaultProject: "default", connector: true, lean: true, noSync: true });

async function bench(extra: Partial<BridgeOptions> = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "findings2-"));
  const dir = path.join(root, "fw");
  await mkdir(dir, { recursive: true });
  const server = buildMcp({ ...base(root, dir), ...extra });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(b);
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = (await client.callTool({ name, arguments: args }, undefined, { timeout: 600_000 })) as { content: { type: string; text: string }[]; isError?: boolean };
    return { text: r.content.map((c) => c.text).join("\n"), isError: Boolean(r.isError) };
  };
  const put = async (files: Record<string, string>) => {
    for (const [name, body] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
      await writeFile(path.join(dir, name), body);
    }
  };
  const page = async () => { await call("result_page", { open: false }); return readFile(path.join(dir, ".deployable", "result.html"), "utf8"); };
  return { root, dir, call, client, put, page };
}

/** A plan of one requirement from a request of two sentences, the first of them context. */
const plan = (context: string, ask: string, figure: string, method: string, more: Record<string, unknown> = {}) => ({
  request: `${context} ${ask}`,
  stated: [`S1 | "${context}" | context`, `S2 | "${ask}" | ${figure}`],
  requirements: [{ title: "Does it", statement: "The output does what was asked every PERIOD_MS.", from: "S2", method }],
  values: [{ name: "PERIOD_MS", value: figure.replace(/\D+$/, ""), unit: "ms", from: "S2" }],
  ...more,
});

const NOT_SUPPORTED_FORM = /^NOT SUPPORTED BY DEPLOYABLE[^\n]*:[^\n]+\n[\s\S]*\nCARRY ON: [^\n]+/;

describe("F1: a pin toggled in a loop that never sleeps", () => {
  const spin: PinEvent[] = Array.from({ length: 8183 }, (_, i) => ({ name: "led0", ms: 0, level: (i % 2 ? 0 : 1) as 0 | 1 }));
  it("is one line of events, not thousands", () => {
    expect(eventLines(spin)).toEqual(["       0 ms  led0 changed 8183 times within this instant, ending at 1 (no simulated time passed between them)"]);
    // Changes at different moments are still one line each, and a long list says how many it left out.
    const blink: PinEvent[] = Array.from({ length: 50 }, (_, i) => ({ name: "led0", ms: i * 100, level: (i % 2 ? 0 : 1) as 0 | 1 }));
    const lines = eventLines(blink, 40);
    expect(lines).toHaveLength(41);
    expect(lines.at(-1)).toBe("… (10 more changes, not listed)");
  });
  it("is told in a few lines, with no figure that is not a number", () => {
    const text = runText({ seconds: 3, names: ["led0"], pins: spin, inputs: [], lines: [] }, 40);
    expect(text.split("\n").length).toBeLessThan(15);
    expect(text).not.toContain("NaN");
  });
});

describe("F2 and F8: a delay after a value passes a figure says which way the pin must go", () => {
  const run: SignalRun = {
    seconds: 6, names: ["led1"], inputs: [], lines: [],
    // Wired the wrong way round: off above 30, on again below.
    pins: [{ name: "led1", ms: 0, level: 1 }, { name: "led1", ms: 1000, level: 0 }, { name: "led1", ms: 2200, level: 1 }],
    sensors: [{ name: "ambient_temp0", channel: "ambient_temp", ms: 0, value: 25 }, { name: "ambient_temp0", channel: "ambient_temp", ms: 1000, value: 31 }, { name: "ambient_temp0", channel: "ambient_temp", ms: 2000, value: 20, rampMs: 2000 }],
  };
  const on = { pin: "led1", measure: "delay_ms" as const, after: "ambient_temp0", above: 30, op: "<=" as const, expect: 100 };
  const off = { pin: "led1", measure: "delay_ms" as const, after: "ambient_temp0", below: 30, op: "<=" as const, expect: 100 };
  it("does not pass an inverted fan as 'turns on above 30 °C'", () => {
    const [a, b] = checkSignals(run, [{ ...on, to: 1 }, { ...off, to: 0 }]);
    expect(a!.pass).toBe(false);
    expect(a!.text).toMatch(/^FAIL pin led1 delay_ms to 1 after ambient_temp0 above 30: .*it first went to 0, the opposite of what the check asks/);
    expect(b!.pass).toBe(false);
    expect(b!.text).toMatch(/^FAIL pin led1 delay_ms to 0 after ambient_temp0 below 30: .*it went to 1 instead, the opposite of what the check asks/);
  });
  it("does not judge such a check that gives no direction, where any change of the pin would have met it", () => {
    const [a, b] = checkSignals(run, [on, off]);
    for (const c of [a!, b!]) {
      expect(c.pass).toBe(false);
      expect(c.notJudged).toBe(true);
      expect(c.text).toMatch(/^NOT JUDGED pin led1 delay_ms after ambient_temp0 (above|below) 30: the check does not say which way led1 must go/);
      expect(c.text).toContain("fix the check (give to: 1 for turns on, or to: 0 for turns off)");
    }
    // The two read differently: what the delay runs from is in the line.
    expect(a!.text).not.toBe(b!.text);
  });
  it("still takes any change after a button, where a pin that toggles is what was asked", () => {
    const toggled: SignalRun = { seconds: 2, names: ["led0", "sw0"], lines: [], pins: [{ name: "led0", ms: 510, level: 1 }], inputs: [{ name: "sw0", ms: 0, level: 0 }, { name: "sw0", ms: 500, level: 1 }] };
    const c = checkSignals(toggled, [{ pin: "led0", measure: "delay_ms", after: "sw0", op: "<=", expect: 20 }])[0]!;
    expect(c.pass).toBe(true);
    expect(c.text).toMatch(/^PASS pin led0 delay_ms after sw0: measured 10, .*the pin went to 1 each time/);
  });
});

describe("F3: a check whose part of the run is not there", () => {
  const run: SignalRun = { seconds: 5, names: ["led0"], inputs: [], lines: [], pins: [{ name: "led0", ms: 1000, level: 1 }, { name: "led0", ms: 1100, level: 0 }] };
  it("is NOT JUDGED, as a fault of the check, and says how to fix the check", () => {
    const [past, backwards, fine] = checkSignals(run, [
      { pin: "led0", measure: "changes", expect: 0, fromMs: 3050, toMs: 6000 },
      { pin: "led0", measure: "changes", expect: 0, fromMs: 4000, toMs: 3500 },
      { pin: "led0", measure: "changes", expect: 0, fromMs: 3050, toMs: 5000 },
    ]);
    expect(past).toMatchObject({ pass: false, notJudged: true });
    expect(past!.text).toBe("NOT JUDGED pin led0 changes, from 3050 ms to 6000 ms: the run covered only 5 s, so 6000 ms is past its end. This is a fault of the check, not of the code: fix the check (run for longer with seconds, or name a part inside the run).");
    expect(backwards).toMatchObject({ pass: false, notJudged: true });
    expect(backwards!.text).toContain("fix the check (swap fromMs and toMs)");
    expect(fine).toMatchObject({ pass: true });
    expect(fine!.notJudged).toBeUndefined();
    // A moment asked about after the end of the run is the same kind of fault.
    expect(checkSignals(run, [{ pin: "led0", measure: "level", atMs: 9000, expect: 0 }])[0]).toMatchObject({ pass: false, notJudged: true });
  });
});

describe("F15: a limit the person gave", () => {
  const press = (answerMs: number): SignalRun => ({ seconds: 2, names: ["led0", "sw0"], lines: [], pins: [{ name: "led0", ms: 500 + answerMs, level: 1 }], inputs: [{ name: "sw0", ms: 0, level: 0 }, { name: "sw0", ms: 500, level: 1 }] });
  const within20 = { pin: "led0", to: 1 as const, measure: "delay_ms" as const, after: "sw0", op: "<=" as const, expect: 20 };
  it("is not loosened by 2 %: only by the simulation's own 0.1 ms step, and the line says so", () => {
    expect(checkSignals(press(20.3), [within20])[0]!.pass).toBe(false);
    const edge = checkSignals(press(20.1), [within20])[0]!;
    expect(edge.pass).toBe(true);
    expect(edge.text).toBe("PASS pin led0 delay_ms to 1 after sw0: measured 20.1, required <= 20 (a limit: no tolerance beyond the run's 0.1 ms time step)");
    expect(checkSignals(press(20.3), [{ ...within20, op: ">=" }])[0]!.text).toContain("required >= 20 (a limit: no tolerance beyond");
  });
  it("gets a tolerance where the check gives one, and a target (=) keeps the default 2 %", () => {
    expect(checkSignals(press(20.3), [{ ...within20, tolerancePercent: 2 }])[0]!.text).toMatch(/^PASS .*measured 20\.3, required <= 20 within 2 %/);
    expect(checkSignals(press(20.3), [{ ...within20, op: "=" }])[0]!.text).toMatch(/^PASS .*required 20 within 2 %/);
    expect(checkSignals(press(20.5), [{ ...within20, op: "=" }])[0]!.pass).toBe(false);
  });
});

describe("F4: short technical English is not taken for another language", () => {
  it("reads the four requests the plan called 'another language'", () => {
    for (const r of [
      "No board. Morse code SOS on the LED, dot 200 ms, repeating.",
      "qemu_cortex_m3 board, Zephyr: print 'tick' every 100 ms.",
      "STM32CubeIDE project for my NUCLEO-F401RE with the HAL: toggle LD2 every 500 ms.",
      "A bare-metal C project with my own Makefile for an STM32F103 blue pill, no HAL and no RTOS: toggle PC13 every 500 ms.",
      "Verilog for my iCE40 FPGA board (iCEstick): blink an LED at 1 Hz from the 12 MHz clock.",
    ]) expect(partsReadable(r), r).toBe(true);
  });
  it("still says so for a language it has no words of", () => {
    for (const r of ["Migaj diodą dwa razy na sekundę i wypisuj licznik co sekundę.", "LED'i saniyede iki kez yakıp söndür ve her saniye bir sayaç yazdır."]) expect(partsReadable(r), r).toBe(false);
  });
  it("and plan does not say it of plain English", async () => {
    const { root, call } = await bench();
    const p = await call("plan", {
      request: "No board. Morse code SOS on the LED, dot 200 ms, repeating.",
      stated: ['S1 | "No board." | context', 'S2 | "Morse code SOS on the LED, dot 200 ms, repeating." | 200 ms'],
      requirements: [{ title: "SOS", statement: "led0 shows SOS in Morse code with a dot of DOT_MS, over and over.", from: "S2", method: "simulate" }],
      values: [{ name: "DOT_MS", value: "200", unit: "ms", from: "S2" }],
    });
    expect(p.isError, p.text).toBe(false);
    expect(p.text).not.toContain("another language");
    await rm(root, { recursive: true, force: true });
  });
});

describe("F5: an FPGA design", () => {
  const PLAN = {
    request: "Verilog for my iCE40 FPGA board (iCEstick): blink an LED at 1 Hz from the 12 MHz clock.",
    stated: ['S1 | "Verilog for my iCE40 FPGA board (iCEstick):" | context', 'S2 | "blink an LED at 1 Hz from the 12 MHz clock." | 1 Hz, 12 MHz'],
    requirements: [{ title: "Blink", statement: "The LED completes one on-off cycle every BLINK_PERIOD_MS, divided down from the CLOCK_HZ clock.", from: "S2", method: "measure" }],
    values: [{ name: "BLINK_PERIOD_MS", value: "1000", unit: "ms", from: "S2" }, { name: "CLOCK_HZ", value: "12000000", unit: "Hz", from: "S2" }],
  };
  it("is read from the person's words", () => {
    const of = (t: string) => frameworkOf([t])?.id;
    expect(of(PLAN.request)).toBe("hdl");
    expect(of("A VHDL counter for my Basys 3")).toBe("hdl");
    expect(of("Blink the LED twice a second.")).toBeUndefined();
  });
  it("is planned, verified and built as NOT SUPPORTED with a way on, and its files are on the page", async () => {
    const { root, dir, call, put, page } = await bench();
    const p = await call("plan", PLAN);
    expect(p.isError, p.text).toBe(false);
    expect(p.text).toMatch(/^NOT SUPPORTED BY DEPLOYABLE: simulating or synthesising an FPGA design \(Verilog or VHDL\) \(the request says "Verilog"\)/);
    expect(p.text).toMatch(/\nCARRY ON: write the design in Verilog or VHDL/);
    expect(p.text).not.toContain("For the code (Zephyr)");
    expect(p.text).not.toContain("another language");
    await put({ "blink.v": "module blink(input clk, output reg led);\n  reg [22:0] n = 0;\nendmodule\n", "blink.pcf": "set_io clk 21\nset_io led 99\n", "top.vhd": "entity top is end top;\n", "pins.xdc": "set_property PACKAGE_PIN W5 [get_ports clk]\n" });
    const v = await call("verify", { seconds: 3, open: false, checks: [{ requirement: "R1", pin: "led0", measure: "period_ms", expect: 1000 }] });
    expect(v.text).toMatch(NOT_SUPPORTED_FORM);
    expect(v.text).not.toContain("Write CMakeLists.txt, prj.conf and src/main.c");
    const b = await call("build", {});
    expect(b.text).toMatch(/^NOT SUPPORTED BY DEPLOYABLE: building an FPGA design \(this folder holds blink\.v; the folder has no Makefile\)/);
    expect(b.text).toMatch(NOT_SUPPORTED_FORM);
    expect(b.text).not.toContain("Could not tell which build system");
    expect(await readEvidence(dir)).toEqual([]);
    const html = await page();
    for (const name of ["blink.v", "blink.pcf", "top.vhd", "pins.xdc"]) expect(html, name).toContain(name);
    expect(html).toContain("module blink");
    expect(html).not.toContain("native_sim · pretend pins");
    await rm(root, { recursive: true, force: true });
  });
});

describe("F10: build answers in one form for a project it cannot build", () => {
  const cases: { name: string; plan: Record<string, unknown>; files: Record<string, string>; first: RegExp }[] = [
    {
      name: "an STM32CubeIDE project with only its .ioc",
      plan: plan("STM32CubeIDE project for my NUCLEO-F401RE with the HAL:", "toggle LD2 every 500 ms.", "500 ms", "measure", { board: "nucleo_f401re", part: "STM32F401RE" }),
      files: { "cube-toggle.ioc": "Mcu.Family=STM32F4\nMcu.Name=STM32F401R(D-E)Tx\nProjectManager.TargetToolchain=STM32CubeIDE\n", "Core/Src/main.c": "int main(void) { while (1) { } }\n" },
      first: /^NOT SUPPORTED BY DEPLOYABLE: building an STM32CubeIDE project \(this folder holds cube-toggle\.ioc; the folder has no Makefile or CMakeLists\.txt\)/,
    },
    {
      name: "a MicroPython program",
      plan: plan("MicroPython on a Raspberry Pi Pico:", "print the chip temperature every 2000 ms.", "2000 ms", "serial", { board: "rpi_pico" }),
      files: { "main.py": "import machine, time\nwhile True:\n    print('temp')\n    time.sleep_ms(2000)\n" },
      first: /^NOT SUPPORTED BY DEPLOYABLE: building a MicroPython program \(the plan recorded MicroPython\)\.\nThere is nothing to build/,
    },
    {
      name: "a script for a Linux board",
      plan: plan("A Python script for my Raspberry Pi 4 running Linux", "that blinks an LED on GPIO17 every 1000 ms.", "1000 ms", "manual"),
      files: { "blink.py": "#!/usr/bin/env python3\nfrom gpiozero import LED\nLED(17).blink(on_time=0.5, off_time=0.5)\n" },
      first: /^NOT SUPPORTED BY DEPLOYABLE: building this Linux program \(the plan recorded Linux; the folder has no Makefile or CMakeLists\.txt\)/,
    },
    {
      name: "a Pico SDK project on a computer without the SDK",
      plan: plan("Pico SDK in C on a Raspberry Pi Pico:", "blink the on-board LED every 250 ms.", "250 ms", "manual", { board: "rpi_pico", part: "RP2040" }),
      files: { "CMakeLists.txt": "cmake_minimum_required(VERSION 3.13)\ninclude(pico_sdk_import.cmake)\nproject(pico_blink C CXX ASM)\npico_sdk_init()\nadd_executable(pico_blink main.c)\ntarget_link_libraries(pico_blink pico_stdlib)\n", "main.c": '#include "pico/stdlib.h"\nint main(void) { while (true) { sleep_ms(125); } }\n' },
      first: /^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE: building this Pico SDK project \(its CMakeLists\.txt takes in the Pico SDK, and PICO_SDK_PATH is not set on this computer\)/,
    },
  ];
  for (const c of cases) {
    it(`${c.name}: NOT SUPPORTED, CARRY ON, and no failed build in the record`, async () => {
      const sdk = process.env.PICO_SDK_PATH;
      delete process.env.PICO_SDK_PATH;
      try {
        const { root, dir, call, put, page } = await bench();
        const p = await call("plan", c.plan);
        expect(p.isError, p.text).toBe(false);
        await put(c.files);
        const b = await call("build", {});
        expect(b.text).toMatch(c.first);
        expect(b.text).toMatch(NOT_SUPPORTED_FORM);
        expect(b.text).toMatch(/Nothing was built or recorded/);
        expect(b.text).toMatch(/tell the person Deployable did not check it\.$/);
        expect(b.text).not.toMatch(/Could not tell which build system|Pass `system` explicitly|CMake Error|Recorded as evidence/);
        // Nothing in the call is the caller's to fix, so it is no error; and no build is recorded as failed.
        expect(b.isError).toBe(false);
        expect(await readEvidence(dir)).toEqual([]);
        expect(await page()).not.toContain("Build failed");
        await rm(root, { recursive: true, force: true });
      } finally {
        if (sdk !== undefined) process.env.PICO_SDK_PATH = sdk;
      }
    });
  }
});

describe("F6: why a compiler could not be installed", () => {
  // What a managed network's proxy answers with: its own page, which links to its maker's site.
  const REFUSED = `=== Installing the Zephyr SDK toolchain xtensa-espressif_esp32s3_zephyr-elf ===
Traceback (most recent call last):
  File "/home/user/.deployable/zephyr/ws/zephyr/scripts/west_commands/sdk.py", line 245, in fetch_releases
    raise Exception(f"Failed to fetch: {resp.status_code}, {resp.text}")
Exception: Failed to fetch: 403, {"error":"host_not_allowed","see":"https://docs.anthropic.com/en/docs/claude-code/network"}`;
  it("names the host that was asked, never one found in the body of the refusal", () => {
    const why = installFailure(REFUSED, "api.github.com");
    expect(why).toBe("the download from api.github.com was refused: HTTP 403 (this machine's network does not allow it)");
    expect(installFailure(REFUSED)).not.toContain("anthropic");
    expect(installFailure(REFUSED)).toMatch(/^the download from github\.com \(the Zephyr SDK's releases\) was refused: HTTP 403/);
  });
  it("is a short reason inside the NOT SUPPORTED line, whole, and not the long account again", () => {
    const account = `No compiler for Xtensa chips is installed on this machine, so the program cannot be built for esp32s3_devkitc/esp32s3/procpu yet. This is not a fault in the program, and changing its code or settings will not fix it; the simulated run does not need this compiler. Deployable installs it by itself when it builds for the board; to do it now run: bash install-zephyr.sh --sdk xtensa-espressif_esp32s3_zephyr-elf  (Zephyr's own compiler for Xtensa chips: about 100 to 200 MB to download, a few minutes, no administrator rights).\n\nInstalling it now did not work: ${installFailure(REFUSED, "api.github.com")}.`;
    const reason = compilerReason(account);
    expect(reason).toBe("no compiler for Xtensa chips is installed on this computer, and installing it did not work: the download from api.github.com was refused: HTTP 403 (this machine's network does not allow it)");
    expect(reason.length).toBeLessThan(300);
    expect(compilerReason("something else went wrong")).toBe("no compiler for this board's chip is installed on this computer");
  });
});

describe("F9 and F8: what the page's run panel plays", () => {
  const goodRun: SignalRun = {
    seconds: 3, names: ["led1"], inputs: [], lines: [{ ms: 1000, text: "fan on" }],
    pins: [{ name: "led1", ms: 1000, level: 1 }, { name: "led1", ms: 2218.2, level: 0 }],
    sensors: [{ name: "ambient_temp0", channel: "ambient_temp", ms: 0, value: 25 }, { name: "ambient_temp0", channel: "ambient_temp", ms: 1000, value: 31 }, { name: "ambient_temp0", channel: "ambient_temp", ms: 2000, value: 20, rampMs: 2000 }],
    typed: [{ ms: 500, text: "status\r" }],
  };
  const CHECK = { requirement: "R1", pin: "led1", to: 1 as const, measure: "delay_ms" as const, after: "ambient_temp0", above: 30, op: "<=" as const, expect: 100 };
  async function shown() {
    const b = await bench();
    await writeRequest(b.dir, { request: "Above 30 °C turn the fan pin on within 100 ms.", stated: ['S1 | "Above 30 °C turn the fan pin on within 100 ms." | 30 °C, 100 ms'] });
    await b.put({ "prj.conf": "CONFIG_GPIO=y\n" });
    await addRequirement(b.dir, { title: "Fan on", statement: "led1 turns on within 100 ms of ambient_temp0 going above 30.", method: "simulate", from: "S1" });
    const { writeSignals } = await import("./page.js");
    const results = checkSignals(goodRun, [CHECK]);
    const ev = await recordEvidence(b.dir, { kind: "simulate", level: "simulated", ok: true, summary: "native_sim: 1 of 1 checks pass", command: "sim", actor: "agent", detail: { engine: "native_sim" } }, "out");
    await writeSignals(b.dir, { evidence: ev.id, run: goodRun, checks: results } as never);
    await linkEvidence(b.dir, { requirement: "R1", evidence: ev.id, verdict: "pass", note: results[0]!.text, checks: [{ text: results[0]!.text, pass: true }], actor: "agent", byCheck: true });
    return b;
  }
  it("F8: shows the sensor's values and the typed lines that drove the run, and what each delay ran from", async () => {
    const b = await shown();
    const html = await b.page();
    // A row for the sensor with its unit and the figure the check names, and a mark for each typed line.
    expect(html).toMatch(/"n":"ambient_temp0","k":"sen"/);
    expect(html).toMatch(/"th":\[30\]/);
    expect(html).toMatch(/"y":\[\[500,"status"\]\]/);
    expect(html).toContain("pin led1 delay_ms to 1 after ambient_temp0 above 30: measured 0, required &lt;= 100");
    expect(html).not.toContain("older run");
    await rm(b.root, { recursive: true, force: true });
  });
  it("F9: after a later run that hung, says the panel plays an older run and draws no tick on its checks", async () => {
    const b = await shown();
    const before = await b.page();
    expect(before).toMatch(/<ul class="checks measured"><li class="ok"/);
    // The code is changed, and the run of the new code hangs.
    await b.put({ "src/main.c": "int main(void) { for (;;) { } }\n" });
    await recordEvidence(b.dir, { kind: "simulate", level: "simulated", ok: false, summary: "native_sim: the program built, but its simulated run hung: simulated time stopped advancing at 0 ms", command: "sim", actor: "agent", detail: { engine: "native_sim", stage: "run" } }, "hung");
    const html = await b.page();
    expect(html).toContain("<b>This is an older run (E1), not the latest.</b> The latest attempt (E2) did not finish, so what plays here, and the checks under it, are of earlier code and say nothing about the code as it is now.");
    expect(html).toContain("older run (E1) · the latest attempt (E2) did not finish");
    expect(html).toMatch(/<ul class="checks measured old"><li class=""/);
    expect(html).not.toMatch(/<ul class="checks measured[^"]*"><li class="ok"/);
    expect(html).toContain("The simulated run did not finish, so nothing is decided yet (E2:");
    await rm(b.root, { recursive: true, force: true });
  });
});

describe("F11: an emulated run linked to a pin-timing requirement", () => {
  it("is refused with the ways that can decide it, not with verify, which does not run such a project", async () => {
    const b = await bench();
    await writeRequest(b.dir, { request: "Toggle PC13 every 500 ms.", stated: ['S1 | "Toggle PC13 every 500 ms." | 500 ms'] });
    await addRequirement(b.dir, { title: "Blink", statement: "PC13 changes every 500 ms.", method: "measure", from: "S1" });
    const ev = await recordEvidence(b.dir, { kind: "simulate", level: "simulated", ok: true, summary: "qemu: ran 2 s", command: "qemu", actor: "agent", detail: { engine: "qemu" } }, "boot ok");
    const refusal = await linkEvidence(b.dir, { requirement: "R1", evidence: ev.id, actor: "agent" }).then(() => "", (e: Error) => e.message);
    expect(refusal).toContain("E1 is a run on an emulated chip");
    expect(refusal).toContain("Pin timing is not decided by an emulated run: use a logic-analyser capture (recording) or the person at the board (requirement_witness).");
    expect(refusal).not.toContain("verify with a check naming");
    // A simulated run of a Zephyr project is still sent to verify's checks.
    const sim = await recordEvidence(b.dir, { kind: "simulate", level: "simulated", ok: true, summary: "native_sim", command: "sim", actor: "agent", detail: { engine: "native_sim" } }, "out");
    expect(await linkEvidence(b.dir, { requirement: "R1", evidence: sim.id, actor: "agent" }).then(() => "", (e: Error) => e.message)).toContain("Decide it with a check (verify with a check naming R1)");
    await rm(b.root, { recursive: true, force: true });
  });
});

describe("F12: what plan's schema says a simulated run does not model", () => {
  it("no longer lists typed console input, which verify does model", async () => {
    const b = await bench();
    const tools = (await b.client.listTools()).tools;
    const planTool = tools.find((t) => t.name === "plan")!;
    const text = JSON.stringify(planTool.inputSchema);
    expect(text).toContain("method");
    expect(text).not.toMatch(/typed console input/i);
    // And verify's own schema takes a typed line as an input.
    expect(JSON.stringify(tools.find((t) => t.name === "verify")!.inputSchema)).toContain("console");
    await rm(b.root, { recursive: true, force: true });
  });
});

describe("F13: a board named by its nickname", () => {
  it.skipIf(!findZephyr())("is taken for the board it stands for, and that is said", async () => {
    const b = await bench();
    const p = await b.call("plan", {
      request: "Zephyr on my bluepill: blink the LED every 500 ms.",
      stated: ['S1 | "Zephyr on my bluepill:" | context', 'S2 | "blink the LED every 500 ms." | 500 ms'],
      requirements: [{ title: "Blink", statement: "led0 changes every TOGGLE_MS.", from: "S2", method: "simulate" }],
      values: [{ name: "TOGGLE_MS", value: "500", unit: "ms", from: "S2" }],
      board: "bluepill",
    });
    expect(p.isError, p.text).toBe(false);
    expect(p.text).toContain('Board: stm32_min_dev@blue ("bluepill" is taken as stm32_min_dev@blue); verify also builds for it.');
    expect(p.text).not.toContain("NOT SUPPORTED");
    expect(await b.page()).not.toContain("Name your board to get a firmware file for it.");
    await rm(b.root, { recursive: true, force: true });
  });

  it("gets near names from plan where Zephyr has none such, and the page does not ask for a board the person already named", async () => {
    const b = await bench();
    const p = await b.call("plan", {
      request: "Zephyr on my teensy2: blink the LED every 500 ms.",
      stated: ['S1 | "Zephyr on my teensy2:" | context', 'S2 | "blink the LED every 500 ms." | 500 ms'],
      requirements: [{ title: "Blink", statement: "led0 changes every TOGGLE_MS.", from: "S2", method: "simulate" }],
      values: [{ name: "TOGGLE_MS", value: "500", unit: "ms", from: "S2" }],
      board: "teensy2",
    });
    expect(p.isError, p.text).toBe(false);
    if (findZephyr()) expect(p.text).toMatch(/^NOT SUPPORTED BY DEPLOYABLE: building for "teensy2" \(Zephyr [\d.]+, which Deployable builds with, has no board of that name; near names it has: teensy4/);
    else return;
    // Every requirement shown by a simulated run: the next step names the board that Zephyr does not have.
    const ev = await recordEvidence(b.dir, { kind: "simulate", level: "simulated", ok: true, summary: "native_sim: 1 of 1 checks pass", command: "sim", actor: "agent", detail: { engine: "native_sim" } }, "out");
    await b.put({ "src/main.c": "int main(void) { return 0; }\n", "prj.conf": "CONFIG_GPIO=y\n", "CMakeLists.txt": "project(app)\n" });
    const again = await recordEvidence(b.dir, { kind: "simulate", level: "simulated", ok: true, summary: "native_sim: 1 of 1 checks pass", command: "sim", actor: "agent", detail: { engine: "native_sim" } }, "out");
    await linkEvidence(b.dir, { requirement: "R1", evidence: again.id, verdict: "pass", note: "PASS pin led0 toggle_ms: measured 500, required 500 within 2 %", checks: [{ text: "PASS pin led0 toggle_ms: measured 500, required 500 within 2 %", pass: true }], actor: "agent", byCheck: true });
    expect(ev.id).toBe("E1");
    const html = await b.page();
    expect(html).toContain("Zephyr has no board named teensy2: tell Claude its Zephyr name, or build the image with your own board files.");
    expect(html).not.toContain("Name your board to get a firmware file for it.");
    await rm(b.root, { recursive: true, force: true });
  });
});

describe("F14: a register trace asked for another chip than the image was built for", () => {
  it("knows which STM32 parts are one chip and which are not", () => {
    expect(chipFits("STM32G431RB", "stm32g431xx")).toBe(true);
    expect(chipFits("STM32F407VG", "stm32g431xx")).toBe("other");
    expect(chipFits("RP2040", "rp2040")).toBe(true);
    expect(chipFits("nRF52840", "stm32g431xx")).toBe("unsure");
  });
  it("is refused, naming the image and the board it was built for, and nothing is run", async () => {
    const b = await bench({ trace: true });
    await b.put({ "build/zephyr/zephyr.elf": "\x7fELF", "build/zephyr/.config": 'CONFIG_BOARD="nucleo_g431rb"\nCONFIG_SOC="stm32g431xx"\n' });
    const r = await b.call("trace", { part: "STM32F407VG", report: ["GPIOD.MODER.MODER12"] });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/^Not traced: the image build\/zephyr\/zephyr\.elf of this project was built for nucleo_g431rb \(chip stm32g431xx\), not for STM32F407VG\./);
    expect(r.text).toContain("Nothing was run.");
    await rm(b.root, { recursive: true, force: true });
  });
});

describe("F16: small texts", () => {
  it("a PWM output's settings are shown as their range, not as a mean over settings held for different times", () => {
    const pwm: SignalRun = { seconds: 3, names: [], pins: [], inputs: [], lines: [], pwm: [{ name: "pwm_led0", ms: 0, periodUs: 20000, pulseUs: 1500 }, { name: "pwm_led0", ms: 100, periodUs: 20000, pulseUs: 1500 }, { name: "pwm_led0", ms: 2900, periodUs: 20000, pulseUs: 2000 }] };
    expect(checkSignals(pwm, [{ pwm: "pwm_led0", measure: "pulse_ms", expect: Number.NaN, min: 1.5, max: 2 }])[0]!.text).toBe("PASS PWM pwm_led0 pulse_ms: measured from 1.5 to 2, required between 1.5 and 2");
    const text = runText(pwm);
    expect(text).toContain("pulse us: 1500 to 2000");
    expect(text).not.toContain("1666.7");
  });
  it("a range whose two ends print the same is one figure", () => {
    const late: SignalRun = { seconds: 1, names: ["led0"], inputs: [], lines: [], pins: [0, 100.06, 200.12, 300.18].map((ms, i) => ({ name: "led0", ms, level: (i % 2 ? 0 : 1) as 0 | 1 })) };
    const text = runText(late);
    expect(text).toMatch(/a change every ms: 100\.1;/);
    expect(text).not.toMatch(/100\.1 \(100\.1 to 100\.1\)/);
    expect(checkSignals(late, [{ pin: "led0", measure: "toggle_ms", expect: 100 }])[0]!.text).toBe("PASS pin led0 toggle_ms: measured 100.1, required 100 within 2 %");
  });
  it("says of an upload that did not happen that it was not uploaded, and names where each command downloads from", () => {
    const up = arduinoMissing("tool", undefined, "uploading");
    expect(up).toMatch(/tell the person Deployable did not upload it\.$/);
    expect(up).toContain("the first downloads arduino-cli's installer from raw.githubusercontent.com");
    expect(arduinoMissing("core", undefined, "building")).toMatch(/tell the person Deployable did not build it\.$/);
  });
  it("a tool that is not installed is said without the words 'bridge process', and a planned board keeps the person's spelling", async () => {
    const b = await bench();
    const p = await b.call("plan", plan("PlatformIO project for an ESP32 dev board with the Arduino framework:", "print 'hello' every 500 ms.", "500 ms", "serial", { board: "Arduino Uno" }));
    expect(p.isError, p.text).toBe(false);
    expect(p.text).toMatch(/Board: Arduino Uno\./);
    expect(p.text).not.toContain("Arduino_Uno");
    await b.put({ "platformio.ini": "[env:esp32dev]\nplatform = espressif32\nboard = esp32dev\nframework = arduino\n", "src/main.cpp": "#include <Arduino.h>\nvoid setup() {}\nvoid loop() {}\n" });
    const saved = process.env.PATH;
    process.env.PATH = "/nonexistent";
    try {
      const built = await b.call("build", {});
      expect(built.text).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE: building this platformio project \(it needs pio, which is not installed on this computer or not on its PATH\)/);
      expect(built.text).not.toMatch(/bridge process/);
    } finally {
      process.env.PATH = saved;
    }
    await rm(b.root, { recursive: true, force: true });
  });
  it("a bare-metal project that is built is not said to be still being written", async () => {
    const b = await bench();
    const p = await b.call("plan", plan("A bare-metal C project with my own Makefile for an STM32F103 blue pill, no HAL and no RTOS:", "toggle PC13 every 500 ms.", "500 ms", "measure", { part: "STM32F103C8" }));
    expect(p.isError, p.text).toBe(false);
    expect(p.text).not.toContain("another language");
    await b.put({ Makefile: "all:\n\t@echo built\n", "main.c": "int main(void) { for (;;) { } }\n" });
    expect(await b.page()).toContain("Claude is writing the code in bare metal");
    const built = await b.call("build", { system: "make" });
    expect(built.isError, built.text).toBe(false);
    const html = await b.page();
    expect(html).not.toContain("Claude is writing the code in bare metal");
    expect(html).toContain("The code is built. Put it on your board, then tell Claude what you see there.");
    await rm(b.root, { recursive: true, force: true });
  });
});

// On Zephyr's native_sim board, where Zephyr is installed, through the verify tool as an agent calls it.
describe.skipIf(!findZephyr())("F1, F2, F3 on a real simulated run", () => {
  const CMAKE = "cmake_minimum_required(VERSION 3.20.0)\nfind_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})\nproject(app)\ntarget_sources(app PRIVATE src/main.c)\n";
  const blink = (wait: string) => `#include <zephyr/kernel.h>
#include <zephyr/drivers/gpio.h>
#define HALF_MS 100
static const struct gpio_dt_spec led = GPIO_DT_SPEC_GET(DT_ALIAS(led0), gpios);
int main(void)
{
	gpio_pin_configure_dt(&led, GPIO_OUTPUT_INACTIVE);
	while (1) {
		gpio_pin_toggle_dt(&led);
		${wait}
	}
	return 0;
}
`;
  it("F1 (and F9): a loop that toggles without sleeping keeps its explanation, and the page says the panel is of an older run", async () => {
    const b = await bench();
    const p = await b.call("plan", {
      request: "No board. Blink the LED: 100 ms on, 100 ms off.",
      stated: ['S1 | "No board." | context', 'S2 | "Blink the LED: 100 ms on, 100 ms off." | 100 ms, 100 ms'],
      requirements: [{ title: "Blink", statement: "led0 is on for HALF_MS and off for HALF_MS, over and over.", from: "S2", method: "simulate" }],
      values: [{ name: "HALF_MS", value: "100", unit: "ms", from: "S2" }],
    });
    expect(p.isError, p.text).toBe(false);
    const checks = [{ requirement: "R1", pin: "led0", measure: "high_ms", expect: 100 }, { requirement: "R1", pin: "led0", measure: "low_ms", expect: 100 }];
    await b.put({ "CMakeLists.txt": CMAKE, "prj.conf": "CONFIG_GPIO=y\n", "src/main.c": blink("k_msleep(HALF_MS);") });
    const good = await b.call("verify", { seconds: 3, open: false, checks });
    expect(good.text).toMatch(/^RESULT \(simulated run, not hardware\): 1 of 1 requirements? pass on this code\./);
    await b.put({ "src/main.c": blink("for (volatile uint32_t i = 0; i < 4000000u; i++) {\n\t\t}") });
    const spin = await b.call("verify", { seconds: 3, open: false, checks });
    expect(spin.isError).toBe(true);
    const lines = spin.text.split("\n");
    expect(lines[0]).toBe("RESULT: the program built but its simulated run did not finish, so nothing was decided:");
    // The reason, the cause and what to change are all there, at the top, and the reply is short.
    expect(lines.slice(0, 6).join("\n")).toMatch(/its simulated run hung: simulated time stopped advancing at 0 ms/);
    expect(spin.text).toContain("Why: on the simulated board, time moves only while the program sleeps or waits");
    expect(spin.text).toContain("What to change: sleep until the next deadline");
    expect(spin.text).toMatch(/\n +0 ms {2}led0 changed \d+ times within this instant, ending at [01] \(no simulated time passed between them\)/);
    expect(lines.filter((l) => /led0 -> [01]$/.test(l)).length).toBeLessThan(5);
    expect(lines.length).toBeLessThan(45);
    expect(spin.text).not.toContain("NaN");
    expect(spin.text).toContain("a simulated run that decided nothing]");
    const html = await b.page();
    // Where cppcheck is on this computer, its findings are records of their own, and the runs are numbered past them.
    expect(html).toMatch(/<b>This is an older run \(E\d+\), not the latest\.<\/b> The latest attempt \(E\d+\) did not finish/);
    expect(html).not.toMatch(/<ul class="checks measured[^"]*"><li class="ok">/);
    await rm(b.root, { recursive: true, force: true });
  }, 600_000);

  const fan = (inverted: boolean) => `#include <zephyr/kernel.h>
#include <zephyr/drivers/gpio.h>
#include <zephyr/drivers/sensor.h>
#include <zephyr/sys/printk.h>
#define POLL_MS 50
#define FAN_ON_ABOVE_C 30
static const struct device *const temp = DEVICE_DT_GET(DT_ALIAS(ambient_temp0));
static const struct gpio_dt_spec fan = GPIO_DT_SPEC_GET(DT_ALIAS(led1), gpios);
int main(void)
{
	if (!device_is_ready(temp)) { printk("sensor not ready\\n"); return 0; }
	gpio_pin_configure_dt(&fan, GPIO_OUTPUT_INACTIVE);
	int on = -1;
	int64_t next = k_uptime_get();
	while (1) {
		struct sensor_value v;
		if (sensor_sample_fetch(temp) == 0 && sensor_channel_get(temp, SENSOR_CHAN_AMBIENT_TEMP, &v) == 0) {
			int want = ${inverted ? "!" : ""}(sensor_value_to_milli(&v) > FAN_ON_ABOVE_C * 1000);
			if (want != on) { on = want; gpio_pin_set_dt(&fan, on); printk("fan %s\\n", on ? "on" : "off"); }
		}
		next += POLL_MS;
		k_sleep(K_TIMEOUT_ABS_MS(next));
	}
	return 0;
}
`;
  it("F2 and F3: an inverted fan fails 'turns on above 30 °C'; a check with no direction, or of a part past the run's end, is not judged", async () => {
    const b = await bench();
    const p = await b.call("plan", {
      request: "No board. Above 30 °C turn the fan pin on within 100 ms; when it is back at 30 °C or below turn it off within 100 ms.",
      stated: ['S1 | "No board." | context', 'S2 | "Above 30 °C turn the fan pin on within 100 ms;" | 30 °C, 100 ms', 'S3 | "when it is back at 30 °C or below turn it off within 100 ms." | 30 °C, 100 ms'],
      requirements: [
        { title: "Fan on", statement: "When ambient_temp0 rises above FAN_ON_ABOVE_C, led1 (the fan pin) turns on within REACT_MAX_MS.", from: "S2", method: "simulate" },
        { title: "Fan off", statement: "When ambient_temp0 falls to FAN_ON_ABOVE_C or below, led1 (the fan pin) turns off within REACT_MAX_MS.", from: "S3", method: "simulate" },
      ],
      values: [{ name: "FAN_ON_ABOVE_C", value: "30", unit: "°C", from: "S2, S3" }, { name: "REACT_MAX_MS", value: "100", unit: "ms", from: "S2, S3" }],
    });
    expect(p.isError, p.text).toBe(false);
    const inputs = [{ name: "ambient_temp0", atMs: 0, value: 25 }, { name: "ambient_temp0", atMs: 1000, value: 31 }, { name: "ambient_temp0", atMs: 2000, value: 20, rampMs: 2000 }];
    const on = { requirement: "R1", pin: "led1", after: "ambient_temp0", above: 30, measure: "delay_ms", op: "<=", expect: 100 };
    const off = { requirement: "R2", pin: "led1", after: "ambient_temp0", below: 30, measure: "delay_ms", op: "<=", expect: 100 };
    await b.put({ "CMakeLists.txt": CMAKE, "prj.conf": "CONFIG_GPIO=y\nCONFIG_SENSOR=y\nCONFIG_PRINTK=y\n", "src/main.c": fan(true) });

    // The checks the finding passed the inverted fan with: now not judged, and neither requirement decided.
    const vague = await b.call("verify", { seconds: 5, open: false, inputs, checks: [on, off] });
    expect(vague.text).toMatch(/^RESULT \(simulated run, not hardware\): 0 of 2 requirements pass on this code; not decided: R1, R2\. 2 checks were NOT JUDGED: fix the check/);
    expect(vague.text).toMatch(/\nNOT JUDGED pin led1 delay_ms after ambient_temp0 above 30: the check does not say which way led1 must go/);
    expect(vague.text).toMatch(/\nR1: not decided: its check was NOT JUDGED \(a fault of the check, not of the code\)/);
    expect(vague.text).not.toMatch(/R[12]: (pass|fail), decided by rule/);
    expect(vague.text).not.toContain("FAILING");

    // With the direction the words give, the inverted fan fails both; F3: a part past the run's end and one that
    // ends before it starts are faults of the check, and do not fail the code.
    const inv = await b.call("verify", { seconds: 5, open: false, inputs, checks: [
      { ...on, to: 1 }, { ...off, to: 0 },
      { requirement: "R2", pin: "led1", measure: "changes", fromMs: 4100, toMs: 9000, expect: 0 },
      { requirement: "R2", pin: "led1", measure: "changes", fromMs: 4500, toMs: 4200, expect: 0 },
    ] });
    expect(inv.text).toMatch(/^RESULT \(simulated run, not hardware\): 0 of 2 requirements pass on this code; FAILING: R1 \(Fan on\), R2 \(Fan off\)\. 2 checks failed: [^\n]* 2 checks were NOT JUDGED: fix the check/);
    expect(inv.text).toMatch(/\nFAIL pin led1 delay_ms to 1 after ambient_temp0 above 30: /);
    expect(inv.text).toMatch(/\nFAIL pin led1 delay_ms to 0 after ambient_temp0 below 30: /);
    expect(inv.text).toMatch(/the opposite of what the check asks/);
    expect(inv.text).toMatch(/\nNOT JUDGED pin led1 changes, from 4100 ms to 9000 ms: the run covered only 5 s, so 9000 ms is past its end\. This is a fault of the check, not of the code: fix the check \(run for longer with seconds, or name a part inside the run\)\./);
    expect(inv.text).toMatch(/\nNOT JUDGED pin led1 changes, from 4500 ms to 4200 ms: fromMs \(4500\) is not before toMs \(4200\)[^\n]*fix the check \(swap fromMs and toMs\)\./);
    expect(inv.text).toMatch(/\nR1: fail, decided by rule/);

    // The fan the right way round passes the same checks; the unusable parts alone leave R2 undecided, not failed.
    await b.put({ "src/main.c": fan(false) });
    const part = await b.call("verify", { seconds: 5, open: false, inputs, checks: [{ ...on, to: 1 }, { requirement: "R2", pin: "led1", measure: "changes", fromMs: 4100, toMs: 9000, expect: 0 }] });
    expect(part.text).toMatch(/^RESULT \(simulated run, not hardware\): 1 of 2 requirements pass on this code; not decided: R2\. 1 check was NOT JUDGED: fix the check/);
    expect(part.text).toMatch(/\nR2: not decided: its check was NOT JUDGED/);
    expect(part.text).not.toContain("FAILING");
    const good = await b.call("verify", { seconds: 5, open: false, inputs, checks: [{ ...on, to: 1 }, { ...off, to: 0 }] });
    expect(good.text).toMatch(/^RESULT \(simulated run, not hardware\): 2 of 2 requirements pass on this code\./);
    expect(good.text).toMatch(/\nPASS pin led1 delay_ms to 1 after ambient_temp0 above 30: measured 0, required <= 100 \(a limit: no tolerance beyond the run's 0\.1 ms time step\)/);
    expect(good.text).toMatch(/\nPASS pin led1 delay_ms to 0 after ambient_temp0 below 30: measured \d+(\.\d)?, required <= 100 /);
    // F8: the page has the sensor that drove the run.
    expect(await b.page()).toMatch(/"n":"ambient_temp0","k":"sen"/);
    await rm(b.root, { recursive: true, force: true });
  }, 600_000);
});
