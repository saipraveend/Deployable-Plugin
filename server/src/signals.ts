/**
 * Signals: what a Zephyr program does to its pins and prints, over time, with no board.
 *
 * Zephyr can build an application for the computer it is built on (the native_sim board), with pretend pins.
 * The same sources that build for a real board build there, as long as they reach their pins through the board's
 * names (led0, sw0). This file builds the project that way with a small recorder beside it (a Zephyr module that
 * is not part of the firmware), runs it in simulated time, and reads back when each output pin changed and when
 * each line was printed. The times are the simulation's own, in microseconds (the kernel's tick is 0.1 ms here, as
 * on most boards), and the run takes no real time. Nothing electrical is modelled: this shows the program's timing and logic, not a waveform.
 *
 * What a requirement asks of a signal is given as data (a pin or a printed line, a measure, a figure and a
 * tolerance) and decided here by arithmetic, the same for every model.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, readFile, readlink, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { boardFilesChanged, ensureZephyr } from "./build.js";
import { run, tail, toolEnv } from "./exec.js";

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

/** The most the recorder writes to each of its two files in one run (pin changes; printed lines). Past it the run is not judged. */
export const RECORD_LIMIT_BYTES = 32 * 1024 * 1024;

/**
 * The recorder's source. It reports output pin changes and PWM settings and plays the inputs asked for. Its PWM
 * controller counts one cycle per microsecond, so periods and pulses read as times. What it reports goes to a file
 * through the host side (PROBE_HOST), not through printk: with logging on, printk passes through the log, which
 * can drop messages when busy.
 */
export function probeSource(steps: ProbeStep[]): string {
  const rows = steps.map((s) => `\t{ ${Math.round(s.atMs)}, ${s.kind}, "${s.device}", ${s.pin}, ${Math.round(s.value)} },`).join("\n");
  return `/* Written by Deployable. Reports what the program does to its pretend pins. Not part of the firmware. */
#define DT_DRV_COMPAT deployable_pwm_recorder
#include <stdarg.h>
#include <string.h>
#include <zephyr/kernel.h>
#include <zephyr/init.h>
#include <zephyr/device.h>
#include <zephyr/drivers/gpio.h>
#include <zephyr/drivers/gpio/gpio_emul.h>
#include <zephyr/drivers/pwm.h>
#include <zephyr/drivers/adc.h>
#include <zephyr/drivers/adc/adc_emul.h>
#include <zephyr/sys/printk.h>
#include "nsi_hw_scheduler.h"

/* In probe_host.c, on the host side of the simulator. */
extern void deployable_probe_event(const char *text);

#define PORT(n) DEVICE_DT_GET(n),
static const struct device *const ports[] = { DT_FOREACH_STATUS_OKAY(zephyr_gpio_emul, PORT) };
static struct gpio_callback cbs[ARRAY_SIZE(ports)];
static gpio_port_value_t last[ARRAY_SIZE(ports)];
/* The level the run wants on each input pin (-1: none yet), kept until the program makes the pin an input. */
static int8_t want[ARRAY_SIZE(ports)][32];
static bool applying;

/* The simulation's own time, the same clock that stamps printed lines. */
static uint64_t now_us(void) { return nsi_hws_get_time(); }

static void event(const char *fmt, ...)
{
	char b[128];
	va_list ap;
	va_start(ap, fmt);
	vsnprintk(b, sizeof(b), fmt, ap);
	va_end(ap);
	deployable_probe_event(b);
}

/* Setting the level of a pin that is not an input fails, and gpio_emul logs an error into the program's output. */
static void apply(int i, int p)
{
	gpio_flags_t flags = 0;
	if (applying || want[i][p] < 0 || gpio_emul_flags_get(ports[i], p, &flags) != 0 || !(flags & GPIO_INPUT)) return;
	applying = true;
	gpio_emul_input_set(ports[i], p, want[i][p]);
	applying = false;
}

static void changed(const struct device *port, struct gpio_callback *cb, gpio_port_pins_t pins)
{
	int i = cb - cbs;
	gpio_port_value_t now = 0;
	gpio_emul_output_get_masked(port, 0xffffffff, &now);
	gpio_port_value_t diff = (now ^ last[i]) & pins;
	last[i] = (last[i] & ~pins) | (now & pins);
	for (int p = 0; p < 32; p++) {
		if (diff & BIT(p)) event("@pin %s %d %llu %d\\n", port->name, p, now_us(), (int)((now >> p) & 1));
		/* A pin the program has just made an input takes the level the run wants it at. */
		if (pins & BIT(p)) apply(i, p);
	}
}

static int dpl_pwm_set(const struct device *dev, uint32_t channel, uint32_t period, uint32_t pulse, pwm_flags_t flags)
{
	event("@pwm %s %u %llu %u %u\\n", dev->name, channel, now_us(), period, pulse);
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
			gpio_flags_t flags = 0;
			for (int i = 0; i < ARRAY_SIZE(ports); i++) {
				if (ports[i] == port && stim[stim_next].pin < 32) {
					want[i][stim[stim_next].pin] = stim[stim_next].value ? 1 : 0;
					apply(i, stim[stim_next].pin);
				}
			}
			/* The last figure: whether the program could read it then (the pin is its input), or only once it makes it one. */
			gpio_emul_flags_get(port, stim[stim_next].pin, &flags);
			event("@in %s %d %llu %d %d\\n", stim[stim_next].port, stim[stim_next].pin, now_us(), stim[stim_next].value, (flags & GPIO_INPUT) ? 1 : 0);
		} else if (port != NULL) {
			adc_emul_const_value_set(port, stim[stim_next].pin, stim[stim_next].value);
			event("@ain %s %d %llu %d\\n", stim[stim_next].port, stim[stim_next].pin, now_us(), stim[stim_next].value);
		}
		stim_next++;
	}
	if (stim_next < ARRAY_SIZE(stim) && stim[stim_next].port != NULL) {
		k_work_schedule(&stim_work, K_TIMEOUT_ABS_MS(stim[stim_next].at_ms));
	}
}

static int probe_init(void)
{
	memset(want, -1, sizeof(want));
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

/**
 * The recorder's host side, built into the simulator itself (not the firmware). It takes the place of the
 * simulator's standard output, through which everything the program prints passes (printk, printf, the log), and
 * writes each line with the simulated time it was printed at. Pin changes go to a second file. Each file stops at
 * RECORD_LIMIT_BYTES with a last line "@full", so that a run that printed too much is not judged by its start alone,
 * and the simulation ends there.
 */
export const PROBE_HOST = `/* Written by Deployable. Writes what the program printed and did, with simulated times, to files. Not part of the firmware. */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdint.h>
#include <string.h>
#include <sys/types.h>
#include "nsi_tasks.h"
#include "nsi_cmdline.h"
#include "nsi_hw_scheduler.h"

#define LIMIT ${RECORD_LIMIT_BYTES}UL
static char *events_path, *console_path;
static FILE *events, *console, *real_stdout;
static unsigned long events_used, console_used;
static int line_start = 1;

static void put(FILE *f, unsigned long *used, const char *s, size_t n)
{
	if (f == NULL || *used >= LIMIT) return;
	if (*used + n > LIMIT) {
		/* Full: say so, and end the simulation at its next step rather than run on unrecorded. */
		fputs("\\n@full\\n", f);
		*used = LIMIT;
		nsi_hws_set_end_of_time(nsi_hws_get_time());
		return;
	}
	fwrite(s, 1, n, f);
	*used += n;
}

void deployable_probe_event(const char *text)
{
	put(events, &events_used, text, strlen(text));
}

static ssize_t console_write(void *cookie, const char *buf, size_t n)
{
	size_t from = 0;
	for (size_t i = 0; i < n; i++) {
		if (line_start && buf[i] != '\\n') {
			char stamp[40];
			int k = snprintf(stamp, sizeof(stamp), "@t %llu ", (unsigned long long)nsi_hws_get_time());
			put(console, &console_used, buf + from, i - from);
			put(console, &console_used, stamp, k);
			from = i;
			line_start = 0;
		}
		if (buf[i] == '\\n') line_start = 1;
	}
	put(console, &console_used, buf + from, n - from);
	return n;
}

static void add_options(void)
{
	static struct args_struct_t options[] = {
		{ .option = "deployable_events", .name = "path", .type = 's', .dest = (void *)&events_path, .descript = "Deployable: where to write pin changes" },
		{ .option = "deployable_console", .name = "path", .type = 's', .dest = (void *)&console_path, .descript = "Deployable: where to write printed lines" },
		ARG_TABLE_ENDMARKER
	};
	nsi_add_command_line_opts(options);
}
NSI_TASK(add_options, PRE_BOOT_1, 10);

static void open_files(void)
{
	/* Line by line, so that a program that crashes leaves everything it did up to then. */
	if (events_path != NULL && (events = fopen(events_path, "w")) != NULL) setvbuf(events, NULL, _IOLBF, 0);
	if (console_path != NULL) console = fopen(console_path, "w");
	if (console != NULL) {
		cookie_io_functions_t io = { .write = console_write };
		FILE *f = fopencookie(NULL, "w", io);
		if (f != NULL) {
			setvbuf(f, NULL, _IONBF, 0);
			setvbuf(console, NULL, _IOLBF, 0);
			fflush(stdout);
			real_stdout = stdout;
			stdout = f;
		}
	}
}
NSI_TASK(open_files, PRE_BOOT_2, 10);

static void close_files(void)
{
	if (real_stdout != NULL) { FILE *f = stdout; stdout = real_stdout; real_stdout = NULL; fclose(f); }
	if (console != NULL) { fclose(console); console = NULL; }
	if (events != NULL) { fclose(events); events = NULL; }
}
NSI_TASK(close_files, ON_EXIT_POST, 10);
`;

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

/** `waiting`: an input set while the program had not yet made the pin an input; the program reads it once it does. */
export interface PinEvent { name: string; ms: number; level: 0 | 1; waiting?: boolean }
/** A printed line. A line from Zephyr's log keeps its level and module ("<inf> app") in `source`, apart from its text. */
export interface LineEvent { ms?: number; text: string; source?: string }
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
  /** Every pin the run could show, whether or not it changed: the board's named pins, or a recording's signals. */
  names?: string[];
}

/** Colour codes a terminal reads (Zephyr's log colours its levels): not part of what was printed. */
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
/**
 * A line from Zephyr's log: "[00:00:01.250,000] <inf> app: text". Its stamp is when the program logged it, which
 * a deferred log prints later, so it is the line's time. "I: text" is the minimal log's form.
 */
const LOG_LINE = /^(?:\[([^\]]*)\]\s*)?<(err|wrn|inf|dbg)>\s+([^\s:]+):\s?(.*)$/;
const LOG_MINIMAL = /^([EWID]): (.*)$/;
const LOG_TIME = /^(\d+):(\d{2}):(\d{2})\.(\d{3}),(\d{3})$/;

/** A printed line as a person reads it: with its log level and module, when it has them. */
export const lineText = (l: LineEvent) => (l.source ? `${l.source}: ${l.text}` : l.text);

/**
 * Reads the recorder's output. Pins are named as the application names them. A line the program printed (one the
 * recorder stamped with its time, "@t …", or one in `untimed`, what it wrote past the recorder, such as to stderr)
 * is only ever a printed line: a program that prints "@pin …" does not make a pin change.
 */
export function parseRun(output: string, board: BoardPins, seconds: number, untimed = ""): SignalRun {
  const nameOf = (device: string, pin: number) => board.pins.find((p) => p.device === device && p.pin === pin)?.name ?? `${device}.${pin}`;
  const r: SignalRun = { seconds, pins: [], inputs: [], lines: [] };
  const raws = output.split("\n");
  const printedFrom = raws.length;
  if (untimed) raws.push(...untimed.split("\n"));
  for (const [k, raw] of raws.entries()) {
    const stamp = /^@t (\d+) (.*)$/.exec(raw);
    const body = (stamp ? stamp[2]! : raw).replace(ANSI, "").replace(/\s+$/, "");
    const recorder = !stamp && k < printedFrom;
    const other = recorder ? /^@(pwm|ain) (\S+) (\d+) (\d+) (-?\d+)(?: (\d+))?$/.exec(body.trim()) : null;
    if (other) {
      const ms = Number(other[4]) / 1000;
      if (ms >= seconds * 1000) continue;
      if (other[1] === "pwm") (r.pwm ??= []).push({ name: `pwm_led${other[3]}`, ms, periodUs: Number(other[5]), pulseUs: Number(other[6] ?? 0) });
      else (r.analog ??= []).push({ name: `ain${other[3]}`, ms: ms < 1 ? 0 : ms, mv: Number(other[5]) });
      continue;
    }
    const ev = recorder ? /^@(pin|in) (\S+) (\d+) (\d+) ([01])(?: ([01]))?$/.exec(body.trim()) : null;
    if (ev) {
      // What happens at the instant the run is stopped is not part of it: a count over 5 s covers 0 up to, not including, 5 s.
      const ms = Number(ev[4]) / 1000;
      if (ms >= seconds * 1000) continue;
      const level = Number(ev[5]) as 0 | 1;
      if (ev[1] === "pin") r.pins.push({ name: nameOf(ev[2]!, Number(ev[3])), ms, level });
      else {
        // An input is kept as the person thinks of it: 1 is pressed (active), whichever electrical level that is.
        const pin = board.pins.find((p) => p.device === ev[2] && p.pin === Number(ev[3]));
        // What the recorder sets at start-up (atMs 0) is the start, even if start-up took a moment; an input asked
        // for at 1 ms or later is played then, and is a change.
        r.inputs.push({ name: nameOf(ev[2]!, Number(ev[3])), ms: ms < 1 ? 0 : ms, level: (pin?.activeLow ? 1 - level : level) as 0 | 1, ...(ev[6] === "0" ? { waiting: true } : {}) });
      }
      continue;
    }
    if (!body.trim() || (recorder && body === "@full") || /^Stopped at /.test(body) || /^\*\*\* Booting Zephyr/.test(body)) continue;
    const log = LOG_LINE.exec(body);
    const minimal = log ? undefined : LOG_MINIMAL.exec(body);
    const t = log?.[1] ? LOG_TIME.exec(log[1].trim()) : null;
    const ms = t ? Number(t[1]) * 3_600_000 + Number(t[2]) * 60_000 + Number(t[3]) * 1000 + Number(t[4]) + Number(t[5]) / 1000 : stamp ? Number(stamp[1]) / 1000 : undefined;
    if (ms !== undefined && ms >= seconds * 1000) continue;
    const line: LineEvent = log ? { text: log[4]!, source: `<${log[2]}> ${log[3]}` } : minimal ? { text: minimal[2]!, source: minimal[1]! } : { text: body };
    r.lines.push(ms !== undefined ? { ms, ...line } : line);
  }
  return r;
}

/** Whether a printed line matches a check's expression: its text alone, or with its log level and module. */
const lineMatches = (re: RegExp, l: LineEvent) => re.test(l.text) || (l.source !== undefined && re.test(lineText(l)));

/** For large runs: Math.min(...xs) runs out of stack past some hundred thousand values. */
const minOf = (xs: number[], start = Infinity) => xs.reduce((a, b) => (b < a ? b : a), start);
const maxOf = (xs: number[], start = -Infinity) => xs.reduce((a, b) => (b > a ? b : a), start);
const stats = (xs: number[]) => (xs.length ? { mean: xs.reduce((a, b) => a + b, 0) / xs.length, min: minOf(xs), max: maxOf(xs) } : undefined);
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
  /**
   * For delay_ms from a button: which of its changes start a delay. press (the default) is the change to pressed
   * (active), release the change back, any both. An analogue input's every change starts one.
   */
  edge?: "press" | "release" | "any";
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
  // An interval in which a button changed was set by the person's hand, not by the program's own timing (a blink
  // cut short when the button is let go). Such intervals are left out, unless that leaves nothing to measure. A
  // voltage set on an analogue input is not a hand on this pin: often it is there for another requirement.
  const hands = run.inputs.filter((p) => p.ms > 0).map((p) => p.ms);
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
  const out: Partial<Record<Measure, { mean: number; min: number; max: number }>> = { pwm_period_us: stats(ev.map((e) => e.periodUs))!, duty_min_percent: one(minOf(duty)), duty_max_percent: one(maxOf(duty)) };
  // One sweep is from one rise through the middle of the duty's range to the next.
  const mid = (minOf(duty) + maxOf(duty)) / 2;
  const rises = ev.filter((_, i) => i > 0 && duty[i - 1]! < mid && duty[i]! >= mid).map((e) => e.ms);
  const sweep = stats(gaps(rises));
  if (sweep) out.duty_sweep_ms = sweep;
  if (atMs !== undefined) { const i = ev.findLastIndex((e) => e.ms <= atMs); if (i >= 0) out.duty_at_percent = one(duty[i]!); }
  return out;
}

const PIN_MEASURES: Measure[] = ["changes", "toggle_ms", "period_ms", "high_ms", "low_ms", "duty_percent", "first_high_ms", "first_low_ms", "level", "delay_ms", "pattern_ms"];
const LINE_MEASURES: Measure[] = ["count", "interval_ms", "first_ms"];
const PWM_MEASURES: Measure[] = ["pwm_period_us", "duty_min_percent", "duty_max_percent", "duty_sweep_ms", "duty_at_percent"];
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The pins a run knows by name, changed or not: those it was told of (see SignalRun.names), and any that changed. */
export function runPinNames(run: SignalRun): string[] {
  return [...new Set([...(run.names ?? []), ...run.pins.map((p) => p.name), ...run.inputs.map((p) => p.name)])];
}

/**
 * The pins and inputs the checks name that the run does not have at all. A check of one of them is not a finding
 * about the program: it names the wrong signal (a typo, or a recording whose channels were not renamed).
 */
export function missingSignals(run: SignalRun, checks: SignalCheck[]): string[] {
  const known = new Set([...runPinNames(run), ...(run.analog ?? []).map((a) => a.name)]);
  return [...new Set(checks.flatMap((c) => [c.pin, c.measure === "delay_ms" ? c.after : undefined]).filter((n): n is string => n !== undefined && !known.has(n)))];
}

/**
 * Decides each check by arithmetic. Every result's text starts with PASS or FAIL, as its `pass` says; a check with
 * nothing to measure fails, and its text says why.
 */
export function checkSignals(run: SignalRun, checks: SignalCheck[]): CheckResult[] {
  const known = runPinNames(run);
  const list = (xs: string[]) => (xs.length ? xs.join(", ") : "none");
  return checks.map((c): CheckResult => {
    const subject = c.pwm ? `PWM ${c.pwm}` : c.pin ? `pin ${c.pin}` : c.line !== undefined ? `lines matching /${c.line}/` : "check";
    const at = c.atMs !== undefined && (c.measure === "level" || c.measure === "duty_at_percent") ? ` at ${fmt(c.atMs)} ms` : "";
    const head = `${subject} ${c.measure}${at}`;
    const unmeasured = (why: string): CheckResult => ({ check: c, pass: false, text: `FAIL ${head}: nothing to measure: ${why}.` });
    /** Within the tolerance: a share of the figure, or for a duty in percent, percentage points either side of it. */
    const judge = (m: { mean: number; min: number; max: number }, how: "exact" | "share" | "points", note = "", failAnyway = false): CheckResult => {
      const tol = how === "exact" ? 0 : (c.tolerancePercent ?? 2);
      const lo = how === "points" ? c.expect - tol : c.expect - Math.abs(c.expect) * (tol / 100);
      const hi = how === "points" ? c.expect + tol : c.expect + Math.abs(c.expect) * (tol / 100);
      const op = c.op ?? "=";
      const pass = !failAnyway && (op === ">=" ? m.min >= lo : op === "<=" ? m.max <= hi : m.min >= lo - 1e-9 && m.max <= hi + 1e-9);
      const range = m.min === m.max ? fmt(m.mean) : `${fmt(m.mean)} (from ${fmt(m.min)} to ${fmt(m.max)})`;
      return { check: c, pass, measured: m, text: `${pass ? "PASS" : "FAIL"} ${head}: measured ${range}, required ${op === "=" ? "" : `${op} `}${c.expect}${tol ? ` within ${tol} %${how === "points" ? " points" : ""}` : ""}${note}` };
    };
    const one = (v: number) => ({ mean: v, min: v, max: v });
    const pwms = [...new Set((run.pwm ?? []).map((p) => p.name))];
    // A moment after the run's end was not seen: the last level before it is not the level at it.
    const past = (c.measure === "level" || c.measure === "duty_at_percent") && c.atMs !== undefined && c.atMs > run.seconds * 1000 + 1e-9
      ? `the run covered only ${run.seconds} s, so ${fmt(c.atMs)} ms is past its end; run for longer` : "";

    if (c.pwm) {
      if (!PWM_MEASURES.includes(c.measure)) return unmeasured(`${c.measure} is not a measure of a PWM output (those are ${PWM_MEASURES.join(", ")})`);
      if (past) return unmeasured(past);
      const set = pwms;
      const m = measurePwm(run, c.pwm, c.atMs)[c.measure];
      if (!m) {
        if (!set.includes(c.pwm)) return unmeasured(`the program never set this PWM output in this run${set.length ? ` (it set ${list(set)})` : ""}`);
        if (c.measure === "duty_at_percent") return unmeasured(c.atMs === undefined ? "give atMs, the moment the duty is asked about" : `the program had not set this PWM output by ${fmt(c.atMs)} ms`);
        return unmeasured("the duty did not rise through the middle of its range twice, so no whole sweep was seen");
      }
      return judge(m, /^duty_.*percent$/.test(c.measure) ? "points" : "share");
    }

    if (c.pin) {
      if (PWM_MEASURES.includes(c.measure)) return unmeasured(`${c.measure} is a measure of a PWM output: name the output as pwm${pwms.length ? ` (${list(pwms)})` : ""}, not pin`);
      if (!PIN_MEASURES.includes(c.measure)) return unmeasured(`${c.measure} is not a measure of a pin (those are ${PIN_MEASURES.join(", ")}; ${LINE_MEASURES.join(", ")} are for printed lines, given as line)`);
      if (!known.includes(c.pin)) return unmeasured(pwms.includes(c.pin) ? `${c.pin} is a PWM output: name it as pwm, not pin` : `no such pin in this run (pins: ${list(known)})`);
      if (past) return unmeasured(past);
      const ev = run.pins.filter((p) => p.name === c.pin);
      const never = ev.length ? "" : "the pin never changed in this run";
      if (c.measure === "level") {
        // The level the pin holds at a moment: its last change at or before it, or its level before the first
        // change. An input (a button) is read from its own changes: 1 is pressed.
        const own = ev.length ? ev : run.inputs.filter((p) => p.name === c.pin);
        const before = own.findLast((e) => e.ms <= (c.atMs ?? 0));
        const level = before ? before.level : own[0] ? 1 - own[0].level : 0;
        return judge(one(level), "exact", own.length ? "" : ` (${never}: 0 is its level from the start)`);
      }
      if (c.measure === "pattern_ms") {
        // The durations between the pin's changes, from its first rise, against the pattern repeated. `expect` is
        // how many whole repeats must be seen. A sequence played once may end on an on step (on, off, on).
        const pat = c.pattern ?? [];
        if (!pat.length || (pat.length % 2 && c.expect > 1)) return { check: c, pass: false, text: `FAIL ${head}: ${pat.length ? "a pattern that repeats needs an even number of durations" : "give the pattern"}: on, off, on, off…` };
        const from = ev.findIndex((e) => e.level === 1);
        const times = from < 0 ? [] : ev.slice(from).map((e) => e.ms);
        const hands = run.inputs.filter((p) => p.ms > 0).map((p) => p.ms);
        // The pattern is followed up to the first interval a button changed in: from there the person set the timing.
        const cut = times.findIndex((t, i) => i > 0 && hands.some((h) => h > times[i - 1]! && h <= t));
        const seen = gaps(cut < 0 ? times : times.slice(0, cut));
        const tolP = c.tolerancePercent ?? 2;
        const slack = (want: number) => Math.max(1, (want * tolP) / 100) + 1e-9;
        const bad = seen.findIndex((d, i) => Math.abs(d - pat[i % pat.length]!) > slack(pat[i % pat.length]!));
        // The level the pin holds at the end of the run counts as the next step when it has held it at least that
        // long: a sequence that ends at rest ("flash 3 times, then stay off") has no change to close its last step.
        const next = pat[seen.length % pat.length]!;
        const rests = bad < 0 && cut < 0 && times.length > 0 && Math.max(0, run.seconds * 1000) - times.at(-1)! >= next - slack(next);
        const good = bad < 0 ? seen.length + (rests ? 1 : 0) : bad;
        const repeats = Math.floor(good / pat.length);
        const pass = bad < 0 && repeats >= c.expect;
        const where = bad < 0 ? "" : `; duration ${bad + 1} was ${fmt(seen[bad]!)} ms where the pattern has ${pat[bad % pat.length]}`;
        const why = never ? `; ${never}` : from < 0 ? "; the pin never went high in this run" : "";
        return { check: c, pass, measured: one(repeats), text: `${pass ? "PASS" : "FAIL"} ${head}: ${plural(repeats, "whole repeat")} of the ${pat.length}-step pattern matched within ${tolP} % (at least 1 ms), required ${c.expect}${where}${cut < 0 ? "" : "; counted up to the change of an input"}${why}` };
      }
      if (c.measure === "delay_ms") return delay(run, c, ev, judge, unmeasured);
      const m = measurePin(run, c.pin)[c.measure];
      if (m) return judge(m, c.measure === "changes" ? "exact" : "share");
      if (never) return unmeasured(never);
      const rises = ev.filter((e) => e.level === 1).length;
      const why: Partial<Record<Measure, string>> = {
        toggle_ms: "the pin changed only once, and a time between changes needs two",
        period_ms: `the pin rose ${plural(rises, "time")}, and a period (rise to rise) needs two rises`,
        high_ms: "the pin was never high from a rise to a fall within the run",
        low_ms: "the pin was never low from a fall to a rise within the run",
        duty_percent: "the duty needs a whole time high and a whole time low, and the run has not both",
        first_high_ms: "the pin never went high in this run",
        first_low_ms: "the pin never went low in this run",
      };
      return unmeasured(why[c.measure] ?? "the pin did not change often enough");
    }

    if (c.line !== undefined) {
      if (!LINE_MEASURES.includes(c.measure)) return unmeasured(`${c.measure} is not a measure of printed lines (those are ${LINE_MEASURES.join(", ")})`);
      let re: RegExp;
      try { re = new RegExp(c.line); } catch { return { check: c, pass: false, text: `FAIL ${head}: /${c.line}/ is not a valid regular expression.` }; }
      const hit = run.lines.filter((l) => lineMatches(re, l));
      if (c.measure === "count") return judge(one(hit.length), "exact");
      // In the order they happened: a deferred log prints a line later than its own stamp, after lines printed since.
      const timed = hit.filter((l) => l.ms !== undefined).map((l) => l.ms!).sort((a, b) => a - b);
      if (c.measure === "first_ms" && timed.length) return judge(one(timed[0]!), "share");
      if (c.measure === "interval_ms" && timed.length >= 2) return judge(stats(gaps(timed))!, "share");
      const untimed = hit.length - timed.length;
      const without = untimed ? `${plural(untimed, "matching line was", "matching lines were")} printed without a time: they did not pass through the console the recorder times (printk, printf and the log do; writes to stderr do not)` : "";
      if (!run.lines.length) return unmeasured("nothing was printed in this run");
      if (!hit.length) return unmeasured(`no printed line matched (${plural(run.lines.length, "line")} printed, e.g. "${lineText(run.lines[0]!).slice(0, 60)}")`);
      if (!timed.length) return unmeasured(without);
      return unmeasured(`only one matching line was printed with a time, and a time between lines needs two${without ? `; ${without}` : ""}`);
    }
    return unmeasured("name a pin (pin), a printed line (line, a regular expression) or a PWM output (pwm)");
  });
}

/**
 * delay_ms: from each press of the input (or release, or both: `edge`) to the pin's next change before the next
 * such edge. An edge the pin did not answer is counted; it fails an upper bound or an exact figure, as never is
 * later than any figure, and meets a lower bound. `after` may also name a signal of the run that is not an input it
 * played (a recording's channel, another pin): which of its levels is a press is not known, so `edge` must say.
 */
function delay(run: SignalRun, c: SignalCheck, ev: PinEvent[], judge: (m: { mean: number; min: number; max: number }, how: "share", note?: string, failAnyway?: boolean) => CheckResult, unmeasured: (why: string) => CheckResult): CheckResult {
  if (!c.after) return unmeasured("give after: the input the delay is measured from");
  const button = run.inputs.filter((p) => p.name === c.after);
  const analog = (run.analog ?? []).filter((a) => a.name === c.after);
  const signal = button.length || analog.length ? [] : run.pins.filter((p) => p.name === c.after);
  if (!button.length && !analog.length && !signal.length) {
    // A channel or pin the run has that never changed is there: it gave no change to measure from.
    if (runPinNames(run).includes(c.after)) return unmeasured(`${c.after} never changed in this run, so there was no change of it to measure from`);
    const inputs = [...new Set([...run.inputs.map((p) => p.name), ...(run.analog ?? []).map((a) => a.name)])];
    return unmeasured(`no input called ${c.after} in this run (inputs: ${inputs.length ? inputs.join(", ") : "none"})`);
  }
  if (signal.length && !c.edge) return unmeasured(`${c.after} is a signal of this run, not a button the run pressed, so which of its changes is a press is not known: give edge (press: each rise to 1; release: each fall to 0; any)`);
  const edge = analog.length ? "any" : (c.edge ?? "press");
  const word = (signal.length ? { press: "rise", release: "fall", any: "change" } : { press: "press", release: "release", any: "change" })[edge];
  let edges: number[];
  if (button.length || signal.length) {
    // A button's level at the start is where it rests, not a press, as is a signal's; a repeated level is not a change.
    const from = button.length ? button : signal;
    let level = from.findLast((p) => p.ms <= 0)?.level ?? (button.length ? 0 : 1 - from[0]!.level);
    edges = [];
    for (const p of from.filter((x) => x.ms > 0)) {
      if (p.level !== level && (edge === "any" || (edge === "press") === (p.level === 1))) edges.push(p.ms);
      level = p.level;
    }
  } else edges = analog.filter((a) => a.ms > 0).map((a) => a.ms);
  const never = signal.length ? `never ${{ press: "rose", release: "fell", any: "changed" }[edge]}` : `was never ${{ press: "pressed", release: "released", any: "changed" }[edge]}`;
  if (!edges.length) return unmeasured(`${c.after} ${never} in this run (its start is not a ${word})`);
  const outs = ev.map((e) => e.ms);
  const delays: number[] = [];
  let missed = 0;
  edges.forEach((t, i) => {
    const o = outs.find((x) => x >= t && x < (edges[i + 1] ?? Infinity));
    if (o === undefined) missed++;
    else delays.push(o - t);
  });
  const of = `${missed} of ${plural(edges.length, `${word} of ${c.after}`, `${word}${word === "press" ? "es" : "s"} of ${c.after}`)}`;
  if (!delays.length) return unmeasured(`pin ${c.pin} did not change after any of the ${plural(edges.length, word, `${word}${word === "press" ? "es" : "s"}`)} of ${c.after}`);
  const note = missed ? `; ${of} had no change of ${c.pin} after it (before the next ${word}, or the end of the run)` : "";
  return judge(stats(delays)!, "share", note, missed > 0 && (c.op ?? "=") !== ">=");
}

/**
 * The run as a few lines of text an agent shows the person as they are, in any chat or terminal: one row per pin
 * (a full block where the pin is high), one for printed lines, and a time scale. Each column is one slice of the
 * run; a pin that was high for any part of a slice shows as high for it.
 */
export function timelineText(run: SignalRun, maxColumns = 56): string {
  // A slice is half the shortest time any pin or input holds a level, so that equal times draw as equal widths (a
  // 200 ms press as wide as a 200 ms blink). When the whole run does not fit at that scale, its start is shown, and
  // the scale says so. Printed lines only need a column each: they narrow the slice until the whole run fits, no further.
  const total = Math.max(1, run.seconds * 1000);
  const shortestOf = (ev: { name: string; ms: number }[]) => minOf([...new Set(ev.map((e) => e.name))].map((n) => minOf(gaps(ev.filter((e) => e.name === n).map((e) => e.ms)).filter((g) => g > 0))));
  const held = minOf([shortestOf(run.pins), shortestOf(run.inputs.filter((p) => p.ms > 0))]);
  const printed = minOf(gaps(run.lines.filter((l) => l.ms !== undefined).map((l) => l.ms!)).filter((g) => g > 0));
  const byLevel = Number.isFinite(held) ? Math.max(held / 2, total / (maxColumns * 40)) : Infinity;
  const byLine = Number.isFinite(printed) ? Math.max(printed / 2, total / maxColumns) : Infinity;
  // Lines narrow a level's slice by a whole number of times, so that levels still draw as equal widths.
  const slice = !Number.isFinite(byLevel) ? (Number.isFinite(byLine) ? byLine : total / maxColumns) : byLine < byLevel ? byLevel / Math.max(1, Math.floor(byLevel / byLine)) : byLevel;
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
    const pulses = minOf(gaps(ev.map((e) => e.ms)).filter((g) => g > 0)) < w;
    high.forEach((h, c) => { cells[c] = h >= w / 2 || (pulses && h > 0); });
    rows.push(`${n.padEnd(width)} ${cells.map((h) => (h ? "█" : "▁")).join("")}`);
  }
  // A voltage or a duty is drawn as a bar whose height is its share of the largest value it took.
  const bars = " ▁▂▃▄▅▆▇█";
  const level = (label: string, ev: { ms: number; v: number }[]) => {
    const top = maxOf(ev.map((e) => e.v), 1e-9);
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
  // A span under a second is labelled in ms: in seconds its labels would all read "0 s".
  const label = (ms: number) => (span < 1000 ? `${fmt(ms)} ms` : `${fmt(ms / 1000)} s`);
  const end = label(span);
  const mid = label(span / 2);
  // The labels never overwrite each other: the middle one is left out where it does not fit with a space either
  // side, and the end one moves right, past the last column if it must, rather than onto "0 s".
  const scale = new Array<string>(columns).fill(" ");
  const put = (text: string, start: number) => [...text].forEach((ch, i) => { scale[start + i] = ch; });
  const zero = label(0);
  const endAt = Math.max(columns - end.length, zero.length + 1);
  const midAt = Math.floor(columns / 2) - Math.floor(mid.length / 2);
  put(zero, 0);
  if (midAt > zero.length && midAt + mid.length < endAt) put(mid, midAt);
  put(end, endAt);
  rows.push(`${"".padEnd(width)} ${Array.from(scale, (ch) => ch ?? " ").join("")}`);
  if (span < total) rows.push(`(the first ${label(span)} of ${fmt(total / 1000)} s)`);
  return rows.join("\n");
}

/** One line per pin that changed, with its figures ("SIGNAL led0: 8 changes; period ms: 500…"): for a simulated run or a recording. */
export function signalLines(run: SignalRun): string[] {
  return [...new Set(run.pins.map((p) => p.name))].map((n) => {
    const m = measurePin(run, n);
    const part = (k: Measure, label: string) => (m[k] ? `${label} ${fmt(m[k]!.mean)}${m[k]!.min !== m[k]!.max ? ` (${fmt(m[k]!.min)} to ${fmt(m[k]!.max)})` : ""}` : "");
    return `SIGNAL ${n}: ${[`${m.changes!.mean} changes`, part("toggle_ms", "a change every ms:"), part("period_ms", "period ms:"), part("high_ms", "high ms:"), part("low_ms", "low ms:"), part("duty_percent", "duty %:")].filter(Boolean).join("; ")}`;
  });
}

/** The run in words: one line per pin with its figures, then the printed lines with their times. */
export function runText(run: SignalRun): string {
  const out: string[] = [`Simulated run of ${run.seconds} s on Zephyr's native_sim board (pretend pins; times are the simulation's own, exact to 0.1 ms; nothing electrical is modelled).`, ""];
  const names = [...new Set(run.pins.map((p) => p.name))];
  if (!names.length) out.push("No output pin changed.");
  // A program that neither printed nor drove a pin (nor a PWM output) gave the run nothing to judge. That is a fact about this run; where it
  // stopped is found by printing, since the run shows every printed line with its time. A short run may just have
  // ended before the program's first action.
  if (!names.length && !run.lines.length && !(run.pwm ?? []).length) {
    const why = "it returned early, or a call it repeats fails each time without a word. Print the result code of each set-up call and of each read, and run again: the printed lines show where it stops.";
    out.push(run.seconds < 2
      ? `The program printed nothing and drove no output in the first ${run.seconds} s, which is all this run covered. If its first action comes later than that, run for longer (seconds). If not, ${why}`
      : `The program printed nothing and drove no output in this ${run.seconds} s run: ${why}`);
  }
  out.push(...signalLines(run));
  for (const n of [...new Set((run.pwm ?? []).map((x) => x.name))]) {
    const m = measurePwm(run, n);
    out.push(`PWM ${n}: ${run.pwm!.filter((x) => x.name === n).length} settings; period us: ${fmt(m.pwm_period_us!.mean)}${m.pwm_period_us!.min !== m.pwm_period_us!.max ? ` (${fmt(m.pwm_period_us!.min)} to ${fmt(m.pwm_period_us!.max)})` : ""}; duty %: from ${fmt(m.duty_min_percent!.mean)} to ${fmt(m.duty_max_percent!.mean)}${m.duty_sweep_ms ? `; one sweep every ms: ${fmt(m.duty_sweep_ms.mean)}` : ""}`);
  }
  for (const a of run.analog ?? []) out.push(`ANALOGUE ${a.name} set to ${a.mv} mV at ${fmt(a.ms)} ms`);
  if (run.inputs.length) out.push("", ...run.inputs.filter((i) => i.ms > 0 || i.level === 1).map((i) => `INPUT ${i.name} ${i.level ? "pressed (active)" : "released"} at ${fmt(i.ms)} ms${i.waiting ? " (the program had not set this pin up as an input yet: it reads this level once it does)" : ""}`));
  out.push("", `PRINTED (${run.lines.length} lines):`, ...run.lines.slice(0, 200).map((l) => `${l.ms !== undefined ? `${fmt(l.ms).padStart(8)} ms  ` : "             "}${lineText(l)}`));
  out.push("", "EVENTS:", ...run.pins.slice(0, 400).map((p) => `${fmt(p.ms).padStart(8)} ms  ${p.name} -> ${p.level}`));
  return out.join("\n");
}

// ── Building and running ────────────────────────────────────────────────────────────────────────────────────────

export interface SignalsResult {
  ok: boolean;
  report: string;
  run?: SignalRun;
  board?: BoardPins;
  command: string;
  /** The run could not be made on this machine (no Linux, no Zephyr, a build that could not start): no fault of the program's. */
  setup?: boolean;
}

/** Zephyr's build splits the lists it is given (extra modules, conf files, overlays) at spaces and semicolons. */
const SPLITS = /[\s;]/;

/**
 * Where the recorder's files are written: the project's own .deployable/sim, unless the project's path has a space
 * or a semicolon in it, which Zephyr's build would split the paths at. Then a folder of the project's own under
 * ~/.deployable/probe, or under the temporary folder.
 */
export async function probeFolder(dir: string, home = os.homedir(), tmp = os.tmpdir()): Promise<string | undefined> {
  const key = createHash("sha256").update(path.resolve(dir)).digest("hex").slice(0, 16);
  for (const d of [path.join(dir, ".deployable", "sim"), path.join(home, ".deployable", "probe", key), path.join(tmp, `deployable-probe-${key}`)]) {
    if (SPLITS.test(path.resolve(d))) continue;
    try { await mkdir(d, { recursive: true }); return d; } catch { /* the next place */ }
  }
  return undefined;
}

const DTS_FAILED = /devicetree error|failed to preprocess devicetree|CMake Error at [^\n]*dts\.cmake/i;

/** What the simulator writes besides the recorder's files (its own warnings, the program's writes to stderr) is read whole up to this. */
const REST_LIMIT_CHARS = 4 * 1024 * 1024;

/** The overlays Zephyr 4.1 applies to SIM_BOARD from a project's boards folder: its full and short names, not native_sim.overlay. */
const SIM_BOARD_OVERLAYS = ["native_sim_native_64.overlay", "native_sim_64.overlay"];

/** The recorder's steps for a run: each button's resting level, then the inputs asked for, in time order. */
function stimuliFor(board: BoardPins, dts: string, asked: Stimulus[]): { steps: ProbeStep[] } | { problem: string } {
  const adcDevice = /\badc0: ([\w@,.+-]+) \{/.exec(dts)?.[1];
  const steps: ProbeStep[] = [];
  // A button rests released unless the run says otherwise, whichever level that is on its pin. The recorder sets
  // it once the program has made the pin an input (setting it earlier fails), and again each time the program sets
  // the pin up: a pin with no pull resistor would otherwise read as pressed.
  for (const pin of board.pins.filter((x) => /^(sw|button)/i.test(x.name) || x.also.some((a) => /^(sw|button)/i.test(a)))) {
    if (!asked.some((s) => (s.name === pin.name || pin.also.includes(s.name)) && s.atMs === 0)) steps.push({ kind: 0, device: pin.device, pin: pin.pin, atMs: 0, value: pin.activeLow ? 1 : 0 });
  }
  for (const s of asked) {
    const analogue = /^ain(\d+)$/.exec(s.name);
    if (analogue) {
      // The simulated board's ADC has two channels (SIM_OVERLAY).
      if (!adcDevice || Number(analogue[1]) > 1) return { problem: `The simulated board has no analogue input called ${s.name}. Its analogue inputs are ain0 and ain1${adcDevice ? "" : ", and this project's simulated board has neither"}.` };
      if (s.millivolts === undefined) return { problem: `Give ${s.name} a voltage in millivolts.` };
      steps.push({ kind: 1, device: adcDevice, pin: Number(analogue[1]), atMs: s.atMs, value: s.millivolts });
      continue;
    }
    const pin = board.pins.find((x) => x.name === s.name || x.also.includes(s.name));
    if (!pin) return { problem: `The simulated board has no input called "${s.name}". Its pins:\n${pinsText(board)}\nAnalogue inputs are ain0 and ain1.` };
    // Left out, `active` would have to mean one or the other; a press meant as a release (or the reverse) would go unseen.
    if (s.active === undefined) return { problem: `Say for ${s.name} at ${s.atMs} ms whether it is pressed (active: true) or released (active: false).` };
    steps.push({ kind: 0, device: pin.device, pin: pin.pin, atMs: s.atMs, value: s.active !== pin.activeLow ? 1 : 0 });
  }
  steps.sort((x, y) => x.atMs - y.atMs);
  return { steps };
}

export async function runSignals(dir: string, p: { seconds: number; inputs?: Stimulus[]; signal?: AbortSignal; onOutput?: (chunk: string) => void }): Promise<SignalsResult> {
  const command = `west build -b ${SIM_BOARD} + recorder; zephyr.exe -no-rt -stop_at=${p.seconds}`;
  if (!existsSync(path.join(dir, "prj.conf"))) return { ok: false, command, report: "Signals need a Zephyr project (a prj.conf beside CMakeLists.txt). For other projects use simulate or trace." };
  if (process.platform !== "linux") return { ok: false, command, report: `Simulated runs use Zephyr's native_sim board, which builds and runs only on Linux (on Windows: in WSL). This computer runs ${process.platform}. Building for the real board, register traces and judging a recording from a logic analyser still work here.`, setup: true };
  const problem = await ensureZephyr(undefined, p.onOutput, p.signal);
  if (problem) return { ok: false, command, report: problem, setup: true };
  const probeDir = await probeFolder(dir);
  if (!probeDir) return { ok: false, command, report: `The project's path (${dir}) has a space or a semicolon in it, which Zephyr's build splits paths at, and no folder without one could be written for the recorder (tried ~/.deployable/probe and ${os.tmpdir()}). Move the project to a path without spaces, or set TMPDIR to such a folder.`, setup: true };
  await mkdir(path.join(probeDir, "zephyr"), { recursive: true });
  await mkdir(path.join(probeDir, "dts", "bindings"), { recursive: true });
  await writeFile(path.join(probeDir, "zephyr", "module.yml"), "build:\n  cmake: .\n  settings:\n    dts_root: .\n");
  await writeFile(path.join(probeDir, "dts", "bindings", "deployable,pwm-recorder.yaml"), PWM_BINDING);
  // The host side is built into the simulator itself, beside the firmware (native_sim only).
  await writeFile(path.join(probeDir, "CMakeLists.txt"), "zephyr_library_named(deployable_probe)\nzephyr_library_sources(probe.c)\nif(TARGET native_simulator)\n  target_sources(native_simulator INTERFACE ${CMAKE_CURRENT_SOURCE_DIR}/probe_host.c)\nendif()\n");
  await writeFile(path.join(probeDir, "probe_host.c"), PROBE_HOST);
  // 10000 ticks a second, Zephyr's own for a tickless kernel and most real boards': a sleep of N ms then lasts N ms
  // and a tenth, as there, not N + 1. printk goes straight to the console, so that each line is timed when printed:
  // through a deferred log it would be printed, and timed, later.
  await writeFile(path.join(probeDir, "sim.conf"), "CONFIG_GPIO=y\nCONFIG_GPIO_EMUL=y\nCONFIG_ADC=y\nCONFIG_ADC_EMUL=y\nCONFIG_PWM=y\nCONFIG_SYS_CLOCK_TICKS_PER_SEC=10000\nCONFIG_LOG_PRINTK=n\n");
  await writeFile(path.join(probeDir, "sim.overlay"), SIM_OVERLAY);
  // Builds run code and scripts an AI model wrote: they get the environment without its secrets.
  const env = toolEnv({ ...process.env, ZEPHYR_TOOLCHAIN_VARIANT: "host" });
  // An earlier version kept a marker here that, once set by any failed build, left Deployable's pins out for good.
  await rm(path.join(dir, ".deployable", "sim", "own-pins"), { force: true });
  // A project that describes the simulated board's extra pins itself (its own overlay for native_sim, under a name
  // Zephyr applies to it) is built with its own description: Deployable's would name the same pins twice.
  const boardsDir = path.join(dir, "boards");
  const boardFiles = existsSync(boardsDir) ? readdirSync(boardsDir) : [];
  const describesIt = existsSync(path.join(dir, "app.overlay")) || boardFiles.some((f) => SIM_BOARD_OVERLAYS.includes(f));
  const ignored = boardFiles.filter((f) => /^native_sim.*\.overlay$/.test(f) && !SIM_BOARD_OVERLAYS.includes(f));
  const notes: string[] = [];
  if (ignored.length) notes.push(`Zephyr does not apply ${ignored.map((f) => `boards/${f}`).join(", ")} to the simulated board (${SIM_BOARD}); it reads boards/${SIM_BOARD_OVERLAYS[0]}.`);
  // Zephyr's build splits even the project's own prj.conf and overlay paths at spaces, so a project whose path has
  // one is built through a link to it whose path has none. The build lands in the same place.
  let src = dir;
  if (SPLITS.test(path.resolve(dir))) {
    src = path.join(probeDir, "project");
    try {
      if ((await readlink(src).catch(() => undefined)) !== path.resolve(dir)) { await rm(src, { force: true }); await symlink(path.resolve(dir), src, "dir"); }
    } catch (err) {
      return { ok: false, command, report: `The project's path (${dir}) has a space or a semicolon in it, which Zephyr's build splits paths at, and a link to it without one could not be made (${(err as Error).message}). Move the project to a path without spaces.`, setup: true };
    }
  }
  // Deployable's extra pins are added unless the project describes them, or its devicetree does not build with
  // them; that is decided afresh each run, so a failure for any other reason never leaves them out for good.
  let withPins = !describesIt;
  // Zephyr looks for the project's overlay and settings files for the board once, when it sets up the build folder,
  // and keeps that list: a boards/native_sim_native_64.overlay or .conf added (or removed) since is read only by a
  // fresh build; otherwise the run would be of the program as built before that file.
  const configure = (pins: boolean) => run("west", ["build", "-p", boardFilesChanged(src, SIM_BOARD, path.join(src, SIM_BUILD)) ? "always" : "auto", "-b", SIM_BOARD, "-d", path.join(src, SIM_BUILD), src, "--", `-DZEPHYR_EXTRA_MODULES=${probeDir}`, `-DEXTRA_CONF_FILE=${path.join(probeDir, "sim.conf")}`, `-DEXTRA_DTC_OVERLAY_FILE=${pins ? path.join(probeDir, "sim.overlay") : ""}`], { cwd: src, timeoutMs: 10 * 60_000, signal: p.signal, env, onOutput: p.onOutput });
  const build = async () => {
    const b = await configure(withPins);
    if (b.exitCode === 0 || !withPins || !DTS_FAILED.test(b.output)) return b;
    const again = await configure(false);
    if (again.exitCode !== 0) return b;
    withPins = false;
    const why = /devicetree error[^\n]*|Error: [^\n]*\.(?:overlay|dts)[^\n]*/i.exec(b.output)?.[0];
    notes.push(`Deployable's extra pins (led1 to led3, sw0, sw1, pwm_led0 to pwm_led3, ain0, ain1) were left out of this run: the project's devicetree did not build with them${why ? ` (${why.trim()})` : ""}.`);
    return again;
  };
  // A build that could not start, ran out of time or was stopped says so: "did not build" with nothing after it
  // sends the reader looking for a fault in the code that is not there.
  const failed = (b: { output: string; spawnError?: string; timedOut?: boolean }, board?: BoardPins): SignalsResult => ({
    ok: false, command, ...(board ? { board } : {}), ...(b.spawnError || b.timedOut || p.signal?.aborted ? { setup: true } : {}),
    report: `${notes.length ? `${notes.join("\n")}\n\n` : ""}${
      b.spawnError ? `The build for the simulated board could not be started: ${b.spawnError}. This is not a fault in the program: Zephyr's west tool is not where this process looks for it (ZEPHYR_BASE is ${process.env.ZEPHYR_BASE ?? "not set"}).`
      : b.timedOut ? "The build for the simulated board did not finish within 10 minutes, so it was stopped. Nothing in the program was judged."
      : p.signal?.aborted ? "The build for the simulated board was stopped before it ended, so nothing was judged."
      : "The project did not build for the simulated board."}${b.output.trim() ? `\n\n${b.output.slice(-6000)}` : ""}`,
  });
  // The first build has no inputs: it produces the board description that names them.
  const dtsFile = path.join(dir, SIM_BUILD, "zephyr", "zephyr.dts");
  if (!existsSync(path.join(probeDir, "probe.c")) || !existsSync(dtsFile)) await writeFile(path.join(probeDir, "probe.c"), probeSource([]));
  if (!existsSync(dtsFile)) {
    const b = await build();
    if (b.exitCode !== 0 || !existsSync(dtsFile)) return failed(b);
  }
  let dts = await readFile(dtsFile, "utf8");
  let board = pinsOfDts(dts);
  // The board description read before this build can be an earlier one's (an overlay edited since): when the
  // build changes it, the inputs are worked out again from the new one and the program built once more.
  for (let tries = 0; ; tries++) {
    const s = stimuliFor(board, dts, p.inputs ?? []);
    if ("problem" in s) return { ok: false, command, board, report: s.problem };
    await writeFile(path.join(probeDir, "probe.c"), probeSource(s.steps));
    const b = await build();
    if (b.exitCode !== 0) return failed(b, board);
    const fresh = await readFile(dtsFile, "utf8");
    if (fresh === dts || JSON.stringify(pinsOfDts(fresh)) === JSON.stringify(board) || tries > 0) { dts = fresh; board = pinsOfDts(fresh); break; }
    dts = fresh;
    board = pinsOfDts(fresh);
  }
  const exe = path.join(dir, SIM_BUILD, "zephyr", "zephyr.exe");
  // The recorder writes the pin changes and the printed lines to files, whole: a run is never judged by a part
  // of it as if that were all of it.
  const eventsFile = path.join(probeDir, "events.txt");
  const printedFile = path.join(probeDir, "printed.txt");
  await Promise.all([rm(eventsFile, { force: true }), rm(printedFile, { force: true })]);
  let rest = "";
  let restChars = 0;
  const r = await run(exe, ["-no-rt", `-stop_at=${p.seconds}`, `-deployable_events=${eventsFile}`, `-deployable_console=${printedFile}`], {
    cwd: dir, timeoutMs: 60_000, signal: p.signal,
    onOutput: (chunk) => { restChars += chunk.length; if (restChars <= REST_LIMIT_CHARS) rest += chunk; },
  });
  if (r.spawnError || r.timedOut) return { ok: false, command, board, report: r.spawnError ? `The simulated program could not be started: ${r.spawnError}` : `The simulated program did not get through its ${p.seconds} s within a minute of real time (a program that waits by busy-looping simulates slowly), so the run was not judged. Run for fewer seconds.` };
  if (p.signal?.aborted) return { ok: false, command, board, report: "The simulated run was stopped before its end, so it was not judged." };
  const [events, printed] = await Promise.all([readFile(eventsFile, "utf8").catch(() => undefined), readFile(printedFile, "utf8").catch(() => undefined)]);
  // Once read they are not needed: up to RECORD_LIMIT_BYTES each, they would stay behind in the project (or, for a
  // path with a space, under ~/.deployable/probe) after every run.
  await Promise.all([rm(eventsFile, { force: true }), rm(printedFile, { force: true })]);
  if (events === undefined || printed === undefined) return { ok: false, command, board, report: `The simulated program ended without starting its recorder (exit code ${r.exitCode}), so there is nothing to judge.\n\n${tail(r.output, 4000)}` };
  if (/^@full$/m.test(events) || /^@full$/m.test(printed) || restChars > REST_LIMIT_CHARS) {
    const mb = Math.round(RECORD_LIMIT_BYTES / (1024 * 1024));
    return { ok: false, command, board, report: `In ${p.seconds} s the program changed its pins or printed more than the recorder keeps (${mb} MB of pin changes, ${mb} MB of printed lines, ${Math.round(REST_LIMIT_CHARS / (1024 * 1024))} MB of other output), so the run was not judged: a part of a run judged as the whole could pass what fails. Run for fewer seconds, or print less often.` };
  }
  const sim: SignalRun = { ...parseRun(`${events}\n${printed}`, board, p.seconds, rest), names: board.pins.map((x) => x.name) };
  const words = `${notes.length ? `${notes.join("\n")}\n\n` : ""}${runText(sim)}`;
  // The simulator says "Stopped at" when the run reaches its end. A program that crashed, hit a fatal error or
  // exited ended early: what it did up to then is shown, but not judged, as checks on a program that died part way
  // could pass what fails (a LED that is off because nothing runs any more).
  if (!/^@t \d+ Stopped at /m.test(printed) || r.exitCode !== 0) {
    const lastMs = maxOf([...sim.pins, ...sim.inputs.filter((i) => i.ms > 0), ...sim.lines.filter((l) => l.ms !== undefined)].map((e) => e.ms!), 0);
    const how = r.exitCode === null ? "it was stopped by a signal (a crash, such as a bad pointer)" : r.exitCode !== 0 ? `it exited with code ${r.exitCode} (a fatal error, an assertion or an exit)` : "it exited";
    const said = sim.lines.slice(-8).map((l) => `${l.ms !== undefined ? `${fmt(l.ms)} ms  ` : ""}${lineText(l)}`).join("\n");
    const other = tail(r.output.trim(), 1500);
    return { ok: false, command, board, run: sim, report: `The simulated program ended before the run's ${p.seconds} s, at about ${fmt(lastMs)} ms: ${how}. A run that ended early is not judged.${said ? `\n\nIts last printed lines:\n${said}` : ""}${other ? `\n\nThe simulator's own output:\n${other}` : ""}\n\n${words}` };
  }
  return { ok: true, command, board, run: sim, report: words };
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
    const peak = maxOf(series.ev.map((e) => e.v), 1e-9);
    const y = (v: number) => yLow - ((yLow - yHigh) * v) / peak;
    let d = `M${x(series.ev[0]!.ms)} ${y(series.ev[0]!.v)}`;
    for (const e of series.ev.slice(1)) d += ` H${x(e.ms)} V${y(e.v)}`;
    d += ` H${x(span)}`;
    parts.push(`<text x="4" y="${yLow - 10}" fill="var(--fg)" font-size="13">${esc(series.n)}</text>`, `<path d="${d}" fill="none" stroke="var(${series.input ? "--muted" : "--accent"})" stroke-width="2.5"/>`);
  });
  if (run.lines.length) {
    const y = top + (names.length + levels.length) * rowH + 14;
    parts.push(`<text x="4" y="${y + 12}" fill="var(--fg)" font-size="14">printed</text>`);
    for (const l of run.lines.filter((l) => l.ms !== undefined).slice(0, 120)) parts.push(`<rect x="${x(l.ms!)}" y="${y}" width="5" height="16" rx="1.5" fill="var(--ok)"><title>${esc(`${fmt(l.ms!)} ms  ${lineText(l)}`)}</title></rect>`);
  }
  parts.push("</svg>");
  return parts.join("");
}
