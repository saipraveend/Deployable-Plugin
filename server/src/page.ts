/**
 * The workbench: one self-contained page per project. At the top, what was found (how many requirements passed)
 * and the stages of the work; then the bench, drawn as a development board whose lamps, buttons and dials play the
 * recorded run back beside a logic-analyser timeline and the serial console; then the requirements (each with the
 * person's words it comes from and what showed it), the code, and the log of every build and run.
 *
 * It is written from the record alone, after `plan` and after every `verify`, so whoever has it open sees the same
 * page fill in. Nothing on it is a model's judgement unless it says so. It is one complete HTML document that loads
 * nothing it needs from elsewhere (fonts are optional), so it shows the same as a file in a browser and as an
 * artifact beside the chat in Claude, where an agent publishes it as it is.
 */
import { readFile, readdir, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CANVAS_DIR, STEP_NAME, canvasState, readEvidenceOutput, readRequest, type Evidence, type EvidenceLevel, type Link, type RequestRecord, type RequirementStatus, type RequirementView } from "./canvas.js";
import { parseStated, refsOf, type Stated } from "./rules.js";
import { readTarget } from "./target.js";
import type { BoardPins, CheckResult, SignalRun } from "./signals.js";
import { lineText } from "./signals.js";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const WHERE: Record<EvidenceLevel, string> = { host: "on the build computer", simulated: "in a simulated run, not on hardware", traced: "in a traced run of the image, not on hardware", hardware: "on real hardware" };
const STATUS: Record<RequirementStatus, [string, string]> = { verified: ["Passed", "ok"], failing: ["Failed", "bad"], inconclusive: ["Not decided", "todo"], stale: ["Out of date", "todo"], open: ["Not shown", "idle"] };

/**
 * Command output as the page shows it: the project's folder written as "." and the home folder as "~". A page is
 * published and may be shared, and a full path names the person's account (/Users/<name>/…).
 */
export function tidyPaths(text: string, dir: string, home = os.homedir()): string {
  let out = text;
  for (const d of [...new Set([path.resolve(dir), dir])].filter((d) => d.length > 1)) out = out.split(d).join(".");
  if (home && home.length > 1) out = out.split(home).join("~");
  return out;
}

export interface SavedSignals { evidence: string; run: SignalRun; board?: BoardPins; checks: CheckResult[] }

export async function readSignals(dir: string): Promise<SavedSignals | undefined> {
  try { return JSON.parse(await readFile(path.join(dir, CANVAS_DIR, "signals.json"), "utf8")) as SavedSignals; } catch { return undefined; }
}
export async function writeSignals(dir: string, s: SavedSignals): Promise<void> {
  await mkdir(path.join(dir, CANVAS_DIR), { recursive: true });
  await writeFile(path.join(dir, CANVAS_DIR, "signals.json"), JSON.stringify({ ...s, run: slimRun(s.run) }) + "\n");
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
  const total = Math.max(1, run.seconds * 1000);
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

// ── The run, as the page plays it ───────────────────────────────────────────────────────────────────────────────

/**
 * One row of the bench. A pin is its level at the start and the times it changed (levels alternate). A pin that
 * changes so often that its every edge would not fit (a fast blink, software PWM) is kept as the share of each
 * slice of the run it spent high: drawn as a band, and played back as a lamp at that brightness, as an eye sees it.
 * PWM outputs and analogue inputs are steps of [ms, value]. The record keeps everything; this is for showing.
 */
export interface Series { n: string; k: "led" | "pwm" | "btn" | "ain"; c?: string; v0?: number; t?: number[]; w?: number; b?: number[]; p?: [number, number][] }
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
  const total = Math.max(1, seconds * 1000);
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

/** The run as the page needs it: outputs, inputs, printed lines. Small enough to read before it is published. */
export function benchData(s: SavedSignals, words: string): { s: number; x: Series[]; l: [number, string][]; untimed: number } {
  const run = s.run;
  const colour = (name: string, i: number): string => {
    const label = s.board?.pins.find((p) => p.name === name)?.label?.toLowerCase() ?? "";
    const n = reEsc(name.toLowerCase());
    const names = Object.keys(COLOURS).join("|");
    const near = new RegExp(`\\b(${names})\\b[^.;]{0,30}\\b${n}\\b|\\b${n}\\b[^.;]{0,30}?\\b(${names})\\b`).exec(words);
    const c = near?.[1] ?? near?.[2] ?? Object.keys(COLOURS).find((k) => label.includes(k)) ?? ["red", "green", "yellow", "blue"][i % 4]!;
    return COLOURS[c]!;
  };
  const x: Series[] = [];
  const outs = [...new Set(run.pins.map((p) => p.name))];
  outs.slice(0, 8).forEach((n, i) => x.push({ n, k: "led", c: colour(n, i), ...binary(run.pins.filter((p) => p.name === n), run.seconds) }));
  for (const [i, n] of [...new Set((run.pwm ?? []).map((p) => p.name))].slice(0, 4).entries()) {
    const own = (run.pwm ?? []).filter((p) => p.name === n).map((p) => [Math.round(p.ms * 10) / 10, p.periodUs ? Math.round((1000 * p.pulseUs) / p.periodUs) / 10 : 0] as [number, number]);
    x.push({ n, k: "pwm", c: colour(n, outs.length + i), p: steps(own.filter((e, j) => j === 0 || e[1] !== own[j - 1]![1]), 240) });
  }
  // A button is shown when the run pressed it; its resting level, set at the start, says nothing.
  const pressed = [...new Set(run.inputs.filter((p) => p.ms > 1).map((p) => p.name))].slice(0, 4);
  for (const n of pressed) x.push({ n, k: "btn", ...binary(run.inputs.filter((p) => p.name === n), run.seconds) });
  for (const n of [...new Set((run.analog ?? []).map((a) => a.name))].slice(0, 2)) x.push({ n, k: "ain", p: steps((run.analog ?? []).filter((a) => a.name === n).map((a) => [a.ms, a.mv] as [number, number]), 120) });
  const timed = run.lines.filter((l) => l.ms !== undefined);
  return { s: run.seconds, x, l: timed.slice(0, 200).map((l) => [l.ms!, lineText(l).slice(0, 160)]), untimed: run.lines.length - timed.length };
}

// ── The code ────────────────────────────────────────────────────────────────────────────────────────────────────

const CODE_EXT = new Set([".c", ".h", ".cpp", ".hpp", ".cc", ".conf", ".overlay", ".dts", ".dtsi", ".txt", ".ini", ".s", ".ld", ".yml", ".yaml"]);
const CODE_NAMES = /^(CMakeLists\.txt|prj\.conf|Kconfig.*|Makefile|platformio\.ini|app\.overlay|.*\.(c|h|cpp|hpp|cc|conf|overlay|dtsi?|s|ld))$/i;

/** The firmware's own files, main first, within a size the page can carry. */
async function sources(dir: string): Promise<{ rel: string; text: string }[]> {
  const found: string[] = [];
  const walk = async (rel: string, depth: number) => {
    let items;
    try { items = await readdir(path.join(dir, rel), { withFileTypes: true }); } catch { return; }
    for (const it of items.sort((a, b) => a.name.localeCompare(b.name))) {
      const r = rel ? `${rel}/${it.name}` : it.name;
      if (it.isDirectory() && depth < 3 && !it.name.startsWith(".") && !/^(build|out|dist|node_modules|twister-out)$/.test(it.name)) await walk(r, depth + 1);
      else if (it.isFile() && CODE_NAMES.test(it.name) && CODE_EXT.has(path.extname(it.name).toLowerCase())) found.push(r);
    }
  };
  await walk("", 0);
  const rank = (r: string) => (/(^|\/)main\.(c|cpp|cc)$/.test(r) ? 0 : /^src\//.test(r) ? 1 : /^include\//.test(r) ? 2 : r === "prj.conf" ? 3 : r === "CMakeLists.txt" ? 4 : 5);
  const out: { rel: string; text: string }[] = [];
  let budget = 30_000;
  for (const rel of found.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).slice(0, 10)) {
    if (budget <= 0) break;
    let text: string;
    try { text = await readFile(path.join(dir, rel), "utf8"); } catch { continue; }
    if (text.includes("\0")) continue;
    const cap = Math.min(12_000, budget);
    const shown = text.length > cap ? `${text.slice(0, cap)}\n… (the file goes on)` : text;
    budget -= shown.length;
    out.push({ rel, text: shown.replace(/\s+$/, "") });
  }
  return out;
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

function howShown(r: RequirementView, last: Link | undefined, ev: Evidence | undefined): string {
  if (!last || !ev) return r.method === "manual" ? "Only you can check this, at the board. Tell Claude what you see." : "No run has shown this yet.";
  if (last.by === "user") return `You checked this at the board: ${last.verdict === "pass" ? "it works" : last.verdict === "fail" ? "it does not work" : "it could not be told"}${last.note ? ` (“${last.note}”)` : ""}.`;
  const by = last.by === "check" ? "Decided by a rule from the run's own figures" : "Decided by the agent's judgement, not by a rule";
  const step = STEP_NAME[ev.kind];
  const what = ev.kind === "simulate" && ev.level === "simulated" ? "a simulated run on pretend pins, not on hardware" : `${/^[aeiou]/i.test(step) ? "an" : "a"} ${step} ${WHERE[ev.level]}`;
  return `Shown by ${ev.id}, ${what}. ${by}.${r.status === "stale" ? " The code has changed since, so it needs running again." : ""}`;
}

// ── The page ────────────────────────────────────────────────────────────────────────────────────────────────────

export async function writeResultPage(dir: string, projectName: string, checked: boolean): Promise<{ path: string; summary: string; title: string; bytes: number }> {
  const [state, request, saved, target, files] = await Promise.all([canvasState(dir), readRequest(dir), readSignals(dir), readTarget(dir), sources(dir)]);
  const ledger = new Map(state.evidence.map((e) => [e.id, e]));
  const reqs = state.requirements;
  const total = reqs.length;
  const { verified: passed, failing: failed, stale, open, inconclusive } = state.counts;
  const lastOf = (r: RequirementView) => r.decided ?? r.links.at(-1);
  const seen = reqs.filter((r) => r.status === "verified" && lastOf(r)?.by === "user").length;
  const recorded = reqs.filter((r) => r.status === "verified" && r.level === "hardware" && lastOf(r)?.by !== "user").length;
  const onHardware = reqs.filter((r) => r.status === "verified" && r.level === "hardware").length;
  // A quote inside the quoted words is often written escaped (\"pressed\"): the person wrote it plain.
  const stated = (request ? parseStated(request.stated.map((x) => (/^STATED\s*:/i.test(x) ? x : `STATED: ${x}`)).join("\n")) : []).map((x) => ({ ...x, quote: x.quote.replace(/\\(["'])/g, "$1") }));
  const run = saved ? ledger.get(saved.evidence) : undefined;
  const mainFile = files.find((f) => /(^|\/)main\.(c|cpp|cc)$/.test(f.rel));
  const manualOpen = reqs.filter((r) => r.method === "manual" && r.status !== "verified" && r.status !== "failing");

  // ── The stages. The last two belong to a real board: shown once one is named or built for. ──
  const boardBuilds = state.evidence.filter((e) => e.kind === "build" && typeof e.detail.board === "string" && !/^native_/.test(String(e.detail.board)));
  const boardBuild = boardBuilds.at(-1);
  const boardName = boardBuild ? String(boardBuild.detail.board) : target.board;
  const buildFresh = boardBuild?.ok && boardBuild.fingerprint === state.fingerprint;
  type Stage = { name: string; state: "done" | "now" | "bad" | "wait"; note: string };
  const stages: Stage[] = [
    { name: "Request", state: request ? "done" : "now", note: request ? (request.answers.length ? `with ${plural(request.answers.length, "answer")}` : "in your words") : "not recorded" },
    { name: "Requirements", state: !total ? (request ? "now" : "wait") : checked ? "done" : "now", note: !total ? "none yet" : checked ? `${total}, held to your words` : `${total}, not yet checked` },
    { name: "Code", state: mainFile ? "done" : total && checked ? "now" : "wait", note: mainFile ? `${plural(mainFile.text.split("\n").length, "line")} in ${mainFile.rel}` : "not written" },
    { name: "Run", state: saved ? (failed ? "bad" : stale && !passed ? "now" : "done") : mainFile ? "now" : "wait", note: saved ? (failed ? `${failed} failing` : run?.level === "hardware" ? "recorded on the board" : `${saved.run.seconds} s on pretend pins`) : "not run" },
  ];
  if (boardName) {
    stages.push({ name: "Board build", state: !boardBuild ? "wait" : !boardBuild.ok ? "bad" : buildFresh ? "done" : "now", note: !boardBuild ? `${boardName}, after the run` : !boardBuild.ok ? `${boardName}: failed` : buildFresh ? `${boardName}, file ready` : `${boardName}, out of date` });
    stages.push({ name: "On your board", state: onHardware ? "done" : buildFresh ? "now" : "wait", note: recorded ? `${recorded} shown by a recording` : seen ? `${seen} seen by you` : buildFresh ? "copy the file on, then say what you see" : "after the build" });
  }

  const ran = Boolean(saved) || reqs.some((r) => r.links.length);
  const headline = !request ? "Waiting for a request"
    : !total ? "Request recorded"
    : !ran ? (checked ? `${plural(total, "requirement")} ready for your approval` : `${plural(total, "requirement")} not yet checked against your request`)
    : failed ? `${failed} of ${plural(total, "requirement")} failing`
    : `${passed} of ${plural(total, "requirement")} passed`;
  const where = !ran ? (request ? "Nothing has been run yet." : "")
    : onHardware ? `${onHardware} shown on real hardware (${[recorded ? `${recorded} by a recording` : "", seen ? `${seen} seen by you` : ""].filter(Boolean).join(", ")}); the rest in a simulated run.`
    : "Shown in a simulated run on pretend pins, not on real hardware.";
  const extra = [stale ? `${stale} out of date: the code changed after ${stale === 1 ? "it was" : "they were"} shown.` : "", open + inconclusive && ran ? `${open + inconclusive} not shown yet.` : ""].filter(Boolean).join(" ");
  const next = !request ? "" : !total || !checked ? "Claude is drawing up the requirements from your request."
    : !mainFile && !ran ? "Read the requirements below and tell Claude whether they say what you want. The code comes next."
    : !ran ? "Claude is writing the code and will run it next."
    : failed ? "Claude is fixing what failed. This page updates after the next run."
    : stale ? "The code changed after the last run, so it needs running again."
    : manualOpen.length ? `Check ${manualOpen.map((r) => r.id).join(", ")} at the board yourself, and tell Claude what you see.`
    : boardBuild && !boardBuild.ok ? `The build for ${boardName} failed; Claude is looking at why.`
    : buildFresh && !onHardware ? `Copy the firmware file onto ${boardName}, then tell Claude what you see.`
    : !boardName && passed === total ? "Everything asked for was shown in simulation. Name your board to get a firmware file for it."
    : "";
  const summary = `${passed} of ${total} requirements passed${total ? `; ${onHardware} shown on real hardware` : ""}.`;

  // ── The requirements view ──
  const card = (r: RequirementView) => {
    const last = lastOf(r);
    const ev = last ? ledger.get(last.evidence) : undefined;
    const [word, cls] = STATUS[r.status];
    const items = checkItems(last).map((c) => `<li class="${c.pass === true ? "ok" : c.pass === false ? "bad" : ""}">${esc(c.text)}</li>`).join("");
    const src = sourceText(r.from, request, stated);
    return `<article class="req ${cls}"><header><span class="id">${esc(r.id)}</span><h3>${esc(r.title)}</h3><span class="pill ${cls}">${word}</span></header><p>${esc(r.statement)}</p>${src ? `<p class="from">From ${esc(src)}</p>` : `<p class="from none">No words of the request were given as its source.</p>`}${items ? `<ul class="checks">${items}</ul>` : ""}<p class="how">${esc(howShown(r, last, ev))}</p></article>`;
  };
  const asked = request ? `<blockquote>${esc(request.request)}</blockquote>${request.answers.length ? `<dl class="answers">${request.answers.map((a, i) => `<div><dt>A${i + 1}. ${esc(a.question)}</dt><dd>${esc(a.answer)}</dd></div>`).join("")}</dl>` : ""}` : `<p class="quiet">No request has been recorded.</p>`;
  const contexts = stated.filter((s) => s.context);
  // What the image built for the board really wrote to the chip, from the latest register trace: on the page beside
  // the requirements, marked when the code has changed since, and never presented as a run on the board.
  const trace = [...state.evidence].reverse().find((e) => e.kind === "trace" && e.ok);
  const account = trace ? ((await readEvidenceOutput(dir, trace.id)) ?? "").trim() : "";
  const chipLines = account.split("\n").map((l) => l.trim()).filter(Boolean);
  const chipHead = /^ON THE CHIP \((.*)\):?$/.exec(chipLines[0] ?? "");
  const chipView = trace && chipLines.length ? `<h2>On the chip</h2><div class="onchip${trace.fingerprint !== state.fingerprint ? " old" : ""}"><p class="quiet">${esc(((h) => h.charAt(0).toUpperCase() + h.slice(1))(chipHead ? chipHead[1]! : "a register trace of the image built for the board, on a bare processor core; not a run on the board"))} (${esc(trace.id)}).${trace.fingerprint !== state.fingerprint ? " <em>The code has changed since this trace.</em>" : ""}</p><ul>${chipLines.slice(chipHead ? 1 : 0, 14).map((l) => `<li>${esc(l)}</li>`).join("")}</ul></div>` : "";
  const reqView = `<h2>What you asked</h2>${asked}${contexts.length ? `<p class="quiet">Set aside as context, with nothing to build: ${contexts.map((s) => `“${esc(s.quote)}”`).join(", ")}${/[.!?]$/.test(contexts[contexts.length - 1]!.quote.trim()) ? "" : "."}</p>` : ""}<h2>Requirements</h2>${total && !checked ? `<p class="warn">Not yet checked against your request.</p>` : ""}${total ? `<div class="cards">${reqs.map(card).join("")}</div>` : `<p class="quiet">No requirements yet.</p>`}${chipView}`;

  // ── The bench ──
  const words = `${request?.request ?? ""} ${reqs.map((r) => `${r.title} ${r.statement}`).join(" ")}`.toLowerCase();
  const data = saved ? benchData(saved, words) : undefined;
  // Before any run, the board shows the parts the requirements speak of, unlit, so the person sees what is coming.
  const named = [...new Set([...words.matchAll(/\b(led[0-3]|sw[01]|ain[01]|pwm_led[0-3])\b/g)].map((m) => m[1]!))];
  const idle: Series[] = (named.length || !total ? named : ["led0"]).map((n, i) => ({ n, k: /^sw/.test(n) ? "btn" : /^ain/.test(n) ? "ain" : /^pwm/.test(n) ? "pwm" : "led", c: Object.values(COLOURS)[i % 4] }));
  const shown = data?.x ?? idle;
  const part = (x: Series) => `<div class="part ${x.k}" data-n="${esc(x.n)}"${x.c ? ` style="--c:${x.c}"` : ""}><i></i><small>${esc(x.n)}</small><b class="v"></b></div>`;
  const ins = shown.filter((x) => x.k === "btn" || x.k === "ain").map((x) => `<div class="lane">${part(x)}<span class="tr" data-n="${esc(x.n)}"></span></div>`).join("");
  const outs = shown.filter((x) => x.k === "led" || x.k === "pwm").map((x) => `<div class="lane"><span class="tr" data-n="${esc(x.n)}"></span>${part(x)}</div>`).join("");
  const chip = boardBuild?.ok ? boardName! : "your program";
  const results = saved?.checks.length ? `<ul class="checks measured">${saved.checks.map((c) => `<li class="${c.pass ? "ok" : "bad"}">${esc(c.text.replace(/^(PASS|FAIL) /, ""))}</li>`).join("")}</ul>` : "";
  const runNote = run?.kind === "measure" ? esc(run.summary) : saved ? `${saved.run.seconds} s of simulated time on Zephyr's native_sim board. Times are exact to 0.1 ms; nothing electrical is modelled.` : "";
  const bench = `<section class="band pcbband" aria-label="The bench"><div class="bench${data ? "" : " idle"}">
<div class="board"><span class="silk">${esc(run?.level === "hardware" ? "recorded on the real board" : "native_sim · pretend pins")}</span>
<div class="pcb${ins ? "" : " noin"}">${ins ? `<div class="col">${ins}</div>` : ""}<div class="mcu"><div class="chip"><b>${esc(chip)}</b><small>${data ? "simulated" : "waiting for a run"}</small></div></div>${outs ? `<div class="col">${outs}</div>` : `<div class="col"><p class="silk-note">${data ? "This run changed no pin." : "The run plays here once the code is written and verified."}</p></div>`}</div>${data ? "" : `<p class="silk-note">The run plays here once the code is written and verified.</p>`}
${data ? `<div class="term"><div class="termhead"><span>Serial console</span><span>${plural(data.l.length + data.untimed, "line")}${data.untimed ? `, ${data.untimed} without a time` : ""}</span></div><pre id="con" aria-live="off"></pre></div>` : ""}
</div>
${data ? `<div class="scope"><div class="controls"><button type="button" id="play" aria-label="Pause">❚❚</button><input type="range" id="seek" min="0" max="1000" value="0" aria-label="Moment in the run"><span id="clock"></span></div><svg id="tl" role="img" aria-label="Timeline of the pins and printed lines"></svg><p class="note">${runNote}</p>${results}</div>` : ""}
</div></section>`;

  // ── The code and the log ──
  const codeView = files.length ? `<div class="files" role="tablist">${files.map((f, i) => `<button type="button" class="file" data-f="${i}" aria-pressed="${i === 0}">${esc(f.rel)}</button>`).join("")}</div>${files.map((f, i) => `<pre class="code" data-f="${i}" data-ext="${esc(path.extname(f.rel).toLowerCase() || path.basename(f.rel))}"${i ? " hidden" : ""}>${esc(f.text)}</pre>`).join("")}` : `<p class="quiet">The firmware's files appear here once they are written.</p>`;
  const lastBuild = state.evidence.findLast((e) => e.kind === "build");
  const tail = lastBuild ? tidyPaths(((await readEvidenceOutput(dir, lastBuild.id)) ?? "").trim().split("\n").filter((l) => l.length < 300).slice(-14).join("\n"), dir) : "";
  const logView = state.evidence.length ? `<ol class="log">${state.evidence.slice(-30).reverse().map((e) => `<li class="${e.ok ? "ok" : "bad"}"><span class="id">${esc(e.id)}</span><b>${esc(STEP_NAME[e.kind])}</b><span>${esc(e.summary)}${e.fingerprint !== state.fingerprint ? ` <em>older code</em>` : ""}</span><time datetime="${esc(e.at)}">${esc(e.at.slice(11, 16))}</time></li>`).join("")}</ol>${tail ? `<h2>Last build${lastBuild?.ok ? "" : " (failed)"}, final lines</h2><pre class="out">${esc(tail)}</pre>` : ""}` : `<p class="quiet">Every build and run is listed here with its time and result.</p>`;

  const tally = total && ran ? [[passed, "ok", "passed"], [failed, "bad", "failing"], [stale, "todo", "out of date"], [open + inconclusive, "idle", "not shown"]].filter(([n]) => n) as [number, string, string][] : [];
  const tab = (id: string, label: string, count: number, on: boolean) => `<button type="button" role="tab" id="t-${id}" aria-controls="v-${id}" aria-selected="${on}">${label}${count ? ` <span>${count}</span>` : ""}</button>`;
  const writtenAt = new Date().toISOString();
  const search = `A firmware workbench for the ${projectName} project: what was asked for, each requirement with its result and the words it comes from, and the simulated run played back on a drawn development board beside a logic-analyser timeline and a serial console. Also shows the code and a log of every build and run. Also called a verification report, test dashboard or hardware bench.`;
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(projectName)} workbench</title>
<meta name="claude:search" content="${esc(search.slice(0, 590))}">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter+Tight:wght@600;700&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;600&display=swap">
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#0d1113);--ink:light-dark(#0f1416,#e7ecee);--mute:light-dark(#55626a,#9aa7ae);--line:light-dark(#e1e6e8,#232c31);--soft:light-dark(#f3f6f6,#151b1e);--ok:light-dark(#137a43,#5fd394);--okb:light-dark(#e2f4e9,#11301f);--bad:light-dark(#c62f26,#ff8075);--badb:light-dark(#fce5e2,#3a1613);--todo:light-dark(#935c00,#f3b754);--todob:light-dark(#fbefd6,#33260c);--acc:light-dark(#0b5d3e,#47c98d);--pcb:#0b4a36;--copper:#b98a2f;--silk:#e8f2ed;--mono:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;--sans:Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}[hidden]{display:none!important}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 var(--sans);overflow-x:clip}
.wrap{max-width:1180px;margin:0 auto;padding-inline:max(16px,4vw)}
.band{padding-block:clamp(18px,3vw,36px)}
h1{font:700 clamp(30px,4.6vw,46px)/1.06 "Inter Tight",var(--sans);margin:4px 0 8px;letter-spacing:-.01em;text-wrap:balance}
h2{font:600 17px/1.3 "Inter Tight",var(--sans);margin:26px 0 10px}
h3{font-size:16px;margin:0;flex:1}
p{margin:0}
.kicker{color:var(--mute);font-weight:500;font-size:15px}
.sub{font-size:17px;max-width:70ch}.sub em{font-style:normal;color:var(--mute)}
.top{padding-block:clamp(22px,3.5vw,40px) 22px;display:grid;gap:14px}
.tally{display:flex;height:10px;border-radius:5px;overflow:hidden;background:var(--soft);max-width:560px}
.tally i{display:block}.tally .ok{background:var(--ok)}.tally .bad{background:var(--bad)}.tally .todo{background:var(--todo)}.tally .idle{background:var(--line)}
.legend{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:14px;color:var(--mute)}.legend b{color:var(--ink)}
.legend span::before{content:"";display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:6px;background:var(--line)}
.legend .ok::before{background:var(--ok)}.legend .bad::before{background:var(--bad)}.legend .todo::before{background:var(--todo)}
.rail{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(var(--n,4),minmax(0,1fr));gap:6px}
.rail li{border-top:3px solid var(--line);padding:7px 2px 0;display:grid;gap:0}
.rail b{font-size:14px}.rail small{font-size:13px;color:var(--mute);line-height:1.35}
.rail .done{border-color:var(--ok)}.rail .bad{border-color:var(--bad)}.rail .now{border-color:var(--acc)}.rail .wait b{color:var(--mute);font-weight:500}
.rail .done b::before{content:"✓ ";color:var(--ok)}.rail .bad b::before{content:"! ";color:var(--bad)}
.rail .now b::after{content:"";display:inline-block;width:8px;height:8px;margin-left:7px;border-radius:50%;background:var(--acc);animation:pulse 1.4s ease-in-out infinite}
@keyframes pulse{50%{opacity:.2}}
.next{background:var(--soft);border-radius:10px;padding:10px 14px;font-size:15px}.next b{color:var(--acc)}
.pcbband{background:linear-gradient(170deg,#0f5a43,#0a3a2b 70%);color:var(--silk)}
.bench{max-width:1180px;margin:0 auto;padding-inline:max(16px,4vw);display:grid;grid-template-columns:minmax(0,5fr) minmax(0,6fr);gap:clamp(14px,2.4vw,28px);align-items:start}
.bench.idle{grid-template-columns:minmax(0,1fr);max-width:760px}
.board{position:relative;border-radius:14px;padding:30px 16px 16px;background:radial-gradient(circle at 14px 14px,#06261c 0 4px,#c9a24a 4px 6.5px,transparent 7px),radial-gradient(circle at calc(100% - 14px) 14px,#06261c 0 4px,#c9a24a 4px 6.5px,transparent 7px),radial-gradient(circle at 14px calc(100% - 14px),#06261c 0 4px,#c9a24a 4px 6.5px,transparent 7px),radial-gradient(circle at calc(100% - 14px) calc(100% - 14px),#06261c 0 4px,#c9a24a 4px 6.5px,transparent 7px),linear-gradient(160deg,#137053,#0c4c38);box-shadow:inset 0 0 0 1px #ffffff1f,0 10px 30px #0006;display:grid;gap:14px}
.silk{position:absolute;top:9px;left:30px;font:600 11px var(--mono);opacity:.75}
.silk-note{font:13px/1.4 var(--mono);opacity:.8;padding:8px}
.pcb{position:relative;z-index:0;display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;min-height:150px}
.pcb.noin{grid-template-columns:auto minmax(0,1fr)}
.col{display:grid;gap:10px;align-content:center}
.lane{display:flex;align-items:center;min-height:66px}
.tr{flex:1;min-width:14px;height:4px;border-radius:2px;background:#8a6420;position:relative}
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
.term{background:#07100c;border-radius:8px;box-shadow:inset 0 0 0 1px #ffffff14;overflow:hidden}
.termhead{display:flex;justify-content:space-between;gap:10px;padding:6px 10px;font:12px var(--mono);color:#93b8a6;background:#0c1a14}
#con{margin:0;padding:8px 10px;min-height:7em;font:13px/1.6 var(--mono);color:#b9f6d2;white-space:pre;overflow-x:auto}
#con i{font-style:normal;color:#5f8b75}
.scope{background:#071009;border-radius:14px;padding:12px 14px 14px;box-shadow:inset 0 0 0 1px #ffffff1a,0 10px 30px #0006;display:grid;gap:10px}
.controls{display:flex;align-items:center;gap:12px}
#play{flex:none;width:44px;height:44px;border-radius:50%;border:0;background:#47c98d;color:#04140c;font:700 14px var(--sans);cursor:pointer}
#play:focus-visible,#seek:focus-visible,[role=tab]:focus-visible,.file:focus-visible{outline:2px solid #ffd27a;outline-offset:2px}
#seek{flex:1;accent-color:#47c98d;height:28px}
#clock{font:12px var(--mono);color:#93b8a6;white-space:nowrap}
#tl{display:block;width:100%;touch-action:none;cursor:ew-resize}
#tl text{font:12px var(--mono);fill:#93b8a6}#tl .nm{font-weight:600}
.note{font-size:13px;color:#93b8a6}
.checks{list-style:none;margin:0;padding:0;display:grid;gap:4px;font:13px/1.45 var(--mono)}
.checks li{padding-left:1.4em;text-indent:-1.4em}.checks li::before{content:"·";display:inline-block;width:1.4em;text-indent:0;font-weight:700}
.checks .ok::before{content:"✓";color:var(--ok)}.checks .bad{color:var(--bad)}.checks .bad::before{content:"✗"}
.measured .ok::before{color:#5fd394}.measured .bad{color:#ff8a80}.measured{color:#d6efe2}
.tabs{display:flex;gap:2px;border-bottom:1px solid var(--line);margin-top:26px;overflow-x:auto}
[role=tab]{font:600 15px var(--sans);color:var(--mute);background:none;border:0;border-bottom:3px solid transparent;padding:10px 14px;min-height:46px;cursor:pointer;white-space:nowrap}
[role=tab][aria-selected=true]{color:var(--ink);border-color:var(--acc)}
[role=tab] span{font-size:12px;background:var(--soft);border-radius:999px;padding:1px 8px;margin-left:4px}
.view{padding-block:8px 40px}
blockquote{margin:0;padding:4px 0 4px 16px;border-left:4px solid var(--acc);font-size:19px;line-height:1.45;max-width:70ch}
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
.code .g{float:left;margin:-14px 14px -14px -16px;padding:14px 10px 14px 16px;text-align:right;color:var(--mute);opacity:.6;user-select:none;border-right:1px solid var(--line)}
.code .c{color:var(--mute);font-style:italic}.code .k{color:light-dark(#8f2fb3,#d49cf2)}.code .s{color:light-dark(#0b7a5a,#7fdcb4)}.code .n{color:light-dark(#b3530b,#f5a266)}.code .p{color:light-dark(#0b5fa8,#7cb8f5)}
.log{list-style:none;margin:0;padding:0;border:1px solid var(--line);border-radius:12px}
.log li{display:grid;grid-template-columns:3.2em 9.5em minmax(0,1fr) auto;gap:12px;align-items:baseline;padding:9px 14px;border-top:1px solid var(--line);font-size:14px}
.log li:first-child{border-top:0}.log li.bad b{color:var(--bad)}.log li.ok b::before{content:"✓ ";color:var(--ok)}.log li.bad b::before{content:"✗ "}
.log time{color:var(--mute);font-size:13px;white-space:nowrap}.log em{font-style:normal;font-size:12px;color:var(--todo);background:var(--todob);border-radius:999px;padding:0 7px}
footer{color:var(--mute);font-size:13px;padding-block:0 32px}
@media (max-width:900px){.bench{grid-template-columns:minmax(0,1fr)}.rail.six{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media (max-width:540px){.rail{grid-template-columns:repeat(2,minmax(0,1fr))}.pcb,.pcb.noin{grid-template-columns:minmax(0,1fr)}.col{grid-auto-flow:column;justify-content:center;grid-auto-columns:68px}.tr{display:none}.lane{min-height:0}.mcu{justify-self:center}.log li{grid-template-columns:3.2em minmax(0,1fr)}.log li>span,.log time{grid-column:2}}
@media (prefers-reduced-motion:reduce){.rail .now b::after{animation:none}}
</style>
</head>
<body>
<header class="wrap top">
<p class="kicker">${esc(projectName)} · firmware workbench</p>
<div><h1>${esc(headline)}</h1>${where || extra ? `<p class="sub">${esc(where)}${extra ? ` <em>${esc(extra)}</em>` : ""}</p>` : ""}</div>
${tally.length ? `<div><div class="tally" role="img" aria-label="${esc(tally.map(([n, , w]) => `${n} ${w}`).join(", "))}">${tally.map(([n, c]) => `<i class="${c}" style="width:${((100 * n) / total).toFixed(2)}%"></i>`).join("")}</div><p class="legend">${tally.map(([n, c, w]) => `<span class="${c}"><b>${n}</b> ${w}</span>`).join("")}</p></div>` : ""}
<ol class="rail${stages.length > 4 ? " six" : ""}" style="--n:${stages.length}">${stages.map((s) => `<li class="${s.state}"><b>${s.name}</b><small>${esc(s.note)}</small></li>`).join("")}</ol>
${next ? `<p class="next"><b>Next</b> · ${esc(next)}</p>` : ""}
</header>
${bench}
<main class="wrap">
<div class="tabs" role="tablist">${tab("reqs", "Requirements", total, true)}${tab("code", "Code", files.length, false)}${tab("log", "Log", state.evidence.length, false)}</div>
<section class="view" id="v-reqs" role="tabpanel" aria-labelledby="t-reqs">${reqView}</section>
<section class="view" id="v-code" role="tabpanel" aria-labelledby="t-code" hidden>${codeView}</section>
<section class="view" id="v-log" role="tabpanel" aria-labelledby="t-log" hidden>${logView}</section>
</main>
<footer class="wrap">Written by Deployable from its record of builds and runs at <time datetime="${writtenAt}">${writtenAt.slice(0, 16).replace("T", " ")} UTC</time>. “Passed” means the named run showed it, not that the firmware is proved correct.</footer>
${data ? `<script type="application/json" id="run">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>` : ""}
<script>${PAGE_SCRIPT}</script>
</body>
</html>
`;
  const out = path.join(dir, CANVAS_DIR, "result.html");
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, html);
  return { path: out, summary, title: `${projectName} workbench`, bytes: Buffer.byteLength(html) };
}

/** The page's own script: tabs, code colouring, local times, and the run played back on the bench and the timeline. */
const PAGE_SCRIPT = String.raw`{
const $=(q,r=document)=>r.querySelector(q),$$=(q,r=document)=>[...r.querySelectorAll(q)];
const E=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
for(const t of $$('[role=tab]'))t.addEventListener('click',()=>{for(const x of $$('[role=tab]')){const on=x===t;x.setAttribute('aria-selected',on);$('#'+x.getAttribute('aria-controls')).hidden=!on}});
for(const f of $$('.file'))f.addEventListener('click',()=>{for(const x of $$('.file'))x.setAttribute('aria-pressed',x===f);for(const c of $$('.code'))c.hidden=c.dataset.f!==f.dataset.f});
for(const t of $$('time[datetime]')){const d=new Date(t.getAttribute('datetime'));if(!isNaN(d))t.textContent=t.closest('footer')?d.toLocaleString([],{dateStyle:'medium',timeStyle:'short'}):d.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'})}
const KW=/^(if|else|for|while|do|switch|case|default|break|continue|return|static|const|volatile|struct|enum|union|typedef|void|int|char|bool|true|false|unsigned|signed|long|short|float|double|sizeof|extern|inline|goto|NULL|u?int(8|16|32|64)_t|size_t)$/;
for(const pre of $$('.code')){const src=pre.textContent,c=/\.(c|h|cpp|hpp|cc)$/.test(pre.dataset.ext);let out='';
const re=c?/(\/\*[\s\S]*?\*\/|\/\/[^\n]*)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(^[ \t]*#[^\n]*)|\b(0x[\da-fA-F]+|\d[\w.]*)\b|\b([A-Za-z_]\w*)\b/gm:/(#[^\n]*)|("[^"\n]*")|()\b(\d[\w.]*)\b|\b(CONFIG_\w+|[A-Za-z_]\w*(?=\())/gm;let last=0,m;
while((m=re.exec(src))){out+=E(src.slice(last,m.index));const w=m[0],cls=m[1]?'c':m[2]?'s':m[3]?'p':m[4]?'n':c&&!KW.test(w)?'':'k';out+=cls?'<span class="'+cls+'">'+E(w)+'</span>':E(w);last=re.lastIndex}
out+=E(src.slice(last));const n=src.split('\n').length;pre.innerHTML='<span class="g">'+Array.from({length:n},(_,i)=>i+1).join('\n')+'</span>'+out}
const raw=$('#run');if(raw){
const D=JSON.parse(raw.textContent),T=D.s*1000,speed=T>20000?T/20000:1,S=D.x;
const lv=(x,t)=>{if(x.b)return x.b[Math.min(x.b.length-1,Math.floor(t/x.w))]/100;if(x.t){let lo=0,hi=x.t.length;while(lo<hi){const m=(lo+hi)>>1;if(x.t[m]<=t)lo=m+1;else hi=m}return(x.v0+lo)%2}let v=0;for(const p of x.p){if(p[0]<=t)v=p[1];else break}return v};
const parts=$$('.part[data-n]').map(el=>({el,x:S.find(s=>s.n===el.dataset.n),tr:$$('.tr').filter(t=>t.dataset.n===el.dataset.n),v:$('.v',el)}));
const con=$('#con'),clock=$('#clock'),seek=$('#seek'),btn=$('#play'),svg=$('#tl');let t=0,playing=!matchMedia('(prefers-reduced-motion: reduce)').matches,prev=null,ph=null,X=()=>0;
const fmt=ms=>ms>=1000?(+(ms/1000).toFixed(ms%1000?2:0))+' s':Math.round(ms)+' ms';
function draw(){const W=Math.max(280,svg.clientWidth||600),L=66,R=10,rh=34,rows=S.length+(D.l.length?1:0),H=rows*rh+30;X=ms=>L+(W-L-R)*Math.min(Math.max(ms,0),T)/T;
let g='';const want=Math.max(2,Math.floor((W-L)/95)),raw0=T/want,p10=Math.pow(10,Math.floor(Math.log10(raw0))),st=[1,2,5,10].map(k=>k*p10).find(k=>k>=raw0)||raw0;
for(let ms=0;ms<=T+1e-6;ms+=st)g+='<line x1="'+X(ms)+'" x2="'+X(ms)+'" y1="0" y2="'+(H-22)+'" stroke="#1d3328"/><text x="'+X(ms)+'" y="'+(H-6)+'" text-anchor="'+(ms===0?'start':ms+st>T+1e-6?'end':'middle')+'">'+fmt(ms)+'</text>';
S.forEach((x,i)=>{const y0=i*rh+4,hi=y0+5,lo=y0+rh-9,col=x.c||'#c9d6cf';let d='';
if(x.t){let l=x.v0;d='M'+X(0)+' '+(l?hi:lo);for(const ms of x.t){l=1-l;d+=' H'+X(ms)+' V'+(l?hi:lo)}d+=' H'+X(T);g+='<path d="'+d+'" fill="none" stroke="'+col+'" stroke-width="2"/>'}
else{const pts=x.b?x.b.map((v,k)=>[k*x.w,v/100]):x.p.map(p=>[p[0],x.k==='ain'?p[1]:p[1]/100]);const top=x.k==='ain'?Math.max(1,...pts.map(p=>p[1])):1,Y=v=>lo-(lo-hi)*v/top;
d='M'+X(0)+' '+lo;for(const [ms,v] of pts)d+=' H'+X(ms)+' V'+Y(v);d+=' H'+X(T)+' V'+lo+' Z';g+='<path d="'+d+'" fill="'+col+'" fill-opacity=".28" stroke="'+col+'" stroke-width="1.6"/>'}
g+='<text class="nm" x="0" y="'+(lo-2)+'" fill="'+col+'">'+E(x.n)+'</text>'+(x.b?'<text x="'+(W-R)+'" y="'+(hi+9)+'" text-anchor="end">fast: average level</text>':'')});
if(D.l.length){const y=S.length*rh+8;g+='<text class="nm" x="0" y="'+(y+14)+'">printed</text>';for(const l of D.l)g+='<rect x="'+X(l[0])+'" y="'+y+'" width="3" height="18" rx="1" fill="#63e6be"><title>'+E(fmt(l[0])+'  '+l[1])+'</title></rect>'}
g+='<line id="ph" y1="0" y2="'+(H-22)+'" stroke="#fff" stroke-width="1.5" opacity=".85"/>';svg.setAttribute('viewBox','0 0 '+W+' '+H);svg.setAttribute('height',H);svg.innerHTML=g;ph=$('#ph',svg);show()}
function show(){for(const p of parts){if(!p.x)continue;const r=lv(p.x,t),k=p.x.k,on=k==='pwm'?r/100:k==='ain'?r/3300:r;p.el.style.setProperty('--on',on.toFixed(3));for(const w of p.tr)w.style.setProperty('--on',on.toFixed(3));p.el.classList.toggle('on',on>.5);
p.v.textContent=k==='btn'?(on?'pressed':'released'):k==='ain'?Math.round(r)+' mV':k==='pwm'||p.x.b?Math.round(on*100)+' %':on?'on':'off'}
if(con){let lo=0,hi=D.l.length;while(lo<hi){const m=(lo+hi)>>1;if(D.l[m][0]<=t)lo=m+1;else hi=m}con.innerHTML=D.l.slice(Math.max(0,lo-7),lo).map(l=>'<i>'+E(fmt(l[0]).padStart(8))+'</i>  '+E(l[1])).join('\n')||'<i>nothing printed yet</i>'}
if(ph){const x=X(t);ph.setAttribute('x1',x);ph.setAttribute('x2',x)}
if(document.activeElement!==seek)seek.value=String(Math.round(1000*t/T));clock.textContent=fmt(t)+' of '+fmt(T)+(speed>1?' · '+Math.round(speed)+'× speed':'')}
function tick(now){if(playing){if(prev!==null)t=(t+(now-prev)*speed)%T;prev=now;show()}else prev=null;requestAnimationFrame(tick)}
function hold(f){t=Math.max(0,Math.min(.9999,f))*T;setPlay(false);show()}
function setPlay(p){playing=p;btn.textContent=p?'❚❚':'▶';btn.setAttribute('aria-label',p?'Pause':'Play')}
seek.addEventListener('input',()=>hold(seek.value/1000));btn.addEventListener('click',()=>setPlay(!playing));
const at=e=>{const b=svg.getBoundingClientRect(),W=b.width,L=66*W/(svg.viewBox.baseVal.width||W);hold((e.clientX-b.left-L)/(W-L-10*W/(svg.viewBox.baseVal.width||W)))};
svg.addEventListener('pointerdown',e=>{svg.setPointerCapture(e.pointerId);at(e)});svg.addEventListener('pointermove',e=>{if(svg.hasPointerCapture(e.pointerId))at(e)});
const ro=new ResizeObserver(draw);ro.observe(svg);setPlay(playing);draw();requestAnimationFrame(tick)}
}`;
