import { createHash, randomBytes } from "node:crypto";
import { appendFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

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
}

export type Method = EvidenceKind | "manual";

export interface Link {
  evidence: string;
  /** `inconclusive`: the evidence holds nothing that could decide it, e.g. the board printed nothing at all. */
  verdict: "pass" | "fail" | "inconclusive";
  /** `check`: the bridge matched the requirement's pattern against the output. Otherwise a judgement. */
  by: "check" | Actor;
  note?: string;
  /** The checks of a run that decided this link by rule, each with its own result, as shown to a person. */
  checks?: { text: string; pass: boolean }[];
  at: string;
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

export type RequirementStatus = "open" | "verified" | "failing" | "inconclusive" | "stale";

export interface RequirementView extends Requirement {
  status: RequirementStatus;
  /** Level of the evidence behind the status. A person's word on the board is `hardware`. */
  level?: EvidenceLevel;
  /** The result the status comes from: not always the latest, since a later simulated pass does not hide a failure seen on the board. */
  decided?: Link;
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
  evidence: Evidence[];
  counts: Record<RequirementStatus, number>;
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

// Captures from a logic analyser (.vcd, .sr, .sal, .csv) are measurements, not source: putting one in the folder changes nothing that ran.
const SKIP_DIRS = new Set([CANVAS_DIR, ".git", ".pio", ".vscode", ".idea", "build", "target", "node_modules", "dist", "out", "managed_components", "twister-out", "__pycache__", "CMakeFiles"]);
const SKIP_EXT = new Set([".elf", ".axf", ".bin", ".hex", ".uf2", ".s19", ".o", ".obj", ".a", ".d", ".map", ".lst", ".log", ".pyc", ".vcd", ".sr", ".sal", ".csv",
  // Words and pictures about the firmware are not built into it: writing a README must not put every result out of date.
  ".md", ".markdown", ".rst", ".adoc", ".txt", ".pdf", ".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".ico", ".html", ".htm", ".docx"]);
const SKIP_NAMES = /^(?:readme|license|licence|changelog|copying|authors|notice)(?:\.|$)|^\.git(?:ignore|attributes|modules)$|^\.ds_store$/i;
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

const file = (dir: string, ...parts: string[]) => path.join(dir, CANVAS_DIR, ...parts);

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

/** Written whole or not at all, so a reader never sees half a file. */
async function writeWhole(target: string, data: string): Promise<void> {
  const tmp = `${target}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    await writeFile(tmp, data);
    await rename(tmp, target);
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
}

export async function readEvidence(dir: string): Promise<Evidence[]> {
  let raw: string;
  try { raw = await readFile(file(dir, "evidence.jsonl"), "utf8"); } catch { return []; }
  const out: Evidence[] = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line) as Evidence); } catch { /* a torn line from an interrupted write */ }
  }
  return out;
}

export async function readEvidenceOutput(dir: string, id: string): Promise<string | undefined> {
  if (!/^E\d+$/.test(id)) return undefined;
  try { return await readFile(file(dir, "evidence", `${id}.log`), "utf8"); } catch { return undefined; }
}

/**
 * What the program itself printed in a run, where the bench kept it apart from its own report. A requirement's
 * output pattern is matched against this: the report quotes the checks ("FAIL lines matching /hello/"), and a
 * pattern must not pass on that echo.
 */
export async function readProgramOutput(dir: string, id: string): Promise<string | undefined> {
  if (!/^E\d+$/.test(id)) return undefined;
  try { return await readFile(file(dir, "evidence", `${id}.out`), "utf8"); } catch { return undefined; }
}

export async function recordEvidence(
  dir: string,
  entry: Omit<Evidence, "id" | "at" | "fingerprint"> & { fingerprint?: string },
  output: string,
  /** What the program itself printed, kept apart from the bench's report (see readProgramOutput). */
  own?: string,
): Promise<Evidence> {
  // A step that ran a while should pass the fingerprint taken when it started (the sources it really used).
  const print = entry.fingerprint ?? (await fingerprint(dir));
  return canvasLock(dir, async () => {
    await mkdir(file(dir, "evidence"), { recursive: true });
    const existing = await readEvidence(dir);
    const next = existing.reduce((n, e) => Math.max(n, Number(e.id.slice(1)) || 0), 0) + 1;
    const evidence: Evidence = { ...entry, id: `E${next}`, at: new Date().toISOString(), fingerprint: print };
    // The start of a long output says what ran and the end says how it ended; the middle is what is dropped.
    const kept = output.length > MAX_LOG_BYTES ? `${output.slice(0, 16 * 1024)}\n… (${output.length - MAX_LOG_BYTES} characters left out) …\n${output.slice(-(MAX_LOG_BYTES - 16 * 1024))}` : output;
    await writeFile(file(dir, "evidence", `${evidence.id}.log`), kept);
    if (own !== undefined) await writeFile(file(dir, "evidence", `${evidence.id}.out`), own.length > MAX_LOG_BYTES ? own.slice(-MAX_LOG_BYTES) : own);
    await appendFile(file(dir, "evidence.jsonl"), JSON.stringify(evidence) + "\n");
    return evidence;
  });
}

export async function readRequirements(dir: string): Promise<Requirement[]> {
  try {
    const parsed = JSON.parse(await readFile(file(dir, "requirements.json"), "utf8"));
    return Array.isArray(parsed.requirements) ? parsed.requirements : [];
  } catch {
    return [];
  }
}

async function writeRequirements(dir: string, requirements: Requirement[]) {
  await mkdir(file(dir), { recursive: true });
  await writeWhole(file(dir, "requirements.json"), JSON.stringify({ version: 1, requirements }, null, 2) + "\n");
}

export async function readRequest(dir: string): Promise<RequestRecord | undefined> {
  try {
    const r = JSON.parse(await readFile(file(dir, "request.json"), "utf8")) as RequestRecord;
    return typeof r.request === "string" && r.request.trim() ? { request: r.request, answers: Array.isArray(r.answers) ? r.answers : [], stated: Array.isArray(r.stated) ? r.stated : [], ...(Array.isArray(r.values) && r.values.length ? { values: r.values } : {}), at: String(r.at ?? "") } : undefined;
  } catch {
    return undefined;
  }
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
  await mkdir(file(dir), { recursive: true });
  await canvasLock(dir, () => writeWhole(file(dir, "request.json"), JSON.stringify(record, null, 2) + "\n"));
  return record;
}

/** Whether two records ask for the same thing: the words, the answers, the statements and the values. */
export function sameRequest(a: RequestRecord | undefined, b: RequestRecord | undefined): boolean {
  const key = (r: RequestRecord | undefined) => (r ? JSON.stringify([r.request, r.answers, r.stated, r.values ?? []]) : "");
  return key(a) === key(b);
}

const METHODS: Method[] = [...STAGE_ORDER, "trace", "manual"];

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
export async function replaceRequirements(dir: string, inputs: { title: string; statement: string; method: Method; expect?: string; from?: string }[], keepResults = true): Promise<Requirement[]> {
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
    return { id: `R${i + 1}`, title, statement, method: input.method, expect, from, links: same?.links ?? [], createdAt: same?.createdAt ?? new Date().toISOString() };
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
 *   No pattern overrules what a person saw.
 * - A verdict a rule worked out from a run's own figures (`byCheck`, set only by Deployable's own code, never from a
 *   tool argument an agent fills) stands as it is.
 * - With an `expect` pattern the verdict is decided here by matching the captured output, not by whoever asks.
 * - Otherwise the caller's verdict is a judgement. A pass is refused on a failed step, and on a requirement a rule
 *   found failing for the same code: a judgement does not overrule a measurement.
 */
export async function linkEvidence(
  dir: string,
  input: { requirement: string; evidence?: string; verdict?: "pass" | "fail"; note?: string; actor: Actor; byCheck?: boolean; checks?: { text: string; pass: boolean }[] },
): Promise<{ requirement: Requirement; link: Link; evidence: Evidence }> {
  return canvasLock(dir, async () => {
  const all = await readRequirements(dir);
  const req = all.find((r) => r.id === input.requirement);
  if (!req) throw new Error(`No requirement ${input.requirement}.`);
  const ledger = await readEvidence(dir);
  const at = new Date().toISOString();
  let link: Link;
  let evidence: Evidence | undefined;

  if (input.actor === "user" && !input.byCheck) {
    if (!input.verdict) throw new Error(`Give the person's verdict on ${req.id}: pass or fail, as they said it.`);
    evidence = input.evidence ? ledger.find((e) => e.id === input.evidence) : onTheBoard(ledger);
    if (!evidence) throw new Error(input.evidence ? `No evidence ${input.evidence}.` : "Nothing has been built or run for this project yet, so there is no firmware the person can have tried. Run verify first, then give them the file.");
    if (input.verdict === "pass" && !evidence.ok) throw new Error(`${evidence.id} is a failed ${STEP_NAME[evidence.kind]}, so it is not firmware that can have worked on the board. Link the person's word to the build they flashed.`);
    link = { evidence: evidence.id, verdict: input.verdict, by: "user", note: input.note?.slice(0, 500), at };
    req.links.push(link);
    await writeRequirements(dir, all);
    return { requirement: req, link, evidence };
  }

  evidence = input.evidence
    ? ledger.find((e) => e.id === input.evidence)
    : ledger.findLast((e) => req.method === "manual" || e.kind === req.method);
  if (!evidence) {
    throw new Error(input.evidence ? `No evidence ${input.evidence}.` : `No ${req.method} evidence has been recorded yet. Run that step first.`);
  }

  // A reading of the real board that received nothing says nothing about the firmware: the port may be wrong,
  // or the board was not reset. That is recorded as inconclusive, never as a pass and not as a failure.
  const silentBoard = evidence.kind === "serial" && evidence.ok && evidence.detail.bytes === 0;
  // A rule's failure on these very sources stands until the code (or the check) changes and the run is made again.
  const ruledFail = req.links.findLast((l) => l.by === "check" && l.verdict === "fail" && ledger.find((e) => e.id === l.evidence)?.fingerprint === evidence!.fingerprint);
  const judged = (verdict: "pass" | "fail"): Link => {
    if (verdict === "pass" && !evidence!.ok) throw new Error(`${evidence!.id} is a failed ${STEP_NAME[evidence!.kind]}; it cannot be recorded as passing ${req.id}.`);
    if (verdict === "pass" && ruledFail) throw new Error(`${req.id} failed its check in ${ruledFail.evidence} on this same code${ruledFail.note ? ` (${ruledFail.note.slice(0, 200)})` : ""}. A judgement does not overrule a measurement: fix the code, or the check if it asked for the wrong figure, and run verify again.`);
    return { evidence: evidence!.id, verdict, by: input.actor, note: input.note?.slice(0, 500), at };
  };

  if (req.method === "trace") {
    // Decided from the register values a trace reports, by whoever holds the claims and the trace; never a pass on
    // a trace that did not run. Only Deployable's own checks are recorded as decided by rule.
    if (!input.verdict) throw new Error(`${req.id} is decided by the register trace: give the verdict worked out from the trace's values.`);
    if (evidence.kind !== "trace") throw new Error(`${evidence.id} is a ${STEP_NAME[evidence.kind]}, not a register trace. Run trace with report naming the fields ${req.id} is about, and link that.`);
    link = input.byCheck
      ? (input.verdict === "pass" && !evidence.ok ? judged("pass") : { evidence: evidence.id, verdict: input.verdict, by: "check", note: input.note?.slice(0, 500), at })
      : judged(input.verdict);
  } else if (input.byCheck && input.verdict && evidence.kind !== "serial") {
    // A verdict worked out by a rule from this run's own figures (a timing, a count) stands as it is: the
    // requirement's output pattern is for runs that have no such check, and the figures decide more than it can.
    link = { evidence: evidence.id, verdict: input.verdict, by: "check", note: input.note?.slice(0, 500), ...(input.checks?.length ? { checks: input.checks.slice(0, 30).map((c) => ({ text: c.text.slice(0, 300), pass: c.pass })) } : {}), at };
  } else if (req.expect && silentBoard) {
    link = { evidence: evidence.id, verdict: "inconclusive", by: "check", at, note: input.note ?? "Nothing was received from the board, so the output could not be checked. Check the port and press RESET while reading." };
  } else if (req.expect) {
    const output = (await readProgramOutput(dir, evidence.id)) ?? (await readEvidenceOutput(dir, evidence.id)) ?? "";
    // Case does not decide a requirement: "Heartbeat 1" meets /^heartbeat \d+/. A model fix for a capital letter wastes a run.
    const matched = new RegExp(req.expect, "mi").test(output);
    // A unit-test run fails as a whole when any one test fails. A requirement whose own test printed PASS is not
    // failed by another requirement's test: it passes unless its own FAIL line is there, or the test program that
    // printed its PASS hit a fault the checks caught, did not finish, or did not compile.
    const ownPass = !evidence.ok && matched && evidence.kind === "test" && testPassedOnItsOwn(output, req.expect);
    link = {
      evidence: evidence.id,
      verdict: matched && (evidence.ok || ownPass) ? "pass" : "fail",
      by: "check",
      at,
      note: input.note ?? (matched ? (evidence.ok || ownPass ? undefined : "Output matched, but the step itself failed.") : `Output did not match /${req.expect}/`),
    };
  } else if (!input.verdict && req.method !== "manual") {
    // That a run ran says nothing about what a requirement asks of it: only a build, an analysis or a test run
    // decides by succeeding.
    if (RAN_ONLY.has(evidence.kind)) throw new Error(`${evidence.id} is ${STEP_NAME[evidence.kind] === "emulated run" ? "a run" : `a ${STEP_NAME[evidence.kind]}`}: that it ran says nothing about whether ${req.id} holds. Decide it with a check (verify with a check naming ${req.id}), or give a verdict with a note of what in the output shows it.`);
    link = {
      evidence: evidence.id,
      verdict: evidence.ok ? "pass" : "fail",
      by: "check",
      at,
      note: input.note ?? `The ${STEP_NAME[evidence.kind]} itself ${evidence.ok ? "succeeded" : "failed"}; no output pattern was given.`,
    };
  } else {
    if (!input.verdict) throw new Error(`${req.id} is checked by hand, so a verdict (pass or fail) is required.`);
    link = judged(input.verdict);
  }
  req.links.push(link);
  await writeRequirements(dir, all);
  return { requirement: req, link, evidence };
  });
}

/**
 * A requirement's status from its results on the current sources. The latest word from the real board (a person,
 * or a capture from it) and the latest from anything else are both kept: a failure on either is a failure, so a
 * later simulated pass does not hide what a person saw fail on the board with the same code.
 */
export function viewRequirement(req: Requirement, ledger: Map<string, Evidence>, current: string): RequirementView {
  const linked = req.links.flatMap((l) => { const e = ledger.get(l.evidence); return e ? [{ l, e }] : []; });
  if (!linked.length) return { ...req, status: "open" };
  // A person's verdict was made on the real board, whatever evidence it is linked to.
  const levelOf = (x: { l: Link; e: Evidence }): EvidenceLevel => (x.l.by === "user" ? "hardware" : x.e.level);
  const now = linked.filter((x) => x.e.fingerprint === current);
  if (!now.length) {
    const last = linked.at(-1)!;
    return { ...req, status: "stale", level: levelOf(last), decided: last.l };
  }
  const board = now.filter((x) => levelOf(x) === "hardware").at(-1);
  const other = now.filter((x) => levelOf(x) !== "hardware").at(-1);
  const pick = [board, other].find((x) => x?.l.verdict === "fail") ?? [board, other].find((x) => x?.l.verdict === "pass") ?? now.at(-1)!;
  const status: RequirementStatus = pick.l.verdict === "pass" ? "verified" : pick.l.verdict === "fail" ? "failing" : "inconclusive";
  return { ...req, status, level: levelOf(pick), decided: pick.l };
}

export async function canvasState(dir: string): Promise<CanvasState> {
  const [current, requirements, evidence] = await Promise.all([fingerprint(dir), readRequirements(dir), readEvidence(dir)]);
  const ledger = new Map(evidence.map((e) => [e.id, e]));
  const views = requirements.map((r) => viewRequirement(r, ledger, current));
  const stages: StageView[] = STAGE_ORDER.map((kind) => {
    const latest = evidence.findLast((e) => e.kind === kind);
    if (!latest) return { kind, state: "idle" };
    return { kind, evidence: latest, state: latest.fingerprint !== current ? "stale" : latest.ok ? "passed" : "failed" };
  });
  const counts: Record<RequirementStatus, number> = { open: 0, verified: 0, failing: 0, inconclusive: 0, stale: 0 };
  for (const v of views) counts[v.status]++;
  return { fingerprint: current, requirements: views, stages, evidence, counts };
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
    `**${state.counts.verified} verified**, ${state.counts.failing} failing, ${state.counts.inconclusive} inconclusive, ${state.counts.stale} out of date, ${state.counts.open} not yet verified, of ${state.requirements.length} requirements.`,
    "",
    "A requirement is *verified* only when its latest evidence passed and was produced from exactly these sources. *Out of date* means the sources changed afterwards.",
    "",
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
        `| ${r.id} | ${cell(r.title)} | ${r.status === "stale" ? "out of date" : r.status === "open" ? "not verified" : r.status} | ${ev ? `${ev.id} (${STEP_NAME[ev.kind]})` : "—"} | ${ev ? (last?.by === "user" ? "seen by the person on the board" : LEVEL_TEXT[ev.level]) : "—"} | ${last ? (last.by === "check" ? "automatic check" : last.by === "user" ? "the person" : "agent judgement") : "—"} |`,
      );
    }
    lines.push("");
    for (const r of state.requirements) {
      lines.push(`### ${r.id} — ${r.title}`, "", r.statement || "_No statement._", "", `Method: ${r.method}${r.expect ? (r.method === "trace" ? ` · the traced image must leave \`${r.expect}\`` : ` · output must match \`/${r.expect}/\``) : ""}`, "");
      if (r.links.length === 0) lines.push("_No evidence linked._", "");
      for (const l of r.links) {
        const ev = ledger.get(l.evidence);
        lines.push(`- ${l.at} — **${l.verdict}** by ${l.by === "check" ? "automatic check" : l.by} on ${l.evidence}${ev ? ` (${STEP_NAME[ev.kind]}, ${LEVEL_TEXT[ev.level]}, fingerprint \`${ev.fingerprint}\`)` : ""}${l.note ? ` — ${l.note}` : ""}`);
      }
      lines.push("");
    }
  }
  lines.push("## Evidence ledger", "");
  if (state.evidence.length === 0) lines.push("_Nothing has been run yet._", "");
  else {
    lines.push("| ID | When | Step | Where | Result | Current | Summary |", "|---|---|---|---|---|---|---|");
    for (const e of state.evidence) {
      lines.push(`| ${e.id} | ${e.at} | ${STEP_NAME[e.kind]} | ${LEVEL_TEXT[e.level]} | ${e.ok ? "passed" : "failed"} | ${e.fingerprint === state.fingerprint ? "yes" : "no"} | ${cell(e.summary)} |`);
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
    "- Evidence output is kept in `.deployable/evidence/`.",
    "",
  );
  const markdown = lines.join("\n");
  const out = file(dir, "report.md");
  await mkdir(file(dir), { recursive: true });
  await writeFile(out, markdown);
  return { path: out, markdown };
}
