/**
 * An Arduino sketch in the simulated run: the .ino files of a folder (or the src folder of a PlatformIO project that
 * uses Arduino) made into a program the simulated board can run, without changing them.
 *
 * What the Arduino builder does to a sketch is done here too: its .ino files are put together, Arduino.h is included,
 * and each function gets a prototype before the first of them. The result is built with Deployable's Arduino core
 * (arduino.ts) and with the real libraries the sketch includes: the person's own copies first (the project's lib
 * folder, the Arduino libraries folder), else, for the few display libraries nearly every screen sketch needs, a
 * fetched copy of a fixed version.
 *
 * Pins keep the sketch's names: a pin is D13 or A0 as on the board, and answers to the name the sketch gives it
 * (ledPin) as well.
 */
import { existsSync, readdirSync } from "node:fs";
import { mkdir, readdir, realpath, rename, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CORE_HEADERS, CORE_SOURCES } from "./arduino.js";
import { arduinoBoard, sketchFile } from "./build.js";
import { run } from "./exec.js";
import { canvasPath, readRegular, writeWhole } from "./safefs.js";
import type { ScreenSpec } from "./screen.js";
import type { BoardPins, SignalRun, Stimulus } from "./signals.js";

const MAX_BYTES = 2 * 1024 * 1024;

// ── Whether, and what ───────────────────────────────────────────────────────────────────────────────────────────

/** The folder's Arduino program: a sketch, or a PlatformIO project whose framework is Arduino. Undefined when it is neither. */
export async function sketchOf(dir: string): Promise<{ inos: string[]; root: string; board?: string } | undefined> {
  const yaml = await readRegular(path.join(dir, "sketch.yaml"), 64 * 1024).catch(() => undefined);
  const main = sketchFile(dir);
  const pio = await readRegular(path.join(dir, "platformio.ini"), 256 * 1024).catch(() => undefined);
  if (pio !== undefined) {
    if (!/^\s*framework\s*=.*\barduino\b/m.test(pio)) return undefined;
    const board = /^\s*board\s*=\s*([\w-]+)/m.exec(pio)?.[1];
    const src = path.join(dir, /^\s*src_dir\s*=\s*([\w./-]+)/m.exec(pio)?.[1] ?? "src");
    if (path.relative(dir, src).startsWith("..") || !existsSync(src)) return undefined;
    return { inos: readdirSync(src).filter((n) => /\.ino$/i.test(n)).sort(), root: src, ...(board ? { board } : {}) };
  }
  if (!main) return undefined;
  const fqbn = yaml ? /\bdefault_fqbn:\s*([\w:.-]+)/.exec(yaml)?.[1] : undefined;
  const rest = readdirSync(dir).filter((n) => /\.ino$/i.test(n) && n !== main).sort();
  return { inos: [main, ...rest], root: dir, ...(fqbn ? { board: fqbn } : {}) };
}

/** How the board numbers its pins and reads its analogue inputs, for the families a sketch is most often written for. */
export interface Variant { name: string; led: number; analog: number[]; mv: number; adcBits: number; pwmUs: number; a0as0: boolean }
const UNO: Variant = { name: "an Uno or Nano", led: 13, analog: [14, 15, 16, 17, 18, 19, 20, 21], mv: 5000, adcBits: 10, pwmUs: 2040, a0as0: true };
export function variantOf(board: string | undefined): Variant {
  const b = `${board ?? ""} ${arduinoBoard(board)?.fqbn ?? ""}`.toLowerCase();
  if (/esp32|nano_nora/.test(b)) return { name: "an ESP32", led: 2, analog: [36, 39, 34, 35, 32, 33, 25, 26, 27, 14, 12, 13, 4, 2, 15, 0], mv: 3300, adcBits: 12, pwmUs: 1000, a0as0: false };
  if (/esp8266|nodemcu|d1_?mini/.test(b)) return { name: "an ESP8266", led: 2, analog: [17], mv: 3300, adcBits: 10, pwmUs: 1000, a0as0: true };
  if (/rp2040|rp2350|pico/.test(b)) return { name: "a Raspberry Pi Pico", led: 25, analog: [26, 27, 28, 29], mv: 3300, adcBits: 10, pwmUs: 1000, a0as0: false };
  if (/mega(?!avr)|atmega2560/.test(b)) return { ...UNO, name: "a Mega", analog: [54, 55, 56, 57, 58, 59, 60, 61, 62, 63] };
  if (/renesas_uno|samd|mbed|due/.test(b)) return { ...UNO, name: "an Uno-shaped 32-bit board", mv: /renesas_uno/.test(b) ? 5000 : 3300 };
  return UNO;
}
const eightBit = (v: Variant) => v.pwmUs === UNO.pwmUs && v.mv === 5000;

// ── Reading the sketch ──────────────────────────────────────────────────────────────────────────────────────────

/** The text with comments, strings and characters blanked, every other character in its place. */
export function codeOnly(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, (m) => m.replace(/[^\n]/g, " "));
}

const TYPE = String.raw`(?:(?:static|const|constexpr|volatile|unsigned|signed)\s+)*(?:int|byte|char|long|short|bool|boolean|float|double|size_t|gpio_num_t|u?int(?:8|16|32)_t)`;

/** The whole numbers a sketch names: #define LED 9, const int led = 9, int a = 2, b = LED. */
export function numbersOf(code: string, v: Variant): Map<string, number[]> {
  const raw = new Map<string, string>();
  for (const m of code.matchAll(/^[ \t]*#[ \t]*define[ \t]+(\w+)[ \t]+\(?[ \t]*([\w]+)[ \t]*\)?[ \t]*$/gm)) raw.set(m[1]!, m[2]!);
  for (const m of code.matchAll(new RegExp(String.raw`(?:^|[;{}\n])\s*${TYPE}\s+([^;(){}]*(?:\{[^{}]*\})?[^;(){}]*);`, "g"))) {
    for (const d of m[1]!.split(/,(?![^{]*\})/)) {
      const one = /^\s*(\w+)\s*(\[[^\]]*\])?\s*=\s*(?:\{([^}]*)\}|(\w+))\s*$/.exec(d);
      if (one) raw.set(one[1]!, (one[3] ?? one[4]!).trim());
    }
  }
  const value = (word: string, depth = 0): number | undefined => {
    if (/^\d+[uUlL]*$/.test(word)) return parseInt(word, 10);
    if (/^0x[0-9a-f]+$/i.test(word)) return parseInt(word, 16);
    if (/^(?:LED_BUILTIN|BUILTIN_LED)$/.test(word)) return v.led;
    const a = /^A(\d{1,2})$/.exec(word);
    if (a) return v.analog[Number(a[1])];
    const d = /^(?:D|GPIO_NUM_|GPIO)(\d{1,2})$/.exec(word);
    if (d) return Number(d[1]);
    const next = raw.get(word);
    return next !== undefined && depth < 8 && !next.includes(",") ? value(next, depth + 1) : undefined;
  };
  const out = new Map<string, number[]>();
  for (const [name, text] of raw) {
    const all = text.split(",").map((x) => value(x.trim()));
    if (all.length && all.every((x) => x !== undefined)) out.set(name, all as number[]);
  }
  return out;
}

export interface SketchPin { pin: number; name: string; called?: string; pullup: boolean; use: Set<"out" | "in" | "analog" | "pwm"> }

/** The pins a sketch uses, by the calls it makes. `unread`: a call whose pin could not be worked out from the text. */
export function pinsOf(code: string, v: Variant): { pins: SketchPin[]; unread: boolean } {
  const nums = numbersOf(code, v);
  const pins = new Map<number, SketchPin>();
  let unread = false;
  const nameOf = (p: number) => { const a = v.analog.indexOf(p); return a >= 0 && !(v.name === "an ESP32") ? `A${a}` : `D${p}`; };
  const note = (arg: string, use: "out" | "in" | "analog" | "pwm", pullup = false) => {
    const word = arg.trim().replace(/^\(\s*\w+\s*\)\s*/, "");
    const base = /^(\w+)\s*\[/.exec(word)?.[1] ?? word;
    let got = /^\w+$/.test(base) ? (nums.get(base) ?? numbersOf(`#define dplx ${base}\n`, v).get("dplx")) : undefined;
    if (!got) { if (word) unread = true; return; }
    if (use === "analog" && v.a0as0) got = got.map((p) => (p < 8 ? v.analog[p] ?? p : p));
    for (const [i, p] of got.entries()) {
      if (p < 0 || p > 63) continue;
      const at = pins.get(p) ?? { pin: p, name: nameOf(p), pullup: false, use: new Set() };
      at.use.add(use);
      at.pullup ||= pullup;
      if (nums.has(base) && !at.called && !/^(?:LED_BUILTIN|A\d+|D\d+)$/.test(base)) at.called = got.length > 1 ? `${base}_${i}` : base;
      pins.set(p, at);
    }
  };
  for (const m of code.matchAll(/\bpinMode\s*\(\s*([^,()]+(?:\[[^\]]*\])?)\s*,\s*(\w+)\s*\)/g)) note(m[1]!, m[2] === "OUTPUT" ? "out" : "in", m[2] === "INPUT_PULLUP");
  for (const m of code.matchAll(/\bdigitalWrite\s*\(\s*([^,()]+)\s*,/g)) note(m[1]!, "out");
  for (const m of code.matchAll(/\bdigitalRead\s*\(\s*([^,()]+)\s*\)/g)) note(m[1]!, "in");
  for (const m of code.matchAll(/\banalogRead\s*\(\s*([^,()]+)\s*\)/g)) note(m[1]!, "analog");
  for (const m of code.matchAll(/\b(?:analogWrite|tone|ledcAttach|ledcAttachPin)\s*\(\s*([^,()]+)\s*,/g)) note(m[1]!, "pwm");
  for (const m of code.matchAll(/\.attach\s*\(\s*([^,()]+)\s*[,)]/g)) note(m[1]!, "pwm");
  return { pins: [...pins.values()].sort((a, b) => a.pin - b.pin), unread };
}

/** The size of the screen and the number of LEDs, as the sketch gives them to its library. */
export function drawnBy(code: string, v: Variant): { screen?: ScreenSpec; leds?: number; sh1106: boolean; lcd: boolean } {
  const nums = numbersOf(code, v);
  const num = (w: string | undefined) => (w === undefined ? undefined : nums.get(w)?.[0] ?? (/^\d+$/.test(w) ? Number(w) : undefined));
  const oled = /\bAdafruit_(?:SSD1306|SH1106G?)\s+\w+\s*(?:=\s*Adafruit_\w+\s*)?\(\s*(\w+)\s*,\s*(\w+)/.exec(code);
  const w = num(oled?.[1]), h = num(oled?.[2]);
  const u8 = /\bU8G2_\w+?_(\d+)X(\d+)_/.exec(code);
  const size = u8 ? [Number(u8[1]), Number(u8[2])] : w && h ? [w, h] : undefined;
  // A character display is drawn on a screen of 10x16 pixels a letter.
  const lcd = /\bLiquidCrystal(?:_I2C)?\s+\w+/.test(code);
  const letters = /\bLiquidCrystal_I2C\s+\w+\s*\(\s*\w+\s*,\s*(\w+)\s*,\s*(\w+)/.exec(code) ?? /\.begin\s*\(\s*(\w+)\s*,\s*(\w+)\s*\)/.exec(code);
  const cells = [num(letters?.[1]) ?? 16, num(letters?.[2]) ?? 2] as const;
  if (lcd) return { screen: { width: Math.min(40, Math.max(8, cells[0])) * 10, height: Math.min(4, Math.max(1, cells[1])) * 16, mono: true, from: "the sketch" }, sh1106: false, lcd };
  const pixels = num(/\bAdafruit_NeoPixel\s+\w+\s*(?:=\s*Adafruit_NeoPixel\s*)?\(\s*(\w+)/.exec(code)?.[1]) ?? num(/\baddLeds\s*<[^>]*>\s*\(\s*\w+\s*,\s*(\w+)/.exec(code)?.[1]);
  return {
    ...(size && size[0]! <= 128 && size[1]! <= 64 && size[1]! % 8 === 0 && size[0]! >= 8 && size[1]! >= 8 ? { screen: { width: size[0]!, height: size[1]!, mono: true, from: "the sketch" } } : {}),
    ...(pixels && pixels <= 1024 ? { leds: pixels } : {}), sh1106: /SH1106/.test(code), lcd,
  };
}

/**
 * The sketch as the C++ file Arduino's builder makes of it. Each .ino keeps its own line numbers, so an error is
 * named by the person's file and line.
 */
export function sketchCpp(files: { file: string; text: string }[]): string {
  const at = (file: string, line: number) => `#line ${line} ${JSON.stringify(file)}\n`;
  const protos: string[] = [];
  let first: { file: number; index: number } | undefined;
  for (const [n, f] of files.entries()) {
    const code = codeOnly(f.text);
    // Only what stands outside every pair of braces: its contents are blanked, the braces kept.
    let depth = 0;
    const top = [...code].map((c) => { if (c === "}") depth--; const keep = depth <= 0 || c === "\n"; if (c === "{") depth++; return keep ? c : " "; }).join("");
    for (const m of top.matchAll(/(^|[;}\n])([ \t]*(?!(?:else|return|typedef|using|namespace|class|struct\s+\w+\s*\{|enum|template|extern|#)\b)(?:[A-Za-z_][\w:]*(?:<[^<>;{}()]*>)?[ \t\n]*[*&]*[ \t\n]+[*&]*)+[*&]*([A-Za-z_]\w*)[ \t]*\(([^(){};]*(?:\([^()]*\)[^(){};]*)*)\))\s*\{/g)) {
      const index = m.index + m[1]!.length;
      if (!first) first = { file: n, index };
      // A default argument may be given once only, and a line of a template is no function of its own.
      if (/=/.test(m[4]!) || /\btemplate\s*<[^>]*>\s*$/.test(top.slice(0, index))) continue;
      protos.push(`${f.text.slice(index, index + m[2]!.length).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, " ").replace(/\s+/g, " ").trim()};`);
    }
  }
  const out = ["#include <Arduino.h>\n"];
  for (const [n, f] of files.entries()) {
    if (first?.file !== n) { out.push(at(f.file, 1), f.text, "\n"); continue; }
    // Before the line the first function starts on.
    let cut = first.index;
    while (cut > 0 && f.text[cut - 1] !== "\n") cut--;
    const line = f.text.slice(0, cut).split("\n").length;
    out.push(at(f.file, 1), f.text.slice(0, cut), "\n", ...protos.map((p) => `${at(f.file, line)}${p}\n`), at(f.file, line), f.text.slice(cut), "\n");
  }
  return out.join("");
}

// ── Libraries ───────────────────────────────────────────────────────────────────────────────────────────────────

/** Libraries fetched when the person has no copy: their makers' own files at a fixed version and commit (BSD and MIT licensed). */
const FETCHED: { header: string; name: string; repo: string; tag: string; commit: string }[] = [
  { header: "Adafruit_GFX.h", name: "Adafruit_GFX_Library", repo: "https://github.com/adafruit/Adafruit-GFX-Library", tag: "2.0.1", commit: "2f0b8dfb1ac8f1d8efefe6eca3d9b04dd8df4cf3" },
  { header: "Adafruit_SSD1306.h", name: "Adafruit_SSD1306", repo: "https://github.com/adafruit/Adafruit_SSD1306", tag: "2.5.18", commit: "67dee7c809a9b1442362f1ba331cf4105e222526" },
  { header: "Adafruit_I2CDevice.h", name: "Adafruit_BusIO", repo: "https://github.com/adafruit/Adafruit_BusIO", tag: "1.17.4", commit: "3b8364267c3ee6e16bad91bc2101aefbd5b5915f" },
];
/** Headers of the C and C++ libraries and of chips' own code: not looked for among Arduino libraries. */
const SYSTEM = /^(?:std\w+|string|strings|math|ctype|limits|float|time|errno|assert|setjmp|signal|locale|wchar|inttypes|stdarg|sys\/\w+)\.h$|^[a-z_]+$/;

/** The folders of libraries on this computer, nearest first. */
function libraryRoots(dir: string, home = os.homedir()): string[] {
  const deps = path.join(dir, ".pio", "libdeps");
  const envs = existsSync(deps) ? readdirSync(deps).map((e) => path.join(deps, e)) : [];
  return [path.join(dir, "lib"), path.join(dir, "libraries"), ...envs, path.join(home, "Arduino", "libraries"), path.join(home, "Documents", "Arduino", "libraries"), path.join(home, ".arduino15", "libraries")].filter((d) => existsSync(d));
}

interface Library { name: string; dir: string; include: string; sources: string[]; fetched?: boolean }

/** A library's folder: headers in src (with every folder below it built) or, in the old layout, beside the examples. */
async function libraryAt(dir: string, name: string): Promise<Library> {
  const src = path.join(dir, "src");
  const modern = existsSync(src);
  const include = modern ? src : dir;
  const sources: string[] = [];
  const walk = async (d: string, depth: number): Promise<void> => {
    for (const it of await readdir(d, { withFileTypes: true }).catch(() => [])) {
      if (sources.length > 600) return;
      const f = path.join(d, it.name);
      if (it.isDirectory() && depth < 6 && !/^\.|^(?:examples?|extras?|tests?|docs)$/i.test(it.name) && (modern || it.name === "utility")) await walk(f, depth + 1);
      else if (it.isFile() && /\.(?:c|cc|cpp|cxx)$/.test(it.name)) sources.push(f);
    }
  };
  await walk(include, 0);
  return { name, dir, include, sources: sources.sort() };
}

const includesOf = (text: string): string[] => [...text.matchAll(/^[ \t]*#[ \t]*include[ \t]*[<"]([\w./+-]+)[>"]/gm)].map((m) => m[1]!);

/** Every library the given sources need, with the libraries those need; `missing`: headers no library here has. */
async function librariesFor(dir: string, own: { file: string; text: string }[], home = os.homedir()): Promise<{ libraries: Library[]; missing: string[]; problem?: string }> {
  const index = new Map<string, { dir: string; name: string }>();
  for (const root of libraryRoots(dir, home)) {
    for (const it of await readdir(root, { withFileTypes: true }).catch(() => [])) {
      if (!it.isDirectory()) continue;
      const at = path.join(root, it.name);
      for (const inc of [path.join(at, "src"), at]) for (const h of await readdir(inc).catch(() => [])) if (/\.h(?:pp)?$/.test(h) && !index.has(h)) index.set(h, { dir: at, name: it.name });
    }
  }
  const local = new Set(own.map((f) => path.basename(f.file)));
  const libraries = new Map<string, Library>();
  const missing = new Set<string>();
  const seen = new Set<string>();
  const queue: { header: string; from?: Library }[] = own.flatMap((f) => includesOf(codeKeepingIncludes(f.text)).map((header) => ({ header })));
  while (queue.length) {
    const { header, from } = queue.shift()!;
    if (header in CORE_HEADERS || SYSTEM.test(header) || seen.has(header)) continue;
    const base = path.basename(header);
    if (from ? existsSync(path.join(from.include, header)) || from.sources.some((s) => path.basename(s) === base) || existsSync(path.join(from.include, "utility", base)) : local.has(base) || own.some((f) => existsSync(path.resolve(path.dirname(f.file), header)))) continue;
    seen.add(header);
    let found = index.get(header) ?? index.get(base);
    let fetched = false;
    if (!found) {
      const known = FETCHED.find((k) => k.header === header);
      if (known) {
        const got = await fetchLibrary(known, home);
        if (typeof got !== "string") return { libraries: [], missing: [], problem: got.problem };
        found = { dir: got, name: known.name };
        fetched = true;
      }
    }
    // A library asks for other boards' headers under conditions that are not met here: only the sketch's own are said.
    if (!found) { if (!from) missing.add(header); continue; }
    if (libraries.has(found.dir)) continue;
    const lib = { ...(await libraryAt(found.dir, found.name)), ...(fetched ? { fetched } : {}) };
    libraries.set(found.dir, lib);
    const headers = (await readdir(lib.include).catch(() => [])).filter((h) => /\.h(?:pp)?$/.test(h)).map((h) => path.join(lib.include, h));
    for (const f of [...headers, ...lib.sources].slice(0, 200)) for (const h of includesOf((await readRegular(f, MAX_BYTES).catch(() => "")) ?? "")) queue.push({ header: h, from: lib });
  }
  return { libraries: [...libraries.values()], missing: [...missing] };
}
/** Comments out, so that an include that is commented out asks for nothing; strings stay, as an include's name is one. */
const codeKeepingIncludes = (text: string) => text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, " "));

/** Fetches one of the known libraries once for this computer, whole or not at all. */
async function fetchLibrary(k: { name: string; repo: string; tag: string; commit: string }, home: string): Promise<string | { problem: string }> {
  const root = path.join(home, ".deployable", "arduino");
  const to = path.join(root, `${k.name}-${k.tag}`);
  if (existsSync(path.join(to, "library.properties"))) return to;
  await mkdir(root, { recursive: true });
  const part = `${to}.${process.pid}.part`;
  await rm(part, { recursive: true, force: true });
  const r = await run("git", ["-c", "core.hooksPath=/dev/null", "-c", "advice.detachedHead=false", "clone", "-q", "--depth", "1", "--branch", k.tag, k.repo, part], { cwd: root, timeoutMs: 120_000 });
  if (r.exitCode !== 0) {
    await rm(part, { recursive: true, force: true });
    return { problem: `The library ${k.name} ${k.tag} is not on this computer and could not be fetched from ${k.repo}: ${r.spawnError ?? r.output.trim().split("\n").pop() ?? "no answer"}. Install it in the Arduino IDE or put it in the project's lib folder, then run again.` };
  }
  // A tag can be moved to other code: only the commit it named when this was written is used.
  const got = await run("git", ["-c", "core.hooksPath=/dev/null", "-C", part, "rev-parse", "HEAD"], { cwd: root, timeoutMs: 10_000 });
  if (got.output.trim() !== k.commit) {
    await rm(part, { recursive: true, force: true });
    return { problem: `The library ${k.name} at ${k.repo} is not release ${k.tag} as Deployable knows it (expected commit ${k.commit}), so it was not used. Install it in the Arduino IDE or put it in the project's lib folder, then run again.` };
  }
  await rename(part, to).catch(async (e: Error) => { await rm(part, { recursive: true, force: true }); if (!existsSync(to)) throw e; });
  return to;
}

// ── The program made of it ──────────────────────────────────────────────────────────────────────────────────────

export interface MadeSketch {
  /** The folder of the program the simulated run builds. */
  app: string;
  /** Extra pins and parts for the simulated board. */
  overlay: string;
  screen?: ScreenSpec;
  leds?: number;
  notes: string[];
  variant: Variant;
  /** Analogue inputs in the order of the converter's channels, by the names a run is given them. */
  channels: { name: string; called?: string }[];
}

const cmakeQuote = (s: string) => `"${s.replace(/[\\"$;]/g, (c) => `\\${c}`)}"`;

/** Writes the program into .deployable/sketch. A string is what stands in the way, in words for the reader. */
export async function makeSketch(dir: string, board?: string): Promise<MadeSketch | { problem: string; notSupported?: boolean }> {
  const found = await sketchOf(dir);
  if (!found) return { problem: "There is no Arduino sketch here." };
  // The files as they are on disk; a link that leads out of the project is not followed.
  const root = await realpath(found.root);
  const variant = variantOf(board ?? found.board);
  const own: { file: string; text: string; ino: boolean }[] = [];
  const add = async (file: string, ino: boolean) => { const text = await readRegular(file, MAX_BYTES).catch(() => undefined); if (text !== undefined) own.push({ file, text, ino }); };
  for (const n of found.inos) await add(path.join(root, n), true);
  const walk = async (d: string, depth: number): Promise<void> => {
    for (const it of (await readdir(d, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      if (own.length > 200) return;
      if (it.isDirectory() && depth < 5 && !/^\.|^(?:build|lib|libraries|tests?|examples?|data)$/i.test(it.name) && (found.root !== dir || depth > 0 || it.name === "src")) await walk(path.join(d, it.name), depth + 1);
      else if (it.isFile() && /\.(?:c|cc|cpp|cxx|h|hpp)$/.test(it.name)) await add(path.join(d, it.name), false);
    }
  };
  await walk(root, 0);
  const headers = found.root !== dir && existsSync(path.join(dir, "include")) ? [path.join(dir, "include")] : [];
  for (const inc of headers) for (const n of await readdir(inc)) if (/\.h(?:pp)?$/.test(n)) await add(path.join(inc, n), false);
  const code = own.map((f) => codeOnly(f.text)).join("\n");
  if (!/\bvoid\s+setup\s*\(/.test(code) || !/\bvoid\s+loop\s*\(/.test(code)) return { problem: "The sketch has no setup() and loop(): every Arduino program needs both." };

  const libs = await librariesFor(dir, own);
  if (libs.problem) return { problem: libs.problem };
  if (libs.missing.length) return { notSupported: true, problem: `the librar${libs.missing.length === 1 ? "y" : "ies"} the sketch includes as ${libs.missing.map((h) => `<${h}>`).join(", ")}` };

  const { pins, unread } = pinsOf(code, variant);
  const drawn = drawnBy(code, variant);
  const analog = pins.filter((p) => p.use.has("analog"));
  const usesAll = unread || !analog.length;
  const adcPins = [...new Set([...analog.map((p) => p.pin), ...(usesAll ? variant.analog : [])])].slice(0, 16);
  const adcName = (p: number) => pins.find((x) => x.pin === p)?.name ?? (variant.name === "an ESP32" ? `D${p}` : `A${variant.analog.indexOf(p)}`);

  const file = (...rel: string[]) => canvasPath(dir, "sketch", ...rel);
  const put = async (rel: string[], text: string) => { const f = await file(...rel); if ((await readRegular(f, 8 * MAX_BYTES).catch(() => undefined)) !== text) await writeWhole(f, text); };
  const analogNames = variant.name === "an ESP32" ? "#define A0 36\n#define A3 39\n#define A4 32\n#define A5 33\n#define A6 34\n#define A7 35\n" : variant.analog.map((p, i) => `#define A${i} ${p}\n`).join("");
  // A0 as the channel's own number (analogRead(0)) works only where the converter's channels stand in that order.
  const adcOrder = variant.a0as0 ? variant.analog.slice(0, 16) : adcPins;
  await put(["core", "deployable_board.h"], `/* Written by Deployable: the pins of ${variant.name}. */
#pragma once
#define LED_BUILTIN ${variant.led}
#define BUILTIN_LED LED_BUILTIN
${analogNames}#define NUM_DIGITAL_PINS 64
#define NUM_ANALOG_INPUTS ${variant.analog.length}
#define SDA 18
#define SCL 19
#define SS 10
#define MOSI 11
#define MISO 12
#define SCK 13
#define DEPLOYABLE_ADC_BITS ${variant.adcBits}
#define DEPLOYABLE_ADC_PINS { ${adcOrder.join(", ")} }
#define DEPLOYABLE_A0_AS_0 ${variant.a0as0 ? 1 : 0}
#define DEPLOYABLE_PWM_US ${variant.pwmUs}
`);
  for (const [name, text] of Object.entries(CORE_HEADERS)) await put(["core", ...name.split("/")], text);
  for (const [name, text] of Object.entries(CORE_SOURCES)) await put(["core", name], text);
  const inos = own.filter((f) => f.ino);
  if (inos.length) await put(["sketch.cpp"], sketchCpp(inos));
  const included = new Set([...own, ...libs.libraries.length ? [{ text: "#include <Wire.h>" }] : []].flatMap((f) => includesOf(codeKeepingIncludes(f.text))));
  const uses = (h: string) => included.has(h);
  await put(["prj.conf"], `CONFIG_CPP=y\nCONFIG_STD_CPP17=y\nCONFIG_REQUIRES_FULL_LIBCPP=y\nCONFIG_GPIO=y\nCONFIG_ADC=y\nCONFIG_PWM=y\nCONFIG_SENSOR=y\n${drawn.lcd ? "CONFIG_DISPLAY=y\nCONFIG_CHARACTER_FRAMEBUFFER=y\nCONFIG_HEAP_MEM_POOL_SIZE=16384\n" : uses("Wire.h") ? "CONFIG_DISPLAY=y\n" : ""}${uses("Adafruit_NeoPixel.h") || uses("FastLED.h") ? "CONFIG_LED_STRIP=y\n" : ""}CONFIG_PRINTK=y\nCONFIG_MAIN_STACK_SIZE=65536\n`);
  const sources = own.filter((f) => !f.ino && /\.(?:c|cc|cpp|cxx)$/.test(f.file)).map((f) => f.file);
  await put(["CMakeLists.txt"], `# Written by Deployable: the sketch with Deployable's Arduino core, for the simulated board.
cmake_minimum_required(VERSION 3.20.0)
find_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})
project(sketch LANGUAGES C CXX)
target_include_directories(app PRIVATE core ${[root, ...headers, ...libs.libraries.flatMap((l) => [l.include, ...(existsSync(path.join(l.include, "utility")) ? [path.join(l.include, "utility")] : [])])].map(cmakeQuote).join(" ")})
target_sources(app PRIVATE ${[...Object.keys(CORE_SOURCES).map((s) => `core/${s}`), ...(inos.length ? ["sketch.cpp"] : [])].join(" ")} ${[...sources, ...libs.libraries.flatMap((l) => l.sources)].map(cmakeQuote).join(" ")})
target_compile_definitions(app PRIVATE ARDUINO=10819 ARDUINO_ARCH_ZEPHYR DEPLOYABLE_SIM=1${drawn.lcd ? " DEPLOYABLE_LCD=1" : ""} DEPLOYABLE_SH1106=${drawn.sh1106 ? 1 : 0})
# As Arduino builds a sketch: what a stricter compiler would refuse is let through, and warnings are not shown.
target_compile_options(app PRIVATE -w $<$<COMPILE_LANGUAGE:CXX>:-fpermissive>)
`);

  const label = (s: string) => s.replace(/["\\\n]/g, "");
  const node = (p: SketchPin) => `\t\t${p.name}: ${p.called && p.called !== p.name ? p.called.slice(0, 30) : `pin_${p.pin}`} { gpios = <&${p.pin < 32 ? "gpio0" : "deployable_gpio1"} ${p.pin % 32} ${p.pullup ? "GPIO_ACTIVE_LOW" : "GPIO_ACTIVE_HIGH"}>; label = "${label(p.called ?? (p.pin === variant.led ? "LED_BUILTIN" : p.name))}"; };\n`;
  // Where the text does not say every pin, the first twenty are named, so that whichever the sketch uses is.
  const all = unread ? [...pins, ...Array.from({ length: 20 }, (_, i) => i).filter((i) => !pins.some((p) => p.pin === i)).map((i): SketchPin => ({ pin: i, name: variant.analog.includes(i) && variant.a0as0 ? `A${variant.analog.indexOf(i)}` : `D${i}`, pullup: false, use: new Set() }))].sort((a, b) => a.pin - b.pin) : pins;
  const overlay = `/* Written by Deployable: the pins of the sketch, by the names Arduino gives them. */
/delete-node/ &led0;
/ {
	aliases { /delete-property/ led0; };
	deployable_gpio1: gpio_emul_1 { compatible = "zephyr,gpio-emul"; status = "okay"; rising-edge; falling-edge; high-level; low-level; gpio-controller; #gpio-cells = <2>; };
${all.length ? `	deployable_pins {\n\t\tcompatible = "gpio-leds";\n${all.map(node).join("")}\t};\n` : ""}};
&adc0 { nchannels = <16>; ref-internal-mv = <${variant.mv}>; ref-vdd-mv = <${variant.mv}>; };
`;
  const notes = [
    `This is the sketch itself, compiled for this computer with Deployable's Arduino core, with the pin numbers of ${variant.name}${(board ?? found.board) ? "" : " (no board was named)"}.`,
    ...(eightBit(variant) ? ["On such a board int holds up to 32767 and long up to 2147483647; here both hold more, so a number that overflows there does not show here."] : []),
    ...libs.libraries.filter((l) => l.fetched).map((l) => `The library ${l.name} is its maker's own copy, which Deployable fetched and keeps in ~/.deployable/arduino.`),
  ];
  return { app: path.dirname(await file("prj.conf")), overlay, ...drawn, notes, variant, channels: adcOrder.map((p) => ({ name: adcName(p), ...(pins.find((x) => x.pin === p)?.called ? { called: pins.find((x) => x.pin === p)!.called! } : {}) })) };
}

/** The run's inputs with the sketch's names for its analogue inputs (A0, potPin) as the converter's channels. */
export function toChannels(s: MadeSketch, inputs: Stimulus[] | undefined): Stimulus[] | undefined {
  return inputs?.map((i) => {
    if (i.millivolts === undefined) return i;
    const ch = s.channels.findIndex((c) => c.name === i.name || c.called === i.name);
    return ch >= 0 ? { ...i, name: `ain${ch}` } : i;
  });
}

/** The recorded run with the sketch's names back: analogue inputs by their pin, PWM outputs by theirs. */
export function toSketchNames(s: MadeSketch, run: SignalRun, board: BoardPins): SignalRun {
  const pwm = (n: string) => { const k = /^pwm_led(\d+)$/.exec(n); if (!k) return n; const p = Number(k[1]); return board.pins.find((x) => x.pin === p % 32 && x.port === (p < 32 ? "gpio0" : "deployable_gpio1"))?.name ?? `D${p}`; };
  const ain = (n: string) => { const k = /^ain(\d+)$/.exec(n); return k ? s.channels[Number(k[1])]?.name ?? n : n; };
  return { ...run, ...(run.pwm ? { pwm: run.pwm.map((e) => ({ ...e, name: pwm(e.name) })) } : {}), ...(run.analog ? { analog: run.analog.map((e) => ({ ...e, name: ain(e.name) })) } : {}) };
}
