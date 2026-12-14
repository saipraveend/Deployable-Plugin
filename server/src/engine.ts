import path from "node:path";
import { noSerialPortText, notSupportedText, zephyrInstallLimit } from "./support.js";
import { analyze, pickAnalyzer, type Analyzer } from "./analyze.js";
import { boardFilesChanged, detectBuildSystem, detectToolchains, ensureToolchain, ensureZephyr, explainBuildFailure, foreignWestNote, hostTestProblem, installsFinished, planBuild, planFlash, renodeOnPath, runSteps, safeArg, type BuildAction, type BuildSystem } from "./build.js";
import { cleanOutput } from "./clean.js";
import { STEP_NAME, recordEvidence, type Actor, type Evidence, type EvidenceKind, type EvidenceLevel } from "./canvas.js";
import { scpiExchange, type Instrument } from "./scpi.js";
import { captureSerial } from "./serial.js";
import { DATA_NOTE, shownData } from "./signals.js";
import { simulate, type SimEngine } from "./simulate.js";
import { readTarget } from "./target.js";
import { artifactsIn, insideProject } from "./workspace.js";

/**
 * Every action the bench can perform, independent of how it is asked for. The MCP
 * server and the VS Code extension are thin adapters over this class. Each action
 * that produces proof appends an entry to the project's evidence ledger.
 */

export interface EngineOptions {
  instruments: Instrument[];
  allowFlash: boolean;
  allowScpiWrite: boolean;
}

export interface ActionContext {
  signal?: AbortSignal;
  /** Live output, for a terminal or output panel. */
  onOutput?: (chunk: string) => void;
  /** Who asked: recorded in the ledger. */
  actor?: Actor;
  /**
   * The sources the action started from. A build takes a while, and the code can change under it: its evidence is
   * to say what it was built from, not what the folder holds when it ends.
   */
  fingerprint?: string;
}

export interface ActionResult {
  ok: boolean;
  report: string;
  evidence?: Evidence;
}

export interface BuildParams {
  system?: BuildSystem;
  action?: BuildAction;
  /** Zephyr: the board; defaults to the one given to plan. */
  board?: string;
  environment?: string;
}

export interface FlashParams {
  system?: BuildSystem;
  port?: string;
  environment?: string;
  /** Zephyr: which of the board's flash runners to use (openocd, jlink, pyocd, ...), and which probe by its serial number, where there is a choice. */
  runner?: string;
  probeId?: string;
}

/** The program a flash runner needs on this machine, and where to get it. */
const HOST_TOOLS: [RegExp, string][] = [
  [/STM32_Programmer_CLI/, "STM32CubeProgrammer, from st.com (its STM32_Programmer_CLI must be on the PATH)"],
  [/\bopenocd\b/i, "OpenOCD (apt install openocd, or brew install openocd)"],
  [/\bnrfjprog\b/, "the nRF Command Line Tools, from nordicsemi.com"],
  [/\bnrfutil\b/, "nrfutil, from nordicsemi.com"],
  [/JLink/, "the SEGGER J-Link Software, from segger.com"],
  [/\bpyocd\b/i, "pyOCD (pip install pyocd)"],
  [/esptool/, "esptool (pip install esptool)"],
  [/\bbossac\b/, "BOSSA (apt install bossa-cli, or brew install bossa)"],
  [/dfu-util/, "dfu-util (apt install dfu-util, or brew install dfu-util)"],
  [/picotool/, "picotool, from the Raspberry Pi pico-sdk tools"],
  [/teensy_loader_cli/, "teensy_loader_cli, from pjrc.com"],
  [/LinkServer/, "LinkServer, from nxp.com"],
];

/** Where a flash failed for want of a program on this machine: which, and how to get it. */
export function missingFlashTool(output: string): string | undefined {
  // As west says it ("required program X not found"), or as Python does when it starts a program that is not there.
  const named = /required program ([\w.+-]+) not found|No such file or directory: '([\w.+-]+)'/.exec(output);
  const program = named?.[1] ?? named?.[2];
  if (!program) return undefined;
  const hint = HOST_TOOLS.find(([re]) => re.test(program))?.[1];
  return `Flashing needs ${program}, which is not installed on this machine${hint ? `: install ${hint}` : ""}. Then flash again. To use another way the board can be programmed, pass runner (Zephyr's name for it, as listed for this board in build/zephyr/runners.yaml).`;
}

export interface SimulateParams {
  engine: SimEngine;
  machine: string;
  firmware?: string;
  seconds?: number;
  uart?: string;
  /** Renode only: the SysTick clock the firmware counts time by (see SimRequest.systickHz). */
  systickHz?: number;
  /** Text sent to the firmware's console after it has started (see SimRequest.send). */
  send?: string;
  sendAfterMs?: number;
}

const firstLine = (s: string) => s.trim().split("\n").find((l) => l.trim())?.trim().slice(0, 160) ?? "";

/** Which installed tools matter for each kind of evidence. */
const TOOLS_FOR: Partial<Record<EvidenceKind, string[]>> = {
  build: ["arm-none-eabi-gcc", "gcc", "pio", "west", "idf.py", "cmake", "cargo"],
  test: ["gcc", "pio", "cmake", "cargo"],
  analyze: ["cppcheck"],
  simulate: ["qemu-system-arm", "renode"],
};

export class Engine {
  private versions?: Promise<Map<string, string>>;
  private versionsAfter = -1;
  /** Work on a folder still running in the background (verify's build for the board), by folder. */
  private pending = new Map<string, Promise<void>>();

  constructor(readonly opts: EngineOptions) {}

  /**
   * Registers work on a folder that runs on after the call that started it (a build for the board that outlives
   * verify). Until it settles, build, flash and simulate of that folder wait for it rather than work in the same
   * build folder at the same time, or program an image that is half written.
   */
  track(dir: string, job: Promise<unknown>): void {
    const key = path.resolve(dir);
    // Taken off as the job settles, before whoever awaits the job goes on: busy() is then already false for them.
    const clear = () => { if (this.pending.get(key) === settled) this.pending.delete(key); };
    const settled: Promise<void> = job.then(clear, clear);
    this.pending.set(key, settled);
  }

  /**
   * A build of the folder that runs in the background: build, registered with track. It never rejects (a build
   * that cannot start, such as for a board name that is refused, is a failed result): a background job's rejection
   * that nothing awaits in time would stop this process.
   */
  buildInBackground(dir: string, p: BuildParams, ctx: ActionContext = {}): Promise<ActionResult> {
    const job = this.build(dir, p, ctx).catch((e: unknown): ActionResult => ({ ok: false, report: e instanceof Error ? e.message : String(e) }));
    this.track(dir, job);
    return job;
  }

  /** Whether background work on the folder is still running. */
  busy(dir: string): boolean {
    return this.pending.has(path.resolve(dir));
  }

  /** Waits for background work on the folder. False when the caller stopped waiting first. */
  private async idle(dir: string, ctx: ActionContext): Promise<boolean> {
    const job = this.pending.get(path.resolve(dir));
    if (!job) return true;
    ctx.onOutput?.("Waiting for the build of this folder that is still running…\n");
    if (ctx.signal?.aborted) return false;
    let stop: (() => void) | undefined;
    const stopped = new Promise<false>((resolve) => { stop = () => resolve(false); ctx.signal?.addEventListener("abort", stop, { once: true }); });
    const done = await Promise.race([job.then(() => true as const), stopped]);
    if (stop) ctx.signal?.removeEventListener("abort", stop);
    return done;
  }

  private static readonly BUSY: ActionResult = { ok: false, report: "A build of this folder started earlier (by verify) is still running, and this call stopped waiting for it. Nothing was done; call again in a minute." };

  /** Versions of the installed tools, looked up again after an install. A result is only reproducible if you know what produced it. */
  private toolVersions(kind: EvidenceKind, detail: Evidence["detail"]): Promise<string> {
    if (this.versionsAfter !== installsFinished()) { this.versions = undefined; this.versionsAfter = installsFinished(); }
    this.versions ??= detectToolchains().then((tools) => new Map(tools.filter((t) => t.version).map((t) => [t.command, t.version!])));
    return this.versions.then((map) => {
      let wanted = TOOLS_FOR[kind] ?? [];
      // Name only what was used where that is known.
      if (kind === "simulate") wanted = [detail.engine === "renode" ? "renode" : "qemu-system-arm"];
      if (typeof detail.system === "string" && ["platformio", "zephyr", "espidf", "cmake", "cargo"].includes(detail.system)) {
        const own = { platformio: "pio", zephyr: "west", espidf: "idf.py", cmake: "cmake", cargo: "cargo" }[detail.system as "platformio"];
        wanted = wanted.filter((w) => w === own || w.endsWith("gcc"));
      } else if (detail.system === "make") wanted = wanted.filter((w) => w.endsWith("gcc"));
      return wanted.filter((w) => map.has(w)).map((w) => map.get(w)!.replace(/\s+/g, " ").slice(0, 90)).join("; ");
    });
  }

  private async finish(
    dir: string | undefined,
    ctx: ActionContext,
    kind: EvidenceKind,
    level: EvidenceLevel,
    result: { ok: boolean; report: string; brief?: string },
    summary: string,
    command: string,
    detail: Evidence["detail"],
    /**
     * What the program or the device itself wrote, apart from this bench's words around it (the command line, the
     * settings). A requirement's output pattern is matched against this alone, so that it cannot pass on the
     * bench's own text: a baud rate in the heading is not a baud rate the device printed.
     */
    own?: string,
  ): Promise<ActionResult> {
    // The caller gets the short form; the ledger keeps everything, so requirement patterns match the full output.
    const shown = result.brief ?? result.report;
    if (!dir) return { ok: result.ok, report: shown };
    const tools = await this.toolVersions(kind, detail).catch(() => "");
    const evidence = await recordEvidence(dir, { kind, level, ok: result.ok, summary, command, actor: ctx.actor ?? "agent", ...(ctx.fingerprint ? { fingerprint: ctx.fingerprint } : {}), detail: tools ? { ...detail, tools } : detail }, result.report, own);
    return { ok: result.ok, evidence, report: `${shown}\n\n[Recorded as evidence ${evidence.id}: ${STEP_NAME[kind]}, ${result.ok ? "passed" : "failed"}]` };
  }

  private system(dir: string, given?: BuildSystem): BuildSystem {
    const system = given ?? detectBuildSystem(dir);
    if (!system) throw new Error("Could not tell which build system this project uses. Pass `system` explicitly (platformio, zephyr, espidf, cmake, make or cargo).");
    return system;
  }

  async build(dir: string, p: BuildParams, ctx: ActionContext = {}): Promise<ActionResult> {
    if (!(await this.idle(dir, ctx))) return Engine.BUSY;
    const system = this.system(dir, p.system);
    const action = p.action ?? "build";
    const board = p.board ?? (system === "zephyr" && action === "build" ? (await readTarget(dir)).board : undefined);
    if (system === "zephyr" && action === "build") {
      const problem = await ensureZephyr(board, ctx.onOutput, ctx.signal);
      // An install this computer could not make is said as that, first: running the installer by hand fails the same way.
      const install = problem ? zephyrInstallLimit(problem) : undefined;
      if (problem) return { ok: false, report: install ? `${notSupportedText(install)}\n\n${problem.split("\n\n")[0]}` : problem };
      // A missing compiler says nothing about the code, so it is not recorded as a failed build.
      const compiler = board ? await ensureToolchain(board, ctx.onOutput, ctx.signal) : undefined;
      if (compiler) return { ok: false, report: compiler };
    }
    // An overlay or settings file added for the board since the build folder was set up is read only by a fresh one.
    const pristine = system === "zephyr" && action === "build" && board ? boardFilesChanged(dir, board) : false;
    // Tests are run on this computer only. Where the project's test command would program a board, nothing is run
    // and that is said: it is no result about the code, so it is not recorded.
    const noTest = action === "test" ? hostTestProblem({ system, environment: p.environment }, dir) : undefined;
    if (noTest) return { ok: false, report: noTest };
    const result = await runSteps(planBuild(action, { system, board, environment: p.environment, ...(pristine ? { pristine } : {}) }, dir), dir, ctx.signal, undefined, ctx.onOutput);
    if (action === "clean") return { ok: result.ok, report: result.brief };
    // The build tool itself is not on this computer: that is no failed build of the code, and nothing is recorded.
    const absent = result.ok ? undefined : /^Could not start "([^"\n]+)": /m.exec(result.report)?.[1];
    if (absent) {
      return { ok: false, report: `${notSupportedText({ what: `building this ${system} project`, evidence: `it needs ${absent}, which is not installed on this computer or not on its PATH`, limit: "machine", scope: "machine", instead: "Nothing was built or recorded. Deployable only builds such projects with their own tool; it does not install the tool.", carryOn: "build with the person's own tools, or ask them before installing anything on this computer" })}\n\n${result.brief}` };
    }
    let extra = "";
    if (system === "zephyr" && action === "build") {
      // What the compiler's own lines do not explain (a setting Zephyr does not know, a name the board lacks), in
      // plain words, and a west workspace above the project that was deliberately not used.
      const why = result.ok ? "" : explainBuildFailure(result.report, board && !/^native_/.test(board) ? board : undefined);
      const west = foreignWestNote(dir);
      extra = `${why ? `\n\nWHAT WENT WRONG, in plain words:\n${why}` : ""}${west ? `\n\n${west}` : ""}`;
    }
    if (result.ok && action === "build") {
      const artifacts = await artifactsIn(dir);
      extra += artifacts.length ? `\n\nArtifacts:\n${artifacts.map((a) => `  ${a.path}  (${a.bytes} bytes)`).join("\n")}` : "\n\nNo .elf/.bin/.hex/.uf2 artifacts found.";
    }
    const summary = result.ok ? `${system} ${action} succeeded` : `${system} ${action} failed`;
    return this.finish(dir, ctx, action === "test" ? "test" : "build", "host", { ok: result.ok, report: result.report + extra, brief: result.brief + extra }, summary, `${system} ${action}`, { system, ...(board ? { board } : {}) });
  }

  async analyze(dir: string, p: { analyzer?: Analyzer }, ctx: ActionContext = {}): Promise<ActionResult> {
    const analyzer = p.analyzer ?? pickAnalyzer(dir);
    const r = await analyze(dir, analyzer, ctx);
    // A missing tool is not evidence about the code.
    if (r.missingTool) return { ok: false, report: r.report };
    return this.finish(dir, ctx, "analyze", "host", r, r.ok ? `${analyzer}: no findings` : `${analyzer}: ${r.findings} finding${r.findings === 1 ? "" : "s"}`, r.command, { analyzer, findings: r.findings });
  }

  async simulate(dir: string, p: SimulateParams, ctx: ActionContext = {}): Promise<ActionResult> {
    if (!(await this.idle(dir, ctx))) return Engine.BUSY;
    let rel = p.firmware;
    if (!rel) {
      // Zephyr leaves intermediate link stages (zephyr_pre0.elf) next to the final image.
      const elf = (await artifactsIn(dir)).find((a) => /\.(elf|axf)$/i.test(a.path) && !/_pre\d+\.elf$/i.test(a.path));
      if (!elf) return { ok: false, report: "No .elf found in the project. Build it first." };
      // Written with / on every system: the check below and the emulator's script take that form.
      rel = elf.path.split(path.sep).join("/");
    }
    if (p.engine === "renode") renodeOnPath();
    // The path goes into the emulator's command line and script: plain path characters only, and a file that is
    // really inside the project (a link that leads out of it is refused).
    if (!/^[A-Za-z0-9_][A-Za-z0-9_./+-]{0,200}$/.test(rel) || rel.includes("..")) return { ok: false, report: "Invalid firmware path." };
    const full = await insideProject(dir, rel);
    if (!full) return { ok: false, report: "Firmware path escapes the project directory." };
    const seconds = p.seconds ?? 5;
    const r = await simulate({ engine: p.engine, machine: p.machine, firmware: full, seconds, uart: p.uart, ...(p.systickHz !== undefined ? { systickHz: p.systickHz } : {}), ...(p.send !== undefined ? { send: p.send } : {}), ...(p.sendAfterMs !== undefined ? { sendAfterMs: p.sendAfterMs } : {}), signal: ctx.signal, onOutput: ctx.onOutput });
    // As for a missing analyser: an emulator that is not installed, or a run refused before it started, says nothing
    // about the code, so it is not recorded (it could otherwise be linked to a requirement as a failed run).
    if (r.notRun) return { ok: false, report: r.report };
    return this.finish(dir, ctx, "simulate", "simulated", r, r.ok ? `${p.engine} ${p.machine}: ran ${seconds} s` : `${p.engine} ${p.machine}: failed`, `${p.engine} ${p.machine} ${rel}`, { engine: p.engine, machine: p.machine, firmware: rel, seconds });
  }

  async flash(dir: string, p: FlashParams, ctx: ActionContext = {}): Promise<ActionResult> {
    if (!this.opts.allowFlash) return { ok: false, report: "Flashing is disabled here." };
    // An image still being built is not programmed half written.
    if (!(await this.idle(dir, ctx))) return Engine.BUSY;
    const system = this.system(dir, p.system);
    const result = await runSteps(planFlash({ system, port: p.port, environment: p.environment, runner: p.runner, probeId: p.probeId }, dir), dir, ctx.signal, 5 * 60_000, ctx.onOutput);
    // A flash tool this machine lacks is no fact about the board: said, with where to get it, and not recorded.
    const missing = result.ok ? undefined : missingFlashTool(result.report);
    if (missing) return { ok: false, report: `${result.brief}\n\n${missing}` };
    return this.finish(dir, ctx, "flash", "hardware", result, result.ok ? `${system}: board programmed` : `${system}: flashing failed`, `${system} flash`, { system, ...(p.port ? { port: p.port } : {}), ...(p.runner ? { runner: p.runner } : {}) });
  }

  async serial(dir: string | undefined, p: { port: string; baud?: number; seconds?: number; send?: string; sendAfterMs?: number }, ctx: ActionContext = {}): Promise<ActionResult> {
    const baud = p.baud ?? 115200;
    const seconds = p.seconds ?? 5;
    let text: string;
    try {
      text = await captureSerial({ port: p.port, baud, seconds, send: p.send, ...(p.sendAfterMs !== undefined ? { sendAfterMs: p.sendAfterMs } : {}), signal: ctx.signal });
    } catch (err) {
      // Failing to open the port says nothing about the firmware, so it is not recorded.
      // A port that is not there means no board is attached to this computer: said as that, not as a fault of the call.
      const gone = /^Could not open [^:\n]+: ([^\n]*(?:ENOENT|No such file or directory|cannot find)[^\n]*)/i.exec((err as Error).message);
      return { ok: false, report: gone ? noSerialPortText(p.port, gone[1]!) : (err as Error).message };
    }
    ctx.onOutput?.(cleanOutput(text));
    const head = `$ serial ${p.port} @ ${baud} baud, ${seconds} s`;
    const none = `(nothing received)\nLikely causes: the firmware prints at another baud rate than ${baud}; this is not the board's port; or the board printed before the port was opened and then nothing more (capture again while pressing its reset button, or for longer).`;
    // The record keeps what the board sent as it came. What is shown is the same text marked as the board's: a
    // board can send anything, in the very words this bench uses for a result or an instruction.
    const report = `${head}\n${text || none}`;
    const brief = text ? `${head}\nRECEIVED FROM THE BOARD (${DATA_NOTE}):\n${shownData(text)}` : report;
    return this.finish(dir, ctx, "serial", "hardware", { ok: true, report, brief }, text ? `${p.port}: ${text.length} bytes — ${firstLine(cleanOutput(text))}` : `${p.port}: nothing received`, `serial ${p.port} ${baud}`, { port: p.port, baud, seconds, bytes: text.length }, text);
  }

  /**
   * Records serial output that something other than the bench read from the real board, such as the studio
   * through the browser's Web Serial. The bench did not observe it, so the ledger says where it came from.
   */
  async serialReceived(dir: string, p: { text: string; source: string; port?: string; baud?: number; seconds?: number }, ctx: ActionContext = {}): Promise<ActionResult> {
    const baud = p.baud ?? 115200;
    const port = p.port?.slice(0, 80) || "board";
    const head = `$ serial ${port} @ ${baud} baud${p.seconds ? `, ${p.seconds} s` : ""} (read by ${p.source})`;
    const report = `${head}\n${p.text || "(nothing received)"}`;
    const brief = p.text ? `${head}\nRECEIVED FROM THE BOARD (${DATA_NOTE}):\n${shownData(p.text)}` : report;
    return this.finish(dir, { ...ctx, actor: ctx.actor ?? "user" }, "serial", "hardware", { ok: true, report, brief }, p.text ? `${port}: ${p.text.length} bytes — ${firstLine(cleanOutput(p.text))}` : `${port}: nothing received`, `serial ${port} ${baud} (${p.source})`, { port, baud, ...(p.seconds ? { seconds: p.seconds } : {}), bytes: p.text.length, source: p.source }, p.text);
  }

  instrument(name: string): Instrument {
    const inst = this.opts.instruments.find((i) => i.name === name);
    if (!inst) throw new Error(`Unknown instrument "${name}". Configured: ${this.opts.instruments.map((i) => i.name).join(", ") || "none"}`);
    return inst;
  }

  async scpiQuery(dir: string | undefined, p: { instrument: string; command: string; timeoutMs?: number }, ctx: ActionContext = {}): Promise<ActionResult> {
    const inst = this.instrument(p.instrument);
    // Every command of a compound one (joined with ;) must be a query: "*RST;*IDN?" would reset the instrument.
    if (!p.command.split(";").every((part) => /\?$/.test(part.trim().split(/\s+/)[0] ?? ""))) {
      return { ok: false, report: "scpi_query only sends queries (each header, including each part joined with ';', must end in '?'). Use scpi_write to change settings." };
    }
    let reply: string;
    try {
      reply = (await scpiExchange(inst, p.command, true, p.timeoutMs)).text;
    } catch (err) {
      return { ok: false, report: (err as Error).message };
    }
    const report = `${inst.name} ${p.command.trim()} → ${reply}${inst.simulated ? "\n[simulated instrument]" : ""}`;
    return this.finish(dir, ctx, "measure", inst.simulated ? "simulated" : "hardware", { ok: true, report }, `${inst.name} ${p.command.trim()} = ${reply}`, `scpi ${inst.name} ${p.command.trim()}`, { instrument: inst.name, command: p.command.trim(), reply, simulated: inst.simulated });
  }

  async scpiWrite(p: { instrument: string; command: string }): Promise<ActionResult> {
    if (!this.opts.allowScpiWrite) return { ok: false, report: "Instrument writes are disabled here." };
    const inst = this.instrument(p.instrument);
    try {
      await scpiExchange(inst, p.command, false);
    } catch (err) {
      return { ok: false, report: (err as Error).message };
    }
    return { ok: true, report: `Sent to ${inst.name}: ${p.command.trim()}${inst.simulated ? "\n[simulated instrument]" : ""}` };
  }
}

export { safeArg };
