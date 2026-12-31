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
/** What else is let go when every program is stopped: see beforeStop. */
const closers = new Set<() => void>();
/**
 * Has `close` called whenever every program is stopped (the server is going). For a part of the server that keeps a
 * program running between two calls (an emulator kept for the next trace): the program itself is stopped with the
 * rest, and `close` forgets it and removes the files it was given. It must not wait for anything.
 */
export function beforeStop(close: () => void): void {
  closers.add(close);
}
/** Stops every program run() started that is still running, and what each started. For a shutdown handler. */
export function stopAllRuns(): void {
  for (const close of closers) { try { close(); } catch { /* nothing to let go */ } }
  for (const pid of live) { try { process.kill(-pid, "SIGKILL"); } catch { /* already gone */ } }
  live.clear();
}

/**
 * The environment for the tools Deployable runs: its own, without its secrets. Builds compile and
 * run code and scripts an AI model wrote (PlatformIO scripts, table generators), so Deployable's
 * access token and API keys must not be readable from them.
 */
export function toolEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !/TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|_KEY$|CREDENTIAL|^BENCH_/i.test(k)));
}
/** Characters that are inert when a Windows .cmd launcher re-parses its arguments. */
const CMD_SAFE = /^[A-Za-z0-9_@%+=:,./\\-]*$/;

/** A folder named in full on Windows: with its drive (C:\tools) or its server (\\server\share). */
const WINDOWS_FULL = /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/])/;
/** The folders of a search path that are named in full, in order. One written in quotes is read without them. */
function fullFolders(list: string, platform: NodeJS.Platform): string[] {
  const folders = list.split(platform === "win32" ? ";" : ":").map((d) => (platform === "win32" ? d.trim().replace(/^"(.*)"$/, "$1") : d));
  return folders.filter((d) => (platform === "win32" ? WINDOWS_FULL.test(d) : d.startsWith("/")));
}

/**
 * The environment with only full folders on its search path. An empty entry, "." or any other folder not named in
 * full is looked up from the folder a program is started in, which is the person's project: a file there with a
 * tool's name would be run in the tool's place.
 */
export function fullPathOnly(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env };
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined || !(platform === "win32" ? /^path$/i.test(k) : k === "PATH")) continue;
    out[k] = fullFolders(v, platform).join(platform === "win32" ? ";" : ":");
  }
  return out;
}

/**
 * The command interpreter a .cmd launcher is run through on Windows, by its full path: the one the system names
 * (ComSpec) when that is a full path, else the system's own. Named bare, it would be looked for in the working
 * folder first.
 */
export function commandInterpreter(env: NodeJS.ProcessEnv): string {
  const value = (name: string) => Object.entries(env).find(([k]) => k.toLowerCase() === name)?.[1];
  const named = value("comspec");
  if (named && WINDOWS_FULL.test(named)) return named;
  const root = value("systemroot");
  return path.win32.join(root && WINDOWS_FULL.test(root) ? root : "C:\\Windows", "System32", "cmd.exe");
}

export interface Resolved {
  file: string;
  prefix: string[];
  /** A .cmd/.bat launcher, which Windows only runs through the command interpreter. */
  viaShell: boolean;
  /**
   * Windows: the program is in no folder of the search path, so there is nothing to start. Started by its bare name,
   * Windows would look in the working folder first, and that is the person's project.
   */
  missing?: true;
}

/**
 * Finds what to execute for a tool name. On Windows, toolchains ship as .exe, as .cmd
 * launchers, or as Python scripts (idf.py); each needs starting differently, and Node
 * refuses to start .cmd files directly. A tool is only ever started there by the full path
 * it was found at, in a folder the search path names in full: a bare name would be looked
 * up in the working folder before the search path.
 */
export function resolveCommand(
  cmd: string,
  host: { platform: NodeJS.Platform; env: NodeJS.ProcessEnv; exists: (p: string) => boolean } = { platform: process.platform, env: process.env, exists: existsSync },
): Resolved {
  // A path is the caller's own choice of file; elsewhere the system's own search is used, on a search path with
  // full folders only (see run).
  if (host.platform !== "win32" || /[\\/]/.test(cmd)) return { file: cmd, prefix: [], viaShell: false };
  const dirs = fullFolders(host.env.PATH ?? host.env.Path ?? "", "win32");
  const find = (names: string[]): string | undefined => {
    for (const dir of dirs) for (const name of names) { const full = path.win32.join(dir, name); if (host.exists(full)) return full; }
    return undefined;
  };
  const missing: Resolved = { file: cmd, prefix: [], viaShell: false, missing: true };
  const hasExt = /\.[A-Za-z0-9]+$/.test(cmd);
  const full = find(hasExt ? [cmd] : [".exe", ".com", ".cmd", ".bat"].map((e) => cmd + e));
  if (!full) return missing;
  const ext = path.win32.extname(full).toLowerCase();
  if (ext === ".cmd" || ext === ".bat") return { file: full, prefix: [], viaShell: true };
  if (ext === ".py") {
    // A Python script is started by Python, found the same way: python.exe, else the py launcher.
    const python = find(["python.exe"]) ?? find(["py.exe"]);
    return python ? { file: python, prefix: [full], viaShell: false } : missing;
  }
  return { file: full, prefix: [], viaShell: false };
}

/** After a program has ended: how long what it left running may keep its output open before the run is ended anyway. */
const AFTER_EXIT_MS = 2000;
/** After a program was told to stop (its time was up, or the caller gave up): how long until the run is ended whether or not it has gone. */
const AFTER_STOP_MS = 5000;

/** What run() starts programs with: stood in for where a test states what the system has. */
export interface RunHost { resolve: (cmd: string) => Resolved; spawn: typeof spawn }
const HOST: RunHost = { resolve: (cmd) => resolveCommand(cmd), spawn };

/**
 * Runs a fixed argv (never a shell string built from input) and captures the tail of its combined output.
 * It always comes back: when the program's output closes, a moment after the program has ended if something it
 * started still holds the output open, and a few seconds after the program was told to stop, gone or not.
 */
export function run(cmd: string, args: string[], opts: RunOptions = {}, host: RunHost = HOST): Promise<RunResult> {
  const started = Date.now();
  const command = [cmd, ...args].join(" ");
  return new Promise((resolve) => {
    let output = "";
    let timedOut = false;
    // The run ends once, whichever of its ends comes first: the output closing, a start that failed, a deadline.
    let settled = false;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const after = (ms: number, what: () => void) => { const t = setTimeout(() => { timers.delete(t); what(); }, ms); timers.add(t); return t; };
    let onSettle: (() => void) | undefined;
    const settle = (result: RunResult) => {
      if (settled) return;
      settled = true;
      for (const t of timers) clearTimeout(t);
      timers.clear();
      onSettle?.();
      resolve(result);
    };
    const fail = (spawnError: string) => settle({ command, exitCode: null, output, durationMs: Date.now() - started, timedOut, spawnError });

    const target = host.resolve(cmd);
    // Nothing is started for a program that was not found: said as any program that is not installed is.
    if (target.missing) return fail(`${cmd} is not installed (it is in no folder of the PATH)`);
    const argv = [...target.prefix, ...args];
    if (target.viaShell && argv.some((a) => !CMD_SAFE.test(a))) {
      return fail(`"${cmd}" is a .cmd launcher and one of its arguments contains characters that are unsafe to pass to it.`);
    }
    // A caller's own environment is cleaned the same way: it is usually this process's with a few settings added.
    // Programs are looked for in the search path's full folders only, never in the folder the program starts in.
    const env = fullPathOnly(toolEnv(opts.env ?? process.env));
    let child;
    try {
      child = target.viaShell
        ? host.spawn(`"${target.file}"`, argv, { cwd: opts.cwd, env, stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32" ? commandInterpreter(process.env) : true, windowsHide: true })
        // Its own process group (not on Windows), so stopping it stops everything it started: make's compilers,
        // a generator script, a test program that never returns.
        : host.spawn(target.file, argv, { cwd: opts.cwd, env, stdio: [opts.input || opts.stdin ? "pipe" : "ignore", "pipe", "pipe"] as ["pipe", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32" });
    } catch (err) {
      return fail(String(err));
    }
    // Input is written once, after the delay, and the stream is left open: a program that reads to the end of its
    // input would otherwise see it end. A program that has already gone takes nothing, which is not an error here.
    if (opts.stdin && child.stdin) {
      const stdin = child.stdin;
      stdin.on("error", () => undefined);
      opts.stdin((text) => { if (!stdin.destroyed) stdin.write(text); });
    }
    if (opts.input && child.stdin) {
      const stdin = child.stdin;
      stdin.on("error", () => undefined);
      after(Math.max(0, opts.input.afterMs), () => { if (!stdin.destroyed) stdin.write(opts.input!.text); });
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
      if (settled) return;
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
    let exited: { code: number | null } | undefined;
    const done = (code: number | null) => {
      if (output.length > keep) trim();
      const droppedBytes = received - Buffer.byteLength(output);
      settle({ command, exitCode: code, output, durationMs: Date.now() - started, timedOut, ...(cut ? { truncated: true, droppedBytes } : {}) });
    };
    // The run ended without its output closing: something the program started is outside its group (a daemon) or
    // was not stopped, and holds the output open. What is left of the group is stopped, the output is let go, and
    // the run ends with what was read. Waiting for the output would wait as long as that program lives.
    const giveUp = () => {
      if (settled) return;
      signalAll("SIGKILL");
      done(exited ? exited.code : null);
      child.stdout.destroy();
      child.stderr.destroy();
      child.stdin?.destroy();
    };
    let stopping = false;
    const kill = () => {
      if (settled || stopping) return;
      stopping = true;
      signalAll("SIGTERM");
      setTimeout(() => signalAll("SIGKILL"), 3000).unref();
      after(AFTER_STOP_MS, giveUp);
    };
    after(opts.timeoutMs ?? 15 * 60_000, () => {
      timedOut = true;
      kill();
    });
    onSettle = () => {
      if (group) live.delete(group);
      opts.signal?.removeEventListener("abort", kill);
    };
    if (opts.signal?.aborted) kill();
    opts.signal?.addEventListener("abort", kill, { once: true });
    child.on("error", (err) => fail(err.message));
    child.on("exit", (code) => {
      exited = { code };
      after(AFTER_EXIT_MS, giveUp);
    });
    child.on("close", (code) => {
      // Anything the tool left running in the background goes with it.
      if (!settled && (timedOut || opts.signal?.aborted)) signalAll("SIGKILL");
      done(code);
    });
  });
}

export function tail(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `…[${text.length - maxChars} earlier characters omitted]\n${text.slice(-maxChars)}`;
}
