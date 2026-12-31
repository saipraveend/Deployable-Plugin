/**
 * The workbench: one self-contained page per project. At the top, what was found (how many requirements passed)
 * and the stages of the work; then Deployable, drawn as a development board whose lamps, buttons and dials play the
 * recorded run back beside a logic-analyser timeline and the serial console; then the requirements (each with the
 * person's words it comes from and what showed it), the code, and the log of every build and run.
 *
 * It is written from the record alone, after `plan` and after every `verify`, so whoever has it open sees the same
 * page fill in. Nothing on it is a model's judgement unless it says so. It is one complete HTML document that loads
 * nothing it needs from elsewhere (fonts are optional), so it shows the same as a file in a browser and as an
 * artifact beside the chat in Claude, where an agent publishes it as it is.
 */
import { realpathSync } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { STEP_NAME, canvasState, removeCanvasFile, stepName, readEvidenceOutput, readRequest, type Evidence, type EvidenceLevel, type Link, type RequestRecord, type RequirementStatus, type RequirementView } from "./canvas.js";
import { cleanDeep, cleanOutput, hasHidden, revealHidden } from "./clean.js";
import { parseStated, refsOf, type Stated } from "./rules.js";
import { canvasPath, canvasPathForRead, readRegular, readRegularBytes, writeWhole } from "./safefs.js";
import { hideSecretValues } from "./experience.js";
import { firmwareFor, readTarget } from "./target.js";
import { FOOTPRINT_CSS, FOOTPRINT_JS, footprintOf, footprintView } from "./footprint.js";
import { LOAD_CSS, loadSection, type LoadWay } from "./loader.js";
import { boardFullName } from "./build.js";
import { readLight, type Mode } from "./light.js";
import { madeSteps, type MadeStep, type StepState } from "./made.js";
import type { BoardPins, CheckResult, SignalRun } from "./signals.js";
import { SENSOR_CHANNELS, lineText } from "./signals.js";
import { LIVE_CSS, LIVE_PAGE_JS, isLiveRecord, liveView, type LiveParts, type LiveRecord } from "./livepage.js";

/**
 * Text as it goes into the page. Much of it comes from outside (what a program printed, a build log, names in a
 * recording, a file a repository brought with it), and the page is published for others to open: escape sequences
 * and characters that hide or reorder text are taken out first, then it is escaped for HTML.
 */
const esc = (s: unknown): string => cleanOutput(String(s ?? "")).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/** A figure as it goes into the page: a number, whatever was stored. */
const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const WHERE: Record<EvidenceLevel, string> = { host: "on the build computer", simulated: "in a simulated run, not on hardware", traced: "in a traced run of the image, not on hardware", hardware: "on real hardware" };
const STATUS: Record<RequirementStatus, [string, string]> = { verified: ["Passed", "ok"], failing: ["Failed", "bad"], inconclusive: ["Not decided", "todo"], stale: ["Out of date", "todo"], open: ["Not shown", "idle"], "not-supported": ["Not checked", "idle"] };

/**
 * Text as the page shows it: the project's folder written as "." and the home folder as "~". A page is published
 * and may be shared, and a full path names the person's account (/Users/<name>/…). A folder is known by more than
 * one spelling (as given, made absolute, with its links resolved, and on Windows with either slash), and each is
 * replaced, the longest first so the project's folder is not cut short to the home folder it is in.
 */
function pathTidier(dir: string, home: string): (text: string) => string {
  const real = (d: string): string => { try { return realpathSync(d); } catch { return d; } };
  const spellings = (d: string): string[] => (d ? [d, path.resolve(d), real(d)] : []).flatMap((x) => (x.includes("\\") ? [x, x.replace(/\\/g, "/")] : [x])).map((x) => (x.length > 1 ? x.replace(/[\\/]+$/, "") : x));
  const pairs = [...spellings(dir).map((d) => [d, "."] as const), ...spellings(home).map((d) => [d, "~"] as const)]
    .filter(([d]) => d.length > 1)
    .filter(([d], i, all) => all.findIndex(([x]) => x === d) === i)
    .sort((a, b) => b[0].length - a[0].length)
    // Not inside a longer name: /home/al is not the start of /home/alice.
    .map(([d, to]) => [new RegExp(`${reEsc(d)}(?![A-Za-z0-9_-])`, process.platform === "win32" ? "gi" : "g"), to] as const);
  return (text) => pairs.reduce((out, [re, to]) => out.replace(re, to), text);
}
export function tidyPaths(text: string, dir: string, home = os.homedir()): string {
  return pathTidier(dir, home)(text);
}

/** A board that is itself a program on this computer (Zephyr's QEMU targets, native_sim): nothing to copy a file onto. */
export const isEmulatedBoard = (board: string): boolean => /^(?:qemu_|native_|unit_testing)/i.test(board);

export interface SavedSignals { evidence: string; run: SignalRun; board?: BoardPins; checks: CheckResult[] }

const MAX_SIGNALS_BYTES = 48 * 1024 * 1024;
/** The longest run the page plays: far above any simulated run, and long enough for a capture left on overnight. */
const MAX_RUN_SECONDS = 1_000_000;
const MAX_NAME = 64;
const MAX_CHECK_TEXT = 4000;

/**
 * Whether a value read from signals.json has the shape Deployable writes, to the last field the page uses. The file
 * can come with someone else's repository, and the page puts its figures into arithmetic and its words into HTML:
 * a file that is off in any part is not used at all.
 */
function isSavedSignals(x: unknown): x is SavedSignals {
  const obj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
  const time = (v: unknown): boolean => fin(v) && v >= 0;
  const side = (v: unknown): boolean => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 4096;
  const name = (v: unknown): boolean => typeof v === "string" && v.length > 0 && v.length <= MAX_NAME;
  const list = (v: unknown, each: (e: Record<string, unknown>) => boolean): boolean => Array.isArray(v) && v.every((e) => obj(e) && each(e));
  const maybe = (v: unknown, ok: (v: unknown) => boolean): boolean => v === undefined || ok(v);
  if (!obj(x) || typeof x.evidence !== "string" || !/^E\d{1,9}$/.test(x.evidence)) return false;
  const run = x.run;
  if (!obj(run) || !fin(run.seconds) || !(run.seconds > 0) || run.seconds > MAX_RUN_SECONDS) return false;
  const pin = (e: Record<string, unknown>) => name(e.name) && time(e.ms) && (e.level === 0 || e.level === 1) && maybe(e.waiting, (w) => typeof w === "boolean");
  if (!list(run.pins, pin) || !list(run.inputs, pin)) return false;
  if (!list(run.lines, (e) => typeof e.text === "string" && maybe(e.source, (s) => typeof s === "string") && maybe(e.ms, time))) return false;
  if (!maybe(run.pwm, (v) => list(v, (e) => name(e.name) && time(e.ms) && fin(e.periodUs) && fin(e.pulseUs)))) return false;
  if (!maybe(run.analog, (v) => list(v, (e) => name(e.name) && time(e.ms) && fin(e.mv)))) return false;
  if (!maybe(run.names, (v) => Array.isArray(v) && v.every(name))) return false;
  if (!maybe(run.sensors, (v) => list(v, (e) => name(e.name) && name(e.channel) && time(e.ms) && fin(e.value) && maybe(e.rampMs, time)))) return false;
  if (!maybe(run.typed, (v) => list(v, (e) => time(e.ms) && typeof e.text === "string" && e.text.length <= 4000))) return false;
  // The pictures of a screen are unpacked by the page's own script: only base64 and hex, of a size that fits the screen named.
  if (!maybe(run.screens, (v) => list(v, (e) => (e.name === "display" || e.name === "strip") && side(e.width) && side(e.height) && Array.isArray(e.at) && e.at.every(time)
    && maybe(e.frames, (f) => obj(f) && Array.isArray(f.at) && f.at.length <= 1000 && f.at.every(time) && maybe(f.palette, (p) => typeof p === "string" && p.length <= 6 * 256 && p.length % 6 === 0 && /^[0-9a-f]*$/.test(p)) && typeof f.data === "string" && f.data.length <= 4_000_000 && /^[A-Za-z0-9+/]*={0,2}$/.test(f.data))))) return false;
  if (!list(x.checks, (e) => typeof e.text === "string" && e.text.length <= MAX_CHECK_TEXT && typeof e.pass === "boolean")) return false;
  return maybe(x.board, (b) => obj(b) && list(b.pins, (e) => name(e.name) && maybe(e.label, (l) => typeof l === "string" && l.length <= 200)));
}

/**
 * The last run as the page plays it. Undefined when there is none, when the file is not a regular file inside the
 * project's own .deployable (a link is never read through), or when it is not in the shape writeSignals writes.
 */
export async function readSignals(dir: string, file = "signals.json"): Promise<SavedSignals | undefined> {
  try {
    const at = await canvasPathForRead(dir, file);
    const text = at ? await readRegular(at, MAX_SIGNALS_BYTES) : undefined;
    if (text === undefined) return undefined;
    const value: unknown = JSON.parse(text);
    return isSavedSignals(value) ? value : undefined;
  } catch { return undefined; }
}
export async function writeSignals(dir: string, s: SavedSignals): Promise<void> {
  await writeWhole(await canvasPath(dir, "signals.json"), JSON.stringify({ ...s, run: slimRun(s.run) }) + "\n");
}

/** A pin with more changes than this is kept for the page as its high time in each slice of the run (see slimRun). */
const KEEP_CHANGES = 20_000;
/**
 * A run is read whole, up to about a million pin changes, and its checks are decided from every one of them. The page
 * draws a pin with more than DENSE changes as BINS bands of the time it spent high, so a pin busier than KEEP_CHANGES
 * is kept here as that high time in each of BINS × 25 slices: a pulse at the start of each slice, as long as the
 * pin was high in it. It draws and plays as the raw changes do, and signals.json stays small.
 */
export function slimRun(run: SignalRun): SignalRun {
  const slices = BINS * 25; // at most 12,000 changes kept for a pin, fewer than KEEP_CHANGES
  const total = Math.max(1, runSeconds(run.seconds) * 1000);
  const w = total / slices;
  const slim = (events: SignalRun["pins"]): SignalRun["pins"] => {
    const byName = new Map<string, SignalRun["pins"]>();
    for (const e of events) {
      const list = byName.get(e.name);
      if (list) list.push(e);
      else byName.set(e.name, [e]);
    }
    if (![...byName.values()].some((l) => l.length > KEEP_CHANGES)) return events;
    const out: SignalRun["pins"] = [];
    for (const [name, list] of byName) {
      if (list.length <= KEEP_CHANGES) { out.push(...list); continue; }
      // The same reading of the changes as binary(): the level before the first, then a flip at each.
      const ev = list.filter((e, i) => i === 0 || e.level !== list[i - 1]!.level);
      const atStart = ev.filter((e) => e.ms <= 0).pop();
      const v0 = atStart ? atStart.level : ((1 - ev[0]!.level) as 0 | 1);
      const high = new Float64Array(slices);
      const fill = (a: number, b: number) => {
        for (let i = Math.floor(a / w); i < slices && i * w < b; i++) high[i]! += Math.max(0, Math.min(b, (i + 1) * w) - Math.max(a, i * w));
      };
      let level: number = v0;
      let from = 0;
      for (const at of [...ev.filter((e) => e.ms > 0).map((e) => e.ms), total]) { if (level) fill(from, Math.min(at, total)); from = at; level = 1 - level; }
      // The level at 0 ms is the first slice's: binary() reads the change at 0 ms as the level before the first flip.
      let now: 0 | 1 = high[0]! / w > 0.0005 ? 1 : 0;
      out.push({ name, ms: 0, level: now });
      const set = (ms: number, to: 0 | 1) => { if (now !== to) { out.push({ name, ms: Math.round(ms * 1e4) / 1e4, level: to }); now = to; } };
      for (let i = 0; i < slices; i++) {
        const share = high[i]! / w;
        if (share >= 0.9995) set(i * w, 1);
        else if (share <= 0.0005) set(i * w, 0);
        else { set(i * w, 1); set(i * w + high[i]!, 0); }
      }
    }
    return out;
  };
  return { ...run, pins: slim(run.pins), inputs: slim(run.inputs) };
}

/**
 * A run's length as the page reckons with it: a positive, finite number of seconds. The page divides by it and steps
 * along it, so a length of 0, or one that is not a number, would never finish drawing.
 */
const runSeconds = (seconds: unknown): number => (typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 1e9) : 0.001);

/** The comparison verify left (see existing.ts), held to its shape and to runs of this computer; anything else draws nothing. */
interface Compared { before: string; seconds: number; inputs: number; rows: { signal: string; same: boolean; before: string; after: string }[] }
async function readCompared(dir: string, known: (id: string) => boolean): Promise<Compared | undefined> {
  try {
    const at = await canvasPathForRead(dir, "compare.json");
    const x = JSON.parse((at ? await readRegular(at, 1024 * 1024) : undefined) ?? "null") as { before?: unknown; seconds?: unknown; inputs?: unknown; differences?: unknown } | null;
    if (!x || typeof x.before !== "string" || !/^E\d{1,9}$/.test(x.before) || !known(x.before) || typeof x.seconds !== "number" || !(x.seconds > 0) || !Array.isArray(x.differences) || x.differences.length > 60) return undefined;
    const rows = x.differences as Compared["rows"];
    if (!rows.every((r) => r && typeof r.same === "boolean" && [r.signal, r.before, r.after].every((t) => typeof t === "string" && t.length <= 600))) return undefined;
    return { before: x.before, seconds: x.seconds, inputs: Number(x.inputs) || 0, rows: rows.map((r) => ({ signal: r.signal, same: r.same, before: r.before, after: r.after })) };
  } catch { return undefined; }
}

// ── The run, as the page plays it ───────────────────────────────────────────────────────────────────────────────

/**
 * One row of Deployable. A pin is its level at the start and the times it changed (levels alternate). A pin that
 * changes so often that its every edge would not fit (a fast blink, software PWM) is kept as the share of each
 * slice of the run it spent high: drawn as a band, and played back as a lamp at that brightness, as an eye sees it.
 * PWM outputs and analogue inputs are steps of [ms, value]. The record keeps everything; this is for showing.
 */
export interface Series {
  n: string; k: "led" | "pwm" | "btn" | "ain" | "sen"; c?: string; v0?: number; t?: number[]; w?: number; b?: number[]; p?: [number, number][];
  /** A pretend sensor's readings: their unit, the least and greatest value of the row, and the figures a check measures a delay from. */
  u?: string; lo?: number; hi?: number; th?: number[];
}
const DENSE = 400;
const BINS = 240;
const COLOURS: Record<string, string> = { red: "#ff453a", green: "#32d74b", yellow: "#ffd60a", blue: "#0a84ff", orange: "#ff9f0a", white: "#f2f2f7" };

function binary(events: { ms: number; level: number }[], seconds: number): Pick<Series, "v0" | "t" | "w" | "b"> {
  const ev = events.filter((e, i) => i === 0 || e.level !== events[i - 1]!.level);
  // The level at the start is the last one set at 0 ms (a pin configured low, then set high at boot, both at 0 ms),
  // or else the one before the first change.
  const atStart = ev.filter((e) => e.ms <= 0).pop();
  const v0 = atStart ? atStart.level : ev[0] ? 1 - ev[0].level : 0;
  const t = ev.filter((e) => e.ms > 0).map((e) => Math.round(e.ms * 1000) / 1000);
  if (t.length <= DENSE) return { v0, t };
  const total = Math.max(1, runSeconds(seconds) * 1000);
  const w = total / BINS;
  const high = new Array<number>(BINS).fill(0);
  let level = v0;
  let from = 0;
  const fill = (a: number, b: number) => {
    for (let i = Math.floor(a / w); i < BINS && i * w < b; i++) high[i]! += Math.max(0, Math.min(b, (i + 1) * w) - Math.max(a, i * w));
  };
  for (const at of [...t, total]) { if (level) fill(from, Math.min(at, total)); from = at; level = 1 - level; }
  return { w: Math.round(w * 1000) / 1000, b: high.map((h) => Math.round((100 * h) / w)) };
}

function steps<T>(list: T[], max: number): T[] {
  return list.length <= max ? list : list.filter((_, i) => i % Math.ceil(list.length / max) === 0 || i === list.length - 1);
}

/** A screen or LED strip as the page plays it: its size, the moments of its pictures, their colours where they are few, and the pictures packed. */
interface Shown { n: string; w: number; h: number; at: number[]; p?: string; d: string; m: number[]; skip?: number }

/** The run as the page needs it: outputs, inputs, printed lines, and what was drawn on a screen or a strip. Small enough to read before it is published. */
export function benchData(s: SavedSignals, words: string): { s: number; x: Series[]; l: [number, string][]; y?: [number, string][]; untimed: number; v?: Shown[]; /** Where each finger was: when, which, down or up, x, y. */ f?: number[][] } {
  const run = s.run;
  const seconds = runSeconds(run.seconds);
  const colour = (name: string, i: number): string => {
    // A PWM output that drives an LED has no label of its own: pwm_led0 is the board's led0, lit by a timer.
    const twin = /^pwm[-_]?(led\d+)$/i.exec(name)?.[1]?.toLowerCase();
    const label = (s.board?.pins.find((p) => p.name === name)?.label ?? s.board?.pins.find((p) => twin !== undefined && p.name === twin)?.label ?? "").toLowerCase();
    const n = reEsc(name.toLowerCase());
    const names = Object.keys(COLOURS).join("|");
    const near = new RegExp(`\\b(${names})\\b[^.;]{0,30}\\b${n}\\b|\\b${n}\\b[^.;]{0,30}?\\b(${names})\\b`).exec(words);
    const c = near?.[1] ?? near?.[2] ?? Object.keys(COLOURS).find((k) => label.includes(k)) ?? ["red", "green", "yellow", "blue"][i % 4]!;
    return COLOURS[c]!;
  };
  const x: Series[] = [];
  const outs = [...new Set(run.pins.map((p) => p.name))];
  outs.slice(0, 8).forEach((n, i) => x.push({ n, k: "led", c: colour(n, i), ...binary(run.pins.filter((p) => p.name === n), seconds) }));
  for (const [i, n] of [...new Set((run.pwm ?? []).map((p) => p.name))].slice(0, 4).entries()) {
    const own = (run.pwm ?? []).filter((p) => p.name === n).map((p) => [Math.round(p.ms * 10) / 10, p.periodUs ? Math.round((1000 * p.pulseUs) / p.periodUs) / 10 : 0] as [number, number]);
    x.push({ n, k: "pwm", c: colour(n, outs.length + i), p: steps(own.filter((e, j) => j === 0 || e[1] !== own[j - 1]![1]), 240) });
  }
  // A button is shown when the run pressed it; its resting level, set at the start, says nothing.
  const pressed = [...new Set(run.inputs.filter((p) => p.ms > 1).map((p) => p.name))].slice(0, 4);
  for (const n of pressed) x.push({ n, k: "btn", ...binary(run.inputs.filter((p) => p.name === n), seconds) });
  for (const n of [...new Set((run.analog ?? []).map((a) => a.name))].slice(0, 2)) x.push({ n, k: "ain", p: steps((run.analog ?? []).filter((a) => a.name === n).map((a) => [a.ms, a.mv] as [number, number]), 120) });
  // What the run gave a pretend sensor drove the program as much as a button does: a row of its readings, with the
  // figure any check measures a delay from (above or below it) drawn across it.
  const round = (v: number) => Math.round(v * 1000) / 1000;
  for (const key of [...new Set((run.sensors ?? []).map((e) => `${e.name} ${e.channel}`))].slice(0, 3)) {
    const [n, channel] = key.split(" ") as [string, string];
    const own = (run.sensors ?? []).filter((e) => e.name === n && e.channel === channel).sort((a, b) => a.ms - b.ms);
    // The value starts at 0, as the pretend parts do. A ramp is drawn as short steps along its line.
    const p: [number, number][] = [[0, 0]];
    let cur = 0;
    for (const e of own) {
      const ramp = e.rampMs ?? 0;
      if (ramp > 0) for (let k = 1; k <= 12; k++) p.push([round(e.ms + (ramp * k) / 12), round(cur + ((e.value - cur) * k) / 12)]);
      else p.push([round(e.ms), round(e.value)]);
      cur = e.value;
    }
    const th = [...new Set(s.checks.flatMap((c) => {
      const k = c.check as { after?: unknown; above?: unknown; below?: unknown } | undefined;
      if (!k || (k.after !== n && k.after !== `${n}.${channel}`)) return [];
      return [k.above, k.below].filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    }))].slice(0, 4);
    const values = [...p.map((e) => e[1]), ...th];
    x.push({ n: (run.sensors ?? []).some((e) => e.name === n && e.channel !== channel) ? `${n}.${channel}` : n, k: "sen", p: steps(p, 240), u: SENSOR_CHANNELS[channel] ?? "", lo: Math.min(...values), hi: Math.max(...values), ...(th.length ? { th } : {}) });
  }
  const timed = run.lines.filter((l) => l.ms !== undefined);
  // What the run typed on the console, each line at its moment.
  const typed = (run.typed ?? []).slice(0, 100).map((t) => [round(t.ms), t.text.replace(/[\r\n]+$/, "").slice(0, 160)] as [number, string]);
  const v = (run.screens ?? []).flatMap((e): Shown[] => (e.frames?.at.length ? [{ n: e.name === "strip" ? "strip" : "screen", w: e.width, h: e.height, at: e.frames.at.map(round), ...(e.frames.palette !== undefined ? { p: e.frames.palette } : {}), d: e.frames.data, m: steps(e.at, 400).map(round), ...(e.frames.skipped ? { skip: e.frames.skipped } : {}) }] : []));
  const f = (run.touches ?? []).filter((t) => Array.isArray(t) && t.length === 5 && t.every((n) => Number.isFinite(n))).slice(0, 4000).map((t) => t.map(Math.round));
  return { ...(v.length ? { v } : {}), ...(f.length && v.length ? { f } : {}), s: seconds, x, l: timed.slice(0, 200).map((l) => [l.ms!, lineText(l).slice(0, 160)]), ...(typed.length ? { y: typed } : {}), untimed: run.lines.length - timed.length };
}

// ── The code ────────────────────────────────────────────────────────────────────────────────────────────────────

const CODE_EXT = new Set([".c", ".h", ".cpp", ".hpp", ".cc", ".ino", ".rs", ".py", ".toml", ".conf", ".defaults", ".overlay", ".dts", ".dtsi", ".txt", ".ini", ".s", ".ld", ".yml", ".yaml", ".v", ".sv", ".vhd", ".vhdl", ".pcf", ".xdc", ".lpf", ".ioc"]);
const CODE_NAMES = /^(CMakeLists\.txt|prj\.conf|Kconfig.*|Makefile|platformio\.ini|Cargo\.toml|sdkconfig\.defaults|app\.overlay|.*\.(c|h|cpp|hpp|cc|ino|rs|py|conf|overlay|dtsi?|s|ld|v|sv|vhdl?|pcf|xdc|lpf))$/i;
/** The file a person would open first: the program's entry, by the names the frameworks give it. */
const MAIN_FILE = /(^|\/)(main\.(c|cpp|cc|rs|py)|code\.py|[^/]+\.(?:ino|v|sv|vhdl?))$/i;

/** A file whose name says it holds secrets (secrets.h, credentials.conf, private_key.c) is not put on the page at all. */
const SECRET_FILE = /secret|credential|passw|token|private|(?:^|[._-])(?:api[._-]?)?keys?(?:[._-]|$)/i;
/** A setting's name that says its value is a password, a key or a token: any value it is given is hidden. */
const SECRET_SURE = /(?<!BY|LOW|HIGH|BAND|ALL)PASS(?!IVE|THROUGH|ED|ES)|PWD|PSK|SECRET|TOKEN|API_?KEY|PRIVATE|CREDENTIAL/i;
/** A name that often holds a secret and often does not (a key of a keypad): hidden when its value is written out as text or bytes. */
const SECRET_MAYBE = /KEY(?!MAP|CODE|BOARD|PAD|S?_?(?:UP|DOWN|LEFT|RIGHT|PRESS|RELEASE))|AUTH|CERT/i;
export const HIDDEN_VALUE = '"(hidden)"';

/**
 * A source file as the page shows it: the values of settings named like passwords, keys or tokens replaced by
 * "(hidden)". The page is published and can be shared, and a Wi-Fi password in prj.conf is no part of what it is
 * for. Only the page is changed: the file on disk, and what is compiled, are not. Returns how many values were hidden.
 */
export function hideSecrets(rel: string, source: string): { text: string; hidden: number } {
  let hidden = 0;
  const hide = (keep: string): string => { hidden++; return `${keep}${HIDDEN_VALUE}`; };
  const sure = (name: string) => SECRET_SURE.test(name);
  const maybe = (name: string) => SECRET_MAYBE.test(name);
  const settings = /\.(conf|ini|defaults|toml)$/i.test(rel);
  const literal = (v: string) => /^["'<{]|^[+-]?\d/.test(v);
  const written = (v: string) => /^["'{]|^0x[0-9a-f]{8,}/i.test(v);
  let text = source
    // Bytes written out in braces, over as many lines as they take: uint8_t aes_key[16] = { 0x01, … };
    .replace(/((?<![\w-])([A-Za-z_]\w*)\s*\[[^\]\n]*\]\s*=\s*)\{[^}]*\}/g, (all: string, keep: string, name: string) => (sure(name) || maybe(name) ? hide(keep) : all))
    // #define NAME value, with the lines a value is carried over.
    .replace(/^([ \t]*#[ \t]*define[ \t]+([A-Za-z_]\w*)[ \t]+)((?:[^\n]*\\\n)*[^\n]+)$/gm, (all: string, keep: string, name: string, value: string) => (sure(name) || (maybe(name) && written(value)) ? hide(keep) : all))
    // name = value. In a settings file any value of such a name; in code only one written out, so `token = next(p)` stays.
    .replace(/((?<![\w-])([A-Za-z_][\w-]*)(?:\s*\[[^\]\n]*\])?\s*(?<![=!<>+\-*/|&^%])=(?!=)\s*)("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|<[^>\n]*>|[^\s;,)]+)/g, (all: string, keep: string, name: string, value: string) => {
      if (value === HIDDEN_VALUE || (/^CONFIG_/.test(name) && /^[ynm]$/.test(value))) return all;
      if (sure(name) ? settings || literal(value) : maybe(name) && /^["']/.test(value)) return hide(keep);
      return all;
    });
  if (/\.ya?ml$/i.test(rel)) text = text.replace(/^(\s*(?:-\s+)?["']?([A-Za-z_][\w-]*)["']?\s*:[ \t]+)(\S.*)$/gm, (all: string, keep: string, name: string, value: string) => (sure(name) || (maybe(name) && (/^["']/.test(value) || value.length >= 16)) ? hide(keep) : all));
  return { text, hidden };
}

interface SourceFile { rel: string; text: string; hidden: number; marked: boolean }

/**
 * The firmware's own files, main first, within a size the page can carry. Only regular files inside the project are
 * read: a link is never read through, so a file from outside the project cannot be copied into a page that is then
 * published. `leftOut` counts the files not shown because their names say they hold secrets.
 */
async function sources(dir: string): Promise<{ files: SourceFile[]; leftOut: number }> {
  const found: string[] = [];
  let leftOut = 0;
  const walk = async (rel: string, depth: number) => {
    let items;
    try { items = await readdir(path.join(dir, rel), { withFileTypes: true }); } catch { return; }
    for (const it of items.sort((a, b) => a.name.localeCompare(b.name))) {
      const r = rel ? `${rel}/${it.name}` : it.name;
      // A folder or file that is a link reads as neither here, so the walk never leaves the project.
      if (it.isDirectory() && depth < 3 && !it.name.startsWith(".") && !/^(build|out|dist|target|node_modules|twister-out)$/.test(it.name)) await walk(r, depth + 1);
      else if (it.isFile() && CODE_NAMES.test(it.name) && CODE_EXT.has(path.extname(it.name).toLowerCase())) {
        if (SECRET_FILE.test(it.name)) leftOut++;
        else found.push(r);
      }
    }
  };
  await walk("", 0);
  const rank = (r: string) => (MAIN_FILE.test(r) ? 0 : /^src\//.test(r) ? 1 : /^include\//.test(r) ? 2 : r === "prj.conf" ? 3 : r === "CMakeLists.txt" ? 4 : 5);
  const files: SourceFile[] = [];
  let budget = 30_000;
  for (const rel of found.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).slice(0, 10)) {
    if (budget <= 0) break;
    const raw = await readRegular(path.join(dir, rel), 2 * 1024 * 1024).catch(() => undefined);
    if (raw === undefined || raw.includes("\0")) continue;
    const cap = Math.min(12_000, budget);
    const cut = raw.length > cap ? `${raw.slice(0, cap)}\n… (the file goes on)` : raw;
    const { text, hidden } = hideSecrets(rel, cut);
    budget -= text.length;
    // Characters that hide or reorder text are shown as what they are, so the code read here is the code compiled.
    files.push({ rel, text: revealHidden(text).replace(/\s+$/, ""), hidden, marked: hasHidden(cut) });
  }
  return { files, leftOut };
}

// ── Reading the record for a person ─────────────────────────────────────────────────────────────────────────────

/** Where a requirement comes from, in the person's own words: the statements and answers its `from` names. */
function sourceText(from: string | undefined, request: RequestRecord | undefined, stated: Stated[]): string {
  if (!from) return "";
  if (!request) return from;
  const refs = refsOf(from);
  const parts = [
    ...[...from.matchAll(/["“«]([^"“”«»]+)["”»]/g)].map((m) => `your words “${m[1]}”`),
    ...refs.s.map((n) => { const s = stated.find((x) => x.n === n); return s ? `your words “${s.quote}”` : `S${n}`; }),
    ...refs.a.map((n) => { const a = request.answers[n - 1]; return a ? `your answer “${a.answer}”` : `A${n}`; }),
  ];
  return parts.length ? parts.join(" and ") : from;
}

/** A run's checks as a list: from the structured result where the link has one, else read from its note. */
function checkItems(link: Link | undefined): { text: string; pass: boolean | undefined }[] {
  if (!link || link.by === "user") return [];
  if (link.checks?.length) return link.checks.map((c) => ({ text: c.text.replace(/^(PASS|FAIL) /, ""), pass: c.pass }));
  if (!link.note) return [];
  // Older records: one note, the checks joined with "; ". A part with no PASS or FAIL in front belongs to the one before.
  const items: { text: string; pass: boolean | undefined }[] = [];
  for (const part of link.note.split(/; (?=PASS |FAIL |pin |PWM |lines )/)) {
    const pass = /^PASS /.test(part) ? true : /^FAIL /.test(part) ? false : link.verdict === "fail" && /^(pin|PWM|lines) /.test(part) ? false : undefined;
    items.push({ text: part.replace(/^(PASS|FAIL) /, ""), pass });
  }
  return items;
}

/** What an emulator is called on the page. */
const ENGINE_NAME: Record<string, string> = { qemu: "QEMU", renode: "Renode" };
/** The emulator of a run that was not on Zephyr's pretend pins ("QEMU (olimex-stm32-h405)"), or undefined for one that was. */
function emulatorOf(ev: Evidence | undefined): string | undefined {
  const engine = ev?.kind === "simulate" && typeof ev.detail.engine === "string" ? ev.detail.engine : "";
  if (!engine || engine === "native_sim") return undefined;
  const machine = typeof ev!.detail.machine === "string" && ev!.detail.machine ? ` (${ev!.detail.machine})` : "";
  return `${ENGINE_NAME[engine] ?? engine}${machine}`;
}

/** What kind of run a record is, in the words the page uses for it. A run of the program on an emulated chip is not called pretend pins. */
function runWords(ev: Evidence): string {
  const emulator = emulatorOf(ev);
  if (emulator) return `an emulated run of the program on ${emulator}, not on hardware`;
  if (ev.kind === "simulate" && ev.level === "simulated") return "a simulated run on pretend pins, not on hardware";
  const step = STEP_NAME[ev.kind];
  return `${/^[aeiou]/i.test(step) ? "an" : "a"} ${step} ${WHERE[ev.level]}`;
}

/** What each measure is called by a person, and its unit. */
const SAID: Record<string, [string, string]> = {
  changes: ["changes", ""], count: ["printed", "times"], interval_ms: ["every", "ms"], period_ms: ["repeats every", "ms"], toggle_ms: ["changes every", "ms"], high_ms: ["stays on for", "ms"], low_ms: ["stays off for", "ms"],
  first_ms: ["first at", "ms"], first_high_ms: ["first on at", "ms"], first_low_ms: ["first off at", "ms"], delay_ms: ["answers in", "ms"], duty_percent: ["is on for", "% of the time"], pwm_period_us: ["repeats every", "µs"],
  pulse_us: ["pulse of", "µs"], pulse_ms: ["pulse of", "ms"], duty_min_percent: ["lowest duty", "%"], duty_max_percent: ["highest duty", "%"], duty_at_percent: ["duty", "%"], duty_sweep_ms: ["sweeps in", "ms"],
};
/** A measured check in a person's words, as "led0 repeats every 500 ms", with what was asked for. Undefined for one that says something else. */
export function sayCheck(text: string): { what: string; asked: string } | undefined {
  const m = /^(?:lines matching \/(.+)\/|(?:pin|PWM|pwm|screen) (\S+)) ([a-z_]+)((?: to [01])?)((?: after [^:]+| at [^:]+|, [^:]+)?): measured ([^,]+), required (.+)$/.exec(text);
  const said = m && SAID[m[3]!];
  if (!m || !said) return undefined;
  const [verb, unit] = said, u = unit ? (unit.startsWith("%") ? ` ${unit}` : ` ${unit === "times" && m[6] === "1" ? "time" : unit}`) : "";
  const who = m[1] !== undefined ? `“${m[1].replace(/^\^|\$$/g, "")}”` : m[2]!;
  const rest = `${m[4] === " to 1" ? ", going on" : m[4] === " to 0" ? ", going off" : ""}${m[5]!}`;
  const asked = m[7]!.replace(/ \((?:a limit: )?no tolerance[^)]*\)/, "").replace(/^>= /, "at least ").replace(/^<= /, "at most ").replace(/ within /, " ± ");
  return { what: `${who} ${unit ? `${verb} ${m[6]}${u}` : `${verb} ${m[6]} time${m[6] === "1" ? "" : "s"}`}${rest}`, asked };
}

function howShown(r: RequirementView, last: Link | undefined, ev: Evidence | undefined, noBoard = false): string {
  // With no board named there is no firmware to try yet: the person is told what it takes, not sent to a board.
  if (!last || !ev) return r.method !== "manual" ? "No run has shown this yet." : noBoard ? "Only you can check this, on a real board. Tell Claude which board you have to get a firmware file for it." : "Only you can check this, at the board. Tell Claude what you see.";
  if (last.by === "user") return `You checked this at the board: ${last.verdict === "pass" ? "it works" : last.verdict === "fail" ? "it does not work" : "it could not be told"}${last.note ? ` (“${last.note}”)` : ""}.`;
  // Lines read from a serial port are timed by this computer, not by the board: said wherever a rule used them.
  const by = last.by !== "check" ? "Decided by the agent's judgement, not by a rule"
    : ev.kind === "serial" ? "Decided by a rule from the lines the board sent. Where a check times them, the times are when each line reached this computer's serial port (host arrival times, with the USB link's own jitter of a few ms), not the board's own clock"
    : "Decided by a rule from the run's own figures";
  return `Shown by ${ev.id}, ${runWords(ev)}. ${by}.${r.status === "stale" ? " The code has changed since, so it needs running again." : ""}`;
}

/** How a framework other than Zephyr is written on the page. */
const FRAMEWORK_NAME: Record<string, string> = { arduino: "Arduino", espidf: "ESP-IDF", platformio: "PlatformIO", stm32cube: "STM32Cube HAL", freertos: "FreeRTOS", mbed: "Mbed", rust: "Rust", micropython: "MicroPython", circuitpython: "CircuitPython", picosdk: "Pico SDK", baremetal: "bare metal", linux: "Linux", hdl: "Verilog or VHDL (FPGA)" };

/**
 * What the page is told that is not in the project's record. `boardBuildBlocked`: why a build for the planned board
 * is not possible on this computer (no compiler for its chip), in a sentence; nothing is recorded for a build that
 * was never run, so the caller says it.
 */
export interface PageFacts { /** The version the person's own copy is named by. With it that copy is always written. */ version?: string; boardBuildBlocked?: string; /** How the project is worked in: light shows what was checked, strict (the default here) the requirement list. */ mode?: Mode }

// ── The page ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Whether the build left a file a person can put on a board (not only the .elf an emulator or a debugger takes). */
async function hasFirmware(dir: string): Promise<boolean> {
  for (const ext of ["uf2", "hex", "bin"]) if ((await lstat(path.join(dir, "build", "zephyr", `zephyr.${ext}`)).catch(() => undefined))?.isFile()) return true;
  // What arduino-cli and PlatformIO leave.
  for (const root of [path.join(dir, "build"), path.join(dir, ".pio", "build")]) for (const d of await readdir(root).catch(() => [])) for (const n of await readdir(path.join(root, d)).catch(() => [])) if (/^(?:.+\.ino|firmware)\.(?:uf2|hex|bin)$/.test(n)) return true;
  return false;
}

/** The last lines of a step's output, as a console on the page shows them. */
const lastLines = (text: string, n: number): string => text.trim().split("\n").filter((l) => l.trim() && l.length < 300).slice(-n).join("\n");

export async function writeResultPage(dir: string, projectName: string, checked: boolean, facts: PageFacts = {}): Promise<{ path: string; summary: string; title: string; bytes: number; /** The person's own copy, one file with the live board and the firmware in it. */ one?: string; /** Whether that copy loads the board. */ loads?: boolean; /** How the copy loads the board, the file for the board, and why there is none. */ way?: LoadWay["kind"]; firmware?: string; blocked?: string; /** The board's image is of this code. */ builtNow: boolean; /** The board by its everyday name. */ board?: string; /** The steps of the project, each with what it left. */ steps: MadeStep[]; /** The project's own files, the main one first. */ sources: string[]; /** The live board's script, beside the page. */ live?: { script: string } }> {
  const [state, request, savedFile, target, code] = await Promise.all([canvasState(dir), readRequest(dir), readSignals(dir), readTarget(dir), sources(dir)]);
  const files = code.files;
  const tidy = pathTidier(dir, os.homedir());
  /** Any text of the record, as it goes into the page: paths shortened, hidden characters out, escaped. */
  const show = (text: unknown): string => esc(tidy(String(text ?? "")));
  /** The same for what a build or a run left behind (a summary, an error line, the end of a log): a secret's value quoted there is hidden. */
  const shownRecord = (text: unknown): string => esc(hideSecretValues(tidy(String(text ?? ""))));
  // One name for the project however the caller spelled it ("fw/blinky", "fw-blinky"): its folder's own name.
  const name = path.basename(path.resolve(dir)) || projectName;
  // Only what was recorded on this computer decides anything on the page. The rest is listed in the log, marked.
  const here = state.evidence.filter((e) => !e.foreign);
  const apart = state.notCounted ? num(state.notCounted.evidence) + num(state.notCounted.results) : state.evidence.length - here.length;
  const ledger = new Map(here.map((e) => [e.id, e]));
  // A requirement Deployable cannot check is shown in a group of its own and is in none of the counts.
  const outOfReach = (r: RequirementView) => String(r.method) === "unsupported" || String(r.status) === "not-supported";
  // In light mode there is no requirement list: the page shows what the last verify checked, and what it did not.
  // A list drawn up in strict mode is kept on disk and comes back with that mode.
  const isLight = facts.mode === "light";
  const light = isLight ? await readLight(dir) : undefined;
  const lightOld = Boolean(light && light.fingerprint !== state.fingerprint);
  const lightCount = (x: "pass" | "fail" | "not-judged") => (light?.checks ?? []).filter((c) => c.result === x).length;
  const notChecked = isLight ? [] : state.requirements.filter(outOfReach);
  const reqs = isLight ? [] : state.requirements.filter((r) => !outOfReach(r));
  const total = isLight ? light?.checks.length ?? 0 : reqs.length;
  const count = (st: RequirementStatus) => reqs.filter((r) => r.status === st).length;
  const [passed, failed, stale, open, inconclusive] = isLight ? (lightOld ? [0, 0, total, 0, 0] : [lightCount("pass"), lightCount("fail"), 0, lightCount("not-judged"), 0])
    : [count("verified"), count("failing"), count("stale"), count("open"), count("inconclusive")];
  const unchecked = isLight ? light?.notChecked.length ?? 0 : notChecked.length;
  const lastOf = (r: RequirementView) => r.decided ?? r.links.at(-1);
  const seen = reqs.filter((r) => r.status === "verified" && lastOf(r)?.by === "user").length;
  const recorded = reqs.filter((r) => r.status === "verified" && r.level === "hardware" && lastOf(r)?.by !== "user").length;
  const onHardware = reqs.filter((r) => r.status === "verified" && r.level === "hardware").length;
  // A quote inside the quoted words is often written escaped (\"pressed\"): the person wrote it plain.
  const stated = (request ? parseStated(request.stated.map((x) => (/^STATED\s*:/i.test(x) ? x : `STATED: ${x}`)).join("\n")) : []).map((x) => ({ ...x, quote: x.quote.replace(/\\(["'])/g, "$1") }));
  // The saved run is played only when this computer's ledger holds the run it says it is: a signals file alone,
  // such as one that came with a repository, draws nothing.
  const savedRun = savedFile ? ledger.get(savedFile.evidence) : undefined;
  // Built for the person's board and not for the pretend one: the design may need the chip's own library or a part that
  // is not there. In light mode that is no fault to fix, only a program nothing was checked of. An older simulated run
  // is not played then: it was of other code.
  const boardOnly = Boolean(light && !light.ran && !lightOld && here.findLast((e) => e.kind === "simulate")?.detail.stage === "build"
    && here.some((e) => e.kind === "build" && e.ok && e.fingerprint === state.fingerprint && typeof e.detail.board === "string" && !/^native_/.test(e.detail.board)));
  const run = savedRun && ((savedRun.kind === "simulate" && !boardOnly) || savedRun.kind === "measure") ? savedRun : undefined;
  const saved = run ? savedFile : undefined;
  const secs = saved ? num(saved.run.seconds) : 0;
  const mainFile = files.find((f) => MAIN_FILE.test(f.rel));
  const manualOpen = reqs.filter((r) => r.method === "manual" && r.status !== "verified" && r.status !== "failing");
  // Another framework than Zephyr: nothing is simulated, so there is no pretend-pins stage and no pretend bench.
  // An Arduino sketch is: it runs on pretend pins like a Zephyr program.
  const sketch = target.framework === "arduino";
  const framework = target.framework && target.framework !== "zephyr" && !sketch ? (FRAMEWORK_NAME[target.framework] ?? target.framework) : undefined;
  // A program run on an emulated chip (QEMU, Renode) prints, and that is all that is read from it: no pin is seen.
  const lastSim = here.findLast((e) => e.kind === "simulate");
  const emuRun = !saved && emulatorOf(lastSim) ? lastSim : undefined;
  const emulator = emulatorOf(emuRun);

  // ── The stages. The last two belong to a real board: shown once one is named or built for. ──
  const boardBuilds = here.filter((e) => e.kind === "build" && typeof e.detail.board === "string" && !/^native_/.test(String(e.detail.board)));
  const boardBuild = boardBuilds.at(-1);
  const boardName = boardBuild ? String(boardBuild.detail.board) : target.board;
  /** The board by its everyday name, where Zephyr is here to give it. */
  const boardSaid = boardName ? boardFullName(boardName) ?? boardName : "";
  const emulatedBoard = boardName ? isEmulatedBoard(boardName) : false;
  const buildFresh = Boolean(boardBuild?.ok && boardBuild.fingerprint === state.fingerprint);
  const firmware = buildFresh && !emulatedBoard ? await hasFirmware(dir) : false;
  // Why the board's build cannot be made on this computer, in one sentence, when the caller knows of a reason.
  const blocked = !buildFresh && boardName && boardName === target.board && facts.boardBuildBlocked ? (tidy(cleanOutput(facts.boardBuildBlocked)).trim().split(/(?<=[.!?])\s+/)[0] ?? "").slice(0, 300) : "";
  const unsupportedBoard = (target as { unsupportedBoard?: unknown }).unsupportedBoard;
  type Stage = { name: string; state: "done" | "now" | "bad" | "wait" | "na"; note: string };
  const stages: Stage[] = [
    { name: "Request", state: request ? "done" : "now", note: request ? (request.answers.length ? `with ${plural(request.answers.length, "answer")}` : "in your words") : "not recorded" },
    { name: "Requirements", state: !total ? (request ? "now" : "wait") : checked ? "done" : "now", note: !total ? "none yet" : checked ? `${total}, held to your words` : `${total}, not yet checked` },
    { name: "Code", state: mainFile ? "done" : total && checked ? "now" : "wait", note: mainFile ? `${plural(mainFile.text.split("\n").length, "line")} in ${mainFile.rel}` : "not written" },
  ];
  // The last attempt at a simulated run, where it decided nothing (its build failed, or it did not finish): said as
  // that, whatever an earlier run of other code showed.
  const stopped = !framework && lastSim && !lastSim.ok && !emulatorOf(lastSim) && !boardOnly ? lastSim : undefined;
  if (stopped) stages.push({ name: "Run", state: stopped.fingerprint !== state.fingerprint ? "now" : "bad", note: `${stopped.detail.stage === "build" ? "the build failed" : "did not finish"}${stopped.fingerprint !== state.fingerprint ? "; the code has changed since" : ""}` });
  else if (saved) stages.push({ name: "Run", state: failed ? "bad" : stale && !passed ? "now" : "done", note: failed ? `${failed} failing` : run?.level === "hardware" ? "recorded on the board" : run?.kind === "measure" ? `${secs} s from a recording` : `${secs} s on pretend pins` });
  else if (emuRun) stages.push({ name: "Run", state: !emuRun.ok || failed ? "bad" : emuRun.fingerprint !== state.fingerprint ? "now" : "done", note: !emuRun.ok ? `the run on ${emulator} failed` : failed ? `${failed} failing` : `emulated on ${emulator}${emuRun.fingerprint !== state.fingerprint ? ", out of date" : ""}` });
  // A run in the ledger whose signals are not there to play (the file is gone, or is not one Deployable wrote) is still a run.
  else if (!framework && lastSim) stages.push({ name: "Run", state: failed ? "bad" : lastSim.fingerprint !== state.fingerprint ? "now" : "done", note: failed ? `${failed} failing` : lastSim.fingerprint !== state.fingerprint ? "on pretend pins, out of date" : "on pretend pins" });
  else if (!framework) stages.push({ name: "Run", state: mainFile ? "now" : "wait", note: "not run" });
  // For another framework: whether its own build of the code as it is now succeeded.
  let builtNow = false;
  if (framework) {
    const build = here.findLast((e) => e.kind === "build");
    const fresh = Boolean(build?.ok && build.fingerprint === state.fingerprint);
    builtNow = fresh;
    const read = here.findLast((e) => e.kind === "serial");
    const programmed = here.findLast((e) => e.kind === "flash" && e.ok);
    stages.push({ name: "Build", state: !build ? (mainFile ? "now" : "wait") : !build.ok ? "bad" : fresh ? "done" : "now", note: !build ? "not built yet" : !build.ok ? "failed" : fresh ? `built${typeof build.detail.system === "string" ? ` with ${build.detail.system}` : ""}` : "out of date" });
    stages.push({ name: "On your board", state: onHardware ? "done" : fresh || programmed || read ? "now" : "wait", note: recorded ? `${recorded} shown by what the board did` : seen ? `${seen} seen by you` : read ? "its serial output was read" : programmed ? "programmed: say what you see" : fresh ? "put the build on it, then say what you see" : "after the build" });
  } else if (boardName) {
    stages.push(blocked
      ? { name: "Board build", state: "na", note: `${sketch ? boardName.replace(/_/g, " ") : boardSaid}: not possible on this computer yet` }
      : { name: "Board build", state: !boardBuild ? "wait" : !boardBuild.ok ? "bad" : buildFresh ? "done" : "now", note: !boardBuild ? `${boardSaid}, after the run` : !boardBuild.ok ? `${boardSaid}: failed` : !buildFresh ? `${boardSaid}, out of date` : emulatedBoard ? `${boardSaid}, an emulated board` : firmware ? `${boardSaid}, file ready` : `${boardSaid}, built` });
    // An emulated board is a program on this computer: there is no board to carry a file to.
    if (!emulatedBoard) stages.push({ name: "On your board", state: onHardware ? "done" : buildFresh ? "now" : "wait", note: recorded ? `${recorded} shown by a recording` : seen ? `${seen} seen by you` : firmware ? "load it, then say what you see" : buildFresh ? "program it, then say what you see" : blocked ? "after a build on a computer that can make it" : "after the build" });
  }

  const ran = Boolean(saved) || Boolean(emuRun) || reqs.some((r) => r.links.length);
  const asked = (n: number) => plural(n, isLight ? "check" : notChecked.length ? "checkable requirement" : "requirement");
  // Code the person already had: what each signal did in it and does now, for the same inputs.
  const compared = await readCompared(dir, (id) => ledger.has(id));
  const started = Boolean(!request && !total && saved && (await canvasPathForRead(dir, "baseline.json").catch(() => undefined)));
  const changed = compared ? compared.rows.filter((r) => !r.same) : [];
  const beforeAfter = compared ? `<section class="ba"><h2>Before and after</h2><p class="quiet">Your code as it was (${esc(compared.before)}) and as it is now, given ${compared.inputs ? "the same inputs" : "no inputs"} for ${esc(String(compared.seconds))} s. ${changed.length ? `${plural(changed.length, "signal")} changed, ${compared.rows.length - changed.length} stayed the same.` : "Nothing it does has changed."}</p>${compared.rows.length ? `<table><thead><tr><th scope="col">Signal</th><th scope="col">As it was</th><th scope="col">Now</th></tr></thead><tbody>${[...changed, ...compared.rows.filter((r) => r.same)].map((r) => `<tr class="${r.same ? "kept" : "diff"}"><th scope="row">${show(r.signal)}</th><td>${show(r.before)}</td><td>${r.same ? "the same" : show(r.after)}</td></tr>`).join("")}</tbody></table>` : ""}</section>` : "";
  const headline = started ? "Your code, as it runs now"
    : isLight ? (stopped ? (stopped.detail.stage === "build" ? "Not run: it does not build for the simulated board" : "The run did not finish") : boardOnly ? "Built for your board, not checked here" : light && !light.ran ? "Not run on this computer" : !ran ? "Nothing has run yet" : !total ? "Your program runs; nothing was checked by rule" : failed ? `${failed} of ${asked(total)} failing` : stale ? "The code has changed since the last run" : `${passed} of ${asked(total)} passed`)
    : !request ? "Waiting for a request"
    : !total ? "Request recorded"
    : !ran ? (checked ? `${asked(total)} ready for your approval` : `${asked(total)} not yet checked against your request`)
    : failed ? `${failed} of ${asked(total)} failing`
    : `${passed} of ${asked(total)} passed`;
  // Where the results come from, said as what it was: pretend pins, an emulated chip, or neither.
  const offBoard = reqs.filter((r) => r.status === "verified" || r.status === "failing").map((r) => lastOf(r)).filter((l): l is Link => Boolean(l) && l!.by !== "user").map((l) => ledger.get(l.evidence)).filter((e): e is Evidence => Boolean(e) && e!.level !== "hardware");
  const emulators = [...new Set(offBoard.map(emulatorOf))];
  const off = offBoard.length
    ? emulators.every((x): x is string => Boolean(x)) ? `in an emulated run on ${emulators.join(" and ")}` : offBoard.every((e) => e.kind === "simulate" || e.kind === "measure") ? "in a simulated run on pretend pins" : "in runs that are not on hardware"
    : emulator ? `in an emulated run on ${emulator}` : saved && run?.level !== "hardware" ? "in a simulated run on pretend pins" : "";
  const where = stopped && !passed && !failed ? `${stopped.detail.stage === "build" ? "The code did not build for the simulated run" : "The simulated run did not finish"}, so nothing is decided yet (${stopped.id}: ${hideSecretValues(tidy(cleanOutput(stopped.summary)))}).`
    : boardOnly ? "This program does not run on the simulated board, so nothing about how it behaves was checked. Only your board can show that."
    : !ran ? (request ? "Nothing has been run yet." : "")
    : onHardware ? `${onHardware} shown on real hardware (${[recorded ? `${recorded} read from the board` : "", seen ? `${seen} seen by you` : ""].filter(Boolean).join(", ")})${passed > onHardware && off ? `; the rest ${off}` : ""}.`
    : off ? `Shown ${off}, not on real hardware.`
    : "Nothing has been shown on real hardware yet.";
  const extra = [stale ? `${stale} out of date: the code changed after ${stale === 1 ? "it was" : "they were"} shown.` : "", open + inconclusive && ran ? `${open + inconclusive} not shown yet.` : "", unchecked ? `${unchecked} not checked by Deployable.` : ""].filter(Boolean).join(" ");
  const next = started ? "This is what the code does before anything is changed. Tell Claude what you want different: every change is compared with this run."
    : isLight ? (failed ? "Claude is fixing what failed. This page updates after the next run." : stale && ran ? "The code changed after the last run, so it needs running again." : blocked)
    : !request ? "" : !total || !checked ? "Claude is drawing up the requirements from your request."
    // An attempt that stopped is said first: there is code, whatever its main file is called.
    : stopped && !passed && !failed ? (stopped.fingerprint === state.fingerprint ? "Claude is fixing what stopped the run. This page updates after the next one." : "The code changed after the last attempt, so it needs running again.")
    : !mainFile && !ran ? "Read the requirements below and tell Claude whether they say what you want. The code comes next."
    : !ran ? (framework ? (builtNow ? "The code is built. Put it on your board, then tell Claude what you see there. Nothing is decided until it has run on your board." : `Claude is writing the code in ${framework}. Nothing is decided until it has run on your board.`) : "Claude is writing the code and will run it next.")
    : failed ? "Claude is fixing what failed. This page updates after the next run."
    : stale ? "The code changed after the last run, so it needs running again."
    : blocked ? `${blocked} Nothing in the code needs changing for it.`
    // With no board named there is no firmware to try: the person is told what it takes, not sent to a board.
    : manualOpen.length && !boardName && !framework ? `${manualOpen.map((r) => r.id).join(", ")} can only be checked on a real board. Tell Claude which board you have to get a firmware file for it, then check ${manualOpen.length === 1 ? "it" : "them"} there.`
    : manualOpen.length ? `Check ${manualOpen.map((r) => r.id).join(", ")} at the board yourself, and tell Claude what you see.`
    : boardBuild && !boardBuild.ok ? `The build for ${boardSaid} failed; Claude is looking at why.`
    : buildFresh && !emulatedBoard && !onHardware ? (firmware ? `Put it on your ${boardSaid} (the button on this page), then tell Claude what you see.` : `Program ${boardSaid} with this build, then tell Claude what you see.`)
    : !framework && !emuRun && !boardName && total > 0 && passed === total
      ? (typeof unsupportedBoard === "string" && unsupportedBoard
        ? `Everything asked for was shown in simulation. Zephyr has no board named ${tidy(cleanOutput(unsupportedBoard)).slice(0, 60)}: tell Claude its Zephyr name, or build the image with your own board files.`
        : "Everything asked for was shown in simulation. Name your board to get a firmware file for it.")
    : "";
  const summary = isLight && light && !light.ran && !total ? "Nothing was checked: the program did not run here." : isLight ? `${passed} of ${total} check${total === 1 ? "" : "s"} passed.` : `${passed} of ${total} requirement${total === 1 ? "" : "s"} passed${total ? `; ${onHardware} shown on real hardware` : ""}.`;

  // ── Putting it on the board ──
  // Once the image is built from this code and nothing failed: how it gets onto their board, step by step.
  // On a computer that makes no simulated run (a Mac), the board is the only place the code runs: it is offered as it is.
  const fw = firmware && boardName && !failed && !stale && (ran || process.platform !== "linux" || Boolean(light && !light.ran)) ? await firmwareFor(dir, boardName).catch(() => undefined) : undefined;
  const plain = name.replace(/[^\w.-]+/g, "-").replace(/^[.-]+/, "") || "firmware";
  const oneName = facts.version ? `${plain}-v${facts.version}.html` : `${/^(?:result|live|index)$/i.test(plain) ? `${plain}-board` : plain}.html`;
  const image = fw ? await readRegularBytes(fw.file, 32 * 1024 * 1024).catch(() => undefined) : undefined;
  const loading = fw && boardName ? { name, board: boardFullName(boardName) ?? boardName.replace(/_/g, " "), way: fw.way, one: oneName, ...(fw.command ? { command: fw.command.replace(/(\S+)\.bin$/, `${plain}.bin`) } : {}) } : undefined;
  const shown = loading ? loadSection(loading) : undefined;
  const whole = loading && image ? loadSection({ ...loading, image, file: `${plain}${path.extname(fw!.file)}` }) : undefined;

  // ── What there is so far ──
  // The same four steps for every project, each with what it left and where to find it: a person who has never seen a
  // firmware project knows what was made, what comes next and what is still missing.
  const runStep = ((): { state: StepState; what: string } => {
    if (framework) return { state: "wait", what: `Not run here: Deployable does not run ${framework} code` };
    if (light && !light.ran && !stopped) return { state: boardOnly ? "skip" : "wait", what: "Not run here, so nothing was checked" };
    if (stopped) return { state: stopped.fingerprint === state.fingerprint ? "bad" : "now", what: stopped.detail.stage === "build" ? "It did not build for this" : "It did not finish" };
    if (!ran) return { state: "wait", what: "The run and its results" };
    const said = total ? `${passed} of ${asked(total)} passed` : secs ? `Ran for ${secs} s` : "It ran";
    return { state: failed ? "bad" : stale ? "now" : "done", what: failed ? `${failed} of ${asked(total)} failing` : stale ? "The code has changed since" : said };
  })();
  const heardBoard = here.findLast((e) => e.kind === "serial");
  const buildState: StepState = !boardBuild || blocked ? "wait" : !boardBuild.ok ? "bad" : buildFresh ? "done" : "now";
  const stepsOf = (playable: boolean): MadeStep[] => madeSteps({
    sources: files.map((f) => f.rel),
    run: { ...runStep, playable },
    ...(boardName && !emulatedBoard ? { board: (sketch ? boardName.replace(/_/g, " ") : boardSaid).slice(0, 60) } : {}),
    build: { state: buildState, ...(blocked ? { what: "Not possible on this computer yet", why: blocked } : boardBuild && !boardBuild.ok ? { what: "The build failed" } : buildState === "now" ? { what: "The code has changed since" } : emulatedBoard ? { what: `Only for ${boardSaid}, an emulated board` } : {}) },
    ...(fw ? { firmware: { name: `${plain}${path.extname(fw.file)}`, ...(image ? { bytes: image.length } : {}), loads: Boolean(shown) } } : {}),
    noBoard: Boolean(emuRun || emulatedBoard),
    onBoard: { state: onHardware ? "done" : heardBoard ? "now" : "wait", what: onHardware ? `${onHardware} shown on the board` : heardBoard ? "Its serial output was read" : "Not yet" },
  });

  // ── What it takes on the chip ──
  const print = firmware && boardName ? await footprintOf(dir, (await readEvidenceOutput(dir, boardBuild!.id)) ?? "", Boolean(sketch)).catch(() => undefined) : undefined;
  const insideView = print ? footprintView(print, target.part || (boardFullName(boardName!) ?? boardName!.replace(/_/g, " ")), (t) => show(t)) : "";

  // ── The requirements view ──
  // What Claude said you saw at the board, where Deployable could not ask you yourself: shown as that, and not counted.
  const toldLine = (r: RequirementView): string => {
    const l = r.unconfirmed?.at(-1);
    return l ? `<p class="how">Claude reported that you saw ${l.verdict === "pass" ? "it work" : "it not work"} at the board${l.note ? ` (“${show(l.note)}”)` : ""}. Deployable could not ask you to confirm that here, so it is not counted as your word.</p>` : "";
  };
  // The check's own words stay with it, for whoever points at it.
  const said = (text: string): string => { const x = sayCheck(text); return x ? ` title="${show(text)}">${show(x.what)} <small>asked: ${show(x.asked)}</small>` : `>${show(text)}`; };
  const card = (r: RequirementView) => {
    const last = lastOf(r);
    const ev = last ? ledger.get(last.evidence) : undefined;
    const [word, cls] = STATUS[r.status] ?? ["Not checked", "idle"];
    const items = checkItems(last).map((c) => `<li class="${c.pass === true ? "ok" : c.pass === false ? "bad" : ""}"${said(c.text)}</li>`).join("");
    const src = sourceText(r.from, request, stated);
    const elsewhere = r.notCounted?.length ? `<p class="how">${plural(r.notCounted.length, "earlier result")} of this ${r.notCounted.length === 1 ? "was" : "were"} not made on this computer and ${r.notCounted.length === 1 ? "is" : "are"} not counted.</p>` : "";
    // Where it passed by rule in the run the heading already names, the rest is there for whoever asks.
    const how = show(howShown(r, last, ev, !boardName && !framework)), ok = r.status === "verified" && last?.by === "check" && ev?.kind === "simulate";
    return `<article class="req ${cls}"><header><span class="id">${esc(r.id)}</span><h3>${show(r.title)}</h3><span class="pill ${cls}">${word}</span></header><p>${show(r.statement)}</p>${src ? `<p class="from">From ${show(src)}</p>` : `<p class="from none">No words of the request were given as its source.</p>`}${items ? `<ul class="checks">${items}</ul>` : ""}${ok ? `<details class="how"><summary>How it was decided</summary>${how}</details>` : `<p class="how">${how}</p>`}${elsewhere}${toldLine(r)}</article>`;
  };
  // Not checked by Deployable: each with why, and whether a rule or Claude set it apart. The person's own word at the board still shows.
  const apartCard = (r: RequirementView) => {
    const x = r as RequirementView & { why?: unknown; by?: unknown };
    const last = lastOf(r);
    const why = typeof x.why === "string" && x.why ? x.why : "Deployable has no way to run or measure this";
    const said = last?.by === "user" ? ` You said at the board: ${last.verdict === "pass" ? "it works" : last.verdict === "fail" ? "it does not work" : "it could not be told"}${last.note ? ` (“${last.note}”)` : ""}.` : "";
    return `<article class="req"><header><span class="id">${esc(r.id)}</span><h3>${show(r.title)}</h3><span class="pill">Not checked</span></header><p>${show(r.statement)}</p><p class="how">${show(`${x.by === "agent" ? "Claude marked it" : "By rule"}: ${why}.${said}`)}</p>${toldLine(r)}</article>`;
  };
  const askedView = request ? `<blockquote>${show(request.request)}</blockquote>${request.answers.length ? `<dl class="answers">${request.answers.map((a, i) => `<div><dt>A${i + 1}. ${show(a.question)}</dt><dd>${show(a.answer)}</dd></div>`).join("")}</dl>` : ""}` : `<p class="quiet">No request has been recorded.</p>`;
  const contexts = stated.filter((s) => s.context);
  // What the image built for the board really wrote to the chip, from the latest register trace: on the page beside
  // the requirements, marked when the code has changed since, and never presented as a run on the board. A trace
  // that was asked for and could not be made is said here too, with why, not left to the log alone.
  const trace = here.findLast((e) => e.kind === "trace");
  const account = trace ? ((await readEvidenceOutput(dir, trace.id)) ?? "").trim() : "";
  const chipLines = account.split("\n").map((l) => l.trim()).filter(Boolean);
  const chipHead = /^ON THE CHIP \((.*)\):?$/.exec(chipLines[0] ?? "");
  const traceOld = trace ? trace.fingerprint !== state.fingerprint : false;
  const notTraced = trace && !trace.ok ? (chipLines.map((l) => /^Not traced: (.*)$/.exec(l)?.[1]).find(Boolean) ?? /not traced \((.*)\)\s*$/.exec(trace.summary)?.[1] ?? "no reason was recorded").replace(/\.$/, "").replace(/^([\s\S]{400}\S*)\s[\s\S]*$/, "$1 …") : "";
  // A chip was named and no trace was ever started: said in one line with what it is waiting for, so the person
  // does not look for a panel that will not come.
  const noTraceWhy = trace || !target.part || framework ? ""
    : !target.board ? "no board is named, so there is no board image to trace"
    : blocked ? `the image for ${target.board} cannot be built on this computer yet, and the trace is of that image`
    : boardBuild && !boardBuild.ok ? `the build for ${target.board} failed, and the trace is of that image`
    : !buildFresh ? `the image for ${target.board} has not been built from this code yet, and the trace is of that image`
    : reqs.some((r) => r.method !== "manual" && r.status !== "verified") ? "the image is traced once every requirement a run can decide has passed"
    : "the trace of this image has not been recorded yet";
  const chipView = !trace ? (noTraceWhy ? `<h2>On the chip</h2><div class="onchip"><p class="quiet">${show(target.part)} was not traced: ${show(noTraceWhy)}.</p></div>` : "")
    : !trace.ok ? `<h2>On the chip</h2><div class="onchip${traceOld ? " old" : ""}"><p class="quiet">The image built for the board was not traced (${esc(trace.id)}): ${shownRecord(notTraced)}.</p></div>`
    : chipLines.length ? `<h2>On the chip</h2><div class="onchip${traceOld ? " old" : ""}"><p class="quiet">${show(((h) => h.charAt(0).toUpperCase() + h.slice(1))(chipHead ? chipHead[1]! : "a register trace of the image built for the board, on a bare processor core; not a run on the board"))} (${esc(trace.id)}).${traceOld ? " <em>The code has changed since this trace.</em>" : ""}</p><ul>${chipLines.slice(chipHead ? 1 : 0, 14).map((l) => `<li>${show(l)}</li>`).join("")}</ul></div>`
    : "";
  const notCheckedView = notChecked.length ? `<h2>Not checked by Deployable</h2><p class="quiet">Deployable cannot run or measure these, so it gives no result for them.</p><div class="cards">${notChecked.map(apartCard).join("")}</div>` : "";
  // Light: each check with the person's words it stands for, then what no check decided and why.
  const lightCard = (c: { says?: string; text: string; result: string }) => {
    const [word, cls] = lightOld ? ["Out of date", "todo"] : c.result === "pass" ? ["Passed", "ok"] : c.result === "fail" ? ["Failed", "bad"] : ["Not judged", "idle"];
    return `<article class="req ${cls}"><header><h3>${show(c.says ?? sayCheck(c.text.replace(/^(?:PASS|FAIL) /, ""))?.what ?? "Check")}</h3><span class="pill ${cls}">${word}</span></header><ul class="checks"><li class="${lightOld ? "" : cls === "idle" ? "" : cls}"${said(c.text.replace(/^(?:PASS|FAIL|NOT JUDGED) /, ""))}</li></ul></article>`;
  };
  const lightView = `<h2>What was checked</h2>${light?.checks.length ? `<p class="quiet">Each figure was measured in the run and compared by arithmetic. The headings are Claude's account of what you asked.</p><div class="cards">${light.checks.map(lightCard).join("")}</div>` : `<p class="quiet">${boardOnly ? "Nothing: the program did not run here." : "Nothing has been checked by rule yet."}</p>`}${light?.notChecked.length ? `<h2>Not checked</h2><div class="cards">${light.notChecked.map((n) => `<article class="req"><header><h3>${show(n.says)}</h3><span class="pill">Not checked</span></header><p class="how">${show(n.why)}</p></article>`).join("")}</div>` : ""}`;
  const reqView = isLight ? lightView : `<h2>What you asked</h2>${askedView}${contexts.length ? `<p class="quiet">Set aside as context, with nothing to build: ${contexts.map((s) => `“${show(s.quote)}”`).join(", ")}${/[.!?]$/.test(contexts[contexts.length - 1]!.quote.trim()) ? "" : "."}</p>` : ""}<h2>Requirements</h2>${total && !checked ? `<p class="warn">Not yet checked against your request.</p>` : ""}${total ? `<div class="cards">${reqs.map(card).join("")}</div>` : `<p class="quiet">No requirements yet.</p>`}${notCheckedView}`;

  // ── Deployable ──
  const words = `${request?.request ?? ""} ${(light?.checks ?? []).map((c) => c.says ?? "").join(" ")} ${reqs.map((r) => `${r.title} ${r.statement}`).join(" ")}`.toLowerCase();
  // The run goes into the page as data a script reads: cleaned like every other text, and its paths shortened.
  const bench0 = saved ? benchData(saved, words) : undefined;
  const data = bench0 ? cleanDeep({ ...bench0, l: bench0.l.map(([ms, text]) => [ms, tidy(text)] as [number, string]), ...(bench0.y ? { y: bench0.y.map(([ms, text]) => [ms, tidy(text)] as [number, string]) } : {}) }) : undefined;
  const termOf = async (ev: Evidence, title: string, n: number): Promise<string> => {
    const text = lastLines(tidy((await readEvidenceOutput(dir, ev.id)) ?? ""), n);
    return `<div class="term"><div class="termhead"><span>${title}</span><span>${esc(ev.id)}${ev.fingerprint !== state.fingerprint ? ", older code" : ""}</span></div><pre class="con">${text ? esc(text) : "<i>nothing was printed</i>"}</pre></div>`;
  };
  // Beside a simulated run, what the board itself sent has its own place, so that the two are never taken for each other.
  const heard = framework ? undefined : here.findLast((e) => e.kind === "serial");
  const boardSent = heard ? `<section class="band pcbband" aria-label="Your board"><div class="bench idle">
<div class="board"><span class="silk">${esc(`your board${boardName ? ` · ${boardSaid}` : ""} · not simulated`)}</span>
${await termOf(heard, "Serial output read from the board", 14)}
<p class="silk-note">This is what the board itself sent. Where a check times these lines, the times are when each line reached this computer (host arrival times, with the USB link's own jitter), not the board's own clock.</p>
</div></div></section>` : "";
  let bench: string;
  if (emuRun) {
    // A run of the program on an emulated chip: what it printed, and nothing drawn that was not seen.
    bench = `<section class="band pcbband" aria-label="The emulated run"><div class="bench idle">
<div class="board"><span class="silk">${esc(`${emulator} · an emulated chip, not hardware`)}</span>
${await termOf(emuRun, "What the program printed", 14)}
<p class="silk-note">Only what the program printed is read from this run. No pin is seen, and the lines carry no time.</p>
</div></div></section>`;
  } else if (framework && !saved) {
    // Nothing is simulated for this framework: Deployable is the person's own board, and what was read from it.
    const read = here.findLast((e) => e.kind === "serial");
    bench = `<section class="band pcbband" aria-label="Your board"><div class="bench idle">
<div class="board"><span class="silk">${esc(`your board${boardName ? ` · ${boardSaid}` : ""} · ${framework}`)}</span>
${read ? await termOf(read, "Serial output read from the board", 14) : ""}
<p class="silk-note">${read ? "This is what the board itself sent. Nothing here was simulated. Where a check times these lines, the times are when each line reached this computer (host arrival times, with the USB link's own jitter), not the board's own clock." : `Deployable does not simulate ${esc(framework)} code. What the board prints, a capture of its pins and what you see there are shown here once the code is on it.`}</p>
</div></div></section>`;
  } else {
    // Before any run, the board shows the parts the requirements speak of, unlit, so the person sees what is coming.
    const named = [...new Set([...words.matchAll(/\b(led[0-3]|sw[01]|ain[01]|pwm_led[0-3])\b/g)].map((m) => m[1]!))];
    const idle: Series[] = (named.length || !total ? named : ["led0"]).map((n, i) => ({ n, k: /^sw/.test(n) ? "btn" : /^ain/.test(n) ? "ain" : /^pwm/.test(n) ? "pwm" : "led", c: Object.values(COLOURS)[i % 4] }));
    // A finger is drawn on the screen itself, and needs no button of its own.
    const shown = (data?.x ?? idle).filter((x) => !data?.f || !/^touch\d*$/.test(x.n));
    const part = (x: Series) => `<div class="part ${x.k === "sen" ? "ain sen" : x.k}" data-n="${esc(x.n)}"${x.c && /^#[0-9a-f]{3,8}$/i.test(x.c) ? ` style="--c:${x.c}"` : ""}><i></i><small>${esc(x.n)}</small><b class="v"></b></div>`;
    const ins = shown.filter((x) => x.k === "btn" || x.k === "ain" || x.k === "sen").map((x) => `<div class="lane">${part(x)}<span class="tr" data-n="${esc(x.n)}"></span></div>`).join("");
    const outs = shown.filter((x) => x.k === "led" || x.k === "pwm").map((x) => `<div class="lane"><span class="tr" data-n="${esc(x.n)}"></span>${part(x)}</div>`).join("");
    // The chip is the planned board's, whether or not it has been built for yet.
    const chip = sketch ? (boardName ?? "your sketch").replace(/_/g, " ") : boardSaid || "your program";
    // Drawn as a ring where the person's words, or the sketch, call it one.
    const ring = (n: number) => n >= 6 && n <= 60 && /\bring\b/i.test(words);
    const onBoard = run?.level === "hardware";
    const recording = run?.kind === "measure";
    // The run that plays is the last one that finished. Where a later attempt built or ran and decided nothing, the
    // panel says it shows an older run, and its checks are not drawn as results of the code as it is now.
    const older = run && stopped && here.indexOf(stopped) > here.indexOf(run) ? stopped : undefined;
    const olderWhy = older ? `${older.detail.stage === "build" ? "did not build" : "did not finish"}` : "";
    const results = saved?.checks.length ? `<ul class="checks measured${older ? " old" : ""}">${saved.checks.map((c) => `<li class="${older ? "" : c.pass === true ? "ok" : /^NOT JUDGED /.test(c.text) ? "" : "bad"}"${said(c.text.replace(/^(PASS|FAIL) /, "").replace(/^NOT JUDGED /, "Not judged: "))}</li>`).join("")}</ul>` : "";
    const olderNote = older && run ? `<b>This is an older run (${esc(run.id)}), not the latest.</b> The latest attempt (${esc(older.id)}) ${olderWhy}, so what plays here, and the checks under it, are of earlier code and say nothing about the code as it is now. ` : "";
    const runNote = olderNote + (recording && run ? shownRecord(run.summary) : saved ? esc(`${secs} s of simulated time on Zephyr's native_sim board. Times are exact to 0.1 ms; nothing electrical is modelled.`) : "");
    const tall = (data?.v ?? []).some((e) => e.h > e.w);
    const con = data && (data.l.length || data.untimed || data.y?.length || !data.v) ? `<div class="term"><div class="termhead"><span>Serial console</span><span>${plural(data.l.length + data.untimed, "line")}${data.untimed ? `, ${data.untimed} without a time` : ""}</span></div><pre id="con" class="con" aria-live="off"></pre></div>` : "";
    bench = `<section class="band pcbband" aria-label="The bench"><div class="bench${data ? "" : " idle"}">
<div class="board${tall ? " side" : ""}"><span class="silk">${esc(older && run ? `older run (${run.id}) · the latest attempt (${older.id}) ${olderWhy}` : onBoard ? "recorded on the real board" : recording ? "a recording · not said to be from the board" : "the test, on pretend pins")}</span>
<div class="pcb${ins ? "" : " noin"}">${ins ? `<div class="col">${ins}</div>` : ""}<div class="mcu"><div class="chip"><b>${esc(chip)}</b><small>${data ? (older ? "an older run" : onBoard ? "recorded" : recording ? "from a recording" : "simulated") : "waiting for a run"}</small></div></div>${outs ? `<div class="col">${outs}</div>` : `<div class="col"><p class="silk-note">${data ? data.v ? "" : "This run changed no pin." : "The run plays here once the code is written and verified."}</p></div>`}</div>${data ? "" : `<p class="silk-note">The run plays here once the code is written and verified.</p>`}
${(data?.v ?? []).map((e, i) => `<figure class="${e.h !== 1 ? "lcd" : ring(e.w) ? "ring" : "strip"}"><span class="glass"><canvas data-v="${i}"${e.h === 1 && ring(e.w) ? ` data-ring="1"` : ""} role="img" aria-label="${e.h === 1 ? `The LED ${ring(e.w) ? "ring" : "strip"} of ${e.w}` : `The ${e.w} by ${e.h} screen`} as the program drew it"></canvas></span><figcaption>${e.h === 1 ? `LED ${ring(e.w) ? "ring" : "strip"} · ${e.w} LEDs` : `screen · ${e.w}×${e.h}`} · ${plural(e.at.length + (e.skip ?? 0), "picture")}${e.skip ? `, ${e.at.length} played here` : ""}</figcaption></figure>`).join("")}
${tall ? "" : con}
</div>
${data ? `<div class="scope"><div class="controls"><button type="button" id="play" aria-label="Pause">❚❚</button><input type="range" id="seek" min="0" max="1000" value="0" aria-label="Moment in the run"><span id="clock"></span></div><svg id="tl" role="img" aria-label="Timeline of the pins and printed lines"></svg>${tall ? con : ""}<p class="note">${runNote}</p>${results}</div>` : ""}
</div></section>`;
  }

  // ── The live board ──
  // The same program running in the page, kept only for the very code it was built from.
  const live = saved && !framework && !stopped ? await readLive(dir, state.fingerprint) : undefined;
  let liveSection = "";
  if (live?.parts && data) {
    const colours = new Map(data.x.flatMap((x) => (x.c ? [[x.n, x.c] as [string, string]] : [])));
    const view = liveView({ ...cleanDeep(live), parts: live.parts as LiveParts }, { chip: sketch ? (boardName ?? "your sketch").replace(/_/g, " ") : boardSaid || "your program", ...(boardName && !emulatedBoard ? { board: boardName } : {}), ...(target.part && boardName && !emulatedBoard ? { own: target.part } : {}), colours }, esc);
    liveSection = view;
    bench = `<p class="wrap quiet" id="lwhy" hidden></p>${bench}`;
  } else if (live?.why && data) bench = bench.replace(/<\/section>$/, () => `<p class="wrap quiet">This one cannot be tried on the page: ${esc(live.why!)}.</p></section>`);
  const playable = Boolean(live?.parts && data);

  // ── The code and the log ──
  const marked = files.filter((f) => f.marked);
  const hiddenValues = files.reduce((n, f) => n + f.hidden, 0);
  const codeNotes = `${marked.length ? `<p class="warn">${esc(marked.map((f) => f.rel).join(", "))} ${marked.length === 1 ? "holds" : "hold"} characters that draw nothing or change the order text is read in. They are shown here as marks such as ⟪U+202E⟫, so what you read is what is compiled.</p>` : ""}<p class="quiet codenote">Values of settings named like passwords, keys or tokens are shown as “(hidden)”${hiddenValues ? ` (${plural(hiddenValues, "value")} here)` : ""}, and files named like secrets are left out${code.leftOut ? ` (${plural(code.leftOut, "file")} here)` : ""}. The files on disk are unchanged.</p>`;
  const codeView = files.length ? `<div class="files" role="tablist">${files.map((f, i) => `<button type="button" class="file" data-f="${i}" aria-pressed="${i === 0}">${esc(f.rel)}</button>`).join("")}</div>${files.map((f, i) => `<pre class="code" data-f="${i}" data-ext="${esc(path.extname(f.rel).toLowerCase() || path.basename(f.rel))}"${i ? " hidden" : ""}>${esc(f.text)}</pre>`).join("")}${codeNotes}` : `<p class="quiet">The firmware's files appear here once they are written.</p>${code.leftOut ? codeNotes : ""}`;
  const lastBuild = here.findLast((e) => e.kind === "build");
  const tail = lastBuild ? hideSecretValues(lastLines(tidy((await readEvidenceOutput(dir, lastBuild.id)) ?? ""), 14)) : "";
  const apartNote = apart ? `<p class="quiet apart">${plural(apart, "record")} in this folder ${apart === 1 ? "was" : "were"} not made on this computer and ${apart === 1 ? "is" : "are"} not counted. Run verify again here.</p>` : "";
  const logRow = (e: Evidence) => `<li class="${e.foreign ? "far" : e.ok ? "ok" : "bad"}"><span class="id">${esc(e.id)}</span><b>${esc(stepName(e))}</b><span>${shownRecord(e.summary)}${e.foreign ? ` <em class="far">from another computer</em>` : e.fingerprint !== state.fingerprint ? ` <em>older code</em>` : ""}</span><time datetime="${esc(e.at)}">${esc(String(e.at ?? "").slice(11, 16))}</time></li>`;
  const logView = state.evidence.length ? `${apartNote}<ol class="log">${state.evidence.slice(-30).reverse().map(logRow).join("")}</ol>${tail ? `<h2>Last build${lastBuild?.ok ? "" : " (failed)"}, final lines</h2><pre class="out">${esc(tail)}</pre>` : ""}` : `<p class="quiet">Every build and run is listed here with its time and result.</p>`;

  const tally = total && ran ? [[passed, "ok", "passed"], [failed, "bad", "failing"], [stale, "todo", "out of date"], [open + inconclusive, "idle", "not shown"]].filter(([n]) => n) as [number, string, string][] : [];
  const tab = (id: string, label: string, count: number, on: boolean) => `<button type="button" role="tab" id="t-${id}" aria-controls="v-${id}" aria-selected="${on}" tabindex="${on ? 0 : -1}">${label}${count ? ` <span>${count}</span>` : ""}</button>`;
  const rail = `<ol class="rail${stages.length > 4 ? " six" : ""}" style="--n:${stages.length}">${stages.map((x) => `<li class="${x.state}"><b>${x.name}</b><small>${show(x.note)}</small></li>`).join("")}</ol>`;
  // Everything asked for has passed, and the board's file is of this code: how it got there goes to the history.
  const steps = stepsOf(playable);
  // Before the first run of a strict project the stages of agreeing on the list matter more than the files.
  const strip = isLight || ran ? `<ol class="made" aria-label="What there is so far">${steps.map((x) => `<li class="${x.state}"><b>${esc(x.title)}</b><span>${show(x.what)}</span>${x.how ? `<small>${show(x.how)}</small>` : ""}${x.tab ? `<button type="button" data-to="${x.tab.id}">${esc(x.tab.label)}</button>` : ""}</li>`).join("")}</ol>` : "";
  const settled = ran && (total > 0 || isLight) && passed === total && (!boardName || buildFresh);
  // One screenful at a time, in the order a person goes: try it, load it, then what stands behind it.
  if (boardOnly && !data) bench = "";
  const watch = data ? `<div class="wrap"><h2>${run?.kind === "measure" ? "The recording" : "Watch the test"}</h2><p class="quiet">${run?.kind === "measure" ? "What was recorded, played back." : "The inputs the test gave your program, and what it did."} Drag the bar to any moment.</p></div>` : "";
  const tabs: [string, string, number, string][] = [
    ...(playable ? [["try", "Try it", 0, liveSection] as [string, string, number, string]] : []),
    ...(shown ? [["load", "Put it on your board", 0, `<div class="wrap">${shown.html}</div>`] as [string, string, number, string]] : []),
    ["reqs", ran || isLight ? "Test results" : "Requirements", total + unchecked, `<div class="wrap">${beforeAfter}${reqView}</div>${watch}${bench}${boardSent}${chipView ? `<div class="wrap">${chipView}</div>` : ""}`],
    ...(insideView ? [["mem", "Memory", 0, `<div class="wrap">${insideView}</div>`] as [string, string, number, string]] : []),
    ["code", "Code", files.length, `<div class="wrap">${codeView}</div>`],
    ["log", "History", state.evidence.length, `<div class="wrap">${strip && !isLight ? `<h2>How it got here</h2>${rail}` : ""}${logView}</div>`],
  ];
  const writtenAt = new Date().toISOString();
  const search = `A firmware workbench for the ${name} project: what was asked for, each requirement with its result and the words it comes from, and the run played back on a drawn development board beside a logic-analyser timeline and a serial console. Also shows the code and a log of every build and run. Also called a verification report, test dashboard or hardware bench.`;
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(name)} workbench</title>
<meta name="claude:search" content="${esc(search.slice(0, 590))}">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter+Tight:wght@600;700&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;600&display=swap">
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#0d1113);--ink:light-dark(#0f1416,#e7ecee);--mute:light-dark(#55626a,#9aa7ae);--line:light-dark(#e1e6e8,#232c31);--soft:light-dark(#f3f6f6,#151b1e);--ok:light-dark(#137a43,#5fd394);--okb:light-dark(#e2f4e9,#11301f);--bad:light-dark(#c62f26,#ff8075);--badb:light-dark(#fce5e2,#3a1613);--todo:light-dark(#935c00,#f3b754);--todob:light-dark(#fbefd6,#33260c);--acc:light-dark(#1d4ed8,#7aa5ff);--desk:light-dark(#e3ecff,#111a30);--deskink:light-dark(#14203a,#e6edff);--silk:#eef3ff;--mono:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;--sans:Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}[hidden]{display:none!important}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 var(--sans);overflow-x:clip}
.wrap{max-width:1500px;margin:0 auto;padding-inline:max(16px,2.5vw)}
.band{padding-block:clamp(14px,1.6vw,24px)}
h1{font:700 clamp(23px,2.1vw,30px)/1.12 "Inter Tight",var(--sans);margin:2px 0;letter-spacing:-.01em;text-wrap:balance}
h2{font:600 17px/1.3 "Inter Tight",var(--sans);margin:22px 0 8px}
h3{font-size:16px;margin:0;flex:1}
p{margin:0}
.kicker{color:var(--mute);font-weight:500;font-size:15px}
.sub{font-size:15px;color:var(--mute);max-width:70ch}.sub em{font-style:normal;color:var(--mute)}
.top{padding-block:14px 12px;display:grid;gap:12px}.go.to{font-size:15px;min-height:44px;padding:13px 20px;align-self:center}.go.to[hidden]{display:none}.head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:end;gap:8px 24px}
.legend{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:14px;color:var(--mute)}.legend b{color:var(--ink)}
.legend span::before{content:"";display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:6px;background:var(--line)}
.legend .ok::before{background:var(--ok)}.legend .bad::before{background:var(--bad)}.legend .todo::before{background:var(--todo)}
.rail{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(var(--n,4),minmax(0,1fr));gap:6px}
.rail li{border-top:3px solid var(--line);padding:5px 2px 0;display:grid;gap:0;align-content:start}
.rail li{overflow-wrap:anywhere}.rail b{font-size:13px}.rail small{font-size:12px;color:var(--mute);line-height:1.35}
.rail .na{border-top-style:dashed}.rail .na b{color:var(--mute);font-weight:500}
.rail .done{border-color:var(--ok)}.rail .bad{border-color:var(--bad)}.rail .now{border-color:var(--acc)}.rail .wait b{color:var(--mute);font-weight:500}
.rail .done b::before{content:"✓ ";color:var(--ok)}.rail .bad b::before{content:"! ";color:var(--bad)}
.rail .now b::after{content:"";display:inline-block;width:8px;height:8px;margin-left:7px;border-radius:50%;background:var(--acc);animation:pulse 1.4s ease-in-out infinite}
@keyframes pulse{50%{opacity:.2}}
.made{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
.made li{border:1px solid var(--line);border-top:4px solid var(--line);border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:3px;overflow-wrap:anywhere}
.made .done{border-top-color:var(--ok)}.made .bad{border-top-color:var(--bad)}.made .now{border-top-color:var(--acc)}
.made b{font-size:14px}.made span{font-size:15px}.made small{font-size:13px;color:var(--mute);line-height:1.4}.made :is(.wait,.skip) b,.made :is(.wait,.skip) span{color:var(--mute)}
.made .done b::before{content:"✓ ";color:var(--ok)}.made .bad b::before{content:"✗ ";color:var(--bad)}
.made button{margin-top:auto;align-self:start;font:600 14px var(--sans);color:var(--acc);background:none;border:0;padding:8px 0 2px;min-height:32px;cursor:pointer;text-decoration:underline;text-underline-offset:3px}
.next{background:var(--soft);border-radius:10px;padding:10px 14px;font-size:15px}.next b{color:var(--acc)}
.pcbband{background:var(--desk);color:var(--silk)}.pcbband>.quiet{color:var(--deskink)}
.bench{max-width:1500px;margin:0 auto;padding-inline:max(16px,2.5vw);display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:clamp(14px,1.6vw,24px);align-items:start}
.bench.idle{grid-template-columns:minmax(0,1fr);max-width:760px}
.board{position:relative;border-radius:14px;padding:30px 16px 16px;background:radial-gradient(circle at 14px 14px,var(--desk) 0 4px,#ffc83d 4px 6.5px,transparent 7px),radial-gradient(circle at calc(100% - 14px) 14px,var(--desk) 0 4px,#ffc83d 4px 6.5px,transparent 7px),radial-gradient(circle at 14px calc(100% - 14px),var(--desk) 0 4px,#ffc83d 4px 6.5px,transparent 7px),radial-gradient(circle at calc(100% - 14px) calc(100% - 14px),var(--desk) 0 4px,#ffc83d 4px 6.5px,transparent 7px),#2350b8;display:grid;gap:14px}
.silk{position:absolute;top:9px;left:30px;font:600 11px var(--mono);opacity:.75}
.silk-note{font:13px/1.4 var(--mono);opacity:.8;padding:8px}
.pcb{position:relative;z-index:0;display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;min-height:150px}
.bench:has(.side){grid-template-columns:minmax(0,5fr) minmax(0,7fr)}.board.side{grid-template-columns:minmax(110px,1fr) minmax(0,2.4fr);align-items:center}.board.side .pcb{grid-template-columns:minmax(0,1fr);justify-items:center;gap:14px;min-height:0}.board.side .col{display:flex;flex-wrap:wrap;justify-content:center;gap:10px}.board.side .tr{display:none}.board.side .lane{min-height:0}.board.side .term{grid-column:1/-1}
.pcb.noin{grid-template-columns:auto minmax(0,1fr)}
.col{display:grid;gap:10px;align-content:center}
.lane{display:flex;align-items:center;min-height:66px}
.tr{flex:1;min-width:14px;height:4px;border-radius:2px;background:#7f9fe8;position:relative}
.tr::after{content:"";position:absolute;inset:-1px 0;border-radius:3px;background:#ffd27a;box-shadow:0 0 10px #ffbf47;opacity:var(--on,0)}
.mcu{padding:12px 4px}
.chip{position:relative;width:clamp(86px,11vw,118px);aspect-ratio:1;border-radius:7px;background:radial-gradient(circle at 13px 13px,#3a4044 0 3.5px,transparent 4px),#16191b;box-shadow:inset 0 0 0 1px #ffffff14,0 4px 10px #0007;display:grid;place-content:center;text-align:center;padding:8px;color:#d6dfdb}
.chip::before,.chip::after{content:"";position:absolute;z-index:-1;background:repeating-linear-gradient(90deg,#c7cdd0 0 4px,transparent 4px 10px);inset:-8px 10px}
.chip::after{background:repeating-linear-gradient(0deg,#c7cdd0 0 4px,transparent 4px 10px);inset:10px -8px}
.chip b{font:600 12px/1.25 var(--mono);overflow-wrap:anywhere}.chip small{font-size:11px;opacity:.65}
.part{display:grid;justify-items:center;gap:3px;width:68px;flex:none}
.part small{font:600 12px var(--mono)}.part .v{font:400 11px var(--mono);opacity:.75;min-height:1.2em}
.part i{position:relative;display:block}
.led i,.pwm i{width:24px;height:30px;border-radius:12px 12px 4px 4px;background:color-mix(in srgb,var(--c) 28%,#141414);box-shadow:inset 0 -3px 0 #0006}
.led i::after,.pwm i::after{content:"";position:absolute;inset:0;border-radius:inherit;background:radial-gradient(circle at 38% 28%,#fff 0 10%,var(--c) 48%);opacity:var(--on,0)}
.led i::before,.pwm i::before{content:"";position:absolute;inset:-20px;border-radius:50%;background:radial-gradient(circle,var(--c),transparent 62%);opacity:calc(var(--on,0)*.6)}
.btn i{width:34px;height:34px;border-radius:6px;background:#2b3135;box-shadow:inset 0 0 0 2px #181c1f;display:grid;place-items:center}
.btn i::after{content:"";width:20px;height:20px;border-radius:50%;background:#59636a;box-shadow:0 2px 0 #121517}
.btn.on i::after{transform:translateY(2px);box-shadow:none;background:#ffcf6b}
.ain i{width:36px;height:36px;border-radius:50%;background:#1d2326;border:3px solid #48525a}
.ain i::after{content:"";position:absolute;left:50%;top:3px;width:3px;height:12px;margin-left:-1.5px;border-radius:2px;background:var(--silk);transform-origin:50% 12px;transform:rotate(calc(-135deg + var(--on,0)*270deg))}
.ba{margin:0 0 28px}.ba table{width:100%;border-collapse:collapse;font-size:15px}.ba th,.ba td{text-align:left;vertical-align:top;padding:9px 12px 9px 0;border-top:1px solid var(--line)}.ba thead th{font-size:13px;color:var(--mute);border:0}.ba tbody th{font:600 13px/1.6 var(--mono);white-space:nowrap}.ba .diff td:last-child{color:var(--acc);font-weight:600}.ba .kept td{color:var(--mute)}
.lcd,.strip,.ring{margin:0;display:grid;justify-items:center;gap:6px}.lcd{width:100%}.glass{position:relative;display:block;width:fit-content;max-width:100%}.strip .glass{width:100%}.lcd canvas{display:block;max-width:100%;border:10px solid #0b0d0e;border-radius:10px;background:#000;box-shadow:0 6px 16px #0008}.finger{position:absolute;width:38px;height:38px;margin:-19px 0 0 -19px;border-radius:50%;background:#ffffff59;box-shadow:0 0 0 2px #fff,0 0 0 3px #0006;pointer-events:none}.strip canvas{width:100%;border-radius:8px;background:#0b0d0e}
.ring canvas{width:200px;height:200px;border-radius:50%;background:radial-gradient(circle closest-side,#2350b8 0 61%,#0b0d0e 62%)}.lcd figcaption,.strip figcaption,.ring figcaption{font:12px var(--mono);opacity:.8}
.term{background:#101a36;border-radius:8px;box-shadow:inset 0 0 0 1px #ffffff14;overflow:hidden}
.termhead{display:flex;justify-content:space-between;gap:10px;padding:6px 10px;font:12px var(--mono);color:#a9bbe6;background:#17244a}
.con{margin:0;padding:8px 10px;min-height:7em;font:13px/1.6 var(--mono);color:#e6edff;white-space:pre;overflow-x:auto}
.con i{font-style:normal;color:#8fa3cc}
.scope{background:#101a36;border-radius:14px;padding:12px 14px 14px;display:grid;gap:10px}
.controls{display:flex;align-items:center;gap:12px}
#play{flex:none;width:44px;height:44px;border-radius:50%;border:0;background:#ffc83d;color:#14203a;font:700 14px var(--sans);cursor:pointer}
#play:focus-visible,#seek:focus-visible,[role=tab]:focus-visible,.file:focus-visible{outline:2px solid #ffd27a;outline-offset:2px}
#seek{flex:1;accent-color:#ffc83d;height:28px}
#clock{font:12px var(--mono);color:#a9bbe6;white-space:nowrap}
#tl{display:block;width:100%;touch-action:none;cursor:ew-resize}
#tl text{font:12px var(--mono);fill:#a9bbe6}#tl .nm{font-weight:600}
.note{font-size:13px;color:#a9bbe6}
.checks{list-style:none;margin:0;padding:0;display:grid;gap:4px;font:13px/1.45 var(--mono)}.req .checks{font:14px/1.45 var(--sans)}.checks small{color:var(--mute);font-size:12.5px;white-space:nowrap}details.how summary{cursor:pointer;color:var(--mute)}
.checks li{padding-left:1.4em;text-indent:-1.4em}.checks li::before{content:"·";display:inline-block;width:1.4em;text-indent:0;font-weight:700}
.checks .ok::before{content:"✓";color:var(--ok)}.checks .bad{color:var(--bad)}.checks .bad::before{content:"✗"}
.measured .ok::before{color:#5fd394}.measured .bad{color:#ff8a80}.measured{color:#dce6ff}
.tabbar{position:sticky;top:0;z-index:5;background:var(--bg);border-bottom:1px solid var(--line)}.tabs button{flex:none;white-space:nowrap}.tabs{display:flex;gap:2px;overflow-x:auto;scrollbar-width:none}
[role=tab]{font:600 15px var(--sans);color:var(--mute);background:none;border:0;border-bottom:3px solid transparent;padding:10px 14px;min-height:46px;cursor:pointer;white-space:nowrap}
[role=tab][aria-selected=true]{color:var(--ink);border-color:var(--acc)}
[role=tab] span{font-size:12px;background:var(--soft);border-radius:999px;padding:1px 8px;margin-left:4px}
.view{padding-bottom:24px}#v-try{padding:0}#v-reqs>.pcbband{margin-top:12px}
blockquote{margin:0;padding:2px 0 2px 14px;border-left:4px solid var(--acc);font-size:16px;line-height:1.45;max-width:70ch}
.answers{margin:12px 0 0;display:grid;gap:8px;font-size:15px}.answers dt{color:var(--mute)}.answers dd{margin:0;font-weight:600}
.quiet{color:var(--mute);font-size:15px}.warn{color:var(--bad);font-weight:600;margin-bottom:8px}
.onchip{border:1px solid var(--line);border-radius:12px;padding:14px 18px;max-width:880px}.onchip p{margin:0}.onchip ul{margin:8px 0 0;padding-left:18px}.onchip li{margin:4px 0}.onchip.old{opacity:.7}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,340px),1fr));gap:12px}
.req{border:1px solid var(--line);border-radius:12px;padding:14px 16px;display:grid;gap:8px;align-content:start;background:var(--bg)}
.req.ok{border-left:4px solid var(--ok)}.req.bad{border-left:4px solid var(--bad)}.req.todo{border-left:4px solid var(--todo)}
.req header{display:flex;align-items:baseline;gap:10px}
.id{font:600 12px var(--mono);color:var(--mute)}
.pill{font-size:12px;font-weight:600;padding:2px 10px;border-radius:999px;white-space:nowrap;background:var(--soft);color:var(--mute)}
.pill.ok{background:var(--okb);color:var(--ok)}.pill.bad{background:var(--badb);color:var(--bad)}.pill.todo{background:var(--todob);color:var(--todo)}
.from{font-size:14px;color:var(--mute)}.from.none{color:var(--bad)}
.how{font-size:13px;color:var(--mute);border-top:1px solid var(--line);padding-top:8px}
.files{display:flex;gap:6px;overflow-x:auto;padding:4px 0 10px}
.file{font:600 13px var(--mono);color:var(--mute);background:var(--soft);border:1px solid var(--line);border-radius:8px;padding:7px 12px;min-height:38px;cursor:pointer;white-space:nowrap}
.file[aria-pressed=true]{color:var(--ink);border-color:var(--acc)}
.code,.out{margin:0;padding:14px 16px;background:var(--soft);border-radius:12px;font:13px/1.6 var(--mono);overflow-x:auto;tab-size:4;white-space:pre}
.code{max-height:max(420px,calc(100vh - 240px));overflow-y:auto}.scope .checks{font:14px/1.45 var(--sans)}.scope .checks small{color:#aebde6}.scope .term .con{max-height:15em;overflow-y:auto}
.code .g{float:left;margin:-14px 14px -14px -16px;padding:14px 10px 14px 16px;text-align:right;color:var(--mute);opacity:.6;user-select:none;border-right:1px solid var(--line)}
.code .c{color:var(--mute);font-style:italic}.code .k{color:light-dark(#8f2fb3,#d49cf2)}.code .s{color:light-dark(#0b7a5a,#7fdcb4)}.code .n{color:light-dark(#b3530b,#f5a266)}.code .p{color:light-dark(#0b5fa8,#7cb8f5)}
.log{list-style:none;margin:0;padding:0;border:1px solid var(--line);border-radius:12px}
.log li{display:grid;grid-template-columns:3.2em 9.5em minmax(0,1fr) auto;gap:12px;align-items:baseline;padding:9px 14px;border-top:1px solid var(--line);font-size:14px}
.log li:first-child{border-top:0}.log li.bad b{color:var(--bad)}.log li.ok b::before{content:"✓ ";color:var(--ok)}.log li.bad b::before{content:"✗ "}
.log li.far b,.log li.far>span{color:var(--mute)}.log em.far{color:var(--mute);background:var(--soft)}.apart{margin:6px 0}.codenote{margin-top:10px;font-size:13px}
blockquote,h3,.req p,.answers dt,.answers dd,.checks li,.onchip li,.onchip p,.log li>span,.code,.out,.con,.note,.next,.sub,.file,.part small,.chip b,.rail small,.made span{unicode-bidi:isolate}
.log time{color:var(--mute);font-size:13px;white-space:nowrap}.log em{font-style:normal;font-size:12px;color:var(--todo);background:var(--todob);border-radius:999px;padding:0 7px}
footer{color:var(--mute);font-size:12px;padding-block:12px 20px}
@media (max-width:900px){.made{grid-template-columns:repeat(2,minmax(0,1fr))}.bench,.bench:has(.side){grid-template-columns:minmax(0,1fr)}.rail.six{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media (max-width:540px){.made{gap:6px}.made li{padding:8px 9px}.made small{display:none}.rail,.rail.six{grid-template-columns:repeat(auto-fit,minmax(40px,1fr))}.rail li:not(.now,.bad){font-size:0;padding:0}.rail li:not(.now,.bad)>*{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}.rail li:is(.now,.bad){grid-column:span 3}.tabs button span{display:none}.pcb,.pcb.noin{grid-template-columns:minmax(0,1fr)}.col{grid-auto-flow:column;justify-content:center;grid-auto-columns:68px}.tr{display:none}.lane{min-height:0}.mcu{justify-self:center}.log li{grid-template-columns:3.2em minmax(0,1fr)}.log li>span,.log time{grid-column:2}}
@media (prefers-reduced-motion:reduce){.rail .now b::after{animation:none}}
${LIVE_CSS}${shown ? LOAD_CSS : ""}${insideView ? FOOTPRINT_CSS : ""}</style>
</head>
<body>
<header class="wrap top">
<div class="head"><div>
<p class="kicker">${esc(name)} · ${framework ? `${esc(framework)} ` : sketch ? "Arduino " : ""}firmware workbench</p>
<h1>${esc(headline)}</h1>${where || extra ? `<p class="sub">${esc(where)}${extra ? ` <em>${esc(extra)}</em>` : ""}</p>` : ""}${typeof unsupportedBoard === "string" && unsupportedBoard ? `<p class="quiet">Board: ${show(unsupportedBoard.slice(0, 128))}. Not supported by Deployable; simulated run only.</p>` : ""}${apartNote}
</div>${tally.length > 1 || unchecked ? `<p class="legend">${tally.map(([n, c, w]) => `<span class="${c}"><b>${n}</b> ${w}</span>`).join("")}${unchecked ? `<span class="idle apart"><b>${unchecked}</b> not checked by Deployable</span>` : ""}</p>` : ""}${shown ? `<button type="button" class="go to" data-to="load">Put it on your board</button>` : ""}</div>
${strip || rail}${next && !(settled && shown) ? `<p class="next"><b>Next</b> · ${show(next)}</p>` : ""}
</header>
<nav class="tabbar"><div class="wrap tabs" role="tablist" aria-label="Views">${tabs.map(([id, label, n]) => tab(id, label, n, id === tabs[0]![0])).join("")}</div></nav>
<main>
${tabs.map(([id, , , view]) => `<section class="view" id="v-${id}" role="tabpanel" aria-labelledby="t-${id}"${id === tabs[0]![0] ? "" : " hidden"}>${view}</section>`).join("\n")}
</main>
<footer class="wrap">Written by Deployable from its record of builds and runs at <time datetime="${writtenAt}">${writtenAt.slice(0, 16).replace("T", " ")} UTC</time>. “Passed” means the named run showed it, not that the firmware is proved correct.</footer>
${data ? `<script type="application/json" id="run">${jsonForPage(data)}</script>` : ""}
${playable ? LIVE_TAG : ""}<script>${PAGE_SCRIPT.replace(/\}$/, () => (playable ? `${LIVE_PAGE_JS}}` : "}"))}</script>${insideView ? `<script>${FOOTPRINT_JS}</script>` : ""}${shown?.script ?? ""}
</body>
</html>
`;
  // Written whole beside its name and moved into place: a link left at result.html is replaced, never written through.
  const out = await canvasPath(dir, "result.html");
  await writeWhole(out, html);
  const beside = playable ? await canvasPathForRead(dir, "live.js") : undefined;
  const script = beside ? await readRegular(beside, 32 * 1024 * 1024).catch(() => undefined) : undefined;
  // The person's own copy: everything in one file, the live board and the firmware included.
  let one: string | undefined;
  if (script !== undefined || whole || facts.version) {
    // One version at a time: the copies of older ones, and only files of that very name, give way to this one.
    const older = new RegExp(`^${reEsc(plain)}-v\\d+\\.\\d+\\.(?:html|zip)$`);
    if (facts.version) for (const f of await readdir(path.dirname(out)).catch(() => [])) if (older.test(f) && !f.startsWith(`${plain}-v${facts.version}.`)) await removeCanvasFile(dir, f).catch(() => undefined);
    let all = script === undefined ? html : html.replace(LIVE_TAG, () => `<script>${script}</script>`);
    if (whole) all = all.replace(shown!.html, () => whole.html).replace(shown!.script, () => whole.script);
    await writeWhole((one = await canvasPath(dir, oneName)), all);
  }
  return { path: out, summary, title: `${name} workbench`, bytes: Buffer.byteLength(html), steps, sources: files.map((f) => f.rel), ...(one ? { one, loads: Boolean(whole) } : {}), ...(whole ? { way: fw!.way.kind } : {}), ...(fw ? { firmware: fw.file } : {}), ...(blocked ? { blocked } : {}), builtNow: buildFresh && !emulatedBoard, ...(boardName && !emulatedBoard ? { board: sketch ? boardName.replace(/_/g, " ") : boardSaid } : {}), ...(beside && script !== undefined ? { live: { script: beside } } : {}) };
}

const LIVE_TAG = `<script src="live.js"></script>`;
const readLive = async (dir: string, fingerprint: string): Promise<LiveRecord | undefined> => {
  try {
    const at = await canvasPathForRead(dir, "live.json");
    const value: unknown = JSON.parse((at ? await readRegular(at, 1024 * 1024) : undefined) ?? "null");
    return isLiveRecord(value) && value.fingerprint === fingerprint ? value : undefined;
  } catch { return undefined; }
};

/**
 * The run as the page's script reads it, inside a <script> block: no "<", ">" or "&" is left as itself, so no text of
 * the run (a printed line saying </script> or <!--) can end the block or start another.
 */
const jsonForPage = (value: unknown): string => JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

/**
 * The times the timeline's axis is marked at, for a run of T ms drawn W wide. Kept as source text because the page
 * runs it: the same text is tested here and put into the page. It never yields more than 60 marks, whatever T is: a
 * run length of 0, or one that is not a number, gives none, where a loop stepping by it would never end.
 */
const AXIS_TICKS = "if(!(T>0)||!isFinite(T))return[];var want=Math.max(2,Math.floor((W-66)/95));if(!isFinite(want))want=2;var raw0=T/want,p10=Math.pow(10,Math.floor(Math.log10(raw0))),st=0,ks=[1,2,5,10],i,k,out=[];for(i=0;i<4;i++)if(ks[i]*p10>=raw0){st=ks[i]*p10;break}if(!(st>0)||!isFinite(st))st=T;for(k=0;k<60;k++){if(k*st>T+1e-6)break;out.push(k*st)}return out";
// A constant of this file, never text from outside: made a function here so the tests run what the page runs.
export const axisTicks = new Function("T", "W", AXIS_TICKS) as (T: number, W: number) => number[];

/** The page's own script: tabs, code colouring, local times, and the run played back on Deployable and the timeline. */
const PAGE_SCRIPT = String.raw`{
const $=(q,r=document)=>r.querySelector(q),$$=(q,r=document)=>[...r.querySelectorAll(q)];
const E=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const tabsOf=$$('[role=tab]'),openTab=id=>{for(const x of tabsOf){const on=x.id==='t-'+id;x.setAttribute('aria-selected',on);x.tabIndex=on?0:-1;$('#'+x.getAttribute('aria-controls')).hidden=!on;if(on)x.scrollIntoView({block:'nearest',inline:'nearest'})}for(const b of $$('[data-to]'))b.hidden=b.dataset.to===id;document.dispatchEvent(new Event('tab'))};
for(const b of $$('[data-to]'))b.addEventListener('click',()=>{openTab(b.dataset.to);b.blur();scrollTo({top:0})});
for(const t of tabsOf){t.addEventListener('click',()=>openTab(t.id.slice(2)));t.addEventListener('keydown',e=>{const d=e.key==='ArrowRight'?1:e.key==='ArrowLeft'?-1:0;if(!d)return;const on=tabsOf.filter(x=>!x.hidden),n=on[(on.indexOf(t)+d+on.length)%on.length];openTab(n.id.slice(2));n.focus()})}
/* A screen as large as there is room for. A small one is enlarged a whole number of times, so that every pixel is a square; a large one is scaled smoothly. */
const fitScreen=(c,w,h)=>{const fig=c.closest('figure'),b=c.clientLeft*2,room=fig.clientWidth-b;if(room<20)return;const dpr=devicePixelRatio||1,box=fig.getBoundingClientRect(),tall=Math.max(300,innerHeight-(fig.closest("#live")?box.top+scrollY+46:200)),z=Math.min(room/w,tall/h,w<=320?560/w:Infinity),k=Math.floor(z*dpr+.01),sharp=w<=320&&k>=1||Math.abs(z*dpr-1)<.12&&z*dpr>=1;c.style.width=Math.round(sharp?w*k/dpr:w*z)+b+'px';c.style.height='auto';c.style.imageRendering=sharp?'pixelated':'auto'};
const fits=new Map(),fitAll=()=>{for(const[c,v]of fits)fitScreen(c,v[0],v[1])},fitting=new ResizeObserver(fitAll),fit=(c,w,h)=>{fits.set(c,[w,h]);fitting.observe(c.closest('figure'));fitScreen(c,w,h)};addEventListener('resize',fitAll);
/* A finger on a screen, drawn over it. */
const finger=(c,id,x,y)=>{const g=c.parentElement;let d=$$('.finger',g).find(e=>e.dataset.id===String(id));if(x===null){if(d)d.remove();return}if(!d){d=document.createElement('i');d.className='finger';d.dataset.id=id;g.append(d)}const b=c.clientLeft;d.style.left=b+x*c.clientWidth+'px';d.style.top=b+y*c.clientHeight+'px'};
for(const f of $$('.file'))f.addEventListener('click',()=>{for(const x of $$('.file'))x.setAttribute('aria-pressed',x===f);for(const c of $$('.code'))c.hidden=c.dataset.f!==f.dataset.f});
for(const t of $$('time[datetime]')){const d=new Date(t.getAttribute('datetime'));if(!isNaN(d))t.textContent=t.closest('footer')?d.toLocaleString([],{dateStyle:'medium',timeStyle:'short'}):d.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'})}
const KW=/^(if|else|for|while|do|switch|case|default|break|continue|return|static|const|volatile|struct|enum|union|typedef|void|int|char|bool|true|false|unsigned|signed|long|short|float|double|sizeof|extern|inline|goto|NULL|u?int(8|16|32|64)_t|size_t)$/;
for(const pre of $$('.code')){const src=pre.textContent,c=/\.(c|h|cpp|hpp|cc|ino)$/.test(pre.dataset.ext);let out='';
const re=c?/(\/\*[\s\S]*?\*\/|\/\/[^\n]*)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(^[ \t]*#[^\n]*)|\b(0x[\da-fA-F]+|\d[\w.]*)\b|\b([A-Za-z_]\w*)\b/gm:/(#[^\n]*)|("[^"\n]*")|()\b(\d[\w.]*)\b|\b(CONFIG_\w+|[A-Za-z_]\w*(?=\())/gm;let last=0,m;
while((m=re.exec(src))){if(re.lastIndex===m.index){re.lastIndex++;continue}out+=E(src.slice(last,m.index));const w=m[0],cls=m[1]?'c':m[2]?'s':m[3]?'p':m[4]?'n':c&&!KW.test(w)?'':'k';out+=cls?'<span class="'+cls+'">'+E(w)+'</span>':E(w);last=re.lastIndex}
out+=E(src.slice(last));const n=src.split('\n').length;pre.innerHTML='<span class="g">'+Array.from({length:n},(_,i)=>i+1).join('\n')+'</span>'+out}
const raw=$('#run');let D=null;try{D=raw?JSON.parse(raw.textContent):null}catch(e){D=null}
if(D&&Array.isArray(D.x)&&$('#tl')&&$('#seek')&&$('#play')){
function axisTicks(T,W){${AXIS_TICKS}}
if(!Array.isArray(D.l))D.l=[];if(!Array.isArray(D.v))D.v=[];if(!Array.isArray(D.y))D.y=[];
const C=D.l.map(l=>[l[0],l[1],0]).concat(D.y.map(l=>[l[0],l[1],1])).sort((a,b)=>a[0]-b[0]);
let T=(+D.s||0)*1000;if(!(T>=1)||!isFinite(T))T=1;
const N=v=>isFinite(v)?+v:0,speed=T>20000?T/20000:1,S=D.x.filter(x=>x&&typeof x==='object');
const lv=(x,t)=>{if(x.b)return N(x.b[Math.min(x.b.length-1,Math.floor(t/x.w))]/100);if(x.t){let lo=0,hi=x.t.length;while(lo<hi){const m=(lo+hi)>>1;if(x.t[m]<=t)lo=m+1;else hi=m}return(N(x.v0)+lo)%2}let v=0;for(const p of x.p||[]){if(p[0]<=t)v=p[1];else break}return N(v)};
const parts=$$('.part[data-n]').map(el=>({el,x:S.find(s=>s.n===el.dataset.n),tr:$$('.tr').filter(t=>t.dataset.n===el.dataset.n),v:$('.v',el)}));
const con=$('#con'),clock=$('#clock'),seek=$('#seek'),btn=$('#play'),svg=$('#tl');let t=0,playing=!matchMedia('(prefers-reduced-motion: reduce)').matches&&!$('#v-reqs').hidden,prev=null,ph=null,X=()=>0;
const fmt=ms=>ms>=1000?(+(ms/1000).toFixed(ms%1000?2:0))+' s':Math.round(ms)+' ms';
function draw(){const W=Math.max(280,svg.clientWidth||600),L=LM,R=10,rh=34,rows=S.length+D.v.length+(D.l.length?1:0)+(D.y.length?1:0),H=rows*rh+30;X=ms=>L+(W-L-R)*Math.min(Math.max(N(ms),0),T)/T;
let g='';const ticks=axisTicks(T,W);
ticks.forEach((ms,i)=>{g+='<line x1="'+X(ms)+'" x2="'+X(ms)+'" y1="0" y2="'+(H-22)+'" stroke="#22315a"/><text x="'+X(ms)+'" y="'+(H-6)+'" text-anchor="'+(i===0?'start':i===ticks.length-1?'end':'middle')+'">'+fmt(ms)+'</text>'});
S.forEach((x,i)=>{const y0=i*rh+4,hi=y0+5,lo=y0+rh-9,col=E(x.c||'#c9d6cf');let d='';
if(x.t){let l=N(x.v0);d='M'+X(0)+' '+(l?hi:lo);for(const ms of x.t){l=1-l;d+=' H'+X(ms)+' V'+(l?hi:lo)}d+=' H'+X(T);g+='<path d="'+d+'" fill="none" stroke="'+col+'" stroke-width="2"/>'}
else if(x.k==='sen'){const mn=N(x.lo),mx=N(x.hi),Y=v=>lo-(lo-hi)*(mx>mn?(N(v)-mn)/(mx-mn):.5);const pts=x.p||[];
d='M'+X(0)+' '+Y(pts.length?pts[0][1]:mn);for(const [ms,v] of pts)d+=' H'+X(ms)+' V'+Y(v);d+=' H'+X(T);g+='<path d="'+d+'" fill="none" stroke="'+col+'" stroke-width="1.8"/>';
for(const th of (Array.isArray(x.th)?x.th:[])){g+='<line x1="'+X(0)+'" x2="'+X(T)+'" y1="'+Y(th)+'" y2="'+Y(th)+'" stroke="#ffd60a" stroke-width="1" stroke-dasharray="4 3"/><text x="'+(W-R)+'" y="'+(Y(th)-2)+'" text-anchor="end" fill="#ffd60a">'+E(N(th)+(x.u?' '+x.u:''))+'</text>'}}
else{const pts=x.b?x.b.map((v,k)=>[k*x.w,v/100]):(x.p||[]).map(p=>[p[0],x.k==='ain'?p[1]:p[1]/100]);const top=x.k==='ain'?Math.max(1,...pts.map(p=>N(p[1]))):1,Y=v=>lo-(lo-hi)*N(v)/top;
d='M'+X(0)+' '+lo;for(const [ms,v] of pts)d+=' H'+X(ms)+' V'+Y(v);d+=' H'+X(T)+' V'+lo+' Z';g+='<path d="'+d+'" fill="'+col+'" fill-opacity=".28" stroke="'+col+'" stroke-width="1.6"/>'}
g+='<text class="nm" x="0" y="'+(lo-2)+'" fill="'+col+'">'+E(x.n)+'</text>'+(x.b?'<text x="'+(W-R)+'" y="'+(hi+9)+'" text-anchor="end">fast: average level</text>':'')});
D.v.forEach((v,i)=>{const y=(S.length+i)*rh+8;g+='<text class="nm" x="0" y="'+(y+14)+'">'+E(v.n)+'</text>';for(const ms of v.m||[])g+='<rect x="'+X(ms)+'" y="'+y+'" width="2" height="18" rx="1" fill="#7cc4ff"><title>'+E(fmt(N(ms))+'  a new picture')+'</title></rect>'});
if(D.y.length){const y=(S.length+D.v.length)*rh+8;g+='<text class="nm" x="0" y="'+(y+14)+'">typed</text>';for(const l of D.y)g+='<rect x="'+X(l[0])+'" y="'+y+'" width="3" height="18" rx="1" fill="#ffd60a"><title>'+E(fmt(N(l[0]))+'  typed: '+l[1])+'</title></rect>'}
if(D.l.length){const y=(S.length+D.v.length+(D.y.length?1:0))*rh+8;g+='<text class="nm" x="0" y="'+(y+14)+'">printed</text>';for(const l of D.l)g+='<rect x="'+X(l[0])+'" y="'+y+'" width="3" height="18" rx="1" fill="#8fd6ff"><title>'+E(fmt(N(l[0]))+'  '+l[1])+'</title></rect>'}
g+='<line id="ph" y1="0" y2="'+(H-22)+'" stroke="#fff" stroke-width="1.5" opacity=".85"/>';svg.setAttribute('viewBox','0 0 '+W+' '+H);svg.setAttribute('height',H);svg.innerHTML=g;ph=$('#ph',svg);show()}
// A screen: each picture is kept as what differs from the one before, and put together as the run plays; going back starts from the first.
const LM=Math.max(66,...[...D.x,...D.v].map(x=>7.3*Math.min(15,String(x.n).length)+8));
const scr=$$('canvas[data-v]').map(c=>{const v=D.v[+c.dataset.v];if(!v||!v.at)return null;const n=v.w*v.h,b=v.p===undefined?2:1,pal=[];for(let i=0;v.p&&i<v.p.length;i+=6)pal.push(parseInt(v.p.slice(i,i+6),16));
const flat=v.h===1,z=flat?Math.max(8,Math.min(36,Math.floor(720/v.w))):1;c.width=v.w*z;c.height=v.h*z;const ring=c.dataset.ring;if(ring)c.width=c.height=300;if(!flat)fit(c,v.w,v.h);
const o={c,v,n,b,pal,flat,z,ring,raw:null,cur:new Uint8Array(n*b),i:-1,done:0,g:c.getContext('2d')};
if(typeof DecompressionStream==='function')new Response(new Blob([Uint8Array.from(atob(v.d),x=>x.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer().then(a=>{if(a.byteLength>=v.at.length*n*b){o.raw=new Uint8Array(a);paint(o)}}).catch(()=>{});return o}).filter(Boolean);
function paint(o){if(!o.raw)return;let lo=0,hi=o.v.at.length;while(lo<hi){const m=(lo+hi)>>1;if(o.v.at[m]<=t)lo=m+1;else hi=m}const want=lo-1,L=o.n*o.b;if(want===o.i&&o.done)return;if(want<o.i){o.cur.fill(0);o.i=-1}
while(o.i<want){o.i++;for(let k=0,q=o.i*L;k<L;k++)o.cur[k]^=o.raw[q+k]}
o.done=1;const rgb=k=>{if(o.i<0)return 0;if(o.b===1)return o.pal[o.cur[k]]||0;const w=o.cur[2*k]|o.cur[2*k+1]<<8,r=w>>11,g=w>>5&63,b=w&31;return(r<<3|r>>2)<<16|(g<<2|g>>4)<<8|(b<<3|b>>2)};
if(o.flat){o.g.clearRect(0,0,o.c.width,o.c.height);for(let k=0;k<o.n;k++){o.g.fillStyle='#'+rgb(k).toString(16).padStart(6,'0');o.g.beginPath();if(o.ring){const a=6.2832*k/o.n-1.5708;o.g.arc(150+118*Math.cos(a),150+118*Math.sin(a),Math.min(20,300/o.n),0,7)}else o.g.arc((k+.5)*o.z,o.z/2,o.z*.38,0,7);o.g.fill();o.g.strokeStyle='#fff3';o.g.stroke()}return}
const im=o.g.createImageData(o.v.w,o.v.h);for(let k=0;k<o.n;k++){const c=rgb(k);im.data[4*k]=c>>16;im.data[4*k+1]=c>>8&255;im.data[4*k+2]=c&255;im.data[4*k+3]=255}o.g.putImageData(im,0,0)}
const F=Array.isArray(D.f)?D.f:[],glass=scr.find(o=>!o.flat);
function show(){scr.forEach(paint);if(glass)for(let n=0;n<5;n++){let l=null;for(const e of F){if(e[0]>t)break;if(e[1]===n)l=e}finger(glass.c,n,l&&l[2]?l[3]/glass.v.w:null,l?l[4]/glass.v.h:0)}for(const p of parts){if(!p.x)continue;const r=lv(p.x,t),k=p.x.k,on=N(k==='pwm'?r/100:k==='ain'?r/3300:k==='sen'?(N(p.x.hi)>N(p.x.lo)?(r-N(p.x.lo))/(N(p.x.hi)-N(p.x.lo)):.5):r);p.el.style.setProperty('--on',on.toFixed(3));for(const w of p.tr)w.style.setProperty('--on',on.toFixed(3));p.el.classList.toggle('on',on>.5);
p.v.textContent=k==='btn'?(on?'pressed':'released'):k==='ain'?Math.round(r)+' mV':k==='sen'?(Math.round(r*10)/10)+(p.x.u?' '+p.x.u:''):k==='pwm'||p.x.b?Math.round(on*100)+' %':on?'on':'off'}
if(con){let lo=0,hi=C.length;while(lo<hi){const m=(lo+hi)>>1;if(C[m][0]<=t)lo=m+1;else hi=m}con.innerHTML=C.slice(Math.max(0,lo-7),lo).map(l=>'<i>'+E(fmt(N(l[0])).padStart(8))+'</i>  '+(l[2]?'<i>typed ›</i> ':'')+E(l[1])).join('\n')||'<i>nothing printed yet</i>'}
if(ph){const x=X(t);ph.setAttribute('x1',x);ph.setAttribute('x2',x)}
if(document.activeElement!==seek)seek.value=String(Math.round(1000*t/T));if(clock)clock.textContent=fmt(t)+' of '+fmt(T)+(speed>1?' · '+Math.round(speed)+'× speed':'')}
function tick(now){if(playing){if(prev!==null)t=N((t+(now-prev)*speed)%T);prev=now;show()}else prev=null;requestAnimationFrame(tick)}
function hold(f){t=Math.max(0,Math.min(.9999,N(f)))*T;setPlay(false);show()}
function setPlay(p){playing=p;btn.textContent=p?'❚❚':'▶';btn.setAttribute('aria-label',p?'Pause':'Play')}
seek.addEventListener('input',()=>hold(seek.value/1000));btn.addEventListener('click',()=>setPlay(!playing));
const at=e=>{const b=svg.getBoundingClientRect(),W=b.width,L=LM*W/(svg.viewBox.baseVal.width||W);hold((e.clientX-b.left-L)/(W-L-10*W/(svg.viewBox.baseVal.width||W)))};
svg.addEventListener('pointerdown',e=>{svg.setPointerCapture(e.pointerId);at(e)});svg.addEventListener('pointermove',e=>{if(svg.hasPointerCapture(e.pointerId))at(e)});
const ro=new ResizeObserver(draw);ro.observe(svg);let was=!playing&&$("#v-reqs").hidden;document.addEventListener("tab",()=>{const h=$("#v-reqs").hidden;if(h&&playing){was=true;setPlay(false)}else if(!h&&was){was=false;setPlay(!matchMedia("(prefers-reduced-motion: reduce)").matches)}});setPlay(playing);draw();requestAnimationFrame(tick)}
}`;
