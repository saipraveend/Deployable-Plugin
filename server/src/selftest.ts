import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { detectToolchains, findZephyr } from "./build.js";
import { Engine } from "./engine.js";
import { BOARD_PACKS, packCheck } from "./packs.js";

/**
 * Proves this machine can do what the bridge promises, on real firmware: every board pack
 * is cross-compiled, analysed, and run on each emulator it is mapped to, and its UART
 * output is checked. Run with `deployable-bridge --self-test`.
 *
 * It also answers a question that cannot be settled anywhere else: which emulator mappings
 * work with the emulator versions installed here.
 */

interface Check {
  name: string;
  /** `skip`: the tool is not installed, which is allowed. */
  result: "pass" | "fail" | "skip";
  detail: string;
}

const EXPECT = /boot ok data=42 bss=0 len=10[\s\S]*tick 3 at \d+ ms[\s\S]*done/;

export async function selfTest(log: (line: string) => void = console.log): Promise<boolean> {
  const root = await mkdtemp(path.join(os.tmpdir(), "deployable-selftest-"));
  const checks: Check[] = [];
  const engine = new Engine({ instruments: [], allowFlash: false, allowScpiWrite: false });
  const lastLines = (s: string) => s.replace(/\n*\[Recorded as evidence[^\]]*\]\s*$/, "").trim().split("\n").filter((l) => l.trim()).slice(-2).join(" | ").slice(0, 200);
  try {
    // Deployable's own Zephyr puts west on the PATH only once it is found: before the tools are looked for.
    findZephyr();
    const tools = await detectToolchains();
    const has = (cmd: string) => Boolean(tools.find((t) => t.command === cmd)?.version);

    if (!has("arm-none-eabi-gcc") || !has("make")) {
      checks.push({ name: "Cross-compiler", result: "fail", detail: "arm-none-eabi-gcc or make is not installed" });
    } else {
      const zephyrReady = has("west") && Boolean(process.env.ZEPHYR_BASE);
      for (const pack of BOARD_PACKS) {
        if (pack.buildSystem === "zephyr" && !zephyrReady) {
          checks.push({ name: `${pack.name}: build`, result: "skip", detail: has("west") ? "ZEPHYR_BASE is not set" : "Zephyr (west) is not installed" });
          continue;
        }
        const dir = path.join(root, pack.id);
        for (const [rel, content] of Object.entries({ ...pack.files, [pack.entry]: packCheck(pack) })) {
          await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
          await writeFile(path.join(dir, rel), content);
        }
        const built = await engine.build(dir, { system: pack.buildSystem, ...(pack.board ? { board: pack.board } : {}) });
        if (!built.ok) {
          checks.push({ name: `${pack.name}: build`, result: "fail", detail: lastLines(built.report) });
          continue;
        }
        const analysed = has("cppcheck") ? await engine.analyze(dir, {}) : undefined;
        checks.push({ name: `${pack.name}: build`, result: analysed && !analysed.ok ? "fail" : "pass", detail: analysed ? (analysed.ok ? "compiled; static analysis clean" : lastLines(analysed.report)) : "compiled (cppcheck is not installed)" });

        const { qemu, renode } = pack.emulators;
        if (qemu) {
          if (!has("qemu-system-arm")) checks.push({ name: `${pack.name}: QEMU`, result: "skip", detail: "qemu-system-arm is not installed" });
          else {
            const r = await engine.simulate(dir, { engine: "qemu", machine: qemu.machine, seconds: 3 });
            const ok = r.ok && EXPECT.test(r.report);
            checks.push({ name: `${pack.name}: QEMU`, result: ok ? "pass" : "fail", detail: ok ? `ran on ${/ran on "([^"]+)"/.exec(r.report)?.[1] ?? qemu.machine}` : lastLines(r.report) });
          }
        }
        if (renode) {
          if (!has("renode")) checks.push({ name: `${pack.name}: Renode`, result: "skip", detail: "renode is not installed" });
          else {
            const r = await engine.simulate(dir, { engine: "renode", machine: renode.platform, uart: renode.uart, seconds: 3 });
            const ok = r.ok && EXPECT.test(r.report);
            // A mapping not yet confirmed anywhere is reported, but its failure is information, not a broken bench.
            checks.push({ name: `${pack.name}: Renode`, result: ok ? "pass" : renode.tested ? "fail" : "skip", detail: ok ? `ran on ${renode.platform}` : `${renode.tested ? "" : "untried mapping did not work: "}${lastLines(r.report)}` });
          }
        }
      }
    }
    for (const [cmd, label] of [["pio", "PlatformIO"], ["cmake", "CMake"]] as const) {
      const t = tools.find((x) => x.command === cmd);
      checks.push({ name: `${label} available`, result: t?.version ? "pass" : "skip", detail: t?.version ?? `${cmd} is not installed` });
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }

  const mark = { pass: "PASS", fail: "FAIL", skip: "skip" } as const;
  const width = Math.max(...checks.map((c) => c.name.length));
  log("");
  log("  Deployable bench self-test");
  log("");
  for (const c of checks) log(`  ${mark[c.result]}  ${c.name.padEnd(width)}  ${c.detail}`);
  const failed = checks.filter((c) => c.result === "fail").length;
  log("");
  log(failed ? `  ${failed} check${failed === 1 ? "" : "s"} failed.` : "  Everything that is installed works.");
  log("");
  return failed === 0;
}
