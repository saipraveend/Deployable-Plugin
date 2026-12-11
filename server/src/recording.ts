/**
 * Recordings: signals captured somewhere else (a logic analyser on the real board, another simulator), judged by
 * the same checks as a simulated run. Two forms are read: VCD, which sigrok, PulseView, Wokwi and most simulators
 * write, and the CSV a logic analyser exports (a time column in seconds, then one column per channel). Only
 * one-bit signals are kept. Nothing here knows where a recording came from: whoever supplies it says so, and the
 * record keeps their words.
 */
import type { PinEvent, SignalRun } from "./signals.js";

const UNIT: Record<string, number> = { s: 1000, ms: 1, us: 1e-3, ns: 1e-6, ps: 1e-9, fs: 1e-12 };

/** Reads a VCD file's one-bit signals as pin changes in milliseconds. */
export function parseVcd(text: string): SignalRun {
  const scale = /\$timescale\s+(\d+)\s*(s|ms|us|ns|ps|fs)\s+\$end/.exec(text);
  const perTick = scale ? Number(scale[1]) * UNIT[scale[2]!]! : 1e-6;
  const nameOf = new Map<string, string>();
  for (const m of text.matchAll(/\$var\s+\w+\s+(\d+)\s+(\S+)\s+(\S+)(?:\s+\[[^\]]*\])?\s+\$end/g)) if (m[1] === "1") nameOf.set(m[2]!, m[3]!);
  const body = text.slice(Math.max(0, text.indexOf("$enddefinitions")));
  const pins: PinEvent[] = [];
  const last = new Map<string, number>();
  let now = 0;
  let end = 0;
  for (const line of body.split("\n")) {
    const t = line.trim();
    if (t.startsWith("#")) { now = Number(t.slice(1)) * perTick; end = Math.max(end, now); continue; }
    const m = /^([01])(\S+)$/.exec(t);
    if (!m) continue;
    const name = nameOf.get(m[2]!);
    const level = Number(m[1]) as 0 | 1;
    // A file states every signal's level at its start; only a change of level is a change.
    if (!name || last.get(name) === level) continue;
    if (last.has(name) || now > 0 || level === 1) pins.push({ name, ms: now, level });
    last.set(name, level);
  }
  return { seconds: end / 1000, pins, inputs: [], lines: [] };
}

/** Reads a logic analyser's CSV: a time column in seconds, then one column of 0 and 1 per channel. */
export function parseCsv(text: string): SignalRun {
  const rows = text.split("\n").map((r) => r.trim()).filter(Boolean).map((r) => r.split(/[,;\t]/).map((c) => c.trim()));
  const head = rows[0] ?? [];
  const named = head.some((c) => /[A-Za-z]/.test(c));
  const names = head.slice(1).map((c, i) => (named ? c.replace(/^"|"$/g, "") : `channel${i}`));
  const pins: PinEvent[] = [];
  const last: (number | undefined)[] = [];
  let end = 0;
  for (const r of rows.slice(named ? 1 : 0)) {
    const ms = Number(r[0]) * 1000;
    if (!Number.isFinite(ms)) continue;
    end = Math.max(end, ms);
    r.slice(1).forEach((c, i) => {
      const level = c === "1" ? 1 : c === "0" ? 0 : undefined;
      if (level === undefined || last[i] === level) return;
      if (last[i] !== undefined || ms > 0 || level === 1) pins.push({ name: names[i] ?? `channel${i}`, ms, level });
      last[i] = level;
    });
  }
  return { seconds: end / 1000, pins, inputs: [], lines: [] };
}

/** Reads either form, and gives the recording's signals the names the project uses (`{ "D0": "led0" }`). */
export function readRecording(text: string, rename: Record<string, string> = {}): SignalRun {
  const run = /\$enddefinitions|\$var\b/.test(text) ? parseVcd(text) : parseCsv(text);
  return { ...run, pins: run.pins.map((p) => ({ ...p, name: rename[p.name] ?? p.name })) };
}
