import { existsSync, readdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { run, tail, type RunResult } from "./exec.js";

export const BUILD_SYSTEMS = ["platformio", "zephyr", "espidf", "cmake", "make", "cargo"] as const;
export type BuildSystem = (typeof BUILD_SYSTEMS)[number];
export type BuildAction = "build" | "test" | "clean";

export interface BuildParams {
  system: BuildSystem;
  board?: string;
  environment?: string;
  port?: string;
}

/** A command to run; an optional one (a clean before a build) may fail without failing the steps. */
type Step = { cmd: string; args: string[]; optional?: boolean; env?: Record<string, string> } | { removeDir: string };

/** Recognises the build system from the files a project of that kind always has. */
export function detectBuildSystem(dir: string): BuildSystem | undefined {
  const has = (...names: string[]) => names.some((n) => existsSync(path.join(dir, n)));
  if (has("platformio.ini")) return "platformio";
  if (has("Cargo.toml")) return "cargo";
  if (has("prj.conf", "west.yml")) return "zephyr";
  if (has("sdkconfig", "sdkconfig.defaults", "main/CMakeLists.txt")) return "espidf";
  if (has("CMakeLists.txt")) return "cmake";
  if (has("Makefile", "makefile", "GNUmakefile")) return "make";
  return undefined;
}

/** Values end up as argv entries; refuse anything that could be read as an option or a path trick. */
export function safeArg(name: string, value: string | undefined): string | undefined {
  if (value === undefined || value === "") return undefined;
  if (!/^[A-Za-z0-9_][A-Za-z0-9_./:@+-]{0,127}$/.test(value)) throw new Error(`Invalid ${name}: ${value}`);
  return value;
}

/**
 * Where Zephyr is, found when it is first needed, so that installing it during a session needs no restart.
 * ZEPHYR_BASE wins; otherwise the place Deployable's installer uses, then the hosted bench's. Where no Zephyr SDK
 * is named, the Arm compiler on the PATH is used.
 */
export function findZephyr(): string | undefined {
  const home = process.env.HOME ?? "";
  const roots = [path.join(home, ".deployable", "zephyr"), "/opt/zephyr"];
  if (!process.env.ZEPHYR_BASE) {
    const root = roots.find((r) => existsSync(path.join(r, "ws", "zephyr", "west.yml")));
    if (!root) return undefined;
    process.env.ZEPHYR_BASE = path.join(root, "ws", "zephyr");
    const bin = path.join(root, "venv", "bin");
    if (existsSync(bin) && !(process.env.PATH ?? "").split(path.delimiter).includes(bin)) process.env.PATH = `${bin}${path.delimiter}${process.env.PATH ?? ""}`;
  }
  if (!process.env.ZEPHYR_TOOLCHAIN_VARIANT && !process.env.ZEPHYR_SDK_INSTALL_DIR) {
    const gcc = (process.env.PATH ?? "").split(path.delimiter).map((d) => path.join(d, "arm-none-eabi-gcc")).find((f) => existsSync(f));
    if (gcc) {
      process.env.ZEPHYR_TOOLCHAIN_VARIANT = "gnuarmemb";
      process.env.GNUARMEMB_TOOLCHAIN_PATH ??= path.dirname(path.dirname(gcc));
    }
  }
  return process.env.ZEPHYR_BASE;
}

const installer = (): string | undefined => {
  const beside = path.join(path.dirname(process.argv[1] ?? ""), "install-zephyr.sh");
  return existsSync(beside) ? beside : undefined;
};

/**
 * Makes the Renode emulator ready (the register trace runs on it): one already on the PATH is used as it is; else
 * Deployable's own copy, installed on first use with the installer that ships beside the connector. Returns what
 * went wrong, or nothing.
 */
export async function ensureRenode(signal?: AbortSignal): Promise<string | undefined> {
  const dirs = (process.env.PATH ?? "").split(path.delimiter);
  if (dirs.some((d) => existsSync(path.join(d, "renode")))) return undefined;
  const own = path.join(process.env.HOME ?? "", ".deployable", "renode");
  if (!existsSync(path.join(own, "renode"))) {
    const script = path.join(path.dirname(process.argv[1] ?? ""), "install-renode.sh");
    if (!existsSync(script)) return "the emulator (Renode) is not installed on this machine";
    const r = await run("bash", [script], { timeoutMs: 10 * 60_000, signal });
    if (r.exitCode !== 0 || !existsSync(path.join(own, "renode"))) return `the emulator (Renode) could not be installed: ${tail(r.output, 300).trim()}`;
  }
  process.env.PATH = `${own}${path.delimiter}${process.env.PATH ?? ""}`;
  return undefined;
}

/** Zephyr's own build files split a path at a space, and the error that follows does not say so. Said here instead. */
export const zephyrPathProblem = (dir: string): string | undefined =>
  /\s/.test(dir) ? `Zephyr cannot build in a folder whose path has a space in it: ${dir}\nMove the project to a path without spaces, or start Claude Code in one, and call plan again there. Nothing was built.` : undefined;

/** What to do when Zephyr is not installed and could not be installed here. */
export const ZEPHYR_MISSING = (): string => {
  const script = installer();
  return `Zephyr is not installed on this machine. Run: ${script ? `bash ${script}` : "bash plugin/install-zephyr.sh from the Deployable repository"}  (no administrator rights, a few minutes), or set ZEPHYR_BASE to an existing Zephyr workspace's zephyr directory. Then try again; no restart is needed.`;
};

/** The Zephyr module that holds each board maker's drivers. Zephyr's own names; a maker not listed needs none or is named in the build's error. */
const MAKER_MODULE: Record<string, string> = { st: "hal_stm32", nordic: "hal_nordic", nxp: "hal_nxp", espressif: "hal_espressif", raspberrypi: "hal_rpi_pico", ti: "hal_ti", silabs: "hal_silabs", infineon: "hal_infineon", renesas: "hal_renesas", microchip: "hal_microchip", atmel: "hal_atmel", gd: "hal_gigadevice", adi: "hal_adi" };

/**
 * Makes Zephyr ready for a build, installing what is missing with the installer that ships beside the connector:
 * Zephyr itself on first use, and for a real board the modules its maker's chips need. A Zephyr the person set
 * up themselves (ZEPHYR_BASE, or one outside Deployable's own folder) is used as it is and never changed.
 * Returns what went wrong, or nothing.
 */
export async function ensureZephyr(board?: string, onOutput?: (chunk: string) => void, signal?: AbortSignal): Promise<string | undefined> {
  const script = installer();
  const own = path.join(process.env.HOME ?? "", ".deployable", "zephyr");
  if (!findZephyr()) {
    if (!script) return ZEPHYR_MISSING();
    const r = await run("bash", [script], { timeoutMs: 30 * 60_000, onOutput, signal });
    if (r.exitCode !== 0 || !findZephyr()) return `Zephyr could not be installed.\n${tail(r.output, 2000)}\n\n${ZEPHYR_MISSING()}`;
  }
  const base = process.env.ZEPHYR_BASE!;
  if (!board || /^(native_|qemu_x86|unit_testing)/.test(board) || !script || path.dirname(path.dirname(base)) !== own) return undefined;
  const ws = path.dirname(base);
  const name = board.split("/")[0]!;
  let maker: string | undefined;
  try { maker = readdirSync(path.join(base, "boards")).find((m) => existsSync(path.join(base, "boards", m, name))); } catch { /* no boards folder: nothing to add */ }
  const want = ["cmsis", "picolibc", ...(maker && MAKER_MODULE[maker] ? [MAKER_MODULE[maker]!] : [])];
  const have = (m: string) => existsSync(path.join(ws, "modules", "hal", m.replace(/^hal_/, ""))) || existsSync(path.join(ws, "modules", "lib", m));
  const missing = want.filter((m) => !have(m));
  if (!missing.length) return undefined;
  const r = await run("bash", [script, ...missing], { timeoutMs: 30 * 60_000, onOutput, signal });
  return r.exitCode === 0 ? undefined : `The Zephyr modules this board needs (${missing.join(", ")}) could not be fetched.\n${tail(r.output, 2000)}`;
}

export function planBuild(action: BuildAction, p: BuildParams): Step[] {
  const board = safeArg("board", p.board);
  const env = safeArg("environment", p.environment);
  switch (p.system) {
    case "platformio": {
      const e = env ? ["-e", env] : [];
      if (action === "build") return [{ cmd: "pio", args: ["run", ...e] }];
      if (action === "test") return [{ cmd: "pio", args: ["test", ...e] }];
      return [{ cmd: "pio", args: ["run", "-t", "clean", ...e] }];
    }
    case "zephyr":
      if (action === "build") {
        if (!board) throw new Error("Zephyr builds need a board identifier.");
        if (!findZephyr()) throw new Error(ZEPHYR_MISSING());
        // The simulated board is built with the computer's own compiler; its 32-bit form needs libraries most
        // 64-bit machines do not have, so the 64-bit form is used.
        if (/^native_(sim|posix)\b/.test(board)) return [{ cmd: "west", args: ["build", "-p", "auto", "-b", board === "native_sim" ? "native_sim/native/64" : board, "-d", "build", "."], env: { ZEPHYR_TOOLCHAIN_VARIANT: "host" } }];
        return [{ cmd: "west", args: ["build", "-p", "auto", "-b", board, "-d", "build", "."] }];
      }
      if (action === "clean") return [{ removeDir: "build" }];
      throw new Error("Running tests is not supported for Zephyr projects through the bridge yet.");
    case "espidf": {
      const t = board ? [`-DIDF_TARGET=${board}`] : [];
      if (action === "build") return [{ cmd: "idf.py", args: [...t, "build"] }];
      if (action === "clean") return [{ cmd: "idf.py", args: ["fullclean"] }];
      throw new Error("Running tests is not supported for ESP-IDF projects through the bridge yet.");
    }
    case "cmake": {
      const build: Step[] = [
        { cmd: "cmake", args: ["-S", ".", "-B", "build"] },
        { cmd: "cmake", args: ["--build", "build", "--parallel"] },
      ];
      if (action === "build") return build;
      if (action === "test") return [...build, { cmd: "ctest", args: ["--test-dir", "build", "--output-on-failure"] }];
      return [{ removeDir: "build" }];
    }
    case "make":
      // Always from clean: the output then shows every compile (and every warning), never "Nothing to be done".
      if (action === "build") return [{ cmd: "make", args: ["clean"], optional: true }, { cmd: "make", args: ["-j4"] }];
      if (action === "test") return [{ cmd: "make", args: ["test"] }];
      return [{ cmd: "make", args: ["clean"] }];
    case "cargo":
      if (action === "build") return [{ cmd: "cargo", args: ["build", "--release"] }];
      if (action === "test") return [{ cmd: "cargo", args: ["test"] }];
      return [{ cmd: "cargo", args: ["clean"] }];
  }
}

export function planFlash(p: BuildParams): Step[] {
  const port = safeArg("port", p.port);
  const env = safeArg("environment", p.environment);
  switch (p.system) {
    case "platformio":
      return [{ cmd: "pio", args: ["run", "-t", "upload", ...(env ? ["-e", env] : []), ...(port ? ["--upload-port", port] : [])] }];
    case "zephyr":
      return [{ cmd: "west", args: ["flash", "-d", "build"] }];
    case "espidf":
      return [{ cmd: "idf.py", args: [...(port ? ["-p", port] : []), "flash"] }];
    case "cmake":
      return [{ cmd: "cmake", args: ["--build", "build", "--target", "flash"] }];
    case "make":
      return [{ cmd: "make", args: ["flash"] }];
    case "cargo":
      return [{ cmd: "cargo", args: ["flash", "--release"] }];
  }
}

export interface StepsResult {
  ok: boolean;
  /** Complete output, kept as evidence. */
  report: string;
  /** What a model needs to act on: on success the end of the output, on failure the diagnostics. */
  brief: string;
}

const DIAGNOSTIC = /error|warning|undefined reference|multiple definition|fatal|failed|no such file|not found|cannot find|\*\*\*/i;

/** Cuts tool output down to what matters. A long successful build is mostly noise; a failed one is mostly its errors. */
export function summarize(output: string, ok: boolean): string {
  const text = output.trim();
  // A successful build's warnings are kept in full: some are bugs (an array initialised past its size).
  if (ok && !/warning:/i.test(text)) return tail(text, 1500);
  if (text.length <= 5000) return text;
  // A compiler invocation echoed by the build tool runs to thousands of characters and names options such as
  // -Werror: it is shortened, and is not itself a diagnostic.
  const long = new Set<number>();
  const lines = text.split("\n").map((line, i) => (line.length > 600 ? (long.add(i), `${line.slice(0, 200)} …[${line.length - 200} more characters of this command]`) : line));
  const keep = new Set<number>();
  lines.forEach((line, i) => {
    if (!long.has(i) && DIAGNOSTIC.test(line)) for (let j = Math.max(0, i - 1); j <= Math.min(lines.length - 1, i + 2); j++) keep.add(j);
  });
  for (let i = Math.max(0, lines.length - 12); i < lines.length; i++) keep.add(i);
  const picked = [...keep].sort((a, b) => a - b);
  const out: string[] = [];
  picked.forEach((i, n) => {
    if (n > 0 && i !== picked[n - 1]! + 1) out.push("…");
    out.push(lines[i]!);
  });
  return tail(out.join("\n"), 5000);
}

export async function runSteps(steps: Step[], cwd: string, signal?: AbortSignal, timeoutMs?: number, onOutput?: (chunk: string) => void): Promise<StepsResult> {
  const lines: string[] = [];
  const brief: string[] = [];
  const done = (ok: boolean): StepsResult => ({ ok, report: lines.join("\n\n"), brief: brief.join("\n\n") });
  for (const step of steps) {
    if ("removeDir" in step) {
      await rm(path.join(cwd, step.removeDir), { recursive: true, force: true });
      lines.push(`Removed ${step.removeDir}/`);
      brief.push(`Removed ${step.removeDir}/`);
      continue;
    }
    onOutput?.(`$ ${[step.cmd, ...step.args].join(" ")}\n`);
    const r: RunResult = await run(step.cmd, step.args, { cwd, signal, timeoutMs, onOutput, ...(step.env ? { env: { ...process.env, ...step.env } } : {}) });
    if (r.spawnError) {
      const missing = `$ ${r.command}\nCould not start "${step.cmd}": ${r.spawnError}\nIs it installed and on PATH for the bridge process?`;
      lines.push(missing);
      brief.push(missing);
      return done(false);
    }
    const status = r.timedOut ? "TIMED OUT" : `exit code ${r.exitCode}`;
    const head = `$ ${r.command}\n[${status}, ${(r.durationMs / 1000).toFixed(1)} s]\n`;
    lines.push(head + tail(r.output.trim(), 64_000));
    brief.push(head + summarize(r.output, r.exitCode === 0));
    if (r.exitCode !== 0 && !step.optional) return done(false);
  }
  return done(true);
}

const PROBES: { name: string; cmd: string; args: string[] }[] = [
  { name: "PlatformIO", cmd: "pio", args: ["--version"] },
  { name: "Zephyr west", cmd: "west", args: ["--version"] },
  { name: "ESP-IDF", cmd: "idf.py", args: ["--version"] },
  { name: "CMake", cmd: "cmake", args: ["--version"] },
  { name: "Make", cmd: "make", args: ["--version"] },
  { name: "Ninja", cmd: "ninja", args: ["--version"] },
  { name: "Cargo", cmd: "cargo", args: ["--version"] },
  { name: "Arm GNU toolchain", cmd: "arm-none-eabi-gcc", args: ["--version"] },
  { name: "RISC-V GNU toolchain", cmd: "riscv64-unknown-elf-gcc", args: ["--version"] },
  { name: "AVR GCC", cmd: "avr-gcc", args: ["--version"] },
  { name: "Host GCC", cmd: "gcc", args: ["--version"] },
  { name: "cppcheck", cmd: "cppcheck", args: ["--version"] },
  { name: "QEMU (Arm system)", cmd: "qemu-system-arm", args: ["--version"] },
  { name: "Renode", cmd: "renode", args: ["--version"] },
  { name: "OpenOCD", cmd: "openocd", args: ["--version"] },
  { name: "probe-rs", cmd: "probe-rs", args: ["--version"] },
  { name: "esptool", cmd: "esptool.py", args: ["version"] },
  { name: "nrfjprog", cmd: "nrfjprog", args: ["--version"] },
  { name: "STM32CubeProgrammer", cmd: "STM32_Programmer_CLI", args: ["--version"] },
];

export async function detectToolchains(): Promise<{ name: string; command: string; version: string | null }[]> {
  return Promise.all(
    PROBES.map(async (p) => {
      const r = await run(p.cmd, p.args, { timeoutMs: 8000 });
      const first = r.spawnError || r.exitCode !== 0 ? null : (r.output.split("\n").find((l) => l.trim()) ?? "").trim();
      return { name: p.name, command: p.cmd, version: first };
    }),
  );
}
