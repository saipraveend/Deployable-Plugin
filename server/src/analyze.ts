import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { run, tail, type RunOptions } from "./exec.js";

export type Analyzer = "cppcheck" | "clippy";

export interface AnalysisResult {
  ok: boolean;
  report: string;
  findings: number;
  command: string;
  missingTool: boolean;
}

/** Where a Make board package's build writes the compiler's predefined macros (see the Makefile in packs.ts). */
const PREDEFINED = "build/predefined.h";
/** Where vendor headers live: Deployable's shared copy, or the project's own fetched copy. */
const VENDOR_HEADERS = ["*/cmsis/*", "cmsis/*"];

export function pickAnalyzer(dir: string): Analyzer {
  return existsSync(path.join(dir, "Cargo.toml")) ? "clippy" : "cppcheck";
}

/** The findings in an analyser's output. cargo's own closing lines ("could not compile … due to 2 previous errors", "`x` generated 3 warnings") are not findings. */
export function countFindings(analyzer: Analyzer, out: string): number {
  const lines = out.split("\n");
  if (analyzer === "cppcheck") return lines.filter((l) => /: (error|warning|style|performance|portability): /.test(l)).length;
  return lines.filter((l) => /^(warning|error)(\[|:)/.test(l) && !/^(warning|error): (could not compile|`[^`]+` (\(.*\) )?generated|aborting due to|build failed)/.test(l)).length;
}

/** Static analysis: bug patterns and risky constructs found without running the code. */
export async function analyze(dir: string, analyzer: Analyzer, opts: Pick<RunOptions, "signal" | "onOutput"> = {}): Promise<AnalysisResult> {
  let cmd: string;
  let args: string[];
  if (analyzer === "clippy") {
    cmd = "cargo";
    args = ["clippy", "--quiet", "--", "-D", "warnings"];
  } else {
    cmd = "cppcheck";
    // With a compilation database cppcheck sees the real include paths and defines.
    // A Zephyr build's database lists the whole kernel; only the application is ours to analyse.
    const zephyr = existsSync(path.join(dir, "prj.conf"));
    const db = zephyr ? undefined : ["build/compile_commands.json", "compile_commands.json"].find((p) => existsSync(path.join(dir, p)));
    // The macros the project's compiler defines by itself, where the build wrote them down. Without them the
    // vendor's headers stop at "#error Unknown compiler" and the file that includes them is not analysed at all.
    // cppcheck does not take a .ino file for C++ by itself: a sketch's files are named one by one.
    const sketch = db || zephyr ? [] : readdirSync(dir).some((n) => /\.ino$/i.test(n)) ? readdirSync(dir).filter((n) => /\.(?:ino|c|cc|cpp|cxx)$/i.test(n)).map((n) => `./${n}`) : [];
    const predefined = db && existsSync(path.join(dir, PREDEFINED)) ? [`--include=${PREDEFINED}`] : [];
    args = [
      "--enable=warning,style,performance,portability",
      "--inline-suppr",
      "--quiet",
      "--error-exitcode=2",
      "--suppress=missingIncludeSystem",
      "--suppress=unusedStructMember",
      // The vendor's own headers are read for what they declare, not reviewed: a remark inside them is not the project's.
      ...VENDOR_HEADERS.map((glob) => `--suppress=*:${glob}`),
      ...predefined,
      "--template={file}:{line}: {severity}: {message} [{id}]",
      ...(db ? [`--project=${db}`] : ["-i", ".deployable", "-i", "build", "-i", ".pio", "-i", "target", "-i", "managed_components", ...(sketch.length ? ["--language=c++", ...sketch] : ["."])]),
    ];
  }
  const r = await run(cmd, args, { cwd: dir, timeoutMs: 10 * 60_000, ...opts });
  const command = `${cmd} ${args.filter((a) => !a.startsWith("--template")).join(" ")}`;
  if (r.spawnError) {
    return { ok: false, findings: 0, command, missingTool: true, report: `Could not start "${cmd}": ${r.spawnError}\nInstall ${analyzer === "clippy" ? "the Rust toolchain with clippy" : "cppcheck"} on this machine to run static analysis.` };
  }
  const out = r.output.trim();
  const findings = countFindings(analyzer, out);
  const ok = r.exitCode === 0 && findings === 0;
  return {
    ok,
    findings,
    command,
    missingTool: false,
    report: `$ ${command}\n[${analyzer}: ${findings} finding${findings === 1 ? "" : "s"}${r.truncated ? " in the last part of its output (it printed more than is kept, so there are more)" : ""}, exit code ${r.exitCode}]\n${out ? tail(out, 6000) : "No findings."}`,
  };
}
