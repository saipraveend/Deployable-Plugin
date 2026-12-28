// The live board: the person's program, running in a web page, answering what they do to it.
//
// The project's own source is compiled a second time, for a small RISC-V processor a page can run (server/live/cpu.c),
// with the pretend parts of the simulated run: the same pins, sensors, screen and console, by the same names. What the
// program does to them is reported in the simulated run's own format, so the two can be compared, and are: after each
// build the live board is given the inputs of the measured run, and the page says whether it did the same.
// It is no model of the person's chip. What decides a requirement stays the simulated run.
import { existsSync, readdirSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { Worker } from "node:worker_threads";
import { boardFilesChanged, liveToolchain } from "./build.js";
import { run, toolEnv } from "./exec.js";
import { LIVE_CPU } from "./livecpu.js";
import { canvasPathForRead, readRegular, writeWhole } from "./safefs.js";
import { SCREEN_BINDING, SCREEN_SOURCE, STRIP_BINDING, STRIP_SOURCE, TOUCH_BINDING, TOUCH_SOURCE, touchConf, parseScreen, screenRun, type ScreenRun } from "./screen.js";
import { PROBE_KCONFIG, PWM_BINDING, SENSOR_BINDING, UART_BINDING, VENDOR_PREFIXES, parseRun, probePlace, probeSource, sensorSource, uartSource, type BoardPins, type Played, type SignalRun } from "./signals.js";
import { toSketchNames, type MadeSketch } from "./sketch.js";

/** The board Zephyr builds the live program for: Deployable's own, named so that a project's test for native_sim holds for it too. */
export const LIVE_BOARD = "native_sim_live";
/** A board of Zephyr's with the same processor, by which its compiler is found and installed. */
const LIVE_BUILD = "live-build";
/** Where the program is loaded, and how large it may be. */
const RAM = 0x80000000, CODE_LIMIT = 4 * 1024 * 1024;

/** The board's description: the simulated board's parts that are not the host computer's, on the page's processor. */
const BOARD_DTS = `/* Written by Deployable: the live board, with the parts of Zephyr's native_sim. */
/dts-v1/;
#include <qemu/virt-riscv32.dtsi>
#include <qemu/virt-riscv-plic.dtsi>
#include <mem.h>
#include <zephyr/dt-bindings/gpio/gpio.h>
#include <zephyr/dt-bindings/i2c/i2c.h>
/ {
	model = "Deployable live board";
	chosen {
		zephyr,sram = &ram0;
		zephyr,console = &uart0;
		zephyr,shell-uart = &uart0;
		zephyr,entropy = &rng;
		zephyr,flash-controller = &flashcontroller0;
	};
	aliases { led0 = &led0; eeprom-0 = &eeprom0; i2c-0 = &i2c0; spi-0 = &spi0; rtc = &rtc; };
	cpus { cpu@0 { riscv,isa-extensions = "i", "m", "a", "f", "c", "zicsr", "zifencei"; }; };
	leds: leds { compatible = "gpio-leds"; led0: led_0 { gpios = <&gpio0 0 GPIO_ACTIVE_HIGH>; label = "Green LED"; }; };
	gpio0: gpio_emul { status = "okay"; compatible = "zephyr,gpio-emul"; rising-edge; falling-edge; high-level; low-level; gpio-controller; #gpio-cells = <2>; };
	adc0: adc { compatible = "zephyr,adc-emul"; nchannels = <2>; #io-channel-cells = <1>; status = "okay"; };
	rng: rng { compatible = "deployable,live-rng"; status = "okay"; };
	rtc: rtc { status = "okay"; compatible = "zephyr,rtc-emul"; alarms-count = <2>; };
	uart1: uart_1 { status = "disabled"; compatible = "deployable,uart"; };
	eeprom0: eeprom { status = "okay"; compatible = "zephyr,sim-eeprom"; size = <DT_SIZE_K(32)>; };
	i2c0: i2c@100 { status = "okay"; compatible = "zephyr,i2c-emul-controller"; clock-frequency = <I2C_BITRATE_STANDARD>; #address-cells = <1>; #size-cells = <0>; #forward-cells = <1>; reg = <0x100 4>; };
	spi0: spi@200 { status = "okay"; compatible = "zephyr,spi-emul-controller"; clock-frequency = <50000000>; #address-cells = <1>; #size-cells = <0>; reg = <0x200 4>; };
	flashcontroller0: flash-controller@0 {
		compatible = "zephyr,sim-flash"; reg = <0x00000000 DT_SIZE_K(2048)>; ranges; #address-cells = <1>; #size-cells = <1>; erase-value = <0xff>;
		flash0: flash@0 {
			status = "okay"; compatible = "soc-nv-flash"; erase-block-size = <4096>; write-block-size = <1>; reg = <0x00000000 DT_SIZE_K(2048)>; ranges = <0x0 0x0 DT_SIZE_K(2048)>; #address-cells = <1>; #size-cells = <1>;
			partitions { ranges; #address-cells = <1>; #size-cells = <1>; storage_partition: partition@fc000 { compatible = "zephyr,mapped-partition"; label = "storage"; reg = <0x000fc000 0x00004000>; }; };
		};
	};
};
&ram0 { reg = <0x80000000 0xff0000>; };
&uart0 { current-speed = <115200>; status = "okay"; };
`;

/** The firmware's side of the live board's one device (LIVE in cpu.c): each register is a word. */
const LIVE_SOURCE = `/* Written by Deployable. Joins the pretend parts to the page the live board runs in. Not part of the firmware. */
#include <stdint.h>
#include <zephyr/kernel.h>
#include <zephyr/init.h>
#include <zephyr/device.h>
#include <zephyr/irq.h>
#include <zephyr/drivers/adc/adc_emul.h>
#include <zephyr/drivers/entropy.h>
#define REG(i) (*(volatile uint32_t *)(0x50000000u + 4 * (i)))
#define MTIME(i) (*(volatile uint32_t *)(0x0200bff8u + 4 * (i)))

static uint64_t ticks(void)
{
	uint32_t hi, lo;
	do { hi = MTIME(1); lo = MTIME(0); } while (hi != MTIME(1));
	return ((uint64_t)hi << 32) | lo;
}
uint64_t nsi_hws_get_time(void) { return ticks() / 10; }

/* Waiting out a time asleep, not in a loop: the page's computer has better things to do. */
void arch_busy_wait(uint32_t us)
{
	uint64_t end = ticks() + (uint64_t)us * 10;
	while (ticks() < end) { REG(20) = (uint32_t)end; REG(21) = (uint32_t)(end >> 32); __asm__ volatile("wfi"); }
}

void deployable_probe_event(const char *text) { REG(0) = (uint32_t)text; }
void deployable_probe_char(char c) { REG(1) = (uint8_t)c; }
void deployable_screen_start(int part, int w, int h) { REG(3) = ((uint32_t)part << 31) | w; REG(4) = h; }
void deployable_screen_on(int part, int on) { REG(5) = (part << 1) | (on != 0); }
void deployable_screen_px(int part, int x, int y, uint8_t r, uint8_t g, uint8_t b) { REG(6) = (y << 16) | x; REG(7) = ((uint32_t)part << 24) | (r << 16) | (g << 8) | b; }
void deployable_live_block(int x, int y, int w, int h, int pitch, int format, const void *pixels)
{
	unsigned int key = irq_lock();
	REG(8) = (uint32_t)pixels; REG(9) = x; REG(10) = y; REG(11) = w; REG(12) = h; REG(13) = pitch; REG(14) = format;
	irq_unlock(key);
}
int64_t deployable_live_sensor(const char *dev, const char *channel)
{
	unsigned int key = irq_lock();
	REG(16) = (uint32_t)dev; REG(17) = (uint32_t)channel;
	int64_t v = (int64_t)(((uint64_t)REG(19) << 32) | REG(18));
	irq_unlock(key);
	return v;
}

#define DT_DRV_COMPAT deployable_live_rng
static int rnd(const struct device *dev, uint8_t *to, uint16_t n) { while (n--) *to++ = REG(28); return 0; }
static int rnd_isr(const struct device *dev, uint8_t *to, uint16_t n, uint32_t flags) { rnd(dev, to, n); return n; }
#if defined(CONFIG_ENTROPY_GENERATOR)
static DEVICE_API(entropy, rnd_api) = { .get_entropy = rnd, .get_entropy_isr = rnd_isr };
DEVICE_DT_INST_DEFINE(0, NULL, NULL, NULL, NULL, PRE_KERNEL_1, CONFIG_ENTROPY_INIT_PRIORITY, &rnd_api);
#endif

#if defined(CONFIG_ADC_EMUL)
static int volts(const struct device *dev, unsigned int chan, void *data, uint32_t *mv) { *mv = REG(32 + (chan & 15)); return 0; }
#endif

/* What the person does arrives as an interrupt: a pin's level, a typed character, or a touch. */
extern void deployable_live_pin(int port, int pin, int level);
#ifdef CONFIG_DEPLOYABLE_TOUCH
extern void deployable_touch(int finger, int x, int y, int down);
#endif
#ifdef CONFIG_DEPLOYABLE_UART
extern void deployable_live_typed(char c);
#endif
static void arrived(const void *arg)
{
	uint32_t kind;
	while ((kind = REG(24)) != 0) {
		int a = REG(25), b = REG(26);
		REG(27) = 1;
		if (kind == 1) deployable_live_pin(a >> 8, a & 255, b);
#ifdef CONFIG_DEPLOYABLE_UART
		if (kind == 2) deployable_live_typed(b);
#endif
#ifdef CONFIG_DEPLOYABLE_TOUCH
		if (kind == 3) deployable_touch(b >> 1, a >> 16, a & 0xffff, b & 1);
#endif
	}
}
static int live_start(void)
{
#if defined(CONFIG_ADC_EMUL) && DT_NODE_HAS_STATUS_OKAY(DT_NODELABEL(adc0))
	const struct device *adc = DEVICE_DT_GET(DT_NODELABEL(adc0));
	for (int i = 0; i < DT_PROP(DT_NODELABEL(adc0), nchannels) && i < 16; i++) adc_emul_value_func_set(adc, i, volts, NULL);
#endif
	/* Source 20 of the platform's interrupt controller, as Zephyr numbers an interrupt behind another (level 2, line 11). */
	IRQ_CONNECT(((20 + 1) << CONFIG_1ST_LEVEL_INTERRUPT_BITS) | 11, 1, arrived, NULL, 0);
	irq_enable(((20 + 1) << CONFIG_1ST_LEVEL_INTERRUPT_BITS) | 11);
	return 0;
}
SYS_INIT(live_start, APPLICATION, 1);
`;

const LIVE_CONF = `CONFIG_GPIO=y
CONFIG_GPIO_EMUL=y
CONFIG_ADC=y
CONFIG_ADC_EMUL=y
CONFIG_PWM=y
CONFIG_SENSOR=y
CONFIG_SERIAL=y
CONFIG_SYS_CLOCK_TICKS_PER_SEC=10000
CONFIG_LOG_PRINTK=n
CONFIG_SDL_DISPLAY=n
CONFIG_INPUT_SDL_TOUCH=n
CONFIG_FPU=y
CONFIG_FPU_SHARING=y
CONFIG_BUILD_OUTPUT_BIN=y
CONFIG_ENTROPY_GENERATOR=y
`;

/** Deployable's module for the live build: the board, the pretend parts and what joins them to the page. */
export function liveFiles(touch?: "finger" | "fingers"): [string[], string][] {
  const board = ["boards", "deployable", LIVE_BOARD];
  return [
    [["zephyr", "module.yml"], "build:\n  cmake: .\n  kconfig: Kconfig\n  settings:\n    dts_root: .\n    board_root: .\n"],
    [["Kconfig"], `${PROBE_KCONFIG}
config DEPLOYABLE_LIVE_RNG
	bool "The browser's random numbers"
	default y
	depends on ENTROPY_GENERATOR
	select ENTROPY_HAS_DRIVER
`],
    [["CMakeLists.txt"], "zephyr_library_named(deployable_live)\nzephyr_library_compile_definitions(DEPLOYABLE_LIVE=1)\nzephyr_library_include_directories(.)\nzephyr_library_sources(live.c probe.c)\nzephyr_library_sources_ifdef(CONFIG_SENSOR sensor.c)\nzephyr_library_sources_ifdef(CONFIG_DEPLOYABLE_UART uart.c)\nzephyr_library_sources_ifdef(CONFIG_DEPLOYABLE_SCREEN screen.c)\nzephyr_library_sources_ifdef(CONFIG_DEPLOYABLE_STRIP strip.c)\nzephyr_library_sources_ifdef(CONFIG_DEPLOYABLE_TOUCH touch.c)\n"],
    [[...board, "board.yml"], `board:\n  name: ${LIVE_BOARD}\n  full_name: Deployable live board\n  vendor: deployable\n  socs:\n    - name: qemu_virt_riscv32\n`],
    [[...board, `Kconfig.${LIVE_BOARD}`], "config BOARD_NATIVE_SIM_LIVE\n\tselect SOC_QEMU_VIRT_RISCV32\n"],
    [[...board, "Kconfig"], "config BOARD_NATIVE_SIM_LIVE\n\tselect ARCH_HAS_CUSTOM_BUSY_WAIT\n"],
    [[...board, `${LIVE_BOARD}_defconfig`], "CONFIG_CONSOLE=y\nCONFIG_SERIAL=y\nCONFIG_UART_CONSOLE=y\nCONFIG_STACK_SENTINEL=y\nCONFIG_XIP=n\n"],
    [[...board, `${LIVE_BOARD}.dts`], BOARD_DTS],
    [["dts", "bindings", "deployable,live-rng.yaml"], "description: The live board's source of random numbers, which is the browser's.\ncompatible: \"deployable,live-rng\"\ninclude: base.yaml\n"],
    [["dts", "bindings", "deployable,pwm-recorder.yaml"], PWM_BINDING],
    [["dts", "bindings", "deployable,sensor.yaml"], SENSOR_BINDING],
    [["dts", "bindings", "deployable,uart.yaml"], UART_BINDING],
    [["dts", "bindings", "deployable,screen.yaml"], SCREEN_BINDING],
    [["dts", "bindings", "deployable,strip.yaml"], STRIP_BINDING],
    [["dts", "bindings", "deployable,touch.yaml"], TOUCH_BINDING],
    [["dts", "bindings", "vendor-prefixes.txt"], VENDOR_PREFIXES],
    [["nsi_hw_scheduler.h"], "#pragma once\n#include <stdint.h>\nuint64_t nsi_hws_get_time(void);\n"],
    [["live.c"], LIVE_SOURCE],
    [["probe.c"], probeSource([])],
    [["sensor.c"], sensorSource([])],
    [["uart.c"], uartSource([])],
    [["screen.c"], SCREEN_SOURCE],
    [["strip.c"], STRIP_SOURCE],
    [["touch.c"], TOUCH_SOURCE],
    [["live.conf"], `${LIVE_CONF}${touch ? touchConf(touch === "fingers") : ""}`],
  ];
}

/** What the live board needs of the simulated run it follows. `overlay`: the pretend parts that run was given; none where the project describes them itself. */
export interface LiveAsk { app: string; overlay?: string; /** The program listens to a touch panel: to one finger, or to several. */ touch?: "finger" | "fingers"; board: BoardPins; played: Played; seconds: number; made?: MadeSketch }

/**
 * Builds the program for the live board. A string is why there is none, in words for the reader: that is never a
 * fault said of the program, as the simulated run has already built and run it.
 */
export async function buildLive(a: LiveAsk, onOutput?: (chunk: string) => void, signal?: AbortSignal): Promise<Buffer | string> {
  const compiler = await liveToolchain(onOutput, signal);
  if (typeof compiler === "string") return compiler;
  const place = await probePlace(a.app);
  if (!place) return "no folder for its files could be written";
  const at = path.join(place.dir, "live");
  for (const [rel, text] of [...liveFiles(a.touch), [["sim.overlay"], a.overlay ?? ""] as [string[], string]]) {
    const f = path.join(at, ...rel);
    await mkdir(path.dirname(f), { recursive: true });
    if ((await readRegular(f).catch(() => undefined)) !== text) await writeWhole(f, text);
  }
  const src = path.resolve(a.app), out = path.join(src, ".deployable", LIVE_BUILD);
  // What the project has for the simulated board under Zephyr's names for it counts here too.
  const own = (ext: string) => { const d = path.join(src, "boards"); return existsSync(d) ? readdirSync(d).filter((f) => new RegExp(`^native_sim(?:_native)?(?:_64)?\\.${ext}$`).test(f)).map((f) => path.join(d, f)) : []; };
  if (/[\s;]/.test(`${src}${at}`)) return "the project's path has a space in it";
  const r = await run("west", ["build", "-p", boardFilesChanged(src, LIVE_BOARD, out) ? "always" : "auto", "-b", LIVE_BOARD, "-d", out, src, "--", `-DZEPHYR_EXTRA_MODULES=${at}`, `-DEXTRA_CONF_FILE=${[...own("conf"), path.join(at, "live.conf")].join(";")}`, `-DEXTRA_DTC_OVERLAY_FILE=${[...own("overlay"), path.join(at, "sim.overlay")].join(";")}`], {
    cwd: process.env.ZEPHYR_BASE ?? at, timeoutMs: 10 * 60_000, signal, env: toolEnv({ ...process.env, ...compiler }), onOutput,
  });
  if (r.exitCode !== 0) {
    const why = r.output.split("\n").find((l) => /\berror\b[:\s]|undefined reference|overflowed by|devicetree error/i.test(l))?.replace(/^.*?((?:fatal )?error:|undefined reference|region `|devicetree error)/i, "$1").trim().slice(0, 200);
    return `the program did not build for its processor${why ? ` (${why})` : ""}`;
  }
  const bin = await canvasPathForRead(a.app, LIVE_BUILD, "zephyr", "zephyr.bin");
  const image = bin ? await readFile(bin).catch(() => undefined) : undefined;
  if (!image?.length) return "its build left no program";
  return image.length > CODE_LIMIT ? `the program is too large for a page (${Math.round(image.length / 1024 / 1024)} MB)` : image;
}

/**
 * The machine around the processor, in the browser and in Node alike. `on` holds what the board does (event, char, size,
 * block, dot, lit, stop) and what it asks (mv, sensor, random). A pin is named by its port as the program's devicetree
 * names it; what is done to one before the program has said its ports waits until it has.
 */
export const LIVE_MACHINE_JS = String.raw`
async function liveMachine(wasm, image, on) {
  let mem, cpu;
  const ports = new Map(), early = [];
  const text = (p) => { const b = new Uint8Array(mem.buffer, p, 200), n = b.indexOf(0); return String.fromCharCode(...b.subarray(0, n < 0 ? 200 : n)); };
  /* A block of the screen as red, green, blue, opaque: the pixel formats of Zephyr's display API. */
  const five = new Uint32Array(65536);
  for (let c = 0; c < 65536; c++) { const r = c >> 11, g = (c >> 5) & 63, b = c & 31; five[c] = ((255 << 24) | (((b << 3) | (b >> 2)) << 16) | (((g << 2) | (g >> 4)) << 8) | ((r << 3) | (r >> 2))) >>> 0; }
  const block = (p, x, y, w, h, pitch, format) => {
    const out = new Uint32Array(w * h), b = new Uint8Array(mem.buffer, p);
    let k = 0;
    if (format === 2 || format === 4) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) out[k++] = ((b[(j >> 3) * w + i] >> (j & 7)) & 1) === (format === 2 ? 1 : 0) ? 0xffffffff : 0xff000000; }
    else if (format === 16 || format === 32) { for (let j = 0; j < h; j++) for (let i = 0, q = 2 * j * pitch; i < w; i++, q += 2) out[k++] = five[format === 16 ? b[q] | (b[q + 1] << 8) : b[q + 1] | (b[q] << 8)]; }
    else { const n = format === 1 ? 3 : 4; for (let j = 0; j < h; j++) for (let i = 0, q = n * j * pitch; i < w; i++, q += n) out[k++] = (0xff000000 | (b[q] << 16) | (b[q + 1] << 8) | b[q + 2]) >>> 0; }
    on.block(out, x, y, w, h);
  };
  const pin = (device, n, level) => { const port = ports.get(device); if (port === undefined) early.push([device, n, level]); else cpu.post(1, (port << 8) | n, level ? 1 : 0); };
  const event = (p) => {
    const t = text(p), port = /^@port (\d+) (\S+)/.exec(t);
    if (!port) { on.event(t); return; }
    ports.set(port[2], +port[1]);
    for (const e of early.splice(0)) pin(...e);
  };
  const env = { event, putc: (c) => on.char(c), size: (part, w, h) => on.size(part, w, h), draw: block, px: (part, x, y, rgb) => on.dot(part, x, y, rgb), lit: (part, lit) => on.lit(part, lit),
    mv: (ch) => on.mv(ch) | 0, sensor: (d, c) => Math.round(on.sensor(text(d), text(c)) * 1e6), rnd: () => on.random(), stop: (why, pc) => on.stop(why, pc >>> 0) };
  cpu = (await WebAssembly.instantiate(wasm, { env })).instance.exports;
  mem = cpu.memory;
  new Uint8Array(mem.buffer, cpu.ram_ptr()).set(image);
  cpu.reset(0x80000000);
  return { pin, touch: (finger, x, y, down) => cpu.post(3, (x << 16) | y, (finger << 1) | (down ? 1 : 0)), type: (s) => { for (const c of new TextEncoder().encode(s)) cpu.post(2, 0, c); }, run: (us, budget) => cpu.run(us, budget), clock: (us) => cpu.clock(us), now: () => cpu.time_us() };
}
`;

/** Plays a run's inputs into the live board as fast as this computer can, and records it as the simulator's recorder would. */
const PLAY_JS = String.raw`
const { parentPort, workerData: d } = require("node:worker_threads");
(async () => {
  let events = "", printed = "", start = true, now = () => 0, stopped = false;
  const parts = {}, chunks = []; let bytes = 0;
  const put = (s) => { const b = typeof s === "string" ? Buffer.from(s) : s; chunks.push(b); bytes += b.length; };
  /* What is drawn without a pause of 3 ms is one picture: the live processor takes time to draw, the simulator none. */
  const show = (p) => {
    const s = parts[p]; if (!s || s.first === undefined) return;
    let x0 = s.w, y0 = s.h, x1 = -1, y1 = -1;
    for (let y = 0, i = 0; y < s.h; y++) for (let x = 0; x < s.w; x++, i++) if (s.px[i] !== s.was[i]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const w = x1 < 0 ? 0 : x1 - x0 + 1, h = x1 < 0 ? 0 : y1 - y0 + 1;
    if ((w || s.on !== s.wasOn) && bytes < d.screenLimit) {
      put("@s " + p + " " + Math.round(s.first) + " " + (w ? x0 : 0) + " " + (w ? y0 : 0) + " " + w + " " + h + " " + s.on + "\n");
      const b = Buffer.alloc(3 * w * h); let k = 0;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const v = s.px[y * s.w + x]; b[k++] = v >> 16; b[k++] = v >> 8; b[k++] = v; }
      put(b); s.was.set(s.px); s.wasOn = s.on;
    }
    s.first = undefined;
  };
  const touch = (p) => { const s = parts[p], t = now(); if (s.first !== undefined && t - s.last > 3000) show(p); if (s.first === undefined) s.first = t; s.last = t; };
  const values = new Map(), volts = [];
  const at = (list, t) => { let v = 0; for (const e of list || []) { if (e.us > t) break; v = e.ramp && t < e.us + e.ramp ? v + ((e.value - v) * (t - e.us)) / e.ramp : e.value; } return v; };
  for (const s of d.sensors) { const k = s.device + " " + s.channel; if (!values.has(k)) values.set(k, []); values.get(k).push({ us: s.atMs * 1000, value: s.value, ramp: s.rampMs * 1000 }); }
  let seed = 1;
  const m = await liveMachine(d.wasm, d.image, {
    event: (t) => { if (events.length < d.limit) events += t; },
    char: (c) => { if (c === 13) return; if (start && c !== 10) { printed += "@t " + Math.floor(now()) + " "; start = false; } if (printed.length < d.limit) printed += String.fromCharCode(c); if (c === 10) start = true; },
    size: (p, w, h) => { parts[p] = { w, h, on: 0, wasOn: 0, px: new Uint32Array(w * h), was: new Uint32Array(w * h) }; put("@size " + p + " " + w + " " + h + "\n"); },
    block: (px, x, y, w, h) => { touch(0); const s = parts[0]; for (let j = 0, k = 0; j < h; j++) for (let i = 0; i < w; i++) { const v = px[k++]; s.px[(y + j) * s.w + x + i] = ((v & 255) << 16) | (v & 0xff00) | ((v >> 16) & 255); } },
    dot: (p, x, y, rgb) => { const s = parts[p]; if (!s || x >= s.w || y >= s.h || s.px[y * s.w + x] === rgb) return; touch(p); s.px[y * s.w + x] = rgb; },
    lit: (p, on) => { const s = parts[p]; if (s && s.on !== on) { touch(p); s.on = on; } },
    mv: (ch) => volts[ch] || 0, sensor: (dev, ch) => at(values.get(dev + " " + ch), now()), random: () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8, stop: () => { stopped = true; },
  });
  now = m.now;
  const steps = [...d.steps.map((s) => ({ ...s, us: Math.round(s.atMs) * 1000 })), ...d.typed.map((t, i) => ({ kind: 9, us: Math.round(t.atMs) * 1000, text: t.text, i }))].sort((a, b) => a.us - b.us);
  const began = Date.now(), end = d.seconds * 1e6;
  const to = (us) => { while (now() < us && !stopped) { const ran = m.run(us, 4e6); if (Date.now() - began > d.wallMs) return false; if (ran < 4e6 && now() >= us) break; } return !stopped; };
  let whole = true;
  for (const s of steps) {
    if (s.us >= end) break;
    if (!(whole = to(s.us))) break;
    const t = Math.floor(now());
    if (s.kind === 0) { m.pin(s.device, s.pin, s.value); events += "@in " + s.device + " " + s.pin + " " + t + " " + s.value + " 1\n"; }
    else if (s.kind === 5) { const x = s.extra >> 16, y = s.extra & 65535; m.touch(s.pin, x, y, s.value); events += "@in " + s.device + " " + s.pin + " " + t + " " + s.value + " 1 " + x + " " + y + "\n"; }
    else if (s.kind === 9) { m.type(s.text); events += "@typed " + s.i + " " + t + " " + Buffer.byteLength(s.text) + "\n"; }
    else { if (s.kind !== 4) volts[s.pin] = s.value; if (s.kind !== 3) events += "@ain " + s.device + " " + s.pin + " " + t + " " + Math.round(s.value) + (s.extra ? " " + Math.round(s.extra) : "") + "\n"; }
  }
  if (whole) whole = to(end);
  for (const p of [0, 1]) show(p);
  parentPort.postMessage({ events, printed, screen: Buffer.concat(chunks), reachedMs: Math.min(now(), end) / 1000, stopped });
})().catch((e) => parentPort.postMessage({ failed: String((e && e.message) || e) }));
`;

let cpu: Buffer | undefined;
/** The processor, as WebAssembly. */
export const liveCpu = (): Buffer => (cpu ??= inflateSync(Buffer.from(LIVE_CPU, "base64")));

/** The live board given a run's inputs: what it did, up to the moment it reached within `wallMs` of real time. A string is why it could not be played. */
export async function playLive(image: Buffer, a: Pick<LiveAsk, "board" | "played" | "seconds" | "made">, wallMs = 15_000): Promise<{ run: SignalRun; reachedMs: number } | string> {
  type Reply = { events: string; printed: string; screen: Uint8Array; reachedMs: number; stopped: boolean } | { failed: string };
  const w = new Worker(`${LIVE_MACHINE_JS}\n${PLAY_JS}`, { eval: true, workerData: { wasm: liveCpu(), image, steps: a.played.steps, sensors: a.played.sensors, typed: a.played.typed, seconds: a.seconds, wallMs, limit: 32 * 1024 * 1024, screenLimit: 128 * 1024 * 1024 } });
  const r = await new Promise<Reply>((res) => {
    const late = setTimeout(() => res({ failed: "it did not answer in time" }), wallMs + 15_000);
    w.once("message", (m: Reply) => { clearTimeout(late); res(m); });
    w.once("error", (e) => { clearTimeout(late); res({ failed: e.message }); });
  }).finally(() => { void w.terminate(); });
  if ("failed" in r) return r.failed;
  if (r.stopped) return "the program stopped itself on that processor";
  const seconds = Math.min(a.seconds, r.reachedMs / 1000);
  const screens = parseScreen(Buffer.from(r.screen), seconds).map(screenRun).filter((s): s is ScreenRun => Boolean(s));
  const run: SignalRun = { ...parseRun(`${r.events}\n${r.printed}`, a.board, seconds, "", a.played.typed.map((t) => t.text)), names: a.board.pins.map((p) => p.name), ...(screens.length ? { screens } : {}) };
  return { reachedMs: r.reachedMs, run: a.made ? toSketchNames(a.made, run, a.board) : run };
}
