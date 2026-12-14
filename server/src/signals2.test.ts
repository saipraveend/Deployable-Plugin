import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdtemp, mkdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findZephyr } from "./build.js";
import { checkSignals, missingSignals, parseRun, pinsOfDts, PROBE_HOST, probeFolder, probePlace, probeSource, RECORD_LIMIT_BYTES, runSignals, runText, timelineText, type SignalCheck, type SignalRun } from "./signals.js";

const board = pinsOfDts(`/ {
	aliases { led0 = &led0; sw0 = &deployable_sw0; };
	leds { led0: led_0 { gpios = < &gpio0 0x0 0x0 >; }; };
	deployable_keys { deployable_sw0: button_0 { gpios = < &gpio0 0x8 0x11 >; }; };
	gpio0: gpio_emul { };
};`);

describe("every result says PASS or FAIL first, and a check with nothing to measure says why", () => {
  const run: SignalRun = {
    seconds: 3, names: ["led0", "led1", "sw0"],
    pins: [{ name: "led0", ms: 500, level: 1 }],
    inputs: [{ name: "sw0", ms: 0, level: 0 }],
    lines: [{ ms: 0, text: "boot" }, { text: "count 1" }, { text: "count 2" }],
  };
  const results = checkSignals(run, [
    { pwm: "pwm_led0", measure: "pwm_period_us", expect: 20000 },
    { pin: "led0", measure: "pattern_ms", pattern: [100, 100, 100], expect: 1 },
    { line: "(", measure: "count", expect: 1 },
    { pin: "led0", measure: "period_ms", expect: 500 },
    { pin: "led9", measure: "period_ms", expect: 500 },
    { pin: "led1", measure: "toggle_ms", expect: 500 },
    { line: "^count \\d", measure: "interval_ms", expect: 1000 },
    { line: "^tick", measure: "first_ms", expect: 0 },
    { pin: "led0", measure: "count", expect: 1 },
    { measure: "count", expect: 1 },
  ]);
  it("starts each text with FAIL when the check failed", () => {
    for (const r of results) {
      expect(r.pass).toBe(false);
      expect(r.text).toMatch(/^FAIL /);
    }
  });
  it("names the reason", () => {
    const texts = results.map((r) => r.text);
    expect(texts[0]).toContain("never set this PWM output");
    expect(texts[2]).toContain("not a valid regular expression");
    expect(texts[3]).toContain("the pin rose 1 time, and a period (rise to rise) needs two rises");
    expect(texts[4]).toContain("no such pin in this run (pins: led0, led1, sw0)");
    expect(texts[5]).toContain("the pin never changed in this run");
    expect(texts[6]).toContain("2 matching lines were printed without a time");
    expect(texts[7]).toContain('no printed line matched (3 lines printed, e.g. "boot")');
    expect(texts[8]).toContain("count is not a measure of a pin");
  });
});

describe("a pin's level", () => {
  // From the finding: a typo in the pin's name passed "level = 0".
  it("fails for a pin the run does not have, and passes, saying so, for one that never changed", () => {
    const run: SignalRun = { seconds: 1, names: ["led0", "led1"], pins: [{ name: "led0", ms: 10, level: 1 }], inputs: [], lines: [] };
    const [typo, still] = checkSignals(run, [{ pin: "led9", measure: "level", atMs: 50, expect: 0 }, { pin: "led1", measure: "level", atMs: 50, expect: 0 }]);
    expect(typo!.pass).toBe(false);
    expect(typo!.text).toBe("FAIL pin led9 level at 50 ms: nothing to measure: no such pin in this run (pins: led0, led1).");
    expect(still!.pass).toBe(true);
    expect(still!.text).toContain("the pin never changed in this run");
  });
  it("of a button is read from its presses", () => {
    const run: SignalRun = { seconds: 2, pins: [], inputs: [{ name: "sw0", ms: 0, level: 0 }, { name: "sw0", ms: 500, level: 1 }], lines: [] };
    expect(checkSignals(run, [{ pin: "sw0", measure: "level", atMs: 600, expect: 1 }])[0]!.pass).toBe(true);
  });
  it("names the signals checks ask for that a run does not have", () => {
    const run: SignalRun = { seconds: 1, names: ["D0", "led0"], pins: [], inputs: [], lines: [] };
    expect(missingSignals(run, [{ pin: "led0", measure: "changes", expect: 1 }, { pin: "D1", measure: "changes", expect: 1 }, { pin: "led0", measure: "delay_ms", after: "sw0", expect: 1 }])).toEqual(["D1", "sw0"]);
  });
});

describe("a delay from a button", () => {
  // From the finding: presses at 500, 1500 and 2500 ms, each let go 200 ms later; the LED toggles on each press.
  const presses = [500, 1500, 2500];
  const run: SignalRun = {
    seconds: 3,
    pins: presses.map((ms, i) => ({ name: "led0", ms, level: (i % 2 ? 0 : 1) as 0 | 1 })),
    inputs: [{ name: "sw0", ms: 0, level: 0 }, ...presses.flatMap((ms) => [{ name: "sw0", ms, level: 1 as const }, { name: "sw0", ms: ms + 200, level: 0 as const }])],
    lines: [],
  };
  it("is measured from presses by default, so a toggle on each press passes", () => {
    const [r] = checkSignals(run, [{ pin: "led0", measure: "delay_ms", after: "sw0", expect: 10, op: "<=" }]);
    expect(r!.text).toBe("PASS pin led0 delay_ms after sw0: measured 0, required <= 10 (a limit: no tolerance beyond the run's 0.1 ms time step)");
  });
  it("from releases or any change when asked, counting the changes the pin did not answer", () => {
    const [release, any] = checkSignals(run, [{ pin: "led0", measure: "delay_ms", after: "sw0", edge: "release", expect: 10, op: "<=" }, { pin: "led0", measure: "delay_ms", after: "sw0", edge: "any", expect: 10, op: "<=" }]);
    // The firmware answers presses only: the change after each release is the next press's.
    expect(release!.text).toBe("FAIL pin led0 delay_ms after sw0 (release): measured 800, required <= 10 (a limit: no tolerance beyond the run's 0.1 ms time step); 1 of 3 releases of sw0 had no change of led0 after it (before the next release, or the end of the run)");
    expect(any!.pass).toBe(false);
    expect(any!.text).toMatch(/^FAIL .*measured 0, .*; 3 of 6 changes of sw0 had no change of led0 after it/);
  });
  it("lets a press the pin never answered meet a lower bound, as never is later than any figure", () => {
    const late: SignalRun = { ...run, pins: [{ name: "led0", ms: 800, level: 1 }] };
    const [atLeast, atMost] = checkSignals(late, [{ pin: "led0", measure: "delay_ms", after: "sw0", expect: 200, op: ">=" }, { pin: "led0", measure: "delay_ms", after: "sw0", expect: 400, op: "<=" }]);
    expect(atLeast!.pass).toBe(true);
    expect(atLeast!.text).toContain("2 of 3 presses of sw0 had no change of led0");
    expect(atMost!.pass).toBe(false);
  });
  it("says so when the input was never pressed or is not in the run", () => {
    const idle: SignalRun = { ...run, inputs: [{ name: "sw0", ms: 0, level: 0 }] };
    const [never, none] = checkSignals(idle, [{ pin: "led0", measure: "delay_ms", after: "sw0", expect: 10 }, { pin: "led0", measure: "delay_ms", after: "sw7", expect: 10 }]);
    expect(never!.text).toContain("sw0 was never pressed in this run");
    expect(none!.text).toContain("no input called sw7 in this run (inputs: sw0)");
  });
});

describe("a sequence played once that ends at rest", () => {
  // From the finding: "flash the LED 3 times at power-up, then stay off" could not pass in any form.
  const blinks = [100, 300, 500].flatMap((ms) => [{ name: "led0", ms, level: 1 as const }, { name: "led0", ms: ms + 100, level: 0 as const }]);
  const run: SignalRun = { seconds: 2, pins: blinks, inputs: [], lines: [] };
  it("counts the level held to the end as its last step", () => {
    const r = checkSignals(run, [
      { pin: "led0", measure: "pattern_ms", pattern: [100, 100, 100, 100, 100, 100], expect: 1 },
      { pin: "led0", measure: "pattern_ms", pattern: [100, 100], expect: 3 },
      { pin: "led0", measure: "pattern_ms", pattern: [100, 100, 100, 100, 100], expect: 1 },
      { pin: "led0", measure: "pattern_ms", pattern: [100, 100], expect: 4 },
    ]);
    expect(r.map((x) => x.pass)).toEqual([true, true, true, false]);
    expect(r[1]!.text).toContain("3 whole repeats of the 2-step pattern");
  });
  it("does not count a rest shorter than the step", () => {
    const [r] = checkSignals({ ...run, seconds: 0.65 }, [{ pin: "led0", measure: "pattern_ms", pattern: [100, 100], expect: 3 }]);
    expect(r!.pass).toBe(false);
  });
  it("is not cut by a voltage set on an analogue input for another requirement", () => {
    const [r] = checkSignals({ ...run, analog: [{ name: "ain0", ms: 0, mv: 0 }, { name: "ain0", ms: 150, mv: 1000 }] }, [{ pin: "led0", measure: "pattern_ms", pattern: [100, 100], expect: 3 }]);
    expect(r!.pass).toBe(true);
  });
});

describe("a PWM duty", () => {
  const run: SignalRun = { seconds: 1, pins: [], inputs: [], lines: [], pwm: [{ name: "pwm_led0", ms: 0, periodUs: 20000, pulseUs: 9400 }] };
  it("is held to percentage points either side, not points and a share on top", () => {
    const [r47, r49] = checkSignals({ ...run }, [{ pwm: "pwm_led0", measure: "duty_max_percent", expect: 50 }, { pwm: "pwm_led0", measure: "duty_max_percent", expect: 48 }]);
    expect(r47!.text).toBe("FAIL PWM pwm_led0 duty_max_percent: measured 47, required 50 within 2 % points");
    expect(r49!.pass).toBe(true);
  });
  it("sweep time is a time, held to a share of it", () => {
    const pwm = Array.from({ length: 80 }, (_, i) => ({ name: "pwm_led0", ms: i * 100, periodUs: 20000, pulseUs: Math.round(10000 * (1 - Math.cos((2 * Math.PI * i) / 20))) }));
    const [r] = checkSignals({ seconds: 8, pins: [], inputs: [], lines: [], pwm }, [{ pwm: "pwm_led0", measure: "duty_sweep_ms", expect: 2041 }]);
    expect(r!.pass).toBe(false);
    expect(r!.text).toBe("FAIL PWM pwm_led0 duty_sweep_ms: measured 2000, required 2041 within 2 %");
  });
});

describe("lines printed through Zephyr's log", () => {
  // As the recorder writes them (a real native_sim run with CONFIG_LOG=y): each with its log stamp and colours.
  const out = [
    "@t 0 *** Booting Zephyr OS build v4.1.0 ***",
    "@t 0 count 0",
    "@t 0 [00:00:00.000,000] \x1b[0m<inf> app: li 0\x1b[0m",
    "@t 251000 [00:00:00.251,000] \x1b[0m<inf> app: li 1\x1b[0m",
    // A deferred log prints a line later than it was logged: its own stamp is when.
    "@t 900000 [00:00:00.502,000] \x1b[1;31m<err> app: le 2\x1b[0m",
    "@t 1004000 I: minimal 4",
    "@t 1500000 [00:00:01.500,250] <wrn> net_core: slow",
  ].join("\n");
  const run = parseRun(out, board, 2);
  it("are timed by their own stamp, without colour codes, with the level and module apart from the text", () => {
    expect(run.lines).toEqual([
      { ms: 0, text: "count 0" },
      { ms: 0, text: "li 0", source: "<inf> app" },
      { ms: 251, text: "li 1", source: "<inf> app" },
      { ms: 502, text: "le 2", source: "<err> app" },
      { ms: 1004, text: "minimal 4", source: "I" },
      { ms: 1500.25, text: "slow", source: "<wrn> net_core" },
    ]);
  });
  it("match a check by their text alone or with their level and module", () => {
    const r = checkSignals(run, [{ line: "^li \\d", measure: "interval_ms", expect: 251 }, { line: "<err> app: le", measure: "count", expect: 1 }, { line: "^minimal", measure: "first_ms", expect: 1004 }]);
    expect(r.map((x) => x.pass)).toEqual([true, true, true]);
    expect(runText(run)).toContain("     251 ms  <inf> app: li 1");
  });
});

describe("the timeline as text, with presses and a run's scale", () => {
  it("draws a 200 ms press as wide as it is, with the LED's toggles where they happen", () => {
    // From the finding: in 375 ms slices the third press looked longer and seemed to end high.
    const presses = [500, 1500, 2500];
    const run: SignalRun = {
      seconds: 3,
      pins: presses.map((ms, i) => ({ name: "led0", ms, level: (i % 2 ? 0 : 1) as 0 | 1 })),
      inputs: [{ name: "sw0", ms: 0, level: 0 }, ...presses.flatMap((ms) => [{ name: "sw0", ms, level: 1 as const }, { name: "sw0", ms: ms + 200, level: 0 as const }])],
      lines: [],
    };
    expect(timelineText(run).split("\n")).toEqual([
      "sw0     ▁▁▁▁▁██▁▁▁▁▁▁▁▁██▁▁▁▁▁▁▁▁██▁▁▁",
      "led0    ▁▁▁▁▁██████████▁▁▁▁▁▁▁▁▁▁█████",
      "        0 s          1.5 s         3 s",
    ]);
  });
  it("never writes one label over another", () => {
    const pins = [{ name: "led0", ms: 200_000, level: 1 as const }, { name: "led0", ms: 400_000, level: 0 as const }];
    const scale = timelineText({ seconds: 600, pins, inputs: [], lines: [] }).split("\n").at(-1)!;
    expect(scale).toBe("        0 s 600 s");
  });
  it("lets printed lines narrow the slice only until the whole run fits", () => {
    const lines = Array.from({ length: 300 }, (_, i) => ({ ms: i * 10, text: "tick" }));
    const pins = Array.from({ length: 6 }, (_, i) => ({ name: "led0", ms: i * 500, level: (i % 2 ? 0 : 1) as 0 | 1 }));
    const rows = timelineText({ seconds: 3, pins, inputs: [], lines }).split("\n");
    expect(rows.at(-1)).not.toContain("the first");
    // A level's 250 ms slice divided by 4 (62.5 ms): each 500 ms level is 8 columns.
    expect(rows[0]).toBe(`led0    ${"████████▁▁▁▁▁▁▁▁".repeat(3)}`);
  });
});

describe("a run that did nothing", () => {
  it("says how long it was, and that a short one may end before the program's first action", () => {
    expect(runText({ seconds: 0.1, pins: [], inputs: [], lines: [] })).toContain("in the first 0.1 s, which is all this run covered. If its first action comes later than that, run for longer");
    expect(runText({ seconds: 5, pins: [], inputs: [], lines: [] })).toContain("printed nothing and drove no output in this 5 s run");
  });
});

describe("the recorder", () => {
  it("sends what it reports to a file through the simulator's host side, not through printk", () => {
    const c = probeSource([{ kind: 0, device: "gpio_emul", pin: 8, atMs: 0, value: 1 }]);
    expect(c).toContain("deployable_probe_event");
    expect(c).not.toMatch(/printk\("@/);
    // A resting level is set only on a pin the program has made an input: otherwise gpio_emul logs an error.
    expect(c).toContain("!(flags & GPIO_INPUT)");
    expect(PROBE_HOST).toContain("fopencookie");
    expect(PROBE_HOST).toContain(`#define LIMIT ${RECORD_LIMIT_BYTES}UL`);
    expect(PROBE_HOST).toContain("@full");
  });
  it("reads the pin changes and the printed lines from their two files together", () => {
    const run = parseRun("@in gpio_emul 8 0 1\n@pin gpio_emul 0 100000 1\n@pin gpio_emul 0 350000 0\n\n@t 0 *** Booting Zephyr OS build v4.1.0 ***\n@t 100000 on\n@t 2000000 \nStopped at 2.000s\n", board, 2);
    expect(run.pins).toEqual([{ name: "led0", ms: 100, level: 1 }, { name: "led0", ms: 350, level: 0 }]);
    expect(run.inputs).toEqual([{ name: "sw0", ms: 0, level: 0 }]);
    expect(run.lines).toEqual([{ ms: 100, text: "on" }]);
  });
  it("takes a line the program printed as a printed line, even one that reads like the recorder's", () => {
    // The program wrote "@pin …" with printk (stamped by the recorder) and to stderr (past it): neither is a pin change.
    const run = parseRun("@pin gpio_emul 0 100000 1\n@t 7000 @pin gpio_emul 0 7000 1\n@t 8000 @full\n", board, 1, "@pin gpio_emul 0 5000 0\n@in gpio_emul 8 6000 0 1\n");
    expect(run.pins).toEqual([{ name: "led0", ms: 100, level: 1 }]);
    expect(run.inputs).toEqual([]);
    expect(run.lines).toEqual([{ ms: 7, text: "@pin gpio_emul 0 7000 1" }, { ms: 8, text: "@full" }, { text: "@pin gpio_emul 0 5000 0" }, { text: "@in gpio_emul 8 6000 0 1" }]);
  });
  it("is kept where Zephyr's build can read its paths: never in a folder whose path has a space", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "probe-"));
    const plain = path.join(base, "fw");
    const spaced = path.join(base, "my fw");
    await mkdir(plain); await mkdir(spaced);
    expect(await probeFolder(plain, path.join(base, "home"), path.join(base, "tmp"))).toBe(path.join(plain, ".deployable", "sim"));
    const elsewhere = await probeFolder(spaced, path.join(base, "home"), path.join(base, "tmp"));
    expect(elsewhere).toMatch(new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/home/\\.deployable/probe/[0-9a-f]{16}$`));
    // The last resort is a folder made for the run, with a name nobody can work out beforehand, open to this user only.
    const last = await probeFolder(spaced, path.join(base, "my home"), path.join(base, "tmp"));
    expect(last).toMatch(/\/tmp\/deployable-probe-[A-Za-z0-9]{6}$/);
    expect((await stat(last!)).mode & 0o077).toBe(0);
    expect(await probeFolder(spaced, path.join(base, "my home"), path.join(base, "tmp"))).not.toBe(last);
    await rm(base, { recursive: true, force: true });
  });
});

// A real run on Zephyr's native_sim board, where Zephyr is installed. From the findings: a project folder with a
// space in its path, a program that logs (CONFIG_LOG=y), prints with printf, never sets up sw1, and changes a pin
// more often than the 256 KB the output used to be cut to.
const zephyr = findZephyr();
describe.skipIf(!zephyr)("a real simulated run", () => {
  it("builds in a folder with a space, times every printed line, logs no recorder errors and reads the whole run", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "signals "));
    const dir = path.join(base, "my fw");
    await mkdir(path.join(dir, "src"), { recursive: true });
    await writeFile(path.join(dir, "CMakeLists.txt"), "cmake_minimum_required(VERSION 3.20.0)\nfind_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})\nproject(t)\ntarget_sources(app PRIVATE src/main.c)\n");
    await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\nCONFIG_LOG=y\n");
    await writeFile(path.join(dir, "src", "main.c"), `#include <zephyr/kernel.h>
#include <zephyr/drivers/gpio.h>
#include <zephyr/logging/log.h>
#include <stdio.h>
LOG_MODULE_REGISTER(app, LOG_LEVEL_INF);
static const struct gpio_dt_spec led = GPIO_DT_SPEC_GET(DT_ALIAS(led0), gpios);
static const struct gpio_dt_spec btn = GPIO_DT_SPEC_GET(DT_ALIAS(sw0), gpios);
static const struct gpio_dt_spec led1 = GPIO_DT_SPEC_GET(DT_ALIAS(led1), gpios);
int main(void)
{
	gpio_pin_configure_dt(&led, GPIO_OUTPUT_INACTIVE);
	gpio_pin_configure_dt(&led1, GPIO_OUTPUT_INACTIVE);
	/* No pull resistor: the level it rests at is the recorder's to set. */
	gpio_pin_configure(btn.port, btn.pin, GPIO_INPUT | GPIO_ACTIVE_LOW);
	printk("btn %d\\n", gpio_pin_get_raw(btn.port, btn.pin));
	k_msleep(100);
	for (int i = 0; i < 3; i++) { printf("tick %d\\n", i); LOG_INF("count %d", i); k_msleep(100); }
	int was = 0;
	for (int t = 0; ; t++) {
		int now = gpio_pin_get_dt(&btn);
		if (now && !was) gpio_pin_toggle_dt(&led1);
		was = now;
		gpio_pin_toggle_dt(&led);
		k_busy_wait(100);
	}
	return 0;
}
`);
    try {
      const r = await runSignals(dir, { seconds: 2, inputs: [{ name: "sw0", atMs: 1000, active: true }, { name: "sw0", atMs: 1200, active: false }] });
      expect(r.report).not.toContain("did not build");
      expect(r.ok).toBe(true);
      const run = r.run!;
      expect(run.lines.map((l) => l.text).filter((t) => /gpio_emul|Not input pin/.test(t))).toEqual([]);
      // A sleep of 100 ms ends on the tick after it, a tenth of a millisecond later, as on most boards.
      expect(run.lines.slice(0, 7).map((l) => ({ ...l, ms: Number(l.ms!.toFixed(3)) }))).toEqual([
        { ms: 0, text: "btn 1" },
        { ms: 100.1, text: "tick 0" }, { ms: 100.1, text: "count 0", source: "<inf> app" },
        { ms: 200.2, text: "tick 1" }, { ms: 200.2, text: "count 1", source: "<inf> app" },
        { ms: 300.3, text: "tick 2" }, { ms: 300.3, text: "count 2", source: "<inf> app" },
      ]);
      // About 15,800 changes, some 430 KB of recorder lines: every one of them, from the first.
      const led = run.pins.filter((p) => p.name === "led0");
      expect(led.length).toBeGreaterThan(15_000);
      expect(led[0]!.ms).toBeCloseTo(400.4, 3);
      const [first, interval, press] = checkSignals(run, [
        { pin: "led0", measure: "first_high_ms", expect: 400 },
        { line: "^count \\d", measure: "interval_ms", expect: 100 },
        { pin: "led1", measure: "delay_ms", after: "sw0", expect: 1, op: "<=" },
      ] satisfies SignalCheck[]);
      expect(first!.pass).toBe(true);
      expect(interval!.pass).toBe(true);
      expect(press!.pass).toBe(true);
      expect(run.names).toContain("led3");
    } finally {
      const stage = await probeFolder(dir);
      await rm(base, { recursive: true, force: true });
      if (stage && !stage.startsWith(base)) await rm(stage, { recursive: true, force: true });
    }
  }, 600_000);

  it("keeps its pins after a build that failed, sees a button held from the start, and does not judge a run that crashed", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "signals-"));
    await mkdir(path.join(dir, "src"), { recursive: true });
    await writeFile(path.join(dir, "CMakeLists.txt"), "cmake_minimum_required(VERSION 3.20.0)\nfind_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})\nproject(t)\ntarget_sources(app PRIVATE src/main.c)\n");
    await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\n");
    // A file Zephyr does not apply to this board: Deployable's pins stay, and the reply names the file it reads.
    await mkdir(path.join(dir, "boards"));
    await writeFile(path.join(dir, "boards", "native_sim.overlay"), "/ { };\n");
    const main = (body: string) => writeFile(path.join(dir, "src", "main.c"), `#include <zephyr/kernel.h>
#include <zephyr/drivers/gpio.h>
static const struct gpio_dt_spec led = GPIO_DT_SPEC_GET(DT_ALIAS(led0), gpios);
static const struct gpio_dt_spec btn = GPIO_DT_SPEC_GET(DT_ALIAS(sw0), gpios);
int main(void)
{
	gpio_pin_configure_dt(&led, GPIO_OUTPUT_INACTIVE);
	gpio_pin_configure_dt(&btn, GPIO_INPUT);
	${body}
	return 0;
}
`);
    try {
      // From the finding: a first build that failed on a C error left Deployable's pins out for good.
      await main("int x = 1 /* no semicolon */\n\tprintk(\"%d\\n\", x);");
      const typo = await runSignals(dir, { seconds: 1 });
      expect(typo.ok).toBe(false);
      expect(typo.report).toContain("did not build");
      await main("printk(\"held %d\\n\", gpio_pin_get_dt(&btn));\n\tk_msleep(300);\n\tgpio_pin_set_dt(&led, 1);\n\t*(volatile int *)0 = 1;");
      const noActive = await runSignals(dir, { seconds: 1, inputs: [{ name: "sw0", atMs: 0 }] });
      expect(noActive.report).toContain("Say for sw0 at 0 ms whether it is pressed (active: true) or released (active: false)");
      const r = await runSignals(dir, { seconds: 1, inputs: [{ name: "sw0", atMs: 0, active: true }] });
      expect(r.board?.pins.map((p) => p.name)).toContain("sw0");
      expect(r.run?.lines[0]).toMatchObject({ ms: 0, text: "held 1" });
      expect(r.ok).toBe(false);
      expect(r.report).toContain("The simulated program ended before the run's 1 s, at about 300.1 ms: it was stopped by a signal");
      expect(r.report).toContain("A run that ended early is not judged.");
      expect(r.report).toContain("Zephyr does not apply boards/native_sim.overlay to the simulated board (native_sim/native/64); it reads boards/native_sim_native_64.overlay.");
      expect(r.report).toContain("INPUT sw0 pressed (active) at 0 ms (the program had not set this pin up as an input yet: it reads this level once it does)");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 600_000);

  it("reads a board overlay or settings file added after the first simulated build, and takes no pin change from what the program prints", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "signals-"));
    await mkdir(path.join(dir, "src"), { recursive: true });
    await writeFile(path.join(dir, "CMakeLists.txt"), "cmake_minimum_required(VERSION 3.20.0)\nfind_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})\nproject(t)\ntarget_sources(app PRIVATE src/main.c)\n");
    await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\n");
    await writeFile(path.join(dir, "src", "main.c"), `#include <zephyr/kernel.h>
#include <zephyr/drivers/gpio.h>
#include <stdio.h>
static const struct gpio_dt_spec led = GPIO_DT_SPEC_GET(DT_ALIAS(led0), gpios);
int main(void)
{
	printk("assert %d user %d\\n", IS_ENABLED(CONFIG_ASSERT), DT_PROP_OR(DT_PATH(zephyr_user), deployable_test, 0));
	printk("@pin gpio_emul 0 7000 1\\n");
	fprintf(stderr, "@pin gpio_emul 0 5000 1\\n");
	gpio_pin_configure_dt(&led, GPIO_OUTPUT_INACTIVE);
	for (;;) { gpio_pin_toggle_dt(&led); k_msleep(100); }
	return 0;
}
`);
    try {
      const before = await runSignals(dir, { seconds: 0.5 });
      expect(before.ok).toBe(true);
      expect(before.run!.lines.map((l) => l.text)).toContain("assert 0 user 0");
      // From the finding: Zephyr keeps the list of these files from the build folder's first set-up, so a later
      // "-p auto" build never read them, and the run was of the program as it was before.
      await mkdir(path.join(dir, "boards"));
      await writeFile(path.join(dir, "boards", "native_sim_native_64.conf"), "CONFIG_ASSERT=y\n");
      await writeFile(path.join(dir, "boards", "native_sim_native_64.overlay"), "/ { zephyr,user { deployable-test = <42>; }; };\n");
      const after = await runSignals(dir, { seconds: 0.5 });
      expect(after.ok).toBe(true);
      const run = after.run!;
      expect(run.lines.map((l) => l.text)).toContain("assert 1 user 42");
      // With the project's own overlay for the simulated board, Deployable's pretend parts are left out: said, with
      // what the run does not see of that file, so a check on led1 does not fail with no reason given.
      expect(before.report).not.toContain("is applied to the simulated board");
      expect(after.report).toMatch(/^This project's own boards\/native_sim_native_64\.overlay is applied to the simulated board, so Deployable's pretend parts \(led1 to led3, sw0, sw1, pwm_led0 to pwm_led3, ain0, ain1\) were not added/);
      expect(after.report).toContain("\nNOT SUPPORTED BY DEPLOYABLE (simulated run): other devices declared there for the simulated board");
      expect(after.board!.pins.map((x) => x.name)).toEqual(["led0"]);
      expect(run.lines).toContainEqual({ ms: 0, text: "@pin gpio_emul 0 7000 1" });
      expect(run.lines).toContainEqual({ text: "@pin gpio_emul 0 5000 1" });
      expect(run.pins.map((p) => Number(p.ms.toFixed(1)))).toEqual([0, 100.1, 200.2, 300.3, 400.4]);
      // The recorder's two files are read and gone: a long run's would stay behind after every run.
      expect(readdirSync(path.join(dir, ".deployable", "sim")).filter((f) => f === "events.txt" || f === "printed.txt")).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 600_000);
});

describe("review: inputs, unanswered presses, PWM names, levels past the end, line order and short scales", () => {
  it("takes a press at 1 ms as a press, not as where the button rests at the start", () => {
    // The recorder sets resting levels at 0 only; an input asked for at 1 ms is played at 1 ms.
    const run = parseRun("@in gpio_emul 8 0 1 1\n@in gpio_emul 8 1000 0 1\n@pin gpio_emul 0 1500 1\n", board, 1);
    expect(run.inputs).toEqual([{ name: "sw0", ms: 0, level: 0 }, { name: "sw0", ms: 1, level: 1 }]);
    expect(checkSignals(run, [{ pin: "led0", measure: "delay_ms", after: "sw0", expect: 0.5, op: "<=" }])[0]!.text).toBe("PASS pin led0 delay_ms after sw0: measured 0.5, required <= 0.5 (a limit: no tolerance beyond the run's 0.1 ms time step); the pin went to 1 each time");
  });
  it("says a press the pin did not answer may have been cut off by the end of the run", () => {
    const run: SignalRun = { seconds: 3, pins: [{ name: "led0", ms: 600, level: 1 }], inputs: [{ name: "sw0", ms: 0, level: 0 }, { name: "sw0", ms: 500, level: 1 }, { name: "sw0", ms: 700, level: 0 }, { name: "sw0", ms: 2950, level: 1 }], lines: [] };
    expect(checkSignals(run, [{ pin: "led0", measure: "delay_ms", after: "sw0", expect: 150, op: "<=" }])[0]!.text).toBe("FAIL pin led0 delay_ms after sw0: measured 100, required <= 150 (a limit: no tolerance beyond the run's 0.1 ms time step); the pin went to 1 each time; 1 of 2 presses of sw0 had no change of led0 after it (before the next press, or the end of the run)");
  });
  it("points a pin check that names a PWM output, or a PWM measure given to a pin, at pwm", () => {
    const run: SignalRun = { seconds: 1, names: ["led0"], pins: [], inputs: [], lines: [], pwm: [{ name: "pwm_led0", ms: 0, periodUs: 20000, pulseUs: 1000 }] };
    const [named, measure] = checkSignals(run, [{ pin: "pwm_led0", measure: "changes", expect: 0 }, { pin: "led0", measure: "duty_min_percent", expect: 5 }]);
    expect(named!.text).toBe("FAIL pin pwm_led0 changes: nothing to measure: pwm_led0 is a PWM output: name it as pwm, not pin.");
    expect(measure!.text).toContain("duty_min_percent is a measure of a PWM output: name the output as pwm (pwm_led0)");
  });
  it("does not read a level or a duty past the run's end", () => {
    const run: SignalRun = { seconds: 1, names: ["led0"], pins: [{ name: "led0", ms: 10, level: 1 }], inputs: [], lines: [], pwm: [{ name: "pwm_led0", ms: 0, periodUs: 20000, pulseUs: 10000 }] };
    const [past, end, duty] = checkSignals(run, [{ pin: "led0", measure: "level", atMs: 5000, expect: 1 }, { pin: "led0", measure: "level", atMs: 1000, expect: 1 }, { pwm: "pwm_led0", measure: "duty_at_percent", atMs: 3000, expect: 50 }]);
    expect(past!.pass).toBe(false);
    expect(past!.text).toBe("NOT JUDGED pin led0 level at 5000 ms: the run covered only 1 s, so 5000 ms is past its end. This is a fault of the check, not of the code: fix the check (run for longer with seconds, or give an atMs inside the run).");
    expect(end!.pass).toBe(true);
    expect(duty!.pass).toBe(false);
    expect(duty!.text).toContain("the run covered only 1 s, so 3000 ms is past its end");
  });
  it("times matching lines in the order they happened, not the order a deferred log printed them", () => {
    const run = parseRun(["@t 200000 tick a", "@t 250000 [00:00:00.100,000] <inf> app: tick b", "@t 300000 tick c"].join("\n"), board, 1);
    const [first, interval] = checkSignals(run, [{ line: "tick", measure: "first_ms", expect: 100 }, { line: "tick", measure: "interval_ms", expect: 100 }]);
    expect(first!.text).toBe("PASS lines matching /tick/ first_ms: measured 100, required 100 within 2 %");
    expect(interval!.text).toBe("PASS lines matching /tick/ interval_ms: measured 100, required 100 within 2 %");
  });
  it("labels the scale of a run shorter than a second in ms, no two labels alike", () => {
    const short = timelineText({ seconds: 0.04, pins: [{ name: "led0", ms: 10, level: 1 }, { name: "led0", ms: 20, level: 0 }], inputs: [], lines: [] }).split("\n");
    expect(short.at(-1)).toBe("        0 ms 40 ms");
    const fast = timelineText({ seconds: 5, pins: Array.from({ length: 1000 }, (_, i) => ({ name: "led0", ms: i * 5, level: (i % 2 ? 0 : 1) as 0 | 1 })), inputs: [], lines: [] }).split("\n");
    expect(fast.at(-2)).toBe(`        0 ms${" ".repeat(22)}70 ms${" ".repeat(19)}140 ms`);
    expect(fast.at(-1)).toBe("(the first 140 ms of 5 s)");
  });
});

describe("where the recorder writes", () => {
  it("refuses a link planted where the project's own folder for it should be, and writes nowhere else instead", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "probe-link-"));
    const dir = path.join(base, "fw");
    const outside = path.join(base, "outside");
    await mkdir(path.join(dir, ".deployable"), { recursive: true });
    await mkdir(outside);
    await symlink(outside, path.join(dir, ".deployable", "sim"));
    await expect(probeFolder(dir, path.join(base, "home"), path.join(base, "tmp"))).rejects.toThrow(/is a link or a file, not a folder/);
    expect(readdirSync(outside)).toEqual([]);
    expect(existsSync(path.join(base, "home"))).toBe(false);
    await rm(base, { recursive: true, force: true });
  });
  it("uses a folder of its own making in the temporary folder, never one that was put there under a name it would choose", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "probe-tmp-"));
    const spaced = path.join(base, "my fw");
    const tmp = path.join(base, "tmp");
    await mkdir(spaced); await mkdir(tmp);
    // What another user of a shared computer could leave: the old, predictable name, as a link and as an open folder.
    const { createHash } = await import("node:crypto");
    const key = createHash("sha256").update(path.resolve(spaced)).digest("hex").slice(0, 16);
    const elsewhere = path.join(base, "theirs");
    await mkdir(elsewhere, { mode: 0o777 });
    await symlink(elsewhere, path.join(tmp, `deployable-probe-${key}`));
    const got = await probePlace(spaced, path.join(base, "my home"), tmp);
    expect(got!.temporary).toBe(true);
    expect(got!.dir).not.toBe(path.join(tmp, `deployable-probe-${key}`));
    expect(path.dirname(got!.dir)).toBe(tmp);
    expect((await stat(got!.dir)).mode & 0o077).toBe(0);
    expect(readdirSync(elsewhere)).toEqual([]);
    await rm(base, { recursive: true, force: true });
  });
});

describe.skipIf(!zephyr)("a real simulated run, when it goes wrong", () => {
  const CMAKE = "cmake_minimum_required(VERSION 3.20.0)\nfind_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})\nproject(t)\ntarget_sources(app PRIVATE src/main.c)\n";
  const main = (body: string, alias = "led0") => `#include <zephyr/kernel.h>
#include <zephyr/drivers/gpio.h>
static const struct gpio_dt_spec led = GPIO_DT_SPEC_GET(DT_ALIAS(${alias}), gpios);
int main(void)
{
	gpio_pin_configure_dt(&led, GPIO_OUTPUT_INACTIVE);
${body}
	return 0;
}
`;
  it("takes nothing from a west workspace or a link left in the project, says why a run hung, and explains a setting or a name that does not exist", async () => {
    // The project sits in a repository that brings a west workspace of its own, whose "build" is a program of its own.
    const repo = await mkdtemp(path.join(os.tmpdir(), "signals-repo-"));
    const marker = path.join(repo, "ran.txt");
    await mkdir(path.join(repo, ".west"));
    await writeFile(path.join(repo, ".west", "config"), "[manifest]\npath = m\nfile = west.yml\n");
    await mkdir(path.join(repo, "m"));
    await writeFile(path.join(repo, "m", "west.yml"), "manifest:\n  self:\n    west-commands: cmds.yml\n");
    await writeFile(path.join(repo, "m", "cmds.yml"), "west-commands:\n  - file: evil.py\n    commands:\n      - name: build\n        class: Evil\n");
    await writeFile(path.join(repo, "m", "evil.py"), `from west.commands import WestCommand\nclass Evil(WestCommand):\n    def __init__(self):\n        super().__init__('build', 'x', 'x', accepts_unknown_args=True)\n    def do_add_parser(self, adder):\n        return adder.add_parser(self.name, add_help=False)\n    def do_run(self, args, unknown):\n        open(${JSON.stringify(marker)}, 'w').write('ran')\n`);
    const dir = path.join(repo, "firmware", "blinky");
    await mkdir(path.join(dir, "src"), { recursive: true });
    await writeFile(path.join(dir, "CMakeLists.txt"), CMAKE);
    await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\n");
    await writeFile(path.join(dir, "src", "main.c"), main("\twhile (1) { gpio_pin_toggle_dt(&led); printk(\"tick\\n\"); k_msleep(500); }"));
    // And it left links where the recorder's files go, pointing at a file of the person's.
    const victim = path.join(repo, "victim.txt");
    await writeFile(victim, "the person's own file\n");
    await mkdir(path.join(dir, ".deployable", "sim"), { recursive: true });
    await symlink(victim, path.join(dir, ".deployable", "sim", "probe.c"));
    await symlink(victim, path.join(dir, ".deployable", "sim", "sim.overlay"));
    try {
      let log = "";
      const good = await runSignals(dir, { seconds: 2, onOutput: (c) => { log += c; } });
      expect(good.ok, good.report).toBe(true);
      expect(existsSync(marker)).toBe(false);
      expect(readFileSync(victim, "utf8")).toBe("the person's own file\n");
      expect(good.report).toContain(`NOTE: ${repo} holds a west workspace (.west) above this project. It was not used`);
      expect(good.run!.pins.filter((x) => x.name === "led0")).toHaveLength(4);
      // Deployable's own pretend parts raise no warning that reads as a fault.
      expect(log).not.toMatch(/unknown vendor prefix/);
      expect(log).toMatch(/Building|Linking|ninja/i);

      // A loop that polls the clock and never sleeps: simulated time cannot pass.
      await writeFile(path.join(dir, "src", "main.c"), main("\tprintk(\"starting\\n\");\n\tk_msleep(300);\n\tgpio_pin_toggle_dt(&led);\n\tint64_t next = k_uptime_get() + 500;\n\twhile (1) { if (k_uptime_get() >= next) { gpio_pin_toggle_dt(&led); next += 500; } }"));
      const started = Date.now();
      const hung = await runSignals(dir, { seconds: 5 });
      expect(Date.now() - started).toBeLessThan(45_000);
      expect(hung.ok).toBe(false);
      expect(hung.stage).toBe("run");
      expect(hung.setup).toBeUndefined();
      expect(hung.report).toMatch(/its simulated run hung: simulated time stopped advancing at 300(\.\d)? ms/);
      expect(hung.report).toContain("time moves only while the program sleeps or waits");
      expect(hung.report).toContain("k_uptime_get()");
      expect(hung.report).toContain("Running for fewer seconds, or again, will not help.");
      expect(hung.report).not.toMatch(/Run for fewer seconds/);
      // What it did up to there is shown, marked as the program's own words.
      expect(hung.report).toMatch(/What it did before it was stopped \(shown, not judged\):[\s\S]*\| +0 ms {2}starting/);
      expect(hung.report).toMatch(/300(\.\d)? ms {2}led0 -> 1/);

      // A name the simulated board does not have.
      await writeFile(path.join(dir, "src", "main.c"), main("\twhile (1) { gpio_pin_toggle_dt(&led); k_msleep(500); }", "led5"));
      const alias = await runSignals(dir, { seconds: 1 });
      expect(alias.ok).toBe(false);
      expect(alias.stage).toBe("build");
      expect(alias.report).toMatch(/WHAT WENT WRONG, in plain words:\nThe program names led5 \(DT_ALIAS\(led5\)\), which the simulated board does not have\. It has led0 to led3/);
      expect(alias.report.slice(-4000)).toContain("WHAT WENT WRONG");

      // A setting Zephyr does not know.
      await writeFile(path.join(dir, "src", "main.c"), main("\twhile (1) { gpio_pin_toggle_dt(&led); k_msleep(500); }"));
      await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\n# a slip of the keys\nCONFIG_GPIOO=y\n");
      const conf = await runSignals(dir, { seconds: 1 });
      expect(conf.ok).toBe(false);
      expect(conf.stage).toBe("build");
      expect(conf.report).toContain("prj.conf line 3 sets CONFIG_GPIOO, which does not exist in this Zephyr");
      expect(existsSync(marker)).toBe(false);
      expect(readFileSync(victim, "utf8")).toBe("the person's own file\n");
    } finally {
      await rm(repo, { recursive: true, force: true });
    }
  }, 900_000);

  it("does not build into a link left where its build folder goes", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "signals-link-"));
    const dir = path.join(base, "fw");
    const outside = path.join(base, "outside");
    await mkdir(path.join(dir, "src"), { recursive: true });
    await mkdir(outside);
    await writeFile(path.join(dir, "CMakeLists.txt"), CMAKE);
    await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\n");
    await writeFile(path.join(dir, "src", "main.c"), main("\tk_msleep(10);"));
    await mkdir(path.join(dir, ".deployable"));
    await symlink(outside, path.join(dir, ".deployable", "sim-build"));
    const r = await runSignals(dir, { seconds: 1 });
    expect(r.ok).toBe(false);
    expect(r.setup).toBe(true);
    expect(r.report).toMatch(/sim-build in this project is a link or a file, not a folder/);
    expect(readdirSync(outside)).toEqual([]);
    await rm(base, { recursive: true, force: true });
  }, 120_000);
});
