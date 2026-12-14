import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findZephyr } from "./build.js";
import { checkSignals, crossings, missingSignals, parseRun, pinsOfDts, pinsText, probeSource, runSignals, runText, sensorSource, stimuliFor, uartSource, type SignalRun } from "./signals.js";

/**
 * The pretend sensors and the typed console of a simulated run: how a run's inputs become their scripts, how what
 * they did is read back, and how a delay is measured from a scripted value or a typed line. The last part builds
 * and runs a real program.
 */

const DTS = `/ {
	chosen { zephyr,console = &deployable_uart; };
	aliases { led0 = &led0; led1 = &deployable_led1; sw0 = &deployable_sw0; ambient-temp0 = &deployable_ambient_temp0; accel0 = &deployable_accel0; sensor0 = &deployable_sensor0; };
	leds { led0: led_0 { gpios = < &gpio0 0x0 0x0 >; }; };
	deployable_leds { deployable_led1: led_1 { gpios = < &gpio0 0x1 0x0 >; }; };
	deployable_keys { deployable_sw0: button_0 { gpios = < &gpio0 0x8 0x11 >; }; };
	deployable_uart: deployable_uart { compatible = "deployable,uart"; current-speed = < 0x1c200 >; status = "okay"; };
	deployable_ambient_temp0: deployable_ambient_temp0 { compatible = "deployable,sensor"; status = "okay"; };
	deployable_accel0: deployable_accel0 { compatible = "deployable,sensor"; status = "okay"; };
	deployable_sensor0: deployable_sensor0 { compatible = "deployable,sensor"; status = "okay"; };
	gpio0: gpio_emul { };
	adc0: adc { };
};`;
const board = pinsOfDts(DTS);
/** A simulated board the project describes itself: none of Deployable's parts. */
const BARE = `/ { chosen { zephyr,console = &uart0; }; aliases { led0 = &led0; }; leds { led0: led_0 { gpios = < &gpio0 0x0 0x0 >; }; }; uart0: uart { compatible = "zephyr,native-posix-uart"; status = "okay"; }; gpio0: gpio_emul { }; };`;

describe("the simulated board's description", () => {
  it("names its pretend sensors as a program reaches them, and says its console can be typed into", () => {
    expect(board.sensors).toEqual([
      { name: "ambient_temp0", also: [], device: "deployable_ambient_temp0" },
      { name: "accel0", also: [], device: "deployable_accel0" },
      { name: "sensor0", also: [], device: "deployable_sensor0" },
    ]);
    expect(board.typing).toBe(true);
    expect(pinsText(board)).toContain("pretend sensors: ambient_temp0, accel0, sensor0");
    const bare = pinsOfDts(BARE);
    expect(bare.sensors).toBeUndefined();
    expect(bare.typing).toBeUndefined();
  });
});

describe("a run's inputs, as the recorder plays them", () => {
  it("a sensor's values become its script, with the channel its name stands for", () => {
    const p = stimuliFor(board, DTS, [{ name: "ambient_temp0", atMs: 0, value: 25 }, { name: "ambient_temp0", atMs: 2000, value: 31.5, rampMs: 500 }, { name: "accel0", channel: "accel_z", atMs: 0, value: -9.81 }, { name: "sensor0.humidity", atMs: 10, value: 40 }]);
    if ("problem" in p) throw new Error(p.problem);
    expect(p.sensors).toEqual([
      { device: "deployable_ambient_temp0", channel: "ambient_temp", atMs: 0, value: 25, rampMs: 0 },
      { device: "deployable_accel0", channel: "accel_z", atMs: 0, value: -9.81, rampMs: 0 },
      { device: "deployable_sensor0", channel: "humidity", atMs: 10, value: 40, rampMs: 0 },
      { device: "deployable_ambient_temp0", channel: "ambient_temp", atMs: 2000, value: 31.5, rampMs: 500 },
    ]);
    expect(p.script[3]).toEqual({ name: "ambient_temp0", channel: "ambient_temp", ms: 2000, value: 31.5, rampMs: 500 });
    const c = sensorSource(p.sensors);
    expect(c).toContain('{ 2000000ULL, "deployable_ambient_temp0", SENSOR_CHAN_AMBIENT_TEMP, 31500000LL, 500000ULL },');
    expect(c).toContain('{ 0ULL, "deployable_accel0", SENSOR_CHAN_ACCEL_Z, -9810000LL, 0ULL },');
    expect(sensorSource([])).toContain("{ 0, NULL, 0, 0, 0 },");
  });
  it("a sensor input that cannot be played says what to give", () => {
    const problem = (inputs: Parameters<typeof stimuliFor>[2]) => (stimuliFor(board, DTS, inputs) as { problem: string }).problem;
    expect(problem([{ name: "ambient_temp0", atMs: 0 }])).toMatch(/Give ambient_temp0 at 0 ms a value: what its ambient_temp channel reads from then on, in °C/);
    expect(problem([{ name: "sensor0", atMs: 0, value: 1 }])).toMatch(/Say which channel of sensor0/);
    expect(problem([{ name: "accel0", channel: "sideways", atMs: 0, value: 1 }])).toMatch(/no channel called "sideways"/);
    expect(problem([{ name: "ambient_temp0", atMs: 0, value: 30, rampMs: 1000 }, { name: "ambient_temp0", atMs: 500, value: 20 }])).toMatch(/still on its way to 30 at 500 ms/);
  });
  it("typed lines get Enter as a terminal sends it, unless told otherwise, and reach the C source as bytes only", () => {
    const p = stimuliFor(board, DTS, [{ name: "console", atMs: 3000, text: "led off", enter: "lf" }, { name: "console", atMs: 1000, text: 'led "on"\\' }, { name: "console", atMs: 4000, text: "x", enter: "none" }]);
    if ("problem" in p) throw new Error(p.problem);
    expect(p.typed).toEqual([{ atMs: 1000, text: 'led "on"\\\r' }, { atMs: 3000, text: "led off\n" }, { atMs: 4000, text: "x" }]);
    const c = uartSource(p.typed);
    // Nothing typed is ever C: a quote or a backslash in it is a number like every other character.
    expect(c).toContain('{ 1000, "\\154\\145\\144\\040\\042\\157\\156\\042\\134\\015", 10 },');
    expect(c).not.toContain('led "on"');
    expect((stimuliFor(board, DTS, [{ name: "console", atMs: 0 }]) as { problem: string }).problem).toMatch(/Give the console input at 0 ms its text/);
  });
  it("an analogue input's ramp is said once and played as small steps that are not each reported", () => {
    const p = stimuliFor(board, DTS, [{ name: "ain0", atMs: 0, millivolts: 1000 }, { name: "ain0", atMs: 1000, millivolts: 3000, rampMs: 400 }]);
    if ("problem" in p) throw new Error(p.problem);
    const adc = p.steps.filter((s) => s.device === "adc");
    expect(adc[0]).toEqual({ kind: 1, device: "adc", pin: 0, atMs: 0, value: 1000 });
    expect(adc[1]).toEqual({ kind: 4, device: "adc", pin: 0, atMs: 1000, value: 3000, extra: 400 });
    expect(adc.filter((s) => s.kind === 3)).toHaveLength(100);
    expect(adc[2]).toMatchObject({ kind: 3, atMs: 1004, value: 1020 });
    expect(adc[adc.length - 1]).toMatchObject({ kind: 3, atMs: 1400, value: 3000 });
    expect(probeSource(adc.slice(0, 3))).toContain('{ 1000, 4, "adc", 0, 3000, 400 },\n\t{ 1004, 3, "adc", 0, 1020, 0 },');
  });
  it("on a simulated board without Deployable's parts, a sensor or typed input is said as not supported, with a way on", () => {
    const bare = pinsOfDts(BARE);
    for (const input of [{ name: "console", atMs: 0, text: "hi" }, { name: "ambient_temp0", atMs: 0, value: 1 }]) {
      const p = stimuliFor(bare, BARE, [input]) as { problem: string };
      expect(p.problem).toMatch(/^NOT SUPPORTED BY DEPLOYABLE \(simulated run\): /);
      expect(p.problem).toMatch(/\nCARRY ON: /);
    }
  });
});

describe("what the recorder wrote about them", () => {
  it("is read back: typed lines by their number, a sensor's first read by the name the program uses", () => {
    const out = ["@typed 0 1000000 7", "@typed 1 3000000 3", "@typed 7 3500000 1", "@sread deployable_ambient_temp0 ambient_temp 100", "@ain adc 0 1000000 3000 400", "@t 1000100 OK", "@t 1000200 @typed 0 5 5"].join("\n");
    const run = parseRun(out, board, 5, "", ["led on\r", "led off\r"]);
    expect(run.typed).toEqual([{ ms: 1000, text: "led on\r" }, { ms: 3000, text: "led off\r", lost: 5 }]);
    expect(run.sensorReads).toEqual([{ name: "ambient_temp0", channel: "ambient_temp", ms: 0.1 }]);
    expect(run.analog).toEqual([{ name: "ain0", ms: 1000, mv: 3000, rampMs: 400 }]);
    // What the program itself prints is only ever a printed line.
    expect(run.lines.map((l) => l.text)).toEqual(["OK", "@typed 0 5 5"]);
  });
  it("a line that begins with a carriage return keeps its time", () => {
    expect(parseRun("\n@t 500000 \r\n@t 500000 OK\r", board, 5).lines).toEqual([{ ms: 500, text: "OK" }]);
  });
  it("is said in the run's words, with whether the program read what was scripted", () => {
    const run: SignalRun = {
      seconds: 5, pins: [], inputs: [], lines: [],
      sensors: [{ name: "ambient_temp0", channel: "ambient_temp", ms: 0, value: 25 }, { name: "ambient_temp0", channel: "ambient_temp", ms: 2000, value: 31, rampMs: 500 }, { name: "accel0", channel: "accel_z", ms: 0, value: 9.81 }],
      sensorReads: [{ name: "ambient_temp0", channel: "ambient_temp", ms: 0.1 }, { name: "sensor0", channel: "humidity", ms: 3 }],
      typed: [{ ms: 1000, text: "led on\r" }, { ms: 1500, text: "x\n", lost: 2 }],
      analog: [{ name: "ain0", ms: 1000, mv: 3000, rampMs: 400 }],
    };
    const t = runText(run);
    expect(t).toContain("SENSOR ambient_temp0 ambient_temp reads 25 °C from 0 ms");
    expect(t).toContain("SENSOR ambient_temp0 ambient_temp moves to 31 °C over 500 ms, from 2000 ms");
    expect(t).toContain("SENSOR ambient_temp0 ambient_temp: the program first read it at 0.1 ms");
    expect(t).toContain("SENSOR accel0 accel_z: the program never read it in this run");
    expect(t).toContain("SENSOR sensor0 humidity: read by the program (first at 3 ms) with no value given by the run, so it read 0");
    expect(t).toContain('TYPED on the console at 1000 ms: "led on" + Enter (CR)');
    expect(t).toContain('TYPED on the console at 1500 ms: "x" + Enter (LF) (2 of its characters were lost');
    expect(t).toContain("ANALOGUE ain0 moves to 3000 mV over 400 ms, from 1000 ms");
  });
});

describe("a delay measured from a scripted value or a typed line", () => {
  it("the moment a value passes a figure is worked out from the script, along a ramp too", () => {
    const script = [{ ms: 0, value: 25, rampMs: 0 }, { ms: 2000, value: 31.5, rampMs: 0 }, { ms: 4000, value: 20, rampMs: 2000 }, { ms: 7000, value: 40, rampMs: 1000 }];
    expect(crossings(script, 30, "above")).toEqual([2000, 7500]);
    expect(crossings(script, 30, "below").map((t) => Math.round(t * 10) / 10)).toEqual([4260.9]);
    // Where it rests at the start is no crossing; a figure never passed gives none.
    expect(crossings([{ ms: 0, value: 50, rampMs: 0 }], 30, "above")).toEqual([]);
    expect(crossings(script, 100, "above")).toEqual([]);
  });
  const run: SignalRun = {
    seconds: 8, names: ["led0", "led1"],
    pins: [{ name: "led0", ms: 1000.2, level: 1 }, { name: "led1", ms: 2050, level: 1 }, { name: "led0", ms: 3000.2, level: 0 }, { name: "led1", ms: 4300, level: 0 }],
    inputs: [], lines: [{ ms: 1000.3, text: "OK" }, { ms: 3000.3, text: "OK" }],
    sensors: [{ name: "ambient_temp0", channel: "ambient_temp", ms: 0, value: 25 }, { name: "ambient_temp0", channel: "ambient_temp", ms: 2000, value: 31.5 }, { name: "ambient_temp0", channel: "ambient_temp", ms: 4000, value: 20, rampMs: 2000 }],
    typed: [{ ms: 1000, text: "led on\r" }, { ms: 3000, text: "led off\r" }],
  };
  it("decides 'the fan turns on within 100 ms of the temperature going above 30'", () => {
    const [on, off, late, never] = checkSignals(run, [
      { pin: "led1", to: 1, measure: "delay_ms", after: "ambient_temp0", above: 30, op: "<=", expect: 100 },
      { pin: "led1", to: 0, measure: "delay_ms", after: "ambient_temp0.ambient_temp", below: 30, op: "<=", expect: 100 },
      { pin: "led1", to: 1, measure: "delay_ms", after: "ambient_temp0", above: 30, op: "<=", expect: 20 },
      { pin: "led1", to: 1, measure: "delay_ms", after: "ambient_temp0", above: 60, op: "<=", expect: 100 },
    ]);
    expect(on!.text).toMatch(/^PASS pin led1 delay_ms to 1 after ambient_temp0 above 30: measured 50, required <= 100 /);
    expect(off!.text).toMatch(/^PASS pin led1 delay_ms to 0 after ambient_temp0\.ambient_temp below 30: measured 39.1, required <= 100/);
    expect(late!.pass).toBe(false);
    expect(never!.text).toMatch(/^FAIL .*nothing to measure: ambient_temp0 never went above 60 in this run/);
  });
  it("F2: a fan wired the wrong way round fails 'turns on above 30', and a check with no direction is not judged", () => {
    // The same script, a pin that goes OFF when the temperature goes above 30 and ON when it falls below.
    const inverted: SignalRun = { ...run, pins: [{ name: "led1", ms: 0, level: 1 }, { name: "led1", ms: 2050, level: 0 }, { name: "led1", ms: 4300, level: 1 }] };
    const [on, off, vague] = checkSignals(inverted, [
      { pin: "led1", to: 1, measure: "delay_ms", after: "ambient_temp0", above: 30, op: "<=", expect: 100 },
      { pin: "led1", to: 0, measure: "delay_ms", after: "ambient_temp0", below: 30, op: "<=", expect: 100 },
      { pin: "led1", measure: "delay_ms", after: "ambient_temp0", above: 30, op: "<=", expect: 100 },
    ]);
    expect(on!.pass).toBe(false);
    // It did go on again, 2.3 s later, when the temperature fell: the figure is that, and the line says what came first.
    expect(on!.text).toMatch(/^FAIL pin led1 delay_ms to 1 after ambient_temp0 above 30: measured 2300, required <= 100 .*; after 1 of them it first went to 0, the opposite of what the check asks, and to 1 only later/);
    expect(off!.pass).toBe(false);
    expect(off!.text).toMatch(/^FAIL pin led1 delay_ms to 0 after ambient_temp0 below 30: nothing to measure: pin led1 did not go to 0 after any of the 1 time it went below 30 of ambient_temp0; after 1 of them it went to 1 instead, the opposite of what the check asks/);
    expect(vague!.pass).toBe(false);
    expect(vague!.notJudged).toBe(true);
    expect(vague!.text).toMatch(/^NOT JUDGED pin led1 delay_ms after ambient_temp0 above 30: the check does not say which way led1 must go .*fix the check \(give to: 1 for turns on, or to: 0 for turns off\)/);
    // The right way round passes, and the line says which way.
    const good = checkSignals(run, [{ pin: "led1", to: 1, measure: "delay_ms", after: "ambient_temp0", above: 30, op: "<=", expect: 100 }])[0]!;
    expect(good.text).toMatch(/^PASS pin led1 delay_ms to 1 after ambient_temp0 above 30/);
  });
  it("decides 'typing led on turns the LED on and prints OK', from each typed line", () => {
    const [pin, line, both] = checkSignals(run, [
      { pin: "led0", measure: "delay_ms", after: "console", op: "<=", expect: 10 },
      { line: "^OK$", measure: "delay_ms", after: "console", op: "<=", expect: 10 },
      { pin: "led0", measure: "delay_ms", after: "console", above: 3, expect: 1 },
    ]);
    expect(pin!.text).toMatch(/^PASS pin led0 delay_ms after each typed line: measured 0.2, required <= 10/);
    expect(line!.text).toMatch(/^PASS lines matching \/\^OK\$\/ delay_ms after each typed line: measured 0.3,? .*required <= 10/);
    expect(both!.text).toMatch(/^FAIL .*above and below are for a value the run scripts/);
    expect(missingSignals(run, [{ pin: "led0", measure: "delay_ms", after: "console", expect: 1 }, { pin: "led0", measure: "delay_ms", after: "ambient_temp0", expect: 1 }])).toEqual([]);
  });
  it("says so when nothing was typed, or a sensor has two channels and none is named", () => {
    const quiet: SignalRun = { ...run, typed: [], sensors: [...run.sensors!, { name: "ambient_temp0", channel: "humidity", ms: 100, value: 40 }] };
    const [typed, two] = checkSignals(quiet, [{ pin: "led0", measure: "delay_ms", after: "console", expect: 1 }, { pin: "led1", measure: "delay_ms", after: "ambient_temp0", expect: 1 }]);
    expect(typed!.text).toMatch(/nothing was typed on the console in this run/);
    expect(two!.text).toMatch(/more than one channel in this run: name the one meant \(ambient_temp0.ambient_temp, ambient_temp0.humidity\)/);
  });
});

const zephyr = findZephyr();
const CMAKE = "cmake_minimum_required(VERSION 3.20.0)\nfind_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})\nproject(t)\ntarget_sources(app PRIVATE src/main.c)\n";

describe.skipIf(!zephyr || process.platform !== "linux")("a real simulated run with a sensor and a typed console", () => {
  it("the program reads the scripted temperature and the typed commands, and each requirement is decided", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "simio-"));
    await mkdir(path.join(dir, "src"), { recursive: true });
    await writeFile(path.join(dir, "CMakeLists.txt"), CMAKE);
    // No serial setting of the project's own: like most boards, the pretend one has a serial driver by default.
    await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\nCONFIG_SENSOR=y\nCONFIG_UART_INTERRUPT_DRIVEN=y\nCONFIG_LOG=y\n");
    await writeFile(path.join(dir, "src", "main.c"), `#include <string.h>
#include <zephyr/kernel.h>
#include <zephyr/drivers/gpio.h>
#include <zephyr/drivers/sensor.h>
#include <zephyr/drivers/uart.h>
#include <zephyr/logging/log.h>
LOG_MODULE_REGISTER(app, LOG_LEVEL_INF);
static const struct gpio_dt_spec led = GPIO_DT_SPEC_GET(DT_ALIAS(led0), gpios);
static const struct gpio_dt_spec fan = GPIO_DT_SPEC_GET(DT_ALIAS(led1), gpios);
static const struct device *const temp = DEVICE_DT_GET(DT_ALIAS(ambient_temp0));
static const struct device *const con = DEVICE_DT_GET(DT_CHOSEN(zephyr_console));
static char line[64];
static int n;
K_MSGQ_DEFINE(lines, sizeof(line), 4, 1);
static void on_uart(const struct device *dev, void *user)
{
	uint8_t c;
	while (uart_irq_update(dev) && uart_irq_rx_ready(dev)) {
		if (uart_fifo_read(dev, &c, 1) != 1) break;
		if (c == '\\r' || c == '\\n') { if (n > 0) { line[n] = 0; k_msgq_put(&lines, line, K_NO_WAIT); n = 0; } }
		else if (n < (int)sizeof(line) - 1) line[n++] = c;
	}
}
static void commands(void *a, void *b, void *c)
{
	char l[sizeof(line)];
	while (k_msgq_get(&lines, l, K_FOREVER) == 0) {
		if (strcmp(l, "led on") == 0) { gpio_pin_set_dt(&led, 1); printk("OK\\n"); }
		else if (strcmp(l, "led off") == 0) { gpio_pin_set_dt(&led, 0); printk("OK\\n"); }
		else printk("ERR unknown command\\n");
	}
}
K_THREAD_DEFINE(cmd_thread, 1024, commands, NULL, NULL, NULL, 5, 0, 0);
int main(void)
{
	bool on = false;
	int64_t next = k_uptime_get();
	gpio_pin_configure_dt(&led, GPIO_OUTPUT_INACTIVE);
	gpio_pin_configure_dt(&fan, GPIO_OUTPUT_INACTIVE);
	uart_irq_callback_user_data_set(con, on_uart, NULL);
	uart_irq_rx_enable(con);
	LOG_INF("ready");
	while (1) {
		struct sensor_value v;
		if (sensor_sample_fetch(temp) == 0 && sensor_channel_get(temp, SENSOR_CHAN_AMBIENT_TEMP, &v) == 0) {
			bool want = sensor_value_to_milli(&v) > 30000;
			if (want != on) { on = want; gpio_pin_set_dt(&fan, on); printk("fan %s at %d.%02d C\\n", on ? "on" : "off", v.val1, v.val2 / 10000); }
		}
		next += 50;
		k_sleep(K_TIMEOUT_ABS_MS(next));
	}
	return 0;
}
`);
    const r = await runSignals(dir, { seconds: 8, inputs: [
      { name: "ambient_temp0", atMs: 0, value: 25 }, { name: "ambient_temp0", atMs: 2020, value: 31.5 }, { name: "ambient_temp0", atMs: 4000, value: 20, rampMs: 2000 },
      { name: "console", atMs: 1000, text: "led on" }, { name: "console", atMs: 3000, text: "led off", enter: "crlf" }, { name: "console", atMs: 3500, text: "bogus", enter: "lf" },
    ] });
    expect(r.ok, r.report).toBe(true);
    const run = r.run!;
    expect(r.board?.typing).toBe(true);
    expect(r.board?.sensors?.map((s) => s.name)).toContain("ambient_temp0");
    // One line each, in the program's order, the logged one once (not once per way out).
    expect(run.lines.map((l) => l.text)).toEqual(["ready", "OK", "fan on at 31.50 C", "OK", "ERR unknown command", "fan off at 29.77 C"]);
    expect(run.typed).toEqual([{ ms: 1000, text: "led on\r" }, { ms: 3000, text: "led off\r\n" }, { ms: 3500, text: "bogus\n" }]);
    expect(run.sensorReads?.[0]).toMatchObject({ name: "ambient_temp0", channel: "ambient_temp" });
    const results = checkSignals(run, [
      { pin: "led1", to: 1, measure: "delay_ms", after: "ambient_temp0", above: 30, op: "<=", expect: 100 },
      { pin: "led1", to: 0, measure: "delay_ms", after: "ambient_temp0", below: 30, op: "<=", expect: 100 },
      { pin: "led0", measure: "delay_ms", after: "console", op: "<=", expect: 10, toMs: 3400 },
      { pin: "led0", measure: "level", atMs: 2000, expect: 1 },
      { line: "^OK$", measure: "count", expect: 2 },
      { line: "^ERR", measure: "delay_ms", after: "console", op: "<=", expect: 10, fromMs: 3400 },
    ]);
    expect(results.map((c) => c.text).join("\n")).not.toMatch(/^FAIL/m);
    // The poll is every 50 ms: the value passed 30 at 2020 ms and the fan answered at the next poll.
    expect(results[0]!.measured?.mean).toBeCloseTo(30, 0);
    expect(r.report).toContain("SENSOR ambient_temp0 ambient_temp: the program first read it at");
    expect(r.report).toContain('TYPED on the console at 1000 ms: "led on" + Enter (CR)');
  }, 600_000);
});
