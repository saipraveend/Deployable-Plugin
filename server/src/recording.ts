/**
 * Recordings: signals captured somewhere else (a logic analyser on the real board, another simulator), judged by
 * the same checks as a simulated run. Two forms are read: VCD, which sigrok, PulseView, Wokwi and most simulators
 * write, and the CSV a logic analyser exports (a time column, then one column per channel; or, as sigrok writes it
 * by default, one column per channel and the sample rate in a comment). Only one-bit signals are kept. Nothing
 * here knows where a recording came from: whoever supplies it says so, and the record keeps their words.
 */
import type { PinEvent, SignalRun } from "./signals.js";

/** The most signals, and the most changes of level in all, that a recording may have. */
export const MAX_SIGNALS = 64;
export const MAX_CHANGES = 2_000_000;

/** A recording that is more than is read here. Its message says what to do, and is for the person as it is. */
export class RecordingRefused extends Error {}

const tooManySignals = (n: number) => new RecordingRefused(`NOT SUPPORTED BY DEPLOYABLE: a recording with more than ${MAX_SIGNALS} signals (this one has ${n}). Nothing was read or recorded.\nCARRY ON: export only the channels the checks are about (a logic analyser exports the channels chosen) and give that file.`);
const tooManyChanges = () => new RecordingRefused(`NOT SUPPORTED BY DEPLOYABLE: a recording with more than ${MAX_CHANGES.toLocaleString("en-US")} changes of level. Nothing was recorded.\nCARRY ON: capture for a shorter time, or export only the channels the checks are about, and give that file.`);

/**
 * A signal's name as it is used and shown from here on. A name comes from the file (a heading cell, a declaration),
 * so it can hold anything, at any length: the characters names are made of are kept (letters, digits, and
 * " .:()[]/-" as in "Channel 0", "top.led", "bus[3]"), anything else becomes "_", and it is cut at 40. A name with
 * nothing left is called by its place, channel<i>.
 */
export function channelName(name: string, index = 0): string {
  const kept = name.replace(/[^\w .:()[\]/-]/g, "_").replace(/\s+/g, " ").trim().slice(0, 40).trim();
  return /[A-Za-z0-9]/.test(kept) ? kept : `channel${index}`;
}

/** Names made distinct again where cutting or cleaning made two the same. */
function distinctNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((n) => {
    const k = seen.get(n) ?? 0;
    seen.set(n, k + 1);
    return k ? `${n.slice(0, 36)}#${k + 1}` : n;
  });
}

/** Milliseconds per unit. */
const UNIT: Record<string, number> = { s: 1000, ms: 1, us: 1e-3, "µs": 1e-3, ns: 1e-6, ps: 1e-9, fs: 1e-12 };

/**
 * The one-bit signals a VCD file declares: identifier code to name. A name declared more than once is as many
 * signals: in two scopes (led in top and in top.sub) named by their scopes (top.led, top.sub.led), and a bus written
 * one bit at a time by its bits (bus[0], bus[1]).
 */
function vcdVars(text: string): Map<string, string> {
  const end = text.indexOf("$enddefinitions");
  const words = (end < 0 ? text : text.slice(0, end)).split(/\s+/).filter(Boolean);
  // Where the next "$end" is from each word, worked out in one pass from the back: looked for afresh from every
  // word, a file with no "$enddefinitions" (its whole body is then read here) would take minutes.
  const nextEnd = new Int32Array(words.length);
  for (let i = words.length - 1, k = -1; i >= 0; i--) { if (words[i] === "$end") k = i; nextEnd[i] = k; }
  const scope: string[] = [];
  const vars: { id: string; name: string; path: string; bit: string }[] = [];
  const ids = new Set<string>();
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (!w.startsWith("$") || w === "$end") continue;
    const close = nextEnd[i]!;
    if (w === "$scope") { scope.push(words[i + 2] ?? ""); i = close < 0 ? words.length : close; }
    else if (w === "$upscope") scope.pop();
    else if (w === "$var") {
      // $var wire 1 ! led [0] $end
      const [, , size, id, name, bit] = words.slice(i, Math.min(i + 6, close < 0 ? words.length : close));
      if (size === "1" && id && name && !ids.has(id)) {
        ids.add(id);
        vars.push({ id, name, path: [...scope, name].join("."), bit: bit?.startsWith("[") ? bit : "" });
        if (vars.length > MAX_SIGNALS) throw tooManySignals(vars.length);
      }
      i = close < 0 ? words.length : close;
    } else i = close < 0 ? words.length : close;
  }
  // Signals that share a name are told apart by the least that does it: their bits (a bus written one bit at a
  // time: bus [0], bus [1]), else their scopes, else both.
  const distinct = (xs: string[]) => new Set(xs).size === xs.length;
  const sameName = new Map<string, typeof vars>();
  for (const v of vars) sameName.set(v.name, [...(sameName.get(v.name) ?? []), v]);
  const named = vars.map((v): string => {
    const same = sameName.get(v.name)!;
    if (same.length === 1) return v.name;
    if (distinct(same.map((w) => w.name + w.bit))) return v.name + v.bit;
    return distinct(same.map((w) => w.path)) ? v.path : v.path + v.bit;
  });
  const shown = distinctNames(named.map((n, i) => channelName(n, i)));
  return new Map(vars.map((v, i): [string, string] => [v.id, shown[i]!]));
}

/**
 * Reads a VCD file's one-bit signals as pin changes in milliseconds. The body is read as words, not lines:
 * libsigrok and PulseView write a time and the changes at it on one line ("#250000 1! 0\"").
 */
export function parseVcd(text: string): SignalRun {
  const scale = /\$timescale\s+(\d+)\s*(s|ms|us|µs|ns|ps|fs)\s*\$end/.exec(text);
  const perTick = scale ? Number(scale[1]) * UNIT[scale[2]!]! : 1e-6;
  const nameOf = vcdVars(text);
  // A file without "$enddefinitions" (some tools leave it out) is read from its start: its declarations are skipped below.
  const at = text.indexOf("$enddefinitions");
  const body = at < 0 ? text : text.slice(at + "$enddefinitions".length);
  const pins: PinEvent[] = [];
  const last = new Map<string, number>();
  let now = 0;
  let end = 0;
  const words = body.split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    // $dumpvars, $end and the like only frame value changes; any other command ($comment, a declaration) is
    // skipped whole, to its $end.
    if (w.startsWith("$")) { if (!/^\$(dump\w*|end)$/.test(w)) while (i < words.length && words[i] !== "$end") i++; continue; }
    if (/^#\d+$/.test(w)) { now = Number(w.slice(1)) * perTick; end = Math.max(end, now); continue; }
    // A vector or a real value names its signal in the next word.
    if (/^[bBrR]/.test(w)) { i++; continue; }
    const m = /^([01xXzZ])(\S+)$/.exec(w);
    if (!m) continue;
    const id = m[2]!;
    const name = nameOf.get(id);
    if (!name) continue;
    // An unknown or floating level is no level: the next 0 or 1 is a change from it.
    if (!/[01]/.test(m[1]!)) { last.delete(id); continue; }
    const level = Number(m[1]) as 0 | 1;
    // A file states every signal's level at its start; only a change of level is a change. Levels are kept by
    // identifier code: two signals may share a name.
    if (last.get(id) === level) continue;
    if (last.has(id) || now > 0 || level === 1) { pins.push({ name, ms: now, level }); if (pins.length > MAX_CHANGES) throw tooManyChanges(); }
    last.set(id, level);
  }
  return { seconds: end / 1000, pins, inputs: [], lines: [], names: [...new Set(nameOf.values())] };
}

interface CsvShape { names: string[]; rows: string[][]; timeColumn: boolean; msPerUnit: number; msPerRow?: number }

/** A cell that is a number, as a time or a level is. */
const numeric = (c: string) => c !== "" && Number.isFinite(Number(c));
const unquote = (c: string) => c.trim().replace(/^"(.*)"$/, "$1").trim();

/**
 * The layout of a logic analyser's CSV. Lines starting with ';' or '#' are comments (sigrok starts with some, and
 * gives the sample rate in one). The heading row is the first whose first cell is not a number. Its first column
 * is the time when it says so ("Time [s]"), or when there is no heading and no sample rate; otherwise every column
 * is a channel, one row per sample.
 */
function csvShape(text: string): CsvShape {
  const lines = text.split(/\r?\n/).map((r) => r.trim()).filter(Boolean);
  const comments = lines.filter((l) => /^[;#]/.test(l));
  const rows = lines.filter((l) => !/^[;#]/.test(l)).map((r) => r.split(/[,;\t]/).map(unquote));
  // A sample rate's prefix in any case ("1 MHz", "1 mhz"): no analyser samples at millihertz, so m is mega.
  const rate = /samplerate:\s*([\d.]+)\s*([kmg]?)hz/i.exec(comments.join("\n"));
  const perSecond = rate ? Number(rate[1]) * ({ "": 1, k: 1e3, m: 1e6, g: 1e9 } as Record<string, number>)[rate[2]!.toLowerCase()]! : 0;
  const msPerRow = perSecond > 0 ? 1000 / perSecond : undefined;
  const h = rows.findIndex((r) => !numeric(r[0] ?? ""));
  const head = h < 0 ? undefined : rows[h]!;
  const data = h < 0 ? rows : rows.slice(h + 1);
  // A first column of nothing but 0 and 1 is a channel, not a time: with no heading that says time and no sample
  // rate, such a file gives no times at all, and is not read as if it did.
  const levelsOnly = data.length > 0 && data.every((r) => r[0] === "0" || r[0] === "1");
  const timeColumn = (head !== undefined && /time|^t$|^sec/i.test(head[0]!)) || (msPerRow === undefined && !levelsOnly);
  const unit = head && timeColumn ? /\[\s*(s|ms|us|µs|ns|ps)\s*\]|\((s|ms|us|µs|ns|ps)\)/i.exec(head[0]!) : null;
  const msPerUnit = unit ? UNIT[(unit[1] ?? unit[2])!.toLowerCase().replace("µ", "u")] ?? 1000 : 1000;
  const width = Math.max(0, ...(head ? [head.length] : data.slice(0, 1).map((r) => r.length)));
  const channels = timeColumn ? width - 1 : width;
  if (channels > MAX_SIGNALS) throw tooManySignals(channels);
  const names = distinctNames(Array.from({ length: Math.max(0, channels) }, (_, i) => channelName(head ? head[timeColumn ? i + 1 : i] ?? "" : "", i)));
  return { names, rows: data, timeColumn, msPerUnit, ...(msPerRow !== undefined ? { msPerRow } : {}) };
}

/** Reads a logic analyser's CSV: a time column (in seconds unless its heading says otherwise), or a sample rate, and one column of 0 and 1 per channel. */
export function parseCsv(text: string): SignalRun {
  const shape = csvShape(text);
  const pins: PinEvent[] = [];
  const last: (number | undefined)[] = [];
  let end = 0;
  shape.rows.forEach((r, row) => {
    const ms = shape.timeColumn ? Number(r[0]) * shape.msPerUnit : row * shape.msPerRow!;
    if (!Number.isFinite(ms)) return;
    end = Math.max(end, ms);
    (shape.timeColumn ? r.slice(1) : r).forEach((c, i) => {
      const level = c === "1" ? 1 : c === "0" ? 0 : undefined;
      if (level === undefined || last[i] === level) return;
      if (last[i] !== undefined || ms > 0 || level === 1) { pins.push({ name: shape.names[i] ?? `channel${i}`, ms, level }); if (pins.length > MAX_CHANGES) throw tooManyChanges(); }
      last[i] = level;
    });
  });
  // A recording by sample rate lasts to the end of its last sample.
  if (!shape.timeColumn && shape.rows.length && shape.msPerRow !== undefined) end = shape.rows.length * shape.msPerRow;
  return { seconds: end / 1000, pins, inputs: [], lines: [], names: shape.names };
}

const isVcd = (text: string) => /\$enddefinitions|\$var\b/.test(text);

/**
 * The names of the one-bit signals a recording has, changed or not, as the file names them. A rename key that is
 * not among them, or a check that names a signal the renamed recording lacks, names the wrong signal.
 */
export function recordingSignals(text: string): string[] {
  return isVcd(text) ? [...new Set(vcdVars(text).values())] : csvShape(text).names;
}

/** Reads either form, and gives the recording's signals the names the project uses (`{ "D0": "led0" }`). */
export function readRecording(text: string, rename: Record<string, string> = {}): SignalRun {
  const run = isVcd(text) ? parseVcd(text) : parseCsv(text);
  // A rename's key is the name as the file has it, or as it is shown here (see channelName): either finds the signal.
  // The name given in its place is one of the project's, and is held to the same characters.
  const wanted = new Map<string, string>();
  for (const [from, name] of Object.entries(rename)) { const clean = channelName(name); wanted.set(from, clean); if (!wanted.has(channelName(from))) wanted.set(channelName(from), clean); }
  const to = (n: string) => wanted.get(n) ?? n;
  return { ...run, pins: run.pins.map((p) => ({ ...p, name: to(p.name) })), names: [...new Set((run.names ?? []).map(to))] };
}
