import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { detectToolchains, findZephyr } from "./build.js";
import { unmarked } from "./clean.js";
import { Engine } from "./engine.js";
import { BOARD_PACKS, packCheck, type BoardPack } from "./packs.js";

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

/** A tick line of the check application: its number, the milliseconds it printed, and when it arrived here where known. */
export interface Tick { n: number; ms: number; at?: number }

/** The tick lines of a run's output, in order. */
export function ticksOf(output: string): Tick[] {
  return [...output.matchAll(/^tick (\d+) at (\d+) ms\r?$/gm)].map((m) => ({ n: Number(m[1]), ms: Number(m[2]) }));
}

/** How far the tick may be from the emulator's clock: wide enough for an emulator's own timer error, narrow enough for a wrong clock. */
const RATE = { min: 0.8, max: 1.25 };

/**
 * Whether the check application's tick kept time. Its own count cannot say: millis() and delay_ms() both count the
 * tick, so a tick ten times too fast still prints "tick 3 at 600 ms". It is timed against the emulator's clock
 * instead: on QEMU, which runs in step with this computer's clock, by when the tick lines arrived (`at`); on Renode,
 * which stops after `runMs` of its own time, by how far the count got in that time.
 */
export function tickTiming(ticks: Tick[], runMs?: number): { ok: boolean; detail: string } {
  const first3 = ticks.slice(0, 3);
  // Each line follows a 200 ms delay; printing it adds a little.
  if (first3.length < 3 || first3.some((t, i) => t.n !== i + 1 || t.ms - (i ? first3[i - 1]!.ms : 0) < 200 || t.ms - (i ? first3[i - 1]!.ms : 0) > 250))
    return { ok: false, detail: `the first three tick lines do not count up by 200 ms: ${first3.map((t) => `${t.n}@${t.ms}`).join(", ") || "none"}` };
  const timed = ticks.filter((t) => t.at !== undefined);
  let rate: number | undefined, against = "", byArrival = false;
  // Two lines or more, at least two delays apart: lines that arrive together then show a fast tick, not a short wait.
  if (timed.length >= 2 && timed.at(-1)!.ms - timed[0]!.ms >= 400) {
    const a = timed[0]!, b = timed.at(-1)!;
    rate = (b.ms - a.ms) / Math.max(b.at! - a.at!, 1);
    against = `${b.ms - a.ms} ms of ticks in ${Math.round(b.at! - a.at!)} ms`;
    byArrival = true;
  } else if (runMs) {
    rate = ticks.at(-1)!.ms / runMs;
    against = `the count reached ${ticks.at(-1)!.ms} ms in a ${runMs} ms run`;
  }
  if (rate === undefined) return { ok: true, detail: "tick not timed: no clock to time it against" };
  const ok = rate >= RATE.min && rate <= RATE.max;
  // A busy computer holds QEMU back, and a held-back QEMU loses ticks: a slow tick there may be the computer's doing.
  const busy = !ok && rate < RATE.min && byArrival ? ". A busy computer slows QEMU's tick: run the self-test again with nothing else running" : "";
  return { ok, detail: `${ok ? "" : "the tick does not keep time: "}${against} (${rate.toFixed(2)}x the emulator's clock)${busy}` };
}

export async function selfTest(log: (line: string) => void = console.log, opts: { packs?: BoardPack[] } = {}): Promise<boolean> {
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
      for (const pack of opts.packs ?? BOARD_PACKS) {
        if (pack.buildSystem === "zephyr" && !zephyrReady) {
          checks.push({ name: `${pack.name}: build`, result: "skip", detail: has("west") ? "ZEPHYR_BASE is not set" : "Zephyr (west) is not installed" });
          continue;
        }
        const dir = path.join(root, pack.id);
        for (const [rel, content] of Object.entries({ ...pack.files, [pack.entry]: packCheck(pack) })) {
          await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
          await writeFile(path.join(dir, rel), content);
        }
        // A board's first Zephyr build fetches its chip's module (hal_nordic is about 270 MB): said as it starts, so a
        // long quiet wait is not taken for a hang.
        const setup = (chunk: string) => { for (const l of chunk.split("\n")) if (/^(?:Installing Zephyr|Fetching Zephyr modules|Installing the compiler|Another install is running)/.test(l)) log(`  …     ${pack.name}: ${l.trim()}`); };
        const built = await engine.build(dir, { system: pack.buildSystem, ...(pack.board ? { board: pack.board } : {}) }, { onOutput: setup });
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
            // QEMU's clock keeps step with this computer's: each tick line is timed as it arrives.
            const arrived = new Map<number, number>();
            let partial = "";
            const onOutput = (chunk: string) => {
              const lines = (partial + chunk).split("\n");
              partial = lines.pop()!;
              for (const l of lines) { const n = /^tick (\d+) at \d+ ms\r?$/.exec(l)?.[1]; if (n) arrived.set(Number(n), performance.now()); }
            };
            const r = await engine.simulate(dir, { engine: "qemu", machine: qemu.machine, seconds: 3 }, { onOutput });
            const ran = r.ok && EXPECT.test(unmarked(r.report));
            const timing = ran ? tickTiming(ticksOf(unmarked(r.report)).map((t) => ({ ...t, ...(arrived.has(t.n) ? { at: arrived.get(t.n)! } : {}) }))) : undefined;
            const ok = ran && timing!.ok;
            checks.push({ name: `${pack.name}: QEMU`, result: ok ? "pass" : "fail", detail: ok ? `ran on ${/ran on "([^"]+)"/.exec(r.report)?.[1] ?? qemu.machine}; ${timing!.detail}` : timing?.detail ?? lastLines(r.report) });
          }
        }
        if (renode) {
          if (!has("renode")) checks.push({ name: `${pack.name}: Renode`, result: "skip", detail: "renode is not installed" });
          else {
            const seconds = 3;
            const r = await engine.simulate(dir, { engine: "renode", machine: renode.platform, uart: renode.uart, seconds, ...(renode.systickHz ? { systickHz: renode.systickHz } : {}) });
            const ran = r.ok && EXPECT.test(unmarked(r.report));
            // Renode runs for `seconds` of its own time, however long that takes here.
            const timing = ran ? tickTiming(ticksOf(unmarked(r.report)), seconds * 1000) : undefined;
            const ok = ran && timing!.ok;
            // A mapping not yet confirmed anywhere is reported, but its failure is information, not a broken bench.
            checks.push({ name: `${pack.name}: Renode`, result: ok ? "pass" : renode.tested ? "fail" : "skip", detail: ok ? `ran on ${renode.platform}; ${timing!.detail}` : `${renode.tested ? "" : "untried mapping did not work: "}${timing?.detail ?? lastLines(r.report)}` });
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
