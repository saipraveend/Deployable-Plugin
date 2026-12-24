/**
 * Signals: what a Zephyr program does to its pins and prints, over time, with no board.
 *
 * Zephyr can build an application for the computer it is built on (the native_sim board), with pretend pins.
 * The same sources that build for a real board build there, as long as they reach their pins through the board's
 * names (led0, sw0). This file builds the project that way with a small recorder beside it (a Zephyr module that
 * is not part of the firmware), runs it in simulated time, and reads back when each output pin changed and when
 * each line was printed. The times are the simulation's own, exact to one kernel tick (1 ms here), and the run
 * takes no real time. Nothing electrical is modelled: this shows the program's timing and logic, not a waveform.
 *
 * What a requirement asks of a signal is given as data (a pin or a printed line, a measure, a figure and a
 * tolerance) and decided here by arithmetic, the same for every model.
 */
import { existsSync, readdirSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { ensureZephyr, zephyrPathProblem } from "./build.js";
import { run } from "./exec.js";

export const SIM_BOARD = "native_sim/native/64";
/** Inside the canvas folder, so that it is not counted among the project's sources. */
const SIM_BUILD = ".deployable/sim-build";

// ── Pins by name, from the board description Zephyr generates for every build ───────────────────────────────────

export interface NamedPin {
  /** The name the application uses: an alias (led0, sw0) where there is one, else the node's label. */
  name: string;
  /** Every other name of the same pin. */
  also: string[];
  /** The board's own words for it ("Green LED"), where it gives any. */
  label?: string;
  /** The pin controller's node label (gpioa) and its device name in the program (gpio@48000000). */
  port: string;
  device: string;
  pin: number;
  activeLow: boolean;
}

export interface BoardPins {
  pins: NamedPin[];
  /** Peripherals with pins assigned by the board: the peripheral's label and the pin settings it names. */
  buses: { peripheral: string; pins: string[] }[];
  console?: string;
}

/** Reads the names of pins out of a generated devicetree (build/zephyr/zephyr.dts). */
export function pinsOfDts(dts: string): BoardPins {
  const deviceOf = new Map<string, string>();
  for (const m of dts.matchAll(/(\w+): ([\w@,.+-]+) \{/g)) deviceOf.set(m[1]!, m[2]!);
  const aliases = new Map<string, string[]>();
  const block = /\baliases \{([^}]*)\}/.exec(dts)?.[1] ?? "";
  for (const m of block.matchAll(/([\w-]+) = &(\w+);/g)) aliases.set(m[2]!, [...(aliases.get(m[2]!) ?? []), m[1]!]);
  const pins: NamedPin[] = [];
  // Leaf nodes that name one pin: `led0: led_0 { gpios = < &gpio0 0x0 0x0 >; label = "Green LED"; };`
  for (const m of dts.matchAll(/(?:(\w+): )?([\w@,.+-]+) \{([^{}]*)\}/g)) {
    const g = /\bgpios = < &(\w+) (0x[0-9a-f]+|\d+) (0x[0-9a-f]+|\d+) >;/i.exec(m[3]!);
    if (!g) continue;
    // A label that is also an alias of another node (a project pointing led0 at its own LED while the board's
    // own node is still labelled led0) is not this pin's name.
    const own = m[1] ? aliases.get(m[1]) ?? [] : [];
    const taken = m[1] && !own.includes(m[1]) && [...aliases.values()].some((list) => list.includes(m[1]!));
    const names = [...new Set([...own, ...(m[1] && !taken ? [m[1]] : []), m[2]!])];
    pins.push({
      name: names[0]!, also: names.slice(1), port: g[1]!, device: deviceOf.get(g[1]!) ?? g[1]!, pin: Number(g[2]), activeLow: (Number(g[3]) & 1) === 1,
      ...(/\blabel = "([^"]*)";/.exec(m[3]!) ? { label: /\blabel = "([^"]*)";/.exec(m[3]!)![1]! } : {}),
    });
  }
  const buses: BoardPins["buses"] = [];
  for (const m of dts.matchAll(/(\w+): [\w@,.+-]+ \{([^{}]*)/g)) {
    const body = m[2]!;
    if (!/\bstatus = "okay";/.test(body)) continue;
    const p = /\bpinctrl-0 = <([^>]*)>;/.exec(body);
    if (p) buses.push({ peripheral: m[1]!, pins: [...p[1]!.matchAll(/&(\w+)/g)].map((x) => x[1]!) });
  }
  const console = /\bzephyr,console = &(\w+);/.exec(dts)?.[1];
  return { pins, buses, ...(console ? { console } : {}) };
}

/** The pins as lines a person or an agent reads. */
export function pinsText(b: BoardPins): string {
  const lines = b.pins.map((p) => `${p.name}: ${p.port} pin ${p.pin}${p.activeLow ? ", active low" : ""}${p.label ? ` ("${p.label}")` : ""}${p.also.length ? `; also called ${p.also.join(", ")}` : ""}`);
  for (const bus of b.buses) lines.push(`${bus.peripheral}: ${bus.pins.join(", ")}`);
  if (b.console) lines.push(`console: ${b.console}`);
  return lines.join("\n");
}

// ── The recorder ────────────────────────────────────────────────────────────────────────────────────────────────

/** A change to an input during a run: a button pressed or released, or a voltage on an analogue input. */
export interface Stimulus { name: string; atMs: number; active?: boolean; millivolts?: number }

/** One row of the recorder's schedule: a pin level (kind 0) or an analogue input's voltage in mV (kind 1). */
export interface ProbeStep { kind: 0 | 1; device: string; pin: number; atMs: number; value: number }

/**
 * The recorder's source. It reports output pin changes and PWM settings, stamps printed lines, and plays the
 * inputs asked for. Its PWM controller counts one cycle per microsecond, so periods and pulses read as times.
 */
export function probeSource(steps: ProbeStep[]): string {
  const rows = steps.map((s) => `\t{ ${Math.round(s.atMs)}, ${s.kind}, "${s.device}", ${s.pin}, ${Math.round(s.value)} },`).join("\n");
  return `/* Written by Deployable. Reports what the program does to its pretend pins and when it prints. Not part of the firmware. */
#define DT_DRV_COMPAT deployable_pwm_recorder
#include <zephyr/kernel.h>
#include <zephyr/init.h>
#include <zephyr/device.h>
#include <zephyr/drivers/gpio.h>
#include <zephyr/drivers/gpio/gpio_emul.h>
#include <zephyr/drivers/pwm.h>
#include <zephyr/drivers/adc.h>
#include <zephyr/drivers/adc/adc_emul.h>
#include <zephyr/sys/printk.h>
#include <zephyr/sys/printk-hooks.h>

#define PORT(n) DEVICE_DT_GET(n),
static const struct device *const ports[] = { DT_FOREACH_STATUS_OKAY(zephyr_gpio_emul, PORT) };
static struct gpio_callback cbs[ARRAY_SIZE(ports)];
static gpio_port_value_t last[ARRAY_SIZE(ports)];
static printk_hook_fn_t out;
static bool line_start = true;

static uint64_t now_us(void) { return k_ticks_to_us_floor64(k_uptime_ticks()); }

static int stamped(int c)
{
	if (line_start && c != '\\n') {
		char b[32];
		int n = snprintk(b, sizeof(b), "@t %llu ", now_us());
		for (int i = 0; i < n; i++) out(b[i]);
		line_start = false;
	}
	if (c == '\\n') line_start = true;
	return out(c);
}

static void changed(const struct device *port, struct gpio_callback *cb, gpio_port_pins_t pins)
{
	int i = cb - cbs;
	gpio_port_value_t now = 0;
	gpio_emul_output_get_masked(port, 0xffffffff, &now);
	gpio_port_value_t diff = (now ^ last[i]) & pins;
	last[i] = (last[i] & ~pins) | (now & pins);
	for (int p = 0; p < 32; p++) {
		if (diff & BIT(p)) printk("@pin %s %d %llu %d\\n", port->name, p, now_us(), (int)((now >> p) & 1));
	}
}

static int dpl_pwm_set(const struct device *dev, uint32_t channel, uint32_t period, uint32_t pulse, pwm_flags_t flags)
{
	printk("@pwm %s %u %llu %u %u\\n", dev->name, channel, now_us(), period, pulse);
	return 0;
}
static int dpl_pwm_rate(const struct device *dev, uint32_t channel, uint64_t *cycles) { *cycles = 1000000; return 0; }
static DEVICE_API(pwm, pwm_api) = { .set_cycles = dpl_pwm_set, .get_cycles_per_sec = dpl_pwm_rate };
#define PWM_RECORDER(inst) DEVICE_DT_INST_DEFINE(inst, NULL, NULL, NULL, NULL, POST_KERNEL, CONFIG_KERNEL_INIT_PRIORITY_DEVICE, &pwm_api);
DT_INST_FOREACH_STATUS_OKAY(PWM_RECORDER)

static const struct { uint32_t at_ms; uint8_t kind; const char *port; uint8_t pin; int32_t value; } stim[] = {
${rows || "\t{ 0, 0, NULL, 0, 0 },"}
};
static struct k_work_delayable stim_work;
static int stim_next;

static void play(struct k_work *w)
{
	while (stim_next < ARRAY_SIZE(stim) && stim[stim_next].port != NULL && stim[stim_next].at_ms <= k_uptime_get()) {
		const struct device *port = device_get_binding(stim[stim_next].port);
		if (port != NULL && stim[stim_next].kind == 0) {
			gpio_emul_input_set(port, stim[stim_next].pin, stim[stim_next].value);
			printk("@in %s %d %llu %d\\n", stim[stim_next].port, stim[stim_next].pin, now_us(), stim[stim_next].value);
		} else if (port != NULL) {
			adc_emul_const_value_set(port, stim[stim_next].pin, stim[stim_next].value);
			printk("@ain %s %d %llu %d\\n", stim[stim_next].port, stim[stim_next].pin, now_us(), stim[stim_next].value);
		}
		stim_next++;
	}
	if (stim_next < ARRAY_SIZE(stim) && stim[stim_next].port != NULL) {
		k_work_schedule(&stim_work, K_TIMEOUT_ABS_MS(stim[stim_next].at_ms));
	}
}

static int probe_init(void)
{
	out = __printk_get_hook();
	if (out != NULL) __printk_hook_install(stamped);
	for (int i = 0; i < ARRAY_SIZE(ports); i++) {
		gpio_init_callback(&cbs[i], changed, 0xffffffff);
		gpio_add_callback(ports[i], &cbs[i]);
	}
	k_work_init_delayable(&stim_work, play);
	play(&stim_work.work);
	return 0;
}
SYS_INIT(probe_init, APPLICATION, 0);
`;
}

/** The description of the recorder's PWM controller, which Zephyr needs beside its driver. */
export const PWM_BINDING = `description: Deployable's pretend PWM controller. It reports every period and pulse width it is given.
compatible: "deployable,pwm-recorder"
include: [pwm-controller.yaml, base.yaml]
properties:
  "#pwm-cells":
    const: 2
pwm-cells:
  - channel
  - period
`;

/** Extra pins for the simulated board, so that programs written for boards with more LEDs and a button build. */
const SIM_OVERLAY = `/* Written by Deployable: more pretend LEDs and buttons than the simulated board has by itself, two analogue inputs and four PWM outputs. */
#include <zephyr/dt-bindings/adc/adc.h>
#include <zephyr/dt-bindings/pwm/pwm.h>
/ {
	zephyr,user { io-channels = <&adc0 0>, <&adc0 1>; };
	deployable_pwm: deployable_pwm { compatible = "deployable,pwm-recorder"; #pwm-cells = <2>; status = "okay"; };
	deployable_pwmleds {
		compatible = "pwm-leds";
		deployable_pwm_led0: pwm_led_0 { pwms = <&deployable_pwm 0 PWM_MSEC(20)>; };
		deployable_pwm_led1: pwm_led_1 { pwms = <&deployable_pwm 1 PWM_MSEC(20)>; };
		deployable_pwm_led2: pwm_led_2 { pwms = <&deployable_pwm 2 PWM_MSEC(20)>; };
		deployable_pwm_led3: pwm_led_3 { pwms = <&deployable_pwm 3 PWM_MSEC(20)>; };
	};
	aliases {
		pwm-led0 = &deployable_pwm_led0;
		pwm-led1 = &deployable_pwm_led1;
		pwm-led2 = &deployable_pwm_led2;
		pwm-led3 = &deployable_pwm_led3;
		led1 = &deployable_led1;
		led2 = &deployable_led2;
		led3 = &deployable_led3;
		sw0 = &deployable_sw0;
		sw1 = &deployable_sw1;
	};
	deployable_leds {
		compatible = "gpio-leds";
		deployable_led1: led_1 { gpios = <&gpio0 1 GPIO_ACTIVE_HIGH>; label = "LED 1"; };
		deployable_led2: led_2 { gpios = <&gpio0 2 GPIO_ACTIVE_HIGH>; label = "LED 2"; };
		deployable_led3: led_3 { gpios = <&gpio0 3 GPIO_ACTIVE_HIGH>; label = "LED 3"; };
	};
	deployable_keys {
		compatible = "gpio-keys";
		deployable_sw0: button_0 { gpios = <&gpio0 8 (GPIO_ACTIVE_LOW | GPIO_PULL_UP)>; label = "Button 0"; };
		deployable_sw1: button_1 { gpios = <&gpio0 9 (GPIO_ACTIVE_LOW | GPIO_PULL_UP)>; label = "Button 1"; };
	};
};
&adc0 {
	#address-cells = <1>;
	#size-cells = <0>;
	ref-internal-mv = <3300>;
	ref-vdd-mv = <3300>;
	channel@0 { reg = <0>; zephyr,gain = "ADC_GAIN_1"; zephyr,reference = "ADC_REF_INTERNAL"; zephyr,acquisition-time = <ADC_ACQ_TIME_DEFAULT>; zephyr,resolution = <12>; };
	channel@1 { reg = <1>; zephyr,gain = "ADC_GAIN_1"; zephyr,reference = "ADC_REF_INTERNAL"; zephyr,acquisition-time = <ADC_ACQ_TIME_DEFAULT>; zephyr,resolution = <12>; };
};
`;

// ── Reading a run ───────────────────────────────────────────────────────────────────────────────────────────────

export interface PinEvent { name: string; ms: number; level: 0 | 1 }
export interface LineEvent { ms?: number; text: string }
/** A PWM output as the program set it: its period and pulse width, in microseconds. */
export interface PwmEvent { name: string; ms: number; periodUs: number; pulseUs: number }
/** An analogue input's voltage as the run set it. */
export interface AnalogEvent { name: string; ms: number; mv: number }
export interface SignalRun {
  seconds: number;
  pins: PinEvent[];
  inputs: PinEvent[];
  lines: LineEvent[];
  pwm?: PwmEvent[];
  analog?: AnalogEvent[];
}

/** Reads the recorder's output. Pins are named as the application names them. */
export function parseRun(output: string, board: BoardPins, seconds: number): SignalRun {
  const nameOf = (device: string, pin: number) => board.pins.find((p) => p.device === device && p.pin === pin)?.name ?? `${device}.${pin}`;
  const r: SignalRun = { seconds, pins: [], inputs: [], lines: [] };
  for (const raw of output.split("\n")) {
    const stamp = /^@t (\d+) (.*)$/.exec(raw);
    const body = stamp ? stamp[2]! : raw;
    const other = /^@(pwm|ain) (\S+) (\d+) (\d+) (-?\d+)(?: (\d+))?$/.exec(body.trim());
    if (other) {
      const ms = Number(other[4]) / 1000;
      if (ms >= seconds * 1000) continue;
      if (other[1] === "pwm") (r.pwm ??= []).push({ name: `pwm_led${other[3]}`, ms, periodUs: Number(other[5]), pulseUs: Number(other[6] ?? 0) });
      else (r.analog ??= []).push({ name: `ain${other[3]}`, ms: ms <= 1 ? 0 : ms, mv: Number(other[5]) });
      continue;
    }
    const ev = /^@(pin|in) (\S+) (\d+) (\d+) ([01])$/.exec(body.trim());
    // What happens at the instant the run is stopped is not part of it: a count over 5 s covers 0 up to, not including, 5 s.
    const at = ev ? Number(ev[4]) / 1000 : stamp ? Number(stamp[1]) / 1000 : 0;
    if (at >= seconds * 1000) continue;
    if (ev) {
      const level = Number(ev[5]) as 0 | 1;
      if (ev[1] === "pin") r.pins.push({ name: nameOf(ev[2]!, Number(ev[3])), ms: Number(ev[4]) / 1000, level });
      else {
        // An input is kept as the person thinks of it: 1 is pressed (active), whichever electrical level that is.
        const pin = board.pins.find((p) => p.device === ev[2] && p.pin === Number(ev[3]));
        // The resting level is set at the start and again a millisecond in (see runSignals): both are the start.
        const ms = Number(ev[4]) / 1000;
        r.inputs.push({ name: nameOf(ev[2]!, Number(ev[3])), ms: ms <= 1 ? 0 : ms, level: (pin?.activeLow ? 1 - level : level) as 0 | 1 });
      }
      continue;
    }
    if (!body.trim() || /^Stopped at /.test(body) || /^\*\*\* Booting Zephyr/.test(body)) continue;
    r.lines.push({ ...(stamp ? { ms: Number(stamp[1]) / 1000 } : {}), text: body.replace(/\s+$/, "") });
  }
  return r;
}

const stats = (xs: number[]) => (xs.length ? { mean: xs.reduce((a, b) => a + b, 0) / xs.length, min: Math.min(...xs), max: Math.max(...xs) } : undefined);
const gaps = (ts: number[]) => ts.slice(1).map((t, i) => t - ts[i]!);
const fmt = (n: number) => (Math.round(n * 10) / 10).toString();

export type Measure = "changes" | "toggle_ms" | "period_ms" | "high_ms" | "low_ms" | "duty_percent" | "first_high_ms" | "first_low_ms" | "count" | "interval_ms" | "first_ms" | "delay_ms" | "pattern_ms" | "level" | "pwm_period_us" | "duty_min_percent" | "duty_max_percent" | "duty_sweep_ms" | "duty_at_percent";

export interface SignalCheck {
  requirement?: string;
  /** A pin by name, or… */
  pin?: string;
  /** …printed lines matching this regular expression. */
  line?: string;
  measure: Measure;
  expect: number;
  /** "=" within the tolerance (the default), or a bound. */
  op?: "=" | ">=" | "<=";
  tolerancePercent?: number;
  /** For delay_ms: the input whose change the delay is measured from. */
  after?: string;
  /** For pattern_ms: the durations the pin holds each level, in order from its first rise: on, off, on, off… */
  pattern?: number[];
  /** A PWM output by name (pwm_led0…): the subject of the pwm and duty measures. */
  pwm?: string;
  /** For level and duty_at_percent: the moment asked about, in ms from the start. */
  atMs?: number;
}

export interface CheckResult { check: SignalCheck; pass: boolean; measured?: { mean: number; min: number; max: number }; text: string }

/** What a run measured for one pin: the figures every check of that pin draws on. */
export function measurePin(run: SignalRun, name: string): Partial<Record<Measure, { mean: number; min: number; max: number }>> {
  const ev = run.pins.filter((p) => p.name === name);
  const ts = ev.map((e) => e.ms);
  // An interval in which an input changed was set by the person's hand, not by the program's own timing (a blink
  // cut short when the button is let go). Such intervals are left out, unless that leaves nothing to measure.
  const hands = [...run.inputs, ...(run.analog ?? [])].filter((p) => p.ms > 1).map((p) => p.ms);
  const own = (a: number, b: number) => !hands.some((t) => t > a && t <= b);
  const kept = (times: number[]) => {
    const all = gaps(times);
    const free = all.filter((_, i) => own(times[i]!, times[i + 1]!));
    return free.length ? free : all;
  };
  const rising = ev.filter((e) => e.level === 1).map((e) => e.ms);
  let high: number[] = [];
  let low: number[] = [];
  const split = (free: boolean) => { high = []; low = []; ev.slice(1).forEach((e, i) => { if (!free || own(ev[i]!.ms, e.ms)) (ev[i]!.level === 1 ? high : low).push(e.ms - ev[i]!.ms); }); };
  split(true);
  if (!high.length && !low.length) split(false);
  const h = stats(high);
  const l = stats(low);
  const out: Partial<Record<Measure, { mean: number; min: number; max: number }>> = { changes: { mean: ev.length, min: ev.length, max: ev.length } };
  const set = (k: Measure, v: ReturnType<typeof stats>) => { if (v) out[k] = v; };
  set("toggle_ms", stats(kept(ts)));
  set("period_ms", stats(kept(rising)));
  set("high_ms", h);
  set("low_ms", l);
  if (h && l) { const d = (100 * h.mean) / (h.mean + l.mean); out.duty_percent = { mean: d, min: d, max: d }; }
  // From the start of the run to the first time the pin went high, or low.
  const once = (t: number | undefined) => (t === undefined ? undefined : { mean: t, min: t, max: t });
  set("first_high_ms", once(ev.find((e) => e.level === 1)?.ms));
  set("first_low_ms", once(ev.find((e) => e.level === 0)?.ms));
  return out;
}

/** What a run measured for one PWM output. The duty is the pulse as a share of the period at each setting. */
export function measurePwm(run: SignalRun, name: string, atMs?: number): Partial<Record<Measure, { mean: number; min: number; max: number }>> {
  const ev = (run.pwm ?? []).filter((p) => p.name === name);
  if (!ev.length) return {};
  const duty = ev.map((e) => (e.periodUs ? (100 * e.pulseUs) / e.periodUs : 0));
  const one = (v: number) => ({ mean: v, min: v, max: v });
  const out: Partial<Record<Measure, { mean: number; min: number; max: number }>> = { pwm_period_us: stats(ev.map((e) => e.periodUs))!, duty_min_percent: one(Math.min(...duty)), duty_max_percent: one(Math.max(...duty)) };
  // One sweep is from one rise through the middle of the duty's range to the next.
  const mid = (Math.min(...duty) + Math.max(...duty)) / 2;
  const rises = ev.filter((_, i) => i > 0 && duty[i - 1]! < mid && duty[i]! >= mid).map((e) => e.ms);
  const sweep = stats(gaps(rises));
  if (sweep) out.duty_sweep_ms = sweep;
  if (atMs !== undefined) { const i = ev.findLastIndex((e) => e.ms <= atMs); if (i >= 0) out.duty_at_percent = one(duty[i]!); }
  return out;
}

export function checkSignals(run: SignalRun, checks: SignalCheck[]): CheckResult[] {
  return checks.map((c) => {
    const subject = c.pwm ? `PWM ${c.pwm}` : c.pin ? `pin ${c.pin}` : `lines matching /${c.line}/`;
    let m: { mean: number; min: number; max: number } | undefined;
    if (c.pwm) {
      m = measurePwm(run, c.pwm, c.atMs)[c.measure];
      if (!m) return { check: c, pass: false, text: `${subject} ${c.measure}: nothing to measure in this run (the program never set this PWM output${c.measure === "duty_sweep_ms" ? " through two full sweeps" : ""}).` };
    } else if (c.pin && c.measure === "level") {
      // The level the pin holds at a moment: its last change at or before it, or its level before the first change.
      const ev = run.pins.filter((p) => p.name === c.pin);
      const before = ev.findLast((e) => e.ms <= (c.atMs ?? 0));
      const level = before ? before.level : ev[0] ? 1 - ev[0].level : 0;
      m = { mean: level, min: level, max: level };
    }
    if (m) {
      const exact = c.measure === "level";
      const tol = exact ? 0 : (c.tolerancePercent ?? 2);
      const lo = c.expect - Math.abs(c.expect) * (tol / 100) - (c.measure.startsWith("duty") ? tol : 0);
      const hi = c.expect + Math.abs(c.expect) * (tol / 100) + (c.measure.startsWith("duty") ? tol : 0);
      const op = c.op ?? "=";
      const pass = op === ">=" ? m.min >= lo : op === "<=" ? m.max <= hi : m.min >= lo - 1e-9 && m.max <= hi + 1e-9;
      const range = m.min === m.max ? fmt(m.mean) : `${fmt(m.mean)} (from ${fmt(m.min)} to ${fmt(m.max)})`;
      return { check: c, pass, measured: m, text: `${pass ? "PASS" : "FAIL"} ${subject} ${c.measure}${c.atMs !== undefined ? ` at ${fmt(c.atMs)} ms` : ""}: measured ${range}, required ${op === "=" ? "" : `${op} `}${c.expect}${tol ? ` within ${tol} %${c.measure.startsWith("duty") ? " points" : ""}` : ""}` };
    }
    if (c.pin && c.measure === "pattern_ms") {
      // The durations between the pin's changes, from its first rise, against the pattern repeated. `expect` is
      // how many whole repeats must be seen.
      const pat = c.pattern ?? [];
      if (pat.length < 2 || pat.length % 2) return { check: c, pass: false, text: `${subject} pattern_ms: give the pattern as an even number of durations: on, off, on, off…` };
      const ev = run.pins.filter((p) => p.name === c.pin);
      const from = ev.findIndex((e) => e.level === 1);
      const times = from < 0 ? [] : ev.slice(from).map((e) => e.ms);
      const hands = [...run.inputs, ...(run.analog ?? [])].filter((p) => p.ms > 1).map((p) => p.ms);
      // The pattern is followed up to the first interval an input changed in: from there the person set the timing.
      const cut = times.findIndex((t, i) => i > 0 && hands.some((h) => h > times[i - 1]! && h <= t));
      const seen = gaps(cut < 0 ? times : times.slice(0, cut));
      const tolP = c.tolerancePercent ?? 2;
      const bad = seen.findIndex((d, i) => Math.abs(d - pat[i % pat.length]!) > Math.max(1, (pat[i % pat.length]! * tolP) / 100) + 1e-9);
      const good = bad < 0 ? seen.length : bad;
      const repeats = Math.floor(good / pat.length);
      const pass = bad < 0 && repeats >= c.expect;
      const where = bad < 0 ? "" : `; duration ${bad + 1} was ${fmt(seen[bad]!)} ms where the pattern has ${pat[bad % pat.length]}`;
      return { check: c, pass, measured: { mean: repeats, min: repeats, max: repeats }, text: `${pass ? "PASS" : "FAIL"} ${subject} pattern_ms: ${repeats} whole repeat${repeats === 1 ? "" : "s"} of the ${pat.length}-step pattern matched within ${tolP} % (at least 1 ms), required ${c.expect}${where}${cut < 0 ? "" : "; counted up to the change of an input"}` };
    }
    if (c.pin && c.measure === "delay_ms") {
      // From each change of the input to the next change of the pin.
      const outs = run.pins.filter((p) => p.name === c.pin).map((p) => p.ms);
      const ins = [...run.inputs, ...(run.analog ?? [])].filter((p) => p.name === c.after && p.ms > 0).map((p) => p.ms);
      m = stats(ins.map((t) => outs.find((o) => o >= t)).filter((o): o is number => o !== undefined).map((o, i) => o - ins[i]!));
    } else if (c.pin) m = measurePin(run, c.pin)[c.measure];
    else if (c.line) {
      let re: RegExp;
      try { re = new RegExp(c.line); } catch { return { check: c, pass: false, text: `${subject}: not a valid regular expression.` }; }
      const hit = run.lines.filter((l) => re.test(l.text));
      if (c.measure === "count") m = { mean: hit.length, min: hit.length, max: hit.length };
      else if (c.measure === "interval_ms") m = stats(gaps(hit.filter((l) => l.ms !== undefined).map((l) => l.ms!)));
      else if (c.measure === "first_ms") { const t = hit.find((l) => l.ms !== undefined)?.ms; if (t !== undefined) m = { mean: t, min: t, max: t }; }
    }
    if (!m) return { check: c, pass: false, text: `${subject} ${c.measure}: nothing to measure in this run (the pin did not change often enough, or no such line was printed with a time).` };
    const tol = c.measure === "changes" || c.measure === "count" ? 0 : (c.tolerancePercent ?? 2);
    const lo = c.expect * (1 - tol / 100);
    const hi = c.expect * (1 + tol / 100);
    const op = c.op ?? "=";
    const pass = op === ">=" ? m.min >= lo : op === "<=" ? m.max <= hi : m.min >= lo - 1e-9 && m.max <= hi + 1e-9;
    const range = m.min === m.max ? fmt(m.mean) : `${fmt(m.mean)} (from ${fmt(m.min)} to ${fmt(m.max)})`;
    return { check: c, pass, measured: m, text: `${pass ? "PASS" : "FAIL"} ${subject} ${c.measure}: measured ${range}, required ${op === "=" ? "" : `${op} `}${c.expect}${tol ? ` within ${tol} %` : ""}` };
  });
}

/**
 * The run as a few lines of text an agent shows the person as they are, in any chat or terminal: one row per pin
 * (a full block where the pin is high), one for printed lines, and a time scale. Each column is one slice of the
 * run; a pin that was high for any part of a slice shows as high for it.
 */
export function timelineText(run: SignalRun, maxColumns = 56): string {
  // A slice is half the shortest time any pin holds a level, so that equal times draw as equal widths. When the
  // whole run does not fit at that scale, its start is shown, and the scale says so.
  const total = Math.max(1, run.seconds * 1000);
  const shortest = Math.min(...[...new Set(run.pins.map((p) => p.name))].flatMap((n) => gaps(run.pins.filter((p) => p.name === n).map((p) => p.ms))).filter((g) => g > 0), Infinity);
  const slice = Number.isFinite(shortest) ? Math.max(shortest / 2, total / (maxColumns * 40)) : total / maxColumns;
  const columns = Math.max(8, Math.min(maxColumns, Math.ceil(total / slice - 1e-9)));
  const span = Math.min(total, columns * slice);
  const col = (ms: number) => Math.min(columns - 1, Math.floor((ms / span) * columns + 1e-9));
  const names = [...new Set([...run.inputs.filter((p) => p.ms > 0).map((p) => p.name), ...run.pins.map((p) => p.name)])].slice(0, 8);
  const width = Math.max(7, ...names.map((n) => n.length), ...(run.pwm ?? []).map((x) => x.name.length), ...(run.analog ?? []).map((x) => x.name.length));
  const rows: string[] = [];
  for (const n of names) {
    const out = run.pins.some((p) => p.name === n);
    // What happens at the very end of the run has no slice of its own to show in.
    const ev = (out ? run.pins : run.inputs).filter((p) => p.name === n && p.ms < span);
    const cells = new Array<boolean>(columns).fill(false);
    let level = ev[0] && ev[0].ms > 0 ? 1 - ev[0].level : 0;
    let at = 0;
    // A slice shows the level the pin held for most of it.
    const high = new Array<number>(columns).fill(0);
    const w = span / columns;
    const fill = (from: number, to: number, lvl: number) => { if (lvl) for (let c = col(from); c < columns && c * w < to; c++) high[c] = (high[c] ?? 0) + Math.min(to, (c + 1) * w) - Math.max(from, c * w); };
    for (const e of ev) { fill(at, e.ms, level); level = e.level; at = e.ms; }
    fill(at, span, level);
    // …except that a pulse shorter than a slice is still drawn, or a pin that only ever pulses would look idle.
    const pulses = Math.min(...gaps(ev.map((e) => e.ms)).filter((g) => g > 0), Infinity) < w;
    high.forEach((h, c) => { cells[c] = h >= w / 2 || (pulses && h > 0); });
    rows.push(`${n.padEnd(width)} ${cells.map((h) => (h ? "█" : "▁")).join("")}`);
  }
  // A voltage or a duty is drawn as a bar whose height is its share of the largest value it took.
  const bars = " ▁▂▃▄▅▆▇█";
  const level = (label: string, ev: { ms: number; v: number }[]) => {
    const top = Math.max(...ev.map((e) => e.v), 1e-9);
    const cells = Array.from({ length: columns }, (_, c) => {
      const at = ((c + 0.5) * span) / columns;
      const cur = ev.findLast((e) => e.ms <= at);
      return cur ? bars[Math.max(cur.v > 0 ? 1 : 0, Math.round((8 * cur.v) / top))]! : " ";
    });
    rows.push(`${label.padEnd(width)} ${cells.join("")}`);
  };
  for (const n of [...new Set((run.analog ?? []).map((a) => a.name))]) level(n, run.analog!.filter((a) => a.name === n).map((a) => ({ ms: a.ms, v: a.mv })));
  for (const n of [...new Set((run.pwm ?? []).map((a) => a.name))]) level(n, run.pwm!.filter((a) => a.name === n).map((a) => ({ ms: a.ms, v: a.periodUs ? a.pulseUs / a.periodUs : 0 })));
  const timed = run.lines.filter((l) => l.ms !== undefined && l.ms < span);
  if (timed.length) {
    const cells = new Array<string>(columns).fill(" ");
    for (const l of timed) cells[col(l.ms!)] = "▲";
    rows.push(`${"printed".padEnd(width)} ${cells.join("")}`);
  }
  if (!rows.length) return "";
  const end = `${fmt(span / 1000)} s`;
  const mid = `${fmt(span / 2000)} s`;
  const scale = new Array<string>(columns).fill(" ");
  const put = (text: string, start: number) => [...text].forEach((ch, i) => { if (start + i >= 0 && start + i < columns) scale[start + i] = ch; });
  put("0 s", 0); put(mid, Math.floor(columns / 2) - Math.floor(mid.length / 2)); put(end, columns - end.length);
  rows.push(`${"".padEnd(width)} ${scale.join("")}`);
  if (span < total) rows.push(`(the first ${fmt(span / 1000)} s of ${fmt(total / 1000)} s)`);
  return rows.join("\n");
}

/** The run in words: one line per pin with its figures, then the printed lines with their times. */
export function runText(run: SignalRun): string {
  const out: string[] = [`Simulated run of ${run.seconds} s on Zephyr's native_sim board (pretend pins; times are the simulation's, exact to 1 ms; nothing electrical is modelled).`, ""];
  const names = [...new Set(run.pins.map((p) => p.name))];
  if (!names.length) out.push("No output pin changed.");
  // A program that neither printed nor drove a pin (nor a PWM output) gave the run nothing to judge. That is a fact about this run; where it
  // stopped is found by printing, since the run shows every printed line with its time.
  if (!names.length && !run.lines.length && !(run.pwm ?? []).length) out.push("The program printed nothing and drove no output in this run: it returned early, or a call it repeats fails each time without a word. Print the result code of each set-up call and of each read, and run again: the printed lines show where it stops.");
  for (const n of names) {
    const m = measurePin(run, n);
    const part = (k: Measure, label: string) => (m[k] ? `${label} ${fmt(m[k]!.mean)}${m[k]!.min !== m[k]!.max ? ` (${fmt(m[k]!.min)} to ${fmt(m[k]!.max)})` : ""}` : "");
    out.push(`SIGNAL ${n}: ${[`${m.changes!.mean} changes`, part("toggle_ms", "a change every ms:"), part("period_ms", "period ms:"), part("high_ms", "high ms:"), part("low_ms", "low ms:"), part("duty_percent", "duty %:")].filter(Boolean).join("; ")}`);
  }
  for (const n of [...new Set((run.pwm ?? []).map((x) => x.name))]) {
    const m = measurePwm(run, n);
    out.push(`PWM ${n}: ${run.pwm!.filter((x) => x.name === n).length} settings; period us: ${fmt(m.pwm_period_us!.mean)}${m.pwm_period_us!.min !== m.pwm_period_us!.max ? ` (${fmt(m.pwm_period_us!.min)} to ${fmt(m.pwm_period_us!.max)})` : ""}; duty %: from ${fmt(m.duty_min_percent!.mean)} to ${fmt(m.duty_max_percent!.mean)}${m.duty_sweep_ms ? `; one sweep every ms: ${fmt(m.duty_sweep_ms.mean)}` : ""}`);
  }
  for (const a of run.analog ?? []) out.push(`ANALOGUE ${a.name} set to ${a.mv} mV at ${fmt(a.ms)} ms`);
  if (run.inputs.length) out.push("", ...run.inputs.filter((i) => i.ms > 0 || i.level === 1).map((i) => `INPUT ${i.name} ${i.level ? "pressed (active)" : "released"} at ${fmt(i.ms)} ms`));
  out.push("", `PRINTED (${run.lines.length} lines):`, ...run.lines.slice(0, 200).map((l) => `${l.ms !== undefined ? `${fmt(l.ms).padStart(8)} ms  ` : "             "}${l.text}`));
  out.push("", "EVENTS:", ...run.pins.slice(0, 400).map((p) => `${fmt(p.ms).padStart(8)} ms  ${p.name} -> ${p.level}`));
  return out.join("\n");
}

// ── Building and running ────────────────────────────────────────────────────────────────────────────────────────

export interface SignalsResult { ok: boolean; report: string; run?: SignalRun; board?: BoardPins; command: string }

export async function runSignals(dir: string, p: { seconds: number; inputs?: Stimulus[]; signal?: AbortSignal; onOutput?: (chunk: string) => void }): Promise<SignalsResult> {
  const command = `west build -b ${SIM_BOARD} + recorder; zephyr.exe -no-rt -stop_at=${p.seconds}`;
  if (!existsSync(path.join(dir, "prj.conf"))) return { ok: false, command, report: "Signals need a Zephyr project (a prj.conf beside CMakeLists.txt). For other projects use simulate or trace." };
  const problem = zephyrPathProblem(dir) ?? await ensureZephyr(undefined, p.onOutput, p.signal);
  if (problem) return { ok: false, command, report: problem };
  const probeDir = path.join(dir, ".deployable", "sim");
  await mkdir(path.join(probeDir, "zephyr"), { recursive: true });
  await mkdir(path.join(probeDir, "dts", "bindings"), { recursive: true });
  await writeFile(path.join(probeDir, "zephyr", "module.yml"), "build:\n  cmake: .\n  settings:\n    dts_root: .\n");
  await writeFile(path.join(probeDir, "dts", "bindings", "deployable,pwm-recorder.yaml"), PWM_BINDING);
  await writeFile(path.join(probeDir, "CMakeLists.txt"), "zephyr_library_named(deployable_probe)\nzephyr_library_sources(probe.c)\n");
  await writeFile(path.join(probeDir, "sim.conf"), "CONFIG_GPIO=y\nCONFIG_GPIO_EMUL=y\nCONFIG_ADC=y\nCONFIG_ADC_EMUL=y\nCONFIG_PWM=y\nCONFIG_SYS_CLOCK_TICKS_PER_SEC=1000\n");
  await writeFile(path.join(probeDir, "sim.overlay"), SIM_OVERLAY);
  const env = { ...process.env, ZEPHYR_TOOLCHAIN_VARIANT: "host" };
  // A project that describes the simulated board's extra pins itself (its own overlay for native_sim) is built
  // with its own description: Deployable's would name the same pins twice.
  const ownPins = path.join(probeDir, "own-pins");
  const describesIt = existsSync(path.join(dir, "app.overlay")) || (existsSync(path.join(dir, "boards")) && readdirSync(path.join(dir, "boards")).some((f) => /^native_sim.*\.overlay$/.test(f)));
  if (describesIt && !existsSync(ownPins)) { await writeFile(ownPins, ""); await rm(path.join(dir, SIM_BUILD), { recursive: true, force: true }); }
  const build = async () => run("west", ["build", "-p", "auto", "-b", SIM_BOARD, "-d", SIM_BUILD, ".", "--", `-DZEPHYR_EXTRA_MODULES=${probeDir}`, `-DEXTRA_CONF_FILE=${path.join(probeDir, "sim.conf")}`, ...(existsSync(ownPins) ? [] : [`-DEXTRA_DTC_OVERLAY_FILE=${path.join(probeDir, "sim.overlay")}`])], { cwd: dir, timeoutMs: 10 * 60_000, signal: p.signal, env, onOutput: p.onOutput });
  // The first build has no inputs: it produces the board description that names them.
  const dtsFile = path.join(dir, SIM_BUILD, "zephyr", "zephyr.dts");
  if (!existsSync(path.join(probeDir, "probe.c")) || !existsSync(dtsFile)) await writeFile(path.join(probeDir, "probe.c"), probeSource([]));
  let b = existsSync(dtsFile) ? undefined : await build();
  if (b && b.exitCode !== 0 && !existsSync(ownPins) && /devicetree error|failed to preprocess devicetree|dts\.cmake/i.test(b.output)) {
    await writeFile(ownPins, "");
    await rm(path.join(dir, SIM_BUILD), { recursive: true, force: true });
    b = await build();
  }
  if (b && (b.exitCode !== 0 || !existsSync(dtsFile))) return { ok: false, command, report: `The project did not build for the simulated board.\n\n${b.output.slice(-6000)}` };
  const dts = await readFile(dtsFile, "utf8");
  const board = pinsOfDts(dts);
  const adcDevice = /\badc0: ([\w@,.+-]+) \{/.exec(dts)?.[1];
  const stimuli: ProbeStep[] = [];
  // A button rests released unless the run says otherwise, whichever level that is on its pin.
  const asked = p.inputs ?? [];
  for (const pin of board.pins.filter((x) => /^(sw|button)/i.test(x.name) || x.also.some((a) => /^(sw|button)/i.test(a)))) {
    // …set before the program starts, and once more a millisecond in: a program that sets its pin up at start
    // clears the pretend level of a pin with no pull resistor, and would then read a released button as pressed.
    if (!asked.some((s) => s.name === pin.name && s.atMs === 0)) for (const atMs of [0, 1]) stimuli.push({ kind: 0, device: pin.device, pin: pin.pin, atMs, value: pin.activeLow ? 1 : 0 });
  }
  for (const s of asked) {
    const analogue = /^ain(\d)$/.exec(s.name);
    if (analogue) {
      if (!adcDevice) return { ok: false, command, board, report: "The simulated board of this project has no analogue input to set." };
      if (s.millivolts === undefined) return { ok: false, command, board, report: `Give ${s.name} a voltage in millivolts.` };
      stimuli.push({ kind: 1, device: adcDevice, pin: Number(analogue[1]), atMs: s.atMs, value: s.millivolts });
      continue;
    }
    const pin = board.pins.find((x) => x.name === s.name || x.also.includes(s.name));
    if (!pin) return { ok: false, command, board, report: `The simulated board has no input called "${s.name}". Its pins:\n${pinsText(board)}\nAnalogue inputs are ain0 and ain1.` };
    stimuli.push({ kind: 0, device: pin.device, pin: pin.pin, atMs: s.atMs, value: Boolean(s.active) !== pin.activeLow ? 1 : 0 });
  }
  stimuli.sort((x, y) => x.atMs - y.atMs);
  await writeFile(path.join(probeDir, "probe.c"), probeSource(stimuli));
  b = await build();
  if (b.exitCode !== 0) return { ok: false, command, board, report: `The project did not build for the simulated board.\n\n${b.output.slice(-6000)}` };
  const exe = path.join(dir, SIM_BUILD, "zephyr", "zephyr.exe");
  const r = await run(exe, ["-no-rt", `-stop_at=${p.seconds}`], { cwd: dir, timeoutMs: 60_000, signal: p.signal });
  if (r.spawnError || r.timedOut) return { ok: false, command, board, report: r.spawnError ? `The simulated program could not be started: ${r.spawnError}` : "The simulated program did not stop in time." };
  const sim = parseRun(r.output, board, p.seconds);
  const named = sim.inputs.map((i) => ({ ...i }));
  return { ok: true, command, board, run: { ...sim, inputs: named }, report: runText(sim) };
}

// ── A picture of a run ──────────────────────────────────────────────────────────────────────────────────────────

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The run as a timeline (SVG): one row per pin, one for printed lines. Colours come from the page's tokens. */
export function timelineSvg(run: SignalRun): string {
  // Inputs that only took their resting level at the start say nothing and are left out.
  const names = [...new Set([...run.inputs.filter((p) => p.ms > 0).map((p) => p.name), ...run.pins.map((p) => p.name)])].slice(0, 8);
  const W = 420, left = 70, right = 12, rowH = 46, top = 10;
  const span = Math.max(1, run.seconds * 1000);
  const x = (ms: number) => left + ((W - left - right) * Math.min(ms, span)) / span;
  // A voltage or a duty is a stepped line whose height is its share of the largest value it took.
  const levels = [
    ...[...new Set((run.analog ?? []).map((a) => a.name))].map((n) => ({ n, input: true, ev: run.analog!.filter((a) => a.name === n).map((a) => ({ ms: a.ms, v: a.mv })) })),
    ...[...new Set((run.pwm ?? []).map((a) => a.name))].map((n) => ({ n, input: false, ev: run.pwm!.filter((a) => a.name === n).map((a) => ({ ms: a.ms, v: a.periodUs ? a.pulseUs / a.periodUs : 0 })) })),
  ];
  const rows = names.length + levels.length + (run.lines.length ? 1 : 0);
  const H = top + rows * rowH + 28;
  const parts: string[] = [`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Timeline of pins and printed lines" style="width:100%;height:auto;display:block">`];
  const ticks = 4;
  for (let i = 0; i <= ticks; i++) {
    const ms = (span * i) / ticks;
    parts.push(`<line x1="${x(ms)}" y1="${top}" x2="${x(ms)}" y2="${H - 24}" stroke="var(--line)" stroke-width="1"/>`, `<text x="${x(ms)}" y="${H - 8}" text-anchor="${i === 0 ? "start" : i === ticks ? "end" : "middle"}" fill="var(--muted)" font-size="13">${fmt(ms / 1000)} s</text>`);
  }
  names.forEach((n, row) => {
    const isInput = !run.pins.some((p) => p.name === n);
    const ev = (isInput ? run.inputs : run.pins).filter((p) => p.name === n);
    const yLow = top + row * rowH + 34, yHigh = top + row * rowH + 10;
    let d = "", level = ev[0] && ev[0].ms === 0 ? ev[0].level : ((ev[0] ? 1 - ev[0].level : 0) as number);
    d += `M${x(0)} ${level ? yHigh : yLow}`;
    for (const e of ev) { d += ` H${x(e.ms)} V${e.level ? yHigh : yLow}`; level = e.level; }
    d += ` H${x(span)}`;
    parts.push(`<text x="4" y="${yLow - 8}" fill="var(--fg)" font-size="14">${esc(n)}</text>`, `<path d="${d}" fill="none" stroke="var(${isInput ? "--muted" : "--accent"})" stroke-width="2.5"/>`);
  });
  levels.forEach((series, k) => {
    const row = names.length + k;
    const yLow = top + row * rowH + 36, yHigh = top + row * rowH + 8;
    const peak = Math.max(...series.ev.map((e) => e.v), 1e-9);
    const y = (v: number) => yLow - ((yLow - yHigh) * v) / peak;
    let d = `M${x(series.ev[0]!.ms)} ${y(series.ev[0]!.v)}`;
    for (const e of series.ev.slice(1)) d += ` H${x(e.ms)} V${y(e.v)}`;
    d += ` H${x(span)}`;
    parts.push(`<text x="4" y="${yLow - 10}" fill="var(--fg)" font-size="13">${esc(series.n)}</text>`, `<path d="${d}" fill="none" stroke="var(${series.input ? "--muted" : "--accent"})" stroke-width="2.5"/>`);
  });
  if (run.lines.length) {
    const y = top + (names.length + levels.length) * rowH + 14;
    parts.push(`<text x="4" y="${y + 12}" fill="var(--fg)" font-size="14">printed</text>`);
    for (const l of run.lines.filter((l) => l.ms !== undefined).slice(0, 120)) parts.push(`<rect x="${x(l.ms!)}" y="${y}" width="5" height="16" rx="1.5" fill="var(--ok)"><title>${esc(`${fmt(l.ms!)} ms  ${l.text}`)}</title></rect>`);
  }
  parts.push("</svg>");
  return parts.join("");
}
