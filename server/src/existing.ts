/**
 * Code a person already has: what the folder holds, how the code behaves before anyone touches it, and what a change
 * made different.
 *
 * A change to working code is judged by two questions: does it do what was asked, and does everything else still do
 * what it did. The first is what requirements and checks are for. For the second, the code is run once as it is, with
 * inputs that exercise it (the baseline); after each change it is run again with the same inputs, and the two runs are
 * compared signal by signal. Nothing here is a model's opinion: a signal is the same when its changes come in the same
 * order at the same distances, within a stated tolerance.
 */
import { readdir } from "node:fs/promises";
import path from "node:path";
import { canvasPath, readRegular, writeWhole } from "./safefs.js";
import { run as exec } from "./exec.js";
import { NOT_MEMORY } from "./footprint.js";
import { frameworkOfFolder, type Framework } from "./framework.js";
import { plainLine } from "./clean.js";
import { readSignals, slimRun, type SavedSignals } from "./page.js";
import { lineText, measurePin, type RunAsk, type SignalRun, type Stimulus } from "./signals.js";

// ── What the folder holds ───────────────────────────────────────────────────────────────────────────────────────

const SKIP = /^(?:\..*|build.*|out|dist|target|node_modules|managed_components|twister-out.*|Drivers|Middlewares|zephyrproject|modules|__pycache__|venv)$/;
const SOURCE = /\.(?:c|h|cpp|hpp|cc|cxx|ino|rs|py|S|s|v|sv|vhdl?)$/;
const SETTINGS = /^(?:CMakeLists\.txt|prj\.conf|Kconfig(?:\..*)?|platformio\.ini|sdkconfig(?:\.defaults)?|Cargo\.toml|sketch\.yaml|west\.yml|Makefile|.*\.(?:overlay|ioc|ld))$/;
const MAX_FILES = 400;

export interface Existing {
  framework?: { id: string; name: string; from: string };
  /** The framework's own record, where it is not Zephyr. */
  other?: Framework;
  /** The project's source files with their line counts, the largest first, and its settings files. */
  sources: { file: string; lines: number }[];
  settings: string[];
  /** Boards or chips its own files name, each with where. */
  boards: { name: string; from: string }[];
  /** The pins, devices and libraries the code names. */
  uses: string[];
  git?: { branch: string; last?: string; changed: number };
  tests: string[];
}

/** The files of a project, without what a build or a package manager put there. Links are not followed. */
async function filesOf(dir: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (rel: string, depth: number): Promise<void> => {
    const items = await readdir(path.join(dir, rel), { withFileTypes: true }).catch(() => []);
    for (const it of items.sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.length >= MAX_FILES) return;
      const r = rel ? `${rel}/${it.name}` : it.name;
      if (it.isDirectory() && depth < 5 && !SKIP.test(it.name)) await walk(r, depth + 1);
      else if (it.isFile() && (SOURCE.test(it.name) || SETTINGS.test(it.name))) out.push(r);
    }
  };
  await walk("", 0);
  return out;
}

/** Whether the folder itself is a project of a kind Deployable knows. */
export async function isProject(dir: string): Promise<boolean> {
  const cmake = (await readRegular(path.join(dir, "CMakeLists.txt"), 1024 * 1024).catch(() => undefined)) ?? "";
  if (/find_package\s*\(\s*Zephyr\b/i.test(cmake)) return true;
  const found = await frameworkOfFolder(dir).catch(() => undefined);
  return Boolean(found?.starter || found?.framework);
}

/** The projects inside a folder that is none itself: a repository of several, or one that keeps its code in a subfolder. */
export async function projectsIn(dir: string, most = 12): Promise<string[]> {
  const out: string[] = [];
  const walk = async (rel: string, depth: number): Promise<void> => {
    const items = await readdir(path.join(dir, rel), { withFileTypes: true }).catch(() => []);
    for (const it of items.sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.length >= most) return;
      if (!it.isDirectory() || SKIP.test(it.name)) continue;
      const r = rel ? `${rel}/${it.name}` : it.name;
      if (await isProject(path.join(dir, r))) out.push(r);
      else if (depth < 3) await walk(r, depth + 1);
    }
  };
  await walk("", 0);
  return out;
}

const list = (xs: string[], most = 12): string => (xs.length > most ? `${xs.slice(0, most).join(", ")} and ${xs.length - most} more` : xs.join(", "));
const unique = <T,>(xs: T[]): T[] => [...new Set(xs)];

/** Reads a project's own files for what a person would tell a colleague about it. Nothing of it is run. */
export async function readExisting(dir: string): Promise<Existing> {
  const files = await filesOf(dir);
  const text = async (rel: string): Promise<string> => (await readRegular(path.join(dir, rel), 2 * 1024 * 1024).catch(() => undefined)) ?? "";
  const sources = files.filter((f) => SOURCE.test(f));
  const settings = files.filter((f) => !SOURCE.test(f));
  const read = await Promise.all(sources.slice(0, 120).map(async (f) => ({ file: f, text: await text(f) })));
  const all = read.map((r) => r.text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "")).join("\n");
  const cmake = await text("CMakeLists.txt");
  const found = await frameworkOfFolder(dir).catch(() => undefined);
  const zephyr = /find_package\s*\(\s*Zephyr\b/i.test(cmake);
  const boards: Existing["boards"] = [];
  const names = (value: string | undefined, from: string) => { const n = plainLine((value ?? "").trim().replace(/^["']|["']$/g, ""), 80); if (n && !boards.some((b) => b.name === n)) boards.push({ name: n, from }); };
  if (zephyr) {
    for (const f of files.filter((x) => /^boards\/[^/]+\.(?:overlay|conf)$/.test(x) && !/\/native_sim/.test(x))) names(path.basename(f).replace(/\.(?:overlay|conf)$/, ""), f);
    names(/^CACHED_BOARD:\w+=(.+)$/m.exec(await text("build/CMakeCache.txt"))?.[1], "its last build");
    names(/^\s*set\s*\(\s*BOARD\s+"?([\w/.@-]+)"?/m.exec(cmake)?.[1], "CMakeLists.txt");
  }
  if (files.includes("platformio.ini")) for (const m of (await text("platformio.ini")).matchAll(/^\s*board\s*=\s*(\S+)/gm)) names(m[1], "platformio.ini");
  if (files.includes("sketch.yaml")) for (const m of (await text("sketch.yaml")).matchAll(/fqbn:\s*(\S+)/g)) names(m[1], "sketch.yaml");
  for (const f of ["sdkconfig", "sdkconfig.defaults"].filter((x) => files.includes(x))) names(/^CONFIG_IDF_TARGET="([^"]+)"/m.exec(await text(f))?.[1], f);
  for (const f of files.filter((x) => /\.ioc$/.test(x)).slice(0, 1)) { const ioc = await text(f); names(/^board=(.+)$/m.exec(ioc)?.[1] ?? /^Mcu\.(?:UserName|Name)=(.+)$/m.exec(ioc)?.[1], f); }
  const grab = (re: RegExp, say: (m: RegExpMatchArray) => string) => unique([...all.matchAll(re)].map(say)).slice(0, 24);
  const uses = zephyr
    ? grab(/\bDT_(?:ALIAS|NODELABEL|CHOSEN)\(\s*(\w+)\s*\)/g, (m) => m[1]!)
    : [...grab(/\bpinMode\s*\(\s*(\w+)\s*,\s*(\w+)\s*\)/g, (m) => `${m[1]} (${m[2]!.toLowerCase().replace("_", " ")})`), ...grab(/\banalogRead\s*\(\s*(\w+)\s*\)/g, (m) => `${m[1]} (analogue)`), ...grab(/#\s*include\s*<([^>]+)>/g, (m) => m[1]!).filter((h) => !/^(?:Arduino|std\w+|string|math|c\w+)(?:\.h)?$/.test(h))];
  const git = await (async (): Promise<Existing["git"]> => {
    // The folder can be someone else's: nothing its own git settings name is run.
    const g = (args: string[]) => exec("git", ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "--no-optional-locks", ...args], { cwd: dir, timeoutMs: 10_000 }).catch(() => undefined);
    const [branch, status, last] = await Promise.all([g(["rev-parse", "--abbrev-ref", "HEAD"]), g(["status", "--porcelain", "--ignore-submodules", "--", "."]), g(["log", "-1", "--format=%h %s"])]);
    if (branch?.exitCode !== 0) return undefined;
    return { branch: plainLine(branch!.output, 80), changed: (status?.output ?? "").split("\n").filter((l) => l.trim() && !/\.deployable/.test(l)).length, ...(last?.exitCode === 0 ? { last: plainLine(last.output, 120) } : {}) };
  })();
  return {
    ...(zephyr ? { framework: { id: "zephyr", name: "Zephyr", from: "find_package(Zephyr) in CMakeLists.txt" } }
      : found?.starter ? { framework: { id: "baremetal", name: "bare metal", from: `Deployable's starter ${found.starter}` } }
      : found?.framework ? { framework: { id: found.framework.id, name: found.framework.name, from: found.framework.words }, other: found.framework } : {}),
    sources: read.map((r) => ({ file: r.file, lines: r.text.split("\n").length })).sort((a, b) => b.lines - a.lines),
    settings, boards, uses,
    tests: files.filter((f) => /(?:^|\/)tests?\//.test(f) && SOURCE.test(f)),
    ...(git ? { git } : {}),
  };
}

/** The project in the words of a reply. Names and paths come from the folder: they are data. */
export function existingText(e: Existing): string {
  const total = e.sources.reduce((n, s) => n + s.lines, 0);
  return [
    `FRAMEWORK: ${e.framework ? `${e.framework.name} (${plainLine(e.framework.from, 120)})` : "none that Deployable recognises from the files"}`,
    `CODE: ${e.sources.length} source file${e.sources.length === 1 ? "" : "s"}, ${total} lines: ${list(e.sources.map((s) => `${plainLine(s.file, 100)} (${s.lines})`), 10) || "none"}`,
    e.settings.length ? `SETTINGS: ${list(e.settings.map((s) => plainLine(s, 100)), 12)}` : "",
    `BOARD: ${e.boards.length ? e.boards.slice(0, 6).map((b) => `${b.name} (${plainLine(b.from, 80)})`).join(", ") : "none named in its files: ask the person"}`,
    e.uses.length ? `USES: ${list(e.uses.map((u) => plainLine(u, 60)), 24)}` : "",
    e.tests.length ? `TESTS: ${list(e.tests, 6)}` : "",
    e.git ? `GIT: on ${e.git.branch}${e.git.last ? `, last commit "${e.git.last}"` : ""}${e.git.changed ? `. ${e.git.changed} file${e.git.changed === 1 ? " has" : "s have"} changes that are not committed: they are the person's. Do not discard or commit them without being asked.` : ", nothing uncommitted"}` : "GIT: not a git repository, so there is no way back to the code as it was: offer to keep a copy, or to start one, before you change anything.",
  ].filter(Boolean).join("\n");
}

// ── The code as it was ──────────────────────────────────────────────────────────────────────────────────────────

const BASELINE = "baseline.json";
export type Memory = Record<string, number>;
/** The run of the code as it was: what it was given, what it did, and how large its image for the board was. */
export interface Baseline extends SavedSignals { ask: Pick<RunAsk, "seconds" | "inputs" | "screen">; at: string; memory?: { board: string; used: Memory } }

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** The inputs of a saved run, in the shape a run takes; anything else is not used. */
function askOf(x: unknown): Baseline["ask"] | undefined {
  const a = x as { seconds?: unknown; inputs?: unknown; screen?: unknown } | undefined;
  if (!a || typeof a !== "object" || !finite(a.seconds) || a.seconds <= 0 || a.seconds > 600) return undefined;
  if (a.inputs !== undefined && !(Array.isArray(a.inputs) && a.inputs.length <= 200 && a.inputs.every((i: Record<string, unknown>) => i && typeof i.name === "string" && i.name.length <= 60 && finite(i.atMs)))) return undefined;
  const s = a.screen as Record<string, unknown> | undefined;
  const screen = s && typeof s === "object" ? { ...(finite(s.width) ? { width: s.width } : {}), ...(finite(s.height) ? { height: s.height } : {}), ...(typeof s.colour === "boolean" ? { colour: s.colour } : {}), ...(finite(s.leds) ? { leds: s.leds } : {}) } : undefined;
  return { seconds: a.seconds, ...(a.inputs ? { inputs: a.inputs as Stimulus[] } : {}), ...(screen ? { screen } : {}) };
}

export async function readBaseline(dir: string): Promise<Baseline | undefined> {
  const saved = (await readSignals(dir, BASELINE)) as (SavedSignals & { ask?: unknown; at?: unknown; memory?: unknown }) | undefined;
  const ask = saved && askOf(saved.ask);
  if (!saved || !ask) return undefined;
  const m = saved.memory as { board?: unknown; used?: unknown } | undefined;
  const used = m && typeof m.board === "string" && m.used && typeof m.used === "object" ? Object.fromEntries(Object.entries(m.used).filter(([k, v]) => /^[A-Za-z0-9_ ]{1,30}$/.test(k) && finite(v))) as Memory : undefined;
  return { evidence: saved.evidence, run: saved.run, ...(saved.board ? { board: saved.board } : {}), checks: [], ask, at: typeof saved.at === "string" ? saved.at.slice(0, 40) : "", ...(used && Object.keys(used).length ? { memory: { board: m!.board as string, used } } : {}) };
}

export async function writeBaseline(dir: string, b: Baseline): Promise<void> {
  await writeWhole(await canvasPath(dir, BASELINE), JSON.stringify({ ...b, run: slimRun(b.run) }) + "\n");
}

/** How much of the board's memory an image takes, from the build tool's own lines; empty where it says none. */
export function memoryOf(report: string): Memory {
  const out: Memory = {};
  // Zephyr's linker: "FLASH:       22528 B    2097152 B  1.07%", sizes in B, KB or MB.
  // Every memory it names: a program can live in tightly coupled or external memory as well.
  for (const m of report.matchAll(/^[\s|]*([A-Za-z_][\w.-]*):\s+(\d+)\s*(B|KB|MB)\s+\d+\s*(?:B|KB|MB|GB)\s+[\d.]+%/gm)) if (!NOT_MEMORY.test(m[1]!)) out[m[1]!] = Number(m[2]) * (m[3] === "MB" ? 1048576 : m[3] === "KB" ? 1024 : 1);
  // arduino-cli and PlatformIO.
  const flash = /Sketch uses (\d+) bytes/.exec(report)?.[1] ?? /^[\s|]*Flash:\s*\[.*?\(used (\d+) bytes/m.exec(report)?.[1];
  const ram = /Global variables use (\d+) bytes/.exec(report)?.[1] ?? /^[\s|]*RAM:\s*\[.*?\(used (\d+) bytes/m.exec(report)?.[1];
  if (flash) out.FLASH = Number(flash);
  if (ram) out.RAM = Number(ram);
  return out;
}

const bytes = (n: number): string => (n >= 10_240 ? `${(n / 1024).toFixed(1)} KB` : `${n} bytes`);
export function memoryText(before: Baseline["memory"], board: string, now: Memory): string {
  // A memory with nothing in it, now or before, says nothing.
  const keys = Object.keys(now).filter((k) => now[k] || (before?.board === board && before.used[k]));
  if (!keys.length) return "";
  if (!before || before.board !== board) return `SIZE for ${board}: ${keys.map((k) => `${k} ${bytes(now[k]!)}`).join(", ")}`;
  return `SIZE for ${board}, as it was and now: ${keys.map((k) => { const was = before.used[k]; return was === undefined ? `${k} ${bytes(now[k]!)}` : was === now[k] ? `${k} ${bytes(was)}, the same` : `${k} ${bytes(was)} to ${bytes(now[k]!)} (${now[k]! > was ? "+" : ""}${now[k]! - was} bytes)`; }).join("; ")}`;
}

// ── Before and after ────────────────────────────────────────────────────────────────────────────────────────────

/** Two times between changes are the same within this share of the longer, or this many ms: a run keeps time in steps of 0.1 ms and a loop's own work takes a little more or less of it. */
const SHARE = 0.02;
const LEAST_MS = 1;

export interface Difference {
  signal: string;
  kind: "pin" | "pwm" | "line" | "screen" | "strip";
  same: boolean;
  before: string;
  after: string;
}

const fmt = (n: number): string => (Math.abs(n) >= 100 ? Math.round(n).toString() : (Math.round(n * 10) / 10).toString());
const near = (a: number, b: number): boolean => Math.abs(a - b) <= Math.max(LEAST_MS, SHARE * Math.max(Math.abs(a), Math.abs(b)));

/** Whether two lists of moments have the same distances between them; one of them may be a change short at the run's very end. */
function sameTimes(a: number[], b: number[], end: number): boolean {
  if (!a.length || !b.length) return a.length === b.length;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (long.length - short.length > 1) return false;
  if (!near(a[0]!, b[0]!)) return false;
  for (let i = 1; i < short.length; i++) if (!near(short[i]! - short[i - 1]!, long[i]! - long[i - 1]!)) return false;
  // The one more is the next change, that the other run was still waiting for as it ended.
  return long.length === short.length || end - short[short.length - 1]! <= (long[long.length - 1]! - short[short.length - 1]!) * (1 + SHARE) + LEAST_MS;
}

const every = (ts: number[]): string => {
  if (ts.length < 2) return "";
  const g = ts.slice(1).map((t, i) => t - ts[i]!);
  const [lo, hi] = [Math.min(...g), Math.max(...g)];
  return near(lo, hi) ? `, one every ${fmt((ts[ts.length - 1]! - ts[0]!) / g.length)} ms` : `, ${fmt(lo)} to ${fmt(hi)} ms apart`;
};

function pinWords(run: SignalRun, name: string): string {
  const ev = run.pins.filter((p) => p.name === name);
  if (!ev.length) return "never changed";
  if (ev.length === 1) return `went ${ev[0]!.level ? "on" : "off"} at ${fmt(ev[0]!.ms)} ms`;
  const m = measurePin(run, name);
  const steady = m.high_ms && m.low_ms && near(m.high_ms.min, m.high_ms.max) && near(m.low_ms.min, m.low_ms.max);
  return steady ? `on ${fmt(m.high_ms!.mean)} ms, off ${fmt(m.low_ms!.mean)} ms, over and over` : `${ev.length} changes, first at ${fmt(ev[0]!.ms)} ms`;
}

/** The two runs, signal by signal. Both were given the same inputs for the same time. */
export function compareRuns(before: SignalRun, after: SignalRun): Difference[] {
  const end = Math.min(before.seconds, after.seconds) * 1000;
  const out: Difference[] = [];
  const names = (pick: (r: SignalRun) => string[]) => unique([...pick(before), ...pick(after)]);
  for (const n of names((r) => r.pins.map((p) => p.name))) {
    const [a, b] = [before, after].map((r) => r.pins.filter((p) => p.name === n)) as [SignalRun["pins"], SignalRun["pins"]];
    const same = sameTimes(a.map((e) => e.ms), b.map((e) => e.ms), end) && (a[0]?.level === b[0]?.level);
    out.push({ signal: n, kind: "pin", same, before: pinWords(before, n), after: pinWords(after, n) });
  }
  for (const n of names((r) => (r.pwm ?? []).map((p) => p.name))) {
    const [a, b] = [before, after].map((r) => (r.pwm ?? []).filter((p) => p.name === n)) as [NonNullable<SignalRun["pwm"]>, NonNullable<SignalRun["pwm"]>];
    const duty = (e: { periodUs: number; pulseUs: number }) => (e.periodUs ? (100 * e.pulseUs) / e.periodUs : 0);
    const same = sameTimes(a.map((e) => e.ms), b.map((e) => e.ms), end) && a.every((e, i) => !b[i] || (e.periodUs === b[i]!.periodUs && Math.abs(duty(e) - duty(b[i]!)) < 0.5));
    const words = (ev: typeof a) => (ev.length ? `${ev.length} setting${ev.length === 1 ? "" : "s"}${every(ev.map((e) => e.ms))}, duty ${fmt(Math.min(...ev.map(duty)))} to ${fmt(Math.max(...ev.map(duty)))} %` : "never set");
    out.push({ signal: n, kind: "pwm", same, before: words(a), after: words(b) });
  }
  if (before.lines.length || after.lines.length) {
    const [a, b] = [before.lines, after.lines];
    const texts = [a.map(lineText), b.map(lineText)] as const;
    const at = texts[0].findIndex((t, i) => i < texts[1].length && t !== texts[1][i]);
    const timed = (ls: typeof a) => ls.filter((l) => l.ms !== undefined).map((l) => l.ms!);
    const same = at < 0 && Math.abs(a.length - b.length) <= 1 && sameTimes(timed(a), timed(b), end);
    const words = (ls: typeof a, i: number) => (ls.length ? `${ls.length} line${ls.length === 1 ? "" : "s"}${every(timed(ls))}${i >= 0 && ls[i] ? `; line ${i + 1} is "${plainLine(lineText(ls[i]!), 80)}"` : ""}` : "nothing printed");
    out.push({ signal: "printed lines", kind: "line", same, before: words(a, at), after: words(b, at) });
  }
  for (const n of names((r) => (r.screens ?? []).map((s) => s.name)) as ("display" | "strip")[]) {
    const [a, b] = [before, after].map((r) => (r.screens ?? []).find((s) => s.name === n));
    const same = Boolean(a && b && a.width === b.width && a.height === b.height && sameTimes(a.at, b.at, end) && (a.at.length !== b.at.length || (a.frames?.data === b.frames?.data && a.frames?.palette === b.frames?.palette)));
    const words = (s: typeof a) => (s ? `${s.at.length} picture${s.at.length === 1 ? "" : "s"}${every(s.at)}${s.dark ? ", the panel off" : ""}` : "nothing drawn");
    const [was, now] = [words(a), words(b)];
    out.push({ signal: n === "strip" ? "LED strip" : "screen", kind: n === "strip" ? "strip" : "screen", same, before: was, after: !same && was === now ? `${now}, with other pictures` : now });
  }
  return out;
}

/** The comparison as a reply gives it. */
export function differencesText(d: Difference[], evidence: string, ask: Baseline["ask"]): string {
  const changed = d.filter((x) => !x.same);
  const kept = d.filter((x) => x.same).map((x) => x.signal);
  const head = `BEFORE AND AFTER (the code as it was, ${evidence}, and as it is now: ${ask.seconds} s with ${ask.inputs?.length ? "the same inputs" : "no inputs"}):`;
  if (!d.length) return `${head}\nneither run changed a pin, printed a line or drew anything.`;
  return `${head}\n${[...changed.map((x) => `CHANGED ${x.signal}: ${x.before} -> ${x.after}`), ...(kept.length ? [`the same: ${kept.join(", ")}`] : [])].join("\n")}${changed.length ? "\nTell the person each of these changes that they did not ask for, or put it right." : ""}`;
}

