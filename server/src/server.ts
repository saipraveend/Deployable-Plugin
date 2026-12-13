import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { BUILD_SYSTEMS, buildFailureKind, detectToolchains, ensureRenode, ensureZephyr, findZephyr, renodeOnPath, toolchainProblem, which } from "./build.js";
import { Devices, type DeviceFacts } from "./device.js";
import { findExamples, recordExamples, scoreExamples } from "./examples.js";
import { STEP_NAME, addRequirement, canvasState, fingerprint, linkEvidence, readEvidence, readEvidenceOutput, readRequest, readRequirements, recordEvidence, removeRequirement, replaceRequirements, sameRequest, writeReport, writeRequest, type Link } from "./canvas.js";
import { asked, carries, checkRequirements, figureNotes, FIGURE_LANGUAGES, figureOfValue, parseStated, readSource, sourceRefs, withQuotes } from "./rules.js";
import { checkSignals, lineText, missingSignals, pinsOfDts, pinsText, runPinNames, runSignals, signalLines, timelineText, type CheckResult, type SignalCheck } from "./signals.js";
import { writeResultPage, writeSignals } from "./page.js";
import { readRecording, recordingSignals } from "./recording.js";
import { declines, partsReadable, personsWords, unaskedKinds } from "./parts.js";
import { boardAbout, buildSignature, firmwareFor, lessonOfBuild, noteBuildFailure, overlayFile, readTarget, traceText, writeTarget } from "./target.js";
import { Engine, safeArg, type ActionResult } from "./engine.js";
import { BOARD_PACKS, otherStarterFiles, starterList, starterReply } from "./packs.js";
import { run } from "./exec.js";
import type { Instrument } from "./scpi.js";
import { listSerialPorts } from "./serial.js";
import { experienceStats, lessonScope, lessonsFor, noteLessonsShown, readLessons, recordRun, scoreShownLessons } from "./experience.js";
import { advise, recordInGraph, tagLessons } from "./graph.js";
import { QUERY_CHARS, shortQuery, type Knowledge } from "./knowledge.js";
import { boundedTrace, canonicalField, leanStimulated, warmEmulator } from "./trace.js";
import { paidModels, relayChat, stepModels } from "./llm.js";
import { SESSION_PREFIX, sessionOk, sessionExpired } from "./session.js";
import { createShare, readShare } from "./share.js";
import { readFile, stat } from "node:fs/promises";
import { artifactsIn, insideProject } from "./workspace.js";
import { qemuMachines } from "./simulate.js";
import { WorkspaceStore } from "./workspace.js";

export const BRIDGE_VERSION = "0.3.0";
/**
 * The protocol this bench speaks. A studio states the number it needs (REQUIRED_BENCH_PROTOCOL in the core) and
 * does not start a run on a bench below it. Raise both together whenever the conductor comes to rely on
 * something a bench did not do before; a test holds them equal.
 */
export const BENCH_PROTOCOL = 1;
/** Named things this bench can do, for a message to a person. Nothing is decided from the list. */
export const BENCH_FEATURES = ["register-trace", "trace-stimulus", "console-input", "console-crlf", "board-console-record"];
const buildCommit = (): string | undefined => (/^[0-9a-f]{6,40}$/.test(process.env.DEPLOYABLE_COMMIT ?? "") ? process.env.DEPLOYABLE_COMMIT : undefined);

export interface BridgeOptions {
  host: string;
  port: number;
  token: string;
  /** Browser origins allowed to call the bridge. Requests without an Origin header (CLI tools) need only the token. */
  origins: string[];
  workspaceDir: string;
  instruments: Instrument[];
  allowFlash: boolean;
  allowScpiWrite: boolean;
  /**
   * Whether the bench offers the register trace (the "trace" tool), which starts the emulator for each call.
   * The bench started from the command line offers it; a bench made in code offers it only when asked to.
   */
  trace?: boolean;
  /** Existing directories exposed as projects (name -> absolute path). */
  mounts?: Record<string, string>;
  /**
   * An OpenRouter key held by the bench. When set, /llm/v1/chat/completions relays requests for free
   * models with it, so the studio needs no key of its own.
   */
  modelKey?: string;
  /** Chip makers' MCP servers, searched for the documentation a run needs (see knowledge.ts). */
  knowledge?: Knowledge;
  /** The studio's address, sent to OpenRouter as the referring app. */
  studio?: string;
  /** Project used when a tool call names none. Set when the bridge serves a single mounted directory. */
  defaultProject?: string;
  /**
   * The bench used on its own by a coding agent (started with --stdio), with no studio conducting the run. The
   * request rules are then enforced by the tools themselves: no requirement before a request, and no result
   * attached to a requirement until the list has passed the check against the request.
   */
  connector?: boolean;
  /**
   * Offer only the tools a firmware request needs (plan, verify and a few more). Every tool's definition is sent
   * to the model with each of its calls, so the full set costs the person tokens on every step. The plugin starts
   * the bench this way; an editor that shows the whole canvas does not.
   */
  lean?: boolean;
  /** Leave out workspace_sync: the calling agent edits files on disk itself. */
  noSync?: boolean;
  /**
   * Public address when the bridge runs on a server behind an HTTPS proxy, e.g. https://bench.example.com.
   * Requests for that host name are then accepted in addition to loopback.
   */
  publicUrl?: string;
  /**
   * Leave out tools that cannot work here (flashing, serial ports, instruments on a server with none),
   * so a model is not shown, and does not pay tokens for, things it cannot use.
   */
  benchOnly?: boolean;
}

const text = (t: string, isError = false) => ({ content: [{ type: "text" as const, text: t }], isError });
const fromAction = (r: ActionResult) => text(r.report, !r.ok);

/**
 * Live output for a caller that asked for progress: the latest line of a build or a run, at most
 * once a second, so a person can see that a long step is working and what it is doing.
 */
type Extra = { _meta?: { progressToken?: string | number }; sendNotification: (n: { method: "notifications/progress"; params: { progressToken: string | number; progress: number; message?: string } }) => Promise<void> };
const progressFns = new WeakMap<object, (chunk: string) => void>();
function progressOf(extra: Extra): ((chunk: string) => void) | undefined {
  const token = extra._meta?.progressToken;
  if (token === undefined) return undefined;
  // One counter per call: a client may drop progress that does not rise, and one call can have several steps.
  const known = progressFns.get(extra);
  if (known) return known;
  const fn = progressCounter(extra, token);
  progressFns.set(extra, fn);
  return fn;
}
function progressCounter(extra: Extra, token: string | number): (chunk: string) => void {
  let n = 0;
  let last = 0;
  let pending = "";
  return (chunk: string) => {
    const line = chunk.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop();
    if (line) pending = line.slice(0, 200);
    const now = Date.now();
    if (!pending || now - last < 1000) return;
    last = now;
    void extra.sendNotification({ method: "notifications/progress", params: { progressToken: token, progress: ++n, message: pending } }).catch(() => {});
  };
}
const guard = async (fn: () => Promise<ReturnType<typeof text>>) => {
  try {
    return await fn();
  } catch (err) {
    return text((err as Error).message, true);
  }
};

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const ACT = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
const HARDWARE = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const;
/** Writes evidence and may download and install what it needs (Zephyr's modules, Renode, a chip's pack) the first time. */
const FETCHES = { readOnlyHint: false, destructiveHint: false, openWorldHint: true } as const;

/**
 * Work that outlives the tool call that started it, and what this process told the agent about the page, by project
 * folder. Module-wide, so a bench that builds a server per request (HTTP) still finds them.
 */
const building = new Map<string, { job: Promise<ActionResult>; board: string; fingerprint: string; result?: ActionResult }>();
const tracing = new Map<string, { job: Promise<string>; image: string }>();
const pageOpened = new Set<string>();
const pageShown = new Set<string>();
/** Where the open project of each starting directory is remembered, so a resumed session finds it. */
const openFile = (workspaceDir: string) => path.join(path.dirname(workspaceDir), "open-projects.json");
/** The first compiler and linker errors of a build log, for the top of a reply: the cause is rarely at the end. */
function firstErrors(log: string): string {
  const lines = log.split("\n").filter((l) => /(?:\berror\b:|fatal error|undefined reference|No such file|Error \d+$|CMake Error)/.test(l)).map((l) => l.trim().slice(0, 300));
  const unique = [...new Set(lines)].slice(0, 8);
  return unique.length ? `\nFIRST ERRORS:\n${unique.join("\n")}` : "";
}
/**
 * The facts of a chip cut down to the peripherals and pins asked about: a whole chip is some 15 KB of text, most of
 * it pins and peripherals the code never touches. What was asked for and is not there is said in `missing`.
 */
export function narrowFacts(facts: DeviceFacts, only?: string[]): DeviceFacts {
  if (!only?.length) return facts;
  const asked = only.map((n) => n.trim().toUpperCase());
  const periph = new Set(facts.peripherals.filter((p) => asked.includes(p.toUpperCase())).map((p) => p.toUpperCase()));
  const pinNames = new Set(Object.keys(facts.pins ?? {}).filter((p) => asked.includes(p.toUpperCase())));
  const carries = (signals: string[]) => signals.some((sig) => periph.has(sig.toUpperCase().split("_")[0]!));
  const pins = facts.pins ? Object.fromEntries(Object.entries(facts.pins).filter(([p, sigs]) => pinNames.has(p) || carries(sigs)).map(([p, sigs]) => [p, pinNames.has(p) ? sigs : sigs.filter((sig) => periph.has(sig.toUpperCase().split("_")[0]!))])) : undefined;
  const ofPeriph = <T,>(rec?: Record<string, T>) => rec ? Object.fromEntries(Object.entries(rec).filter(([k]) => periph.has(k.split(".")[0]!.toUpperCase()))) : undefined;
  const unknown = asked.filter((n) => !periph.has(n) && ![...pinNames].some((p) => p.toUpperCase() === n));
  return {
    ...facts,
    peripherals: facts.peripherals.filter((p) => periph.has(p.toUpperCase())),
    ...(pins ? { pins } : {}),
    ...(facts.af ? { af: Object.fromEntries(Object.entries(facts.af).filter(([p]) => pins && p in pins)) } : {}),
    ...(facts.widths ? { widths: ofPeriph(facts.widths) } : {}),
    ...(facts.enables ? { enables: ofPeriph(facts.enables) } : {}),
    ...(facts.clockSelects ? { clockSelects: ofPeriph(facts.clockSelects) } : {}),
    ...(facts.bases ? { bases: ofPeriph(facts.bases) } : {}),
    ...(facts.clockLimits ? { clockLimits: facts.clockLimits.filter((l) => l.instances.some((i) => periph.has(i.toUpperCase()))) } : {}),
    ...(facts.accelerators ? { accelerators: facts.accelerators.filter((a) => periph.has(a.split(":")[0]!.trim().toUpperCase())) } : {}),
    missing: [...facts.missing, ...(unknown.length ? [`${unknown.join(", ")}: no such peripheral or pin on ${facts.device ?? facts.part} (it has ${facts.peripherals.length} peripherals${facts.pins ? ` and ${Object.keys(facts.pins).length} pins` : ""}; call without only for the whole list)`] : [])],
  };
}

const projectName = (base: string, full: string) => path.relative(base, full).split(path.sep).join("-").replace(/[^A-Za-z0-9_.-]/g, "_") || "default";
/** At start: the folder a plan opened earlier from this starting directory, unless the bench was given its own. */
function reopenProject(opts: BridgeOptions, store: WorkspaceStore): void {
  const base = process.cwd();
  const mounts = store.mounts as Record<string, string>;
  const implicit = opts.defaultProject === "default" && Object.keys(mounts).length === 1 && mounts.default === base;
  if (!implicit) return;
  let full: string | undefined;
  try { full = (JSON.parse(readFileSync(openFile(opts.workspaceDir), "utf8")) as Record<string, string>)[base]; } catch { return; }
  if (!full || full === base || !full.startsWith(base + path.sep)) return;
  try { if (!statSync(full).isDirectory()) return; } catch { return; }
  const name = projectName(base, full);
  mounts[name] = full;
  opts.defaultProject = name;
}

const LEAN_ORDER = ["plan", "verify", "result_page", "requirement_witness", "recording", "requirement_link", "device_facts", "device_registers", "device_settings_check", "device_errata", "knowledge_search", "trace", "starter", "build", "simulate", "flash", "serial_capture"];
const LEAN_TOOLS = new Set(LEAN_ORDER);
/** Offered in lean mode only where the bench has a chip maker's knowledge source: without one they could only say so. */
const KNOWLEDGE_TOOLS = new Set(["device_errata", "knowledge_search"]);
const LEAN_INSTRUCTIONS = "Deployable builds and runs firmware and decides what passed. For a firmware request follow the firmware skill: plan, write the code, verify. Never call a simulated run a run on hardware.";

const INSTRUCTIONS = `Deployable gives you an embedded bench and a canvas for proving firmware works.

Bench: build (compile or run host tests), analyze (static analysis), emulate (run on QEMU or Renode and read the UART), flash, serial_capture, scpi_query and scpi_write. Each run is recorded as evidence with an id such as E7.

Request: the person's request is the only source of what the device does. Record it first with request_set, in their own words. Where it leaves open what the device does, ask the person and record their answers; do not guess a behaviour. Give every requirement card its source (from). Run requirements_check before writing code and fix what it finds: a requirement with no source in the request was not asked for and is not built.

Canvas: capture what the device must do as requirement cards (requirement_add), each with a verification method and, where output can prove it, an expect pattern. After running a step, attach its evidence with requirement_link. With an expect pattern the bridge decides pass or fail itself by matching the captured output; without one you give a verdict, which is recorded as your judgement. Evidence goes out of date as soon as the sources change, so re-run and re-link after edits. Call canvas to see the current state and report to produce the verification report.

Never describe a requirement as verified on hardware when its evidence came from the build machine or an emulator.`;

/**
 * The free models in the order measured on this bench (deployable-eval --compare), shared with the
 * studio so every browser starts from what was measured rather than from a guess. Model ids only.
 */
function modelRanking(workspaceDir: string): { ranking?: { requirements: string[]; code: string[]; at: string } } {
  try {
    const r = JSON.parse(readFileSync(path.join(path.dirname(workspaceDir), "model-ranking.json"), "utf8")) as { requirements?: unknown; code?: unknown; at?: unknown };
    const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && /^[\w./:-]{3,100}$/.test(x)).slice(0, 12) : []);
    return { ranking: { requirements: ids(r.requirements), code: ids(r.code), at: String(r.at ?? "") } };
  } catch {
    return {};
  }
}

export function buildMcp(opts: BridgeOptions, store: WorkspaceStore = new WorkspaceStore(opts.workspaceDir, opts.mounts)): McpServer {
  const server = new McpServer({ name: "deployable-bridge", version: BRIDGE_VERSION }, { instructions: opts.lean ? LEAN_INSTRUCTIONS : INSTRUCTIONS });
  // In lean mode only the flow's tools are offered, the flow's own first (plan, verify…): a model reads the list in
  // order. They are registered once every definition is known, at the end of this function.
  const deferred: unknown[][] = [];
  const register = server.registerTool.bind(server) as (...args: unknown[]) => unknown;
  const knows = Boolean(opts.knowledge?.list().length);
  if (opts.lean) (server as unknown as { registerTool: (...args: unknown[]) => unknown }).registerTool = (...args) => { const n = args[0] as string; if (LEAN_TOOLS.has(n) && (knows || !KNOWLEDGE_TOOLS.has(n))) deferred.push(args); return undefined; };
  const engine = new Engine(opts);
  // A session resumed after the bench restarted still works on the folder its plan opened.
  if (opts.connector) reopenProject(opts, store);
  const system = z.enum(BUILD_SYSTEMS).optional().describe("Build system. Detected from the project files when omitted");
  const project = opts.defaultProject
    ? z.string().optional().describe(opts.connector ? "The project's folder, relative to the starting directory. Omit to use the project plan last opened" : `Project name. Omit to use "${opts.defaultProject}" (${store.projectDir(opts.defaultProject)})`)
    : z.string().describe("Project identifier");
  const optionalProject = z.string().optional().describe("Project whose evidence ledger records this. Omit to use the default project, if there is one");

  const resolve = (name: string | undefined): string => {
    const p = name ?? opts.defaultProject;
    if (!p) throw new Error("No project given.");
    return p;
  };
  /** Directory of a project that already has files; actions refuse to run on nothing. */
  const dirOf = async (name: string | undefined): Promise<string> => {
    const p = resolve(name);
    if (await store.exists(p)) return store.projectDir(p);
    // An agent run on its own names the folder it wrote the code in (fw/blink): that is the project.
    if (opts.connector) {
      const found = await existingFolder(p);
      if (found) return found;
      throw new Error(`No project "${p}". Pass the project's folder (relative to ${process.cwd()}) as project, or call plan with that folder.`);
    }
    throw new Error("Nothing has been synced for this project yet.");
  };
  /** A folder that already exists inside the starting directory, mounted as a project under its own name. */
  const existingFolder = async (folder: string): Promise<string | undefined> => {
    const base = process.cwd();
    const full = path.resolve(base, folder);
    if (full !== base && !full.startsWith(base + path.sep)) return undefined;
    if (!(await stat(full).then((s) => s.isDirectory(), () => false))) return undefined;
    const name = projectName(base, full);
    (store.mounts as Record<string, string>)[name] = full;
    return full;
  };

  /** Like dirOf, but tolerates the absence of any project (for bench tools usable without one). */
  const maybeDir = async (name: string | undefined): Promise<string | undefined> => {
    const p = name ?? opts.defaultProject;
    return p && (await store.exists(p)) ? store.projectDir(p) : undefined;
  };

  /** A mark of the request, its values and the requirement list as they were when the check last passed. */
  const checkKey = async (dir: string): Promise<string> => {
    const record = await readRequest(dir);
    const reqs = await readRequirements(dir);
    return createHash("sha256").update(JSON.stringify([record?.request ?? "", record?.answers ?? [], record?.stated ?? [], record?.values ?? [], reqs.map((r) => [r.id, r.title, r.statement, r.from ?? "", r.method])])).digest("hex").slice(0, 16);
  };
  const checkedFile = (dir: string) => path.join(dir, ".deployable", "checked.json");
  const isChecked = async (dir: string): Promise<boolean> => {
    try { return (JSON.parse(await readFile(checkedFile(dir), "utf8")) as { key?: string }).key === (await checkKey(dir)); } catch { return false; }
  };
  /** In connector mode a result is attached only to a list that has passed the check against the request. */
  const needChecked = async (dir: string): Promise<void> => {
    if (!opts.connector) return;
    // With no request recorded, the list is one a person wrote (the agent's own requirement_add refuses to add to
    // it): it stands as written.
    if (!(await readRequest(dir))) return;
    if (!(await isChecked(dir))) throw new Error(opts.lean
      ? "The requirements have not passed the check against the request since they or the request last changed. Call plan again with a corrected list until it reports no findings, then call verify."
      : "The requirements have not passed requirements_check since they or the request last changed. Run requirements_check, fix what it finds, then attach results.");
  };

  type Values = { name: string; value: string; unit?: string; from?: string }[] | undefined;
  /** The request rules over the project's requirement list. A clean result is remembered until the list or the request changes. */
  const requestCheck = async (dir: string, given: Values): Promise<{ ok: boolean; message: string }> => {
        const record = await readRequest(dir);
        const values = given ?? record?.values;
        if (!record) return { ok: false, message: "No request is recorded for this project. Record the person's own words first." };
        const reqs = await readRequirements(dir);
        if (!reqs.length) return { ok: false, message: "There are no requirements yet. Give each with its source (from)." };
        const stated = parseStated(record.stated.map((s) => (/^STATED\s*:/i.test(s) ? s : `STATED: ${s}`)).join("\n"));
        // An answer that turns the offer down asks for nothing to be built, whether or not the agent said so.
        const contextAnswers = record.answers.flatMap((a, i) => (a.context || declines(a.answer, a.declined) ? [i + 1] : []));
        const findings = checkRequirements({ request: record.request, answers: record.answers.length, contextAnswers, stated, requirements: reqs.map((r) => ({ title: r.title, statement: r.statement, from: r.from })), values });
        // The engine numbers the cards R1… in order; the canvas ids can have gaps after a removal.
        const idOf = (ref: string) => (/^R\d+$/.test(ref) ? reqs[Number(ref.slice(1)) - 1]?.id ?? ref : ref);
        const lines = findings.map((f) => `- ${f.problem.replace(/\bR\d+\b/g, idOf)}${f.fix ? ` ${f.fix}` : ""}`);
        // A requirement drawn only from words that ask for nothing to be built (the platform, "no board yet") says
        // nothing the device does: it is not a requirement.
        // That the project builds is checked for every project and is nothing the device does.
        for (const r of reqs.filter((x) => x.method === "build" || x.method === "analyze")) lines.push(`- ${r.id} (${r.title}) is checked by the ${r.method === "build" ? "build" : "analysis"}, which every project gets anyway. Remove it: requirements say what the device does, and are shown by a run (simulate) or by the person at the board (manual).`);
        // Read as the engine reads it: quoted words count for the statements they fall in, as S2 does.
        const contextOnly = reqs.filter((r) => { const f = sourceRefs(r.from, stated, record.request); return f.s.length + f.a.length > 0 && f.s.every((n) => stated.find((x) => x.n === n)?.context) && f.a.every((n) => contextAnswers.includes(n)); });
        for (const r of contextOnly) lines.push(`- ${r.id} (${r.title}) comes only from words listed as context, which ask for nothing to be built. If those words do ask for something, list them with what they ask and not as context; otherwise remove the requirement.`);
        const notAsked = reqs.filter((r) => !r.from?.trim() || !asked(readSource(withQuotes(r.from, stated, record.request), record.request, record.answers.length)));
        for (const r of notAsked) lines.push(`- ${r.id} (${r.title}) names no words of the request and no answer as its source, so it was not asked for. Remove it, or give the words of the request it comes from.`);
        // A requirement that speaks of a kind of part the person never mentioned has added it. That is read from the
        // person's words only where they are in a language Deployable has the words for; otherwise it is said, and left
        // to the agent, rather than every part being taken for one nobody asked for.
        const notes = figureNotes({ request: record.request, stated, requirements: [] });
        if (partsReadable([record.request, ...record.answers.map((a) => a.answer)].join("\n"))) {
          const said = personsWords(record);
          for (const r of reqs) {
            const added = unaskedKinds(`${r.title} ${r.statement}`, said);
            if (added.length) lines.push(`- ${r.id} (${r.title}) speaks of ${added.join(" and ")}, which neither the request nor an answer asks for. If the person turned it down, remove it; otherwise ask them whether they want it, and pass their answer.`);
          }
        } else notes.push(`Deployable reads the names of parts (an LED, a button, a buzzer) in ${FIGURE_LANGUAGES}. This request is in another language, so it did not check that each requirement names only parts the person asked for. Check that yourself: remove any part they did not ask for, or ask them about it.`);
        const noted = notes.length ? `\n\nNOT CHECKED BY DEPLOYABLE (check these yourself; they are not findings):\n${notes.map((n) => `- ${n}`).join("\n")}` : "";
        if (!lines.length) {
          await writeFile(checkedFile(dir), JSON.stringify({ key: await checkKey(dir), at: new Date().toISOString() }) + "\n");
          return { ok: true, message: `All ${reqs.length} requirements come from the request, and the request is covered. No findings. Show the list to the person for approval before writing code.${noted}` };
        }
        await rm(checkedFile(dir), { force: true });
        return { ok: false, message: `${lines.length} finding${lines.length === 1 ? "" : "s"}:\n${lines.join("\n")}${opts.lean ? "\nCall plan again with the corrected list; each call replaces the list." : ""}${noted}` };
  };

  /** Makes a folder under the starting directory the project the other tools work on, and remembers it. */
  const openProject = async (folder: string): Promise<string> => {
        const base = process.cwd();
        const full = path.resolve(base, folder);
        if (full !== base && !full.startsWith(base + path.sep)) throw new Error("The project folder must be inside the directory the agent was started in.");
        await mkdir(full, { recursive: true });
        const name = projectName(base, full);
        (store.mounts as Record<string, string>)[name] = full;
        opts.defaultProject = name;
        await rememberOpen(base, full).catch(() => undefined);
        return `Project "${name}" is ${full}. Write the firmware's files there; the other tools now use it when no project is named.`;
  };
  const rememberOpen = async (base: string, full: string) => {
        const file = openFile(opts.workspaceDir);
        let all: Record<string, string> = {};
        try { all = JSON.parse(await readFile(file, "utf8")) as Record<string, string>; } catch { /* first */ }
        all[base] = full;
        // Kept small: the most recent folders only.
        const kept = Object.fromEntries(Object.entries(all).slice(-200));
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, JSON.stringify(kept, null, 1) + "\n");
  };
  type SignalArgs = { seconds?: number; inputs?: { name: string; atMs: number; active?: boolean; millivolts?: number }[]; checks?: SignalCheck[] };
  type SignalsOutcome = { ok: boolean; message: string; results: CheckResult[]; evidence?: string; setup?: boolean };
  /** A simulated run with its checks decided, recorded as evidence and attached to the requirements the checks name. */
  const signalsRun = async (dir: string, { seconds, inputs, checks }: SignalArgs, extra: Extra & { signal?: AbortSignal }): Promise<SignalsOutcome> => {
        if (checks?.some((c) => c.requirement)) await needChecked(dir);
        const reqs = await readRequirements(dir);
        const unknown = [...new Set((checks ?? []).map((c) => c.requirement).filter((id): id is string => Boolean(id) && !reqs.some((r) => r.id === id)))];
        if (unknown.length) return { ok: false, results: [], message: `No requirement ${unknown.join(", ")}: the list has ${reqs.map((r) => r.id).join(", ") || "none"}. Name the requirement each check decides.` };
        // The sources the run really used: an edit made while it runs does not make its result current.
        const sources = await fingerprint(dir);
        const r = await runSignals(dir, { seconds: seconds ?? 5, inputs, signal: extra.signal, onOutput: progressOf(extra) });
        if (!r.ok || !r.run) return { ok: false, results: [], message: r.report, ...(r.setup ? { setup: true } : {}) };
        const results = checkSignals(r.run, checks ?? []);
        const checkLines = results.length ? `\n\nCHECKS:\n${results.map((c) => c.text).join("\n")}` : "";
        const full = `${r.report}${checkLines}`;
        const names = [...new Set(r.run.pins.map((p) => p.name))];
        const failed = results.filter((c) => !c.pass).length;
        // A line Zephyr's logging printed matches a pattern with or without its "module: " prefix.
        const printedText = r.run.lines.flatMap((l) => (l.source ? [l.text, lineText(l)] : [l.text])).join("\n");
        const ev = await recordEvidence(dir, { kind: "simulate", level: "simulated", ok: true, fingerprint: sources, summary: `native_sim: ${r.run.seconds} s, ${names.length} pin${names.length === 1 ? "" : "s"} changed, ${r.run.lines.length} lines printed${results.length ? `; ${results.length - failed} of ${results.length} checks passed` : ""}`, command: r.command, actor: "agent", detail: { engine: "native_sim", seconds: r.run.seconds, checks: results.length, failed } }, full, printedText);
        // One result per requirement: it passes when every check that names it passes.
        const linked: string[] = [];
        for (const id of [...new Set(results.map((c) => c.check.requirement).filter((x): x is string => Boolean(x)))]) {
          const own = results.filter((c) => c.check.requirement === id);
          const pass = own.every((c) => c.pass);
          try {
            await linkEvidence(dir, { requirement: id, evidence: ev.id, verdict: pass ? "pass" : "fail", note: own.map((c) => c.text).join("; "), checks: own.map((c) => ({ text: c.text, pass: c.pass })), actor: "agent", byCheck: true });
            linked.push(`${id}: ${pass ? "pass" : "fail"}, decided by rule`);
          } catch (err) { linked.push(`${id}: not attached (${(err as Error).message})`); }
        }
        // A requirement whose own output pattern decides it, and that no check named, is decided by the lines this run
        // printed (and nothing else in the report, which quotes the checks).
        const printed = printedText;
        // As for checks, a result is attached only to a list that has passed the check against the request.
        const listOk = !opts.connector || !(await readRequest(dir)) || (await isChecked(dir));
        for (const q of listOk ? reqs.filter((x) => x.method === "simulate" && x.expect && !results.some((c) => c.check.requirement === x.id)) : []) {
          let matched = false;
          try { matched = new RegExp(q.expect!, "mi").test(printed); } catch { continue; }
          try {
            await linkEvidence(dir, { requirement: q.id, evidence: ev.id, verdict: matched ? "pass" : "fail", note: matched ? `A printed line matched /${q.expect}/.` : `No printed line matched /${q.expect}/.`, checks: [{ text: `${matched ? "PASS" : "FAIL"} printed lines match /${q.expect}/`, pass: matched }], actor: "agent", byCheck: true });
            linked.push(`${q.id}: ${matched ? "pass" : "fail"}, decided by its output pattern /${q.expect}/`);
          } catch (err) { linked.push(`${q.id}: not attached (${(err as Error).message})`); }
        }
        // A check holds the code to the person's figure. One whose figure no value of the plan gives (nor half or twice
        // one: a toggle is half a period) may have been moved to fit the code: said, not refused, as it may be worked out.
        const planned = (await readRequest(dir))?.values ?? [];
        const figures = planned.map((v) => figureOfValue(v)).filter((f): f is NonNullable<typeof f> => Boolean(f));
        const unitOf = (m: string) => (m.endsWith("_ms") ? "ms" : m.endsWith("_us") ? "us" : undefined);
        const unheld = figures.length ? (checks ?? []).filter((c) => {
          const unit = c.requirement && c.op !== ">=" && c.op !== "<=" ? unitOf(c.measure) : undefined;
          return unit && ![1, 0.5, 2].some((k) => figures.some((f) => carries({ value: c.expect * k, unit }, f) || carries({ value: c.expect / k, unit }, f)));
        }) : [];
        const unheldNote = unheld.length ? `\n\nNOT FROM THE PLAN'S VALUES: ${unheld.map((c) => `${c.requirement}'s ${c.measure} expects ${c.expect}`).join("; ")}, a figure no value of the plan gives (${planned.slice(0, 6).map((v) => `${v.name} = ${v.value}${v.unit ? ` ${v.unit}` : ""}`).join(", ")}). A check holds the code to the person's figure: unless it is worked out from theirs, use theirs.` : "";
        await writeSignals(dir, { evidence: ev.id, run: r.run, board: r.board, checks: results });
        // The caller gets the figures and the checks first, then the start of the printed lines and events.
        const cut = r.report.indexOf("\nPRINTED");
        const head = cut < 0 ? r.report : r.report.slice(0, cut).trimEnd();
        const lists = cut < 0 ? "" : r.report.slice(cut);
        const brief = `${head}${checkLines}${lists ? `\n${lists.length > (opts.lean ? 700 : 2500) ? `${lists.slice(0, opts.lean ? 700 : 2500)}\n… (the rest is in the evidence record)` : lists}` : ""}`;
        const picture = timelineText(r.run);
        return { ok: true, results, evidence: ev.id, message: `${picture ? `TIMELINE (show this block to the person exactly as it is, in a code block):\n${picture}\n\n` : ""}${brief}\n\n[Recorded as evidence ${ev.id}: simulated run]${linked.length ? `\n${linked.join("\n")}` : ""}${unheldNote}` };
  };

  /** What a person reads about one result: who decided it, and how. */
  const linkWords = (id: string, evidence: { id: string; kind: keyof typeof STEP_NAME }, link: Link) =>
    `${id} ← ${evidence.id} (${STEP_NAME[evidence.kind]}): ${link.verdict}, ${link.by === "check" ? "decided by an automatic check" : link.by === "user" ? "as the person said" : "your judgement (not a rule)"}${link.note ? `. ${link.note}` : ""}`;

  /* ───── workspace ───── */

  if (!opts.noSync) {
    server.registerTool(
      "workspace_sync",
      {
        description: "Write project files to the bridge's workspace directory so they can be built.",
        inputSchema: {
          project,
          files: z.array(z.object({ path: z.string(), content: z.string() })),
          prune: z.boolean().optional().describe("Remove files written by an earlier sync that are no longer present"),
        },
        annotations: { ...ACT, idempotentHint: true },
      },
      ({ project, files, prune }) =>
        guard(() => store.exclusive(resolve(project), async () => {
          const r = await store.sync(resolve(project), files, prune ?? false);
          return text(`Synced ${r.total} files to ${r.dir} (${r.written} written, ${r.removed} removed).`);
        })),
    );
  }

  /* ───── discovery ───── */

  server.registerTool(
    "bench_info",
    { description: "Report the protocol this bench speaks, the commit it was built from and what it can do, as JSON. A studio that needs a newer protocol does not start a run on this bench.", inputSchema: {}, annotations: READ },
    async () => text(JSON.stringify({ protocol: BENCH_PROTOCOL, features: BENCH_FEATURES, ...(buildCommit() ? { commit: buildCommit() } : {}) })),
  );

  server.registerTool(
    "toolchain_info",
    { description: "Report which build tools, compilers, analysers, emulators and programmers are installed on this machine, and which bridge features are enabled.", inputSchema: {}, annotations: READ },
    async () => {
      const tools = await detectToolchains();
      const lines = tools.map((t) => `${t.version ? "installed" : "missing  "}  ${t.name} (${t.command})${t.version ? ` — ${t.version}` : ""}`);
      lines.push("", `Flashing: ${opts.allowFlash ? "enabled" : "disabled by the user (--no-flash)"}`);
      lines.push(`Instrument writes: ${opts.allowScpiWrite ? "enabled" : "disabled by the user (--no-scpi-write)"}`);
      lines.push(`Instruments configured: ${opts.instruments.length}`);
      return text(lines.join("\n"));
    },
  );

  server.registerTool(
    "simulators",
    { description: "Report which firmware emulators are installed (QEMU, Renode) and which microcontroller machines QEMU can emulate.", inputSchema: {}, annotations: READ },
    async () => {
      const machines = await qemuMachines();
      renodeOnPath();
      const renode = await run("renode", ["--version"], { timeoutMs: 15_000 });
      return text(
        [
          machines ? `QEMU (qemu-system-arm): installed. Microcontroller machines:\n${machines.map((m) => `  ${m}`).join("\n")}` : "QEMU (qemu-system-arm): not installed",
          "",
          renode.spawnError || renode.exitCode !== 0
            ? "Renode: not installed"
            : `Renode: installed (${renode.output.trim().split("\n")[0]}). Machines are platform files such as platforms/boards/stm32f4_discovery-kit.repl or platforms/cpus/stm32f103.repl.`,
        ].join("\n"),
      );
    },
  );

  /* ───── bench actions ───── */

  server.registerTool(
    "build",
    {
      description: "Build, test or clean the project and return the tool output and any firmware artifacts. `test` runs the project's host tests (ctest, make test, pio test, cargo test).",
      inputSchema: {
        project,
        system,
        action: z.enum(["build", "test", "clean"]).optional().describe("Defaults to build"),
        board: z.string().optional().describe("Zephyr board or ESP-IDF target; the board the plan named when omitted"),
        environment: z.string().optional().describe("PlatformIO environment name"),
      },
      annotations: FETCHES,
    },
    ({ project, system, action, board, environment }, extra) =>
      guard(() => store.exclusive(resolve(project), async () => {
        const dir = await dirOf(project);
        // The board the plan named is the one built for unless another is given.
        const forBoard = board ?? (await readTarget(dir)).board;
        return fromAction(await engine.build(dir, { system, action, ...(forBoard ? { board: forBoard } : {}), environment }, { signal: extra.signal, onOutput: progressOf(extra as Extra) }));
      })),
  );

  server.registerTool(
    "analyze",
    {
      description: "Run static analysis on the project (cppcheck for C and C++, clippy for Rust) and return the findings. Finds bug patterns and risky constructs without running the code.",
      inputSchema: { project, analyzer: z.enum(["cppcheck", "clippy"]).optional().describe("Chosen from the project when omitted") },
      annotations: ACT,
    },
    ({ project, analyzer }, extra) => guard(() => store.exclusive(resolve(project), async () => fromAction(await engine.analyze(await dirOf(project), { analyzer }, { signal: extra.signal, onOutput: progressOf(extra as Extra) })))),
  );

  server.registerTool(
    "simulate",
    {
      description: "Run the project's built firmware on an emulated chip (QEMU or Renode) and return what it printed on its UART, plus emulator diagnostics. For bare-metal starter projects; a Zephyr project is run and checked with verify instead. Needs no hardware. Build first. The firmware runs for `seconds` and is then stopped.",
      inputSchema: {
        project,
        engine: z.enum(["qemu", "renode"]).describe("Emulator to use"),
        machine: z.string().describe("QEMU machine name (e.g. olimex-stm32-h405) or Renode platform path (e.g. platforms/boards/stm32f4_discovery-kit.repl)"),
        firmware: z.string().optional().describe("Path of the ELF inside the project. Defaults to the newest .elf artifact"),
        seconds: z.number().min(1).max(60).optional().describe("How long to run, default 5"),
        uart: z.string().optional().describe("Renode only: UART to capture, default sysbus.usart2"),
        systickHz: z.number().int().min(1000).max(2_000_000_000).optional().describe("Renode only: the SysTick clock in Hz the firmware counts time by, where the platform's own differs. The starter list gives it (168000000 for Zephyr on stm32f4_disco)"),
        send: z.string().min(1).max(400).optional().describe("QEMU only: text sent to the firmware's console after it has started, as typed (printable characters, tabs and line ends). The report says it was sent; an emulator that cannot send refuses the run"),
        sendAfterMs: z.number().min(0).max(30000).optional().describe("How long after the start the text is sent, default 1000"),
      },
      annotations: FETCHES,
    },
    ({ project, engine: sim, machine, firmware, seconds, uart, systickHz, send, sendAfterMs }, extra) =>
      guard(() => store.exclusive(resolve(project), async () => fromAction(await engine.simulate(await dirOf(project), { engine: sim, machine, firmware, seconds, uart, ...(systickHz !== undefined ? { systickHz } : {}), ...(send !== undefined ? { send } : {}), ...(sendAfterMs !== undefined ? { sendAfterMs } : {}) }, { signal: extra.signal, onOutput: progressOf(extra as Extra) })))),
  );

  if (opts.trace) server.registerTool(
    "trace",
    {
      description: "Run the project's built firmware on a bare processor core and return every access it makes to the chip's registers, by name, in order, with the values written: what the firmware really does to the chip from start-up to its main loop. Needs no hardware and no model of the chip: the registers, their addresses and their reset values come from the chip's SVD. Nothing hardware would do in answer is modelled. Also returns `fields`, the final value of each named field of every register written, and `irqNamesEnabled`. With `report`, the run is also recorded as evidence (a register trace), for requirements decided from its values. With `stimuli`, the tracer itself writes a value into a register field during the run, as an input changing would be seen by firmware that reads that register, and the answer says what the firmware read and wrote after each such write (`stimuli`, `phases`, `stimulated`): the write is made by the tracer, not by a pin, an interrupt the input would raise does not fire, and no timing is modelled. Build first.",
      inputSchema: {
        project,
        part: z.string().min(3).max(40).describe("The chip's part number, e.g. STM32G431RB"),
        firmware: z.string().max(200).optional().describe("Path of the ELF inside the project. Defaults to Zephyr's build/zephyr/zephyr.elf, else the newest .elf"),
        seconds: z.number().min(0.01).max(5).optional().describe("Virtual time to run for, default 0.2"),
        report: z.array(z.string().max(120)).max(60).optional().describe("Names to report on whether or not the firmware wrote them: PERIPHERAL.REGISTER.FIELD (its final value, the reset value if never written) or IRQ name-or-number. Names the SVD does not have come back under `unknown`"),
        keep: z.boolean().optional().describe("Keep this trace as evidence (its id comes back as `evidence`), so that a requirement can be linked to it. A trace asked to `report` on names is kept in any case"),
        stimuli: z.array(z.object({
          field: z.string().max(120).describe("PERIPHERAL.REGISTER.FIELD as the chip's SVD names it: the field written"),
          value: z.number().int().min(0).describe("The value written into the field; the other bits of the register are kept"),
          afterMs: z.number().min(0.1).max(200).optional().describe("How long after the stimulus before it, or after the start, in the run's own time. Default 10"),
        })).max(4).optional().describe("Values the tracer writes into register fields while the image runs, in order, each standing in for an input changing. The run then lasts as long as they take plus one more stretch (`seconds` is not used), at a fixed, slow instruction rate that is reported. `stimulated` gives, for each field named in `report`, the values the firmware's own writes gave it before the first stimulus and after each one. Each entry of `stimuli` in the answer says whether the write changed the field (`changed`), and `stimulated.steps` how often the firmware read the register before and after it. A field the SVD does not have, or one in a register of the processor core itself (not plain memory): the image is traced without any stimulus and the answer says so"),
      },
      annotations: FETCHES,
    },
    ({ project, part, firmware, seconds, report: asked, keep, stimuli }, extra) =>
      guard(() => store.exclusive(resolve(project), async () => {
        const dir = await dirOf(project);
        const pick = firmware ?? ((await insideProject(dir, "build/zephyr/zephyr.elf")) ? "build/zephyr/zephyr.elf" : (await artifactsIn(dir)).find((a) => /\.(?:elf|axf)$/i.test(a.path))?.path ?? "firmware.elf");
        if (!/\.(?:elf|axf)$/i.test(pick)) return text("Only an ELF image can be traced.", true);
        // Only an image that is really inside the project (a link that leads out is refused).
        const full = await insideProject(dir, pick);
        if (!full) return text("That path is outside the project, or there is no such image. Build the project first.", true);
        const missing = await ensureRenode(extra.signal);
        if (missing) return text(`Not traced: ${missing}.`, true);
        const report = await devices.trace(part, full, seconds, extra.signal, asked, stimuli);
        // A trace asked about named registers is asked on behalf of requirements stated as register values: it is
        // kept as evidence, so that their verdicts can be linked to the run that showed the values. The answer
        // stays the report alone. A plain trace records nothing, as before.
        let kept_as: string | undefined;
        if (asked?.length || keep) {
          const { events: _events, ...kept } = report;
          const written = Object.keys(report.written).length;
          kept_as = (await recordEvidence(dir, { kind: "trace", level: "traced", ok: report.ran, summary: report.ran ? `register trace of ${pick}: ${written} register${written === 1 ? "" : "s"} written${report.stuck ? `, stopped in a wait on ${report.stuck.name}` : report.truncated ? ", cut short" : ""}` : `register trace of ${pick}: not traced (${report.reason ?? "no reason given"})`, command: `trace ${part} ${pick}${stimuli?.length ? ` with ${stimuli.map((x) => `${x.field} = ${x.value}`).join(", then ")} written by the tracer` : ""}`, actor: "agent", detail: { part, firmware: pick, ...(report.seconds !== undefined ? { seconds: report.seconds } : {}) } }, `${report.console !== undefined ? `Console output, read from the bytes the firmware wrote to the console's data register (no UART was modelled):\n${report.console}\n\n` : ""}Trace report:\n${JSON.stringify(kept, null, 1)}`)).id;
        }
        // An agent pays for every character of the answer: in the plugin the answer is the account in words, the
        // fields asked about and the image's settings, and the full record stays with the evidence.
        if (opts.lean) {
          const r = report as typeof report & { fields?: Record<string, number>; notWritten?: string[]; unknown?: string[]; settings?: string[] };
          const askedFields = Object.fromEntries((asked ?? []).map((n) => [n, canonicalField(n)] as const).filter(([, k]) => r.fields && k in r.fields).map(([n, k]) => [n, r.fields![k]]));
          return text([traceText(part, report as Parameters<typeof traceText>[1]), asked?.length ? `Reported: ${JSON.stringify(askedFields)}${r.notWritten?.length ? `; never written (reset value): ${r.notWritten.join(", ")}` : ""}${r.unknown?.length ? `; not in the chip's description: ${r.unknown.join(", ")}` : ""}` : "", leanStimulated(report as Parameters<typeof leanStimulated>[0], asked ?? []), r.settings?.length ? `What the image set, last write to each register:\n${r.settings.slice(0, 40).map((x) => x.slice(0, 260)).join("\n")}` : "", kept_as ? `[Recorded as evidence ${kept_as}: register trace]` : ""].filter(Boolean).join("\n\n"), !report.ran);
        }
        return text(JSON.stringify({ ...boundedTrace(report), ...(kept_as ? { evidence: kept_as } : {}) }), !report.ran);
      })),
  );

  if (!opts.benchOnly || opts.allowFlash) server.registerTool(
    "flash",
    {
      description: "Program the attached board with the last build of the project. This overwrites the firmware on the device.",
      inputSchema: {
        project,
        system,
        port: z.string().optional().describe("Serial/upload port, e.g. /dev/ttyUSB0 or COM5"),
        environment: z.string().optional().describe("PlatformIO environment name"),
        runner: z.string().regex(/^[a-z0-9_-]{2,24}$/).optional().describe("Zephyr: which of the board's flash runners to use, e.g. openocd, jlink, pyocd; the board's default when omitted"),
        probe_id: z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/).optional().describe("Zephyr: the serial number of the probe to use, where more than one is plugged in"),
      },
      annotations: HARDWARE,
    },
    ({ project, system, port, environment, runner, probe_id }, extra) =>
      guard(async () => {
        if (!opts.allowFlash) return text("Flashing is disabled on this bridge (started with --no-flash).", true);
        const dir = await dirOf(project);
        // One action on the folder at a time; a build verify started is waited for by the engine (never half an image).
        const r = await store.exclusive(resolve(project), () => engine.flash(dir, { system, port, environment, ...(runner ? { runner } : {}), ...(probe_id ? { probeId: probe_id } : {}) }, { signal: extra.signal, onOutput: progressOf(extra as Extra) }));
        // Where no board or programmer is on this machine (a cloud session has neither), the person does this step.
        if (!r.ok && opts.connector) {
          const board = (await readTarget(dir)).board;
          const fw = board ? await firmwareFor(dir, board).catch(() => undefined) : undefined;
          return text(`${r.report}\n\nNothing was flashed. If no board is connected to this machine, the person does this step: ${fw ? `send them ${fw.file} as an attachment, and tell them: ${fw.how}` : "build for their board first (plan with board, then verify), then send them the firmware file"} Record what they then see with requirement_witness.`, true);
        }
        return fromAction(r);
      }),
  );

  if (!opts.benchOnly) server.registerTool(
    "serial_ports",
    { description: "List serial ports on this machine (debug probes, USB-UART adapters, dev boards).", inputSchema: {}, annotations: READ },
    () =>
      guard(async () => {
        const ports = await listSerialPorts();
        return text(ports.length ? JSON.stringify(ports, null, 2) : "No serial ports found.");
      }),
  );

  if (!opts.benchOnly) server.registerTool(
    "serial_capture",
    {
      description: "Open a serial port, optionally send text, and return everything received for the given duration. Opening a port can reset boards that wire DTR to reset.",
      inputSchema: {
        project: optionalProject,
        port: z.string().describe("e.g. /dev/ttyACM0 or COM5"),
        baud: z.number().int().min(300).max(4_000_000).optional().describe("Defaults to 115200"),
        seconds: z.number().min(0.2).max(60).optional().describe("Capture duration, default 5"),
        send: z.string().max(4096).optional().describe("Text to write after opening"),
        send_after_ms: z.number().int().min(0).max(30_000).optional().describe("Wait this long after opening before sending, so a board that resets on opening is listening; default 1000"),
      },
      annotations: ACT,
    },
    // A project named is one that exists (its capture is recorded there); with none named the default is used if there is one.
    ({ project, port, baud, seconds, send, send_after_ms }, extra) => guard(async () => fromAction(await engine.serial(project ? await dirOf(project) : await maybeDir(project), { port, baud, seconds, send, ...(send_after_ms !== undefined ? { sendAfterMs: send_after_ms } : {}) }, { signal: extra.signal }))),
  );

  server.registerTool(
    "firmware_get",
    {
      description: "Return a built firmware image of the project as base64, for copying onto a board (for example onto the drive an ST-LINK shows). Picks the newest .bin, then .hex, unless `path` is given.",
      inputSchema: { project, path: z.string().optional().describe("Path of the image inside the project") },
      annotations: READ,
    },
    ({ project, path: rel }) =>
      guard(async () => {
        const dir = await dirOf(project);
        const found = await artifactsIn(dir);
        const pick = rel ?? found.find((a) => /\.bin$/i.test(a.path))?.path ?? found.find((a) => /\.hex$/i.test(a.path))?.path;
        if (!pick) return text("No .bin or .hex image found. Build the project first.", true);
        // Only a firmware image, and only one that is really inside the project (a link that leads out is refused).
        if (!/\.(?:bin|hex|elf|uf2|axf|s19)$/i.test(pick)) return text("Only firmware images (.bin, .hex, .elf, .uf2) can be fetched.", true);
        const full = await insideProject(dir, pick);
        if (!full) return text("That path is outside the project.", true);
        const info = await stat(full);
        if (!info.isFile()) return text("That is not a file.", true);
        if (info.size > IMAGE_MAX_BYTES) return text(`${pick} is ${(info.size / 1048576).toFixed(1)} MB; the bench hands an image to the browser only up to ${IMAGE_MAX_BYTES / 1048576} MB, because it travels as text inside one reply. Copy it from the bench's project directory instead, or flash it from the bench.`, true);
        return text(JSON.stringify({ path: pick, bytes: info.size, base64: (await readFile(full)).toString("base64") }));
      }),
  );

  server.registerTool(
    "serial_record",
    {
      description: "Record serial output that was read from the real board by the studio (through the browser's Web Serial), as hardware evidence. Only for text that came from the device. Link it to requirements with requirement_link and its evidence id.",
      inputSchema: {
        project,
        text: z.string().max(200_000),
        port: z.string().max(80).optional().describe("How the port was described, e.g. 'STLink Virtual COM Port'"),
        baud: z.number().int().min(300).max(4_000_000).optional(),
        seconds: z.number().min(0).max(600).optional(),
      },
      annotations: ACT,
    },
    ({ project, text: received, port, baud, seconds }) =>
      guard(async () => fromAction(await engine.serialReceived(await dirOf(project), { text: received, source: "the studio (Web Serial)", port, baud, seconds }))),
  );

  // What a chip really has, from its CMSIS pack (SVD) and the vendor's pin data. Shared by every project.
  const devices = (opts as { devices?: Devices }).devices ?? new Devices(path.join(path.dirname(opts.workspaceDir), "devices"));

  /* ───── vendor knowledge ───── */

  if (opts.knowledge?.list().length) {
    const knowledge = opts.knowledge;
    server.registerTool(
      "knowledge_sources",
      { description: "List the chip makers' knowledge sources configured on this bench, and which boards each covers.", inputSchema: {}, annotations: READ },
      () => guard(async () => text(JSON.stringify({ sources: knowledge.list() }))),
    );
    server.registerTool(
      "knowledge_search",
      {
        description: "Search the chip maker's own documentation and reference code for a board. Returns short, cited snippets. Results are cached on the bench.",
        inputSchema: { target: z.string().max(120).describe("The board's MCU and catalog id, e.g. 'STM32G431RB stm32g4-nucleo-g431rb'"), query: z.string().min(2).describe(`A question or keywords. Longer than ${QUERY_CHARS} characters, it is shortened at a word, not refused.`) },
        annotations: { ...READ, openWorldHint: true },
      },
      ({ target, query }) => guard(async () => {
        // The chip's own names for its peripherals (its SVD's), so errata are asked for by them. The facts are
        // cached after the first look-up; where there are none, or they take too long, the search is made without.
        const part = target.trim().split(/\s+/)[0] ?? "";
        const facts = part.length >= 3 ? await Promise.race([devices.facts(part).catch(() => undefined), new Promise<undefined>((r) => setTimeout(() => r(undefined), 20_000).unref())]) : undefined;
        const chip = facts?.peripherals.length ? { peripherals: facts.peripherals, ...(facts.clockController ? { clockController: facts.clockController } : {}) } : undefined;
        return text(JSON.stringify(await knowledge.search(target, shortQuery(query), chip ? { chip } : {})));
      }),
    );
  }

  /* ───── device facts ───── */

  server.registerTool(
    "device_facts",
    {
      description: "What a microcontroller really has: its peripheral instances (from the chip's SVD in its CMSIS pack) and, where the vendor publishes pin data, every pin and the signals it can carry. Says what could not be found. Use it to check pins and peripherals instead of recalling them.",
      inputSchema: {
        part: z.string().min(3).max(40).describe("Part number, e.g. STM32G431RB"),
        board: z.string().min(3).max(60).optional().describe("Board name, e.g. NUCLEO-G431RB: adds what the vendor's board support code says about its LEDs and buttons, and the pins the vendor's board file names"),
        only: z.array(z.string().min(2).max(40)).max(30).optional().describe("Keep only these peripherals and pins, e.g. [\"TIM2\", \"USART2\", \"PA5\"]: a pin is kept when named, or when it can carry a signal of a peripheral named. The whole chip is about 15 KB of text; ask for what the code uses"),
      },
      annotations: { ...READ, openWorldHint: true },
    },
    ({ part, board, only }) => guard(async () => {
      const facts = narrowFacts(await devices.facts(part), only);
      // The board's own parts come from the vendor's board support code and its board file; where there are none, the reason is passed on.
      const onBoard = board ? await devices.board(board, part).catch(() => ({ missing: "the board support code could not be read" })) : undefined;
      if (!onBoard) return text(JSON.stringify(facts));
      if ("missing" in onBoard) return text(JSON.stringify({ ...facts, missing: [...facts.missing, `on-board LEDs and buttons: ${onBoard.missing}`] }));
      return text(JSON.stringify({ ...facts, board: onBoard.parts, sources: [...facts.sources, `on-board LEDs and buttons: ${onBoard.source}`] }));
    }),
  );
  server.registerTool(
    "device_errata",
    {
      description: "The known hardware problems (errata) of a microcontroller in the peripherals named, from the chip maker's own errata tool where this bench has one for the chip. Returns JSON: status, and errata, each with the peripheral, a title, the shortened text with its workaround, and the source. An empty list has a reason when the bench has no errata source for the chip or the maker's tool does not know the part. Results are cached on the bench.",
      inputSchema: {
        part: z.string().min(3).max(40).describe("Part number, e.g. STM32G431RB"),
        target: z.string().max(120).optional().describe("The board's MCU and catalog id, e.g. 'STM32G431RB stm32g4-nucleo-g431rb', as knowledge_search takes it"),
        peripherals: z.array(z.string().max(40)).min(1).max(40).describe("Peripheral instances the code uses, e.g. ADC1, TIM2, GPIOA"),
      },
      annotations: { ...READ, openWorldHint: true },
    },
    ({ part, target, peripherals }) => guard(async () => {
      const knowledge = opts.knowledge;
      const asked = target?.trim().toUpperCase().startsWith(part.toUpperCase()) ? target.trim() : `${part} ${target ?? ""}`.trim();
      if (!knowledge?.list().length) return text(JSON.stringify({ status: "no-source", part, peripherals: [], errata: [], reason: "This bench has no chip makers' knowledge sources configured, so it has no errata.", cached: false }));
      // The chip's own names for its peripherals (its SVD's), as for a search; without them the names are read as given.
      const facts = await Promise.race([devices.facts(part).catch(() => undefined), new Promise<undefined>((r) => setTimeout(() => r(undefined), 20_000).unref())]);
      const chip = facts?.peripherals.length ? { peripherals: facts.peripherals, ...(facts.clockController ? { clockController: facts.clockController } : {}) } : undefined;
      return text(JSON.stringify(await knowledge.errata(asked, peripherals, chip ? { chip } : {})));
    }),
  );
  server.registerTool(
    "device_registers",
    {
      description: "The registers and bit fields of some peripherals of a microcontroller, from its SVD. Use the exact names; do not invent registers or fields.",
      inputSchema: {
        part: z.string().min(3).max(40),
        peripherals: z.array(z.string().max(40)).min(1).max(10).describe("Peripheral instances, e.g. TIM2, FDCAN1"),
        enables: z.array(z.string().max(40)).max(16).optional().describe("Instances whose clock-enable bits to list from RCC, e.g. TIM2, GPIOA"),
        budget: z.number().int().min(1000).max(24000).optional().describe("Characters to spend, default 6000"),
        registers: z.array(z.string().max(40)).max(40).optional().describe("Only these registers, e.g. CR1, SR, BSRR"),
      },
      annotations: { ...READ, openWorldHint: true },
    },
    ({ part, peripherals, enables, budget, registers }) => guard(async () => text(await devices.registersText(part, peripherals, enables ?? [], budget ?? 6000, registers ?? []))),
  );

  server.registerTool(
    "device_settings_check",
    {
      description: "Check register settings (PERIPHERAL.REGISTER.FIELD = value) against the chip's SVD: that they exist, the value fits, and it is one of the field's allowed values. Also returns, as `meanings`, what the vendor's data says each value of a setting's field selects, where it says so.",
      inputSchema: { part: z.string().min(3).max(40), settings: z.array(z.object({ ref: z.string().max(80), value: z.number().int().min(0), why: z.string().max(200).optional() })).min(1).max(40) },
      annotations: { ...READ, openWorldHint: true },
    },
    ({ part, settings }) => guard(async () => text(JSON.stringify(await devices.checkSettings(part, settings)))),
  );

  server.registerTool(
    "device_symbols",
    {
      description: "For CMSIS register-bit names a compiler did not know (e.g. RCC_APB1ENR1_DAC1EN): where the chip's SVD really puts that field, and the correct name.",
      inputSchema: { part: z.string().min(3).max(40), names: z.array(z.string().max(80)).min(1).max(10) },
      annotations: { ...READ, openWorldHint: true },
    },
    ({ part, names }) => guard(async () => text(JSON.stringify({ hints: await devices.symbolHints(part, names) }))),
  );

  server.registerTool(
    "device_code_check",
    {
      description: "Check a firmware's register accesses (instance, register, CMSIS names, field values) against the chip's SVD: names used on the wrong register, values that do not fit or are forbidden. Also returns what each access means in the vendor's words (LL driver names, SVD descriptions), and the waits the vendor's driver requires for the peripherals accessed (constant, peripheral, number, unit, the driver's description), where the bench has the vendor headers. For registers a use marks as written whole: their reset value, their fields that are not zero after reset, and the numbers of the names used on them. For registers used in which the SVD describes a value of a field as reserved or not allowed: those fields with every value the SVD lists. For peripherals with clock limits: the clock controller's selector of their clock and the register that holds their own clock setting.",
      inputSchema: {
        part: z.string().min(3).max(40),
        uses: z.array(z.object({ file: z.string().max(200), line: z.number().int(), instance: z.string().max(40), register: z.string().max(40), names: z.array(z.string().max(80)), values: z.array(z.object({ field: z.string().max(40), value: z.number().int().min(0) })), cleared: z.array(z.string().max(80)).optional(), raw: z.number().int().min(0).max(0xffffffff).optional(), whole: z.boolean().optional() })),
      },
      annotations: { ...READ, openWorldHint: true },
    },
    ({ part, uses }) => guard(async () => text(JSON.stringify(await devices.checkCode(part, uses)))),
  );

  /* ───── experience ───── */

  server.registerTool(
    "experience_lessons",
    { description: "Lessons learned from earlier runs on a board: failures that were fixed, and how to avoid them. Best first.", inputSchema: { scope: z.string().max(80).describe("Board pack or target id") }, annotations: READ },
    ({ scope }) => guard(async () => text(JSON.stringify({ lessons: (await lessonsFor(opts.workspaceDir, scope)).map((l) => ({ id: l.id, text: l.text, wins: l.wins })) }))),
  );

  server.registerTool(
    "experience_record",
    {
      description: "Record the outcome of an automatic run so later runs on the same board improve: which lessons were given, which failures occurred, and which fixes worked.",
      inputSchema: {
        scope: z.string().max(80),
        stopped: z.string().max(20),
        fixes: z.number().int().min(0).max(100),
        modelCalls: z.number().int().min(0).max(200),
        inputTokens: z.number().int().min(0),
        outputTokens: z.number().int().min(0),
        model: z.string().max(120).optional(),
        shown: z.array(z.string().max(40)).max(20),
        failures: z.array(z.string().max(200)).max(50),
        learned: z.array(z.object({ signature: z.string().max(200), text: z.string().max(400) })).max(20),
        fixPairs: z.array(z.object({ signature: z.string().max(200), failure: z.string().max(4000), before: z.record(z.string(), z.string().max(20_000)), after: z.record(z.string(), z.string().max(20_000)) })).max(20).optional(),
        family: z.string().max(40).optional().describe("Chip family, e.g. STM32G4"),
        kinds: z.array(z.string().max(20)).max(20).optional().describe("Peripheral kinds the project uses, e.g. FDCAN, TIM"),
        outcomes: z.array(z.object({ step: z.enum(["requirements", "code", "fix"]), model: z.string().max(120), reward: z.number().min(0).max(1) })).max(40).optional().describe("How each model did at each step: 1 good, 0 bad"),
      },
      annotations: ACT,
    },
    ({ family, kinds, outcomes, ...run }) =>
      guard(async () => {
        const r = await recordRun(opts.workspaceDir, run);
        // The graph links this run's chip family, peripherals, models, failures and lessons.
        if (family) {
          await recordInGraph(opts.workspaceDir, { scope: run.scope, family, kinds: kinds ?? [], outcomes: outcomes ?? [], failures: run.failures, learned: run.learned });
          await tagLessons(opts.workspaceDir, r.ids, family, kinds ?? []);
        }
        return text(`Recorded. ${r.learned} new lesson${r.learned === 1 ? "" : "s"}, ${r.reinforced} reinforced, ${r.penalised} penalised, ${r.retired} retired.`);
      }),
  );

  // Proven code, per owner: never pooled between the people who use a bench (see examples.ts).
  const ownerArg = z.string().regex(/^[A-Za-z0-9_-]{16,80}$/).describe("The owner's key, kept by the studio in that person's browser");
  server.registerTool(
    "examples_find",
    {
      description: "The owner's own modules from earlier projects that built and passed the checks, for this chip family and these peripherals, best first, as text for a model.",
      inputSchema: { owner: ownerArg, family: z.string().max(40), kinds: z.array(z.string().max(20)).max(20), budget: z.number().int().min(1000).max(16000).optional() },
      annotations: READ,
    },
    ({ owner, family, kinds, budget }) => guard(async () => text(JSON.stringify(await findExamples(opts.workspaceDir, owner, { family, kinds, ...(budget ? { budget } : {}) })))),
  );
  server.registerTool(
    "examples_record",
    {
      description: "Keep the modules of a project that built and passed the checks, in the owner's own library, and score the modules the run was shown by how it ended.",
      inputSchema: {
        owner: ownerArg,
        family: z.string().max(40),
        scope: z.string().max(80),
        ok: z.boolean().describe("The run ended clean: built, checks passed, nothing left to fix"),
        shown: z.array(z.string().max(32)).max(20).optional(),
        files: z.array(z.object({ path: z.string().max(200), content: z.string().max(20_000) })).max(60).optional(),
      },
      annotations: ACT,
    },
    ({ owner, family, scope, ok, shown, files }) =>
      guard(async () => {
        await scoreExamples(opts.workspaceDir, owner, shown ?? [], ok);
        const r = ok && files?.length ? await recordExamples(opts.workspaceDir, owner, { family, scope, files }) : { kept: 0 };
        return text(JSON.stringify(r));
      }),
  );

  server.registerTool(
    "experience_advice",
    {
      description: "What earlier runs on this bench learned that applies here: the models to try for each step, ranked by reward (Thompson sampling over outcomes for this chip family and these peripherals), lessons for this board and carried over from boards of the same family, and failures seen repeatedly with these peripherals.",
      inputSchema: {
        scope: z.string().max(80).describe("Board pack or target id"),
        family: z.string().max(40).describe("Chip family, e.g. STM32G4"),
        kinds: z.array(z.string().max(20)).max(20).describe("Peripheral kinds the project uses"),
        candidates: z.record(z.string(), z.array(z.string().max(120)).max(20)).optional().describe("Models available now, per step"),
      },
      annotations: READ,
    },
    ({ scope, family, kinds, candidates }) => guard(async () => text(JSON.stringify(await advise(opts.workspaceDir, { scope, family, kinds, ...(candidates ? { candidates } : {}), lessons: await readLessons(opts.workspaceDir) })))),
  );

  server.registerTool(
    "experience_stats",
    { description: "How automatic runs have gone on this bench: runs, share right first time, average fixes and tokens, and lessons learned.", inputSchema: { scope: z.string().max(80).optional() }, annotations: READ },
    ({ scope }) => guard(async () => text(JSON.stringify(await experienceStats(opts.workspaceDir, scope)))),
  );

  const bench = !opts.benchOnly || opts.instruments.length > 0;
  if (bench) server.registerTool(
    "instrument_list",
    { description: "List the bench instruments configured on this bridge.", inputSchema: {}, annotations: READ },
    async () =>
      text(
        opts.instruments.length
          ? opts.instruments.map((i) => `${i.name}  tcp://${i.host}:${i.port}${i.simulated ? "  [SIMULATED — readings are synthetic, not measurements]" : ""}`).join("\n")
          : "No instruments configured. Start the bridge with --instrument name=tcp://host:5025.",
      ),
  );

  if (bench) server.registerTool(
    "scpi_query",
    {
      description: "Send a SCPI query (a command ending in '?') to an instrument and return its reply, e.g. *IDN? or :MEASure:FREQuency?",
      inputSchema: {
        project: optionalProject,
        instrument: z.string().describe("Name from instrument_list"),
        command: z.string().describe("A single SCPI query"),
        timeout_ms: z.number().int().min(100).max(30_000).optional(),
      },
      annotations: READ,
    },
    ({ project, instrument, command, timeout_ms }) => guard(async () => fromAction(await engine.scpiQuery(await maybeDir(project), { instrument, command, timeoutMs: timeout_ms }))),
  );

  if (bench && opts.allowScpiWrite) server.registerTool(
    "scpi_write",
    {
      description: "Send a SCPI command that changes instrument state (ranges, triggers, output voltage, output enable). This acts on real hardware connected to the instrument.",
      inputSchema: { instrument: z.string().describe("Name from instrument_list"), command: z.string().describe("A single SCPI command") },
      annotations: HARDWARE,
    },
    ({ instrument, command }) =>
      guard(async () => {
        if (!opts.allowScpiWrite) return text("Instrument writes are disabled on this bridge (started with --no-scpi-write).", true);
        return fromAction(await engine.scpiWrite({ instrument, command }));
      }),
  );

  /* ───── canvas ───── */

  const method = z.enum(["build", "analyze", "test", "simulate", "flash", "serial", "measure", "trace", "manual"]);

  server.registerTool(
    "canvas",
    { description: "Return the canvas as JSON: every requirement with its status (open, verified, failing or stale), the latest result of each verification step, and the evidence ledger.", inputSchema: { project }, annotations: READ },
    ({ project }) => guard(async () => text(JSON.stringify(await canvasState(await dirOf(project)), null, 2))),
  );

  server.registerTool(
    "requirement_add",
    {
      description: "Add a requirement card: one testable thing the device must do. Give an `expect` regular expression when the captured output can prove it, so the check is automatic rather than a judgement.",
      inputSchema: {
        project,
        title: z.string().describe("Short name, e.g. 'Heartbeat every second'"),
        statement: z.string().describe("The requirement in full, with numbers and tolerances"),
        method: method.describe("How it is verified: build, analyze, test, emulate, flash, serial, measure, trace, or manual"),
        from: z.string().optional().describe("Where it comes from: the request's own words in quotation marks, a statement (S1) or an answer (A2). A requirement with no source in the request was not asked for"),
        expect: z.string().optional().describe("Regular expression the evidence output must match. For method trace: the claims about register values that decide it (PERIPHERAL.REGISTER.FIELD = integer, or IRQ name enabled, separated by ;), kept as data"),
      },
      annotations: ACT,
    },
    ({ project, title, statement, method: m, expect, from }) =>
      guard(async () => {
        const dir = await dirOf(project);
        if (opts.connector && !(await readRequest(dir))) return text("No request is recorded for this project. Record the person's own words with request_set before adding requirements.", true);
        const r = await addRequirement(dir, { title, statement, method: m, expect, from });
        return text(`Added ${r.id}: ${r.title} (verify by ${r.method}${r.expect ? `, output must match /${r.expect}/` : ""}).`);
      }),
  );

  server.registerTool(
    "request_set",
    {
      description: "Record what the person asked for, in their own words, before any requirement is written. Everything later is held to this text. Where the request leaves open what the device does, ask the person first and pass their answers. `stated` lists every statement of the request, each quoted exactly.",
      inputSchema: {
        project,
        request: z.string().describe("The person's request, copied exactly as they wrote it"),
        answers: z.array(z.object({ question: z.string(), answer: z.string(), context: z.boolean().optional().describe("true when the answer asks for nothing to be built (a plain no, no preference, which board): it then needs no requirement"), declined: z.boolean().optional().describe("true when the person turned down what the question offered. A refusal in English, Spanish, French, German, Italian, Portuguese, Dutch, Russian, Hindi, Chinese, Japanese or Korean is read without it; mark it for another language, or for words that can mean yes or no (괜찮아요, 大丈夫です). It only ever leaves out the parts the question offered") })).optional().describe("Questions you asked the person and what they answered, in order (A1, A2, …)"),
        stated: z.array(z.string()).optional().describe('One line per statement of the request: S1 | "exact words of the request" | a figure with its unit (500 ms); a dash (-) for words that ask for something and give no figure; the word context only for words that ask for nothing to be built'),
      },
      annotations: ACT,
    },
    ({ project, request, answers, stated }) =>
      guard(async () => {
        const r = await writeRequest(await dirOf(project), { request, answers, stated });
        return text(`Request recorded (${r.request.length} characters, ${r.answers.length} answer${r.answers.length === 1 ? "" : "s"}, ${r.stated.length} statement${r.stated.length === 1 ? "" : "s"}). Add each requirement with its source (from), then run requirements_check.`);
      }),
  );

  server.registerTool(
    "requirements_check",
    {
      description: "Check the requirement cards against the recorded request, by rule and without a model: every quoted statement is in the request and together they cover it, every statement and every answer has a requirement, every figure is carried unchanged, and every requirement names a source in the request or an answer. Run it before writing code and fix what it finds.",
      inputSchema: {
        project,
        values: z.array(z.object({ name: z.string(), value: z.string(), unit: z.string().optional(), from: z.string().optional() })).optional().describe("Named values the requirements use (PERIOD_MS = 500 ms), each with the statement or answer it comes from"),
      },
      annotations: READ,
    },
    ({ project, values }) =>
      guard(async () => {
        const r = await requestCheck(await dirOf(project), values);
        return text(r.message, !r.ok);
      }),
  );

  server.registerTool(
    "requirement_remove",
    { description: "Remove a requirement card.", inputSchema: { project, requirement: z.string().describe("Requirement id, e.g. R2") }, annotations: ACT },
    ({ project, requirement }) =>
      guard(async () => {
        await removeRequirement(await dirOf(project), requirement);
        return text(`Removed ${requirement}.`);
      }),
  );

  server.registerTool(
    "requirement_link",
    {
      description: "Attach evidence to a requirement. If the requirement has an expect pattern, pass or fail is decided by matching the evidence output and `verdict` is ignored. Otherwise give a verdict; it is recorded as your judgement, and a failed step cannot be recorded as a pass.",
      inputSchema: {
        project,
        requirement: z.string().describe("Requirement id, e.g. R2"),
        evidence: z.string().optional().describe("Evidence id, e.g. E7. Defaults to the latest evidence of the requirement's method"),
        verdict: z.enum(["pass", "fail"]).optional(),
        note: z.string().optional().describe("What in the evidence supports the verdict"),
        // A studio's own deterministic checks mark their verdicts computed. An agent's word is a judgement whatever it
        // says of itself, so the agent run on its own is not offered the flag.
        ...(opts.connector ? {} : { computed: z.boolean().optional().describe("The verdict was computed by a deterministic check of the evidence (Deployable's build checks), not judged") }),
      },
      annotations: ACT,
    },
    ({ project, requirement, evidence, verdict, note, computed }: { project?: string; requirement: string; evidence?: string; verdict?: "pass" | "fail"; note?: string; computed?: boolean }) =>
      guard(async () => {
        const dir = await dirOf(project);
        await needChecked(dir);
        const r = await linkEvidence(dir, { requirement, evidence, verdict, note, actor: "agent", byCheck: !opts.connector && Boolean(computed && verdict) });
        return text(linkWords(r.requirement.id, r.evidence, r.link));
      }),
  );

  // A person's verdict on what only the real board shows. Studio buttons call this; AI agents are not offered it
  // (core's ToolRouter leaves it out), so "decided by you" in the report always means a person said so.
  server.registerTool(
    "requirement_witness",
    {
      description: "Record a PERSON's verdict on a requirement checked by hand on the real board (method manual). Only for relaying what a person observed; an AI agent must never call it on its own judgement.",
      inputSchema: {
        project,
        requirement: z.string().describe("Requirement id, e.g. R3"),
        verdict: z.enum(["pass", "fail"]),
        note: z.string().optional().describe("What the person saw"),
      },
      annotations: ACT,
    },
    ({ project, requirement, verdict, note }) =>
      guard(async () => {
        const dir = await dirOf(project);
        // Linked to the firmware the person can have on the board (the latest build for it), recorded as they said
        // it: no pattern overrules what a person saw. A later change of the code makes it out of date.
        const r = await linkEvidence(dir, { requirement, verdict, note: note ?? (verdict === "pass" ? "Seen to work on the board." : "Seen not to work on the board."), actor: "user" });
        // The page shows what the person saw: it is written again, and published again where it was published.
        const page = opts.connector ? await resultPage(resolve(project), false).catch(() => "") : "";
        return text(`${r.requirement.id} ← ${r.evidence.id} (${STEP_NAME[r.evidence.kind]}): ${r.link.verdict}, as the person said on the board${r.link.note ? ` (“${r.link.note}”)` : ""}${page ? `\n\n${page}\n(Show it again once you have recorded all the person said.)` : ""}`);
      }),
  );

  server.registerTool(
    "evidence_show",
    { description: "Return the captured output of one evidence entry.", inputSchema: { project, evidence: z.string().describe("Evidence id, e.g. E7") }, annotations: READ },
    ({ project, evidence }) =>
      guard(async () => {
        const dir = await dirOf(project);
        const entry = (await readEvidence(dir)).find((e) => e.id === evidence);
        const output = await readEvidenceOutput(dir, evidence);
        if (!entry || output === undefined) return text(`No evidence ${evidence}.`, true);
        return text(`${entry.id} · ${entry.kind} · ${entry.ok ? "passed" : "failed"} · ${entry.at}\n\n${output}`);
      }),
  );

  // A link needs a bench serving pages: an agent's own bench on stdio serves none.
  if (!opts.connector) server.registerTool(
    "share",
    {
      description: "Publish a read-only snapshot of this project's requirements and evidence as a web page on this bench, and return its link. Anyone with the link can read it; it contains no source code.",
      inputSchema: { project, title: z.string().optional().describe("Name shown on the page") },
      annotations: ACT,
    },
    ({ project, title }) =>
      guard(async () => {
        const name = resolve(project);
        const id = await createShare(opts.workspaceDir, await dirOf(name), title ?? name);
        const host = opts.host === "0.0.0.0" ? "127.0.0.1" : opts.host === "::" ? "::1" : opts.host;
        const base = opts.publicUrl ?? `http://${host.includes(":") ? `[${host}]` : host}:${opts.port}`;
        return text(`${base}/r/${id}`);
      }),
  );

  if (opts.connector) server.registerTool(
    "project_open",
    {
      description: "Choose the folder the firmware project lives in, creating it if needed. Call this first, before writing any file: every other tool then works on that folder. The folder must be inside the directory the agent was started in.",
      inputSchema: { folder: z.string().min(1).max(200).describe("Path of the project folder, relative to the starting directory, e.g. firmware/blinky. Use . for the starting directory itself") },
      annotations: ACT,
    },
    ({ folder }) => guard(async () => text(await openProject(folder))),
  );

  if (opts.connector) server.registerTool(
    "starter",
    {
      description: "Starter code Deployable has checked for a board, of two kinds: bare-metal starter code (start-up, clock, 1 ms tick, console UART and LED, with a Makefile; no operating system) and Zephyr project files (CMakeLists.txt and prj.conf for one board, plus boards/<board>.conf where QEMU runs the board at another clock). Without `board` it lists both kinds and which emulator can run each. With `board` it writes the files into the project and says where the application goes, what the starter already does, and what this computer lacks to build it. The bare-metal files are fixed and are not to be edited.",
      inputSchema: {
        project,
        board: z.string().max(60).optional().describe("Starter id from the list, e.g. stm32f405-baremetal"),
        overwrite: z.boolean().optional().describe("Replace files of the same name that hold something else. Only when the person agreed"),
        full: z.boolean().optional().describe("Also give the long brief: every function the starter code offers and how it sets the chip up"),
      },
      annotations: ACT,
    },
    ({ project, board, overwrite, full }) =>
      guard(async () => {
        if (!board) return text(starterList());
        const pack = BOARD_PACKS.find((p) => p.id === board);
        if (!pack) return text(`No starter code called "${board}". Call starter without a board for the list.`, true);
        const dir = await dirOf(project);
        // The person's own files are not replaced without their say: a Makefile of theirs is not the starter's.
        if (!overwrite) {
          const clash: string[] = [];
          for (const [rel, content] of Object.entries(pack.files)) {
            const had = await readFile(path.join(dir, rel), "utf8").catch(() => undefined);
            if (had !== undefined && had !== content) clash.push(rel);
          }
          if (clash.length) return text(`${dir} already has ${clash.join(", ")} with other content. Nothing was written. Open a new folder for the firmware (plan with folder), or pass overwrite if the person agrees to replace ${clash.length === 1 ? "it" : "them"}.`, true);
        }
        for (const [rel, content] of Object.entries(pack.files)) {
          await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
          await writeFile(path.join(dir, rel), content);
        }
        // Files of the other kind of starter left in the folder (a prj.conf makes a bare-metal folder look like Zephyr's).
        const leftover = otherStarterFiles(pack).filter((f) => existsSync(path.join(dir, f)));
        return text(starterReply(pack, { installed: (c) => Boolean(which(c)), leftover, full: Boolean(full) }));
      }),
  );

  server.registerTool(
    "board_pins",
    {
      description: "For a Zephyr project that has been built: the pins the board gives names to (led0, sw0, …), with their port and pin number, and the pins the board assigns to each peripheral, read from the board description of the build. Use the names it lists in the code; do not invent pin numbers.",
      inputSchema: { project, simulated: z.boolean().optional().describe("Read the pins of the simulated board (the build that `signals` makes) and not of the real board's build") },
      annotations: READ,
    },
    ({ project, simulated }) =>
      guard(async () => {
        const dir = await dirOf(project);
        const file = path.join(dir, simulated ? ".deployable/sim-build" : "build", "zephyr", "zephyr.dts");
        let dts: string;
        try { dts = await readFile(file, "utf8"); } catch { return text(simulated ? "No simulated build yet. Run signals first." : "No Zephyr build found in this project. Build it first (system zephyr, with a board).", true); }
        const b = pinsOfDts(dts);
        return text(b.pins.length || b.buses.length ? pinsText(b) : "The board description names no pins.");
      }),
  );

  /** How long result_page waits for a register trace still running (see traceAccount). */
  const TRACE_WAIT_MS = 40_000;
  /** Which built image a trace is of: an image built again is another image, whose trace is another job. */
  const imageOf = async (file: string): Promise<string> => { const st = await stat(file); return `${st.size}:${Math.floor(st.mtimeMs)}`; };
  /**
   * The account of the trace of the current board image, waited for up to TRACE_WAIT_MS; empty where there is none.
   * A trace of an image's start-up takes about ten seconds (more where the firmware waits on hardware at several
   * places, each met by a run more); the wait leaves room, in a caller's minute for a tool call, to write the page after.
   */
  const traceAccount = async (dir: string): Promise<string> => {
    const entry = tracing.get(dir);
    if (!entry) return "";
    const elf = await insideProject(dir, "build/zephyr/zephyr.elf");
    if (!elf || (await imageOf(elf).catch(() => "")) !== entry.image) return "";
    const done = await Promise.race([entry.job, new Promise<undefined>((r) => setTimeout(() => r(undefined), TRACE_WAIT_MS).unref())]);
    if (done === undefined) return "\n\nThe register trace is still running. Call result_page again for its account.";
    return `\n\n${done}`;
  };
  /** A board build that outlived the verify that started it is finished before anything else builds or flashes in that folder. */
  const resultPage = async (name: string, open: boolean | undefined): Promise<string> => {
        const dir = await dirOf(name);
        const r = await writeResultPage(dir, store.isMounted(name) ? path.basename(store.projectDir(name)) : name, !opts.connector || (await isChecked(dir)));
        const head = `${r.summary}\nWORKBENCH PAGE: ${r.path}`;
        if (!opts.connector) return `${head}\nIt is a complete page: publish it as it is where you can publish pages, or give the person its path.`;
        if (open !== false && !pageOpened.has(dir)) {
          const cmd = process.platform === "darwin" ? ["open", r.path] : process.platform === "win32" ? ["cmd", "/c", "start", "", r.path] : process.env.DISPLAY || process.env.WAYLAND_DISPLAY ? ["xdg-open", r.path] : undefined;
          if (cmd && (await run(cmd[0]!, cmd.slice(1), { timeoutMs: 10_000 })).exitCode === 0) {
            pageOpened.add(dir);
            return `${head}\nIt has been opened in the person's browser. It updates there after each run when they reload it; there is nothing else to do to show it.`;
          }
        }
        if (pageOpened.has(dir)) return `${head}\nUpdated; it is open in the person's browser and shows this when they reload it.`;
        if (pageShown.has(dir)) return `${head}\nSHOW IT AGAIN: publish this updated file, as it is, to the same artifact as before (pass its id and latest version), so the page the person has open updates in place. Where you sent the file instead, send it again.`;
        pageShown.add(dir);
        return `${head}\nSHOW IT TO THE PERSON NOW, beside the chat. It is a complete HTML page (${Math.round(r.bytes / 1024)} KB) written by Deployable from its record:\n- With a tool that publishes a page from a file (an artifact), publish this file as it is, titled "${r.title}".\n- Otherwise, with a tool that sends a file for the person to view, send this file to be shown (displayed, not as a download).\n- Otherwise give the person the path.\nDo not rewrite, restyle or summarise it. After each later run, publish the updated file to that same artifact (not a new one each time).`;
  };

  const signalShape = {
        seconds: z.number().min(0.1).max(600).optional().describe("Simulated time to run for, default 5"),
        inputs: z.array(z.object({ name: z.string().max(40).describe("A button by name (sw0, sw1), or an analogue input (ain0, ain1)"), atMs: z.number().min(0).max(600000), active: z.boolean().optional().describe("Required for a button. true: pressed; false: released"), millivolts: z.number().min(0).max(3300).optional().describe("For an analogue input: the voltage from this moment on, 0 to 3300") })).max(80).optional(),
        checks: z.array(z.object({
          requirement: z.string().max(8).optional().describe("Requirement id this decides, e.g. R1"),
          pin: z.string().max(40).optional().describe("An output pin by name, e.g. led0"),
          pwm: z.string().max(40).optional().describe("A PWM output by name, pwm_led0 to pwm_led3"),
          atMs: z.number().min(0).max(600000).optional().describe("For level and duty_at_percent: the moment asked about"),
          line: z.string().max(200).optional().describe("Regular expression: the printed lines this is about"),
          measure: z.enum(["changes", "toggle_ms", "period_ms", "high_ms", "low_ms", "duty_percent", "first_high_ms", "first_low_ms", "level", "delay_ms", "pattern_ms", "count", "interval_ms", "first_ms", "pwm_period_us", "duty_min_percent", "duty_max_percent", "duty_sweep_ms", "duty_at_percent"]).describe("For a pin: changes (how many), toggle_ms (time between changes), period_ms (rise to rise), high_ms, low_ms, duty_percent, first_high_ms and first_low_ms (from the start to its first time at that level), level (0 or 1 at atMs), delay_ms (from each press of the button named in after, or each release or any change: see edge, to the pin's next change; a press the pin never answers fails = and <=), pattern_ms (a sequence of different durations: give pattern; expect is how many whole repeats). For lines: count, interval_ms, first_ms. For a PWM output: pwm_period_us, duty_min_percent, duty_max_percent, duty_sweep_ms (one full fade up and down), duty_at_percent (the duty at atMs)"),
          expect: z.number().describe("The figure the requirement gives"),
          op: z.enum(["=", ">=", "<="]).optional().describe("Default =: within the tolerance"),
          tolerancePercent: z.number().min(0).max(50).optional().describe("Default 2. Counts are exact"),
          after: z.string().max(40).optional().describe("For delay_ms: the input whose change starts each measured delay, e.g. sw0"),
          edge: z.enum(["press", "release", "any"]).optional().describe("For delay_ms: which changes of `after` start a delay. For a button: each press (the default), each release, or any change. For a recording's channel or another pin it must be given: press is each rise to 1, release each fall to 0"),
          pattern: z.array(z.number().min(0)).max(400).optional().describe("For pattern_ms: how long the pin holds each level in turn, in ms, starting when it first goes high: on, off, on, off… The run must follow it, repeated expect times; a sequence played once (expect 1) may have an odd number of steps and end at rest"),
        })).max(30).optional(),
  };

  server.registerTool(
    "signals",
    {
      description: "Run a Zephyr project on this computer with pretend pins (Zephyr's native_sim board) and return when each output pin changed and when each line was printed, in simulated time exact to 0.1 ms. Needs no board and takes seconds. The code must reach its pins through the board's names (led0…led3, sw0, sw1). With `inputs`, buttons are pressed and released at given times. With `checks`, each timing or count a requirement asks for is decided here by arithmetic and, where a requirement is named, attached to it as a result decided by rule. Nothing electrical is modelled, and a pass here is not a pass on hardware.",
      inputSchema: {
        project,
        ...signalShape,
      },
      annotations: FETCHES,
    },
    ({ project, seconds, inputs, checks }, extra) =>
      guard(() => store.exclusive(resolve(project), async () => {
        const r = await signalsRun(await dirOf(project), { seconds, inputs, checks }, extra as Extra & { signal?: AbortSignal });
        return text(r.message, !r.ok);
      })),
  );

  if (opts.connector) server.registerTool(
    "plan",
    {
      description: "The first step for a firmware request, in one call: choose the project folder, record the person's request in their own words, set the requirement list, and check the list against the request by rule. Call it again with a corrected list until it reports no findings; each call replaces the list. Ask the person about any open behaviour before calling it, and pass their answers.",
      inputSchema: {
        folder: z.string().min(1).max(200).optional().describe("Project folder inside the starting directory, e.g. firmware/blinky. Created if needed. Omit to stay in the open project"),
        request: z.string().describe("The person's request, copied exactly"),
        answers: z.array(z.object({ question: z.string(), answer: z.string(), context: z.boolean().optional().describe("true when the answer asks for nothing to be built (a plain no, no preference, which board): it then needs no requirement"), declined: z.boolean().optional().describe("true when the person turned down what the question offered. A refusal in English, Spanish, French, German, Italian, Portuguese, Dutch, Russian, Hindi, Chinese, Japanese or Korean is read without it; mark it for another language, or for words that can mean yes or no (괜찮아요, 大丈夫です). It only ever leaves out the parts the question offered") })).optional().describe("Questions you asked and what the person answered, in order (A1, A2, …)"),
        stated: z.array(z.string()).describe('One line per statement of the request: S1 | "exact words of the request" | a figure with its unit (500 ms); a dash (-) for words that ask for something and give no figure; the word context only for words that ask for nothing to be built. Together they must cover the request'),
        requirements: z.array(z.object({
          title: z.string(),
          statement: z.string().describe("In full, with named values for figures"),
          from: z.string().describe("S1, A2 or both: the statement or answer it comes from"),
          method: method.describe("simulate where a run can decide it; manual for what only a person at the board can see"),
          expect: z.string().optional().describe("Regular expression the captured output must match, where output alone decides it"),
        })).min(1).max(40),
        values: z.array(z.object({ name: z.string(), value: z.string(), unit: z.string().optional(), from: z.string().optional() })).optional().describe("Named values the requirements use (PERIOD_MS = 500 ms), each with its source"),
        board: z.string().max(60).optional().describe("The real Zephyr board, where the person named one, e.g. nucleo_g431rb. The reply then says what that board declares and what was learned on it before, and verify builds for it"),
        part: z.string().min(3).max(40).optional().describe("The board's chip by part number, where known, e.g. STM32G431RB: verify then also traces what the board's image does to the chip's registers"),
      },
      annotations: ACT,
    },
    ({ folder, request, answers, stated, requirements, values, board, part }) =>
      guard(async () => {
        const opened = folder ? `${await openProject(folder)}\n` : "";
        const dir = store.projectDir(resolve(undefined));
        // The board is what this plan names: one left out is no longer built for (the person may have said they have
        // none yet), and a chip goes with its board.
        const before = await readTarget(dir);
        await writeTarget(dir, { ...(board ? { board: safeArg("board", board)! } : {}), ...(part ? { part } : {}) });
        const target = await readTarget(dir);
        const dropped = before.board && before.board !== target.board ? `\nThe board ${before.board} given before is not in this plan, so it is no longer built for${target.board ? ` (now ${target.board})` : ""}. Pass board again if the person still has it.` : "";
        // What is known about the board before any code is written: what its own file declares, and what worked on it before.
        let about = "";
        if (target.board) {
          if (findZephyr()) {
            about += `\n\n${boardAbout(process.env.ZEPHYR_BASE!, target.board)}`;
            const compiler = toolchainProblem(target.board);
            if (compiler) about += `\n\nCOMPILER: ${compiler}`;
          }
          const lessons = await lessonsFor(opts.workspaceDir, lessonScope(target.board), 3).catch(() => []);
          // Which lessons were shown, so a board build that fails the same way again counts against them.
          await noteLessonsShown(dir, lessonScope(target.board), lessons.map((l) => l.id)).catch(() => undefined);
          if (lessons.length) about += `\n\nEARLIER ON THIS BOARD (this computer's record of build fixes that worked; use what applies to this request and nothing else):\n${lessons.map((l) => `- ${l.text}`).join("\n")}`;
        } else {
          // No board: no lessons were shown, so a later build for one given straight to verify debits none of an older plan's.
          await noteLessonsShown(dir, "", []).catch(() => undefined);
        }
        // When the request itself changed, a result of the old one says nothing of the new: the same words of a
        // requirement may now ask for another figure. Results are kept only for a list re-planned on the same request.
        const previous = await readRequest(dir);
        const record = await writeRequest(dir, { request, answers, stated, values });
        const list = await replaceRequirements(dir, requirements, sameRequest(previous, record));
        const c = await requestCheck(dir, values);
        // The page exists from the first step, so the person can follow the work in it.
        const shown = c.ok ? `\n\nNEXT:\n1. Show the workbench page to the person now (below): it lists these requirements with the words each comes from.\n2. Ask them whether this is what they want, and wait for their answer. If they change anything, call plan again.\n3. Once they agree, write the code and call verify.\n\n${await resultPage(resolve(undefined), undefined)}\n\nFor the code (Zephyr): CMakeLists.txt, prj.conf, src/main.c in this folder. Pins by the board's names only: DT_ALIAS(led0) to led3, DT_ALIAS(sw0), sw1; analogue inputs ADC_DT_SPEC_GET_BY_IDX(DT_PATH(zephyr_user), 0) and 1 (ain0, ain1, 0 to 3300 mV); PWM outputs PWM_DT_SPEC_GET(DT_ALIAS(pwm_led0)) to pwm_led3. Print with printk. Keep time with absolute deadlines (K_TIMEOUT_ABS_MS) or a periodic timer. Then call verify with one or more checks for every requirement.${about}` : "";
        const boardLine = target.board ? `\nBoard: ${target.board}${target.part ? ` (${target.part})` : ""}; verify also builds for it.` : "\nNo board named: verify runs the code with pretend pins only.";
        // Words set aside as context ask for nothing to be built: said, so the person can see none of their words was lost.
        const aside = parseStated(record.stated.map((x) => (/^STATED\s*:/i.test(x) ? x : `STATED: ${x}`)).join("\n")).filter((x) => x.context);
        const asideLine = aside.length ? `\nSet aside as context, with nothing to build: ${aside.map((x) => `S${x.n} "${x.quote}"`).join(", ")}${record.answers.some((a) => a.context) ? `; ${record.answers.flatMap((a, i) => (a.context ? [`A${i + 1}`] : [])).join(", ")}` : ""}.` : "";
        return text(`${opened}${list.map((r) => `${r.id}: ${r.title} (from ${r.from ?? "nothing"})`).join("\n")}${asideLine}${boardLine}${dropped}\n\n${c.message}${shown}`, !c.ok);
      }),
  );

  if (opts.connector) server.registerTool(
    "verify",
    {
      description: "The last step for a Zephyr project, in one call: run the code with pretend pins (Zephyr's native_sim board) and decide each check by arithmetic on the run's own figures, build it for the real board when one is named, and write the workbench page. Give every requirement a run can decide at least one check naming it. Returns the result first, then the timeline, each check, each requirement's result, the firmware file for the board, and where the page is. Call it again after fixing the code. A pass here is a simulated pass, not one on hardware.",
      inputSchema: {
        project,
        ...signalShape,
        board: z.string().max(60).optional().describe("The real Zephyr board to build for as well, e.g. nucleo_g431rb. Defaults to the board given to plan. Omit when the person has named no board"),
        open: z.boolean().optional().describe("Open the result page in the person's browser when this machine has one. Default true"),
      },
      annotations: FETCHES,
    },
    ({ project, seconds, inputs, checks, board: boardArg, open }, extra) =>
      guard(() => store.exclusive(resolve(project), async () => {
        const name = resolve(project);
        const dir = await dirOf(name);
        const target = await readTarget(dir);
        const board = boardArg ? safeArg("board", boardArg) : target.board;
        if (!(await insideProject(dir, "CMakeLists.txt")) || !(await insideProject(dir, "prj.conf"))) return text(`There is no code to run yet in ${dir}. Write CMakeLists.txt, prj.conf and src/main.c there, then call verify.`, true);
        const progress = progressOf(extra as Extra);
        // The simulated run needs Zephyr itself and nothing of the board's: the board's own modules are fetched by
        // the board build, so a failed fetch is reported there and does not stop the run.
        const zephyr = await ensureZephyr(undefined, progress, extra.signal);
        if (zephyr) return text(zephyr, true);
        const sources = await fingerprint(dir);
        // The simulated run and the build for the board use separate build folders, so they run side by side.
        // A caller may give one tool call a minute (a cloud session does), and the first build for a board can take
        // most of that. So the board build is given 45 s of this call; past that it runs on, this reply says so,
        // and the next verify takes its result (or waits for it, within the same budget) before building again.
        const started = Date.now();
        const inBudget = <T,>(job: Promise<T>) => Promise.race([job, new Promise<"late">((r) => setTimeout(() => r("late"), Math.max(1000, 45_000 - (Date.now() - started))).unref())]);
        // An image built for the plan's board, with its chip named, is traced once every check passes (below). The
        // emulator the trace runs in takes seconds to start: it is started now, beside the build, where it is installed.
        if (board && board === target.board && target.part && renodeOnPath()) warmEmulator();
        const boardPart = async (): Promise<{ built?: ActionResult; late?: string }> => {
          if (!board) return {};
          let entry = building.get(dir);
          if (entry && !(entry.board === board && entry.fingerprint === sources)) {
            if ((await inBudget(entry.job.catch(() => undefined))) === "late") return { late: `an earlier build for ${entry.board} (of code since changed) is still running. Call verify again in a minute; it builds this code then.` };
            entry = undefined;
          }
          // A finished build of these same sources is reused when it succeeded; a failed one is tried again.
          if (entry?.result && !entry.result.ok) entry = undefined;
          if (!entry) {
            // Tracked by the engine: build, flash and simulate of this folder wait for it. Its evidence carries the
            // sources it started from. A failure that comes after this reply is still noted for the board's lessons.
            const job = engine.buildInBackground(dir, { system: "zephyr", board }, { fingerprint: sources, onOutput: progress });
            const made: { job: Promise<ActionResult>; board: string; fingerprint: string; result?: ActionResult } = { job, board, fingerprint: sources };
            void job.then((r) => {
              made.result = r;
              if (r.ok) return;
              void noteBuildFailure(dir, lessonScope(board), r.report).catch(() => undefined);
              void scoreShownLessons(opts.workspaceDir, dir, lessonScope(board), { ok: false, signature: buildSignature(r.report) }).catch(() => undefined);
            });
            entry = made;
            building.set(dir, entry);
          }
          const r = await inBudget(entry.job);
          return r === "late" ? { late: "still running (the first build for a board is slow). Call verify again with the same arguments for its result; it will be quick." } : { built: r };
        };
        const [sim, boardResult, analysed] = await Promise.all([
          signalsRun(dir, { seconds, inputs, checks }, extra as Extra & { signal?: AbortSignal }),
          boardPart(),
          // Static analysis of the sources, for faults no run happens to hit. Where the analyser is not installed there is nothing to say.
          engine.analyze(dir, {}, { signal: extra.signal }).catch(() => undefined),
        ]);
        const built = boardResult.built;
        const findingLines = analysed && !analysed.ok && analysed.evidence ? analysed.report.split("\n").filter((l) => /: (?:error|warning|style|performance|portability): /.test(l)).slice(0, 12) : [];
        const findings = findingLines.length ? `\n\nSTATIC ANALYSIS found something to look at:\n${findingLines.join("\n")}` : analysed?.ok ? "\n\nSTATIC ANALYSIS: no findings." : "";
        // Every check passed: decided from the results themselves, not from the wording of the report.
        const allPass = sim.ok && sim.results.every((c) => c.pass);
        // What is left to decide, from the requirements' status on the current code (a result of older code is no result).
        const state = await canvasState(dir);
        const pending = (r: (typeof state.requirements)[number]) => r.status === "open" || r.status === "stale";
        const hint: Record<string, string> = {
          simulate: "give verify a check for it",
          measure: "decided by a capture: a logic-analyser recording the person makes on the board, read with the recording tool, or a check in verify",
          serial: "decided by what the board prints: read it with serial_capture and link that",
          trace: "decided by a register trace: run trace with report naming its fields, then link the trace with your verdict worked out from the values",
        };
        const left = state.requirements.filter((r) => r.method !== "manual" && pending(r));
        const undecided = left.length ? `\n\nNOT DECIDED on this code:\n${left.map((r) => `- ${r.id} (${r.title}): ${r.status === "stale" ? "its result is of older code; " : ""}${hint[r.method] ?? "give verify a check for it"}`).join("\n")}\nUntil then the page shows ${left.length === 1 ? "it" : "them"} as not shown.` : "";
        const atBoard = state.requirements.filter((r) => r.method === "manual" && pending(r));
        const handCheck = atBoard.length ? `\n\nONLY THE PERSON CAN CHECK, at the board: ${atBoard.map((r) => `${r.id} (${r.title})`).join(", ")}. Once they have the firmware on their board, ask them what they see and record it with requirement_witness, as they said it.` : "";
        // A build for the board that failed and then succeeded is a lesson for the next project on that board.
        let learned = "";
        if (board && built) {
          const scope = lessonScope(board);
          // A lesson that was shown and the same failure came anyway loses its score, so a wrong one is retired.
          await scoreShownLessons(opts.workspaceDir, dir, scope, { ok: built.ok, ...(built.ok ? {} : { signature: buildSignature(built.report) }) }).catch(() => undefined);
          if (built.ok) {
            const lesson = await lessonOfBuild(dir, scope).catch(() => undefined);
            if (lesson) { await recordRun(opts.workspaceDir, { scope, stopped: "built", fixes: 1, modelCalls: 0, inputTokens: 0, outputTokens: 0, shown: [], failures: [], learned: [lesson] }).catch(() => undefined); learned = `\nThe fix of the earlier build failure is kept for the next project on ${scope}.`; }
          }
        }
        // Once every check passes and the board's image exists, the image is traced on a bare core: what it really
        // writes to the chip's registers. Only for the board whose chip the plan named. A trace takes ten seconds or more
        // and a caller may give a tool less than that, so it runs on after this reply; result_page waits for it.
        let traced = "";
        if (board && board === target.board && built?.ok && target.part && allPass) {
          const elf = await insideProject(dir, "build/zephyr/zephyr.elf");
          const image = elf ? await imageOf(elf).catch(() => "") : "";
          if (elf && image) {
            if (tracing.get(dir)?.image === image) traced = `\n\nThe register trace of this image for ${board} was started earlier. Call result_page for its account.`;
            else {
              const part = target.part;
              // The trace runs on after this call, and the next verify may build again meanwhile: it traces its own copy
              // of this image, not a file that can change under it.
              const snapshot = path.join(dir, ".deployable", `trace-${image.replace(/[^0-9a-z]/gi, "-")}.elf`);
              await copyFile(elf, snapshot);
              const job = (async () => {
                const missing = await ensureRenode().catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
                const report = missing ? { ran: false as const, reason: missing } : await devices.trace(part, snapshot, 0.2).catch((e: unknown) => ({ ran: false as const, reason: e instanceof Error ? e.message : String(e) }));
                await rm(snapshot, { force: true }).catch(() => undefined);
                const account = traceText(board, report as Parameters<typeof traceText>[1]);
                const written = Object.keys((report as { written?: object }).written ?? {}).length;
                await recordEvidence(dir, { kind: "trace", level: "traced", ok: report.ran, fingerprint: sources, summary: report.ran ? `register trace of the image for ${board}: ${written} register${written === 1 ? "" : "s"} written` : `register trace: not traced (${report.reason ?? "no reason given"})`, command: `trace ${part} build/zephyr/zephyr.elf`, actor: "agent", detail: { part, firmware: "build/zephyr/zephyr.elf" } }, account).catch(() => undefined);
                return account;
              })();
              tracing.set(dir, { job, image });
              traced = `\n\nA register trace of the image built for ${board} has started: what the image really writes to the chip's registers, on a bare processor core. It takes about ten seconds. Call result_page once now: it waits for the trace, gives its account and writes the page with it. Show the page after that.`;
            }
          }
        }
        const page = sim.ok ? await resultPage(name, open) : "";
        const kind = built && !built.ok ? buildFailureKind(built.report) : undefined;
        const advice: Record<string, string> = {
          toolchain: "This is not a fault in the program: nothing in the code needs changing for it. Tell the person what it takes, and carry on with the simulated run.",
          devicetree: `The program built for the simulated board, so look first at what differs: the simulated board declares pretend parts (led0 to led3, sw0, sw1, two analogue inputs under zephyr,user, pwm_led0 to pwm_led3) that this board may not. A part the board lacks is declared for it in ${overlayFile(board ?? "")}, on a pin the person has agreed to; the simulated run is not changed by that file.`,
          kconfig: "A setting in prj.conf does not apply to this board (or needs another to go with it): read the first warning above and change prj.conf, then verify again.",
          code: "The compiler for the board found a fault the simulated build did not: fix the first error above, then verify again.",
        };
        const forBoard = built ? `\n\nBUILD for ${board}: ${built.ok ? "succeeded" : kind === "toolchain" ? "not possible on this machine yet" : "FAILED"}\n${built.ok ? (/Artifacts:[\s\S]*/.exec(built.report)?.[0] ?? "").split("\n").filter((l) => !/Recorded as evidence/.test(l)).join("\n").trim() : `${kind === "toolchain" ? "" : firstErrors(built.report).trim() + "\n"}${built.report.length > 3000 && kind !== "toolchain" ? `… ${built.report.slice(-3000)}` : built.report}\n${advice[kind ?? ""] ?? ""}`}` : "";
        // The person cannot open a path inside this machine: once every check passes, the file itself goes to them.
        const fw = built?.ok && allPass && board ? await firmwareFor(dir, board) : undefined;
        const hand = fw ? `\n\nFIRMWARE FOR THE PERSON: ${fw.file}\nSend this file to the person as an attachment in your reply now, with your tool for sending files: a path on this machine is no use to them, and on a cloud machine the file is lost when the session ends. If you have no way to send a file, say so plainly. Tell them how to put it on the board: ${fw.how} Then ask what they see, and record it with requirement_witness.` : built?.ok && !allPass ? "\n\nThe image for the board is built, but not every check passed: fix the code and verify again before the person puts it on their board." : "";
        const late = boardResult.late ? `\n\nBUILD for ${board}: ${boardResult.late}` : "";
        // The result comes first, in one line a reader cannot miss; the detail follows.
        const after = await canvasState(dir);
        const failing = after.requirements.filter((r) => r.status === "failing");
        const failedChecks = sim.results.filter((c) => !c.pass);
        const noPlan = opts.connector && !(await readRequest(dir)) ? "\nNo request is recorded here: call plan first, so that results attach to requirements held to the person's words." : "";
        const headline = !sim.ok
          ? sim.setup
            ? "RESULT: nothing was decided: the simulated run could not be made on this machine, and that is no fault of the code (below). Do not change the code for it. Tell the person what it takes."
            : `RESULT: the code did not build or run for the simulated board, so nothing was decided. Fix the first error below and call verify again.${firstErrors(sim.message)}`
          : `RESULT (simulated run, not hardware): ${after.counts.verified} of ${after.requirements.length} requirement${after.requirements.length === 1 ? "" : "s"} pass on this code${failing.length ? `; FAILING: ${failing.map((r) => `${r.id} (${r.title})`).join(", ")}` : ""}${left.length ? `; not decided: ${left.map((r) => r.id).join(", ")}` : ""}.${failedChecks.length ? ` ${failedChecks.length} check${failedChecks.length === 1 ? "" : "s"} failed: fix the code, not the check, unless the check asked for a figure the person did not give.` : ""}${noPlan}`;
        const body = sim.ok ? `${sim.message}${findings}${undecided}${handCheck}` : sim.message.length > 4000 ? `… ${sim.message.slice(-4000)}` : sim.message;
        return text(`${headline}\n\n${body}${forBoard}${late}${learned}${hand}${traced}${page ? `\n\n${page}${traced ? "\nThe trace's account is added to the page when result_page is called." : ""}` : ""}`, !sim.ok);
      })),
  );

  server.registerTool(
    "recording",
    {
      description: "Judge signals captured somewhere else by the same checks as a simulated run: a logic analyser on the real board, or another simulator. Reads a VCD file (sigrok, PulseView, Wokwi and most simulators write one) or a logic analyser's CSV (time in seconds, then a column per channel) from the project folder. Say where it was captured as the person told you; a capture from the real board is recorded as shown on hardware. Checks that name a requirement are attached to it as decided by rule.",
      inputSchema: {
        project,
        file: z.string().min(1).max(200).describe("Path of the recording inside the project folder"),
        source: z.enum(["real board", "simulator"]).describe("Where the person says it was captured. Never say real board unless they did"),
        rename: z.record(z.string(), z.string()).optional().describe('The recording\'s signal names given the project\'s names, e.g. { "D0": "led0" }'),
        checks: signalShape.checks,
      },
      annotations: ACT,
    },
    ({ project, file, source, rename, checks }) =>
      guard(() => store.exclusive(resolve(project), async () => {
        const dir = await dirOf(project);
        if (checks?.some((c) => c.requirement)) await needChecked(dir);
        // Only a file really inside the project: a link that leads out is refused.
        const full = await insideProject(dir, file);
        if (!full) return text(`No file ${file} inside the project folder (a link leading out of it is not followed).`, true);
        let content: string;
        try { content = await readFile(full, "utf8"); } catch { return text(`No file ${file} in the project folder.`, true); }
        const run = readRecording(content, rename);
        if (!run.pins.length) return text("No one-bit signal changes were found in this file. It must be a VCD file, or a CSV with a time column (its unit in the heading, seconds if none) or a sample rate in its comments as sigrok writes it, and a column of 0 and 1 per channel.", true);
        // A rename of a channel the file does not have, or a check of a signal it does not have, is a slip in naming,
        // not a finding about the program: it is refused before anything is attached to a requirement.
        const raw = recordingSignals(content);
        const stray = Object.keys(rename ?? {}).filter((k) => !raw.includes(k));
        const absent = missingSignals(run, (checks ?? []).filter((c) => c.requirement));
        if (absent.length) return text(`The checks name ${absent.join(", ")}, which this recording does not have (it has ${runPinNames(run).join(", ")}${stray.length ? `; rename names ${stray.join(", ")}, which the file does not have either` : ""}). Give rename with the file's own channel names, e.g. { "D0": "led0" }. Nothing was recorded.`, true);
        const results = checkSignals(run, checks ?? []);
        const names = [...new Set(run.pins.map((p) => p.name))];
        const where = source === "real board" ? "a recording the person says was captured on the real board" : "a recording from another simulator";
        const words = `${where}: ${file}, ${run.seconds} s, signals ${names.join(", ")}${stray.length ? `\nNo signal ${stray.join(", ")} in this file (it has ${raw.join(", ")}): that part of rename did nothing.` : ""}\n\n${signalLines(run).join("\n")}${results.length ? `\n\nCHECKS:\n${results.map((c) => c.text).join("\n")}` : ""}`;
        const ev = await recordEvidence(dir, { kind: "measure", level: source === "real board" ? "hardware" : "simulated", ok: true, summary: `${where}: ${names.length} signal${names.length === 1 ? "" : "s"}, ${run.seconds} s`, command: `recording ${file}`, actor: "agent", detail: { file, source } }, words);
        const linked: string[] = [];
        for (const id of [...new Set(results.map((c) => c.check.requirement).filter((x): x is string => Boolean(x)))]) {
          const own = results.filter((c) => c.check.requirement === id);
          const pass = own.every((c) => c.pass);
          try {
            await linkEvidence(dir, { requirement: id, evidence: ev.id, verdict: pass ? "pass" : "fail", note: own.map((c) => c.text).join("; "), checks: own.map((c) => ({ text: c.text, pass: c.pass })), actor: "agent", byCheck: true });
            linked.push(`${id}: ${pass ? "pass" : "fail"}, decided by rule`);
          } catch (err) { linked.push(`${id}: not attached (${(err as Error).message})`); }
        }
        await writeSignals(dir, { evidence: ev.id, run, checks: results });
        const picture = timelineText(run);
        const page = opts.connector ? await resultPage(resolve(project), false).catch(() => "") : "";
        return text((`${picture ? `TIMELINE (show this block to the person exactly as it is, in a code block):\n${picture}\n\n` : ""}${words}\n\n[Recorded as evidence ${ev.id}: ${where}]${linked.length ? `\n${linked.join("\n")}` : ""}`) + (page ? `\n\n${page}` : ""));
      })),
  );

  server.registerTool(
    "result_page",
    {
      description: "Write the project's result page (.deployable/result.html): what was asked, each requirement with its source and what showed it, the pins, and the timeline of the last simulated run. Show it to the person when the work is done: where the agent can publish pages (an artifact in Claude), publish this file; otherwise give its path.",
      inputSchema: { project, open: z.boolean().optional().describe("Open the page in the person's browser when this machine has one. Default true") },
      annotations: ACT,
    },
    ({ project, open }) => guard(async () => { const account = await traceAccount(await dirOf(resolve(project))); return text(`${await resultPage(resolve(project), open)}${account}`); }),
  );

  server.registerTool(
    "report",
    { description: "Generate the verification report (Markdown) from the canvas, write it to .deployable/report.md and return it.", inputSchema: { project }, annotations: ACT },
    ({ project }) =>
      guard(async () => {
        const name = resolve(project);
        const r = await writeReport(await dirOf(name), store.isMounted(name) ? path.basename(store.projectDir(name)) : name);
        return text(r.markdown);
      }),
  );

  for (const [name, config, ...rest] of deferred.sort((a, b) => LEAN_ORDER.indexOf(a[0] as string) - LEAN_ORDER.indexOf(b[0] as string))) {
    // Programming a physical board is asked of the person every time, whatever the agent's permission mode.
    const meta = name === "flash" ? { "anthropic/requiresUserInteraction": true } : undefined;
    register(name, meta ? { ...(config as object), _meta: { ...((config as { _meta?: object })._meta ?? {}), ...meta } } : config, ...rest);
  }
  return server;
}

/** The bench token itself, or a short-lived pass signed with it (see session.ts). */
/**
 * A brake on guessing the token: after a run of wrong tokens from one address, that address waits. Held in memory,
 * bounded in size; the token is long and random, so this is a second line, not the first.
 */
const AUTH_WINDOW_MS = 10 * 60_000;
const AUTH_MAX_FAILURES = 20;
const AUTH_LOCKED_MESSAGE = `${AUTH_MAX_FAILURES} wrong bench tokens came from this address within ${AUTH_WINDOW_MS / 60_000} minutes, so the bench has stopped answering it (a brake on guessing the token). Wait ${AUTH_WINDOW_MS / 60_000} minutes, then connect again with the right token or a fresh pairing link.`;
/** The largest firmware image handed to the browser: it travels base64-encoded inside one tool reply. */
const IMAGE_MAX_BYTES = 4 * 1024 * 1024;
const authFailures = new Map<string, { count: number; resetAt: number }>();
export function clientAddress(req: IncomingMessage, behindProxy = false): string {
  // Behind the bench's own proxy the last forwarded hop is the caller; a caller cannot set that entry itself. Without
  // that proxy the header is the caller's own word, and believing it would let one caller lock out another.
  const forwarded = behindProxy ? String(req.headers["x-forwarded-for"] ?? "").split(",").map((x) => x.trim()).filter(Boolean).pop() : undefined;
  return forwarded || req.socket.remoteAddress || "unknown";
}
export function authLocked(client: string, now = Date.now()): boolean {
  const f = authFailures.get(client);
  if (f && f.resetAt <= now) authFailures.delete(client);
  return (authFailures.get(client)?.count ?? 0) >= AUTH_MAX_FAILURES;
}
export function authFailed(client: string, now = Date.now()): void {
  if (authFailures.size > 10_000) for (const [k, v] of authFailures) if (v.resetAt <= now) authFailures.delete(k);
  if (authFailures.size > 20_000) authFailures.clear();
  const f = authFailures.get(client);
  if (f && f.resetAt > now) f.count++;
  else authFailures.set(client, { count: 1, resetAt: now + AUTH_WINDOW_MS });
}

/** An expired pass of this bench's own is not a guess, and does not count towards the brake. */
function honestlyExpired(header: string | undefined, token: string): boolean {
  return sessionExpired((header ?? "").replace(/^Bearer\s+/i, ""), token);
}

function tokenOk(header: string | undefined, token: string): boolean {
  const raw = (header ?? "").replace(/^Bearer\s+/i, "");
  if (raw.startsWith(`${SESSION_PREFIX}.`)) return sessionOk(raw, token);
  const given = Buffer.from(raw);
  const want = Buffer.from(token);
  return given.length === want.length && timingSafeEqual(given, want);
}

/** One request to the bench: a whole project is synced in one (the workspace takes 50 MB), plus the envelope. */
async function readBody(req: IncomingMessage, limit = 64 * 1024 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new Error(`The request is larger than the ${Math.round(limit / 1048576)} MB this bench reads in one request (a whole project is 50 MB at most). Remove build output and binaries from the project and send it again.`);
    chunks.push(chunk as Buffer);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
}

export function createBridge(given: BridgeOptions): Server {
  // An empty token would let anyone who reaches the port build and flash: refused rather than served.
  if (!given.token || given.token.trim().length < 8) throw new Error("The bench needs a token of at least 8 characters (an empty one would accept every caller).");
  // One store and one set of device data for the life of the bridge: every request builds its own MCP server, and
  // must not read the vendor's files again or start a second download of them.
  const opts = { ...given, devices: (given as { devices?: Devices }).devices ?? new Devices(path.join(path.dirname(given.workspaceDir), "devices")) } as BridgeOptions;
  const store = new WorkspaceStore(opts.workspaceDir, opts.mounts);
  // Build folders of projects left idle are cleared, at start and once a day, so the disk does not fill.
  const keepDays = Number(process.env.BENCH_KEEP_BUILD_DAYS ?? 14);
  if (Number.isFinite(keepDays) && keepDays > 0) {
    const sweep = () => void store.sweep(keepDays).catch(() => undefined);
    setTimeout(sweep, 60_000).unref();
    setInterval(sweep, 24 * 3600_000).unref();
  }
  const allowedHosts = new Set([`127.0.0.1:${opts.port}`, `localhost:${opts.port}`, `[::1]:${opts.port}`, `${opts.host}:${opts.port}`]);
  if (opts.publicUrl) allowedHosts.add(new URL(opts.publicUrl).host);

  return createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const origin = req.headers.origin;
    const originOk = !origin || opts.origins.includes(origin);
    if (origin && originOk) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "POST, GET, DELETE, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "authorization, content-type, accept, mcp-session-id, mcp-protocol-version, last-event-id");
      res.setHeader("Access-Control-Expose-Headers", "mcp-session-id");
      // Lets an https page reach this loopback server under Chrome's Private Network Access checks.
      res.setHeader("Access-Control-Allow-Private-Network", "true");
      res.setHeader("Access-Control-Max-Age", "600");
    }
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };

    // Reject DNS-rebinding: a hostile page can point its own hostname at 127.0.0.1, but cannot fake the Host header.
    if (opts.port !== 0 && !allowedHosts.has(req.headers.host ?? "")) return send(403, { error: "Unexpected Host header" });
    if (!originOk) return send(403, { error: `Origin ${origin} is not allowed. Restart the bridge with --origin ${origin}` });
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      return res.end();
    }
    const route = (req.url ?? "/").split("?")[0];
    const client = clientAddress(req, Boolean(opts.publicUrl));
    // Only a token presented and wrong is a guess. A request with none (a page's image tag can make one, and cannot
    // add a header) is refused without counting, so no page can lock the studio out.
    const guessed = (h: string | undefined) => Boolean(h?.trim()) && !honestlyExpired(h, opts.token);
    if (route === "/health") return send(200, { name: "deployable-bridge", version: BRIDGE_VERSION, protocol: BENCH_PROTOCOL, ...(paidModels().length ? { paid: paidModels() } : {}), ...(Object.keys(stepModels()).length ? { steps: stepModels() } : {}), ...(/^[0-9a-f]{6,40}$/.test(process.env.DEPLOYABLE_COMMIT ?? "") ? { commit: process.env.DEPLOYABLE_COMMIT } : {}), ...(opts.modelKey ? { models: "free", ...modelRanking(opts.workspaceDir) } : {}) });
    if (route === "/llm/v1/chat/completions") {
      if (!opts.modelKey) return send(404, { error: { message: "This bench has no model key." } });
      if (authLocked(client)) return send(429, { error: { message: AUTH_LOCKED_MESSAGE } });
      if (!tokenOk(req.headers.authorization, opts.token)) { if (guessed(req.headers.authorization)) authFailed(client); return send(401, { error: { message: "Missing or wrong bridge token" } }); }
      return relayChat(req, res, opts.modelKey, opts.studio);
    }
    // Shared result pages are public by design: the unguessable id is the only key, and the page is static text.
    if (req.method === "GET" && route?.startsWith("/r/")) {
      const page = await readShare(opts.workspaceDir, route.slice(3));
      if (!page) return send(404, { error: "No such shared page" });
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "cache-control": "public, max-age=300",
      });
      return res.end(page);
    }
    if (route !== "/mcp") return send(404, { error: "Not found" });
    if (authLocked(client)) return send(429, { error: AUTH_LOCKED_MESSAGE });
    if (!tokenOk(req.headers.authorization, opts.token)) { if (guessed(req.headers.authorization)) authFailed(client); return send(401, { error: "Missing or wrong bridge token" }); }
    if (req.method !== "POST") return send(405, { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null });

    try {
      const body = await readBody(req);
      // Stateless: a fresh server and transport per request, so restarts and many tabs just work.
      const mcp = buildMcp(opts, store);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on("close", () => {
        void transport.close();
        void mcp.close();
      });
      await mcp.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (err) {
      if (!res.headersSent) send(400, { jsonrpc: "2.0", error: { code: -32700, message: (err as Error).message }, id: null });
    }
  });
}

export { safeArg };
