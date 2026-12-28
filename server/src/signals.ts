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
import { lstat, mkdir, mkdtemp, readdir, readlink, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { boundedTest } from "./bounded.js";
import { boardFilesChanged, buildWithLibraries, ensureZephyr, foreignWestNote } from "./build.js";
import { DATA_MARK, DATA_NOTE, cleanOutput, endOf, shownData } from "./clean.js";
import { librariesLacking } from "./drivers.js";
import { undriven, whyNotBuilt } from "./linked.js";
import { run, tail, toolEnv } from "./exec.js";
import { NOT_SUPPORTED, PRETEND_SENSORS, hostLimits, notSupportedText, simBuildLimit, simBuildLimitText, zephyrInstallLimit } from "./support.js";
import { LinkRefused, canvasPath, canvasPathForRead, readRegular, readRegularBytes, writeWhole } from "./safefs.js";
import { SCREEN_BINDING, SCREEN_DEFAULT, SCREEN_HOST, SCREEN_LIMIT_BYTES, SCREEN_LVGL, SCREEN_SOURCE, STRIP_BINDING, STRIP_DEFAULT, STRIP_SOURCE, FINGERS, TOUCH_BINDING, TOUCH_SOURCE, followsFingers, touchConf, usesTouch, lvglInColour, parseScreen, partsDrawnOn, shieldInTheWay, shieldsNamed, SCREEN_TIMES, screenLines, screenOverlay, screenRun, type Drawn, type ScreenRun, type ScreenSpec } from "./screen.js";
import { makeSketch, sketchOf, toChannels, toSketchNames, type MadeSketch } from "./sketch.js";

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
  /** For the touch screen: its size, in which a touch's place is given. */
  over?: [number, number];
}

/** The pretend touch panel's name in the program. */
export const TOUCH = "deployable_touch";

export interface BoardPins {
  pins: NamedPin[];
  /** Peripherals with pins assigned by the board: the peripheral's label and the pin settings it names. */
  buses: { peripheral: string; pins: string[] }[];
  console?: string;
  /** The pretend sensors of the simulated board: the name the application uses (ambient_temp0) and the device's name in the program. */
  sensors?: { name: string; also: string[]; device: string }[];
  /** The simulated board's console can be typed into (Deployable's pretend serial port is its console). */
  typing?: boolean;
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
  // Deployable's pretend sensors, by the names a program reaches them through (an alias ambient-temp0 is DT_ALIAS(ambient_temp0)).
  const sensors: NonNullable<BoardPins["sensors"]> = [];
  for (const m of dts.matchAll(/(?:(\w+): )?([\w@,.+-]+) \{([^{}]*)\}/g)) {
    if (!m[1] || !/\bcompatible = "deployable,sensor";/.test(m[3]!) || !/\bstatus = "okay";/.test(m[3]!)) continue;
    const names = (aliases.get(m[1]) ?? []).map((a) => a.replace(/-/g, "_"));
    sensors.push({ name: names[0] ?? m[1], also: names.slice(1), device: m[2]! });
  }
  const uart = console ? new RegExp(`\\b${console}: [\\w@,.+-]+ \\{([^{}]*)\\}`).exec(dts)?.[1] : undefined;
  const typing = uart !== undefined && /\bcompatible = "deployable,uart";/.test(uart) && /\bstatus = "okay";/.test(uart);
  // Deployable's pretend touch panel: to a run it is one more thing that is pressed and let go, somewhere on the screen.
  if (/\bcompatible = "deployable,touch";/.test(dts)) {
    const screen = /\bcompatible = "deployable,screen";[^{}]*/.exec(dts)?.[0] ?? "", side = (n: string) => Number(new RegExp(`\\b${n} = < (0x[0-9a-f]+|\\d+) >`).exec(screen)?.[1] ?? 0);
    pins.push({ name: "touch", also: ["screen"], label: "the touch screen", port: TOUCH, device: TOUCH, pin: 0, activeLow: false, over: [side("width"), side("height")] });
  }
  return { pins, buses, ...(console ? { console } : {}), ...(sensors.length ? { sensors } : {}), ...(typing ? { typing } : {}) };
}

/** The pins as lines a person or an agent reads. */
export function pinsText(b: BoardPins): string {
  const lines = b.pins.map((p) => `${p.name}: ${p.port} pin ${p.pin}${p.activeLow ? ", active low" : ""}${p.label ? ` ("${p.label}")` : ""}${p.also.length ? `; also called ${p.also.join(", ")}` : ""}`);
  for (const bus of b.buses) lines.push(`${bus.peripheral}: ${bus.pins.join(", ")}`);
  if (b.console) lines.push(`console: ${b.console}${b.typing ? " (the run can type into it: input \"console\")" : ""}`);
  if (b.sensors?.length) lines.push(`pretend sensors: ${b.sensors.map((x) => x.name).join(", ")}`);
  return lines.join("\n");
}

// ── The recorder ────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A change to an input during a run: a button pressed or released, a voltage on an analogue input, a value a
 * pretend sensor reads from then on, or a line typed on the console.
 */
export interface Stimulus {
  name: string;
  atMs: number;
  active?: boolean;
  millivolts?: number;
  /** A pretend sensor's reading from this moment on, in the channel's own unit (degrees Celsius, m/s², %, kPa…). */
  value?: number;
  /** Which of the sensor's channels (ambient_temp, accel_x…). Left out: the one its name stands for. */
  channel?: string;
  /** For a sensor or an analogue input: the value is reached in a straight line over this long, starting at atMs, not at once. */
  rampMs?: number;
  /** For the touch screen ("touch"): where, in the screen's own pixels. Left out: where it was last touched, at first its middle. */
  x?: number;
  y?: number;
  /** For a drag or a swipe: where the finger ends, reached in a straight line over forMs. */
  toX?: number;
  toY?: number;
  /** For a touch: how long the finger stays down. */
  forMs?: number;
  /** For a gesture of more than one finger: which one, from 0. */
  finger?: number;
  /** For the console: the characters typed at this moment. */
  text?: string;
  /** For the console: what Enter sends after the text. cr (the default) is what a terminal sends; none types the text alone. */
  enter?: "cr" | "lf" | "crlf" | "none";
}

/**
 * One row of the recorder's schedule: a pin level (kind 0), an analogue input's voltage in mV (kind 1), a voltage
 * set on the way along a ramp, not reported (kind 3), or the report of a ramp's start, which sets nothing (kind 4:
 * value is where it ends, extra how long it takes in ms), or a touch of the screen (kind 5: value is 1 down or 0 up,
 * extra where: x * 65536 + y; pin is the finger).
 */
export interface ProbeStep { kind: 0 | 1 | 3 | 4 | 5; device: string; pin: number; atMs: number; value: number; extra?: number }

/** One row of a pretend sensor's script: from atMs the channel reads `value`, reached at once or over rampMs. */
export interface SensorStep { device: string; channel: string; atMs: number; value: number; rampMs: number }

/** What the run types on the console, and when. */
export interface TypedStep { atMs: number; text: string }

/**
 * The channels a pretend sensor can be given a value for, as Zephyr names them (SENSOR_CHAN_AMBIENT_TEMP is
 * ambient_temp), each in the unit Zephyr's sensor API gives it.
 */
export const SENSOR_CHANNELS: Record<string, string> = {
  ambient_temp: "°C", die_temp: "°C", humidity: "%", press: "kPa", light: "lux", prox: "", distance: "m", altitude: "m",
  accel_x: "m/s²", accel_y: "m/s²", accel_z: "m/s²", gyro_x: "rad/s", gyro_y: "rad/s", gyro_z: "rad/s", magn_x: "gauss", magn_y: "gauss", magn_z: "gauss",
  ir: "", red: "", green: "", blue: "", co2: "ppm", voc: "ppb", gas_res: "ohm", pm_1_0: "µg/m³", pm_2_5: "µg/m³", pm_10: "µg/m³",
  voltage: "V", current: "A", power: "W", resistance: "ohm", rotation: "degrees", rpm: "rpm", frequency: "Hz",
};

export { PRETEND_SENSORS };

/** The most the recorder writes to each of its two files in one run (pin changes; printed lines). Past it the run is not judged. */
export const RECORD_LIMIT_BYTES = 32 * 1024 * 1024;

/**
 * The recorder's source. It reports output pin changes and PWM settings and plays the inputs asked for. Its PWM
 * controller counts one cycle per microsecond, so periods and pulses read as times. What it reports goes to a file
 * through the host side (PROBE_HOST), not through printk: with logging on, printk passes through the log, which
 * can drop messages when busy.
 */
export function probeSource(steps: ProbeStep[]): string {
  const rows = steps.map((s) => `\t{ ${Math.round(s.atMs)}, ${s.kind}, "${s.device}", ${s.pin}, ${Math.round(s.value)}, ${Math.round(s.extra ?? 0)} },`).join("\n");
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
#ifdef CONFIG_DEPLOYABLE_TOUCH
extern void deployable_touch(int finger, int x, int y, int down);
#endif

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

static const struct { uint32_t at_ms; uint8_t kind; const char *port; uint8_t pin; int32_t value; int32_t extra; } stim[] = {
${rows || "\t{ 0, 0, NULL, 0, 0, 0 },"}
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
		} else if (stim[stim_next].kind == 5) {
#ifdef CONFIG_DEPLOYABLE_TOUCH
			deployable_touch(stim[stim_next].pin, stim[stim_next].extra >> 16, stim[stim_next].extra & 0xffff, stim[stim_next].value);
			event("@in %s %d %llu %d 1 %d %d\\n", stim[stim_next].port, stim[stim_next].pin, now_us(), stim[stim_next].value, stim[stim_next].extra >> 16, stim[stim_next].extra & 0xffff);
#endif
		} else if (port != NULL && stim[stim_next].kind == 4) {
			/* A ramp starts: where it ends and how long it takes. The steps along it follow, unreported. */
			event("@ain %s %d %llu %d %d\\n", stim[stim_next].port, stim[stim_next].pin, now_us(), stim[stim_next].value, stim[stim_next].extra);
		} else if (port != NULL) {
			adc_emul_const_value_set(port, stim[stim_next].pin, stim[stim_next].value);
			if (stim[stim_next].kind == 1) event("@ain %s %d %llu %d\\n", stim[stim_next].port, stim[stim_next].pin, now_us(), stim[stim_next].value);
		}
		stim_next++;
	}
	if (stim_next < ARRAY_SIZE(stim) && stim[stim_next].port != NULL) {
		k_work_schedule(&stim_work, K_TIMEOUT_ABS_MS(stim[stim_next].at_ms));
	}
}

#ifdef DEPLOYABLE_LIVE
/* What the person does to a pin of the live board, from its interrupt; and the ports' names, in the order it counts them. */
void deployable_live_pin(int port, int pin, int level) { if (port < ARRAY_SIZE(ports) && pin < 32) { want[port][pin] = level; apply(port, pin); } }
static void live_ports(void) { for (int i = 0; i < ARRAY_SIZE(ports); i++) event("@port %d %s\\n", i, ports[i]->name); }
#else
static void live_ports(void) {}
#endif

static int probe_init(void)
{
	live_ports();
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
#include "nsi_hws_models_if.h"

#define LIMIT ${RECORD_LIMIT_BYTES}UL
static char *events_path, *console_path, *clock_path;
static FILE *events, *console, *real_stdout, *clock_file;
/* When the simulated clock is next written down (never, unless a file for it was asked for). */
static uint64_t clock_at = NSI_NEVER;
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
		if (line_start && buf[i] != '\\n' && buf[i] != '\\r') {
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

/* What the program writes to the pretend serial port: printed text like any other, timed as it is written. */
void deployable_probe_char(char c)
{
	if (console != NULL) console_write(NULL, &c, 1);
	else fputc(c, stdout);
}

static void add_options(void)
{
	static struct args_struct_t options[] = {
		{ .option = "deployable_events", .name = "path", .type = 's', .dest = (void *)&events_path, .descript = "Deployable: where to write pin changes" },
		{ .option = "deployable_console", .name = "path", .type = 's', .dest = (void *)&console_path, .descript = "Deployable: where to write printed lines" },
		{ .option = "deployable_clock", .name = "path", .type = 's', .dest = (void *)&clock_path, .descript = "Deployable: where to write the simulated time as it passes" },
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

/*
 * The simulated time, written down every 50 ms of it. Simulated time passes only while the program sleeps or
 * waits; a program that loops without doing either stays at one instant for ever. Whoever started the run reads
 * this file to tell that from a run that is merely slow. It is a step of the simulated hardware, like a timer that
 * raises no interrupt: the program cannot see it.
 */
static void clock_tick(void)
{
	if (clock_file != NULL) {
		rewind(clock_file);
		fprintf(clock_file, "%020llu\\n", (unsigned long long)nsi_hws_get_time());
		fflush(clock_file);
	}
	clock_at = nsi_hws_get_time() + 50000;
}
NSI_HW_EVENT(clock_at, clock_tick, 990);

static void clock_start(void)
{
	if (clock_path != NULL && (clock_file = fopen(clock_path, "w")) != NULL) clock_at = 0;
}
NSI_TASK(clock_start, HW_INIT, 990);

static void close_files(void)
{
	if (real_stdout != NULL) { FILE *f = stdout; stdout = real_stdout; real_stdout = NULL; fclose(f); }
	if (console != NULL) { fclose(console); console = NULL; }
	if (events != NULL) { fclose(events); events = NULL; }
	if (clock_file != NULL) { fclose(clock_file); clock_file = NULL; }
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

/** The description of a pretend sensor. */
export const SENSOR_BINDING = `description: Deployable's pretend sensor. Each channel reads the value the run gives it.
compatible: "deployable,sensor"
include: [sensor-device.yaml]
`;

/** The description of the pretend serial port. */
export const UART_BINDING = `description: Deployable's pretend serial port. What the program writes to it is recorded; what the run types is read from it.
compatible: "deployable,uart"
include: [uart-controller.yaml]
`;

/** The recorder's own build settings: its serial port is built where the program has a serial driver at all. */
export const PROBE_KCONFIG = `config DEPLOYABLE_UART
	bool "Deployable's pretend serial port"
	default y
	depends on DT_HAS_DEPLOYABLE_UART_ENABLED && SERIAL
	select SERIAL_HAS_DRIVER
	select SERIAL_SUPPORT_INTERRUPT

config DEPLOYABLE_SCREEN
	bool "Deployable's pretend screen"
	default y
	depends on DT_HAS_DEPLOYABLE_SCREEN_ENABLED && DISPLAY

config DEPLOYABLE_STRIP
	bool "Deployable's pretend LED strip"
	default y
	depends on DT_HAS_DEPLOYABLE_STRIP_ENABLED && LED_STRIP

config DEPLOYABLE_TOUCH
	bool "Deployable's pretend touch panel"
	default y
	depends on DT_HAS_DEPLOYABLE_TOUCH_ENABLED && INPUT

config DEPLOYABLE_FINGERS
	bool "The pretend touch panel follows more than one finger"
	depends on DEPLOYABLE_TOUCH
`;

/**
 * The pretend sensors' source. A sensor answers Zephyr's sensor API (sensor_sample_fetch, sensor_channel_get) with
 * the values of the run's script: each channel holds its last value, or is part way along a straight line to the
 * next. A channel the script never names reads 0. The first read of each channel is reported, so that a run can say
 * whether the program read its sensor at all. Triggers are not offered: the program polls.
 */
export function sensorSource(steps: SensorStep[]): string {
  const micro = (v: number) => `${Math.round(v * 1_000_000)}LL`;
  const rows = steps.map((s) => `\t{ ${Math.round(s.atMs * 1000)}ULL, "${s.device}", SENSOR_CHAN_${s.channel.toUpperCase()}, ${micro(s.value)}, ${Math.round(s.rampMs * 1000)}ULL },`).join("\n");
  const names = Object.keys(SENSOR_CHANNELS).map((c) => `\tcase SENSOR_CHAN_${c.toUpperCase()}: return "${c}";`).join("\n");
  return `/* Written by Deployable. Pretend sensors whose readings follow the run's script. Not part of the firmware. */
#define DT_DRV_COMPAT deployable_sensor
#include <string.h>
#include <zephyr/kernel.h>
#include <zephyr/device.h>
#include <zephyr/drivers/sensor.h>
#include <zephyr/sys/printk.h>
#include "nsi_hw_scheduler.h"

extern void deployable_probe_event(const char *text);

static const struct { uint64_t at_us; const char *dev; int chan; int64_t micro; uint64_t ramp_us; } script[] = {
${rows}
	{ 0, NULL, 0, 0, 0 },
};
struct sensor_now { uint64_t fetched_us; };
static struct { const struct device *dev; int chan; } seen[48];
static int seen_n;

static const char *chan_name(int chan)
{
	switch (chan) {
${names}
	default: return "other";
	}
}

#ifdef DEPLOYABLE_LIVE
/* On the live board the person sets the readings: the page is asked. */
extern int64_t deployable_live_sensor(const char *dev, const char *channel);
#define value_at(dev, chan, t) deployable_live_sensor((dev)->name, chan_name(chan))
#else
/* The channel's value at a moment: its last scripted value, or the point reached along a ramp to it. */
static int64_t value_at(const struct device *dev, int chan, uint64_t t)
{
	int64_t cur = 0;
	for (int i = 0; script[i].dev != NULL; i++) {
		if (script[i].chan != chan || script[i].at_us > t || strcmp(script[i].dev, dev->name) != 0) continue;
		if (script[i].ramp_us != 0 && t < script[i].at_us + script[i].ramp_us) {
			cur += (script[i].micro - cur) * (int64_t)(t - script[i].at_us) / (int64_t)script[i].ramp_us;
		} else {
			cur = script[i].micro;
		}
	}
	return cur;
}
#endif

static void read_one(const struct device *dev, int chan, struct sensor_value *val)
{
	int64_t micro = value_at(dev, chan, ((struct sensor_now *)dev->data)->fetched_us);
	bool known = false;
	val->val1 = (int32_t)(micro / 1000000);
	val->val2 = (int32_t)(micro % 1000000);
	for (int i = 0; i < seen_n; i++) known = known || (seen[i].dev == dev && seen[i].chan == chan);
	if (!known && seen_n < ARRAY_SIZE(seen)) {
		char b[120];
		seen[seen_n].dev = dev;
		seen[seen_n++].chan = chan;
		snprintk(b, sizeof(b), "@sread %s %s %llu\\n", dev->name, chan_name(chan), (unsigned long long)nsi_hws_get_time());
		deployable_probe_event(b);
	}
}

static int dpl_fetch(const struct device *dev, enum sensor_channel chan)
{
	((struct sensor_now *)dev->data)->fetched_us = nsi_hws_get_time();
	return 0;
}

static int dpl_get(const struct device *dev, enum sensor_channel chan, struct sensor_value *val)
{
	int first = chan == SENSOR_CHAN_ACCEL_XYZ ? SENSOR_CHAN_ACCEL_X : chan == SENSOR_CHAN_GYRO_XYZ ? SENSOR_CHAN_GYRO_X : chan == SENSOR_CHAN_MAGN_XYZ ? SENSOR_CHAN_MAGN_X : -1;
	if (first >= 0) {
		for (int k = 0; k < 3; k++) read_one(dev, first + k, &val[k]);
		return 0;
	}
	read_one(dev, chan, val);
	return 0;
}

/* Settings a program gives a real sensor (a sampling rate, a range) are taken and change nothing here. */
static int dpl_attr(const struct device *dev, enum sensor_channel chan, enum sensor_attribute attr, const struct sensor_value *val) { return 0; }

static DEVICE_API(sensor, dpl_sensor_api) = { .sample_fetch = dpl_fetch, .channel_get = dpl_get, .attr_set = dpl_attr };
#define PRETEND_SENSOR(inst) static struct sensor_now now_##inst; DEVICE_DT_INST_DEFINE(inst, NULL, NULL, &now_##inst, NULL, POST_KERNEL, CONFIG_KERNEL_INIT_PRIORITY_DEVICE, &dpl_sensor_api);
DT_INST_FOREACH_STATUS_OKAY(PRETEND_SENSOR)
`;
}

/** A C string literal of the bytes of a text, each written as an octal escape so that nothing in it is read as C. */
const cString = (text: string) => `"${[...Buffer.from(text, "utf8")].map((b) => `\\${b.toString(8).padStart(3, "0")}`).join("")}"`;

/**
 * The pretend serial port's source: the simulated board's console. What the program writes to it goes to the
 * recorder as printed text, timed as it is written. What the run types arrives at its time, whole, as received
 * characters: a program reads them by polling (uart_poll_in) or through the interrupt-driven calls
 * (uart_irq_callback_set, uart_fifo_read), which Zephyr's shell and console_getline use too. The callback runs from
 * a timer, in interrupt context, as on a board. The async calls are not offered.
 */
export function uartSource(typed: TypedStep[]): string {
  const rows = typed.map((t) => `\t{ ${Math.round(t.atMs)}, ${cString(t.text)}, ${Buffer.byteLength(t.text, "utf8")} },`).join("\n");
  return `/* Written by Deployable. A pretend serial port: the console of the simulated board. Not part of the firmware. */
#define DT_DRV_COMPAT deployable_uart
#include <string.h>
#include <zephyr/kernel.h>
#include <zephyr/init.h>
#include <zephyr/device.h>
#include <zephyr/drivers/uart.h>
#include <zephyr/sys/printk.h>
#include "nsi_hw_scheduler.h"

extern void deployable_probe_event(const char *text);
extern void deployable_probe_char(char c);

static const struct { uint32_t at_ms; const char *text; uint16_t len; } typed[] = {
${rows}
	{ 0, NULL, 0 },
};
static char rx[2048];
static unsigned int rx_head, rx_tail;
static int typed_next;
static struct k_timer type_timer, serve_timer;
static bool rx_on, tx_on;
static const struct device *self;
#ifdef CONFIG_UART_INTERRUPT_DRIVEN
static uart_irq_callback_user_data_t irq_cb;
static void *irq_cb_data;
#endif

static int dpl_poll_in(const struct device *dev, unsigned char *c)
{
	unsigned int key = irq_lock();
	int r = -1;
	if (rx_head != rx_tail) {
		*c = rx[rx_tail];
		rx_tail = (rx_tail + 1) % sizeof(rx);
		r = 0;
	}
	irq_unlock(key);
	return r;
}

static void dpl_poll_out(const struct device *dev, unsigned char c) { deployable_probe_char(c); }

/*
 * What the interrupt would do: call the program's handler for as long as there is something for it (characters
 * received and not yet read, or room to send while sending is turned on), as a real port's interrupt comes again
 * until its cause is gone. A handler that never clears the cause is left after a few thousand calls.
 */
static void serve(struct k_timer *t)
{
#ifdef CONFIG_UART_INTERRUPT_DRIVEN
	for (int i = 0; i < 4096 && irq_cb != NULL && ((rx_on && rx_head != rx_tail) || tx_on); i++) irq_cb(self, irq_cb_data);
#endif
}

static void type_now(struct k_timer *t)
{
	while (typed[typed_next].text != NULL && typed[typed_next].at_ms <= k_uptime_get()) {
		char b[80];
		int got = 0;
		for (int i = 0; i < typed[typed_next].len; i++) {
			unsigned int next = (rx_head + 1) % sizeof(rx);
			if (next == rx_tail) break;
			rx[rx_head] = typed[typed_next].text[i];
			rx_head = next;
			got++;
		}
		/* Which line, when, and how many of its characters there was room for (a program that never reads fills the buffer). */
		snprintk(b, sizeof(b), "@typed %d %llu %d\\n", typed_next, (unsigned long long)nsi_hws_get_time(), got);
		deployable_probe_event(b);
		typed_next++;
	}
	if (typed[typed_next].text != NULL) k_timer_start(&type_timer, K_TIMEOUT_ABS_MS(typed[typed_next].at_ms), K_NO_WAIT);
	serve(NULL);
}

#ifdef CONFIG_UART_INTERRUPT_DRIVEN
static int dpl_fifo_fill(const struct device *dev, const uint8_t *data, int n)
{
	for (int i = 0; i < n; i++) deployable_probe_char(data[i]);
	return n;
}
static int dpl_fifo_read(const struct device *dev, uint8_t *data, const int n)
{
	int i = 0;
	while (i < n && dpl_poll_in(dev, &data[i]) == 0) i++;
	return i;
}
static void dpl_tx_enable(const struct device *dev) { tx_on = true; k_timer_start(&serve_timer, K_TICKS(1), K_NO_WAIT); }
static void dpl_tx_disable(const struct device *dev) { tx_on = false; }
static int dpl_tx_ready(const struct device *dev) { return tx_on; }
static int dpl_tx_complete(const struct device *dev) { return 1; }
static void dpl_rx_enable(const struct device *dev) { rx_on = true; if (rx_head != rx_tail) k_timer_start(&serve_timer, K_TICKS(1), K_NO_WAIT); }
static void dpl_rx_disable(const struct device *dev) { rx_on = false; }
static int dpl_rx_ready(const struct device *dev) { return rx_on && rx_head != rx_tail; }
static int dpl_is_pending(const struct device *dev) { return (rx_on && rx_head != rx_tail) || tx_on; }
static void dpl_update(const struct device *dev) {}
static void dpl_callback_set(const struct device *dev, uart_irq_callback_user_data_t cb, void *data) { irq_cb = cb; irq_cb_data = data; }
#endif

static DEVICE_API(uart, dpl_uart_api) = {
	.poll_in = dpl_poll_in,
	.poll_out = dpl_poll_out,
#ifdef CONFIG_UART_INTERRUPT_DRIVEN
	.fifo_fill = dpl_fifo_fill, .fifo_read = dpl_fifo_read,
	.irq_tx_enable = dpl_tx_enable, .irq_tx_disable = dpl_tx_disable, .irq_tx_ready = dpl_tx_ready, .irq_tx_complete = dpl_tx_complete,
	.irq_rx_enable = dpl_rx_enable, .irq_rx_disable = dpl_rx_disable, .irq_rx_ready = dpl_rx_ready,
	.irq_is_pending = dpl_is_pending, .irq_update = dpl_update, .irq_callback_set = dpl_callback_set,
#endif
};

#ifdef DEPLOYABLE_LIVE
/* A character the person types on the live board, from its interrupt. */
void deployable_live_typed(char c)
{
	unsigned int next = (rx_head + 1) % sizeof(rx);
	if (next == rx_tail) return;
	rx[rx_head] = c;
	rx_head = next;
	serve(NULL);
}
#endif

static int dpl_uart_init(const struct device *dev) { self = dev; return 0; }
DEVICE_DT_INST_DEFINE(0, dpl_uart_init, NULL, NULL, NULL, PRE_KERNEL_1, CONFIG_SERIAL_INIT_PRIORITY, &dpl_uart_api);

/* The typing starts once the kernel keeps time. */
static int dpl_uart_start(void)
{
	k_timer_init(&type_timer, type_now, NULL);
	k_timer_init(&serve_timer, serve, NULL);
	if (typed[0].text != NULL) k_timer_start(&type_timer, K_TIMEOUT_ABS_MS(typed[0].at_ms), K_NO_WAIT);
	return 0;
}
SYS_INIT(dpl_uart_start, APPLICATION, 0);
`;
}

/**
 * Zephyr warns about a compatible whose maker it does not know ("unknown vendor prefix 'deployable'"), in every
 * build, and a warning in a build log reads as a fault. A module may name its own makers in this file.
 */
export const VENDOR_PREFIXES = "deployable\tDeployable (pretend parts of the simulated run)\n";

/**
 * Extra parts for the simulated board, so that programs written for boards with more LEDs, a button, a sensor or a
 * console that is typed into build and run. The console is Deployable's own serial port: the board's two (which
 * would open a terminal of this computer) are turned off.
 */
const simOverlay = (named: boolean) => `/* Written by Deployable: more pretend LEDs and buttons than the simulated board has by itself, two analogue inputs, four PWM outputs, pretend sensors and a console that can be typed into. */
#include <zephyr/dt-bindings/adc/adc.h>
#include <zephyr/dt-bindings/input/input-event-codes.h>
#include <zephyr/dt-bindings/pwm/pwm.h>
/ {
	zephyr,user { io-channels = <&adc0 0>, <&adc0 1>; };
	chosen { zephyr,console = &deployable_uart; zephyr,shell-uart = &deployable_uart; };
	deployable_uart: deployable_uart { compatible = "deployable,uart"; current-speed = <115200>; status = "okay"; };
${PRETEND_SENSORS.map(([a]) => `\tdeployable_${a}: deployable_${a} { compatible = "deployable,sensor"; status = "okay"; };`).join("\n")}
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
${named ? `		led1 = &deployable_led1;
		led2 = &deployable_led2;
		led3 = &deployable_led3;
		sw0 = &deployable_sw0;
		sw1 = &deployable_sw1;
` : ""}${PRETEND_SENSORS.map(([a]) => `\t\t${a.replace(/_/g, "-")} = &deployable_${a};`).join("\n")}
	};
${named ? `	deployable_leds {
		compatible = "gpio-leds";
		deployable_led1: led_1 { gpios = <&gpio0 1 GPIO_ACTIVE_HIGH>; label = "LED 1"; };
		deployable_led2: led_2 { gpios = <&gpio0 2 GPIO_ACTIVE_HIGH>; label = "LED 2"; };
		deployable_led3: led_3 { gpios = <&gpio0 3 GPIO_ACTIVE_HIGH>; label = "LED 3"; };
	};
	deployable_keys {
		compatible = "gpio-keys";
		deployable_sw0: button_0 { gpios = <&gpio0 8 (GPIO_ACTIVE_LOW | GPIO_PULL_UP)>; label = "Button 0"; zephyr,code = <INPUT_KEY_0>; };
		deployable_sw1: button_1 { gpios = <&gpio0 9 (GPIO_ACTIVE_LOW | GPIO_PULL_UP)>; label = "Button 1"; zephyr,code = <INPUT_KEY_1>; };
	};
` : ""}};
&adc0 {
	#address-cells = <1>;
	#size-cells = <0>;
	ref-internal-mv = <3300>;
	ref-vdd-mv = <3300>;
	channel@0 { reg = <0>; zephyr,gain = "ADC_GAIN_1"; zephyr,reference = "ADC_REF_INTERNAL"; zephyr,acquisition-time = <ADC_ACQ_TIME_DEFAULT>; zephyr,resolution = <12>; };
	channel@1 { reg = <1>; zephyr,gain = "ADC_GAIN_1"; zephyr,reference = "ADC_REF_INTERNAL"; zephyr,acquisition-time = <ADC_ACQ_TIME_DEFAULT>; zephyr,resolution = <12>; };
};
&uart0 { status = "disabled"; };
&uart1 { status = "disabled"; };
`;

/**
 * Settings that go with those parts, given only where the parts are: the sensor API for the pretend sensors, and a
 * serial driver, as nearly every real board has by default, so that the console is the pretend serial port and a
 * program that reads it builds here as it does there. The log keeps its own way out (the simulator's), so that no
 * logged line is printed twice.
 */
const SIM_PARTS_CONF = "CONFIG_SENSOR=y\nCONFIG_SERIAL=y\nCONFIG_LOG_BACKEND_UART=n\n";

// ── Reading a run ───────────────────────────────────────────────────────────────────────────────────────────────

/** `waiting`: an input set while the program had not yet made the pin an input; the program reads it once it does. */
export interface PinEvent { name: string; ms: number; level: 0 | 1; waiting?: boolean }
/** A printed line. A line from Zephyr's log keeps its level and module ("<inf> app") in `source`, apart from its text. */
export interface LineEvent { ms?: number; text: string; source?: string }
/** A PWM output as the program set it: its period and pulse width, in microseconds. */
export interface PwmEvent { name: string; ms: number; periodUs: number; pulseUs: number }
/** An analogue input's voltage as the run set it: at once, or (rampMs) reached in a straight line over that long. */
export interface AnalogEvent { name: string; ms: number; mv: number; rampMs?: number }
/** A pretend sensor's reading as the run set it, in the channel's own unit: at once, or reached over rampMs. */
export interface SensorEvent { name: string; channel: string; ms: number; value: number; rampMs?: number }
/** A line the run typed on the console. `lost`: characters of it the program's serial port had no room left for. */
export interface TypedEvent { ms: number; text: string; lost?: number }
export interface SignalRun {
  /** What the fingers on the touch screen did: when, which finger, down or up, x, y. */
  touches?: [number, number, 0 | 1, number, number][];
  /**
   * Where the times come from. Left out: the run's own clock (a simulated run, a recording). "serial": lines read
   * from a real board's serial port, each timed when it reached this computer, counted from when the port was opened.
   */
  clock?: "serial";
  seconds: number;
  pins: PinEvent[];
  inputs: PinEvent[];
  lines: LineEvent[];
  pwm?: PwmEvent[];
  analog?: AnalogEvent[];
  /** What the run's script gave the pretend sensors. */
  sensors?: SensorEvent[];
  /** When the program first read each sensor channel it read. */
  sensorReads?: { name: string; channel: string; ms: number }[];
  /** What the run typed on the console. */
  typed?: TypedEvent[];
  /** Every pin the run could show, whether or not it changed: the board's named pins, or a recording's signals. */
  names?: string[];
  /** What the program drew on the pretend screen and LED strip. */
  screens?: ScreenRun[];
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

export { DATA_MARK, DATA_NOTE, shownData };

/**
 * Reads the recorder's output. Pins are named as the application names them. A line the program printed (one the
 * recorder stamped with its time, "@t …", or one in `untimed`, what it wrote past the recorder, such as to stderr)
 * is only ever a printed line: a program that prints "@pin …" does not make a pin change.
 */
export function parseRun(output: string, board: BoardPins, seconds: number, untimed = "", typed: string[] = []): SignalRun {
  const nameOf = (device: string, pin: number) => device === TOUCH && pin > 0 ? `touch${pin + 1}` : board.pins.find((p) => p.device === device && p.pin === pin)?.name ?? `${device}.${pin}`;
  const r: SignalRun = { seconds, pins: [], inputs: [], lines: [] };
  const raws = output.split("\n");
  const printedFrom = raws.length;
  if (untimed) raws.push(...untimed.split("\n"));
  for (const [k, raw] of raws.entries()) {
    const stamp = /^@t (\d+) (.*)$/.exec(raw.replace(/\r+$/, ""));
    const body = (stamp ? stamp[2]! : raw).replace(ANSI, "").replace(/\s+$/, "");
    const recorder = !stamp && k < printedFrom;
    const other = recorder ? /^@(pwm|ain) (\S+) (\d+) (\d+) (-?\d+)(?: (\d+))?$/.exec(body.trim()) : null;
    if (other) {
      const ms = Number(other[4]) / 1000;
      if (ms >= seconds * 1000) continue;
      if (other[1] === "pwm") (r.pwm ??= []).push({ name: `pwm_led${other[3]}`, ms, periodUs: Number(other[5]), pulseUs: Number(other[6] ?? 0) });
      else (r.analog ??= []).push({ name: `ain${other[3]}`, ms: ms < 1 ? 0 : ms, mv: Number(other[5]), ...(other[6] !== undefined && Number(other[6]) > 0 ? { rampMs: Number(other[6]) } : {}) });
      continue;
    }
    // A line the run typed (which one, when, how many of its characters arrived), and a sensor channel's first read.
    const key = recorder ? /^@typed (\d+) (\d+) (\d+)$/.exec(body.trim()) : null;
    if (key) {
      const text = typed[Number(key[1])];
      const ms = Number(key[2]) / 1000;
      if (text !== undefined && ms < seconds * 1000) {
        const lost = Buffer.byteLength(text, "utf8") - Number(key[3]);
        (r.typed ??= []).push({ ms, text, ...(lost > 0 ? { lost } : {}) });
      }
      continue;
    }
    const read = recorder ? /^@sread (\S+) (\w+) (\d+)$/.exec(body.trim()) : null;
    if (read) {
      const ms = Number(read[3]) / 1000;
      if (ms < seconds * 1000) (r.sensorReads ??= []).push({ name: board.sensors?.find((x) => x.device === read[1])?.name ?? read[1]!, channel: read[2]!, ms });
      continue;
    }
    const ev = recorder ? /^@(pin|in) (\S+) (\d+) (\d+) ([01])(?: ([01]))?(?: (\d+) (\d+))?$/.exec(body.trim()) : null;
    if (ev) {
      // What happens at the instant the run is stopped is not part of it: a count over 5 s covers 0 up to, not including, 5 s.
      const ms = Number(ev[4]) / 1000;
      if (ms >= seconds * 1000) continue;
      const level = Number(ev[5]) as 0 | 1;
      if (ev[1] === "pin") r.pins.push({ name: nameOf(ev[2]!, Number(ev[3])), ms, level });
      else {
        // An input is kept as the person thinks of it: 1 is pressed (active), whichever electrical level that is.
        const pin = board.pins.find((p) => p.device === ev[2] && p.pin === Number(ev[3]));
        if (ev[8] !== undefined) {
          const finger = Number(ev[3]), before = r.touches?.findLast((t) => t[1] === finger);
          (r.touches ??= []).push([ms, finger, level, Number(ev[7]), Number(ev[8])]);
          // A finger that only moves is still the one press.
          if ((before?.[2] ?? 0) === level) continue;
        }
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

/**
 * What was read from a real board's serial port, as a run of printed lines only, for the checks of printed lines.
 * A line's time is when it reached this computer (see SignalRun.clock), not a time the board gave; a line with none
 * (read on a system that hands the text over in batches) can be counted but not timed.
 */
export function serialRun(lines: { ms?: number; text: string }[], seconds: number): SignalRun {
  const out: LineEvent[] = [];
  for (const l of lines) {
    const body = l.text.replace(ANSI, "").replace(/\s+$/, "");
    if (!body.trim() || /^\*\*\* Booting Zephyr/.test(body)) continue;
    const log = LOG_LINE.exec(body);
    const minimal = log ? undefined : LOG_MINIMAL.exec(body);
    const line: LineEvent = log ? { text: log[4]!, source: `<${log[2]}> ${log[3]}` } : minimal ? { text: minimal[2]!, source: minimal[1]! } : { text: body };
    out.push(l.ms !== undefined ? { ms: l.ms, ...line } : line);
  }
  return { clock: "serial", seconds, pins: [], inputs: [], lines: out };
}

/** For large runs: Math.min(...xs) runs out of stack past some hundred thousand values. */
const minOf = (xs: number[], start = Infinity) => xs.reduce((a, b) => (b < a ? b : a), start);
const maxOf = (xs: number[], start = -Infinity) => xs.reduce((a, b) => (b > a ? b : a), start);
const stats = (xs: number[]) => (xs.length ? { mean: xs.reduce((a, b) => a + b, 0) / xs.length, min: minOf(xs), max: maxOf(xs) } : undefined);
const gaps = (ts: number[]) => ts.slice(1).map((t, i) => t - ts[i]!);
const fmt = (n: number) => (Math.round(n * 10) / 10).toString();
/** The step of a simulated run's clock: the finest difference between two of its times. */
const RESOLUTION_MS = 0.1;

export type Measure = "changes" | "toggle_ms" | "period_ms" | "high_ms" | "low_ms" | "duty_percent" | "first_high_ms" | "first_low_ms" | "count" | "interval_ms" | "first_ms" | "delay_ms" | "pattern_ms" | "level" | "pwm_period_us" | "pulse_us" | "pulse_ms" | "duty_min_percent" | "duty_max_percent" | "duty_sweep_ms" | "duty_at_percent" | "as_before";

export interface SignalCheck {
  requirement?: string;
  /** A pin by name, or… */
  pin?: string;
  /** …printed lines matching this regular expression. */
  line?: string;
  measure: Measure;
  expect: number;
  /**
   * A range in place of one figure ("between 24 and 26", "from 1.0 to 2.0"): everything measured must lie in it, with
   * no tolerance added. Either end may be left out. When one is given, `expect`, `op` and the tolerance are not used.
   */
  min?: number;
  max?: number;
  /**
   * The part of the run the check is about, in ms from its start: from fromMs up to, not including, toMs. Left out,
   * the start and the end of the run. Only what happens inside it is measured; first_high_ms, first_low_ms and
   * first_ms are then counted from fromMs.
   */
  fromMs?: number;
  toMs?: number;
  /** "=" within the tolerance (the default), or a bound. */
  op?: "=" | ">=" | "<=";
  tolerancePercent?: number;
  /** For delay_ms: the input whose change the delay is measured from. */
  after?: string;
  /** For delay_ms of printed lines: a regular expression; the delay is measured from each line that matches it. */
  afterLine?: string;
  /**
   * For delay_ms after a scripted value (an analogue input in mV, a pretend sensor in its unit): the delay runs from
   * the moment the value goes above this figure, or (below) under it. Left out: from each change the run made.
   */
  above?: number;
  below?: number;
  /**
   * For delay_ms from a button: which of its changes start a delay. press (the default) is the change to pressed
   * (active), release the change back, any both. An analogue input's every change starts one.
   */
  edge?: "press" | "release" | "any";
  /**
   * For delay_ms of a pin: the level the pin must go to. With it the delay runs to the pin's next change to that
   * level (1: it turns on, 0: it turns off); a change the other way is no answer. Left out, any change answers,
   * which cannot tell a pin that turns on from one that turns off.
   */
  to?: 0 | 1;
  /** For pattern_ms: the durations the pin holds each level, in order from its first rise: on, off, on, off… */
  pattern?: number[];
  /** A PWM output by name (pwm_led0…): the subject of the pwm and duty measures. */
  pwm?: string;
  /** The pretend screen or LED strip: when the picture on it changed, not what is in it. */
  screen?: "display" | "strip";
  /** For level and duty_at_percent: the moment asked about, in ms from the start. */
  atMs?: number;
}

export interface CheckResult {
  check: SignalCheck; pass: boolean; measured?: { mean: number; min: number; max: number }; text: string;
  /**
   * The check could not be judged because of the check itself (a part of the run that lies past its end, or that
   * ends before it starts): no finding about the program. `pass` is false, the text starts NOT JUDGED, and the
   * requirement it names is left undecided.
   */
  notJudged?: true;
}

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
export function measurePwm(run: SignalRun, name: string, atMs?: number, window?: { fromMs?: number; toMs?: number }): Partial<Record<Measure, { mean: number; min: number; max: number }>> {
  const all = (run.pwm ?? []).filter((p) => p.name === name);
  // In a part of the run, the output has the setting it was last given before that part began, then each one made
  // in it: "after the press the duty is 75 %" is about what the output holds from then on.
  const held = window?.fromMs !== undefined ? all.findLastIndex((e) => e.ms <= window.fromMs!) : -1;
  const ev = window ? all.filter((e, i) => i === held || (e.ms >= (window.fromMs ?? 0) && e.ms < (window.toMs ?? Infinity))) : all;
  if (!ev.length) return {};
  const duty = ev.map((e) => (e.periodUs ? (100 * e.pulseUs) / e.periodUs : 0));
  const one = (v: number) => ({ mean: v, min: v, max: v });
  const period = stats(ev.map((e) => e.periodUs))!;
  const pulse = stats(ev.map((e) => e.pulseUs))!;
  const ms = (m: { mean: number; min: number; max: number }) => ({ mean: m.mean / 1000, min: m.min / 1000, max: m.max / 1000 });
  const out: Partial<Record<Measure, { mean: number; min: number; max: number }>> = {
    pwm_period_us: period, period_ms: ms(period), pulse_us: pulse, pulse_ms: ms(pulse), duty_percent: stats(duty)!,
    duty_min_percent: one(minOf(duty)), duty_max_percent: one(maxOf(duty)),
  };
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
const LINE_MEASURES_ALL: Measure[] = [...LINE_MEASURES, "delay_ms"];
/** What is measured of the pretend screen or LED strip: when the picture on it changed. What it shows is looked at, not measured. */
const SCREEN_MEASURES: Measure[] = ["changes", "first_ms", "interval_ms", "delay_ms"];
const PWM_MEASURES: Measure[] = ["pwm_period_us", "period_ms", "pulse_us", "pulse_ms", "duty_percent", "duty_min_percent", "duty_max_percent", "duty_sweep_ms", "duty_at_percent"];
/** Measures that belong to a PWM output alone: on a pin they are a slip in naming. The others (period_ms, duty_percent) a pin has too. */
const PWM_ONLY: Measure[] = ["pwm_period_us", "pulse_us", "pulse_ms", "duty_min_percent", "duty_max_percent", "duty_sweep_ms", "duty_at_percent"];
/** What is said beside a figure timed by a serial port, so that nobody reads it as the board's own timing. */
export const SERIAL_TIME_NOTE = "times are when each line reached this computer's serial port, counted from when the port was opened: the USB link and the operating system add their own jitter (a few ms, at times tens), so this is not the board's own timing to that precision";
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
  const known = new Set([...runPinNames(run), ...(run.analog ?? []).map((a) => a.name), ...(run.sensors ?? []).flatMap((e) => [e.name, `${e.name}.${e.channel}`]), ...(run.typed?.length ? ["console"] : [])]);
  return [...new Set(checks.flatMap((c) => [c.pin, c.measure === "delay_ms" ? c.after : undefined]).filter((n): n is string => n !== undefined && !known.has(n)))];
}

/**
 * Decides each check by arithmetic. Every result's text starts with PASS or FAIL, as its `pass` says; a check with
 * nothing to measure fails, and its text says why. A check whose own window does not fit the run is NOT JUDGED:
 * that is a fault of the check, and says nothing about the program.
 */
export function checkSignals(run: SignalRun, checks: SignalCheck[]): CheckResult[] {
  const known = runPinNames(run);
  const list = (xs: string[]) => (xs.length ? xs.join(", ") : "none");
  return checks.map((c): CheckResult => {
    const subject = c.screen ? (c.screen === "strip" ? "LED strip" : "screen") : c.pwm ? `PWM ${c.pwm}` : c.pin ? `pin ${c.pin}` : c.line !== undefined ? `lines matching /${c.line}/` : "check";
    const at = c.atMs !== undefined && (c.measure === "level" || c.measure === "duty_at_percent") ? ` at ${fmt(c.atMs)} ms` : "";
    // The part of the run the check is about is said with it, wherever the check is shown.
    const windowed = (c.fromMs !== undefined || c.toMs !== undefined) && !at;
    const end = run.seconds * 1000;
    const from = windowed ? (c.fromMs ?? 0) : 0;
    const to = windowed ? (c.toMs ?? end) : end;
    const span = !windowed ? "" : c.fromMs !== undefined && c.toMs !== undefined ? `, from ${fmt(from)} ms to ${fmt(to)} ms` : c.fromMs !== undefined ? `, from ${fmt(from)} ms on` : `, up to ${fmt(to)} ms`;
    // What a delay is measured from, and which way the pin must go, are part of what the check is: two checks that
    // differ only in them must not read the same.
    const crossed = c.above !== undefined ? ` above ${c.above}` : c.below !== undefined ? ` below ${c.below}` : "";
    const since = c.measure !== "delay_ms" ? "" : c.afterLine !== undefined && c.line !== undefined ? ` after each line matching /${c.afterLine}/` : !c.after ? "" : c.after === "console" ? " after each typed line" : `${c.pin && c.to !== undefined ? ` to ${c.to}` : ""} after ${c.after}${crossed || (c.edge ? ` (${c.edge})` : "")}`;
    const head = `${subject} ${c.measure}${since}${at}${span}`;
    const unmeasured = (why: string): CheckResult => ({ check: c, pass: false, text: `FAIL ${head}: nothing to measure: ${why}.` });
    const notJudged = (why: string, fix: string): CheckResult => ({ check: c, pass: false, notJudged: true, text: `NOT JUDGED ${head}: ${why}. This is a fault of the check, not of the code: fix the check (${fix}).` });
    const ranged = c.min !== undefined || c.max !== undefined;
    if (!ranged && !(typeof c.expect === "number" && Number.isFinite(c.expect))) return { check: c, pass: false, text: `FAIL ${head}: give expect (the figure asked for), or min and max for a range.` };
    if (ranged && c.min !== undefined && c.max !== undefined && c.min > c.max) return { check: c, pass: false, text: `FAIL ${head}: min (${c.min}) is above max (${c.max}).` };
    if (windowed) {
      if (!(from < to)) return notJudged(`fromMs (${fmt(from)}) is not before toMs (${fmt(to)}), so the check names no part of the run`, "swap fromMs and toMs");
      // What lies past the run's end was not seen: "nothing changes up to 10 s" is not shown by a run of 5 s.
      if (to > end + 1e-9 || from >= end) return notJudged(`the run covered only ${run.seconds} s, so ${fmt(to > end + 1e-9 ? to : from)} ms is past its end`, "run for longer with seconds, or name a part inside the run");
    }
    // A serial port's times are not the board's own: said beside every figure taken from them.
    const hostTimed = run.clock === "serial" && c.measure !== "count" ? `; ${SERIAL_TIME_NOTE}` : "";
    /** Within the tolerance: a share of the figure, or for a duty in percent, percentage points either side of it. */
    const judge = (m: { mean: number; min: number; max: number }, how: "exact" | "share" | "points", note = "", failAnyway = false): CheckResult => {
      note += hostTimed;
      // A range whose two ends print the same is one figure. A PWM output's settings have no mean worth the name
      // (each is held for a different time): their range is shown alone.
      const shown = fmt(m.min) === fmt(m.max) ? fmt(m.mean) : c.pwm ? `from ${fmt(m.min)} to ${fmt(m.max)}` : `${fmt(m.mean)} (from ${fmt(m.min)} to ${fmt(m.max)})`;
      if (ranged) {
        const pass = !failAnyway && m.min >= (c.min ?? -Infinity) - 1e-9 && m.max <= (c.max ?? Infinity) + 1e-9;
        const want = c.min !== undefined && c.max !== undefined ? `between ${c.min} and ${c.max}` : c.min !== undefined ? `at least ${c.min}` : `at most ${c.max}`;
        return { check: c, pass, measured: m, text: `${pass ? "PASS" : "FAIL"} ${head}: measured ${shown}, required ${want}${note}` };
      }
      const op = c.op ?? "=";
      // A limit ("within 20 ms", "at least 500 ms") is the person's own figure: it is not loosened by the default
      // tolerance, only by one the check gives. A time gets the simulation's own step (0.1 ms) and nothing more.
      const bound = op !== "=";
      const tol = how === "exact" ? 0 : (c.tolerancePercent ?? (bound ? 0 : 2));
      const step = bound && !tol && how === "share" && /_ms$/.test(c.measure) ? RESOLUTION_MS : 0;
      const lo = (how === "points" ? c.expect - tol : c.expect - Math.abs(c.expect) * (tol / 100)) - step;
      const hi = (how === "points" ? c.expect + tol : c.expect + Math.abs(c.expect) * (tol / 100)) + step;
      const pass = !failAnyway && (op === ">=" ? m.min >= lo - 1e-9 : op === "<=" ? m.max <= hi + 1e-9 : m.min >= lo - 1e-9 && m.max <= hi + 1e-9);
      const slack = tol ? ` within ${tol} %${how === "points" ? " points" : ""}` : step ? ` (a limit: no tolerance beyond the run's ${RESOLUTION_MS} ms time step)` : bound && how !== "exact" ? " (a limit: no tolerance)" : "";
      return { check: c, pass, measured: m, text: `${pass ? "PASS" : "FAIL"} ${head}: measured ${shown}, required ${op === "=" ? "" : `${op} `}${c.expect}${slack}${note}` };
    };
    const one = (v: number) => ({ mean: v, min: v, max: v });
    const pwms = [...new Set((run.pwm ?? []).map((p) => p.name))];
    // A moment after the run's end was not seen: the last level before it is not the level at it.
    const past = (c.measure === "level" || c.measure === "duty_at_percent") && c.atMs !== undefined && c.atMs > run.seconds * 1000 + 1e-9
      ? `the run covered only ${run.seconds} s, so ${fmt(c.atMs)} ms is past its end` : "";
    const pastFix = "run for longer with seconds, or give an atMs inside the run";

    if (c.screen) {
      const what = c.screen === "strip" ? "LED strip" : "screen";
      if (!SCREEN_MEASURES.includes(c.measure)) return unmeasured(`${c.measure} is not a measure of the ${what} (those are ${SCREEN_MEASURES.join(", ")})`);
      const s = (run.screens ?? []).find((x) => x.name === c.screen);
      if (run.clock) return unmeasured(`only a simulated run (verify) sees the ${what}`);
      // Past the moment the recorder was full nothing is known of the picture, so no count or time there is a finding.
      const known = s?.fullMs ?? (s && s.at.length >= SCREEN_TIMES ? s.at.at(-1) : undefined);
      if (known !== undefined && known < to - 1e-9) return notJudged(`the program drew more than the recorder keeps, and nothing after ${fmt(known)} ms is known`, `give toMs up to ${fmt(known)}, or run for less time with seconds`);
      const times = (s?.at ?? []).filter((t) => !windowed || (t >= from && t < to));
      if (c.measure === "changes") return judge(one(times.length), "exact", s ? "" : ` (the program drew nothing on the pretend ${what})`);
      if (!s) return unmeasured(`the program drew nothing on the pretend ${what}`);
      if (!s.at.length) return unmeasured(s.dark ? "the program drew, and never turned the panel on (display_blanking_off), so nothing was seen" : "nothing drawn was ever lit");
      if (c.measure === "delay_ms") return delay(run, c, times.map((ms) => ({ ms })), judge, unmeasured, windowed ? { from, to } : undefined);
      if (!times.length) return unmeasured(`the picture did not change from ${fmt(from)} ms to ${fmt(to)} ms`);
      if (c.measure === "first_ms") return judge(one(times[0]! - from), "share", windowed && c.fromMs !== undefined ? ` (counted from ${fmt(from)} ms)` : "");
      if (times.length < 2) return unmeasured("the picture changed only once, and a time between pictures needs two");
      return judge(stats(gaps(times))!, "share");
    }
    if (run.clock === "serial" && (c.pwm || c.pin)) return unmeasured(`lines read from a serial port show no ${c.pwm ? "PWM output" : "pin"}: that is decided by a simulated run (verify), a logic-analyser capture (recording) or the person at the board`);
    if (c.pwm) {
      if (!PWM_MEASURES.includes(c.measure)) return unmeasured(`${c.measure} is not a measure of a PWM output (those are ${PWM_MEASURES.join(", ")})`);
      if (past) return notJudged(past, pastFix);
      const set = pwms;
      const m = measurePwm(run, c.pwm, c.atMs, windowed ? { ...(c.fromMs !== undefined ? { fromMs: from } : {}), toMs: to } : undefined)[c.measure];
      if (!m) {
        if (!set.includes(c.pwm)) return unmeasured(`the program never set this PWM output in this run${set.length ? ` (it set ${list(set)})` : ""}`);
        if (c.measure === "duty_at_percent") return unmeasured(c.atMs === undefined ? "give atMs, the moment the duty is asked about" : `the program had not set this PWM output by ${fmt(c.atMs)} ms`);
        if (c.measure !== "duty_sweep_ms") return unmeasured(`the program had not set this PWM output by ${fmt(to)} ms`);
        return unmeasured(`the duty did not rise through the middle of its range twice${windowed ? " in this part of the run" : ""}, so no whole sweep was seen`);
      }
      return judge(m, /^duty_.*percent$/.test(c.measure) ? "points" : "share");
    }

    if (c.pin) {
      if (PWM_ONLY.includes(c.measure)) return unmeasured(`${c.measure} is a measure of a PWM output: name the output as pwm${pwms.length ? ` (${list(pwms)})` : ""}, not pin`);
      if (!PIN_MEASURES.includes(c.measure)) return unmeasured(`${c.measure} is not a measure of a pin (those are ${PIN_MEASURES.join(", ")}; ${LINE_MEASURES.join(", ")} are for printed lines, given as line)`);
      if (!known.includes(c.pin)) return unmeasured(pwms.includes(c.pin) ? `${c.pin} is a PWM output: name it as pwm, not pin` : `no such pin in this run (pins: ${list(known)})`);
      if (past) return notJudged(past, pastFix);
      const whole = run.pins.filter((p) => p.name === c.pin);
      // In a part of the run only the changes made in it count; the level the pin holds as that part begins is read
      // from the changes before it.
      const ev = windowed ? whole.filter((p) => p.ms >= from && p.ms < to) : whole;
      const part = windowed ? { ...run, seconds: to / 1000, pins: ev } : run;
      const never = ev.length ? "" : windowed ? "the pin did not change in this part of the run" : "the pin never changed in this run";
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
        const rise = ev.findIndex((e) => e.level === 1);
        const times = rise < 0 ? [] : ev.slice(rise).map((e) => e.ms);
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
        const rests = bad < 0 && cut < 0 && times.length > 0 && Math.max(0, to) - times.at(-1)! >= next - slack(next);
        const good = bad < 0 ? seen.length + (rests ? 1 : 0) : bad;
        const repeats = Math.floor(good / pat.length);
        const pass = bad < 0 && repeats >= c.expect;
        const where = bad < 0 ? "" : `; duration ${bad + 1} was ${fmt(seen[bad]!)} ms where the pattern has ${pat[bad % pat.length]}`;
        // The pattern was seen as often as asked, and still the check fails: the pin did not stop there. Said in
        // words, since "1 matched, required 1" beside FAIL reads as a contradiction.
        const went = bad >= 0 && repeats >= c.expect
          ? `. The pattern did match ${plural(repeats, "time")}, but the pin went on changing after it (at ${fmt(times[bad + 1]!)} ms), and ${windowed ? "everything in the part of the run the check names" : "the whole run"} must follow the pattern (give toMs to judge only the part up to a moment): a sequence played once must then stay at rest. For a sequence that repeats, give one whole cycle with the pause before it starts again as its last step (an even number of steps: on, off, …, pause), and expect the number of cycles`
          : "";
        const why = never ? `; ${never}` : rise < 0 ? "; the pin never went high in this run" : "";
        return { check: c, pass, measured: one(repeats), text: `${pass ? "PASS" : "FAIL"} ${head}: ${plural(repeats, "whole repeat")} of the ${pat.length}-step pattern matched within ${tolP} % (at least 1 ms), required ${c.expect}${where}${went}${cut < 0 ? "" : "; counted up to the change of an input"}${why}` };
      }
      if (c.measure === "delay_ms") {
        // After a value passes a figure the pin is asked to go one way ("above 30 the fan turns on"). A check that
        // does not say which way is met as well by a pin that does the opposite, so it decides nothing.
        const scripted = (run.sensors ?? []).some((e) => e.name === c.after || `${e.name}.${e.channel}` === c.after) || (run.analog ?? []).some((a) => a.name === c.after);
        if (c.to === undefined && scripted && (c.above !== undefined) !== (c.below !== undefined)) return notJudged(`the check does not say which way ${c.pin} must go when ${c.after} goes ${c.above !== undefined ? `above ${c.above}` : `below ${c.below}`}, so a pin that turns off would meet it as well as one that turns on`, "give to: 1 for turns on, or to: 0 for turns off");
        return delay(run, c, ev, judge, unmeasured, windowed ? { from, to } : undefined, whole);
      }
      if (windowed && c.fromMs !== undefined && (c.measure === "first_high_ms" || c.measure === "first_low_ms")) {
        // Counted from where the part begins. A pin already at that level then is there at once.
        const wanted = c.measure === "first_high_ms" ? 1 : 0;
        const before = whole.findLast((e) => e.ms < from);
        const holds = before ? before.level : whole[0] ? 1 - whole[0].level : 0;
        const first = holds === wanted ? from : ev.find((e) => e.level === wanted)?.ms;
        if (first === undefined) return unmeasured(`the pin did not go ${wanted ? "high" : "low"} from ${fmt(from)} ms to ${fmt(to)} ms`);
        return judge(one(first - from), "share", ` (counted from ${fmt(from)} ms)`);
      }
      const m = measurePin(part, c.pin)[c.measure];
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
      if (!LINE_MEASURES_ALL.includes(c.measure)) return unmeasured(`${c.measure} is not a measure of printed lines (those are ${LINE_MEASURES_ALL.join(", ")})`);
      // A line matches by its text alone, or with its log level and module. The expression comes from the caller and
      // the lines from the program, so the matching is given a time limit: some expressions take minutes on a long
      // line, and nothing else could be answered meanwhile.
      const texts = run.lines.flatMap((l) => [l.text, lineText(l)]);
      const slow = (what: string): CheckResult => ({ check: c, pass: false, text: `FAIL ${head}: ${what} took too long on the printed lines (over 2 s), so nothing was matched and nothing passed. Give a simpler pattern: one without a repeat inside a repeat, or several .* in a row.` });
      const matched = boundedTest(c.line, "", texts);
      if (matched === "invalid") return { check: c, pass: false, text: `FAIL ${head}: /${c.line}/ is not a valid regular expression.` };
      if (matched === "timeout") return slow("the pattern");
      const all = run.lines.filter((_, i) => matched[2 * i] || matched[2 * i + 1]);
      // In a part of the run only the lines printed in it count. A line with no time cannot be placed in one.
      const hit = windowed ? all.filter((l) => l.ms !== undefined && l.ms >= from && l.ms < to) : all;
      const unplaced = windowed ? all.filter((l) => l.ms === undefined).length : 0;
      const placed = unplaced ? `; ${plural(unplaced, "matching line", "matching lines")} had no time and could not be placed in this part of the run` : "";
      if (c.measure === "count") return judge(one(hit.length), "exact", placed);
      // In the order they happened: a deferred log prints a line later than its own stamp, after lines printed since.
      const timed = hit.filter((l) => l.ms !== undefined).map((l) => l.ms!).sort((a, b) => a - b);
      if (c.measure === "delay_ms") {
        // From each change of an input (after), or each line matching another pattern (afterLine), to the next
        // matching line before the next of them.
        if (c.afterLine === undefined) return delay(run, c, timed.map((ms) => ({ ms })), judge, unmeasured, windowed ? { from, to } : undefined);
        const first = boundedTest(c.afterLine, "", texts);
        if (first === "invalid") return { check: c, pass: false, text: `FAIL ${head}: /${c.afterLine}/ (afterLine) is not a valid regular expression.` };
        if (first === "timeout") return slow("the afterLine pattern");
        const starts = run.lines.filter((l, i) => (first[2 * i] || first[2 * i + 1]) && l.ms !== undefined && l.ms >= from && l.ms < to).map((l) => l.ms!).sort((a, b) => a - b);
        if (!starts.length) return unmeasured(`no line matching /${c.afterLine}/ was printed with a time${windowed ? " in this part of the run" : ""}`);
        const delays: number[] = [];
        let missed = 0;
        let k = 0;
        starts.forEach((t, i) => {
          // A line that matches both patterns is a start, not its own answer.
          while (k < timed.length && timed[k]! <= t) k++;
          if (k < timed.length && timed[k]! <= (starts[i + 1] ?? Infinity)) delays.push(timed[k]! - t);
          else missed++;
        });
        const lowerOnly = ranged ? c.max === undefined : c.op === ">=";
        if (!delays.length) return unmeasured(`no line matching /${c.line}/ followed any of the ${plural(starts.length, "line")} matching /${c.afterLine}/`);
        return judge(stats(delays)!, "share", `${missed ? `; ${missed} of ${plural(starts.length, "such line")} had no matching line after it (before the next one, or the end)` : ""}`, missed > 0 && !lowerOnly);
      }
      if (c.measure === "first_ms" && timed.length) return judge(one(timed[0]! - from), "share", windowed && c.fromMs !== undefined ? ` (counted from ${fmt(from)} ms)` : "");
      if (c.measure === "interval_ms" && timed.length >= 2) return judge(stats(gaps(timed))!, "share");
      const untimed = hit.length - timed.length;
      const without = untimed ? `${plural(untimed, "matching line was", "matching lines were")} printed without a time: they did not pass through the console the recorder times (printk, printf and the log do; writes to stderr do not)` : "";
      if (!run.lines.length) return unmeasured(run.clock === "serial" ? "nothing was received from the board" : "nothing was printed in this run");
      if (!all.length) return unmeasured(`no printed line matched (${plural(run.lines.length, "line")} printed, e.g. "${lineText(run.lines[0]!).slice(0, 60)}")`);
      if (!hit.length) return unmeasured(`no matching line was printed from ${fmt(from)} ms to ${fmt(to)} ms (${plural(all.length, "matching line")} in the whole run)${placed}`);
      if (!timed.length) return unmeasured(without);
      return unmeasured(`only one matching line was printed with a time${windowed ? " in this part of the run" : ""}, and a time between lines needs two${without ? `; ${without}` : ""}`);
    }
    return unmeasured("name a pin (pin), a printed line (line, a regular expression), a PWM output (pwm) or the screen (screen)");
  });
}

/**
 * delay_ms: from each press of the input (or release, or both: `edge`) to the pin's next change before the next
 * such edge. An edge the pin did not answer is counted; it fails an upper bound or an exact figure, as never is
 * later than any figure, and meets a lower bound. `after` may also name a signal of the run that is not an input it
 * played (a recording's channel, another pin): which of its levels is a press is not known, so `edge` must say.
 */
/** One step of a scripted value: from `ms` it is `value`, reached at once or in a straight line over rampMs. */
export interface ScriptPoint { ms: number; value: number; rampMs: number }

/**
 * The moments a scripted value passes a figure, upwards (above) or downwards (below), worked out from the script
 * alone: at a step that jumps past it, or part way along a ramp. The value starts at 0, as the pretend parts do.
 */
export function crossings(points: ScriptPoint[], figure: number, way: "above" | "below"): number[] {
  const out: number[] = [];
  const past = (v: number) => (way === "above" ? v > figure : v < figure);
  let cur = 0;
  for (const p of [...points].sort((x, y) => x.ms - y.ms)) {
    if (!past(cur) && past(p.value)) {
      // Along a ramp the value is at the figure after the same share of the ramp's time as of its height.
      const t = p.rampMs > 0 && p.value !== cur ? p.ms + (p.rampMs * (figure - cur)) / (p.value - cur) : p.ms;
      // What the script sets at the start is where the value rests, not a crossing.
      if (t > 0) out.push(t);
    }
    cur = p.value;
  }
  return out;
}

function delay(run: SignalRun, c: SignalCheck, ev: { ms: number; level?: 0 | 1 }[], judge: (m: { mean: number; min: number; max: number }, how: "share", note?: string, failAnyway?: boolean) => CheckResult, unmeasured: (why: string) => CheckResult, window?: { from: number; to: number }, whole: PinEvent[] = []): CheckResult {
  // What answers: a pin's change (to the level asked for, where one is), or for a check of printed lines, a matching line.
  const toward = c.pin && c.to !== undefined ? c.to : undefined;
  const answer = c.pin ? (toward !== undefined ? `change of ${c.pin} to ${toward}` : `change of ${c.pin}`) : c.screen ? "new picture" : "matching line";
  const subject = c.pin ? (toward !== undefined ? `pin ${c.pin} did not go to ${toward}` : `pin ${c.pin} did not change`) : c.screen ? "no new picture came" : "no matching line was printed";
  if (c.to !== undefined && !c.pin) return unmeasured("to (the level to go to) is for a pin's delay_ms");
  if (!c.after) return unmeasured(c.pin ? "give after: the input the delay is measured from" : "give after (an input or a pin) or afterLine (a pattern): what the delay is measured from");
  const button = run.inputs.filter((p) => p.name === c.after);
  // A scripted value: an analogue input's voltage, or a pretend sensor's reading (by its name, or name.channel).
  const sensor = (run.sensors ?? []).filter((e) => e.name === c.after || `${e.name}.${e.channel}` === c.after);
  if (new Set(sensor.map((e) => e.channel)).size > 1) return unmeasured(`${c.after} was given values on more than one channel in this run: name the one meant (${[...new Set(sensor.map((e) => `${e.name}.${e.channel}`))].join(", ")})`);
  const scripted: ScriptPoint[] = sensor.length ? sensor.map((e) => ({ ms: e.ms, value: e.value, rampMs: e.rampMs ?? 0 })) : (run.analog ?? []).filter((a) => a.name === c.after).map((a) => ({ ms: a.ms, value: a.mv, rampMs: a.rampMs ?? 0 }));
  const analog = scripted;
  const typed = c.after === "console" ? (run.typed ?? []) : [];
  const signal = button.length || analog.length || typed.length ? [] : run.pins.filter((p) => p.name === c.after);
  const crossing = c.above !== undefined || c.below !== undefined;
  if (crossing && c.above !== undefined && c.below !== undefined) return unmeasured("give above or below, not both: the delay is measured from one kind of crossing");
  if (crossing && !analog.length && (button.length || typed.length || signal.length)) return unmeasured(`above and below are for a value the run scripts (an analogue input or a pretend sensor); ${c.after} is not one`);
  if (!button.length && !analog.length && !signal.length && !typed.length) {
    // A channel or pin the run has that never changed is there: it gave no change to measure from.
    if (runPinNames(run).includes(c.after)) return unmeasured(`${c.after} never changed in this run, so there was no change of it to measure from`);
    if (c.after === "console") return unmeasured("nothing was typed on the console in this run (give the run an input named console, with its text)");
    const inputs = [...new Set([...run.inputs.map((p) => p.name), ...(run.analog ?? []).map((a) => a.name), ...(run.sensors ?? []).map((e) => e.name), ...(run.typed?.length ? ["console"] : [])])];
    return unmeasured(`no input called ${c.after} in this run (inputs: ${inputs.length ? inputs.join(", ") : "none"})`);
  }
  if (signal.length && !c.edge) return unmeasured(`${c.after} is a signal of this run, not a button the run pressed, so which of its changes is a press is not known: give edge (press: each rise to 1; release: each fall to 0; any)`);
  const edge = analog.length || typed.length ? "any" : (c.edge ?? "press");
  const threshold = c.above ?? c.below;
  const word = typed.length ? "typed line" : crossing ? `crossing ${c.above !== undefined ? "above" : "below"} ${threshold}` : (signal.length ? { press: "rise", release: "fall", any: "change" } : { press: "press", release: "release", any: "change" })[edge];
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
  } else if (typed.length) edges = typed.map((t) => t.ms);
  // From the moment the scripted value passes the figure (worked out from the script, along a ramp too), or, with
  // no figure given, from each change the script makes after the start.
  else if (crossing) edges = crossings(analog, threshold!, c.above !== undefined ? "above" : "below");
  else edges = analog.filter((a) => a.ms > 0).map((a) => a.ms);
  const never = typed.length ? "had nothing typed" : crossing ? `never went ${c.above !== undefined ? "above" : "below"} ${threshold}` : signal.length ? `never ${{ press: "rose", release: "fell", any: "changed" }[edge]}` : `was never ${{ press: "pressed", release: "released", any: "changed" }[edge]}`;
  if (!edges.length) return unmeasured(`${c.after} ${never} in this run (its start is not a ${word})`);
  // In a part of the run: the presses made in it, each answered before that part ends.
  if (window) {
    edges = edges.filter((t) => t >= window.from && t < window.to);
    if (!edges.length) return unmeasured(`${c.after} ${never} from ${fmt(window.from)} ms to ${fmt(window.to)} ms`);
  }
  // The pin's changes in time order, walked once beside the edges: a long recording has hundreds of thousands of each.
  const answers = (toward !== undefined ? ev.filter((e) => e.level === toward) : ev).filter((e) => !window || e.ms < window.to);
  if (answers.some((e, i) => i > 0 && e.ms < answers[i - 1]!.ms)) answers.sort((x, y) => x.ms - y.ms);
  const outs = answers.map((e) => e.ms);
  // With a level asked for: every change of the pin, to tell a pin that already holds that level (and keeps it)
  // from one that goes the other way.
  const all = toward !== undefined ? [...whole].sort((x, y) => x.ms - y.ms) : [];
  const levelAt = (t: number) => { const before = all.findLast((e) => e.ms < t); return before ? before.level : all[0] ? ((1 - all[0].level) as 0 | 1) : 0; };
  // A press let go again sooner than the delay asked for is a bounce or a glitch: a program that waits that long
  // before it answers (a debounce) is right not to answer it. Such a press, unanswered, is left out of the figure
  // and counted in the text. Under an upper bound ("answers within") every press still counts.
  // A range with only an upper end is a bound from above, one with only a lower end a bound from below.
  const ranged = c.min !== undefined || c.max !== undefined;
  const op = ranged ? (c.min === undefined ? "<=" : c.max === undefined ? ">=" : "=") : (c.op ?? "=");
  const least = ranged ? (c.min ?? 0) : c.expect;
  const back = edge === "any" || analog.length ? [] : (button.length ? button : signal).filter((x) => x.ms > 0 && (edge === "press") === (x.level === 0)).map((x) => x.ms);
  const delays: number[] = [];
  let missed = 0;
  let bounces = 0;
  let k = 0;
  let b = 0;
  let held = 0;
  let wrongWay = 0;
  let detour = 0;
  let a = 0;
  const went = [0, 0];
  edges.forEach((t, i) => {
    while (k < outs.length && outs[k]! < t) k++;
    const next = edges[i + 1] ?? Infinity;
    const o = k < outs.length && outs[k]! < next ? outs[k] : undefined;
    if (o !== undefined) {
      delays.push(o - t);
      const l = answers[k]!.level;
      if (l !== undefined) went[l]!++;
      // The level asked for came, but only after the pin had first gone the other way: the figure is then the time
      // to a later change, and the reader is told so.
      if (toward !== undefined) { while (a < all.length && all[a]!.ms < t) a++; if (a < all.length && all[a]!.ms < o && all[a]!.level !== toward) detour++; }
      return;
    }
    if (toward !== undefined) {
      // No change to the level asked for. A pin that already held it and kept it is there, with no delay; one that
      // changed, the other way, did the opposite of what was asked.
      const moved = all.some((e) => e.ms >= t && e.ms < Math.min(next, window?.to ?? Infinity));
      if (!moved && levelAt(t) === toward) { delays.push(0); held++; return; }
      if (moved) wrongWay++;
    }
    while (b < back.length && back[b]! <= t) b++;
    if (op !== "<=" && least > 0 && b < back.length && back[b]! - t < least) bounces++;
    else missed++;
  });
  const many = (n: number) => (crossing ? `${n} ${n === 1 ? "time" : "times"} it went ${c.above !== undefined ? "above" : "below"} ${threshold}` : plural(n, word, `${word}${word === "press" ? "es" : "s"}`));
  const short = (signal.length ? { press: "fell again", release: "rose again", any: "changed back" } : { press: "let go again", release: "pressed again", any: "changed back" })[edge];
  const left = bounces ? `; ${bounces} of ${many(edges.length)} of ${c.after} ${bounces === 1 ? "was" : "were"} ${short} within ${least} ms and got no ${answer} (${bounces === 1 ? "a bounce" : "bounces"}, which a delay of ${least} ms is there to ignore): left out of this figure` : "";
  const opposite = `${wrongWay ? `; after ${wrongWay} of them it went to ${1 - toward!} instead, the opposite of what the check asks` : ""}${detour ? `; after ${detour} of them it first went to ${1 - toward!}, the opposite of what the check asks, and to ${toward} only later (the figure is the time to that later change)` : ""}`;
  if (!delays.length) return unmeasured(`${subject} after any of the ${many(edges.length)} of ${c.after}${bounces ? ` (${bounces} of them ${short} within ${least} ms)` : ""}${opposite}`);
  // Which way the pin went is said with the figure: a delay to "any change" is met by a pin that turns off where on was asked.
  const way = !c.pin ? "" : toward !== undefined ? (held ? `; at ${held} of ${many(edges.length)} the pin already was at ${toward} and stayed there (counted as 0 ms)` : "")
    // After a button a pin that toggles goes both ways, and that is what was asked: only one direction is worth a word.
    : went[0] && went[1] ? (crossing ? `; the pin went to 1 ${plural(went[1]!, "time")} and to 0 ${plural(went[0]!, "time")} (any change counts: give to: 1 or 0 to ask for one direction)` : "")
    : `; the pin went to ${went[1] ? 1 : 0} each time${crossing ? " (any change counts: give to: 1 or 0 to ask for that direction)" : ""}`;
  const note = `${way}${opposite}${left}${missed ? `; ${missed} of ${many(edges.length)} of ${c.after} had no ${answer} after it (before the next ${word}, or the end of ${window ? "that part of the run" : "the run"})` : ""}`;
  return judge(stats(delays)!, "share", note, missed > 0 && op !== ">=");
}

/** Each signal's changes, by name, in the order they are in the run: one pass, however many signals there are. */
function byName<T extends { name: string }>(ev: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const e of ev) { const list = out.get(e.name); if (list) list.push(e); else out.set(e.name, [e]); }
  return out;
}

/**
 * How long one round of a repeating pin takes: the shortest run of its holds that then repeats to the end of what
 * was seen (within 2 %, at least 1 ms), the second round seen for at least four holds or half of it. Undefined for
 * a pin that does not repeat.
 */
function cycleOf(times: number[]): number | undefined {
  const g = gaps(times.slice(0, 400));
  for (let k = 1; k <= 64 && g.length - k >= Math.min(4, k) && g.length - k >= k / 2; k++) {
    if (g.every((d, i) => i < k || Math.abs(d - g[i - k]!) <= Math.max(1, d * 0.02))) return g.slice(0, k).reduce((x, y) => x + y, 0);
  }
  return undefined;
}

/**
 * The run as a few lines of text an agent shows the person as they are, in any chat or terminal: one row per pin
 * (a full block where the pin is high, a half block where it was high for less than half the slice), one for
 * printed lines, and a time scale. Each column is one slice of the run.
 */
export function timelineText(run: SignalRun, maxColumns = 56): string {
  // A slice is half the shortest time any pin or input holds a level, so that equal times draw as equal widths (a
  // 200 ms press as wide as a 200 ms blink). Holds too short to show at any scale that fits the whole run (the
  // bounces of a button, a glitch, a brief pulse between long waits) do not set the scale, unless a signal has no
  // longer ones: they are drawn as marks in the slice they fall in. Printed lines and such marks only need a column
  // each: they narrow the slice until the whole run fills the usual width, no further.
  const total = Math.max(1, run.seconds * 1000);
  // A run that does not fit the usual width may take up to this many columns, to show the whole of it or one whole
  // round of a long pattern.
  const widest = Math.max(maxColumns, Math.min(100, maxColumns * 2));
  const pinsBy = byName(run.pins);
  const inputsBy = byName(run.inputs.filter((p) => p.ms > 0));
  let marks = false;
  const shortestOf = (by: Map<string, { ms: number }[]>) => minOf([...by.values()].map((ev) => {
    const holds = gaps(ev.map((e) => e.ms)).filter((g) => g > 0);
    const long = holds.filter((g) => g >= total / widest);
    if (long.length && long.length < holds.length) marks = true;
    return minOf(long.length ? long : holds);
  }));
  const held = minOf([shortestOf(pinsBy), shortestOf(inputsBy)]);
  const printed = minOf(gaps(run.lines.filter((l) => l.ms !== undefined).map((l) => l.ms!)).filter((g) => g > 0));
  const byLevel = Number.isFinite(held) ? Math.max(held / 2, total / (maxColumns * 40)) : Infinity;
  const byLine = Number.isFinite(printed) ? Math.max(printed / 2, total / maxColumns) : marks ? total / maxColumns : Infinity;
  // Lines narrow a level's slice by a whole number of times, so that levels still draw as equal widths.
  let slice = !Number.isFinite(byLevel) ? (Number.isFinite(byLine) ? byLine : total / maxColumns) : byLine < byLevel ? byLevel / Math.max(1, Math.floor(byLevel / byLine)) : byLevel;
  // A run too long for the widest picture is shown from its start. Where a pin repeats a long pattern (a message in
  // Morse and its pause), the slice is widened, if it must be, until one whole round is in the picture: the pause
  // that ends a round is part of what was asked for.
  const round = maxOf([...pinsBy.values()].map((ev) => cycleOf(ev.map((e) => e.ms)) ?? 0), 0);
  const whole = total / slice;
  const longRound = whole > widest + 1e-9 && round > 0 && round < total && round / slice > maxColumns - 2;
  if (longRound && round / slice > widest - 2) slice = round / (widest - 2);
  // The usual width, unless a little more shows the whole run, or one whole round of a long pattern.
  const most = whole <= widest + 1e-9 ? widest : longRound ? Math.min(widest, Math.ceil(round / slice - 1e-9) + 2) : maxColumns;
  const columns = Math.max(8, Math.min(most, Math.ceil(total / slice - 1e-9)));
  const span = Math.min(total, columns * slice);
  // When the picture is of a part of the run and nothing happens in the first such part (a press at 3 s starts
  // what the run is about), it starts just before the first thing that does, not at an empty stretch.
  const firsts = [...run.pins, ...run.inputs.filter((p) => p.ms > 0), ...(run.pwm ?? []), ...(run.analog ?? []).filter((a) => a.ms > 0), ...run.lines.filter((l) => l.ms !== undefined)].map((e) => e.ms!);
  const first = minOf(firsts);
  const start = span < total && Number.isFinite(first) && first >= span ? Math.min(total - span, Math.max(0, Math.floor(first / slice - 2) * slice)) : 0;
  const col = (ms: number) => Math.min(columns - 1, Math.max(0, Math.floor(((ms - start) / span) * columns + 1e-9)));
  const names = [...new Set([...run.inputs.filter((p) => p.ms > 0).map((p) => p.name), ...run.pins.map((p) => p.name)])].slice(0, 8);
  const width = Math.max(7, ...[...names, ...new Set((run.pwm ?? []).map((x) => x.name)), ...new Set((run.analog ?? []).map((x) => x.name))].map((n) => n.length));
  const rows: string[] = [];
  const end = start + span;
  const w = span / columns;
  for (const n of names) {
    const all = pinsBy.get(n) ?? run.inputs.filter((p) => p.name === n);
    // The level the window opens at: the last change before it, or the opposite of the first change in the run.
    const before = all.findLast((e) => e.ms <= start);
    let level: number = before ? before.level : all[0] ? 1 - all[0].level : 0;
    // What happens at the very end of the run has no slice of its own to show in.
    const ev = all.filter((p) => p.ms > start && p.ms < end);
    let at = start;
    // A slice shows the level the pin held for most of it.
    const high = new Array<number>(columns).fill(0);
    const fill = (from: number, to: number, lvl: number) => { if (lvl) for (let c = col(from); c < columns && start + c * w < to; c++) high[c] = (high[c] ?? 0) + Math.min(to, start + (c + 1) * w) - Math.max(from, start + c * w); };
    for (const e of ev) { fill(at, e.ms, level); level = e.level; at = e.ms; }
    fill(at, end, level);
    // …except that a pulse shorter than a slice is still drawn, as a half block, or a pin that only ever pulses
    // (and a button's bounces) would look idle.
    const pulses = minOf(gaps(ev.map((e) => e.ms)).filter((g) => g > 0)) < w;
    rows.push(`${n.padEnd(width)} ${high.map((h) => (h >= w / 2 - 1e-9 ? "█" : pulses && h > 1e-9 ? "▄" : "▁")).join("")}`);
  }
  // A voltage or a duty is drawn as a bar whose height is its share of the largest value it took. Nought is drawn
  // as the lowest mark, and anything above it at least one step higher; a blank is only the time before the first
  // setting, when there was no value at all.
  const bars = "▁▂▃▄▅▆▇█";
  const level = (label: string, ev: { ms: number; v: number }[]) => {
    const top = maxOf(ev.map((e) => e.v), 1e-9);
    let i = -1;
    const cells = Array.from({ length: columns }, (_, c) => {
      const at = start + (c + 0.5) * w;
      while (i + 1 < ev.length && ev[i + 1]!.ms <= at) i++;
      const cur = i >= 0 ? ev[i]! : undefined;
      return cur ? bars[cur.v > 0 ? Math.max(1, Math.min(7, Math.round((8 * cur.v) / top) - 1)) : 0]! : " ";
    });
    rows.push(`${label.padEnd(width)} ${cells.join("")}`);
  };
  for (const [n, ev] of byName(run.analog ?? [])) level(n, ev.map((a) => ({ ms: a.ms, v: a.mv })));
  for (const [n, ev] of byName(run.pwm ?? [])) level(n, ev.map((a) => ({ ms: a.ms, v: a.periodUs ? a.pulseUs / a.periodUs : 0 })));
  const timed = run.lines.filter((l) => l.ms !== undefined && l.ms >= start && l.ms < end);
  if (timed.length) {
    const cells = new Array<string>(columns).fill(" ");
    for (const l of timed) cells[col(l.ms!)] = "▲";
    rows.push(`${"printed".padEnd(width)} ${cells.join("")}`);
  }
  if (!rows.length) return "";
  // A span under a second is labelled in ms: in seconds its labels would all read "0 s".
  const label = (ms: number) => (span < 1000 ? `${fmt(ms)} ms` : `${fmt(ms / 1000)} s`);
  const endText = label(end);
  const mid = label(start + span / 2);
  // The labels never overwrite each other: the middle one is left out where it does not fit with a space either
  // side, and the end one moves right, past the last column if it must, rather than onto "0 s".
  const scale = new Array<string>(columns).fill(" ");
  const put = (text: string, start: number) => [...text].forEach((ch, i) => { scale[start + i] = ch; });
  const zero = label(start);
  const endAt = Math.max(columns - endText.length, zero.length + 1);
  const midAt = Math.floor(columns / 2) - Math.floor(mid.length / 2);
  put(zero, 0);
  if (midAt > zero.length && midAt + mid.length < endAt) put(mid, midAt);
  put(endText, endAt);
  rows.push(`${"".padEnd(width)} ${Array.from(scale, (ch) => ch ?? " ").join("")}`);
  if (span < total) rows.push(start > 0 ? `(from ${label(start)} to ${label(end)} of the run's ${fmt(total / 1000)} s; nothing changed before that)` : `(the first ${label(span)} of ${fmt(total / 1000)} s)`);
  return rows.join("\n");
}

/** One line per pin that changed, with its figures ("SIGNAL led0: 8 changes; period ms: 500…"): for a simulated run or a recording. */
export function signalLines(run: SignalRun): string[] {
  return [...new Set(run.pins.map((p) => p.name))].map((n) => {
    const m = measurePin(run, n);
    const part = (k: Measure, label: string) => (m[k] && Number.isFinite(m[k]!.mean) ? `${label} ${fmt(m[k]!.mean)}${fmt(m[k]!.min) !== fmt(m[k]!.max) ? ` (${fmt(m[k]!.min)} to ${fmt(m[k]!.max)})` : ""}` : "");
    return `SIGNAL ${n}: ${[`${m.changes!.mean} changes`, part("toggle_ms", "a change every ms:"), part("period_ms", "period ms:"), part("high_ms", "high ms:"), part("low_ms", "low ms:"), part("duty_percent", "duty %:")].filter(Boolean).join("; ")}`;
  });
}

/** The run in words: one line per pin with its figures, then the printed lines with their times. */
export function runText(run: SignalRun, maxEvents = 400): string {
  // A PWM output's settings are each held for a different time, so their plain mean says nothing: the range is shown.
  const span = (m: { min: number; max: number }) => (fmt(m.min) === fmt(m.max) ? fmt(m.min) : `${fmt(m.min)} to ${fmt(m.max)}`);
  const out: string[] = [`Simulated run of ${run.seconds} s on Zephyr's native_sim board (pretend pins; times are the simulation's own, exact to 0.1 ms; nothing electrical is modelled).`, ""];
  const names = [...new Set(run.pins.map((p) => p.name))];
  if (!names.length && !run.screens?.length) out.push("No output pin changed.");
  // A program that neither printed nor drove a pin (nor a PWM output) gave the run nothing to judge. That is a fact about this run; where it
  // stopped is found by printing, since the run shows every printed line with its time. A short run may just have
  // ended before the program's first action.
  if (!names.length && !run.lines.length && !(run.pwm ?? []).length && !run.screens?.length) {
    const why = "it returned early, it waits for ever for something that never comes (a semaphore, an event, an input the run did not give), or a call it repeats fails each time without a word. Print the result code of each set-up call and of each read, and run again: the printed lines show where it stops.";
    out.push(run.seconds < 2
      ? `The program printed nothing and drove no output in the first ${run.seconds} s, which is all this run covered. If its first action comes later than that, run for longer (seconds). If not, ${why}`
      : `The program printed nothing and drove no output in this ${run.seconds} s run: ${why}`);
  }
  out.push(...signalLines(run));
  for (const n of [...new Set((run.pwm ?? []).map((x) => x.name))]) {
    const m = measurePwm(run, n);
    out.push(`PWM ${n}: ${run.pwm!.filter((x) => x.name === n).length} settings; period us: ${span(m.pwm_period_us!)}; pulse us: ${span(m.pulse_us!)}; duty %: from ${fmt(m.duty_min_percent!.mean)} to ${fmt(m.duty_max_percent!.mean)}${m.duty_sweep_ms ? `; one sweep every ms: ${fmt(m.duty_sweep_ms.mean)}` : ""}`);
  }
  out.push(...screenLines(run.screens ?? []));
  for (const a of run.analog ?? []) out.push(a.rampMs ? `ANALOGUE ${a.name} moves to ${a.mv} mV over ${fmt(a.rampMs)} ms, from ${fmt(a.ms)} ms` : `ANALOGUE ${a.name} set to ${a.mv} mV at ${fmt(a.ms)} ms`);
  for (const e of run.sensors ?? []) {
    const unit = SENSOR_CHANNELS[e.channel] ? ` ${SENSOR_CHANNELS[e.channel]}` : "";
    out.push(e.rampMs ? `SENSOR ${e.name} ${e.channel} moves to ${e.value}${unit} over ${fmt(e.rampMs)} ms, from ${fmt(e.ms)} ms` : `SENSOR ${e.name} ${e.channel} reads ${e.value}${unit} from ${fmt(e.ms)} ms`);
  }
  // Whether the program read what the run scripted: a sensor given values and never read decided nothing.
  for (const key of new Set((run.sensors ?? []).map((e) => `${e.name} ${e.channel}`))) {
    const [name, channel] = key.split(" ") as [string, string];
    const first = (run.sensorReads ?? []).find((x) => x.name === name && x.channel === channel);
    out.push(first ? `SENSOR ${name} ${channel}: the program first read it at ${fmt(first.ms)} ms` : `SENSOR ${name} ${channel}: the program never read it in this run (it reads another sensor name or channel, or its read fails before it gets there)`);
  }
  for (const x of (run.sensorReads ?? []).filter((x) => !(run.sensors ?? []).some((e) => e.name === x.name && e.channel === x.channel))) out.push(`SENSOR ${x.name} ${x.channel}: read by the program (first at ${fmt(x.ms)} ms) with no value given by the run, so it read 0`);
  // What was typed is the run's own input, shown as written (its Enter as a word).
  for (const t of run.typed ?? []) out.push(`TYPED on the console at ${fmt(t.ms)} ms: ${JSON.stringify(t.text.replace(/[\r\n]+$/, ""))}${/\r\n$/.test(t.text) ? " + Enter (CR LF)" : /\r$/.test(t.text) ? " + Enter (CR)" : /\n$/.test(t.text) ? " + Enter (LF)" : ""}${t.lost ? ` (${t.lost} of its characters were lost: the program had not read what was typed before, and the serial port's buffer was full)` : ""}`);
  if (run.inputs.length) out.push("", ...run.inputs.filter((i) => i.ms > 0 || i.level === 1).map((i) => `INPUT ${i.name} ${i.level ? "pressed (active)" : "released"} at ${fmt(i.ms)} ms${i.waiting ? " (the program had not set this pin up as an input yet: it reads this level once it does)" : ""}`));
  // What the program printed is its own words, and it can print anything: each line is marked as data (shownData).
  out.push("", `PRINTED (${plural(run.lines.length, "line")}; what the program printed: ${DATA_NOTE}):`, shownData(run.lines.slice(0, 200).map((l) => `${l.ms !== undefined ? `${fmt(l.ms).padStart(8)} ms  ` : "             "}${lineText(l).replace(/[\r\n]+/g, " ")}`).join("\n"), 200, 64_000));
  out.push("", "EVENTS:", ...eventLines(run.pins, maxEvents));
  return out.join("\n");
}

/**
 * The pin changes as lines, at most `max` of them. A pin that changes many times within one instant of simulated
 * time (a loop that toggles without sleeping) is one line saying how often, not a line per change: hundreds of
 * identical lines would push everything else out of a reply.
 */
export function eventLines(pins: PinEvent[], max = 400): string[] {
  const out: string[] = [];
  let i = 0;
  for (; i < pins.length && out.length < max; ) {
    const p = pins[i]!;
    let j = i + 1;
    while (j < pins.length && pins[j]!.ms === p.ms && pins[j]!.name === p.name) j++;
    const at = `${fmt(p.ms).padStart(8)} ms  ${p.name}`;
    out.push(j - i > 2 ? `${at} changed ${j - i} times within this instant, ending at ${pins[j - 1]!.level} (no simulated time passed between them)` : `${at} -> ${p.level}`);
    i = j - i > 2 ? j : i + 1;
  }
  if (i < pins.length) out.push(`… (${pins.length - i} more changes, not listed)`);
  return out;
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
  /** The report says, in the fixed form, that Deployable does not support something: nothing in the call is for the caller to fix. */
  notSupported?: boolean;
  /**
   * Where a run that is not ok stopped: `build` when the project did not build for the simulated board (the report
   * holds the compiler's errors), `run` when it built and its run did not finish (it hung, crashed or exited: there
   * is no compiler error to look for), `inputs` when the inputs asked for do not fit the board.
   */
  stage?: "build" | "run" | "inputs";
  /** What was drawn on the pretend screen and strip, pixel by pixel, for a picture of it. */
  drawn?: Drawn[];
  /** What the live board (live.ts) is built and checked with: the same program, parts and inputs. */
  live?: { app: string; overlay?: string; board: BoardPins; played: Played; seconds: number; /** An Arduino sketch: how its pins are named. */ made?: MadeSketch };
}

/** Zephyr's build splits the lists it is given (extra modules, conf files, overlays) at spaces and semicolons. */
const SPLITS = /[\s;]/;

/** A folder made if missing, each part of it a real folder (not a link) below `base`, which is trusted. */
async function ownFolder(base: string, ...parts: string[]): Promise<string> {
  let cur = base;
  await mkdir(cur, { recursive: true });
  for (const part of parts) {
    cur = path.join(cur, part);
    await mkdir(cur).catch((e: NodeJS.ErrnoException) => { if (e.code !== "EEXIST") throw e; });
    if (!(await lstat(cur)).isDirectory()) throw new LinkRefused(`${cur} is a link or a file, not a folder, so Deployable does not write there.`);
  }
  return cur;
}

/**
 * Where the recorder's files are written, and whether that place is for this run only: the project's own
 * .deployable/sim (never through a link), unless the project's path has a space or a semicolon in it, which Zephyr's
 * build would split the paths at. Then a folder of the project's own under ~/.deployable/probe; failing that, a new
 * folder in the temporary folder, made for this run with a name nobody can know beforehand and open to this user
 * only: a name worked out from the project's path could be made first by someone else on a shared computer.
 */
export async function probePlace(dir: string, home = os.homedir(), tmp = os.tmpdir()): Promise<{ dir: string; temporary: boolean } | undefined> {
  const key = createHash("sha256").update(path.resolve(dir)).digest("hex").slice(0, 16);
  if (!SPLITS.test(path.resolve(dir, ".deployable", "sim"))) {
    // A link planted in the project where a folder should be is refused here, and is not got around by writing elsewhere.
    try { return { dir: path.dirname(await canvasPath(dir, "sim", "x")), temporary: false }; } catch (e) { if (e instanceof LinkRefused) throw e; }
  }
  if (!SPLITS.test(path.resolve(home, ".deployable", "probe", key))) {
    try { return { dir: await ownFolder(path.resolve(home), ".deployable", "probe", key), temporary: false }; } catch { /* the next place */ }
  }
  if (!SPLITS.test(path.resolve(tmp, "deployable-probe-XXXXXX"))) {
    try { await mkdir(path.resolve(tmp), { recursive: true }); return { dir: await mkdtemp(path.join(path.resolve(tmp), "deployable-probe-")), temporary: true }; } catch { /* nowhere */ }
  }
  return undefined;
}

/** Where the recorder's files are written (see probePlace). */
export async function probeFolder(dir: string, home = os.homedir(), tmp = os.tmpdir()): Promise<string | undefined> {
  return (await probePlace(dir, home, tmp))?.dir;
}

/** How long a run may stay at one instant of simulated time before it is stopped, in real time. */
const STALL_MS = 8000;
/** How long a run may take in all, in real time. */
const RUN_LIMIT_MS = 60_000;

/** The lines of a build's output that say what went wrong, with a little around each; the end of the output when none do. */
const firstBuildErrors = (output: string): string => {
  const lines = output.split("\n");
  const hits = lines.flatMap((l, i) => (/\berror\b|undefined reference|None of the required|CMake Error/.test(l) ? [i] : [])).slice(0, 6);
  if (!hits.length) return output.slice(-1500);
  return [...new Set(hits.flatMap((i) => [i - 1, i, i + 1]))].filter((i) => i >= 0 && i < lines.length).map((i) => lines[i]).join("\n").slice(0, 2500);
};

const DTS_FAILED = /devicetree error|failed to preprocess devicetree|CMake Error at [^\n]*dts\.cmake/i;

/** What the simulator writes besides the recorder's files (its own warnings, the program's writes to stderr) is read whole up to this. */
const REST_LIMIT_CHARS = 4 * 1024 * 1024;

/** The overlays Zephyr applies to SIM_BOARD from a project's boards folder: its full and short names, not native_sim.overlay. */
const SIM_BOARD_OVERLAYS = ["native_sim_native_64.overlay", "native_sim_64.overlay"];

/** What the keys of the console's Enter send. */
const ENTER = { cr: "\r", lf: "\n", crlf: "\r\n", none: "" } as const;
/** How many steps a ramp of an analogue input is played in, at most (one a millisecond when it is shorter). */
const RAMP_STEPS = 100;
/** How long a tap on the touch screen lasts, how long a finger that moves is down, and how often the panel says where it is. */
const TAP_MS = 80, SWIPE_MS = 200, TOUCH_EVERY_MS = 10;

/** What a run plays: the recorder's steps, the sensors' script and the typed lines. */
export interface Played { steps: ProbeStep[]; sensors: SensorStep[]; typed: TypedStep[]; script: SensorEvent[] }

/**
 * The run's inputs as the recorder plays them: each button's resting level, then the inputs asked for, in time
 * order; the pretend sensors' values; the lines typed on the console. A problem where an input does not fit the
 * simulated board.
 */
export function stimuliFor(board: BoardPins, dts: string, asked: Stimulus[]): Played | { problem: string } {
  const adcDevice = /\badc0: ([\w@,.+-]+) \{/.exec(dts)?.[1];
  const steps: ProbeStep[] = [];
  const sensors: SensorStep[] = [];
  const typed: TypedStep[] = [];
  const script: SensorEvent[] = [];
  const sensorNames = (board.sensors ?? []).map((x) => x.name);
  // A button rests released unless the run says otherwise, whichever level that is on its pin. The recorder sets
  // it once the program has made the pin an input (setting it earlier fails), and again each time the program sets
  // the pin up: a pin with no pull resistor would otherwise read as pressed.
  for (const pin of board.pins.filter((x) => /^(sw|button)/i.test(x.name) || x.also.some((a) => /^(sw|button)/i.test(a)))) {
    if (!asked.some((s) => (s.name === pin.name || pin.also.includes(s.name)) && s.atMs === 0)) steps.push({ kind: 0, device: pin.device, pin: pin.pin, atMs: 0, value: pin.activeLow ? 1 : 0 });
  }
  // Where an analogue input stands before each of its changes: a ramp starts from there.
  const level = new Map<string, number>();
  const fingers = new Map<number, { x: number; y: number; until: number }>();
  for (const s of [...asked].sort((x, y) => x.atMs - y.atMs)) {
    if (s.rampMs !== undefined && !(s.rampMs >= 0)) return { problem: `rampMs for ${s.name} must be 0 or more.` };
    if (/^(?:console|uart|serial|stdin)\d*$/i.test(s.name)) {
      if (!board.typing) return { problem: `${NOT_SUPPORTED} (simulated run): typing into the console in this run. This project's simulated board does not have Deployable's pretend serial port as its console (the project describes the simulated board itself, in app.overlay or boards/${SIM_BOARD_OVERLAYS[0]}, or its devicetree did not build with Deployable's parts). Nothing was run, so nothing was decided.\nCARRY ON: remove the console input and the checks that need it from this verify call and call it again for the rest; the requirement about typed input is then for the person to check at the board (method manual). Record no result for it, and tell the person Deployable did not check it.` };
      if (s.text === undefined) return { problem: `Give the console input at ${s.atMs} ms its text: the characters typed then (Enter is added; see enter).` };
      typed.push({ atMs: s.atMs, text: `${s.text}${ENTER[s.enter ?? "cr"]}` });
      continue;
    }
    const analogue = /^ain(\d+)$/.exec(s.name);
    if (analogue) {
      // The simulated board's ADC has two channels (simOverlay); a sketch's has as many as its board.
      if (!adcDevice || Number(analogue[1]) >= Math.max(2, Number(/\bnchannels = < (0x[0-9a-f]+|\d+) >;/.exec(dts)?.[1] ?? 2))) return { problem: `The simulated board has no analogue input called ${s.name}. Its analogue inputs are ain0 and ain1${adcDevice ? "" : ", and this project's simulated board has neither"}.` };
      if (s.millivolts === undefined) return { problem: `Give ${s.name} a voltage in millivolts.` };
      const ch = Number(analogue[1]);
      const from = level.get(s.name) ?? 0;
      level.set(s.name, s.millivolts);
      if (!s.rampMs || s.atMs + s.rampMs <= s.atMs) { steps.push({ kind: 1, device: adcDevice, pin: ch, atMs: s.atMs, value: s.millivolts }); continue; }
      // A ramp: said once, at its start, then played as small steps that are not each reported.
      const n = Math.max(1, Math.min(RAMP_STEPS, Math.floor(s.rampMs)));
      steps.push({ kind: 4, device: adcDevice, pin: ch, atMs: s.atMs, value: s.millivolts, extra: s.rampMs });
      for (let k = 1; k <= n; k++) steps.push({ kind: 3, device: adcDevice, pin: ch, atMs: s.atMs + (s.rampMs * k) / n, value: from + ((s.millivolts - from) * k) / n });
      continue;
    }
    const [base, dotted] = s.name.split(".", 2) as [string, string | undefined];
    const sensor = (board.sensors ?? []).find((x) => x.name === base || x.also.includes(base));
    if (sensor) {
      const channel = (s.channel ?? dotted ?? PRETEND_SENSORS.find(([a]) => a === sensor.name || sensor.also.includes(a))?.[1] ?? "").toLowerCase().replace(/^sensor_chan_/, "");
      if (!channel) return { problem: `Say which channel of ${base} the value at ${s.atMs} ms is for (channel: one of ${Object.keys(SENSOR_CHANNELS).join(", ")}).` };
      if (!(channel in SENSOR_CHANNELS)) return { problem: `The pretend sensors have no channel called "${channel}". Their channels, as Zephyr names them: ${Object.keys(SENSOR_CHANNELS).join(", ")}.` };
      if (s.value === undefined || !Number.isFinite(s.value) || Math.abs(s.value) > 2_000_000_000) return { problem: `Give ${base} at ${s.atMs} ms a value: what its ${channel} channel reads from then on${SENSOR_CHANNELS[channel] ? `, in ${SENSOR_CHANNELS[channel]}` : ""}.` };
      const before = sensors.findLast((x) => x.device === sensor.device && x.channel === channel);
      if (before && before.atMs + before.rampMs > s.atMs) return { problem: `${base} (${channel}) is still on its way to ${before.value} at ${s.atMs} ms (a ramp of ${before.rampMs} ms from ${before.atMs} ms). Start the next change once that ramp has ended.` };
      sensors.push({ device: sensor.device, channel, atMs: s.atMs, value: s.value, rampMs: s.rampMs ?? 0 });
      script.push({ name: sensor.name, channel, ms: s.atMs, value: s.value, ...(s.rampMs ? { rampMs: s.rampMs } : {}) });
      continue;
    }
    if (PRETEND_SENSORS.some(([a]) => a === base)) return { problem: `${NOT_SUPPORTED} (simulated run): the pretend sensor ${base} in this run. This project's simulated board does not have Deployable's pretend parts (the project describes the simulated board itself, in app.overlay or boards/${SIM_BOARD_OVERLAYS[0]}, or its devicetree did not build with them). Nothing was run, so nothing was decided.\nCARRY ON: remove that input and the checks that need it from this verify call and call it again for the rest. Record no result for the requirement about it, and tell the person Deployable did not check it.` };
    const pin = board.pins.find((x) => x.name === s.name || x.also.includes(s.name));
    if (!pin && /^(?:touch|screen)$/i.test(s.name)) return { problem: `This program does not listen to a touch panel, so there is nothing for the touch at ${s.atMs} ms to reach. A Zephyr program does by INPUT_CALLBACK_DEFINE(DEVICE_DT_GET(DT_CHOSEN(zephyr_touch)), ...) and the events INPUT_ABS_X, INPUT_ABS_Y and INPUT_BTN_TOUCH (INPUT_ABS_MT_SLOT too, for more than one finger), or by LVGL controls with event callbacks. An Arduino sketch's touch library is not run here: leave the touch out for one, and have the person check it at the board.` };
    if (!pin) return { problem: `The simulated board has no input called "${s.name}". Its pins:\n${pinsText(board)}\nAnalogue inputs are ain0 and ain1.${sensorNames.length ? ` Pretend sensors: ${sensorNames.join(", ")}.` : ""}${board.typing ? ' Typed input: "console".' : ""}` };
    if (pin.device === TOUCH) {
      const [w, h] = pin.over ?? [0, 0], n = s.finger ?? 0, was = fingers.get(n);
      if (!Number.isInteger(n) || n < 0 || n >= FINGERS) return { problem: `The touch screen follows fingers 0 to ${FINGERS - 1}.` };
      const x = s.x ?? was?.x ?? w >> 1, y = s.y ?? was?.y ?? h >> 1, moves = s.toX !== undefined || s.toY !== undefined, toX = s.toX ?? x, toY = s.toY ?? y;
      if (![x, toX].every((v) => v >= 0 && v < w) || ![y, toY].every((v) => v >= 0 && v < h)) return { problem: `The touch at ${s.atMs} ms is off the screen: x goes from 0 to ${w - 1} and y from 0 to ${h - 1}.` };
      if (s.active !== undefined && (moves || s.forMs !== undefined)) return { problem: `For the touch at ${s.atMs} ms give either active (the finger goes down, or up, and stays so) or a whole gesture: forMs, and toX and toY for one that moves.` };
      if (was && was.until > s.atMs) return { problem: `Finger ${n} is still down from an earlier gesture at ${s.atMs} ms (until ${was.until} ms). Start the next one after that, or give it another finger.` };
      const touch = (atMs: number, value: number, px: number, py: number) => steps.push({ kind: 5, device: TOUCH, pin: n, atMs, value, extra: Math.round(px) * 65536 + Math.round(py) });
      const lasts = s.active !== undefined ? 0 : Math.max(TOUCH_EVERY_MS, s.forMs ?? (moves ? SWIPE_MS : TAP_MS));
      touch(s.atMs, s.active === false ? 0 : 1, x, y);
      if (lasts) {
        const parts = moves ? Math.min(500, Math.floor(lasts / TOUCH_EVERY_MS)) : 0;
        for (let k = 1; k <= parts; k++) touch(s.atMs + (lasts * k) / (parts + 1), 1, x + ((toX - x) * k) / parts, y + ((toY - y) * k) / parts);
        touch(s.atMs + lasts, 0, toX, toY);
      }
      fingers.set(n, { x: toX, y: toY, until: s.atMs + lasts });
      continue;
    }
    // Left out, `active` would have to mean one or the other; a press meant as a release (or the reverse) would go unseen.
    if (s.active === undefined) return { problem: `Say for ${s.name} at ${s.atMs} ms whether it is pressed (active: true) or released (active: false).` };
    steps.push({ kind: 0, device: pin.device, pin: pin.pin, atMs: s.atMs, value: s.active !== pin.activeLow ? 1 : 0 });
  }
  if (typed.reduce((n, t) => n + Buffer.byteLength(t.text, "utf8"), 0) > 16_000) return { problem: "The console input of one run is at most 16000 characters in all. Type less, or make a second run." };
  // A stable order: the rows of one moment stay as asked (a ramp's report before its first step).
  steps.sort((x, y) => Math.round(x.atMs) - Math.round(y.atMs));
  typed.sort((x, y) => x.atMs - y.atMs);
  return { steps, sensors, typed, script };
}

/** How a run is asked for. `screen`: the size of the person's own screen and LED strip, where the project's files do not say. */
export interface RunAsk { seconds: number; inputs?: Stimulus[]; screen?: { width?: number; height?: number; colour?: boolean; leds?: number }; /** For an Arduino sketch: the board it is for, whose pin numbers it is run with. */ board?: string; /** Set by runSignals itself: the program made of a sketch. */ made?: MadeSketch; signal?: AbortSignal; onOutput?: (chunk: string) => void }

export async function runSignals(dir: string, p: RunAsk): Promise<SignalsResult> {
  const command = `west build -b ${SIM_BOARD} + recorder; zephyr.exe -no-rt -stop_at=${p.seconds}`;
  // An Arduino sketch: made into a program of its own beside the project, and that is run.
  if (!p.made && !existsSync(path.join(dir, "prj.conf")) && process.platform === "linux" && (await sketchOf(dir))) {
    let made: Awaited<ReturnType<typeof makeSketch>>;
    try { made = await makeSketch(dir, p.board); } catch (e) { if (e instanceof LinkRefused) return { ok: false, command, report: e.message, setup: true }; throw e; }
    if ("problem" in made) return made.notSupported
      ? { ok: false, command, setup: true, notSupported: true, report: `${NOT_SUPPORTED} (simulated run): ${made.problem}, which is not on this computer. Nothing was run, and the sketch is not at fault.\nCARRY ON: where it is an ordinary Arduino library, put it in the project's lib folder or install it (arduino-cli lib install, or the Arduino IDE) and run again. A library that drives a radio, the network or the chip's own hardware (WiFi, Bluetooth, timers) has nothing to work on here: check what depends on it on the person's board, and say so.` }
      : { ok: false, command, stage: "build", report: made.problem };
    const m = made;
    const r = await runSignals(m.app, { ...p, inputs: toChannels(m, p.inputs), screen: { ...(m.leds ? { leds: m.leds } : {}), ...(m.screen ? { width: m.screen.width, height: m.screen.height, colour: false } : {}), ...p.screen, colour: false }, made: m });
    const notes = `${m.notes.join("\n")}\n\n`;
    if (!r.run || !r.board) return { ...r, report: `${notes}${r.report}` };
    const named = toSketchNames(m, r.run, r.board);
    return { ...r, run: named, report: `${notes}${r.ok ? runText(named) : r.report}` };
  }
  if (!existsSync(path.join(dir, "prj.conf"))) return { ok: false, command, report: "Signals need a Zephyr project (a prj.conf beside CMakeLists.txt) or an Arduino sketch (a .ino file). For other projects use simulate or trace." };
  if (process.platform !== "linux") return { ok: false, command, report: notSupportedText(hostLimits(process.platform, process.arch)[0]!), setup: true, notSupported: true };
  const problem = await ensureZephyr(undefined, p.onOutput, p.signal);
  if (problem) {
    // An install this computer could not make (no network, a missing tool) is said as that, not as a step for the caller to run.
    const limit = zephyrInstallLimit(problem);
    return limit ? { ok: false, command, report: `${notSupportedText(limit)}\n\n${problem.split("\n\n")[0]}`, setup: true, notSupported: true } : { ok: false, command, report: problem, setup: true };
  }
  // Everything Deployable writes for the run goes into real folders of the project, never through a link in it.
  let place: Awaited<ReturnType<typeof probePlace>>;
  try {
    place = await probePlace(dir);
    await canvasPath(dir, "sim-build", "x");
    const inBuild = await lstat(path.join(dir, SIM_BUILD, "zephyr")).catch(() => undefined);
    if (inBuild && !inBuild.isDirectory()) throw new LinkRefused(`${SIM_BUILD}/zephyr in this project is a link or a file, not a folder, so Deployable does not build there. Remove it (it did not come from Deployable) and try again.`);
  } catch (e) {
    if (e instanceof LinkRefused) return { ok: false, command, report: e.message, setup: true };
    throw e;
  }
  if (!place) return { ok: false, command, report: `The project's path (${dir}) has a space or a semicolon in it, which Zephyr's build splits paths at, and no folder without one could be written for the recorder (tried ~/.deployable/probe and ${os.tmpdir()}). Move the project to a path without spaces, or set TMPDIR to such a folder.`, setup: true };
  const probeDir = place.dir;
  try {
    return await runIn(dir, probeDir, command, p);
  } catch (e) {
    if (e instanceof LinkRefused) return { ok: false, command, report: e.message, setup: true };
    throw e;
  } finally {
    // A folder made for this run alone goes with it.
    if (place.temporary) await rm(probeDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** The run itself, with the recorder's files in `probeDir`. */
async function runIn(dir: string, probeDir: string, command: string, p: RunAsk): Promise<SignalsResult> {
  // Written whole and put in place by name (a link left at the name is replaced, not written through), and only
  // when the text differs: a file written again is new to the build, which would set itself up afresh every run.
  const put = async (rel: string[], content: string) => {
    const file = path.join(await ownFolder(probeDir, ...rel.slice(0, -1)), rel[rel.length - 1]!);
    if ((await readRegular(file)) !== content) await writeWhole(file, content);
  };
  await put(["zephyr", "module.yml"], "build:\n  cmake: .\n  kconfig: Kconfig\n  settings:\n    dts_root: .\n");
  await put(["Kconfig"], PROBE_KCONFIG);
  await put(["dts", "bindings", "deployable,pwm-recorder.yaml"], PWM_BINDING);
  await put(["dts", "bindings", "deployable,sensor.yaml"], SENSOR_BINDING);
  await put(["dts", "bindings", "deployable,uart.yaml"], UART_BINDING);
  await put(["dts", "bindings", "deployable,screen.yaml"], SCREEN_BINDING);
  await put(["dts", "bindings", "deployable,strip.yaml"], STRIP_BINDING);
  await put(["dts", "bindings", "deployable,touch.yaml"], TOUCH_BINDING);
  await put(["dts", "bindings", "vendor-prefixes.txt"], VENDOR_PREFIXES);
  // The host side is built into the simulator itself, beside the firmware (native_sim only).
  await put(["CMakeLists.txt"], "zephyr_library_named(deployable_probe)\nzephyr_library_sources(probe.c)\nzephyr_library_sources_ifdef(CONFIG_SENSOR sensor.c)\nzephyr_library_sources_ifdef(CONFIG_DEPLOYABLE_UART uart.c)\nzephyr_library_sources_ifdef(CONFIG_DEPLOYABLE_SCREEN screen.c)\nzephyr_library_sources_ifdef(CONFIG_DEPLOYABLE_STRIP strip.c)\nzephyr_library_sources_ifdef(CONFIG_DEPLOYABLE_TOUCH touch.c)\nif(TARGET native_simulator)\n  target_sources(native_simulator INTERFACE ${CMAKE_CURRENT_SOURCE_DIR}/probe_host.c ${CMAKE_CURRENT_SOURCE_DIR}/screen_host.c)\nendif()\n");
  await put(["probe_host.c"], PROBE_HOST);
  await put(["screen_host.c"], SCREEN_HOST);
  await put(["screen.c"], SCREEN_SOURCE);
  await put(["strip.c"], STRIP_SOURCE);
  await put(["touch.c"], TOUCH_SOURCE);
  // The pretend screen is Deployable's own: Zephyr's simulated display and touch drivers need the SDL2 library on
  // this computer and open a window, and are left out.
  // 10000 ticks a second, Zephyr's own for a tickless kernel and most real boards': a sleep of N ms then lasts N ms
  // and a tenth, as there, not N + 1. printk goes straight to the console, so that each line is timed when printed:
  // through a deferred log it would be printed, and timed, later.
  await put(["sim.conf"], "CONFIG_GPIO=y\nCONFIG_GPIO_EMUL=y\nCONFIG_ADC=y\nCONFIG_ADC_EMUL=y\nCONFIG_PWM=y\nCONFIG_SYS_CLOCK_TICKS_PER_SEC=10000\nCONFIG_LOG_PRINTK=n\nCONFIG_SDL_DISPLAY=n\nCONFIG_INPUT_SDL_TOUCH=n\n");
  const drawnOn = await screenAsked(dir, p.screen);
  const settings = (await readRegular(path.join(dir, "prj.conf"), 1024 * 1024).catch(() => undefined)) ?? "";
  const code = p.made ? "" : await projectCode(dir), touch = !p.made && usesTouch(code, settings), fingers = touch && followsFingers(code);
  const overlay = `${simOverlay(!p.made)}${p.made?.overlay ?? ""}${screenOverlay(drawnOn.screen, drawnOn.screenLabels, drawnOn.leds, drawnOn.stripLabels, touch)}`;
  await put(["sim.overlay"], overlay);
  await put(["sim-parts.conf"], `${SIM_PARTS_CONF}${touch ? touchConf(fingers) : ""}`);
  // Builds run code and scripts an AI model wrote: they get the environment without its secrets.
  const env = toolEnv({ ...process.env, ZEPHYR_TOOLCHAIN_VARIANT: "host" });
  // An earlier version kept a marker here that, once set by any failed build, left Deployable's pins out for good.
  const stale = await canvasPathForRead(dir, "sim", "own-pins");
  if (stale) await rm(stale, { force: true });
  // A project that describes the simulated board's extra pins itself (its own overlay for native_sim, under a name
  // Zephyr applies to it) is built with its own description: Deployable's would name the same pins twice.
  const boardsDir = path.join(dir, "boards");
  const boardFiles = existsSync(boardsDir) ? readdirSync(boardsDir) : [];
  const describesIt = existsSync(path.join(dir, "app.overlay")) || boardFiles.some((f) => SIM_BOARD_OVERLAYS.includes(f));
  const ignored = boardFiles.filter((f) => /^native_sim.*\.overlay$/.test(f) && !SIM_BOARD_OVERLAYS.includes(f));
  const notes: string[] = [];
  const west = foreignWestNote(dir);
  if (west) notes.push(west);
  // Said every run, since a check on a part the project's file leaves out would otherwise fail with no reason given.
  if (describesIt) {
    const own = [existsSync(path.join(dir, "app.overlay")) ? "app.overlay" : "", ...boardFiles.filter((f) => SIM_BOARD_OVERLAYS.includes(f)).map((f) => `boards/${f}`)].filter(Boolean).join(" and ");
    notes.push(`This project's own ${own} is applied to the simulated board, so Deployable's pretend parts (led1 to led3, sw0, sw1, pwm_led0 to pwm_led3, ain0, ain1) were not added: the run has only the pins that file declares, and a check on any other cannot be decided.\n${NOT_SUPPORTED} (simulated run): other devices declared there for the simulated board (a sensor, a display, a bus). The run records pins, PWM outputs, analogue inputs and printed lines only; what such a device does is not seen or checked.`);
  }
  if (ignored.length) notes.push(`Zephyr does not apply ${ignored.map((f) => `boards/${f}`).join(", ")} to the simulated board (${SIM_BOARD}); it reads boards/${SIM_BOARD_OVERLAYS[0]}.`);
  // Zephyr's build splits even the project's own prj.conf and overlay paths at spaces, so a project whose path has
  // one is built through a link to it whose path has none. The build lands in the same place.
  let src = path.resolve(dir);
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
  // West is started in the Zephyr tree, with every path given in full: started in the project, it would take its
  // commands from any west workspace found in or above the project folder.
  const configure = (pins: boolean, afresh = false) => run("west", ["build", "-p", afresh || boardFilesChanged(src, SIM_BOARD, path.join(src, SIM_BUILD)) ? "always" : "auto", "-b", SIM_BOARD, "-d", path.join(src, SIM_BUILD), src, "--", `-DZEPHYR_EXTRA_MODULES=${probeDir}`, `-DEXTRA_CONF_FILE=${path.join(probeDir, "sim.conf")}${pins ? `;${path.join(probeDir, "sim-parts.conf")}` : ""}`, `-DEXTRA_DTC_OVERLAY_FILE=${pins ? path.join(probeDir, "sim.overlay") : ""}`], { cwd: process.env.ZEPHYR_BASE ?? probeDir, timeoutMs: 10 * 60_000, signal: p.signal, env, onOutput: p.onOutput });
  const build = async () => {
    const base = process.env.ZEPHYR_BASE;
    const began = performance.now();
    let b = await configure(withPins);
    if (b.exitCode !== 0 && base) {
      // A library the code uses that is not on this computer yet (LVGL, a file system) is fetched, and the build made again.
      const asked = async (afresh: boolean) => { const run = await configure(withPins, afresh); return { ok: run.exitCode === 0, run }; };
      const got = await buildWithLibraries({ ok: false, run: b }, () => asked(true), (failed) => librariesLacking(base, failed.run.output, path.join(src, SIM_BUILD)), p.onOutput, p.signal, undefined, began);
      b = got.result.run;
      if (got.fetched.length) notes.push(`The code uses ${got.fetched.join(", ")}, which was fetched for it (once for this computer).`);
      if (got.problem) notes.push(got.problem);
    }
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
  // The cause in plain words comes last, where a reader of a long log ends up (and where a reply that keeps only
  // the end of the report still has it): the compiler's own lines do not explain a setting Zephyr does not know, or
  // a name the simulated board lacks.
  const failed = (b: { output: string; spawnError?: string; timedOut?: boolean }, board?: BoardPins): SignalsResult => {
    const stopped = Boolean(b.spawnError || b.timedOut || p.signal?.aborted);
    // A device the pretend board lacks, a library or a compiler this computer lacks: a limit of the simulated run,
    // said as one, and no fault of the program's.
    // A device whose driver a setting of the program's would build is none: that is said as what went wrong.
    const said = stopped ? undefined : simBuildLimit(b.output);
    const limit = said?.kind === "console" && undriven(process.env.ZEPHYR_BASE, b.output, path.join(src, SIM_BUILD)).length ? undefined : said;
    if (limit) return { ok: false, command, stage: "build", ...(board ? { board } : {}), setup: true, notSupported: true, report: `${notes.length ? `${notes.join("\n")}\n\n` : ""}${simBuildLimitText(limit)}\n\nThe build's own lines (${DATA_NOTE}):\n${shownData(firstBuildErrors(b.output))}` };
    const why = stopped ? "" : (DTS_FAILED.test(b.output) && shieldInTheWay(b.output)) || whyNotBuilt(b.output, undefined, path.join(src, SIM_BUILD));
    return {
      ok: false, command, stage: "build", ...(board ? { board } : {}), ...(stopped ? { setup: true } : {}),
      report: `${notes.length ? `${notes.join("\n")}\n\n` : ""}${
        b.spawnError ? `The build for the simulated board could not be started: ${b.spawnError}. This is not a fault in the program: Zephyr's west tool is not where this process looks for it (ZEPHYR_BASE is ${process.env.ZEPHYR_BASE ?? "not set"}).`
        : b.timedOut ? "The build for the simulated board did not finish within 10 minutes, so it was stopped. Nothing in the program was judged."
        : p.signal?.aborted ? "The build for the simulated board was stopped before it ended, so nothing was judged."
        : "The project did not build for the simulated board."}${b.output.trim() ? `\n\nBUILD OUTPUT (${DATA_NOTE}):\n${shownData(endOf(b.output, 6000))}` : ""}${why ? `\n\nWHAT WENT WRONG, in plain words:\n${why}` : ""}`,
    };
  };
  // The first build has no inputs: it produces the board description that names them.
  // The board description is read as a plain file of the build folder, never through a link left there.
  const readDts = async () => { const f = await canvasPathForRead(dir, "sim-build", "zephyr", "zephyr.dts"); return f ? readRegular(f) : undefined; };
  let dts = await readDts();
  if (!existsSync(path.join(probeDir, "probe.c")) || dts === undefined) await put(["probe.c"], probeSource([]));
  // The sensors' and the console's sources are there for every build, with nothing scripted until the inputs are known.
  for (const [file, empty] of [["sensor.c", sensorSource([])], ["uart.c", uartSource([])]] as const) if (!existsSync(path.join(probeDir, file)) || dts === undefined) await put([file], empty);
  if (dts === undefined) {
    const b = await build();
    dts = b.exitCode === 0 ? await readDts() : undefined;
    if (dts === undefined) return failed(b);
  }
  let board = pinsOfDts(dts);
  let played: Played = { steps: [], sensors: [], typed: [], script: [] };
  // The board description read before this build can be an earlier one's (an overlay edited since): when the
  // build changes it, the inputs are worked out again from the new one and the program built once more.
  for (let tries = 0; ; tries++) {
    const s = stimuliFor(board, dts, p.inputs ?? []);
    // An input this project's simulated board cannot be given at all is a limit of the run, said as one.
    if ("problem" in s) return { ok: false, command, board, stage: "inputs", report: s.problem, ...(s.problem.startsWith(NOT_SUPPORTED) ? { setup: true, notSupported: true } : {}) };
    await put(["probe.c"], probeSource(s.steps));
    await put(["sensor.c"], sensorSource(s.sensors));
    await put(["uart.c"], uartSource(s.typed));
    played = s;
    const b = await build();
    if (b.exitCode !== 0) return failed(b, board);
    const fresh = await readDts();
    if (fresh === undefined) return failed(b, board);
    if (fresh === dts || JSON.stringify(pinsOfDts(fresh)) === JSON.stringify(board) || tries > 0) { dts = fresh; board = pinsOfDts(fresh); break; }
    dts = fresh;
    board = pinsOfDts(fresh);
  }
  const exe = path.join(dir, SIM_BUILD, "zephyr", "zephyr.exe");
  // What the recorder wrote, with what the run's own script gave the sensors (the part of it inside the run).
  const readRun = (events: string, printed: string): SignalRun => {
    const r = parseRun(`${events}\n${printed}`, board, p.seconds, rest, played.typed.map((t) => t.text));
    const given = played.script.filter((e) => e.ms < p.seconds * 1000);
    return given.length ? { ...r, sensors: given } : r;
  };
  // The recorder writes the pin changes and the printed lines to files, whole: a run is never judged by a part
  // of it as if that were all of it. A third file holds the simulated time as it passes.
  const eventsFile = path.join(probeDir, "events.txt");
  const printedFile = path.join(probeDir, "printed.txt");
  const clockFile = path.join(probeDir, "clock.txt");
  const screenFile = path.join(probeDir, "screen.bin");
  const clear = () => Promise.all([eventsFile, printedFile, clockFile, screenFile].map((f) => rm(f, { force: true })));
  await clear();
  let rest = "";
  let restChars = 0;
  // Simulated time passes only while the program sleeps or waits. One that loops without doing either (polling the
  // clock or a flag) stays at one instant however long it is given, so a run whose simulated time has stood still
  // for some seconds of real time is stopped there, and told apart from one that is slow but moving.
  const stop = new AbortController();
  const onAbort = () => stop.abort();
  p.signal?.addEventListener("abort", onAbort, { once: true });
  if (p.signal?.aborted) stop.abort();
  const simTime = async () => { const t = await readRegular(clockFile, 64); return t && /^\d+\s*$/.test(t) ? Number(t) / 1000 : undefined; };
  let stalledAt: number | undefined;
  let lastMs: number | undefined;
  let lastMoved = Date.now();
  const started = Date.now();
  const watch = setInterval(() => {
    void simTime().then((now) => {
      if (now !== undefined && now !== lastMs) { lastMs = now; lastMoved = Date.now(); return; }
      // Before the clock's first mark the program is still starting (or the recorder is not in it): the start counts.
      if (Date.now() - (now === undefined ? started : lastMoved) >= STALL_MS && stalledAt === undefined && !stop.signal.aborted) { stalledAt = now ?? 0; stop.abort(); }
    });
  }, 500);
  const r = await run(exe, ["-no-rt", `-stop_at=${p.seconds}`, `-deployable_events=${eventsFile}`, `-deployable_console=${printedFile}`, `-deployable_clock=${clockFile}`, `-deployable_screen=${screenFile}`], {
    cwd: dir, timeoutMs: RUN_LIMIT_MS, signal: stop.signal,
    onOutput: (chunk) => { restChars += chunk.length; if (restChars <= REST_LIMIT_CHARS) rest += chunk; },
  }).finally(() => { clearInterval(watch); p.signal?.removeEventListener("abort", onAbort); });
  if (r.spawnError) { await clear(); return { ok: false, command, board, stage: "run", report: `The simulated program could not be started: ${r.spawnError}` }; }
  const reached = await simTime();
  const [events, printed] = await Promise.all([readRegular(eventsFile, RECORD_LIMIT_BYTES + 1024), readRegular(printedFile, RECORD_LIMIT_BYTES + 1024)]);
  const drawn = parseScreen((await readRegularBytes(screenFile, SCREEN_LIMIT_BYTES + 1024 * 1024)) ?? Buffer.alloc(0), p.seconds);
  // Once read they are not needed: up to RECORD_LIMIT_BYTES each, they would stay behind in the project (or, for a
  // path with a space, under ~/.deployable/probe) after every run.
  await clear();
  if (stalledAt !== undefined || r.timedOut) {
    // What the program did before it was stopped is shown, not judged.
    const sofar = events !== undefined && printed !== undefined ? readRun(events, printed) : undefined;
    const did = sofar && (sofar.pins.length || sofar.lines.length || (sofar.pwm ?? []).length)
      ? `\n\nWhat it did before it was stopped (shown, not judged):\n${runText({ ...sofar, names: board.pins.map((x) => x.name) }, 40)}`
      : "\n\nIt printed nothing and changed no pin before it was stopped.";
    if (stalledAt !== undefined) {
      const at = Math.max(stalledAt, maxOf([...(sofar?.pins ?? []), ...(sofar?.lines ?? []).filter((l) => l.ms !== undefined)].map((e) => e.ms!), 0));
      return { ok: false, command, board, stage: "run", ...(sofar ? { run: sofar } : {}), report: `${notes.length ? `${notes.join("\n")}\n\n` : ""}The program built, but its simulated run hung: simulated time stopped advancing at ${fmt(at)} ms and stood there for ${Math.round(STALL_MS / 1000)} s of real time, so the run was stopped and nothing was judged. Running for fewer seconds, or again, will not help.\nWhy: on the simulated board, time moves only while the program sleeps or waits (k_sleep, k_msleep, a k_timer, a k_sem_take or k_poll with a timeout). Somewhere after ${fmt(at)} ms the program loops without doing either: it polls k_uptime_get() or a flag, or spins in a while loop waiting for a time or a condition. On a real board such a loop also keeps the processor fully busy and starves lower-priority threads.\nWhat to change: sleep until the next deadline instead of polling for it (k_sleep(K_TIMEOUT_ABS_MS(next)), or k_msleep), and wait for a condition with a semaphore or k_poll, not a loop.${did}` };
    }
    return { ok: false, command, board, stage: "run", ...(sofar ? { run: sofar } : {}), report: `${notes.length ? `${notes.join("\n")}\n\n` : ""}The program built, but its simulated run was too slow to finish: after a minute of real time it had reached ${reached !== undefined ? `${fmt(reached)} ms` : "an unknown point"} of its ${p.seconds} s, so it was stopped and nothing was judged. Simulated time was still advancing, so the program is not stuck: it does a great deal between its sleeps (very many pin changes or printed lines, or long calculations). Run for fewer seconds, or have it print or toggle less often.${did}` };
  }
  if (p.signal?.aborted) return { ok: false, command, board, stage: "run", setup: true, report: "The simulated run was stopped before its end, so it was not judged." };
  if (events === undefined || printed === undefined) return { ok: false, command, board, stage: "run", report: `The simulated program ended without starting its recorder (exit code ${r.exitCode}), so there is nothing to judge.\n\nThe simulator's own output (${DATA_NOTE}):\n${shownData(tail(r.output, 4000))}` };
  if (/^@full$/m.test(events) || /^@full$/m.test(printed) || restChars > REST_LIMIT_CHARS) {
    const mb = Math.round(RECORD_LIMIT_BYTES / (1024 * 1024));
    return { ok: false, command, board, stage: "run", report: `In ${p.seconds} s the program changed its pins or printed more than the recorder keeps (${mb} MB of pin changes, ${mb} MB of printed lines, ${Math.round(REST_LIMIT_CHARS / (1024 * 1024))} MB of other output), so the run was not judged: a part of a run judged as the whole could pass what fails. Run for fewer seconds, or print less often.` };
  }
  const screens = drawn.map(screenRun).filter((s): s is ScreenRun => Boolean(s));
  const sim: SignalRun = { ...readRun(events, printed), names: board.pins.map((x) => x.name), ...(screens.length ? { screens } : {}) };
  if (screens.some((s) => s.name === "display") && (drawnOn.screen === SCREEN_DEFAULT || drawnOn.screen === SCREEN_LVGL)) notes.push(`The pretend screen's size is ${drawnOn.screen.from}. Where the person's screen is another, give verify its size (screen: { width, height, colour }).`);
  if (screens.some((s) => s.name === "strip") && !drawnOn.stripFrom) notes.push(`The pretend LED strip has ${STRIP_DEFAULT} LEDs, Deployable's own choice, as the project's files give no chain-length. Where the person's has more or fewer, give verify the number (screen: { leds }).`);
  const words = `${notes.length ? `${notes.join("\n")}\n\n` : ""}${runText(sim)}`;
  // The simulator says "Stopped at" when the run reaches its end. A program that crashed, hit a fatal error or
  // exited ended early: what it did up to then is shown, but not judged, as checks on a program that died part way
  // could pass what fails (a LED that is off because nothing runs any more).
  if (!/^@t \d+ Stopped at /m.test(printed) || r.exitCode !== 0) {
    const lastMs = maxOf([...sim.pins, ...sim.inputs.filter((i) => i.ms > 0), ...sim.lines.filter((l) => l.ms !== undefined)].map((e) => e.ms!), 0);
    const how = r.exitCode === null ? "it was stopped by a signal (a crash, such as a bad pointer)" : r.exitCode !== 0 ? `it exited with code ${r.exitCode} (a fatal error, an assertion or an exit)` : "it exited";
    const said = sim.lines.slice(-8).map((l) => `${l.ms !== undefined ? `${fmt(l.ms)} ms  ` : ""}${lineText(l)}`).join("\n");
    const other = tail(r.output.trim(), 1500);
    return { ok: false, command, board, run: sim, stage: "run", report: `The simulated program ended before the run's ${p.seconds} s, at about ${fmt(lastMs)} ms: ${how}. A run that ended early is not judged.${said ? `\n\nIts last printed lines (${DATA_NOTE}):\n${shownData(said)}` : ""}${other ? `\n\nThe simulator's own output (${DATA_NOTE}):\n${shownData(other)}` : ""}\n\n${words}` };
  }
  return { ok: true, command, board, run: sim, report: words, ...(screens.length ? { drawn } : {}), live: { app: dir, ...(withPins ? { overlay, ...(touch ? { touch: fingers ? "fingers" as const : "finger" as const } : {}) } : {}), board, played, seconds: p.seconds, ...(p.made ? { made: p.made } : {}) } };
}

/** The project's own sources as one text, to see what it uses. */
export async function projectCode(dir: string): Promise<string> {
  let out = "";
  const walk = async (at: string, deep: number): Promise<void> => {
    for (const e of await readdir(at, { withFileTypes: true }).catch(() => [])) {
      if (out.length > 2_000_000) return;
      if (e.isDirectory() && deep < 4 && !/^(?:\.|build|node_modules|boards$)/.test(e.name)) await walk(path.join(at, e.name), deep + 1);
      else if (e.isFile() && /\.(?:c|cc|cpp|h|hpp|ino|conf)$/i.test(e.name)) out += `${await readRegular(path.join(at, e.name), 1024 * 1024).catch(() => "")}\n`;
    }
  };
  await walk(dir, 0);
  return out;
}

/**
 * The screen and strip a run pretends to have: the size the call gives, else the one the project's own devicetree
 * files describe (its overlays for the person's board, then the board's own description as last built), else that of the
 * display shield it names, as Zephyr describes it, else a small OLED (a colour screen for LVGL in colour). A program written for the person's part is then drawn at that part's size, in its pixel format.
 */
async function screenAsked(dir: string, asked: RunAsk["screen"]): Promise<{ screen: ScreenSpec; screenLabels: string[]; leds: number; stripFrom?: string; stripLabels: string[] }> {
  const boards = path.join(dir, "boards");
  const names = (existsSync(boards) ? readdirSync(boards).filter((f) => f.endsWith(".overlay") && !/^native_/.test(f)).sort().slice(0, 40) : []).map((f) => ["boards", f]);
  const files: { name: string; text: string }[] = [];
  for (const rel of [...names, ["build", "zephyr", "zephyr.dts"]]) {
    const f = await canvasFreeFile(dir, rel);
    const text = f ? await readRegular(f, 4 * 1024 * 1024) : undefined;
    if (text) files.push({ name: rel.length > 2 ? "the board's own description" : rel.join("/"), text });
  }
  const own = async (name: string) => { const f = await canvasFreeFile(dir, [name]); return (f ? await readRegular(f, 1024 * 1024) : undefined) ?? ""; };
  if (!partsDrawnOn(files).screen && process.env.ZEPHYR_BASE) {
    for (const shield of shieldsNamed(await own("CMakeLists.txt"))) {
      const text = await readRegular(path.join(process.env.ZEPHYR_BASE, "boards", "shields", shield, `${shield}.overlay`), 1024 * 1024);
      if (text) files.push({ name: `Zephyr's description of the shield ${shield}`, text });
    }
  }
  const said = partsDrawnOn(files);
  const base = said.screen ?? (lvglInColour(await own("prj.conf")) ? SCREEN_LVGL : SCREEN_DEFAULT);
  const screen: ScreenSpec = asked?.width || asked?.height || asked?.colour !== undefined
    ? { ...base, width: asked.width ?? base.width, height: asked.height ?? base.height, mono: asked.colour === undefined ? base.mono : !asked.colour, from: "the size given in the call" }
    : base;
  // One colour is packed eight rows to a byte: a height that is no multiple of 8 cannot be.
  const whole = screen.mono && screen.height % 8 ? { ...screen, height: Math.ceil(screen.height / 8) * 8 } : screen;
  return { screen: whole, screenLabels: said.screenLabels, leds: asked?.leds ?? said.strip?.length ?? STRIP_DEFAULT, ...(asked?.leds || said.strip ? { stripFrom: said.strip?.from ?? "the call" } : {}), stripLabels: said.stripLabels };
}

/** A file of the project by its parts, when it is a real file inside it and not reached through a link. */
async function canvasFreeFile(dir: string, rel: string[]): Promise<string | undefined> {
  let cur = path.resolve(dir);
  for (const part of rel) { cur = path.join(cur, part); if ((await lstat(cur).catch(() => undefined))?.isSymbolicLink() !== false) return undefined; }
  return cur;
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
