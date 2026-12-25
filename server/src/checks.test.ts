import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findZephyr } from "./build.js";
import { timedLines } from "./serial.js";
import { SERIAL_TIME_NOTE, checkSignals, runSignals, serialRun, type SignalCheck, type SignalRun } from "./signals.js";

const one = (run: SignalRun, c: SignalCheck) => checkSignals(run, [c])[0]!;

/** A LED that stays off for a second, blinks every 100 ms until 2 s, and goes on 30 ms after a press at 2000 ms. */
const run: SignalRun = {
  seconds: 5, names: ["led0", "led1", "sw0"],
  pins: [
    ...Array.from({ length: 10 }, (_, i) => ({ name: "led0", ms: 1000 + i * 100, level: (i % 2 ? 0 : 1) as 0 | 1 })),
    { name: "led1", ms: 2030, level: 1 as const },
  ],
  inputs: [{ name: "sw0", ms: 0, level: 0 }, { name: "sw0", ms: 2000, level: 1 }, { name: "sw0", ms: 2300, level: 0 }, { name: "sw0", ms: 4000, level: 1 }],
  lines: [
    { ms: 0, text: "boot" },
    ...[1000, 2000, 3001, 4000].map((ms, i) => ({ ms, text: `tick ${i + 1}` })),
    { ms: 2012, text: "pressed" }, { ms: 4300, text: "pressed" },
    { text: "written to stderr" },
  ],
};

describe("a check of a part of the run (fromMs, toMs)", () => {
  it("decides that nothing toggles in the first second, and says the part it judged", () => {
    const quiet = one(run, { pin: "led0", measure: "changes", expect: 0, toMs: 1000 });
    expect(quiet.pass).toBe(true);
    expect(quiet.text).toBe("PASS pin led0 changes, up to 1000 ms: measured 0, required 0");
    // The change at exactly 1000 ms is not in the first second; one ms later it is.
    expect(one(run, { pin: "led0", measure: "changes", expect: 0, toMs: 1001 }).pass).toBe(false);
    expect(one(run, { pin: "led0", measure: "changes", expect: 10, fromMs: 1000, toMs: 2000 }).text).toMatch(/^PASS pin led0 changes, from 1000 ms to 2000 ms: measured 10/);
  });
  it("decides that the LED is on within 50 ms of a press at 2 s, counted from where the part begins", () => {
    const on = one(run, { pin: "led1", measure: "first_high_ms", op: "<=", expect: 50, fromMs: 2000 });
    expect(on.pass).toBe(true);
    expect(on.text).toMatch(/^PASS pin led1 first_high_ms, from 2000 ms on: measured 30, required <= 50 .*\(counted from 2000 ms\)/);
    expect(one(run, { pin: "led1", measure: "first_high_ms", op: "<=", expect: 20, fromMs: 2000 }).pass).toBe(false);
    // A pin already at the level when the part begins is there at once; one that never gets there has nothing to measure.
    expect(one(run, { pin: "led1", measure: "first_high_ms", expect: 0, max: 0, fromMs: 3000 }).pass).toBe(true);
    expect(one(run, { pin: "led1", measure: "first_low_ms", op: "<=", expect: 50, fromMs: 3000 }).text).toMatch(/^FAIL .*nothing to measure: the pin did not go low from 3000 ms to 5000 ms/);
  });
  it("measures timing only from the changes inside the part", () => {
    expect(one(run, { pin: "led0", measure: "toggle_ms", expect: 100, fromMs: 1000, toMs: 2000 }).pass).toBe(true);
    expect(one(run, { pin: "led0", measure: "toggle_ms", expect: 100, fromMs: 2000 }).text).toMatch(/^FAIL .*nothing to measure: the pin did not change in this part of the run/);
    // A sequence played once, then rest: only the part up to 2 s is held to the pattern.
    expect(one(run, { pin: "led0", measure: "pattern_ms", pattern: [100, 100], expect: 5, fromMs: 1000, toMs: 2000 }).pass).toBe(true);
  });
  it("counts and times printed lines in the part, and cannot place a line that has no time", () => {
    expect(one(run, { line: "^tick", measure: "count", expect: 2, fromMs: 1500, toMs: 3500 }).pass).toBe(true);
    expect(one(run, { line: "^tick", measure: "first_ms", op: "<=", expect: 10, fromMs: 2000 }).text).toMatch(/measured 0, .*\(counted from 2000 ms\)/);
    expect(one(run, { line: "stderr", measure: "count", expect: 0, fromMs: 1000 }).text).toMatch(/^PASS .*1 matching line had no time and could not be placed/);
    expect(one(run, { line: "^tick", measure: "count", expect: 1, fromMs: 4500 }).text).toMatch(/^FAIL .*measured 0, required 1/);
  });
  it("starts a delay only at the presses made in the part", () => {
    const d = one(run, { pin: "led1", measure: "delay_ms", after: "sw0", op: "<=", expect: 50, toMs: 3000 });
    expect(d.pass).toBe(true);
    expect(d.text).toMatch(/^PASS pin led1 delay_ms after sw0, up to 3000 ms: measured 30/);
    // Over the whole run the press at 4 s goes unanswered.
    expect(one(run, { pin: "led1", measure: "delay_ms", after: "sw0", op: "<=", expect: 50 }).pass).toBe(false);
  });
  it("does not judge a part that is empty or reaches past the end of the run", () => {
    expect(one(run, { pin: "led0", measure: "changes", expect: 0, fromMs: 2000, toMs: 1000 }).text).toMatch(/^NOT JUDGED .*fromMs \(2000\) is not before toMs \(1000\).*a fault of the check, not of the code: fix the check \(swap fromMs and toMs\)/);
    expect(one(run, { pin: "led0", measure: "changes", expect: 0, toMs: 10_000 }).text).toMatch(/^NOT JUDGED .*the run covered only 5 s, so 10000 ms is past its end/);
    expect(one(run, { pin: "led0", measure: "changes", expect: 0, fromMs: 5000 }).pass).toBe(false);
  });
});

describe("a range in place of one figure (min, max)", () => {
  it("passes when everything measured lies in it, with no tolerance added", () => {
    const ok = one(run, { pin: "led0", measure: "toggle_ms", expect: Number.NaN, min: 99, max: 101 });
    expect(ok.text).toBe("PASS pin led0 toggle_ms: measured 100, required between 99 and 101");
    expect(one(run, { pin: "led0", measure: "toggle_ms", expect: 100, min: 100.5 }).text).toMatch(/^FAIL .*required at least 100.5/);
    expect(one(run, { pin: "led0", measure: "changes", expect: 0, max: 10 }).text).toMatch(/^PASS .*required at most 10/);
    expect(one(run, { pin: "led0", measure: "changes", expect: 0, min: 5, max: 2 }).text).toMatch(/^FAIL .*min \(5\) is above max \(2\)/);
  });
  it("fails a check that has neither a figure nor a range, saying so", () => {
    expect(one(run, { pin: "led0", measure: "changes", expect: Number.NaN }).text).toMatch(/^FAIL .*give expect .*or min and max/);
  });
});

describe("PWM: pulse width, duty and period as the program set them", () => {
  // A servo held at 1.5 ms of a 20 ms period, then swept; a fan at 25 % of 40 us from 2 s.
  const pwm: SignalRun = {
    seconds: 4, pins: [], inputs: [], lines: [],
    pwm: [
      { name: "pwm_led0", ms: 0, periodUs: 20000, pulseUs: 1500 },
      { name: "pwm_led0", ms: 1000, periodUs: 20000, pulseUs: 1000 },
      { name: "pwm_led0", ms: 2000, periodUs: 20000, pulseUs: 2000 },
      { name: "pwm_led1", ms: 0, periodUs: 40, pulseUs: 0 },
      { name: "pwm_led1", ms: 2000, periodUs: 40, pulseUs: 10 },
    ],
  };
  it("decides a servo's pulse between 1.0 and 2.0 ms and its period of 20 ms within 1 %", () => {
    expect(one(pwm, { pwm: "pwm_led0", measure: "pulse_ms", expect: Number.NaN, min: 1.0, max: 2.0 }).text).toBe("PASS PWM pwm_led0 pulse_ms: measured from 1 to 2, required between 1 and 2");
    expect(one(pwm, { pwm: "pwm_led0", measure: "pulse_us", expect: 1500, min: 1200, max: 1800 }).pass).toBe(false);
    expect(one(pwm, { pwm: "pwm_led0", measure: "period_ms", expect: 20, tolerancePercent: 1 }).text).toBe("PASS PWM pwm_led0 period_ms: measured 20, required 20 within 1 %");
    expect(one(pwm, { pwm: "pwm_led0", measure: "period_ms", expect: 21, tolerancePercent: 1 }).pass).toBe(false);
  });
  it("decides a duty between 24 % and 26 % over the part of the run it is asked about", () => {
    // Over the whole run the output was also at 0 %.
    expect(one(pwm, { pwm: "pwm_led1", measure: "duty_percent", expect: 25, min: 24, max: 26 }).pass).toBe(false);
    const after = one(pwm, { pwm: "pwm_led1", measure: "duty_percent", expect: 25, min: 24, max: 26, fromMs: 2000 });
    expect(after.text).toBe("PASS PWM pwm_led1 duty_percent, from 2000 ms on: measured 25, required between 24 and 26");
    // The setting an output holds when the part begins counts in it.
    expect(one(pwm, { pwm: "pwm_led0", measure: "pulse_us", expect: 1000, fromMs: 1500, toMs: 1900 }).pass).toBe(true);
    expect(one(pwm, { pwm: "pwm_led0", measure: "pulse_us", expect: 1500, toMs: 1000 }).pass).toBe(true);
  });
  it("says that a pulse width is a measure of a PWM output when it is asked of a pin", () => {
    expect(one({ ...pwm, names: ["led0"] }, { pin: "led0", measure: "pulse_us", expect: 1500 }).text).toMatch(/pulse_us is a measure of a PWM output: name the output as pwm \(pwm_led0, pwm_led1\), not pin/);
  });
});

describe("timing between printed lines", () => {
  it("decides a line every 1000 ms within 5 %", () => {
    const every = one(run, { line: "^tick \\d+$", measure: "interval_ms", expect: 1000, tolerancePercent: 5 });
    expect(every.text).toBe("PASS lines matching /^tick \\d+$/ interval_ms: measured 1000 (from 999 to 1001), required 1000 within 5 %");
    expect(one(run, { line: "^tick", measure: "interval_ms", expect: 1000, tolerancePercent: 0.05 }).pass).toBe(false);
  });
  it("decides a line within N ms of a press, and fails a press no line answers", () => {
    const d = one(run, { line: "^pressed$", measure: "delay_ms", after: "sw0", op: "<=", expect: 20, toMs: 3000 });
    expect(d.text).toMatch(/^PASS lines matching \/\^pressed\$\/ delay_ms after sw0, up to 3000 ms: measured 12, required <= 20/);
    const late = one(run, { line: "^pressed$", measure: "delay_ms", after: "sw0", op: "<=", expect: 20 });
    expect(late.pass).toBe(false);
    expect(late.text).toMatch(/measured 156 \(from 12 to 300\)/);
  });
  it("decides line X within N ms of line Y, each Y answered before the next", () => {
    const pair: SignalRun = { seconds: 4, pins: [], inputs: [], lines: [{ ms: 100, text: "request 1" }, { ms: 130, text: "reply 1" }, { ms: 1100, text: "request 2" }, { ms: 1145, text: "reply 2" }, { ms: 2100, text: "request 3" }] };
    const first = one(pair, { line: "^reply", afterLine: "^request", measure: "delay_ms", op: "<=", expect: 50, toMs: 2000 });
    expect(first.text).toBe("PASS lines matching /^reply/ delay_ms after each line matching /^request/, up to 2000 ms: measured 37.5 (from 30 to 45), required <= 50 (a limit: no tolerance beyond the run's 0.1 ms time step)");
    const all = one(pair, { line: "^reply", afterLine: "^request", measure: "delay_ms", op: "<=", expect: 50 });
    expect(all.pass).toBe(false);
    expect(all.text).toMatch(/1 of 3 such lines had no matching line after it/);
    expect(one(pair, { line: "^reply", afterLine: "(", measure: "delay_ms", expect: 50 }).text).toMatch(/^FAIL .*\(afterLine\) is not a valid regular expression/);
    expect(one(pair, { line: "^reply", measure: "delay_ms", expect: 50 }).text).toMatch(/^FAIL .*give after \(an input or a pin\) or afterLine/);
  });
  it("gives a pattern that would take minutes a time limit, as for every pattern", () => {
    const long: SignalRun = { seconds: 1, pins: [], inputs: [], lines: [{ ms: 1, text: "go" }, { ms: 2, text: `${"a".repeat(40)}!` }] };
    const r = one(long, { line: "^go", afterLine: "^(a+)+$", measure: "delay_ms", expect: 1 });
    expect(r.pass).toBe(false);
    expect(r.text).toMatch(/took too long|nothing to measure/);
  }, 20_000);
});

describe("lines read from a real board's serial port", () => {
  it("are split at line ends, each timed by the piece its first byte came in", () => {
    const pieces = [
      { ms: 1000, data: Buffer.from("tick 1\r\nti") },
      { ms: 1004, data: Buffer.from("ck 2\r\n\r\n") },
      // A character cut in two by the link is put together again.
      { ms: 2000, data: Buffer.from("temp 21 \u00b0C\n").subarray(0, 9) },
      { ms: 2003, data: Buffer.from("temp 21 \u00b0C\n").subarray(9) },
      { ms: 3000, data: Buffer.from("last, no line end") },
    ];
    expect(timedLines(pieces)).toEqual([{ ms: 1000, text: "tick 1" }, { ms: 1000, text: "tick 2" }, { ms: 2000, text: "temp 21 \u00b0C" }, { ms: 3000, text: "last, no line end" }]);
  });
  const board = serialRun([
    { ms: 2, text: "*** Booting Zephyr OS build v4.1.0 ***" },
    ...[1003, 2001, 3006, 3998].map((ms, i) => ({ ms, text: `\u001b[0m[00:00:0${i + 1}.000,000] <inf> app: count ${i + 1}\u001b[0m` })),
    { ms: 2500, text: "ping" }, { ms: 2531, text: "pong" },
  ], 5);
  it("decide a line every 1000 ms within 5 % by host arrival times, and say that is what they are", () => {
    const r = one(board, { line: "^count \\d+$", measure: "interval_ms", expect: 1000, tolerancePercent: 5 });
    expect(r.pass).toBe(true);
    expect(r.text).toContain(SERIAL_TIME_NOTE);
    expect(r.text).toMatch(/reached this computer's serial port.*jitter.*not the board's own timing/);
    // Jitter of 5 ms does not pass a tolerance of a tenth of a percent.
    expect(one(board, { line: "^count", measure: "interval_ms", expect: 1000, tolerancePercent: 0.1 }).pass).toBe(false);
  });
  it("decide one line within N ms of another, and a count in a part of the capture", () => {
    expect(one(board, { line: "^pong$", afterLine: "^ping$", measure: "delay_ms", op: "<=", expect: 50 }).pass).toBe(true);
    const count = one(board, { line: "count", measure: "count", expect: 2, fromMs: 1500, toMs: 3500 });
    expect(count.text).toBe("PASS lines matching /count/ count, from 1500 ms to 3500 ms: measured 2, required 2");
  });
  it("show no pin and no PWM output", () => {
    expect(one(board, { pin: "led0", measure: "period_ms", expect: 500 }).text).toMatch(/^FAIL .*lines read from a serial port show no pin: that is decided by a simulated run \(verify\), a logic-analyser capture \(recording\) or the person at the board/);
    expect(one(board, { pwm: "pwm_led0", measure: "duty_percent", expect: 50 }).text).toMatch(/show no PWM output/);
  });
  it("can be counted but not timed when they carry no arrival time", () => {
    const batch = serialRun([{ text: "count 1" }, { text: "count 2" }], 5);
    expect(one(batch, { line: "count", measure: "count", expect: 2 }).pass).toBe(true);
    expect(one(batch, { line: "count", measure: "interval_ms", expect: 1000 }).text).toMatch(/^FAIL .*nothing to measure/);
  });
});

// On Zephyr's native_sim board, where Zephyr is installed: a servo and a fan on PWM, a LED that answers a press,
// and lines that answer each other, each decided over the part of the run it is about.
describe.skipIf(!findZephyr())("a real simulated run, judged in parts", () => {
  it("decides a quiet first second, an answer within 50 ms of a press, a servo's pulse and a duty in a range", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "checks-"));
    await mkdir(path.join(dir, "src"), { recursive: true });
    await writeFile(path.join(dir, "CMakeLists.txt"), "cmake_minimum_required(VERSION 3.20.0)\nfind_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})\nproject(t)\ntarget_sources(app PRIVATE src/main.c)\n");
    await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\nCONFIG_PWM=y\n");
    await writeFile(path.join(dir, "src", "main.c"), `#include <zephyr/kernel.h>
#include <zephyr/drivers/gpio.h>
#include <zephyr/drivers/pwm.h>
static const struct gpio_dt_spec led = GPIO_DT_SPEC_GET(DT_ALIAS(led0), gpios);
static const struct gpio_dt_spec button = GPIO_DT_SPEC_GET(DT_ALIAS(sw0), gpios);
static const struct pwm_dt_spec servo = PWM_DT_SPEC_GET(DT_ALIAS(pwm_led0));
static const struct pwm_dt_spec fan = PWM_DT_SPEC_GET(DT_ALIAS(pwm_led1));
static struct gpio_callback button_cb;
static void answer(struct k_work *w) { gpio_pin_set_dt(&led, 1); pwm_set_dt(&fan, PWM_USEC(40), PWM_USEC(30)); printk("pressed\\n"); k_msleep(8); printk("ack\\n"); }
static K_WORK_DELAYABLE_DEFINE(answer_work, answer);
static void pressed(const struct device *dev, struct gpio_callback *cb, uint32_t pins) { k_work_schedule(&answer_work, K_MSEC(12)); }
int main(void)
{
	gpio_pin_configure_dt(&led, GPIO_OUTPUT_INACTIVE);
	gpio_pin_configure_dt(&button, GPIO_INPUT);
	gpio_pin_interrupt_configure_dt(&button, GPIO_INT_EDGE_TO_ACTIVE);
	gpio_init_callback(&button_cb, pressed, BIT(button.pin));
	gpio_add_callback(button.port, &button_cb);
	pwm_set_dt(&fan, PWM_USEC(40), PWM_USEC(10));
	for (int us = 1000, n = 0;; us = us >= 2000 ? 1000 : us + 100) {
		pwm_set_dt(&servo, PWM_MSEC(20), PWM_USEC(us));
		k_msleep(100);
		if (++n % 10 == 0) printk("tick %d\\n", n / 10);
	}
	return 0;
}
`);
    const r = await runSignals(dir, { seconds: 4, inputs: [{ name: "sw0", atMs: 2000, active: true }, { name: "sw0", atMs: 2300, active: false }] });
    expect(r.ok, r.report).toBe(true);
    const texts = checkSignals(r.run!, [
      { pin: "led0", measure: "changes", expect: 0, toMs: 1000 },
      { pin: "led0", measure: "first_high_ms", op: "<=", expect: 50, fromMs: 2000 },
      { pin: "led0", measure: "first_high_ms", op: "<=", expect: 10, fromMs: 2000 },
      { line: "^pressed$", measure: "delay_ms", after: "sw0", op: "<=", expect: 50 },
      { line: "^ack$", afterLine: "^pressed$", measure: "delay_ms", op: "<=", expect: 20 },
      { line: "^tick \\d+$", measure: "interval_ms", expect: 1000, tolerancePercent: 5 },
      { line: "^tick", measure: "count", expect: 2, fromMs: 1500, toMs: 3500 },
      { pwm: "pwm_led0", measure: "period_ms", expect: 20, tolerancePercent: 1 },
      { pwm: "pwm_led0", measure: "pulse_ms", expect: Number.NaN, min: 1.0, max: 2.0 },
      { pwm: "pwm_led0", measure: "pulse_us", expect: Number.NaN, min: 1000, max: 1500 },
      { pwm: "pwm_led1", measure: "duty_percent", expect: Number.NaN, min: 24, max: 26, toMs: 2000 },
      { pwm: "pwm_led1", measure: "duty_percent", expect: 75, fromMs: 2050 },
    ]).map((c) => c.text);
    expect(texts[0]).toBe("PASS pin led0 changes, up to 1000 ms: measured 0, required 0");
    expect(texts[1]).toMatch(/^PASS pin led0 first_high_ms, from 2000 ms on: measured 12(?:\.\d)?, required <= 50/);
    expect(texts[2]).toMatch(/^FAIL pin led0 first_high_ms, from 2000 ms on: measured 12/);
    expect(texts[3]).toMatch(/^PASS lines matching \/\^pressed\$\/ delay_ms after sw0: measured 12/);
    expect(texts[4]).toMatch(/^PASS lines matching \/\^ack\$\/ delay_ms after each line matching \/\^pressed\$\/: measured 8(?:\.\d)?, required <= 20 \(a limit: no tolerance beyond the run's 0\.1 ms time step\)$/);
    expect(texts[5]).toMatch(/^PASS lines matching .* interval_ms: measured 100\d(?:\.\d)?/);
    expect(texts[6]).toBe("PASS lines matching /^tick/ count, from 1500 ms to 3500 ms: measured 2, required 2");
    expect(texts[7]).toBe("PASS PWM pwm_led0 period_ms: measured 20, required 20 within 1 %");
    expect(texts[8]).toMatch(/^PASS PWM pwm_led0 pulse_ms: measured from 1 to 2, required between 1 and 2$/);
    expect(texts[9]).toMatch(/^FAIL PWM pwm_led0 pulse_us: measured from 1000 to 2000, required between 1000 and 1500$/);
    expect(texts[10]).toBe("PASS PWM pwm_led1 duty_percent, up to 2000 ms: measured 25, required between 24 and 26");
    expect(texts[11]).toBe("PASS PWM pwm_led1 duty_percent, from 2050 ms on: measured 75, required 75 within 2 % points");
    await rm(dir, { recursive: true, force: true });
  }, 600_000);

  it("ends a program that never sleeps as a finding, within seconds, with what it did before", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "checks-"));
    await mkdir(path.join(dir, "src"), { recursive: true });
    await writeFile(path.join(dir, "CMakeLists.txt"), "cmake_minimum_required(VERSION 3.20.0)\nfind_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})\nproject(t)\ntarget_sources(app PRIVATE src/main.c)\n");
    await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\n");
    await writeFile(path.join(dir, "src", "main.c"), `#include <zephyr/kernel.h>
#include <zephyr/drivers/gpio.h>
static const struct gpio_dt_spec led = GPIO_DT_SPEC_GET(DT_ALIAS(led0), gpios);
int main(void)
{
	gpio_pin_configure_dt(&led, GPIO_OUTPUT_INACTIVE);
	gpio_pin_toggle_dt(&led);
	k_msleep(300);
	printk("now waiting by polling\\n");
	int64_t next = k_uptime_get() + 250;
	while (1) {
		if (k_uptime_get() >= next) { gpio_pin_toggle_dt(&led); next += 250; }
	}
	return 0;
}
`);
    const r = await runSignals(dir, { seconds: 5 });
    const started = Date.now();
    const again = await runSignals(dir, { seconds: 5 });
    // Built already, the second run is the hang alone: stopped after the 8 s the clock may stand still, not a minute.
    expect(Date.now() - started).toBeLessThan(30_000);
    for (const x of [r, again]) {
      expect(x.ok).toBe(false);
      expect(x.stage).toBe("run");
      expect(x.setup).toBeUndefined();
      expect(x.report).toMatch(/^The program built, but its simulated run hung: simulated time stopped advancing at 300(?:\.\d)? ms/);
      expect(x.report).toContain("Running for fewer seconds, or again, will not help.");
      expect(x.report).toContain("sleep until the next deadline");
      expect(x.report).toMatch(/300(?:\.\d)? ms {2}now waiting by polling/);
      expect(x.report).toMatch(/0 ms {2}led0 -> 1/);
    }
    await rm(dir, { recursive: true, force: true });
  }, 600_000);
});
