import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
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
  answers: { question: string; answer: string }[];
  /** STATED lines: `S1 | "exact words" | figure-or-context`. */
  stated: string[];
  at: string;
}

export type RequirementStatus = "open" | "verified" | "failing" | "inconclusive" | "stale";

export interface RequirementView extends Requirement {
  status: RequirementStatus;
  /** Level of the evidence behind a `verified` status. */
  level?: EvidenceLevel;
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
const SKIP_EXT = new Set([".elf", ".axf", ".bin", ".hex", ".uf2", ".s19", ".o", ".obj", ".a", ".d", ".map", ".lst", ".log", ".pyc", ".vcd", ".sr", ".sal", ".csv"]);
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
      } else if (item.isFile() && !SKIP_EXT.has(path.extname(item.name).toLowerCase())) {
        if (entries.length >= MAX_FILES) return;
        const s = await stat(full);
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

export async function recordEvidence(
  dir: string,
  entry: Omit<Evidence, "id" | "at" | "fingerprint"> & { fingerprint?: string },
  output: string,
): Promise<Evidence> {
  await mkdir(file(dir, "evidence"), { recursive: true });
  const existing = await readEvidence(dir);
  const next = existing.reduce((n, e) => Math.max(n, Number(e.id.slice(1)) || 0), 0) + 1;
  const evidence: Evidence = { ...entry, id: `E${next}`, at: new Date().toISOString(), fingerprint: entry.fingerprint ?? (await fingerprint(dir)) };
  await writeFile(file(dir, "evidence", `${evidence.id}.log`), output.length > MAX_LOG_BYTES ? output.slice(-MAX_LOG_BYTES) : output);
  await appendFile(file(dir, "evidence.jsonl"), JSON.stringify(evidence) + "\n");
  return evidence;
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
  await writeFile(file(dir, "requirements.json"), JSON.stringify({ version: 1, requirements }, null, 2) + "\n");
}

export async function readRequest(dir: string): Promise<RequestRecord | undefined> {
  try {
    const r = JSON.parse(await readFile(file(dir, "request.json"), "utf8")) as RequestRecord;
    return typeof r.request === "string" && r.request.trim() ? { request: r.request, answers: Array.isArray(r.answers) ? r.answers : [], stated: Array.isArray(r.stated) ? r.stated : [], at: String(r.at ?? "") } : undefined;
  } catch {
    return undefined;
  }
}

export async function writeRequest(dir: string, input: { request: string; answers?: { question: string; answer: string }[]; stated?: string[] }): Promise<RequestRecord> {
  const request = input.request.trim();
  if (!request) throw new Error("The request is empty. Pass the person's own words.");
  const record: RequestRecord = {
    request: request.slice(0, 8000),
    answers: (input.answers ?? []).map((a) => ({ question: a.question.trim().slice(0, 600), answer: a.answer.trim().slice(0, 600) })).filter((a) => a.answer),
    stated: (input.stated ?? []).map((s) => s.trim().slice(0, 600)).filter(Boolean),
    at: new Date().toISOString(),
  };
  await mkdir(file(dir), { recursive: true });
  await writeFile(file(dir, "request.json"), JSON.stringify(record, null, 2) + "\n");
  return record;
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
}

/**
 * Sets the whole requirement list at once, numbered R1… in order. A requirement that is word for word one of the
 * old list keeps its results; any other starts with none.
 */
export async function replaceRequirements(dir: string, inputs: { title: string; statement: string; method: Method; expect?: string; from?: string }[]): Promise<Requirement[]> {
  const old = await readRequirements(dir);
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
}

export async function removeRequirement(dir: string, id: string): Promise<void> {
  const all = await readRequirements(dir);
  if (!all.some((r) => r.id === id)) throw new Error(`No requirement ${id}.`);
  await writeRequirements(dir, all.filter((r) => r.id !== id));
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

/**
 * Attaches evidence to a requirement. When the requirement has an `expect` pattern the
 * verdict is decided here, by matching the captured output — not by whoever asks.
 * Without a pattern the caller's verdict is recorded as a judgement, and a pass is
 * refused when the evidence itself failed.
 */
export async function linkEvidence(
  dir: string,
  input: { requirement: string; evidence?: string; verdict?: "pass" | "fail"; note?: string; actor: Actor; byCheck?: boolean; checks?: { text: string; pass: boolean }[] },
): Promise<{ requirement: Requirement; link: Link; evidence: Evidence }> {
  const all = await readRequirements(dir);
  const req = all.find((r) => r.id === input.requirement);
  if (!req) throw new Error(`No requirement ${input.requirement}.`);
  const ledger = await readEvidence(dir);
  const evidence = input.evidence
    ? ledger.find((e) => e.id === input.evidence)
    : ledger.findLast((e) => req.method === "manual" || e.kind === req.method);
  if (!evidence) {
    throw new Error(input.evidence ? `No evidence ${input.evidence}.` : `No ${req.method} evidence has been recorded yet. Run that step first.`);
  }

  let link: Link;
  const at = new Date().toISOString();
  // A reading of the real board that received nothing says nothing about the firmware: the port may be wrong,
  // or the board was not reset. That is recorded as inconclusive, never as a pass and not as a failure.
  const silentBoard = evidence.kind === "serial" && evidence.ok && evidence.detail.bytes === 0;
  if (req.method === "trace") {
    // Decided from the register values a trace reports, by whoever holds the claims and the trace: only a verdict
    // worked out that way is recorded, never a judgement, and never a pass on a trace that did not run.
    if (!input.verdict || !input.byCheck) throw new Error(`${req.id} is decided by the register trace: record the verdict worked out from the trace's values (computed), not a judgement.`);
    if (input.verdict === "pass" && !evidence.ok) throw new Error(`${evidence.id} is a trace that did not run; it cannot be recorded as passing ${req.id}.`);
    link = { evidence: evidence.id, verdict: input.verdict, by: "check", note: input.note?.slice(0, 500), at };
  } else if (input.byCheck && input.verdict && evidence.kind !== "serial") {
    // A verdict worked out by a rule from this run's own figures (a timing, a count) stands as it is: the
    // requirement's output pattern is for runs that have no such check, and the figures decide more than it can.
    link = { evidence: evidence.id, verdict: input.verdict, by: "check", note: input.note?.slice(0, 500), ...(input.checks?.length ? { checks: input.checks.slice(0, 30).map((c) => ({ text: c.text.slice(0, 300), pass: c.pass })) } : {}), at };
  } else if (req.expect && silentBoard) {
    link = { evidence: evidence.id, verdict: "inconclusive", by: "check", at, note: input.note ?? "Nothing was received from the board, so the output could not be checked. Check the port and press RESET while reading." };
  } else if (req.expect) {
    const output = (await readEvidenceOutput(dir, evidence.id)) ?? "";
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
    link = {
      evidence: evidence.id,
      verdict: evidence.ok ? "pass" : "fail",
      by: "check",
      at,
      note: input.note ?? `The ${STEP_NAME[evidence.kind]} itself ${evidence.ok ? "succeeded" : "failed"}; no output pattern was given.`,
    };
  } else {
    if (!input.verdict) throw new Error(`${req.id} is checked by hand, so a verdict (pass or fail) is required.`);
    if (input.verdict === "pass" && !evidence.ok) throw new Error(`${evidence.id} is a failed ${evidence.kind}; it cannot be recorded as passing ${req.id}.`);
    link = { evidence: evidence.id, verdict: input.verdict, by: input.byCheck ? "check" : input.actor, note: input.note?.slice(0, 500), at };
  }
  req.links.push(link);
  await writeRequirements(dir, all);
  return { requirement: req, link, evidence };
}

export function viewRequirement(req: Requirement, ledger: Map<string, Evidence>, current: string): RequirementView {
  const last = req.links.at(-1);
  const evidence = last ? ledger.get(last.evidence) : undefined;
  if (!last || !evidence) return { ...req, status: "open" };
  // A person's verdict on a hand check was made on the real board, whatever evidence it is linked to.
  const level = req.method === "manual" && last.by === "user" ? "hardware" : evidence.level;
  if (evidence.fingerprint !== current) return { ...req, status: "stale", level };
  return { ...req, status: last.verdict === "pass" ? "verified" : last.verdict === "inconclusive" ? "inconclusive" : "failing", level };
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
      const last = r.links.at(-1);
      const ev = last ? ledger.get(last.evidence) : undefined;
      lines.push(
        `| ${r.id} | ${cell(r.title)} | ${r.status === "stale" ? "out of date" : r.status === "open" ? "not verified" : r.status} | ${ev ? `${ev.id} (${STEP_NAME[ev.kind]})` : "—"} | ${ev ? LEVEL_TEXT[ev.level] : "—"} | ${last ? (last.by === "check" ? "automatic check" : `${last.by} judgement`) : "—"} |`,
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
