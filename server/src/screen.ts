/**
 * The pretend screen and the pretend LED strip of a simulated run.
 *
 * A program that draws through Zephyr's display API (itself, or with LVGL or the character framebuffer) or sets an
 * addressable LED strip through Zephyr's strip API builds here against a pretend part of the same size and pixel
 * format. The recorder keeps every picture the program put on it, with its simulated time, so that a person sees what
 * their device would show before there is a device: on the workbench page the screen plays back with the pins, and the
 * agent is given the pictures too.
 *
 * What is modelled is the picture: which pixels the program set, when, and whether it ever turned the panel on. The
 * controller chip, its bus, how long a transfer takes, a panel's colours and its viewing angle are not.
 */
import { deflateRawSync, deflateSync } from "node:zlib";

/** The size and kind of the pretend screen. */
export interface ScreenSpec { width: number; height: number; mono: boolean; /** The panel is on from the start (an e-paper panel, an ST7735R). */ lit?: boolean; /** Where the size came from, in words. */ from: string }

export const SCREEN_DEFAULT: ScreenSpec = { width: 128, height: 64, mono: true, from: "Deployable's own choice, as the project names no screen: 128x64, one colour, as a small OLED" };
/** How many LEDs the pretend strip has where the project does not say. */
/** For a project that draws with LVGL in colour and names no screen: on a one-colour one, LVGL's colour drawing crashes. */
export const SCREEN_LVGL: ScreenSpec = { width: 320, height: 240, mono: false, from: "Deployable's own choice, as the project draws with LVGL and names no screen: 320x240, in colour" };
export const STRIP_DEFAULT = 16;

/** Whether the project's settings have LVGL draw in colour (its default). */
export const lvglInColour = (conf: string): boolean => /^\s*CONFIG_LVGL=y/m.test(conf) && !/^\s*CONFIG_(?:LV_COLOR_DEPTH_1=y|LV_COLOR_FORMAT_I1=y|LV_Z_BITS_PER_PIXEL=1\s*$)/m.test(conf);

/** The add-on boards ("shields") a project's CMakeLists.txt puts on the person's board, by Zephyr's names for them. */
export const shieldsNamed = (cmake: string): string[] =>
  [...new Set([...cmake.replace(/#[^\n]*/g, "").matchAll(/\b(?:set\s*\(\s*SHIELD|list\s*\(\s*APPEND\s+SHIELD)\s+([^)]*)\)/gi)].flatMap((m) => m[1]!.match(/[a-z0-9]\w*/g) ?? []))].slice(0, 6);

/** What to do where a build for the simulated board failed on a shield: its description names parts only the person's board has. */
export function shieldInTheWay(output: string): string | undefined {
  const shield = /-- Shield\(s\): (\w+)/.exec(output)?.[1];
  return shield && `The project puts the shield ${shield} on every board it is built for, and the simulated board has no place for one. In CMakeLists.txt, before find_package(Zephyr …), name it for the real board only:
  if(NOT BOARD MATCHES "native_sim")
    set(SHIELD ${shield})
  endif()
The simulated run then gives the program a pretend screen of the shield's size, and the code stays as it is.`;
}

/** Pixels in all of a run's changes the recorder keeps, at 3 bytes each; what comes later is not recorded, and that is said. */
export const SCREEN_LIMIT_BYTES = 256 * 1024 * 1024;

// ── What the project says about its screen ──────────────────────────────────────────────────────────────────────

/** Controllers that drive one colour (or are read as one here), and those whose panel shows from the start. */
const MONO = /ssd130[569]|ssd1315|sh110[67]|ch111[56]|pcd8544|st7567|st75256|ist3931|ls0xx|ssd16\w\w|uc81\w\w|uc8253|max7219|led-matrix|lpm013|st730[56]|hub12/;
const LIT = /ssd16\w\w|uc81\w\w|uc8253|st7735r|ls0xx|max7219/;
const NOT_A_PANEL = /sdl-dc|dummy-dc|dma2d|gpu2d|panel-timing|color-palette|zephyr,displays|deployable,/;

/** The nodes of a devicetree source: each with its labels, its own properties (not its children's) and its full path of names. */
export function nodesOf(dts: string): { labels: string[]; name: string; props: string }[] {
  const text = dts.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, " ").slice(0, 2_000_000);
  const out: { labels: string[]; name: string; props: string }[] = [];
  const open: { labels: string[]; name: string; props: string }[] = [];
  let from = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') { quoted = !quoted; continue; }
    if (quoted) continue;
    if (ch === "{") {
      const start = Math.max(text.lastIndexOf(";", i - 1), text.lastIndexOf("{", i - 1), text.lastIndexOf("}", i - 1)) + 1;
      const head = text.slice(start, i).trim().replace(/^#\w[^\n]*\n\s*/g, "");
      if (open.length) open[open.length - 1]!.props += text.slice(from, Math.max(from, start));
      const labels = [...head.matchAll(/([A-Za-z_]\w*)\s*:/g)].map((m) => m[1]!);
      const name = head.replace(/[A-Za-z_]\w*\s*:\s*/g, "").trim();
      const node = { labels: name.startsWith("&") ? [...labels, name.slice(1)] : labels, name, props: "" };
      open.push(node);
      out.push(node);
      from = i + 1;
    } else if (ch === "}") {
      const node = open.pop();
      if (node) node.props += text.slice(from, i);
      from = i + 1;
      if (text[from] === ";") from++;
    }
  }
  return out;
}

const cell = (props: string, name: string): number | undefined => {
  const m = new RegExp(`(?:^|[\\s;])${name}\\s*=\\s*<\\s*(0x[0-9a-f]+|\\d+)\\s*>`, "i").exec(props);
  return m ? Number(m[1]) : undefined;
};
const compatibleOf = (props: string) => /(?:^|[\s;])compatible\s*=\s*([^;]+)/.exec(props)?.[1] ?? "";

/** What a project's own devicetree files say of its screen and LED strip, with every label its code may name them by. */
export function partsDrawnOn(files: { name: string; text: string }[]): { screen?: ScreenSpec; screenLabels: string[]; strip?: { length: number; from: string }; stripLabels: string[] } {
  const out: ReturnType<typeof partsDrawnOn> = { screenLabels: [], stripLabels: [] };
  for (const f of files) {
    for (const n of nodesOf(f.text)) {
      const compatible = compatibleOf(n.props);
      const width = cell(n.props, "width"), height = cell(n.props, "height");
      const chain = cell(n.props, "chain-length");
      if (chain && chain <= 4096) { out.strip ??= { length: chain, from: f.name }; out.stripLabels.push(...n.labels); continue; }
      if (!width || !height || width > 4096 || height > 4096 || NOT_A_PANEL.test(compatible) || /^\s*"?gpio|partition/.test(compatible)) continue;
      const chip = /"([^"]+)"/.exec(compatible)?.[1] ?? n.name;
      out.screen ??= { width, height, mono: MONO.test(compatible), ...(LIT.test(compatible) ? { lit: true } : {}), from: `${chip} in ${f.name}` };
      out.screenLabels.push(...n.labels);
    }
  }
  const names = (xs: string[]) => [...new Set(xs)].filter((l) => /^[A-Za-z_]\w{0,60}$/.test(l)).slice(0, 8);
  return { ...out, screenLabels: names(out.screenLabels), stripLabels: names(out.stripLabels) };
}

// ── The pretend parts' own sources ──────────────────────────────────────────────────────────────────────────────

export const SCREEN_BINDING = `description: Deployable's pretend screen. It keeps every picture the program draws.
compatible: "deployable,screen"
include: [display-controller.yaml]
properties:
  mono:
    type: boolean
  starts-on:
    type: boolean
`;

export const STRIP_BINDING = `description: Deployable's pretend LED strip. It keeps every setting the program gives it.
compatible: "deployable,strip"
include: [base.yaml]
properties:
  chain-length:
    type: int
    required: true
`;

export const TOUCH_BINDING = `description: Deployable's pretend touch panel, over the pretend screen. It reports where the run, or the person, touches.
compatible: "deployable,touch"
include: [base.yaml]
`;

/** The most fingers the pretend panel follows, as common touch controllers do. */
export const FINGERS = 5;

/**
 * The pretend touch panel: says each touch as a touch controller's driver does (Zephyr's for the GT911): which finger,
 * where a program follows more than one, then where it is, then that it is down or up. From a thread that may wait.
 */
export const TOUCH_SOURCE = `/* Written by Deployable. A pretend touch panel. Not part of the firmware. */
#define DT_DRV_COMPAT deployable_touch
#include <zephyr/device.h>
#include <zephyr/input/input.h>
#include <zephyr/kernel.h>
struct touch { int16_t x, y; uint8_t finger, down; };
K_MSGQ_DEFINE(deployable_touches, sizeof(struct touch), 64, 2);
static void tell(struct k_work *w)
{
	const struct device *dev = DEVICE_DT_INST_GET(0);
	struct touch t;
	while (k_msgq_get(&deployable_touches, &t, K_NO_WAIT) == 0) {
		if (IS_ENABLED(CONFIG_DEPLOYABLE_FINGERS)) input_report_abs(dev, INPUT_ABS_MT_SLOT, t.finger, true, K_FOREVER);
		else if (t.finger != 0) continue;
		input_report_abs(dev, INPUT_ABS_X, t.x, false, K_FOREVER);
		input_report_abs(dev, INPUT_ABS_Y, t.y, false, K_FOREVER);
		input_report_key(dev, INPUT_BTN_TOUCH, t.down, true, K_FOREVER);
	}
}
static K_WORK_DEFINE(tell_work, tell);
void deployable_touch(int finger, int x, int y, int down)
{
	struct touch t = { x, y, finger, down != 0 };
	k_msgq_put(&deployable_touches, &t, K_NO_WAIT);
	k_work_submit(&tell_work);
}
DEVICE_DT_INST_DEFINE(0, NULL, NULL, NULL, NULL, POST_KERNEL, CONFIG_INPUT_INIT_PRIORITY, NULL);
`;

/** The settings a program made to be touched is built with. Following more than one finger is its own to ask for, by the event that names them. */
export const touchConf = (fingers: boolean): string => `CONFIG_INPUT=y\n${fingers ? "CONFIG_DEPLOYABLE_FINGERS=y\n" : ""}`;
export const followsFingers = (code: string): boolean => /\bINPUT_ABS_MT_SLOT\b/.test(code);

/** Whether a program is made to be touched: it listens to the touch panel itself, or draws LVGL controls that are pressed (LVGL listens to the board's touch panel by itself). */
export const usesTouch = (code: string, conf: string): boolean =>
  /\bzephyr_touch\b|\bINPUT_BTN_TOUCH\b|\bINPUT_ABS_(?:[XY]|MT_SLOT)\b/.test(code)
  || (/^\s*CONFIG_LVGL=y/m.test(conf) && /\bLV_EVENT_(?:ALL|PRESS\w*|CLICKED|SHORT_CLICKED|SINGLE_CLICKED|LONG_PRESS\w*|RELEASED|VALUE_CHANGED|GESTURE)\b|\blv_(?:button|btn|slider|switch|checkbox|dropdown|roller|buttonmatrix|btnmatrix|keyboard|arc|spinbox|list|menu|tabview|tileview|calendar)_create\b|\blv_indev_/.test(code));

/** The overlay's nodes for them. Labels are the project's own for its real part, so that code naming it by label builds. */
export function screenOverlay(screen: ScreenSpec, screenLabels: string[], strip: number, stripLabels: string[], touch = false): string {
  const labels = (xs: string[]) => xs.map((l) => `${l}: `).join("");
  return `/* Written by Deployable: a pretend screen (${screen.width}x${screen.height}) and a pretend LED strip (${strip}). */
/ {
	chosen { zephyr,display = &deployable_screen;${touch ? " zephyr,touch = &deployable_touch;" : ""} };
	aliases { led-strip = &deployable_strip; };
	${labels(screenLabels)}deployable_screen: deployable_screen { compatible = "deployable,screen"; width = <${screen.width}>; height = <${screen.height}>;${screen.mono ? " mono;" : ""}${screen.lit ? " starts-on;" : ""} status = "okay"; };
	${labels(stripLabels)}deployable_strip: deployable_strip { compatible = "deployable,strip"; chain-length = <${strip}>; status = "okay"; };${touch ? `
	deployable_touch: deployable_touch { compatible = "deployable,touch"; status = "okay"; };` : ""}
};
`;
}

/** The firmware side: Zephyr drivers that hand every pixel to the simulator's side as red, green and blue. */
export const SCREEN_SOURCE = `/* Written by Deployable. A pretend screen: it answers Zephyr's display API and keeps what is drawn. Not part of the firmware. */
#define DT_DRV_COMPAT deployable_screen
#include <errno.h>
#include <string.h>
#include <zephyr/kernel.h>
#include <zephyr/device.h>
#include <zephyr/drivers/display.h>

extern void deployable_screen_start(int part, int w, int h);
extern void deployable_screen_px(int part, int x, int y, uint8_t r, uint8_t g, uint8_t b);
extern void deployable_screen_on(int part, int on);

#ifdef DEPLOYABLE_LIVE
extern void deployable_live_block(int x, int y, int w, int h, int pitch, int format, const void *pixels);
#endif

struct dpl_screen_cfg { uint16_t w, h; bool mono, lit; };
struct dpl_screen { enum display_pixel_format pf; enum display_orientation turn; };

static int bpp(enum display_pixel_format pf)
{
	switch (pf) {
	case PIXEL_FORMAT_RGB_888: return 3;
	case PIXEL_FORMAT_ARGB_8888: return 4;
	case PIXEL_FORMAT_RGB_565: case PIXEL_FORMAT_RGB_565X: return 2;
	default: return 1;
	}
}

static int dpl_write(const struct device *dev, const uint16_t x, const uint16_t y, const struct display_buffer_descriptor *d, const void *buf)
{
	const struct dpl_screen_cfg *cfg = dev->config;
	struct dpl_screen *s = dev->data;
	const uint8_t *p = buf;

	/* What a real controller cannot take is refused here too, rather than drawn past the edge. */
	if (buf == NULL || d->pitch < d->width || x + d->width > cfg->w || y + d->height > cfg->h) return -EINVAL;
#ifdef DEPLOYABLE_LIVE
	/* The live board takes a block whole: pixel by pixel its processor would spend its time on this alone. */
	if (cfg->mono ? ((y % 8) != 0 || (d->height % 8) != 0 || d->pitch != d->width) : false) return -EINVAL;
	deployable_live_block(x, y, d->width, d->height, d->pitch, s->pf, buf);
	return 0;
#endif
	if (cfg->mono) {
		if ((y % 8) != 0 || (d->height % 8) != 0 || d->pitch != d->width || d->buf_size < (uint32_t)d->width * d->height / 8) return -EINVAL;
		for (int j = 0; j < d->height; j++) {
			for (int i = 0; i < d->width; i++) {
				int bit = (p[(j / 8) * d->width + i] >> (j % 8)) & 1;
				uint8_t v = (s->pf == PIXEL_FORMAT_MONO01 ? bit : !bit) ? 255 : 0;
				deployable_screen_px(0, x + i, y + j, v, v, v);
			}
		}
		return 0;
	}
	int n = bpp(s->pf);
	if (d->buf_size < (uint32_t)n * d->pitch * (d->height - 1) + (uint32_t)n * d->width) return -EINVAL;
	for (int j = 0; j < d->height; j++) {
		for (int i = 0; i < d->width; i++) {
			const uint8_t *q = p + (size_t)n * (j * (size_t)d->pitch + i);
			if (n == 2) {
				uint16_t c = s->pf == PIXEL_FORMAT_RGB_565 ? (uint16_t)(q[0] | (q[1] << 8)) : (uint16_t)(q[1] | (q[0] << 8));
				int r = c >> 11, g = (c >> 5) & 63, b = c & 31;
				deployable_screen_px(0, x + i, y + j, (r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2));
			} else {
				deployable_screen_px(0, x + i, y + j, q[2], q[1], q[0]);
			}
		}
	}
	return 0;
}

static int dpl_clear(const struct device *dev)
{
	const struct dpl_screen_cfg *cfg = dev->config;
	for (int j = 0; j < cfg->h; j++) for (int i = 0; i < cfg->w; i++) deployable_screen_px(0, i, j, 0, 0, 0);
	return 0;
}

static int dpl_on(const struct device *dev) { deployable_screen_on(0, 1); return 0; }
static int dpl_off(const struct device *dev) { deployable_screen_on(0, 0); return 0; }
static int dpl_level(const struct device *dev, const uint8_t v) { return 0; }

static void dpl_caps(const struct device *dev, struct display_capabilities *c)
{
	const struct dpl_screen_cfg *cfg = dev->config;
	struct dpl_screen *s = dev->data;
	memset(c, 0, sizeof(*c));
	c->x_resolution = cfg->w;
	c->y_resolution = cfg->h;
	c->supported_pixel_formats = cfg->mono ? (PIXEL_FORMAT_MONO01 | PIXEL_FORMAT_MONO10) : (PIXEL_FORMAT_RGB_565 | PIXEL_FORMAT_RGB_565X | PIXEL_FORMAT_RGB_888 | PIXEL_FORMAT_ARGB_8888);
	c->screen_info = cfg->mono ? SCREEN_INFO_MONO_VTILED : 0;
	c->current_pixel_format = s->pf;
	c->current_orientation = s->turn;
}

static int dpl_format(const struct device *dev, const enum display_pixel_format pf)
{
	struct display_capabilities c;
	dpl_caps(dev, &c);
	if ((c.supported_pixel_formats & pf) == 0) return -ENOTSUP;
	((struct dpl_screen *)dev->data)->pf = pf;
	return 0;
}

static int dpl_turn(const struct device *dev, const enum display_orientation o)
{
	/* A turned panel is shown as it is wired: only the program's own idea of it is kept. */
	if (o != DISPLAY_ORIENTATION_NORMAL && o != DISPLAY_ORIENTATION_ROTATED_180) return -ENOTSUP;
	((struct dpl_screen *)dev->data)->turn = o;
	return 0;
}

static DEVICE_API(display, dpl_screen_api) = {
	.blanking_on = dpl_off, .blanking_off = dpl_on, .write = dpl_write, .clear = dpl_clear, .set_brightness = dpl_level, .set_contrast = dpl_level,
	.get_capabilities = dpl_caps, .set_pixel_format = dpl_format, .set_orientation = dpl_turn,
};

static int dpl_screen_init(const struct device *dev)
{
	const struct dpl_screen_cfg *cfg = dev->config;
	deployable_screen_start(0, cfg->w, cfg->h);
	if (cfg->lit) deployable_screen_on(0, 1);
	return 0;
}

static const struct dpl_screen_cfg screen_cfg = { DT_INST_PROP(0, width), DT_INST_PROP(0, height), DT_INST_PROP(0, mono), DT_INST_PROP(0, starts_on) };
static struct dpl_screen screen_data = { .pf = DT_INST_PROP(0, mono) ? PIXEL_FORMAT_MONO01 : PIXEL_FORMAT_RGB_565 };
DEVICE_DT_INST_DEFINE(0, dpl_screen_init, NULL, &screen_data, &screen_cfg, POST_KERNEL, CONFIG_DISPLAY_INIT_PRIORITY, &dpl_screen_api);
`;

export const STRIP_SOURCE = `/* Written by Deployable. A pretend LED strip: it answers Zephyr's strip API and keeps each setting. Not part of the firmware. */
#define DT_DRV_COMPAT deployable_strip
#include <errno.h>
#include <zephyr/kernel.h>
#include <zephyr/device.h>
#include <zephyr/drivers/led_strip.h>

extern void deployable_screen_start(int part, int w, int h);
extern void deployable_screen_px(int part, int x, int y, uint8_t r, uint8_t g, uint8_t b);
extern void deployable_screen_on(int part, int on);

#define COUNT DT_INST_PROP(0, chain_length)

static int dpl_update(const struct device *dev, struct led_rgb *px, size_t n)
{
	if (n > COUNT) return -ERANGE;
	for (size_t i = 0; i < n; i++) deployable_screen_px(1, i, 0, px[i].r, px[i].g, px[i].b);
	return 0;
}
static size_t dpl_length(const struct device *dev) { return COUNT; }
static DEVICE_API(led_strip, dpl_strip_api) = { .update_rgb = dpl_update, .length = dpl_length };
static int dpl_strip_init(const struct device *dev) { deployable_screen_start(1, COUNT, 1); deployable_screen_on(1, 1); return 0; }
DEVICE_DT_INST_DEFINE(0, dpl_strip_init, NULL, NULL, NULL, POST_KERNEL, CONFIG_LED_STRIP_INIT_PRIORITY, &dpl_strip_api);
`;

/**
 * The simulator's side. Everything drawn within one instant of simulated time is one picture: a screen filled in ten
 * strips is not ten pictures. It is written once time moves on, as the smallest rectangle that changed:
 * "@s part us x y w h on\\n" and w*h*3 bytes. `on` is 0 while the panel is dark, whatever was drawn.
 */
export const SCREEN_HOST = `/* Written by Deployable. Writes each picture drawn on the pretend screen, with its simulated time, to a file. Not part of the firmware. */
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "nsi_tasks.h"
#include "nsi_cmdline.h"
#include "nsi_hw_scheduler.h"
#include "nsi_hws_models_if.h"

#define LIMIT ${SCREEN_LIMIT_BYTES}UL
static char *screen_path;
static FILE *out;
static unsigned long used;
static uint64_t shown_at = NSI_NEVER;
static struct { int w, h, on, was_on, dirty, x0, y0, x1, y1; uint64_t at; uint8_t *px, *was; } part[2];

static void add_options(void)
{
	static struct args_struct_t options[] = {
		{ .option = "deployable_screen", .name = "path", .type = 's', .dest = (void *)&screen_path, .descript = "Deployable: where to write what is drawn on the pretend screen" },
		ARG_TABLE_ENDMARKER
	};
	nsi_add_command_line_opts(options);
}
NSI_TASK(add_options, PRE_BOOT_1, 11);

static void open_file(void) { if (screen_path != NULL) out = fopen(screen_path, "w"); }
NSI_TASK(open_file, PRE_BOOT_2, 11);

void deployable_screen_start(int p, int w, int h)
{
	part[p].w = w;
	part[p].h = h;
	part[p].px = calloc((size_t)w * h, 3);
	part[p].was = calloc((size_t)w * h, 3);
	if (out != NULL) fprintf(out, "@size %d %d %d\\n", p, w, h);
}

static void later(int p)
{
	if (part[p].dirty) return;
	part[p].dirty = 1;
	part[p].at = nsi_hws_get_time();
	if (shown_at == NSI_NEVER) { shown_at = nsi_hws_get_time() + 1; nsi_hws_find_next_event(); }
}

void deployable_screen_px(int p, int x, int y, uint8_t r, uint8_t g, uint8_t b)
{
	uint8_t *q;
	if (part[p].px == NULL || x < 0 || y < 0 || x >= part[p].w || y >= part[p].h) return;
	q = part[p].px + 3 * ((size_t)y * part[p].w + x);
	if (q[0] == r && q[1] == g && q[2] == b) return;
	q[0] = r; q[1] = g; q[2] = b;
	later(p);
}

void deployable_screen_on(int p, int on)
{
	if (part[p].on == on) return;
	part[p].on = on;
	later(p);
}

static void put(int p)
{
	int x0 = part[p].w, y0 = part[p].h, x1 = -1, y1 = -1;
	part[p].dirty = 0;
	if (out == NULL || used >= LIMIT) return;
	for (int y = 0; y < part[p].h; y++) for (int x = 0; x < part[p].w; x++) {
		size_t i = 3 * ((size_t)y * part[p].w + x);
		if (memcmp(part[p].px + i, part[p].was + i, 3) == 0) continue;
		if (x < x0) x0 = x;
		if (x > x1) x1 = x;
		if (y < y0) y0 = y;
		if (y > y1) y1 = y;
	}
	int w = x1 < 0 ? 0 : x1 - x0 + 1, h = x1 < 0 ? 0 : y1 - y0 + 1;
	if (w == 0 && part[p].on == part[p].was_on) return;
	part[p].was_on = part[p].on;
	if (used + 3UL * w * h + 64 > LIMIT) { fprintf(out, "@full %llu\\n", (unsigned long long)part[p].at); used = LIMIT; return; }
	used += 3UL * w * h + fprintf(out, "@s %d %llu %d %d %d %d %d\\n", p, (unsigned long long)part[p].at, w ? x0 : 0, w ? y0 : 0, w, h, part[p].on);
	for (int y = 0; y < h; y++) {
		size_t i = 3 * ((size_t)(y0 + y) * part[p].w + x0);
		fwrite(part[p].px + i, 3, w, out);
		memcpy(part[p].was + i, part[p].px + i, 3 * (size_t)w);
	}
}

static void show(void)
{
	shown_at = NSI_NEVER;
	for (int p = 0; p < 2; p++) if (part[p].dirty) put(p);
}
NSI_HW_EVENT(shown_at, show, 991);

static void close_file(void)
{
	if (out == NULL) return;
	for (int p = 0; p < 2; p++) if (part[p].dirty) put(p);
	fclose(out);
	out = NULL;
}
NSI_TASK(close_file, ON_EXIT_POST, 11);
`;

// ── Reading back what was drawn ─────────────────────────────────────────────────────────────────────────────────

/** One change of a screen: a rectangle of new pixels (red, green, blue), and whether the panel was on. */
interface Change { ms: number; x: number; y: number; w: number; h: number; on: boolean; at: number }

/** Everything drawn on one part in a run, kept as it was recorded; pictures are put together from it when asked for. */
export interface Drawn { name: "display" | "strip"; width: number; height: number; changes: Change[]; bytes: Buffer; /** The recorder stopped at this moment: the run drew more than is kept. */ fullMs?: number }

/** Reads the recorder's file. A file cut short (a program that crashed) gives what is whole in it. */
export function parseScreen(file: Buffer, seconds: number): Drawn[] {
  const parts = new Map<number, Drawn>();
  const end = seconds * 1000;
  let i = 0;
  while (i < file.length) {
    const nl = file.indexOf(10, i);
    if (nl < 0 || nl - i > 120) break;
    const line = file.toString("latin1", i, nl);
    i = nl + 1;
    const size = /^@size ([01]) (\d+) (\d+)$/.exec(line);
    if (size) { parts.set(Number(size[1]), { name: size[1] === "0" ? "display" : "strip", width: Number(size[2]), height: Number(size[3]), changes: [], bytes: file }); continue; }
    const full = /^@full (\d+)$/.exec(line);
    if (full) { for (const p of parts.values()) p.fullMs = Number(full[1]) / 1000; break; }
    const s = /^@s ([01]) (\d+) (\d+) (\d+) (\d+) (\d+) ([01])$/.exec(line);
    const part = s ? parts.get(Number(s[1])) : undefined;
    if (!s || !part) break;
    const [x, y, w, h] = [Number(s[3]), Number(s[4]), Number(s[5]), Number(s[6])] as const;
    const n = 3 * w * h;
    if (x + w > part.width || y + h > part.height || i + n > file.length) break;
    const ms = Number(s[2]) / 1000;
    if (ms < end) part.changes.push({ ms, x, y, w, h, on: s[7] === "1", at: i });
    i += n;
  }
  return [...parts.values()];
}

/**
 * What a run keeps of a screen, for its checks and its page. `at`: when the picture a person would see changed; a
 * dark panel drawn on does not change to the eye. `frames`: the pictures the page plays, packed.
 */
export interface ScreenRun {
  name: "display" | "strip";
  width: number;
  height: number;
  at: number[];
  /** How many times the program drew something new, seen or not. */
  drawn: number;
  /** When the first picture with anything lit in it was seen. */
  firstMs?: number;
  /** The program drew, and the panel was dark at the end of the run. */
  dark?: boolean;
  fullMs?: number;
  frames?: { at: number[]; palette?: string; data: string; skipped: number };
}

/** Walks the pictures in order, handing each to `each` as it stood after that change: the same buffer every time. */
export function walk(d: Drawn, each: (ms: number, px: Buffer, on: boolean, index: number) => void): void {
  const px = Buffer.alloc(3 * d.width * d.height);
  d.changes.forEach((c, i) => {
    for (let r = 0; r < c.h; r++) d.bytes.copy(px, 3 * ((c.y + r) * d.width + c.x), c.at + 3 * r * c.w, c.at + 3 * (r + 1) * c.w);
    each(c.ms, px, c.on, i);
  });
}

/** How many pictures a page plays at most, and how large they may be on it. */
const MAX_FRAMES = 360;
const MAX_PACKED = 2_500_000;
/** What the page unpacks them to, at most. */
const MAX_RAW = 48 * 1024 * 1024;
/** Lists of moments are kept whole up to this many. */
export const SCREEN_TIMES = 20_000;

/** The run's record of a screen. The strip, or the screen, that a program never touched is left out. */
export function screenRun(d: Drawn): ScreenRun | undefined {
  if (!d.changes.length) return undefined;
  const seen: number[] = [];
  let firstMs: number | undefined;
  let drawn = 0;
  let before: Buffer | undefined;
  let last = false;
  let any = false;
  const shown: { ms: number; index: number }[] = [];
  walk(d, (ms, px, on, index) => {
    if (d.changes[index]!.w) { drawn++; any = true; }
    last = on;
    const black = !on;
    // What a person sees: the picture while the panel is on, nothing while it is off.
    const now = black ? Buffer.alloc(px.length) : Buffer.from(px);
    if (before ? before.equals(now) : !now.some((v) => v)) { before ??= now; return; }
    before = now;
    seen.push(ms);
    shown.push({ ms, index });
    if (firstMs === undefined && now.some((v) => v)) firstMs = ms;
  });
  const run: ScreenRun = { name: d.name, width: d.width, height: d.height, at: seen.slice(0, SCREEN_TIMES), drawn, ...(firstMs !== undefined ? { firstMs } : {}), ...(any && !last ? { dark: true } : {}), ...(d.fullMs !== undefined ? { fullMs: d.fullMs } : {}) };
  // More pictures than a page can carry are thinned evenly, the last always kept, until they fit.
  for (let keep = Math.min(MAX_FRAMES, shown.length, Math.max(1, Math.floor(MAX_RAW / (2 * d.width * d.height)))); keep >= 1; keep = Math.floor(keep / 2)) {
    const picked = new Set(Array.from({ length: keep }, (_, k) => shown[keep === 1 ? shown.length - 1 : Math.round((k * (shown.length - 1)) / (keep - 1))]!.index));
    const packed = pack(d, picked);
    if (packed.data.length <= MAX_PACKED) { run.frames = { ...packed, skipped: shown.length - picked.size }; break; }
  }
  return run;
}

/**
 * The pictures as the page reads them: one byte a pixel where the run used at most 256 colours (with a palette), else
 * two (5-6-5); each picture as what differs from the one before it (exclusive or), all deflated together. A screen
 * that changes a digit a second costs a few bytes a picture.
 */
function pack(d: Drawn, picked: Set<number>): { at: number[]; palette?: string; data: string } {
  const colours = new Map<number, number>();
  const at: number[] = [];
  const n = d.width * d.height;
  walk(d, (_ms, px, on, i) => {
    if (!picked.has(i) || colours.size > 256) return;
    for (let k = 0; k < n && colours.size <= 256; k++) { const c = on ? (px[3 * k]! << 16) | (px[3 * k + 1]! << 8) | px[3 * k + 2]! : 0; if (!colours.has(c)) colours.set(c, colours.size); }
  });
  const indexed = colours.size <= 256;
  const size = indexed ? n : 2 * n;
  const all: Buffer[] = [];
  let before = Buffer.alloc(size);
  walk(d, (ms, px, on, i) => {
    if (!picked.has(i)) return;
    const now = Buffer.alloc(size);
    for (let k = 0; k < n; k++) {
      const r = on ? px[3 * k]! : 0, g = on ? px[3 * k + 1]! : 0, b = on ? px[3 * k + 2]! : 0;
      if (indexed) now[k] = colours.get((r << 16) | (g << 8) | b)!;
      else now.writeUInt16LE(((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3), 2 * k);
    }
    const diff = Buffer.alloc(size);
    for (let k = 0; k < size; k++) diff[k] = now[k]! ^ before[k]!;
    before = now;
    at.push(ms);
    all.push(diff);
  });
  return { at, ...(indexed ? { palette: [...colours.keys()].map((c) => c.toString(16).padStart(6, "0")).join("") } : {}), data: deflateRawSync(Buffer.concat(all), { level: 9 }).toString("base64") };
}

// ── A picture for the agent ─────────────────────────────────────────────────────────────────────────────────────

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
/** node:zlib has its own only from Node 20.15 on. */
export const crc32 = (b: Buffer): number => { let c = 0xffffffff; for (const v of b) c = CRC[(c ^ v) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** A PNG of red, green and blue pixels. */
export function png(width: number, height: number, rgb: Buffer): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  const rows = Buffer.alloc((3 * width + 1) * height);
  for (let y = 0; y < height; y++) rgb.copy(rows, y * (3 * width + 1) + 1, 3 * width * y, 3 * width * (y + 1));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(rows, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

/**
 * Up to `most` pictures of a run side by side, spread over it (the first with something in it, and the last, among
 * them), enlarged to a size that can be read, with a gap between. `at`: their moments, left to right, top to bottom.
 */
export function contactSheet(d: Drawn, most = 6): { png: Buffer; at: number[]; columns: number } | undefined {
  const lit: number[] = [];
  let before: Buffer | undefined;
  walk(d, (_ms, px, on, i) => { if (!on || (before?.equals(px) ?? !px.some((v) => v))) return; before = Buffer.from(px); lit.push(i); });
  if (!lit.length) return undefined;
  const count = Math.min(most, lit.length);
  const picks = [...new Set(Array.from({ length: count }, (_, k) => lit[count === 1 ? lit.length - 1 : Math.round((k * (lit.length - 1)) / (count - 1))]!))];
  const strip = d.name === "strip";
  const zoom = strip ? Math.max(4, Math.min(24, Math.floor(640 / d.width))) : Math.max(1, Math.min(4, Math.floor(400 / Math.max(d.width, d.height))));
  const columns = strip ? 1 : Math.min(picks.length, Math.max(1, Math.floor(1000 / (d.width * zoom + 8))));
  const cw = d.width * zoom + 8, ch = d.height * zoom + 8;
  const W = columns * cw + 8, H = Math.ceil(picks.length / columns) * ch + 8;
  const sheet = Buffer.alloc(3 * W * H, 0x60);
  const at: number[] = [];
  walk(d, (ms, px, _on, i) => {
    const k = picks.indexOf(i);
    if (k < 0) return;
    at.push(ms);
    const ox = 8 + (k % columns) * cw, oy = 8 + Math.floor(k / columns) * ch;
    for (let y = 0; y < d.height * zoom; y++) for (let x = 0; x < d.width * zoom; x++) {
      const s = 3 * (Math.floor(y / zoom) * d.width + Math.floor(x / zoom));
      px.copy(sheet, 3 * ((oy + y) * W + ox + x), s, s + 3);
    }
  });
  return { png: png(W, H, sheet), at, columns };
}

const fmt = (n: number) => (Math.round(n * 10) / 10).toString();

/** The screen in words, for a run's report. */
export function screenLines(screens: ScreenRun[]): string[] {
  return screens.map((s) => {
    const what = s.name === "display" ? `SCREEN ${s.width}x${s.height}` : `LED STRIP of ${s.width}`;
    if (!s.at.length) return s.dark
      ? `${what}: DARK for the whole run. The program drew on it ${s.drawn} time${s.drawn === 1 ? "" : "s"} but never turned the panel on: call display_blanking_off(). A real panel of this kind shows nothing either.`
      : `${what}: drawn on, and nothing in it was ever lit.`;
    const gap = s.at.length > 1 ? (s.at[s.at.length - 1]! - s.at[0]!) / (s.at.length - 1) : 0;
    return `${what}: ${s.at.length} picture${s.at.length === 1 ? "" : "s"}, the first with something in it at ${s.firstMs !== undefined ? `${fmt(s.firstMs)} ms` : "no time"}${gap ? `, then a new one every ${fmt(gap)} ms on average` : ""}${s.dark ? "; the panel was turned off again by the end" : ""}${s.fullMs !== undefined ? `. The run drew more than the recorder keeps: nothing after ${fmt(s.fullMs)} ms is known` : ""}.`;
  });
}
