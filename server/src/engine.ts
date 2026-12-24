import path from "node:path";
import { analyze, pickAnalyzer, type Analyzer } from "./analyze.js";
import { detectBuildSystem, detectToolchains, ensureZephyr, planBuild, planFlash, runSteps, safeArg, zephyrPathProblem, type BuildAction, type BuildSystem } from "./build.js";
import { STEP_NAME, recordEvidence, type Actor, type Evidence, type EvidenceKind, type EvidenceLevel } from "./canvas.js";
import { scpiExchange, type Instrument } from "./scpi.js";
import { captureSerial } from "./serial.js";
import { projectClockHz, simulate, type SimEngine } from "./simulate.js";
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
}

export interface ActionResult {
  ok: boolean;
  report: string;
  evidence?: Evidence;
}

export interface BuildParams {
  system?: BuildSystem;
  action?: BuildAction;
  board?: string;
  environment?: string;
}

export interface SimulateParams {
  engine: SimEngine;
  machine: string;
  firmware?: string;
  seconds?: number;
  uart?: string;
  /** Renode only: the core clock, where the project does not say it. */
  clockHz?: number;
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

  constructor(readonly opts: EngineOptions) {}

  /** Versions of the installed tools, looked up once. A result is only reproducible if you know what produced it. */
  private toolVersions(kind: EvidenceKind, detail: Evidence["detail"]): Promise<string> {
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
  ): Promise<ActionResult> {
    // The caller gets the short form; the ledger keeps everything, so requirement patterns match the full output.
    const shown = result.brief ?? result.report;
    if (!dir) return { ok: result.ok, report: shown };
    const tools = await this.toolVersions(kind, detail).catch(() => "");
    const evidence = await recordEvidence(dir, { kind, level, ok: result.ok, summary, command, actor: ctx.actor ?? "agent", detail: tools ? { ...detail, tools } : detail }, result.report);
    return { ok: result.ok, evidence, report: `${shown}\n\n[Recorded as evidence ${evidence.id}: ${STEP_NAME[kind]}, ${result.ok ? "passed" : "failed"}]` };
  }

  private system(dir: string, given?: BuildSystem): BuildSystem {
    const system = given ?? detectBuildSystem(dir);
    if (!system) throw new Error("Could not tell which build system this project uses. Pass `system` explicitly (platformio, zephyr, espidf, cmake, make or cargo).");
    return system;
  }

  async build(dir: string, p: BuildParams, ctx: ActionContext = {}): Promise<ActionResult> {
    const system = this.system(dir, p.system);
    const action = p.action ?? "build";
    if (system === "zephyr" && action === "build") {
      const problem = zephyrPathProblem(dir) ?? await ensureZephyr(p.board, ctx.onOutput, ctx.signal);
      if (problem) return { ok: false, report: problem };
    }
    const result = await runSteps(planBuild(action, { system, board: p.board, environment: p.environment }), dir, ctx.signal, undefined, ctx.onOutput);
    if (action === "clean") return { ok: result.ok, report: result.brief };
    let extra = "";
    if (result.ok && action === "build") {
      const artifacts = await artifactsIn(dir);
      extra = artifacts.length ? `\n\nArtifacts:\n${artifacts.map((a) => `  ${a.path}  (${a.bytes} bytes)`).join("\n")}` : "\n\nNo .elf/.bin/.hex/.uf2 artifacts found.";
    }
    const summary = result.ok ? `${system} ${action} succeeded` : `${system} ${action} failed`;
    return this.finish(dir, ctx, action === "test" ? "test" : "build", "host", { ok: result.ok, report: result.report + extra, brief: result.brief + extra }, summary, `${system} ${action}`, { system, ...(p.board ? { board: p.board } : {}) });
  }

  async analyze(dir: string, p: { analyzer?: Analyzer }, ctx: ActionContext = {}): Promise<ActionResult> {
    const analyzer = p.analyzer ?? pickAnalyzer(dir);
    const r = await analyze(dir, analyzer, ctx);
    // A missing tool is not evidence about the code.
    if (r.missingTool) return { ok: false, report: r.report };
    return this.finish(dir, ctx, "analyze", "host", r, r.ok ? `${analyzer}: no findings` : `${analyzer}: ${r.findings} finding${r.findings === 1 ? "" : "s"}`, r.command, { analyzer, findings: r.findings });
  }

  async simulate(dir: string, p: SimulateParams, ctx: ActionContext = {}): Promise<ActionResult> {
    let rel = p.firmware;
    if (!rel) {
      // Zephyr leaves intermediate link stages (zephyr_pre0.elf) next to the final image.
      const elf = (await artifactsIn(dir)).find((a) => /\.(elf|axf)$/i.test(a.path) && !/_pre\d+\.elf$/i.test(a.path));
      if (!elf) return { ok: false, report: "No .elf found in the project. Build it first." };
      rel = elf.path;
    }
    // The path goes into the emulator's command line and script: plain path characters only, and a file that is
    // really inside the project (a link that leads out of it is refused).
    if (!/^[A-Za-z0-9_][A-Za-z0-9_./+-]{0,200}$/.test(rel) || rel.includes("..")) return { ok: false, report: "Invalid firmware path." };
    const full = await insideProject(dir, rel);
    if (!full) return { ok: false, report: "Firmware path escapes the project directory." };
    const seconds = p.seconds ?? 5;
    const clockHz = p.engine === "renode" ? p.clockHz ?? (await projectClockHz(dir, full)) : undefined;
    const r = await simulate({ ...(clockHz ? { clockHz } : {}), engine: p.engine, machine: p.machine, firmware: full, seconds, uart: p.uart, ...(p.send !== undefined ? { send: p.send } : {}), ...(p.sendAfterMs !== undefined ? { sendAfterMs: p.sendAfterMs } : {}), signal: ctx.signal, onOutput: ctx.onOutput });
    return this.finish(dir, ctx, "simulate", "simulated", r, r.ok ? `${p.engine} ${p.machine}: ran ${seconds} s` : `${p.engine} ${p.machine}: failed`, `${p.engine} ${p.machine} ${rel}`, { engine: p.engine, machine: p.machine, firmware: rel, seconds });
  }

  async flash(dir: string, p: { system?: BuildSystem; port?: string; environment?: string }, ctx: ActionContext = {}): Promise<ActionResult> {
    if (!this.opts.allowFlash) return { ok: false, report: "Flashing is disabled here." };
    const system = this.system(dir, p.system);
    const result = await runSteps(planFlash({ system, port: p.port, environment: p.environment }), dir, ctx.signal, 5 * 60_000, ctx.onOutput);
    return this.finish(dir, ctx, "flash", "hardware", result, result.ok ? `${system}: board programmed` : `${system}: flashing failed`, `${system} flash`, { system, ...(p.port ? { port: p.port } : {}) });
  }

  async serial(dir: string | undefined, p: { port: string; baud?: number; seconds?: number; send?: string }, ctx: ActionContext = {}): Promise<ActionResult> {
    const baud = p.baud ?? 115200;
    const seconds = p.seconds ?? 5;
    let text: string;
    try {
      text = await captureSerial({ port: p.port, baud, seconds, send: p.send, signal: ctx.signal });
    } catch (err) {
      // Failing to open the port says nothing about the firmware, so it is not recorded.
      return { ok: false, report: (err as Error).message };
    }
    ctx.onOutput?.(text);
    const report = `$ serial ${p.port} @ ${baud} baud, ${seconds} s\n${text || "(nothing received)"}`;
    return this.finish(dir, ctx, "serial", "hardware", { ok: true, report }, text ? `${p.port}: ${text.length} bytes — ${firstLine(text)}` : `${p.port}: nothing received`, `serial ${p.port} ${baud}`, { port: p.port, baud, seconds, bytes: text.length });
  }

  /**
   * Records serial output that something other than the bench read from the real board, such as the studio
   * through the browser's Web Serial. The bench did not observe it, so the ledger says where it came from.
   */
  async serialReceived(dir: string, p: { text: string; source: string; port?: string; baud?: number; seconds?: number }, ctx: ActionContext = {}): Promise<ActionResult> {
    const baud = p.baud ?? 115200;
    const port = p.port?.slice(0, 80) || "board";
    const report = `$ serial ${port} @ ${baud} baud${p.seconds ? `, ${p.seconds} s` : ""} (read by ${p.source})\n${p.text || "(nothing received)"}`;
    return this.finish(dir, { ...ctx, actor: ctx.actor ?? "user" }, "serial", "hardware", { ok: true, report }, p.text ? `${port}: ${p.text.length} bytes — ${firstLine(p.text)}` : `${port}: nothing received`, `serial ${port} ${baud} (${p.source})`, { port, baud, ...(p.seconds ? { seconds: p.seconds } : {}), bytes: p.text.length, source: p.source });
  }

  instrument(name: string): Instrument {
    const inst = this.opts.instruments.find((i) => i.name === name);
    if (!inst) throw new Error(`Unknown instrument "${name}". Configured: ${this.opts.instruments.map((i) => i.name).join(", ") || "none"}`);
    return inst;
  }

  async scpiQuery(dir: string | undefined, p: { instrument: string; command: string; timeoutMs?: number }, ctx: ActionContext = {}): Promise<ActionResult> {
    const inst = this.instrument(p.instrument);
    if (!/\?(\s|$)/.test(p.command.trim().split(/\s+/)[0] ?? "")) {
      return { ok: false, report: "scpi_query only sends queries (the header must end in '?'). Use scpi_write to change settings." };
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
