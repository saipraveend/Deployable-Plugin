import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

export interface RunResult {
  command: string;
  exitCode: number | null;
  output: string;
  durationMs: number;
  timedOut: boolean;
  /** Set when the executable could not be started at all (usually: not installed). */
  spawnError?: string;
  /**
   * Set when the program printed more than is kept: `output` is then only the end of what it printed, starting at a
   * line, and `droppedBytes` says how much came before it. Output read as a whole run (counts, first times) is
   * wrong when cut, so such a reader must refuse it or say so.
   */
  truncated?: boolean;
  droppedBytes?: number;
}

export interface RunOptions {
  cwd?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
  /** Receives output as it is produced, for live display. */
  onOutput?: (chunk: string) => void;
  /** Text written to the program's standard input once it has run for `afterMs`. Without it the program has no input. */
  input?: { text: string; afterMs: number };
  /**
   * For a program driven while it runs (an emulator's monitor): called once it has started, with a function that
   * writes to its standard input at any time. The stream stays open until the program ends.
   */
  stdin?: (write: (text: string) => void) => void;
  /** How much of the end of the output to keep; default 256 KB. A reader that needs a whole long run asks for more. */
  keepBytes?: number;
}

const KEEP_BYTES = 256 * 1024;

/**
 * The process groups of the programs still running. They are started in groups of their own, so they would
 * outlive this process; when it exits they are stopped with it.
 */
const live = new Set<number>();
let stopOnExit = false;
/** Stops every program run() started that is still running, and what each started. For a shutdown handler. */
export function stopAllRuns(): void {
  for (const pid of live) { try { process.kill(-pid, "SIGKILL"); } catch { /* already gone */ } }
  live.clear();
}

/**
 * The environment for the tools the bridge runs: its own, without its secrets. Builds compile and
 * run code and scripts an AI model wrote (PlatformIO scripts, table generators), so the bench's
 * access token and API keys must not be readable from them.
 */
export function toolEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !/TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|_KEY$|CREDENTIAL|^BENCH_/i.test(k)));
}
/** Characters that are inert when a Windows .cmd launcher re-parses its arguments. */
const CMD_SAFE = /^[A-Za-z0-9_@%+=:,./\\-]*$/;

export interface Resolved {
  file: string;
  prefix: string[];
  /** A .cmd/.bat launcher, which Windows only runs through the command interpreter. */
  viaShell: boolean;
}

/**
 * Finds what to execute for a tool name. On Windows, toolchains ship as .exe, as .cmd
 * launchers, or as Python scripts (idf.py); each needs starting differently, and Node
 * refuses to start .cmd files directly.
 */
export function resolveCommand(
  cmd: string,
  host: { platform: NodeJS.Platform; env: NodeJS.ProcessEnv; exists: (p: string) => boolean } = { platform: process.platform, env: process.env, exists: existsSync },
): Resolved {
  if (host.platform !== "win32" || /[\\/]/.test(cmd)) return { file: cmd, prefix: [], viaShell: false };
  const dirs = (host.env.PATH ?? host.env.Path ?? "").split(";").filter(Boolean);
  const hasExt = /\.[A-Za-z0-9]+$/.test(cmd);
  const candidates = hasExt ? [cmd] : [".exe", ".com", ".cmd", ".bat"].map((e) => cmd + e);
  for (const dir of dirs) {
    for (const name of candidates) {
      const full = path.win32.join(dir, name);
      if (!host.exists(full)) continue;
      const ext = path.win32.extname(full).toLowerCase();
      if (ext === ".cmd" || ext === ".bat") return { file: full, prefix: [], viaShell: true };
      if (ext === ".py") return { file: "python", prefix: [full], viaShell: false };
      return { file: full, prefix: [], viaShell: false };
    }
  }
  return { file: cmd, prefix: [], viaShell: false };
}

/** Runs a fixed argv (never a shell string built from input) and captures the tail of its combined output. */
export function run(cmd: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  const started = Date.now();
  const command = [cmd, ...args].join(" ");
  return new Promise((resolve) => {
    let output = "";
    let timedOut = false;
    const fail = (spawnError: string) => resolve({ command, exitCode: null, output, durationMs: Date.now() - started, timedOut, spawnError });

    const target = resolveCommand(cmd);
    const argv = [...target.prefix, ...args];
    if (target.viaShell && argv.some((a) => !CMD_SAFE.test(a))) {
      return fail(`"${cmd}" is a .cmd launcher and one of its arguments contains characters that are unsafe to pass to it.`);
    }
    // A caller's own environment is cleaned the same way: it is usually this process's with a few settings added.
    const env = toolEnv(opts.env ?? process.env);
    let child;
    try {
      child = target.viaShell
        ? spawn(`"${target.file}"`, argv, { cwd: opts.cwd, env, stdio: ["ignore", "pipe", "pipe"], shell: true, windowsHide: true })
        // Its own process group (not on Windows), so stopping it stops everything it started: make's compilers,
        // a generator script, a test program that never returns.
        : spawn(target.file, argv, { cwd: opts.cwd, env, stdio: [opts.input || opts.stdin ? "pipe" : "ignore", "pipe", "pipe"] as ["pipe", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32" });
    } catch (err) {
      return fail(String(err));
    }
    // Input is written once, after the delay, and the stream is left open: a program that reads to the end of its
    // input would otherwise see it end. A program that has already gone takes nothing, which is not an error here.
    let feed: ReturnType<typeof setTimeout> | undefined;
    if (opts.stdin && child.stdin) {
      const stdin = child.stdin;
      stdin.on("error", () => undefined);
      opts.stdin((text) => { if (!stdin.destroyed) stdin.write(text); });
    }
    if (opts.input && child.stdin) {
      const stdin = child.stdin;
      stdin.on("error", () => undefined);
      feed = setTimeout(() => { if (!stdin.destroyed) stdin.write(opts.input!.text); }, Math.max(0, opts.input.afterMs));
      child.on("close", () => clearTimeout(feed));
    }
    const keep = Math.max(1024, opts.keepBytes ?? KEEP_BYTES);
    let received = 0;
    let cut = false;
    // Only the end is kept, from the start of a line: a line cut in two would read as a line the program printed.
    const trim = () => {
      const from = output.length - keep;
      const line = output.indexOf("\n", from);
      output = output.slice(line >= 0 && line < output.length - 1 ? line + 1 : from);
      cut = true;
    };
    const append = (text: string) => {
      received += Buffer.byteLength(text);
      output += text;
      if (output.length > keep * 2) trim();
      opts.onOutput?.(text);
    };
    // Decoded as a stream, so a character split between two reads is not broken into two.
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    const group = !target.viaShell && process.platform !== "win32" ? child.pid : undefined;
    if (group) {
      live.add(group);
      if (!stopOnExit) { stopOnExit = true; process.once("exit", stopAllRuns); }
    }
    const signalAll = (sig: NodeJS.Signals) => {
      try {
        if (process.platform !== "win32" && !target.viaShell && child.pid) process.kill(-child.pid, sig);
        else child.kill(sig);
      } catch { /* already gone */ }
    };
    const kill = () => {
      signalAll("SIGTERM");
      setTimeout(() => signalAll("SIGKILL"), 3000).unref();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, opts.timeoutMs ?? 15 * 60_000);
    if (opts.signal?.aborted) kill();
    opts.signal?.addEventListener("abort", kill, { once: true });
    child.on("error", (err) => {
      clearTimeout(timer);
      if (group) live.delete(group);
      fail(err.message);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      // Anything the tool left running in the background goes with it.
      if (timedOut || opts.signal?.aborted) signalAll("SIGKILL");
      if (group) live.delete(group);
      opts.signal?.removeEventListener("abort", kill);
      if (output.length > keep) trim();
      const droppedBytes = received - Buffer.byteLength(output);
      resolve({ command, exitCode: code, output, durationMs: Date.now() - started, timedOut, ...(cut ? { truncated: true, droppedBytes } : {}) });
    });
  });
}

export function tail(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `…[${text.length - maxChars} earlier characters omitted]\n${text.slice(-maxChars)}`;
}
