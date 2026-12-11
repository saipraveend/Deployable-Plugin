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
}

const KEEP_BYTES = 256 * 1024;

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
    let child;
    try {
      child = target.viaShell
        ? spawn(`"${target.file}"`, argv, { cwd: opts.cwd, env: opts.env ?? toolEnv(), stdio: ["ignore", "pipe", "pipe"], shell: true, windowsHide: true })
        // Its own process group (not on Windows), so stopping it stops everything it started: make's compilers,
        // a generator script, a test program that never returns.
        : spawn(target.file, argv, { cwd: opts.cwd, env: opts.env ?? toolEnv(), stdio: [opts.input ? "pipe" : "ignore", "pipe", "pipe"] as ["pipe", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32" });
    } catch (err) {
      return fail(String(err));
    }
    // Input is written once, after the delay, and the stream is left open: a program that reads to the end of its
    // input would otherwise see it end. A program that has already gone takes nothing, which is not an error here.
    let feed: ReturnType<typeof setTimeout> | undefined;
    if (opts.input && child.stdin) {
      const stdin = child.stdin;
      stdin.on("error", () => undefined);
      feed = setTimeout(() => { if (!stdin.destroyed) stdin.write(opts.input!.text); }, Math.max(0, opts.input.afterMs));
      child.on("close", () => clearTimeout(feed));
    }
    const append = (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      output += text;
      if (output.length > KEEP_BYTES * 2) output = output.slice(-KEEP_BYTES);
      opts.onOutput?.(text);
    };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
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
      fail(err.message);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      // Anything the tool left running in the background goes with it.
      if (timedOut || opts.signal?.aborted) signalAll("SIGKILL");
      opts.signal?.removeEventListener("abort", kill);
      resolve({ command, exitCode: code, output: output.slice(-KEEP_BYTES), durationMs: Date.now() - started, timedOut });
    });
  });
}

export function tail(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `…[${text.length - maxChars} earlier characters omitted]\n${text.slice(-maxChars)}`;
}
