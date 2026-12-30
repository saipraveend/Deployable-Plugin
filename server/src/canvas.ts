import { createHash } from "node:crypto";
import { lstat, readFile, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { boundedTest, usablePattern } from "./bounded.js";
import { cleanOutput } from "./clean.js";
import { hideSecretValues } from "./experience.js";
import { LinkRefused, appendRegular, canvasPath, canvasPathForRead, readRegular, sign, signedHere, writeWhole } from "./safefs.js";

/**
 * The canvas: what the device must do, and the evidence that it does.
 *
 * It is plain data in the project's `.deployable/` folder, so it travels with the
 * code, diffs in git, and reads the same from the VS Code extension, the web studio
 * and any agent. Nothing here calls a model.
 *
 *   requirements.json   the cards
 *   evidence.jsonl      append-only ledger of every build, test, emulation, flash and measurement
 *   evidence/<id>.log   the captured output of each entry
 *   report.md           the verification report, regenerated on request
 *
 * A project folder can come from someone else's repository, with a `.deployable/` already in it. Two things follow.
 * Every file here is read and written through safefs, so a link left where one of them goes is never followed. And
 * every record of a result (a ledger line, a result attached to a requirement, the mark that the list was checked)
 * carries this computer's signature: one without it was not made here, so it is shown as recorded on another computer
 * and never counted as shown, as the person's word, or as hardware. The same holds for a canvas made before records
 * were signed, until verify runs again on this computer.
 */

export const CANVAS_DIR = ".deployable";

export type EvidenceKind = "build" | "test" | "analyze" | "simulate" | "flash" | "serial" | "measure" | "trace";
/**
 * How close to the real device the evidence was produced. `traced`: the built image run on a bare processor core
 * with the chip's registers as plain memory. It shows what the firmware writes, and nothing a chip does in answer,
 * so it is not called an emulated chip.
 */
export type EvidenceLevel = "host" | "simulated" | "traced" | "hardware";
export type Actor = "agent" | "user";

export interface Evidence {
  id: string;
  kind: EvidenceKind;
  level: EvidenceLevel;
  ok: boolean;
  at: string;
  /** Hash of the project's source files when this ran. Evidence is stale once the sources differ. */
  fingerprint: string;
  summary: string;
  command: string;
  actor: Actor;
  detail: Record<string, string | number | boolean>;
  /** This computer's signature over the record. Stored with it; missing or wrong on a record that was not made here. */
  mac?: string;
  /** Set when the record is read, never stored: it does not carry this computer's signature, so it is shown and never counted. */
  foreign?: boolean;
}

/**
 * How a requirement is decided. `unsupported`: Deployable cannot run or measure what it asks (a part the simulated
 * run does not model), so it gives no result for it; only the person's own word at the board is recorded.
 */
export type Method = EvidenceKind | "manual" | "unsupported";

export interface Link {
  evidence: string;
  /** `inconclusive`: the evidence holds nothing that could decide it, e.g. the board printed nothing at all. */
  verdict: "pass" | "fail" | "inconclusive";
  /**
   * `check`: the bridge matched the requirement's pattern against the output. `said`: an agent reported what the
   * person saw at the board and the person could not be asked to confirm it; kept and shown, and never counted as
   * the person's word or as a result. Otherwise a judgement.
   */
  by: "check" | Actor | "said";
  note?: string;
  /** The checks of a run that decided this link by rule, each with its own result, as shown to a person. */
  checks?: { text: string; pass: boolean }[];
  at: string;
  /** This computer's signature over the result, the requirement's words and the evidence it is attached to. */
  mac?: string;
  /** Set when read, never stored: not signed here, or attached to evidence that is not, so it is never counted. */
  foreign?: boolean;
}

export interface Requirement {
  id: string;
  title: string;
  statement: string;
  method: Method;
  /**
   * Regular expression the evidence output must match for an automatic pass. For method `trace` it is not a
   * pattern: it holds the requirement's claims about register values, as data for whoever decides them.
   */
  expect?: string;
  /** Where it comes from: words of the request in quotation marks, a statement (S1) or an answer (A2). */
  from?: string;
  /** For method `unsupported`: why Deployable cannot check it ("BME280 over I2C"). */
  why?: string;
  /** For method `unsupported`: set apart by a rule of Deployable's, or by the agent. */
  by?: "rule" | "agent";
  links: Link[];
  createdAt: string;
}

/** What the person asked for, kept as they wrote it, with their answers and the statements an agent listed from it. */
export interface RequestRecord {
  request: string;
  /** context: the answer asks for nothing to be built (a plain no, no preference, which board), so it needs no requirement. */
  answers: { question: string; answer: string; context?: boolean; declined?: boolean }[];
  /** STATED lines: `S1 | "exact words" | figure-or-context`. */
  stated: string[];
  /** Named values the requirements use (PERIOD_MS = 500 ms), each with its source, as the plan gave them. */
  values?: { name: string; value: string; unit?: string; from?: string }[];
  at: string;
}

/** `not-supported`: Deployable cannot check it. It is never open, verified or failing, and is in no count of those. */
export type RequirementStatus = "open" | "verified" | "failing" | "inconclusive" | "stale" | "not-supported";

/**
 * A requirement with its status. `links` holds only the results that count here: the ones recorded on another
 * computer are in `notCounted`, so nothing that reads `links` or `decided` can show one of them as a result.
 */
export interface RequirementView extends Requirement {
  status: RequirementStatus;
  /** Level of the evidence behind the status. A person's word on the board is `hardware`. */
  level?: EvidenceLevel;
  /** The result the status comes from: not always the latest, since a later simulated pass does not hide a failure seen on the board. */
  decided?: Link;
  /** Results in the folder that were not recorded on this computer, or whose run is not in its ledger. Shown, never counted. */
  notCounted?: Link[];
  /** What to tell the person about them, when there are any. */
  note?: string;
  /** What an agent said the person saw at the board, where the person could not be asked. Shown, never counted. */
  unconfirmed?: Link[];
}

export interface StageView {
  kind: EvidenceKind;
  state: "idle" | "passed" | "failed" | "stale";
  evidence?: Evidence;
}

export interface CanvasState {
  fingerprint: string;
  requirements: RequirementView[];
  stages: StageView[];
  /** Every record of the ledger. One with `foreign` set was recorded on another computer: it is listed, and counts for nothing. */
  evidence: Evidence[];
  counts: Record<RequirementStatus, number>;
  /** How many ledger records and results were recorded on another computer and so are not counted. Absent when none. */
  notCounted?: { evidence: number; results: number };
  /** What to tell the person about them, when there are any. */
  notice?: string;
}

export const STAGE_ORDER: EvidenceKind[] = ["build", "analyze", "test", "simulate", "flash", "serial", "measure"];

/** What each kind of evidence is called when shown to a person. The stored names are an interface and stay as they are. */
export const STEP_NAME: Record<EvidenceKind, string> = {
  build: "build",
  analyze: "static analysis",
  test: "unit test run",
  simulate: "emulated run",
  flash: "flash",
  serial: "serial capture",
  measure: "instrument reading",
  trace: "register trace",
};

/**
 * The step as a list of steps names it. A run on Zephyr's native_sim board is a simulated run on pretend pins; only
 * a run in QEMU or Renode is on an emulated chip.
 */
export const stepName = (e: { kind: EvidenceKind; detail?: Record<string, unknown> }): string =>
  e.kind === "simulate" && e.detail?.engine === "native_sim" ? "simulated run" : (STEP_NAME[e.kind] ?? e.kind);

// Captures from a logic analyser (.vcd, .sr, .sal, .csv) are measurements, not source: putting one in the folder changes nothing that ran.
const SKIP_DIRS = new Set([CANVAS_DIR, ".git", ".pio", ".vscode", ".idea", "build", "target", "node_modules", "dist", "out", "managed_components", "twister-out", "__pycache__", "CMakeFiles"]);
const SKIP_EXT = new Set([".elf", ".axf", ".bin", ".hex", ".uf2", ".s19", ".o", ".obj", ".a", ".d", ".map", ".lst", ".log", ".pyc", ".vcd", ".sr", ".sal", ".csv",
  // Words and pictures about the firmware are not built into it: writing a README must not put every result out of date.
  ".md", ".markdown", ".rst", ".adoc", ".txt", ".pdf", ".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".ico", ".html", ".htm", ".docx"]);
const SKIP_NAMES = /^(?:readme|license|licence|changelog|copying|authors|notice)(?:\.|$)|^\.git(?:ignore|attributes|modules)$|^\.ds_store$|^deployable\.json$/i;
const MAX_FILES = 20_000;
const MAX_HASHED_BYTES = 2 * 1024 * 1024;
const MAX_LOG_BYTES = 256 * 1024;

/** A stable hash of the project's sources. Build outputs and the canvas itself are excluded. */
export async function fingerprint(dir: string): Promise<string> {
  const entries: string[] = [];
  const walk = async (d: string, rel: string) => {
    if (entries.length >= MAX_FILES) return;
    let items;
    try { items = await readdir(d, { withFileTypes: true }); } catch { return; }
    items.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const item of items) {
      const r = rel ? `${rel}/${item.name}` : item.name;
      const full = path.join(d, item.name);
      if (item.isDirectory()) {
        if (!SKIP_DIRS.has(item.name)) await walk(full, r);
      } else if ((item.isFile() || item.isSymbolicLink()) && !SKIP_EXT.has(path.extname(item.name).toLowerCase()) && !SKIP_NAMES.test(item.name)) {
        if (entries.length >= MAX_FILES) return;
        // A linked file is built like any other, so what it leads to counts; a linked folder is not followed (it could loop).
        const s = await stat(full).catch(() => undefined);
        if (!s?.isFile()) continue;
        // Very large files are identified by size and time rather than read in full.
        const digest = s.size > MAX_HASHED_BYTES ? `big:${s.size}:${Math.floor(s.mtimeMs)}` : createHash("sha256").update(await readFile(full)).digest("hex");
        entries.push(`${r}\0${digest}`);
      }
    }
  };
  await walk(dir, "");
  return createHash("sha256").update(entries.join("\n")).digest("hex").slice(0, 16);
}

/* ───── Deployable's own files in the project ───── */

/**
 * The most of one canvas file that is read; a larger one reads as missing. The ledger and the list grow with every
 * run, so their limit is far above what a project reaches; the others are written within a size and held to it.
 */
const MAX_CANVAS_BYTES = 64 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;
const MAX_REQUEST_BYTES = 2 * 1024 * 1024;
const MAX_SMALL_BYTES = 256 * 1024;

/** Whether the parts name a file under `.deployable`: plain names, so none of them can step out of the folder or name the folder itself. */
const namesAFile = (parts: string[]): boolean => parts.length > 0 && parts.every((p) => p !== "" && p !== "." && p !== ".." && !/[/\\\0]/.test(p));
const mustNameAFile = (parts: string[]): void => { if (!namesAFile(parts)) throw new Error(`"${parts.join("/")}" does not name a file in .deployable.`); };

const readCapped = async (dir: string, maxBytes: number, ...parts: string[]): Promise<string | undefined> => {
  if (!namesAFile(parts)) return undefined;
  const at = await canvasPathForRead(dir, ...parts);
  return at ? readRegular(at, maxBytes) : undefined;
};

/**
 * The text of one of Deployable's files in the project (`readCanvasText(dir, "evidence", "E1.log")`). Undefined when it
 * is missing, is not a regular file, or it or a folder above it is a link: a link is never read through.
 */
export const readCanvasText = (dir: string, ...parts: string[]): Promise<string | undefined> => readCapped(dir, MAX_CANVAS_BYTES, ...parts);

/**
 * Writes one of Deployable's files in the project whole, and returns where it is. The folders are made as real
 * folders (a link where one goes is refused with LinkRefused), and a link left at the file's own name is replaced,
 * never written through.
 */
export async function writeCanvasText(dir: string, parts: string[], text: string | Uint8Array): Promise<string> {
  mustNameAFile(parts);
  const at = await canvasPath(dir, ...parts);
  try {
    await writeWhole(at, text);
  } catch (e) {
    // A folder left at the file's name is nothing Deployable made, and a rename cannot replace it: it is removed
    // (links inside it are removed, not followed) and the file written.
    if (!(await lstat(at).catch(() => undefined))?.isDirectory()) throw e;
    await rm(at, { recursive: true, force: true });
    await writeWhole(at, text);
  }
  return at;
}

/** Adds text to the end of one of Deployable's files in the project. A link at its name, or above it, is refused. */
export async function appendCanvasText(dir: string, parts: string[], text: string): Promise<string> {
  mustNameAFile(parts);
  const at = await canvasPath(dir, ...parts);
  await appendRegular(at, text);
  return at;
}

/** Removes one of Deployable's files in the project. A link left at its name is removed itself, never what it leads to. */
export async function removeCanvasFile(dir: string, ...parts: string[]): Promise<void> {
  if (!namesAFile(parts)) return;
  const at = await canvasPathForRead(dir, ...parts);
  if (at) await rm(at, { recursive: true, force: true });
}

/**
 * One writer at a time per project: tools run side by side (a person's two verdicts given at once, the static
 * analysis finishing with the run), and a read-change-write of the list or a new evidence number must not be lost
 * or given twice. Not re-entrant: nothing called inside takes it again.
 */
const locks = new Map<string, Promise<void>>();
export async function canvasLock<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const key = path.resolve(dir);
  const before = locks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const mine = before.then(() => new Promise<void>((r) => (release = r)));
  locks.set(key, mine);
  await before;
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(key) === mine) locks.delete(key);
  }
}

/* ───── what a record must look like, and whether it was made here ───── */

/** What is said of a record or result that does not carry this computer's signature. */
const ELSEWHERE = "recorded on another computer, not counted here";

// Numbers without a leading zero and within what a number holds exactly, so that "next" is always one more.
const EVIDENCE_ID = /^E[1-9]\d{0,14}$/;
const REQUIREMENT_ID = /^R[1-9]\d{0,8}$/;
const KINDS = new Set<string>(["build", "test", "analyze", "simulate", "flash", "serial", "measure", "trace"]);
const LEVELS = new Set<string>(["host", "simulated", "traced", "hardware"]);
const METHODS: Method[] = [...STAGE_ORDER, "trace", "manual", "unsupported"];
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * A ledger line as a record, or undefined when it does not have a record's shape. What is in the folder is not
 * trusted to be what Deployable wrote: a line of another shape is left out, so nothing later meets a number where a
 * name should be. Only the fields a record has are kept.
 */
function evidenceOf(v: unknown): Evidence | undefined {
  if (!isRecord(v)) return undefined;
  const { id, kind, level, ok, at, fingerprint: print, summary, command, actor, detail, mac } = v;
  if (typeof id !== "string" || !EVIDENCE_ID.test(id) || typeof kind !== "string" || !KINDS.has(kind) || typeof level !== "string" || !LEVELS.has(level) || typeof ok !== "boolean") return undefined;
  if (typeof at !== "string" || typeof print !== "string" || typeof summary !== "string" || typeof command !== "string" || !isRecord(detail)) return undefined;
  const kept: Evidence["detail"] = {};
  for (const [k, x] of Object.entries(detail)) {
    if (k !== "__proto__" && (typeof x === "string" || typeof x === "boolean" || (typeof x === "number" && Number.isFinite(x)))) kept[k] = x;
  }
  return { id, kind: kind as EvidenceKind, level: level as EvidenceLevel, ok, at, fingerprint: print, summary, command, actor: actor === "user" ? "user" : "agent", detail: kept, ...(typeof mac === "string" ? { mac } : {}) };
}

/** A result attached to a requirement, or undefined when it does not have that shape. */
function linkOf(v: unknown): Link | undefined {
  if (!isRecord(v)) return undefined;
  const { evidence, verdict, by, note, checks, at, mac } = v;
  if (typeof evidence !== "string" || !EVIDENCE_ID.test(evidence) || typeof at !== "string") return undefined;
  if (verdict !== "pass" && verdict !== "fail" && verdict !== "inconclusive") return undefined;
  if (by !== "check" && by !== "agent" && by !== "user" && by !== "said") return undefined;
  if (note !== undefined && typeof note !== "string") return undefined;
  if (checks !== undefined && !(Array.isArray(checks) && checks.every((c) => isRecord(c) && typeof c.text === "string" && typeof c.pass === "boolean"))) return undefined;
  const list = ((checks ?? []) as { text: string; pass: boolean }[]).slice(0, 30).map((c) => ({ text: c.text.slice(0, 300), pass: c.pass }));
  return { evidence, verdict, by, ...(note ? { note: note.slice(0, 500) } : {}), ...(list.length ? { checks: list } : {}), at, ...(typeof mac === "string" ? { mac } : {}) };
}

/** Whether an output pattern can be used: remembered, since the same few patterns are read on every call. */
const patterns = new Map<string, boolean>();
function patternUsable(p: string): boolean {
  if (p.length > 300) return false;
  let ok = patterns.get(p);
  if (ok === undefined) {
    ok = usablePattern(p, 300);
    if (patterns.size >= 500) patterns.clear();
    patterns.set(p, ok);
  }
  return ok;
}

/**
 * A requirement as stored, or undefined when it does not have a requirement's shape. Results of another shape are
 * left out one by one. An output pattern that cannot be used (too long, or not a regular expression) is dropped: the
 * requirement is then decided as one that has none, never by a pattern nobody can run.
 */
function requirementOf(v: unknown): Requirement | undefined {
  if (!isRecord(v)) return undefined;
  const { id, title, statement, method, expect, from, links, createdAt, why, by } = v;
  if (typeof id !== "string" || !REQUIREMENT_ID.test(id) || typeof title !== "string" || typeof statement !== "string") return undefined;
  if (typeof method !== "string" || !METHODS.includes(method as Method)) return undefined;
  const wanted = typeof expect === "string" ? expect.trim() : "";
  // A trace requirement's claims are data, not a pattern: kept as written, within a size.
  const pattern = !wanted ? undefined : method === "trace" ? wanted.slice(0, 600) : patternUsable(wanted) ? wanted : undefined;
  return {
    id,
    title: title.slice(0, 120),
    statement: statement.slice(0, 2000),
    method: method as Method,
    expect: pattern,
    from: typeof from === "string" && from.trim() ? from.trim().slice(0, 600) : undefined,
    ...(method === "unsupported" ? { ...(typeof why === "string" && why.trim() ? { why: why.trim().slice(0, 300) } : {}), by: by === "rule" ? "rule" as const : "agent" as const } : {}),
    links: (Array.isArray(links) ? links : []).flatMap((l) => { const link = linkOf(l); return link ? [link] : []; }),
    createdAt: typeof createdAt === "string" ? createdAt : "",
  };
}

// What a signature is made over: the record's own fields in a fixed order (a record's detail by sorted name), so the
// same record gives the same text however its line was written. The folder's path is not part of it: a project that
// is moved keeps its records.
const evidenceText = (e: Evidence): string =>
  `evidence\n${JSON.stringify([e.id, e.kind, e.level, e.ok, e.at, e.fingerprint, e.summary, e.command, e.actor, Object.keys(e.detail).sort().map((k) => [k, e.detail[k]])])}`;
// A result is signed together with the words of its requirement and the signature of its evidence, so it cannot be
// moved to another requirement or to another run. The requirement's number is left out: plan renumbers a list, and a
// requirement that is word for word the same keeps its results.
const linkText = (r: Pick<Requirement, "title" | "statement" | "method" | "expect">, l: Link, evidenceMac: string): string =>
  `result\n${JSON.stringify([r.title, r.statement, r.method, r.expect ?? "", l.evidence, evidenceMac, l.verdict, l.by, l.note ?? "", (l.checks ?? []).map((c) => [c.text, c.pass]), l.at])}`;
const checkedText = (key: string, at: string): string => `checked\n${JSON.stringify([key, at])}`;

/** Whether a record carries this computer's signature. Where the key cannot be read, nothing can be told to be from here. */
const madeHere = (text: string, mac: unknown): Promise<boolean> => signedHere(text, mac).catch(() => false);

/* ───── the ledger ───── */

/**
 * Every record of the ledger that has a record's shape. One that does not carry this computer's signature has
 * `foreign` set. A number is one record: where a record made here and another share one, the one made here stands.
 */
export async function readEvidence(dir: string): Promise<Evidence[]> {
  const raw = await readCapped(dir, MAX_CANVAS_BYTES, "evidence.jsonl");
  if (raw === undefined) return [];
  const all: Evidence[] = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    let parsed: unknown;
    try { parsed = JSON.parse(line); } catch { continue; /* a torn line from an interrupted write */ }
    const e = evidenceOf(parsed);
    if (!e) continue;
    if (!(await madeHere(evidenceText(e), e.mac))) e.foreign = true;
    all.push(e);
  }
  const here = new Set(all.filter((e) => !e.foreign).map((e) => e.id));
  const seen = new Set<string>();
  return all.filter((e) => {
    if ((e.foreign && here.has(e.id)) || seen.has(e.id)) return false;
    seen.add(e.id);
    return true;
  });
}

export async function readEvidenceOutput(dir: string, id: string): Promise<string | undefined> {
  if (!EVIDENCE_ID.test(id)) return undefined;
  return readCapped(dir, MAX_OUTPUT_BYTES, "evidence", `${id}.log`);
}

/**
 * What the program itself printed in a run, where the bench kept it apart from its own report. A requirement's
 * output pattern is matched against this: the report quotes the checks ("FAIL lines matching /hello/"), and a
 * pattern must not pass on that echo. An empty text is an answer too: the program printed nothing.
 */
export async function readProgramOutput(dir: string, id: string): Promise<string | undefined> {
  if (!EVIDENCE_ID.test(id)) return undefined;
  return readCapped(dir, MAX_OUTPUT_BYTES, "evidence", `${id}.out`);
}

/** Numbers of records from elsewhere above this do not move this computer's numbering (a line can claim any number). */
const FOREIGN_NUMBER_FOLLOWED = 1_000_000;

export async function recordEvidence(
  dir: string,
  entry: Omit<Evidence, "id" | "at" | "fingerprint" | "mac" | "foreign"> & { fingerprint?: string },
  output: string,
  /** What the program itself printed, kept apart from the bench's report (see readProgramOutput). */
  own?: string,
): Promise<Evidence> {
  // A step that ran a while should pass the fingerprint taken when it started (the sources it really used).
  const print = entry.fingerprint ?? (await fingerprint(dir));
  return canvasLock(dir, async () => {
    const ledger = await canvasPath(dir, "evidence.jsonl");
    // Said before anything is written, with what to do about it.
    const there = await lstat(ledger).catch(() => undefined);
    if (there && !there.isFile()) throw new LinkRefused(`.deployable/evidence.jsonl in this project is ${there.isSymbolicLink() ? "a link" : "not a regular file"}, so Deployable does not write to it. Remove it (it did not come from Deployable) and try again.`);
    const existing = await readEvidence(dir);
    const next = existing.reduce((n, e) => { const k = Number(e.id.slice(1)); return !e.foreign || k <= FOREIGN_NUMBER_FOLLOWED ? Math.max(n, k) : n; }, 0) + 1;
    // Signed as it will be read back: through the same reading of its stored form.
    const made = evidenceOf(JSON.parse(JSON.stringify({ id: `E${next}`, kind: entry.kind, level: entry.level, ok: entry.ok, at: new Date().toISOString(), fingerprint: print, summary: entry.summary, command: entry.command, actor: entry.actor, detail: entry.detail })));
    if (!made) throw new Error("This result does not have the shape of a ledger record (a kind, a level, a result and a summary), so it was not recorded.");
    const evidence: Evidence = { ...made, mac: await sign(evidenceText(made)) };
    // The start of a long output says what ran and the end says how it ended; the middle is what is dropped.
    const kept = output.length > MAX_LOG_BYTES ? `${output.slice(0, 16 * 1024)}\n… (${output.length - MAX_LOG_BYTES} characters left out) …\n${output.slice(-(MAX_LOG_BYTES - 16 * 1024))}` : output;
    await writeWhole(await canvasPath(dir, "evidence", `${evidence.id}.log`), kept);
    const out = await canvasPath(dir, "evidence", `${evidence.id}.out`);
    if (own !== undefined) await writeWhole(out, own.length > MAX_LOG_BYTES ? own.slice(-MAX_LOG_BYTES) : own);
    // A file already at that name (it came with the folder) is not this run's output, and must not be read as it.
    else await rm(out, { recursive: true, force: true });
    await appendRegular(ledger, JSON.stringify(evidence) + "\n");
    return evidence;
  });
}

/* ───── the requirements ───── */

/**
 * The requirement list. Each result in it that does not carry this computer's signature, or is attached to a ledger
 * record that does not (or that is not there), has `foreign` set.
 */
async function loadRequirements(dir: string, ledger?: Evidence[]): Promise<Requirement[]> {
  const raw = await readCapped(dir, MAX_CANVAS_BYTES, "requirements.json");
  if (raw === undefined) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return []; }
  const out: Requirement[] = [];
  const seen = new Set<string>();
  for (const v of isRecord(parsed) && Array.isArray(parsed.requirements) ? parsed.requirements : []) {
    const r = requirementOf(v);
    if (!r || seen.has(r.id)) continue;
    seen.add(r.id);
    out.push(r);
  }
  if (out.some((r) => r.links.length)) {
    const byId = new Map((ledger ?? (await readEvidence(dir))).map((e) => [e.id, e]));
    for (const r of out) {
      for (const l of r.links) {
        const e = byId.get(l.evidence);
        if (!e || e.foreign || !(await madeHere(linkText(r, l, e.mac ?? ""), l.mac))) l.foreign = true;
      }
    }
  }
  return out;
}

export async function readRequirements(dir: string): Promise<Requirement[]> {
  return loadRequirements(dir);
}

async function writeRequirements(dir: string, requirements: Requirement[]) {
  // `foreign` is worked out on each read and never stored: a stored one would be a claim anyone can write.
  const stored = requirements.map((r) => ({ ...r, links: r.links.map(({ foreign: _worked, ...l }) => l) }));
  await writeCanvasText(dir, ["requirements.json"], JSON.stringify({ version: 1, requirements: stored }, null, 2) + "\n");
}

/** A result signed for its requirement and its evidence, in the form it is read back in. */
async function signedLink(req: Requirement, link: Link, evidence: Evidence): Promise<Link> {
  const stored = linkOf(JSON.parse(JSON.stringify(link)));
  if (!stored) throw new Error(`The result for ${req.id} does not have a result's shape, so it was not recorded.`);
  return { ...stored, mac: await sign(linkText(req, stored, evidence.mac ?? "")) };
}

export async function readRequest(dir: string): Promise<RequestRecord | undefined> {
  const raw = await readCapped(dir, MAX_REQUEST_BYTES, "request.json");
  if (raw === undefined) return undefined;
  let r: unknown;
  try { r = JSON.parse(raw); } catch { return undefined; }
  if (!isRecord(r) || typeof r.request !== "string" || !r.request.trim()) return undefined;
  // Each part in the shape it is written in; an entry of another shape is left out.
  const answers = (Array.isArray(r.answers) ? r.answers : []).flatMap((a) => (isRecord(a) && typeof a.question === "string" && typeof a.answer === "string"
    ? [{ question: a.question, answer: a.answer, ...(a.context === true ? { context: true } : {}), ...(a.declined === true ? { declined: true } : {}) }] : []));
  const stated = (Array.isArray(r.stated) ? r.stated : []).filter((s): s is string => typeof s === "string");
  const values = (Array.isArray(r.values) ? r.values : []).flatMap((v) => (isRecord(v) && typeof v.name === "string" && typeof v.value === "string"
    ? [{ name: v.name, value: v.value, ...(typeof v.unit === "string" && v.unit ? { unit: v.unit } : {}), ...(typeof v.from === "string" && v.from ? { from: v.from } : {}) }] : []));
  return { request: r.request, answers, stated, ...(values.length ? { values } : {}), at: typeof r.at === "string" ? r.at : "" };
}

type Values = { name: string; value: string; unit?: string; from?: string }[];
/** The longest each part of a request may be. A part over its limit is refused, never cut: a statement cut short drops its figure. */
const LIMITS = { request: 20_000, answer: 2000, stated: 2000, valueName: 80, value: 80, unit: 20, from: 400 } as const;

export async function writeRequest(dir: string, input: { request: string; answers?: { question: string; answer: string; context?: boolean; declined?: boolean }[]; stated?: string[]; values?: Values }): Promise<RequestRecord> {
  const request = input.request.trim();
  if (!request) throw new Error("The request is empty. Pass the person's own words.");
  // Answers are numbered A1, A2… in order, and requirements name them by number: dropping an empty one would
  // renumber the rest, so it is refused instead.
  const empty = (input.answers ?? []).findIndex((a) => !a.answer.trim());
  if (empty >= 0) throw new Error(`Answer A${empty + 1} is empty. Pass what the person answered, or leave that question out (the answers after it are then numbered one lower).`);
  const over = (what: string, text: string, most: number) => { if (text.length > most) throw new Error(`${what} is ${text.length} characters; the most is ${most}. ${what.startsWith("S") ? "Split the statement in two." : "Shorten it, keeping the person's words that matter."}`); return text; };
  over("The request", request, LIMITS.request);
  (input.answers ?? []).forEach((a, i) => { over(`Answer A${i + 1}`, a.answer.trim(), LIMITS.answer); over(`The question of A${i + 1}`, a.question.trim(), LIMITS.answer); });
  const stated = (input.stated ?? []).map((s) => s.trim()).filter(Boolean);
  stated.forEach((s, i) => over(`${/^S\d+/.exec(s)?.[0] ?? `Statement ${i + 1}`}'s line`, s, LIMITS.stated));
  if ((input.values ?? []).length > 60) throw new Error(`${input.values!.length} values were given; the most is 60.`);
  const values = (input.values ?? []).map((v) => ({
    name: over(`The value name ${v.name.trim().slice(0, 30)}`, v.name.trim(), LIMITS.valueName),
    value: over(`The value of ${v.name.trim()}`, String(v.value).trim(), LIMITS.value),
    ...(v.unit?.trim() ? { unit: over(`The unit of ${v.name.trim()}`, v.unit.trim(), LIMITS.unit) } : {}),
    ...(v.from?.trim() ? { from: over(`The source of ${v.name.trim()}`, v.from.trim(), LIMITS.from) } : {}),
  })).filter((v) => v.name);
  const record: RequestRecord = {
    request,
    answers: (input.answers ?? []).map((a) => ({ question: a.question.trim(), answer: a.answer.trim(), ...(a.context ? { context: true } : {}), ...(a.declined ? { declined: true } : {}) })),
    stated,
    ...(values.length ? { values } : {}),
    at: new Date().toISOString(),
  };
  await canvasLock(dir, () => writeCanvasText(dir, ["request.json"], JSON.stringify(record, null, 2) + "\n"));
  return record;
}

/** Whether two records ask for the same thing: the words, the answers, the statements and the values. */
export function sameRequest(a: RequestRecord | undefined, b: RequestRecord | undefined): boolean {
  const key = (r: RequestRecord | undefined) => (r ? JSON.stringify([r.request, r.answers, r.stated, r.values ?? []]) : "");
  return key(a) === key(b);
}

/* ───── the mark that the list was checked against the request ───── */

/**
 * The mark kept once the requirement list has passed the check against the request: `key` names the request and the
 * list as they were then. A mark that does not carry this computer's signature has `foreign` set and an empty `key`,
 * so it never equals a key worked out here: a list that came with the folder was not checked on this computer.
 */
export interface Checked { key: string; at: string; foreign?: boolean }

export async function readChecked(dir: string): Promise<Checked | undefined> {
  const raw = await readCapped(dir, MAX_SMALL_BYTES, "checked.json");
  if (raw === undefined) return undefined;
  let c: unknown;
  try { c = JSON.parse(raw); } catch { return undefined; }
  if (!isRecord(c) || typeof c.key !== "string" || !c.key) return undefined;
  const at = typeof c.at === "string" ? c.at : "";
  return (await madeHere(checkedText(c.key, at), c.mac)) ? { key: c.key, at } : { key: "", at, foreign: true };
}

export async function writeChecked(dir: string, key: string): Promise<Checked> {
  const at = new Date().toISOString();
  await writeCanvasText(dir, ["checked.json"], JSON.stringify({ key, at, mac: await sign(checkedText(key, at)) }) + "\n");
  return { key, at };
}

/** Forgets the mark: the list or the request changed, or the check found something. */
export const clearChecked = (dir: string): Promise<void> => removeCanvasFile(dir, "checked.json");

/* ───── changing the list ───── */

function checkPattern(pattern: string | undefined): string | undefined {
  const p = pattern?.trim();
  if (!p) return undefined;
  if (p.length > 300) throw new Error("The expect pattern is too long (300 characters at most).");
  try { new RegExp(p, "m"); } catch { throw new Error(`The expect pattern is not a valid regular expression: ${p}`); }
  return p;
}

export async function addRequirement(dir: string, input: { title: string; statement: string; method: Method; expect?: string; from?: string }): Promise<Requirement> {
  const title = input.title.trim();
  if (!title) throw new Error("A requirement needs a title.");
  if (!METHODS.includes(input.method)) throw new Error(`Unknown verification method "${input.method}".`);
  return canvasLock(dir, async () => {
  const all = await readRequirements(dir);
  const next = all.reduce((n, r) => Math.max(n, Number(r.id.slice(1)) || 0), 0) + 1;
  if (!REQUIREMENT_ID.test(`R${next}`)) throw new Error("The requirement numbers in this project have run out. Set the list again with plan: it numbers the requirements from R1.");
  const req: Requirement = {
    id: `R${next}`,
    title: title.slice(0, 120),
    statement: input.statement.trim().slice(0, 2000),
    method: input.method,
    // A trace requirement's claims are data, not a pattern: kept as written, within a size.
    expect: input.method === "trace" ? input.expect?.trim().slice(0, 600) || undefined : checkPattern(input.expect),
    from: input.from?.trim().slice(0, 600) || undefined,
    links: [],
    createdAt: new Date().toISOString(),
  };
  await writeRequirements(dir, [...all, req]);
  return req;
  });
}

/**
 * Sets the whole requirement list at once, numbered R1… in order. A requirement that is word for word one of the
 * old list keeps its results; any other starts with none. With `keepResults` false none keeps them: the request
 * itself changed, so the same words may now ask for something else ("twice a second" became "four times").
 */
export async function replaceRequirements(dir: string, inputs: { title: string; statement: string; method: Method; expect?: string; from?: string; why?: string; by?: "rule" | "agent" }[], keepResults = true): Promise<Requirement[]> {
  return canvasLock(dir, async () => {
  const old = keepResults ? await readRequirements(dir) : [];
  const out: Requirement[] = inputs.map((input, i) => {
    const title = input.title.trim().slice(0, 120);
    if (!title) throw new Error("A requirement needs a title.");
    if (!METHODS.includes(input.method)) throw new Error(`Unknown verification method "${input.method}".`);
    const statement = input.statement.trim().slice(0, 2000);
    const expect = input.method === "trace" ? input.expect?.trim().slice(0, 600) || undefined : checkPattern(input.expect);
    const from = input.from?.trim().slice(0, 600) || undefined;
    const same = old.find((r) => r.title === title && r.statement === statement && r.method === input.method && r.expect === expect && r.from === from);
    // Why Deployable cannot check it, and who set it apart, go with the method and nothing else.
    const apart = input.method === "unsupported" ? { ...(input.why?.trim() ? { why: input.why.trim().slice(0, 300) } : {}), by: input.by === "rule" ? "rule" as const : "agent" as const } : {};
    return { id: `R${i + 1}`, title, statement, method: input.method, expect, from, ...apart, links: same?.links ?? [], createdAt: same?.createdAt ?? new Date().toISOString() };
  });
  await writeRequirements(dir, out);
  return out;
  });
}

export async function removeRequirement(dir: string, id: string): Promise<void> {
  await canvasLock(dir, async () => {
    const all = await readRequirements(dir);
    if (!all.some((r) => r.id === id)) throw new Error(`No requirement ${id}.`);
    await writeRequirements(dir, all.filter((r) => r.id !== id));
  });
}

/** A refusal that is no fault of the call: the thing asked for is one Deployable does not do. */
export class NotSupported extends Error {}

/** In a failed unit-test run: did the requirement this pattern stands for ("^PASS R3\\b") pass in its own test program? */
export function testPassedOnItsOwn(output: string, expect: string): boolean {
  const id = /PASS (R\d+)/.exec(expect)?.[1];
  if (!id) return false;
  if (new RegExp(`^FAIL ${id}\\b`, "mi").test(output)) return false;
  // The run is divided by a line "=== tests/NAME.c" before each program's output.
  const sections = output.split(/^=== /m);
  const mine = sections.filter((sec) => new RegExp(`^PASS ${id}\\b`, "mi").test(sec));
  if (!mine.length) return false;
  return !mine.some((sec) => /runtime error:|ERROR: AddressSanitizer|did not compile|exited with 1(?:24|3\d)\b/.test(sec));
}

/** Boards that are not real hardware: a build for one of them is no image a person can have on their desk. */
const NOT_A_BOARD = /^(?:native_sim|native_posix|qemu_|unit_testing)/;

/**
 * The firmware a person can have seen working or not on their board: the latest image built for a real board, or
 * programmed onto one. Failing that, the latest run with pretend pins, which at least ran the code they have.
 */
function onTheBoard(ledger: Evidence[]): Evidence | undefined {
  return ledger.findLast((e) => e.ok && ((e.kind === "build" && typeof e.detail.board === "string" && !NOT_A_BOARD.test(e.detail.board)) || e.kind === "flash"))
    ?? ledger.findLast((e) => e.ok && e.kind === "simulate");
}

/** Evidence whose ok says only that the step ran, not that what a requirement asks for happened. */
const RAN_ONLY = new Set<EvidenceKind>(["simulate", "measure", "serial", "flash", "trace"]);

/**
 * Attaches evidence to a requirement.
 *
 * - A person's verdict (`actor: "user"`) is recorded as they gave it, against the firmware they can have on the board.
 *   No pattern overrules what a person saw. With `unconfirmed` (the person could not be asked whether it is theirs)
 *   it is kept as what an agent said, which decides nothing.
 * - A verdict a rule worked out from a run's own figures (`byCheck`, set only by Deployable's own code, never from a
 *   tool argument an agent fills) stands as it is.
 * - With an `expect` pattern the verdict is decided here by matching the captured output, not by whoever asks.
 * - Otherwise the caller's verdict is a judgement. A pass is refused on a failed step, and on a requirement a rule
 *   found failing for the same code: a judgement does not overrule a measurement.
 *
 * Only evidence recorded on this computer can be attached: a record that came with the folder decides nothing.
 */
export async function linkEvidence(
  dir: string,
  input: { requirement: string; evidence?: string; verdict?: "pass" | "fail"; note?: string; actor: Actor; byCheck?: boolean; checks?: { text: string; pass: boolean }[]; unconfirmed?: boolean },
): Promise<{ requirement: Requirement; link: Link; evidence: Evidence }> {
  return canvasLock(dir, async () => {
  const ledger = await readEvidence(dir);
  const all = await loadRequirements(dir, ledger);
  const req = all.find((r) => r.id === input.requirement);
  if (!req) throw new Error(`No requirement ${input.requirement}.`);
  const here = ledger.filter((e) => !e.foreign);
  const named = input.evidence ? ledger.find((e) => e.id === input.evidence) : undefined;
  if (named?.foreign) throw new Error(`${named.id} was ${ELSEWHERE}, so it cannot decide ${req.id}. Run verify again on this computer and attach that run.`);
  const at = new Date().toISOString();
  const note = input.note?.slice(0, 500);
  let link: Link;
  let evidence: Evidence | undefined;
  const keep = async (made: Link, on: Evidence) => {
    const signed = await signedLink(req, made, on);
    req.links.push(signed);
    await writeRequirements(dir, all);
    return { requirement: req, link: signed, evidence: on };
  };

  if (input.actor === "user" && !input.byCheck) {
    if (!input.verdict) throw new Error(`Give the person's verdict on ${req.id}: pass or fail, as they said it.`);
    evidence = input.evidence ? named : onTheBoard(here);
    if (!evidence) {
      throw new Error(input.evidence ? `No evidence ${input.evidence}.`
        : ledger.length > here.length ? `The builds and runs in this folder were ${ELSEWHERE}, so there is no firmware built on this computer that the person can have tried. Run verify again on this computer, then give them the file.`
        : "Nothing has been built or run for this project yet, so there is no firmware the person can have tried. Run verify first, then give them the file.");
    }
    if (input.verdict === "pass" && !evidence.ok) throw new Error(`${evidence.id} is a failed ${STEP_NAME[evidence.kind]}, so it is not firmware that can have worked on the board. Link the person's word to the build they flashed.`);
    // Where the person could not be asked themselves, what is kept is that an agent said so: never their word.
    return keep({ evidence: evidence.id, verdict: input.verdict, by: input.unconfirmed ? "said" : "user", note, at }, evidence);
  }

  // What Deployable cannot check gets no result from a run, a capture or a judgement: only the person's own word
  // at the board (above) is recorded for it.
  if (req.method === "unsupported") throw new NotSupported(`${req.id} is NOT SUPPORTED BY DEPLOYABLE${req.why ? ` (${req.why})` : ""}: Deployable records no result for it, by a check or by your judgement. If the person checks it at their board, record their words with requirement_witness.`);
  evidence = input.evidence ? named : here.findLast((e) => req.method === "manual" || e.kind === req.method);
  if (!evidence) {
    const elsewhere = !input.evidence && ledger.some((e) => e.foreign && (req.method === "manual" || e.kind === req.method));
    throw new Error(input.evidence ? `No evidence ${input.evidence}.`
      : elsewhere ? `The ${req.method} evidence in this folder was ${ELSEWHERE}. Run that step again on this computer.`
      : `No ${req.method} evidence has been recorded yet. Run that step first.`);
  }

  // A reading of the real board that received nothing says nothing about the firmware: the port may be wrong,
  // or the board was not reset. That is recorded as inconclusive, never as a pass and not as a failure.
  const silentBoard = evidence.kind === "serial" && evidence.ok && evidence.detail.bytes === 0;
  // A rule's failure on these very sources stands until the code (or the check) changes and the run is made again. A
  // run whose own checks for this requirement all passed, and that leaves only the look at its picture, is that run.
  const measuredHere = String(evidence.detail.measured ?? "").split(" ").includes(req.id);
  const ruledFail = measuredHere ? undefined : req.links.findLast((l) => !l.foreign && l.by === "check" && l.verdict === "fail" && here.find((e) => e.id === l.evidence)?.fingerprint === evidence!.fingerprint);
  const judged = (verdict: "pass" | "fail"): Link => {
    if (verdict === "pass" && !evidence!.ok) throw new Error(`${evidence!.id} is a failed ${STEP_NAME[evidence!.kind]}; it cannot be recorded as passing ${req.id}.`);
    if (verdict === "pass" && ruledFail) throw new Error(`${req.id} failed its check in ${ruledFail.evidence} on this same code${ruledFail.note ? ` (${ruledFail.note.slice(0, 200)})` : ""}. A judgement does not overrule a measurement: fix the code, or the check if it asked for the wrong figure, and run verify again.`);
    return { evidence: evidence!.id, verdict, by: input.actor, note, at };
  };

  if (req.method === "trace") {
    // Decided from the register values a trace reports, by whoever holds the claims and the trace; never a pass on
    // a trace that did not run. Only Deployable's own checks are recorded as decided by rule.
    if (!input.verdict) throw new Error(`${req.id} is decided by the register trace: give the verdict worked out from the trace's values.`);
    if (evidence.kind !== "trace") throw new Error(`${evidence.id} is a ${STEP_NAME[evidence.kind]}, not a register trace. Run trace with report naming the fields ${req.id} is about, and link that.`);
    link = input.byCheck
      ? (input.verdict === "pass" && !evidence.ok ? judged("pass") : { evidence: evidence.id, verdict: input.verdict, by: "check", note, at })
      : judged(input.verdict);
  } else if (input.byCheck && input.verdict && evidence.kind !== "serial") {
    // A verdict worked out by a rule from this run's own figures (a timing, a count) stands as it is: the
    // requirement's output pattern is for runs that have no such check, and the figures decide more than it can.
    link = { evidence: evidence.id, verdict: input.verdict, by: "check", note, ...(input.checks?.length ? { checks: input.checks.slice(0, 30).map((c) => ({ text: c.text.slice(0, 300), pass: c.pass })) } : {}), at };
  } else if (req.expect && silentBoard) {
    link = { evidence: evidence.id, verdict: "inconclusive", by: "check", at, note: note ?? "Nothing was received from the board, so the output could not be checked. Check the port and press RESET while reading." };
  } else if (req.expect) {
    // What the program printed, where the bench kept that apart. Only a record that has no such text (one made
    // before it was kept) is matched on the bench's report; a program that printed nothing matches nothing.
    const output = (await readProgramOutput(dir, evidence.id)) ?? (await readEvidenceOutput(dir, evidence.id)) ?? "";
    // Case does not decide a requirement: "Heartbeat 1" meets /^heartbeat \d+/. A model fix for a capital letter wastes a run.
    // The pattern is run within a time limit: one that does not finish on this output decides nothing, and is never a pass.
    const tested = boundedTest(req.expect, "mi", [output]);
    if (tested === "timeout" || tested === "invalid") {
      link = {
        evidence: evidence.id,
        verdict: "inconclusive",
        by: "check",
        at,
        note: tested === "timeout"
          ? `The pattern /${req.expect}/ took longer than 2 s on this output, so it decided nothing. Give ${req.id} a simpler pattern.`
          : `/${req.expect}/ is not a regular expression, so it decided nothing. Give ${req.id} a valid pattern.`,
      };
    } else {
      const matched = tested[0] === true;
      // A unit-test run fails as a whole when any one test fails. A requirement whose own test printed PASS is not
      // failed by another requirement's test: it passes unless its own FAIL line is there, or the test program that
      // printed its PASS hit a fault the checks caught, did not finish, or did not compile.
      const ownPass = !evidence.ok && matched && evidence.kind === "test" && testPassedOnItsOwn(output, req.expect);
      link = {
        evidence: evidence.id,
        verdict: matched && (evidence.ok || ownPass) ? "pass" : "fail",
        by: "check",
        at,
        note: note ?? (matched ? (evidence.ok || ownPass ? undefined : "Output matched, but the step itself failed.") : `Output did not match /${req.expect}/`),
      };
    }
  } else if (!input.verdict && req.method !== "manual") {
    // That a run ran says nothing about what a requirement asks of it: only a build, an analysis or a test run
    // decides by succeeding.
    // A run on an emulated chip (simulate) returns only what the program printed: no check of verify's reads it,
    // and verify does not run such a project at all. The way on is said for that run, not for a Zephyr one.
    const emulated = evidence.kind === "simulate" && typeof evidence.detail.engine === "string" && evidence.detail.engine !== "native_sim";
    if (emulated) throw new Error(`${evidence.id} is a run on an emulated chip: that it ran says nothing about whether ${req.id} holds. Such a run returns only what the program printed. If a printed line shows ${req.id}, give ${req.id} an expect pattern in plan (the run then decides it), or pass a verdict here with a note quoting the line. Pin timing is not decided by an emulated run: use a logic-analyser capture (recording) or the person at the board (requirement_witness).`);
    if (RAN_ONLY.has(evidence.kind)) throw new Error(`${evidence.id} is ${STEP_NAME[evidence.kind] === "emulated run" ? "a run" : `a ${STEP_NAME[evidence.kind]}`}: that it ran says nothing about whether ${req.id} holds. Decide it with a check (verify with a check naming ${req.id}), or give a verdict with a note of what in the output shows it.`);
    link = {
      evidence: evidence.id,
      verdict: evidence.ok ? "pass" : "fail",
      by: "check",
      at,
      note: note ?? `The ${STEP_NAME[evidence.kind]} itself ${evidence.ok ? "succeeded" : "failed"}; no output pattern was given.`,
    };
  } else {
    if (!input.verdict) throw new Error(`${req.id} is checked by hand, so a verdict (pass or fail) is required.`);
    link = judged(input.verdict);
  }
  return keep(link, evidence);
  });
}

/**
 * A requirement's status from its results on the current sources. The latest word from the real board (a person,
 * or a capture from it) and the latest from anything else are both kept: a failure on either is a failure, so a
 * later simulated pass does not hide what a person saw fail on the board with the same code.
 *
 * Only results recorded on this computer count. One marked `foreign`, or attached to a ledger record that is marked
 * so or is not there, is set apart in `notCounted`: it is never a pass, never the person's word, never hardware.
 */
export function viewRequirement(req: Requirement, ledger: Map<string, Evidence>, current: string): RequirementView {
  // What Deployable cannot check has no status of its own making. The person's word on it is kept with it and
  // shown as theirs; it does not turn the requirement into one Deployable verified or failed.
  if (req.method === "unsupported") {
    const own = req.links.filter((l) => { const e = ledger.get(l.evidence); return e && !e.foreign && !l.foreign && l.by === "user"; });
    const told = req.links.filter((l) => { const e = ledger.get(l.evidence); return e && !e.foreign && !l.foreign && l.by === "said"; });
    return { ...req, links: own, status: "not-supported", ...(own.length ? { level: "hardware" as const, decided: own.at(-1)! } : {}), ...(told.length ? { unconfirmed: told } : {}) };
  }
  const linked: { l: Link; e: Evidence }[] = [];
  const apart: Link[] = [];
  // What an agent said the person saw, unconfirmed by them, is kept beside the results and is none of them.
  const told: Link[] = [];
  for (const l of req.links) {
    const e = ledger.get(l.evidence);
    if (!e || e.foreign || l.foreign) apart.push({ ...l, foreign: true });
    else if (l.by === "said") told.push(l);
    else linked.push({ l, e });
  }
  const n = apart.length;
  const base = {
    ...req,
    links: linked.map((x) => x.l),
    ...(told.length ? { unconfirmed: told } : {}),
    ...(n ? { notCounted: apart, note: `${n} earlier result${n === 1 ? "" : "s"} of ${req.id} ${n === 1 ? "was" : "were"} ${ELSEWHERE}. Run verify again on this computer${req.method === "manual" ? ", and ask the person again what they see on the board" : ""}.` } : {}),
  };
  if (!linked.length) return { ...base, status: "open" };
  // A person's verdict was made on the real board, whatever evidence it is linked to.
  const levelOf = (x: { l: Link; e: Evidence }): EvidenceLevel => (x.l.by === "user" ? "hardware" : x.e.level);
  const now = linked.filter((x) => x.e.fingerprint === current);
  if (!now.length) {
    const last = linked.at(-1)!;
    return { ...base, status: "stale", level: levelOf(last), decided: last.l };
  }
  const board = now.filter((x) => levelOf(x) === "hardware").at(-1);
  const other = now.filter((x) => levelOf(x) !== "hardware").at(-1);
  const pick = [board, other].find((x) => x?.l.verdict === "fail") ?? [board, other].find((x) => x?.l.verdict === "pass") ?? now.at(-1)!;
  const status: RequirementStatus = pick.l.verdict === "pass" ? "verified" : pick.l.verdict === "fail" ? "failing" : "inconclusive";
  return { ...base, status, level: levelOf(pick), decided: pick.l };
}

export async function canvasState(dir: string): Promise<CanvasState> {
  const [current, evidence] = await Promise.all([fingerprint(dir), readEvidence(dir)]);
  const requirements = await loadRequirements(dir, evidence);
  const ledger = new Map(evidence.map((e) => [e.id, e]));
  const views = requirements.map((r) => viewRequirement(r, ledger, current));
  // A step is shown as done only by a record made here.
  const here = evidence.filter((e) => !e.foreign);
  const stages: StageView[] = STAGE_ORDER.map((kind) => {
    const latest = here.findLast((e) => e.kind === kind);
    if (!latest) return { kind, state: "idle" };
    return { kind, evidence: latest, state: latest.fingerprint !== current ? "stale" : latest.ok ? "passed" : "failed" };
  });
  const counts: Record<RequirementStatus, number> = { open: 0, verified: 0, failing: 0, inconclusive: 0, stale: 0, "not-supported": 0 };
  for (const v of views) counts[v.status]++;
  const apart = { evidence: evidence.length - here.length, results: views.reduce((n, v) => n + (v.notCounted?.length ?? 0), 0) };
  const total = apart.evidence + apart.results;
  return {
    fingerprint: current,
    requirements: views,
    stages,
    evidence,
    counts,
    ...(total ? { notCounted: apart, notice: `${total} record${total === 1 ? "" : "s"} in this project's .deployable folder ${total === 1 ? "was" : "were"} ${ELSEWHERE}. Run verify again on this computer.` } : {}),
  };
}

const LEVEL_TEXT: Record<EvidenceLevel, string> = { host: "on the build machine", simulated: "on an emulated chip", traced: "on a traced run of the image", hardware: "on hardware" };
const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();

/** Renders the canvas as a verification report and writes it to `.deployable/report.md`. */
export async function writeReport(dir: string, projectName: string): Promise<{ path: string; markdown: string }> {
  const state = await canvasState(dir);
  const ledger = new Map(state.evidence.map((e) => [e.id, e]));
  const lines: string[] = [
    `# Verification report — ${projectName}`,
    "",
    `Generated ${new Date().toISOString()} · source fingerprint \`${state.fingerprint}\``,
    "",
    `**${state.counts.verified} verified**, ${state.counts.failing} failing, ${state.counts.inconclusive} inconclusive, ${state.counts.stale} out of date, ${state.counts.open} not yet verified, of ${state.requirements.length - state.counts["not-supported"]} requirements Deployable can check.${state.counts["not-supported"] ? ` ${state.counts["not-supported"]} not supported by Deployable (not checked).` : ""}`,
    "",
    "A requirement is *verified* only when its latest evidence passed and was produced from exactly these sources. *Out of date* means the sources changed afterwards.",
    "",
    ...(state.notice ? [state.notice, ""] : []),
    "## Requirements",
    "",
  ];
  if (state.requirements.length === 0) lines.push("_No requirements have been recorded._", "");
  else {
    lines.push("| ID | Requirement | Status | Evidence | Where | Decided by |", "|---|---|---|---|---|---|");
    for (const r of state.requirements) {
      const last = r.decided ?? r.links.at(-1);
      const ev = last ? ledger.get(last.evidence) : undefined;
      lines.push(
        `| ${r.id} | ${cell(r.title)} | ${r.status === "stale" ? "out of date" : r.status === "open" ? "not verified" : r.status === "not-supported" ? "not supported by Deployable" : r.status} | ${ev ? `${ev.id} (${STEP_NAME[ev.kind]})` : "—"} | ${ev ? (last?.by === "user" ? "seen by the person on the board" : LEVEL_TEXT[ev.level]) : "—"} | ${last ? (last.by === "check" ? "automatic check" : last.by === "user" ? "the person" : "agent judgement") : "—"} |`,
      );
    }
    lines.push("");
    for (const r of state.requirements) {
      lines.push(`### ${r.id} — ${r.title}`, "", r.statement || "_No statement._", "", `Method: ${r.method === "unsupported" ? `not supported by Deployable${r.why ? ` (${r.by === "rule" ? "by rule" : "marked by the agent"}: ${r.why})` : ""}` : r.method}${r.expect ? (r.method === "trace" ? ` · the traced image must leave \`${r.expect}\`` : ` · output must match \`/${r.expect}/\``) : ""}`, "");
      if (r.links.length === 0 && !r.notCounted?.length && !r.unconfirmed?.length) lines.push("_No evidence linked._", "");
      for (const l of r.links) {
        const ev = ledger.get(l.evidence);
        lines.push(`- ${l.at} — **${l.verdict}** by ${l.by === "check" ? "automatic check" : l.by} on ${l.evidence}${ev ? ` (${STEP_NAME[ev.kind]}, ${LEVEL_TEXT[ev.level]}, fingerprint \`${ev.fingerprint}\`)` : ""}${l.note ? ` — ${l.note}` : ""}`);
      }
      // What came with the folder is listed as such, without its claim of who decided it or where.
      for (const l of r.notCounted ?? []) lines.push(`- ${l.at} — a result on ${l.evidence}, ${ELSEWHERE}`);
      // What an agent said the person saw, where the person could not be asked: listed as that, and counted nowhere.
      for (const l of r.unconfirmed ?? []) lines.push(`- ${l.at} — said by the agent, not confirmed by the person: "${l.verdict === "pass" ? "it works" : "it does not work"}" on ${l.evidence}${l.note ? ` — ${l.note}` : ""}. Not counted.`);
      if (r.note) lines.push("", r.note);
      lines.push("");
    }
  }
  lines.push("## Evidence ledger", "");
  if (state.evidence.length === 0) lines.push("_Nothing has been run yet._", "");
  else {
    lines.push("| ID | When | Step | Where | Result | Current | Summary |", "|---|---|---|---|---|---|---|");
    for (const e of state.evidence) {
      lines.push(e.foreign
        ? `| ${e.id} | ${cell(e.at)} | ${stepName(e)} | — | ${ELSEWHERE} | — | ${cell(hideSecretValues(e.summary))} |`
        : `| ${e.id} | ${e.at} | ${stepName(e)} | ${LEVEL_TEXT[e.level]} | ${e.ok ? "passed" : "failed"} | ${e.fingerprint === state.fingerprint ? "yes" : "no"} | ${cell(hideSecretValues(e.summary))} |`);
    }
    lines.push("");
  }
  lines.push(
    "## Reading this report",
    "",
    "- *On the build machine*: compiled, analysed or unit-tested on a computer. It says nothing about the device.",
    "- *On an emulated chip*: run on an emulated chip. Unmodelled peripherals and analogue behaviour are not covered.",
    "- *On a traced run of the image*: the built image run on a bare processor core, with the chip's registers as plain memory. It shows the values the firmware writes to them, and nothing the hardware does in answer.",
    "- *On hardware*: flashed to, or read from, the real board or a real instrument.",
    "- *Not supported by Deployable*: Deployable cannot run or measure what the requirement asks, so it gives no result for it. A person's own word at the board is listed as theirs.",
    `- *${ELSEWHERE[0]!.toUpperCase()}${ELSEWHERE.slice(1)}*: the record was in the project folder and does not carry this computer's signature, so nothing is taken from it. Run verify again on this computer.`,
    "- Evidence output is kept in `.deployable/evidence/`.",
    "",
  );
  // The report is read by a person and by a model: escape sequences and hidden characters in names and summaries are taken out.
  const markdown = cleanOutput(lines.join("\n"));
  const out = await writeCanvasText(dir, ["report.md"], markdown);
  return { path: out, markdown };
}
