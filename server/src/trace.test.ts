import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { stopAllRuns, type RunResult } from "./exec.js";
import * as trace from "./trace.js";
import { judgeTrace, registerMap, traceFirmware, type TraceGate, type TracePeripheral, type TraceReport, type TraceTools } from "./trace.js";

/**
 * A trace's report is a function of the image and of what is asked of it, not of how busy Deployable is.
 *
 * No emulator is started here and nothing waits: the programs a trace starts are stood in for, and each test
 * states what the emulator's log held when the run ended and whether the run was stopped by its real-time limit.
 * That is all a busy machine changes: how much log there is when a run is stopped, and how long a run took.
 * The chip is described in the test, so nothing here is one vendor's.
 */

// The image traced: a file that is there (a trace works from a copy of it). What is in it does not matter here: the
// programs that would read it are stood in for.
const HOME = mkdtempSync(path.join(os.tmpdir(), "deployable-trace-test-"));
const FIRMWARE = path.join(HOME, "firmware.elf");
writeFileSync(FIRMWARE, "\x7fELF stand-in");
afterAll(() => rmSync(HOME, { recursive: true, force: true }));

const field = (name: string, offset: number, width = 1, access = "read-write") => ({ name, offset, width, access });
const CHIP: TracePeripheral[] = [
  { name: "CLK", base: "0x40021000", registers: [{ name: "EN", offset: 0x4C, reset: 0, fieldInfo: [field("PORTA", 0), field("PORTC", 2)] }] },
  { name: "PORTA", base: "0x48000000", registers: [{ name: "MODE", offset: 0x00, reset: 0, fieldInfo: [field("M0", 0, 2)] }, { name: "OUT", offset: 0x14, reset: 0, fieldInfo: [field("O", 0, 16)] }] },
  { name: "PORTC", base: "0x48000800", registers: [{ name: "IN", offset: 0x10, reset: 0, fieldInfo: [field("I13", 13, 1, "read-only")] }, { name: "STATE", offset: 0x20, reset: 0, fieldInfo: [field("DONE", 0, 1, "read-only")] }] },
];
const registers = registerMap(CHIP);
const GATES: TraceGate[] = [{ peripheral: "PORTA", register: "CLK.EN", field: "PORTA", mask: 1, on: false }];

// Lines as the emulator logs them. The regions are the chip's pages in address order: CLK, PORTA, PORTC.
const stamp = "06:06:36.4697 [INFO]";
const write = (region: number, offset: number, value: number, pc: number) => `${stamp} periph${region}: [cpu: 0x${pc.toString(16)}] WriteUInt32 to 0x${offset.toString(16)} (unknown), value 0x${value.toString(16)}.`;
const read = (region: number, offset: number, value: number, pc: number) => `${stamp} periph${region}: [cpu: 0x${pc.toString(16)}] ReadUInt32 from 0x${offset.toString(16)} (unknown), returned 0x${value.toString(16)}.`;
const reads = (n: number, region: number, offset: number, value: number, pc: number) => Array.from({ length: n }, () => read(region, offset, value, pc));
const text = (lines: string[]) => `${lines.join("\n")}\n`;
/** The line a hook of the tracer's logs just before it writes the register at `address` itself. */
const mark = (address: number) => `${stamp} DEPLOYABLE-ASSUMED 0x${address.toString(16).toUpperCase().padStart(8, "0")}`;
/** A write to the interrupt controller, at its offset from 0xE000E000. */
const nvic = (offset: number, value: number, pc: number) => `${stamp} nvic: [cpu: 0x${pc.toString(16)}] WriteUInt32 to 0x${offset.toString(16)} (unknown), value 0x${value.toString(16)}.`;
const PORTC_IN = 0x48000810, PORTC_STATE = 0x48000820;

/** What one run of the emulator left behind. */
interface Ran { log: string; timedOut?: boolean; tookMs?: number }

/**
 * The tools of a trace, with the emulator answered by `emulate`: it is told which run of the trace this is and how
 * many waits the run was told to end, and says what the log held. `clock` is moved on by what each run took.
 */
function tools(emulate: (run: number, hooks: number) => Ran, clock = { now: 0 }): TraceTools & { limits: number[]; scripts: string[] } {
  const limits: number[] = [];
  const scripts: string[] = [];
  let runs = 0;
  const done = (over: Partial<RunResult> = {}): RunResult => ({ command: "", exitCode: 0, output: "", durationMs: 0, timedOut: false, ...over });
  return {
    limits,
    scripts,
    run: async (command, args, opts) => {
      if (command.endsWith("readelf")) return done({ output: "  LOAD           0x010000 0x08000000 0x08000000 0x00400 0x00400 R E 0x10000\n  LOAD           0x020000 0x20000000 0x08000400 0x00010 0x00100 RW  0x10000\n" });
      if (command.endsWith("objcopy")) { const image = Buffer.alloc(64); image.writeUInt32LE(0x20002000, 0); await writeFile(args[args.length - 1]!, image); return done(); }
      if (command !== "renode") return done({ exitCode: 1 });
      const script = await readFile(args[args.length - 1]!, "utf8");
      scripts.push(script);
      const ran = emulate(++runs, script.split("AddWatchpointHook").length - 1);
      await writeFile(/^logFile @(\S+)/m.exec(script)![1]!, ran.log);
      clock.now += ran.tookMs ?? 0;
      limits.push(opts?.timeoutMs ?? 0);
      return done(ran.timedOut ? { timedOut: true, exitCode: null } : {});
    },
  };
}
const traced = (emulate: (run: number, hooks: number) => Ran, clock?: { now: number }) => { const t = tools(emulate, clock); return traceFirmware({ firmware: FIRMWARE, peripherals: CHIP, core: "CM4" }, t).then((report) => ({ report, limits: t.limits })); };

// Start-up that uses a port before its clock is on (a finding), then turns the clock on and sets an output.
const startUp = [write(1, 0x00, 1, 0x8000100), write(0, 0x4C, 1, 0x8000104), write(1, 0x14, 1, 0x8000108)];

afterEach(() => { vi.restoreAllMocks(); });

describe("a run stopped by its real-time limit", () => {
  it("gives no result and nothing to judge, however much of its log was written", async () => {
    for (const part of [startUp.slice(0, 1), startUp, [...startUp, ...reads(900, 2, 0x10, 0, 0x8000200)]]) {
      const { report } = await traced(() => ({ log: text(part), timedOut: true }));
      expect(report.ran).toBe(false);
      expect(report.expired).toBe(true);
      expect(report.reason).toMatch(/real time/);
      expect(report.events).toEqual([]);
      expect(report.written).toEqual({});
      const judged = judgeTrace(report, registers, GATES);
      expect(judged.findings).toEqual([]);
      expect(judged.notDecided).toHaveLength(1);
    }
  });

  it("says how far it had got: which run of the trace, and how many accesses were logged", async () => {
    const { report } = await traced(() => ({ log: text(startUp), timedOut: true }));
    expect(report.reason).toMatch(/run 1 of the trace/);
    expect(report.reason).toMatch(/3 register accesses/);
  });

  it("gives no result when it is a later run of the trace that was stopped: the runs before it are not reported in its place", async () => {
    const stuck = text([...startUp, ...reads(5000, 2, 0x10, 0, 0x8000200)]);
    const { report } = await traced((run) => (run === 1 ? { log: stuck } : { log: text(startUp), timedOut: true }));
    expect(report.ran).toBe(false);
    expect(report.expired).toBe(true);
    expect(report.reason).toMatch(/run 2 of the trace/);
  });

  it("is still read when its log already shows all that is read of a run: a wait reached before the stop", async () => {
    const log = text([...startUp, ...reads(5000, 2, 0x10, 0, 0x8000200)]);
    const stopped = await traced(() => ({ log, timedOut: true }));
    const ended = await traced(() => ({ log }));
    expect(stopped.report.ran).toBe(true);
    expect(stopped.report).toEqual(ended.report);
  });
});

describe("a run that became a wait", () => {
  it("gives one report however much later it was stopped, and whatever the image did after that", async () => {
    const until = (more: string[]) => text([...startUp, ...reads(4000, 2, 0x10, 0, 0x8000200), ...more]);
    const reports = [];
    for (const more of [[], reads(1, 2, 0x10, 0, 0x8000200), reads(2500, 2, 0x10, 0, 0x8000200), [...reads(300, 2, 0x10, 0, 0x8000200), write(1, 0x14, 0, 0x8000300), ...reads(700, 0, 0x4C, 1, 0x8000304)]]) {
      reports.push((await traced(() => ({ log: until(more) }))).report);
    }
    expect(reports[0]!.ran).toBe(true);
    expect(reports[0]!.stuck).toMatchObject({ name: "PORTC.IN", pc: 0x8000200, reads: 4000 });
    expect(reports[0]!.truncated).toBe(false);
    for (const other of reports.slice(1)) expect(other).toEqual(reports[0]);
  });

  it("is cut where the wait is long enough to be one, and a shorter stretch of the same read is not a wait", () => {
    const log = text([...startUp, ...reads(10, 2, 0x10, 0, 0x8000200), write(1, 0x14, 0, 0x8000300), ...reads(12, 2, 0x10, 0, 0x8000200), write(1, 0x14, 1, 0x8000300)]);
    expect(trace.waitCut(log, 12)).toEqual({ text: log.slice(0, log.lastIndexOf("\n", log.length - 2) + 1), waited: true });
    expect(trace.waitCut(log, 13)).toEqual({ text: log, waited: false });
    // Another value, another register, or anything else logged in between: not the same read going on.
    expect(trace.waitCut(text([...reads(6, 2, 0x10, 0, 0x8000200), ...reads(6, 2, 0x10, 1, 0x8000200)]), 12).waited).toBe(false);
    expect(trace.waitCut(text([...reads(6, 2, 0x10, 0, 0x8000200), ...reads(6, 2, 0x20, 0, 0x8000200)]), 12).waited).toBe(false);
    expect(trace.waitCut(text([...reads(6, 2, 0x10, 0, 0x8000200), `${stamp} something else`, ...reads(6, 2, 0x10, 0, 0x8000200)]), 12).waited).toBe(false);
    // Whatever the run that ends a wait is stopped for (see endsInWait), the cut is at or before the stop.
    const tail = text(reads(4001, 2, 0x10, 0, 0x8000200));
    expect(trace.endsInWait(tail)).toBe(true);
    expect(trace.waitCut(tail).waited).toBe(true);
  });
});

describe("a run that reaches the end of its own time", () => {
  it("has its log written out before the emulator quits, which otherwise drops what it has not yet written", async () => {
    const t = tools(() => ({ log: text(startUp) }));
    const report = await traceFirmware({ firmware: FIRMWARE, peripherals: CHIP, core: "CM4" }, t);
    expect(report.ran).toBe(true);
    const lines = t.scripts[0]!.trim().split("\n");
    expect(lines[lines.length - 1]).toBe("quit");
    expect(lines[lines.length - 2]).toMatch(/Logger\.Flush\(\)/);
    expect(lines[lines.length - 3]).toMatch(/^emulation RunFor /);
  });
});

describe("the runs of one trace", () => {
  // The image waits on an input, then on a status bit, then sets an output and idles: three runs find that out.
  // The tracer's hook ends each wait: its mark, then its write, at the instruction whose read ran it.
  const first = [...startUp, ...reads(4200, 2, 0x10, 0, 0x8000200)];
  const second = [...startUp, ...reads(3, 2, 0x10, 0, 0x8000200), mark(PORTC_IN), write(2, 0x10, 0x2000, 0x8000200), read(2, 0x10, 0x2000, 0x8000200), write(1, 0x14, 3, 0x8000300), ...reads(4200, 2, 0x20, 0, 0x8000400)];
  const third = [...second.slice(0, -4200), ...reads(3, 2, 0x20, 0, 0x8000400), mark(PORTC_STATE), write(2, 0x20, 1, 0x8000400), read(2, 0x20, 1, 0x8000400), write(1, 0x14, 7, 0x8000500)];
  const image = (_run: number, hooks: number) => text([first, second, third][Math.min(hooks, 2)]!);

  it("are as many, with the same limit each, whether each took a moment or most of a minute", async () => {
    const clock = { now: 1_000_000 };
    vi.spyOn(Date, "now").mockImplementation(() => clock.now);
    const quick = await traced((run, hooks) => ({ log: image(run, hooks), tookMs: 10 }), clock);
    const slow = await traced((run, hooks) => ({ log: image(run, hooks), tookMs: 24_000 }), clock);
    expect(quick.report.ran).toBe(true);
    expect(quick.report.stuck).toBeUndefined();
    expect(quick.report.assumedWaits?.map((w) => w.name)).toEqual(["PORTC.IN", "PORTC.STATE"]);
    expect(quick.report.written["PORTA.OUT"]?.last).toBe(7);
    // The hooks' writes are the tracer's, not the firmware's.
    expect(quick.report.written["PORTC.IN"]).toBeUndefined();
    expect(quick.report.written["PORTC.STATE"]).toBeUndefined();
    expect(slow.limits).toEqual(quick.limits);
    expect(new Set(slow.limits).size).toBe(1);
    expect(slow.report).toEqual(quick.report);
    expect(quick.report.runs).toBe(3);
  });

  it("stop at a count, and the report says how many were made", async () => {
    // A wait that ending never helps: the second run gets no further than the first, and no third is made.
    const { report, limits } = await traced(() => ({ log: text(first) }));
    expect(report.stuck).toMatchObject({ name: "PORTC.IN" });
    expect(report.runs).toBe(2);
    expect(limits).toHaveLength(2);
  });
});

/**
 * The tools of a trace that makes all its runs in one emulator, driven through its monitor: each run's script is
 * answered by `emulate`, as in `tools`, and the emulator says when it has done a script, after echoing the command.
 * `paused` puts the line the emulator logs each time a run made in stretches pauses into every log, every so many lines.
 */
function monitorTools(emulate: (run: number, hooks: number) => Ran, paused = 0, keep = false): TraceTools & { starts: number; quits: number; stops: number; scripts: string[]; cwds: string[] } {
  const done = (over: Partial<RunResult> = {}): RunResult => ({ command: "", exitCode: 0, output: "", durationMs: 0, timedOut: false, ...over });
  const t = {
    starts: 0, quits: 0, stops: 0, scripts: [] as string[], cwds: [] as string[], oneEmulator: true, keepEmulator: keep,
    run: async (command: string, args: string[], opts?: Parameters<TraceTools["run"]>[2]): Promise<RunResult> => {
      if (command.endsWith("readelf")) return done({ output: "  LOAD           0x010000 0x08000000 0x08000000 0x00400 0x00400 R E 0x10000\n  LOAD           0x020000 0x20000000 0x08000400 0x00010 0x00100 RW  0x10000\n" });
      if (command.endsWith("objcopy")) { const image = Buffer.alloc(64); image.writeUInt32LE(0x20002000, 0); await writeFile(args[args.length - 1]!, image); return done(); }
      if (command !== "renode" || !opts?.stdin) return done({ exitCode: 1 });
      t.starts++;
      if (opts.cwd) t.cwds.push(opts.cwd);
      let runs = 0;
      return new Promise<RunResult>((resolve) => {
        const end = (exitCode: number | null) => resolve(done({ exitCode }));
        opts.signal?.addEventListener("abort", () => { t.stops++; end(null); }, { once: true });
        let queue = Promise.resolve();
        opts.stdin!((text) => {
          for (const line of text.split("\n").filter(Boolean)) queue = queue.then(async () => {
            const include = /^include @(\S+\.resc)$/.exec(line);
            if (include) {
              const script = await readFile(include[1]!, "utf8");
              t.scripts.push(script);
              let log = emulate(++runs, script.split("AddWatchpointHook").length - 1).log;
              if (paused) log = log.split("\n").map((l, i) => (i && i % paused === 0 ? `${stamp} machine-0: Machine paused.\n${stamp} machine-0: Machine resumed.\n${l}` : l)).join("\n");
              await writeFile(/^logFile @(\S+)/m.exec(script)![1]!, log);
              return;
            }
            const said = /^deployable_end (\d+)$/.exec(line);
            if (said) opts.onOutput?.(`(machine-0) ${line}\nDEPLOYABLE-RUN-END ${said[1]}\n(machine-0) `);
            if (line === "quit") { t.quits++; end(0); }
          });
        });
      });
    },
  };
  return t;
}

describe("the runs of one trace in one emulator", () => {
  const first = [...startUp, ...reads(4200, 2, 0x10, 0, 0x8000200)];
  const second = [...startUp, ...reads(3, 2, 0x10, 0, 0x8000200), mark(PORTC_IN), write(2, 0x10, 0x2000, 0x8000200), read(2, 0x10, 0x2000, 0x8000200), write(1, 0x14, 3, 0x8000300), ...reads(4200, 2, 0x20, 0, 0x8000400)];
  const third = [...second.slice(0, -4200), ...reads(3, 2, 0x20, 0, 0x8000400), mark(PORTC_STATE), write(2, 0x20, 1, 0x8000400), read(2, 0x20, 1, 0x8000400), write(1, 0x14, 7, 0x8000500)];
  const image = (_run: number, hooks: number) => ({ log: text([first, second, third][Math.min(hooks, 2)]!) });
  const request = { firmware: FIRMWARE, peripherals: CHIP, core: "CM4" };

  it("give the report that runs each in an emulator of their own give, with the emulator started once and let go after", async () => {
    const own = await traceFirmware(request, tools(image));
    const t = monitorTools(image);
    const one = await traceFirmware(request, t);
    expect(one).toEqual(own);
    expect(one.runs).toBe(3);
    expect(t.starts).toBe(1);
    expect(t.quits).toBe(1);
    // Each run starts from an empty emulation, has a log of its own, and is told when to stop, not quit.
    for (const script of t.scripts) {
      expect(script.split("\n")[0]).toBe("Clear");
      expect(script).toMatch(/^deployable_run \d+ \d+ "\S+"$/m);
      expect(script).not.toMatch(/^quit$/m);
      expect(script).not.toMatch(/^emulation RunFor/m);
    }
    expect(new Set(t.scripts.map((s) => /^logFile @(\S+)/m.exec(s)![1])).size).toBe(3);
  });

  it("is not changed by the lines the emulator logs each time it pauses between stretches of a run, also in the middle of a wait", async () => {
    const own = await traceFirmware(request, tools(image));
    const one = await traceFirmware(request, monitorTools(image, 700));
    expect(one).toEqual(own);
    expect(one.assumedWaits?.map((w) => w.name)).toEqual(["PORTC.IN", "PORTC.STATE"]);
    const wait = text(reads(4000, 2, 0x10, 0, 0x8000200));
    const interrupted = wait.replace(/\n/g, (_m, at: number) => (at % 50_000 < 100 ? `\n${stamp} machine-0: Machine paused.\n${stamp} machine-0: Machine resumed.\n` : "\n"));
    expect(interrupted.length).toBeGreaterThan(wait.length);
    expect(trace.waitCut(interrupted).waited).toBe(false);
    expect(trace.waitCut(trace.withoutPauses(interrupted)).waited).toBe(true);
  });

  it("can be kept for the next trace, which then starts no emulator of its own", async () => {
    const t = monitorTools(image, 0, true);
    const a = await traceFirmware(request, t);
    const b = await traceFirmware(request, t);
    expect(b).toEqual(a);
    expect(t.starts).toBe(1);
    expect(t.quits).toBe(0);
    trace.releaseEmulator();
    await new Promise((r) => setTimeout(r, 10));
    expect(t.quits).toBe(1);
  });
});

describe("a field named in the vendor's other spelling", () => {
  it("is found when exactly one field of the register fits, and not when two do", async () => {
    const { fieldOf } = await import("./tracefields.js");
    const reg = (fields: string[]) => [{ peripheral: "GPIOA", register: "MODER", address: 0x48000000, reset: 0, fields: fields.map((name, i) => ({ name, offset: i * 2, width: 2 })) }] as never;
    expect(fieldOf(reg(["MODER4", "MODER5"]), "GPIOA.MODER.MODE5")?.field.name).toBe("MODER5");
    expect(fieldOf(reg(["MODE5"]), "GPIOA.MODER.MODER5")?.field.name).toBe("MODE5");
    expect(fieldOf(reg(["MODER5", "MODEX5"]), "GPIOA.MODER.MODE5")).toBeUndefined();
    expect(fieldOf(reg(["MODER5"]), "GPIOA.MODER.OT5")).toBeUndefined();
    expect(fieldOf(reg(["MODER5"]), "GPIOA.MODER.MODER5")?.field.name).toBe("MODER5");
    // A field the description gives bit by bit is read as one, at the first bit's place.
    const bits = [{ peripheral: "RCC", register: "CFGR", address: 0x40023808, reset: 0, fields: [{ name: "SW0", offset: 0, width: 1 }, { name: "SW1", offset: 1, width: 1 }, { name: "SWS0", offset: 2, width: 1 }, { name: "SWS1", offset: 3, width: 1 }] }] as never;
    expect(fieldOf(bits, "RCC.CFGR.SW")?.field).toMatchObject({ name: "SW", offset: 0, width: 2 });
    expect(fieldOf(bits, "RCC.CFGR.SWS")?.field).toMatchObject({ name: "SWS", offset: 2, width: 2 });
    expect(fieldOf(bits, "RCC.CFGR.HPRE")).toBeUndefined();
  });
});

describe("the tracer's own writes", () => {
  const regions = trace.peripheralRegions(registers);
  it("are the writes its hooks mark: the firmware clearing a flag right after the loop that waited for it is the firmware's", () => {
    const wait = { address: PORTC_IN, pc: 0x8000200, mask: 1 << 13, base: 0 };
    // The wait, the hook's own read, its mark and its write, the read that ends the wait, then the firmware's own
    // write to the same register 6 bytes after the loop's read, and an output set.
    const log = text([...reads(3, 2, 0x10, 0, 0x8000200), mark(PORTC_IN), write(2, 0x10, 0x2000, 0x8000200), read(2, 0x10, 0x2000, 0x8000200), write(2, 0x10, 0, 0x8000206), write(1, 0x14, 1, 0x800020A)]);
    const r = trace.readTrace(log, regions, registers, undefined, [], [wait]);
    expect(r.events.filter((e) => e.assumed).map((e) => e.pc)).toEqual([0x8000200]);
    expect(r.written["PORTC.IN"]).toMatchObject({ writes: 1, last: 0 });
    expect(trace.firmwareWrites(r)).toBe(2);
  });

  it("are not taken from the shape of a write: a read-modify-write that clears a bit taken to clear by itself is the firmware's", () => {
    const clearing = [{ address: PORTC_STATE, mask: 1 }];
    const log = text([
      write(2, 0x20, 1, 0x8000300),
      // The hook, just before the firmware's read: its own read, its mark, its write.
      read(2, 0x20, 1, 0x8000304), mark(PORTC_STATE), write(2, 0x20, 0, 0x8000304), read(2, 0x20, 0, 0x8000304),
      // The firmware sets the bit again, reads it back and clears it itself.
      write(2, 0x20, 1, 0x8000310), read(2, 0x20, 1, 0x8000312), write(2, 0x20, 0, 0x8000314),
    ]);
    const r = trace.readTrace(log, regions, registers, undefined, clearing, []);
    expect(r.events.filter((e) => e.assumed).map((e) => e.pc)).toEqual([0x8000304]);
    expect(r.written["PORTC.STATE"]).toMatchObject({ writes: 3, last: 0 });
  });

  it("are only those of a register a hook was set on", () => {
    const log = text([read(2, 0x10, 0, 0x8000200), mark(PORTC_IN), write(2, 0x10, 0x2000, 0x8000200)]);
    expect(trace.readTrace(log, regions, registers).written["PORTC.IN"]).toMatchObject({ writes: 1 });
  });

  it("are marked in the log by the hooks the emulator is given, before each write they make", () => {
    const ended = trace.endedWaitHook({ address: PORTC_IN, pc: 0x8000200, mask: 1 << 13, base: 0 });
    const several = trace.endedWaitHook({ address: PORTC_IN, pc: 0x8000200, mask: 1, base: 0, also: [2, 3] });
    const cleared = trace.selfClearingHook({ address: PORTC_STATE, mask: 1 });
    for (const [hook, address] of [[ended, PORTC_IN], [several, PORTC_IN], [cleared, PORTC_STATE]] as const) {
      const at = `0x${address.toString(16).toUpperCase().padStart(8, "0")}`;
      expect(hook).toContain(`Logger.Log(LogLevel.Info, 'DEPLOYABLE-ASSUMED ${at}'), self.WriteDoubleWord(${at},`);
      expect(hook.split("WriteDoubleWord")).toHaveLength(2);
    }
  });
});

describe("the interrupts an image enables", () => {
  const regions = trace.peripheralRegions(registers);
  it("are those enabled at the end of the run: one disabled again in the clear-enable register is not", () => {
    // Interrupts 40 and 41 enabled (ISER1, bits 8 and 9), then 40 disabled (ICER1), then 3 enabled and disabled.
    const log = text([nvic(0x104, 0x300, 0x8000100), nvic(0x184, 0x100, 0x8000104), nvic(0x100, 0x8, 0x8000108), nvic(0x180, 0x8, 0x800010C)]);
    expect(trace.readTrace(log, regions, registers).irqsEnabled).toEqual([41]);
    // Enabled again after: enabled at the end.
    expect(trace.readTrace(text([...log.trim().split("\n"), nvic(0x104, 0x100, 0x8000110)]), regions, registers).irqsEnabled).toEqual([40, 41]);
  });
});

describe("whether an enabled interrupt has a handler", () => {
  // A Zephyr image as objcopy flattens it: the core's 16 vectors, then every device vector at _isr_wrapper, and at
  // 0x08000800 its table of handlers (_sw_isr_table), an argument and a handler per interrupt.
  const WRAPPER = 0x08000301, SPURIOUS = 0x08000311, BUTTON = 0x08000321, DIRECT = 0x08000331, IRQS = 64;
  const zephyrImage = (connected: Record<number, number> = { 40: BUTTON }, vectors: Record<number, number> = {}) => {
    const image = Buffer.alloc(0x1000);
    image.writeUInt32LE(0x20002000, 0);
    image.writeUInt32LE(0x08000201, 4);
    for (let i = 0; i < IRQS; i++) image.writeUInt32LE(vectors[i] ?? WRAPPER, (16 + i) * 4);
    for (let i = 0; i < IRQS; i++) image.writeUInt32LE(connected[i] ?? SPURIOUS, 0x800 + i * 8 + 4);
    return image;
  };
  const line = (n: number, value: number, size: number, type: string, name: string) => `    ${n}: ${value.toString(16).padStart(8, "0")} ${String(size).padStart(5)} ${type.padEnd(7)} GLOBAL DEFAULT    1 ${name}`;
  /** `readelf -sW` of the image; `table` is where the symbol puts _sw_isr_table. */
  const symbols = (table = 0x08000800, more: string[] = []) => [
    "Symbol table '.symtab' contains 9 entries:", "   Num:    Value  Size Type    Bind   Vis      Ndx Name", "     0: 00000000     0 NOTYPE  LOCAL  DEFAULT  UND ",
    line(1, 0x08000040, IRQS * 4, "OBJECT", "_irq_vector_table"), line(2, WRAPPER, 40, "FUNC", "_isr_wrapper"), line(3, SPURIOUS, 8, "FUNC", "z_irq_spurious"),
    line(4, BUTTON, 20, "FUNC", "button_isr"), line(5, DIRECT, 20, "FUNC", "timer_direct_isr"), line(6, table, IRQS * 8, "OBJECT", "_sw_isr_table"),
    "     7: 00000000     0 NOTYPE  GLOBAL DEFAULT  UND k_unused", ...more.map((name, i) => line(8 + i, 0x08000341, 10, "FUNC", name)),
  ].join("\n");
  const FLASH = "  LOAD           0x010000 0x08000000 0x08000000 0x01000 0x01000 R E 0x10000\n";
  const elf = (s = symbols(), headers = FLASH) => ({ symbols: trace.imageSymbols(s), programHeaders: headers });

  it("is read for a Zephyr image from its table of handlers, not from its vectors, which all lead to one routine", () => {
    expect(trace.imageSymbols(symbols()).map((s) => s.name)).toEqual(["_irq_vector_table", "_isr_wrapper", "z_irq_spurious", "button_isr", "timer_direct_isr", "_sw_isr_table"]);
    // 40 has a handler connected, 41 has none, 42 has a vector of its own, 43's vector is z_irq_spurious itself.
    expect(trace.interruptHandlers(zephyrImage({ 40: BUTTON }, { 42: DIRECT, 43: SPURIOUS }), [40, 41, 42, 43], elf())).toEqual({ defaulted: [41, 43], zephyr: true });
    expect(trace.interruptHandlers(zephyrImage({ 40: BUTTON, 41: BUTTON }), [40, 41], elf())).toEqual({ defaulted: [], zephyr: true });
  });

  it("is not judged where the image does not show it: a table that cannot be read, or one the image can change while it runs", () => {
    const outside = trace.interruptHandlers(zephyrImage(), [40, 41], elf(symbols(0x08002000)));
    expect(outside.defaulted).toEqual([]);
    expect(outside.unjudged?.map((u) => u.irq)).toEqual([40, 41]);
    expect(outside.unjudged?.[0]?.reason).toMatch(/_sw_isr_table\) could not be read/);
    // Read in the wrong place: its entries are no routines of the image, and nothing is concluded from them.
    expect(trace.interruptHandlers(zephyrImage(), [41], elf(symbols(0x08000400))).unjudged?.map((u) => u.irq)).toEqual([41]);
    // Nor are zeros, though a file's symbol is at 0.
    expect(trace.interruptHandlers(zephyrImage(), [41], elf(`${symbols(0x08000C00)}\n     9: 00000000     0 FILE    LOCAL  DEFAULT  ABS isr_tables.c`)).unjudged?.map((u) => u.irq)).toEqual([41]);
    // An image that can connect handlers while it runs: what its table starts with is no verdict.
    const dynamic = trace.interruptHandlers(zephyrImage(), [40, 41], elf(symbols(undefined, ["arch_irq_connect_dynamic"])));
    expect(dynamic).toMatchObject({ defaulted: [], unjudged: [{ irq: 41, reason: expect.stringMatching(/dynamic interrupts/) }] });
    // A table copied into RAM at start-up is read where the image stores it.
    const ram = FLASH.replace("0x01000 0x01000", "0x00800 0x00800") + "  LOAD           0x010800 0x20000000 0x08000800 0x00200 0x00200 RW  0x10000\n";
    expect(trace.interruptHandlers(zephyrImage(), [40, 41], elf(symbols(0x20000000), ram))).toMatchObject({ defaulted: [], unjudged: [{ irq: 41 }] });
    // Said as what the image shows (a table in RAM), not as dynamic interrupts it may not have.
    const inRam = trace.interruptHandlers(zephyrImage(), [41], elf(symbols(0x20000000), ram)).unjudged?.[0]?.reason;
    expect(inRam).toMatch(/copies that table into RAM at start-up, where the program can change it/);
    expect(inRam).not.toMatch(/dynamic interrupts/);
  });

  it("is judged from the vectors for an image without Zephyr's table: the vector most of them share is the default handler", () => {
    const image = zephyrImage({}, { 40: BUTTON });
    expect(trace.interruptHandlers(image, [40, 41], elf(symbols().split("\n").filter((l) => !/_isr_wrapper|_sw_isr_table/.test(l)).join("\n")))).toEqual({ defaulted: [41] });
    expect(trace.interruptHandlers(image, [40, 41])).toEqual({ defaulted: [41] });
  });

  it("decides the finding of a traced Zephyr image, and says which handler it still goes to", async () => {
    const log = text([...startUp, nvic(0x104, 0x300, 0x8000110)]);
    const run: TraceTools["run"] = async (command, args) => {
      const done = (over: Partial<RunResult> = {}): RunResult => ({ command, exitCode: 0, output: "", durationMs: 0, timedOut: false, ...over });
      if (command.endsWith("readelf")) return done({ output: args[0] === "-sW" ? symbols() : FLASH });
      if (command.endsWith("objcopy")) { await writeFile(args[args.length - 1]!, zephyrImage()); return done(); }
      if (command !== "renode") return done({ exitCode: 1 });
      await writeFile(/^logFile @(\S+)/m.exec(await readFile(args[args.length - 1]!, "utf8"))![1]!, log);
      return done();
    };
    const report = await traceFirmware({ firmware: FIRMWARE, peripherals: CHIP, core: "CM4" }, { run });
    expect(report).toMatchObject({ ran: true, irqsEnabled: [40, 41], irqsDefaulted: [41], zephyrIrqTable: true });
    const judged = judgeTrace(report, registers, [], { 40: "EXTI15_10", 41: "RTC_Alarm" }, report.irqsDefaulted);
    const about = judged.findings.filter((f) => /^Interrupt/.test(f));
    expect(about).toHaveLength(1);
    expect(about[0]).toMatch(/^Interrupt 41 \(RTC_Alarm\) is enabled .* no handler is connected to it: .*z_irq_spurious/);
    // One it could not judge is said to be undecided, never a finding.
    const unread = judgeTrace({ ...report, irqsDefaulted: [], irqsUnjudged: [{ irq: 40, reason: "the image's table of interrupt handlers (_sw_isr_table) could not be read" }] }, registers, [], { 40: "EXTI15_10" }, []);
    expect(unread.findings.filter((f) => /^Interrupt/.test(f))).toEqual([]);
    expect(unread.notDecided).toContain("Interrupt 40 (EXTI15_10) is enabled in the interrupt controller. Whether a handler is connected to it was not decided: the image's table of interrupt handlers (_sw_isr_table) could not be read.");
  });
});

describe("a short answer about a trace", () => {
  it("names a field the way the report keys it, however it was written", async () => {
    expect(trace.canonicalField("GPIOA->MODER.MODE5")).toBe("GPIOA.MODER.MODE5");
    expect(trace.canonicalField(" gpioa . moder . mode5 ")).toBe("GPIOA.MODER.MODE5");
    expect(trace.canonicalField("irq  EXTI15_10")).toBe("IRQ EXTI15_10");
    const { traceFields } = await import("./tracefields.js");
    const asked = ["porta->mode.m0", "PortA.Out.O"];
    const r = traceFields({ written: { "PORTA.MODE": { writes: 1, last: 1, first: 1 } }, irqsEnabled: [] }, registers, [], asked);
    for (const a of asked) expect(r.fields[trace.canonicalField(a)]).toBeDefined();
    expect(r.fields[trace.canonicalField("porta->mode.m0")]).toBe(1);
  });

  it("gives what the firmware wrote to each field asked about before and after each stimulus, and the findings", async () => {
    const { stimulated } = await import("./tracestimulus.js");
    const report = {
      stimuli: [{ name: "PORTC.IN.I13", value: 1, afterMs: 10, applied: true, was: 0, held: 0x2000, changed: true }],
      phases: [
        { after: 0, accesses: 7, events: [], writes: { "PORTA.OUT": [{ value: 0, covered: 0xFFFF_FFFF, times: 2, pc: 0x8000300 }] }, reads: { "PORTC.IN": 5 } },
        { after: 1, accesses: 10, events: [], writes: { "PORTA.OUT": [{ value: 1, covered: 0xFFFF_FFFF, times: 3, pc: 0x8000310 }] }, reads: { "PORTC.IN": 7 } },
      ],
      sources: { 0x8000310: "src/main.c:20 (main)" },
      instructionsPerMs: 10_000,
    };
    const s = stimulated(report, registers, [{ field: "portc->in.i13", value: 1 }], [], ["porta->out.o"]);
    const text = trace.leanStimulated({ findings: ["PORTA.MODE is written at src/main.c:9 before the clock of PORTA is enabled."], stimulated: s }, ["porta->out.o", "IRQ 40", "PORTX.Y.Z"]);
    expect(text).toContain("1. PORTC.IN.I13 = 1: written; the firmware read its register 7 times in the 10 ms after it and 5 in the stretch before.");
    expect(text).toContain("PORTA.OUT.O: before the first stimulus: 0 (2x); after stimulus 1: 1 (3x at src/main.c:20).");
    expect(text).toContain("PORTX.Y.Z: not a field of the chip's description");
    expect(text).not.toMatch(/IRQ 40/);
    expect(text).toMatch(/Findings, certain from the run:\n- PORTA.MODE is written at src\/main.c:9/);
    expect(text).toMatch(/10000 instructions were counted as 1 ms/);
    // A stimulus that was not made says why; with nothing to say, nothing is said.
    const refused = stimulated({}, registers, [{ field: "PORTC.IN.NOPE", value: 1 }], ["the chip's SVD has no register field PORTC.IN.NOPE"], []);
    expect(trace.leanStimulated({ stimulated: refused }, [])).toMatch(/1\. PORTC\.IN\.NOPE = 1: not written: the chip's SVD has no register field PORTC\.IN\.NOPE\./);
    expect(trace.leanStimulated({ findings: [] }, ["PORTA.OUT.O"])).toBe("");
  });

  it("does not say a field was not written when no stimulus was made, and the run was not split into stretches", async () => {
    const { stimulated } = await import("./tracestimulus.js");
    // A stimulus that cannot be placed: the image is traced without any, and it writes PORTA.OUT all the same.
    const ran = { written: { "PORTA.OUT": { writes: 3, last: 1, first: 2 } }, phases: undefined };
    const refused = stimulated(ran, registers, [{ field: "PORTC.IN.NOPE", value: 1 }], ["the chip's SVD has no register field PORTC.IN.NOPE"], ["PORTA.OUT.O"]);
    const notRun = stimulated({}, registers, [{ field: "PORTC.IN.I13", value: 1 }], [], ["PORTA.OUT.O"]);
    for (const s of [refused, notRun]) {
      const text = trace.leanStimulated({ stimulated: s }, ["PORTA.OUT.O"]);
      expect(text).toMatch(/1\. PORTC\.IN\.(NOPE|I13) = 1: not written: /);
      expect(text).not.toMatch(/PORTA\.OUT\.O: .*not written/);
      expect(text).toMatch(/No stimulus was made, so the firmware's writes are not split into stretches before and after one/);
    }
    // One the run was cut short before still shows what the firmware did up to there.
    const cut = stimulated({ stimuli: [{ name: "PORTC.IN.I13", value: 1, afterMs: 10, applied: false, reason: "the trace was cut short before it" }], phases: [{ after: 0, accesses: 7, events: [], writes: { "PORTA.OUT": [{ value: 1, covered: 0xFFFF_FFFF, times: 2, pc: 0x8000300 }] }, reads: {} }], logCut: true }, registers, [{ field: "PORTC.IN.I13", value: 1 }], [], ["PORTA.OUT.O"]);
    expect(trace.leanStimulated({ stimulated: cut }, ["PORTA.OUT.O"])).toContain("PORTA.OUT.O: before the first stimulus: 1 (2x).");
  });
});

describe("the memory a traced image gets", () => {
  // A Zephyr image for the STM32G431 (32 KB of RAM): its stack pointer starts at the top of the interrupt stack, and
  // its C library hands the RAM above the image, up to __kernel_ram_end, to malloc.
  const headers = [
    "  LOAD           0x0000d4 0x08000000 0x08000000 0x0416c 0x0416c RWE 0x4",
    "  LOAD           0x004240 0x20000000 0x0800416c 0x0006c 0x0006c RW  0x4",
    "  LOAD           0x0042ac 0x080041d8 0x080041d8 0x00004 0x00004 R   0x1",
    "  LOAD           0x000000 0x20000070 0x20000070 0x00000 0x01150 RW  0x40",
  ].join("\n");
  it("reaches the end of RAM the image's linker script gives, so a heap at the top of RAM is not lost", () => {
    const symbols = "200011c0 B _end\n20008000 A __kernel_ram_end\n00007f90 A __kernel_ram_size\n";
    expect(trace.ramEndOf(symbols)).toBe(0x20008000);
    expect(trace.ramEndOf("20005000 D _estack\n")).toBe(0x20005000);
    expect(trace.ramEndOf("08000000 T main\n")).toBeUndefined();
    expect(trace.imageMemory(headers, 0x20001180)?.ram).toEqual({ start: 0x20000000, end: 0x20002000 });
    expect(trace.imageMemory(headers, 0x20001180, 0x20008000)).toEqual({ flash: { start: 0x08000000, end: 0x08005000 }, ram: { start: 0x20000000, end: 0x20008000 } });
    // An end below what the image already uses, or one far away, changes nothing.
    expect(trace.imageMemory(headers, 0x20001180, 0x20001000)?.ram.end).toBe(0x20002000);
    expect(trace.imageMemory(headers, 0x20001180, 0x40000000)?.ram.end).toBe(0x20002000);
    // A screen's pictures in a memory chip of their own: a block beside RAM, which stays as it was.
    const screen = trace.imageMemory(`${headers}\n  LOAD           0x000000 0xc0000000 0xc0000000 0x00000 0xbb800 RW  0x20`, 0x20001180);
    expect(screen?.ram).toEqual({ start: 0x20000000, end: 0x20002000 });
    expect(screen?.extra).toEqual([{ start: 0xc0000000, end: 0xc00bc000 }]);
    expect(trace.platformText("cortex-m7", screen!, [])).toContain("extra0: Memory.MappedMemory @ sysbus 0xC0000000\n    size: 0xBC000\n");
  });
  it("does not report the processor's own system registers as findings, only as not checked", () => {
    const report = { ran: true, events: [], truncated: false, written: {}, irqsEnabled: [], presetReady: [], unnamed: [{ address: 0xE0042004, op: "write" as const, pc: 0x8000100 }, { address: 0x40009000, op: "read" as const, pc: 0x8000200 }] };
    const judged = judgeTrace(report as Parameters<typeof judgeTrace>[0], registers, []);
    expect(judged.findings.join("\n")).toMatch(/0x40009000.*where the chip's SVD names no register/);
    expect(judged.findings.join("\n")).not.toMatch(/0xE0042004/i);
    expect(judged.notDecided.join("\n")).toMatch(/processor's own system registers[^]*0xE0042004/i);
  });
});

/* ───── what goes into the emulator's script, and where the emulator runs ───── */

/** The tools of a trace with every program recorded: what each was given, and the folder the emulator was started in. */
function recording(log: string) {
  const calls: { command: string; args: string[]; cwd?: string }[] = [];
  const scripts: string[] = [];
  const seen: { image?: string } = {};
  const done = (over: Partial<RunResult> = {}): RunResult => ({ command: "", exitCode: 0, output: "", durationMs: 0, timedOut: false, ...over });
  const run: TraceTools["run"] = async (command, args, opts) => {
    calls.push({ command, args, ...(opts?.cwd ? { cwd: opts.cwd } : {}) });
    if (command.endsWith("readelf")) { seen.image = await readFile(args[1]!, "utf8"); return done({ output: "  LOAD           0x010000 0x08000000 0x08000000 0x00400 0x00400 R E 0x10000\n  LOAD           0x020000 0x20000000 0x08000400 0x00010 0x00100 RW  0x10000\n" }); }
    if (command.endsWith("objcopy")) { const image = Buffer.alloc(64); image.writeUInt32LE(0x20002000, 0); await writeFile(args[args.length - 1]!, image); return done(); }
    if (command !== "renode") return done({ exitCode: 1 });
    const script = await readFile(args[args.length - 1]!, "utf8");
    scripts.push(script);
    await writeFile(/^logFile @(\S+)/m.exec(script)![1]!, log);
    return done();
  };
  return { run, calls, scripts, seen };
}

describe("the image's own name", () => {
  // A file name is the choice of whoever made the project, and may hold a line end: the emulator reads its script a
  // line at a time, and one of its commands runs Python on this computer.
  const evil = path.join(HOME, 'fw.elf\npython "x"\nx.elf');
  writeFileSync(evil, "the image with the odd name");

  it("never reaches the emulator's script: the image is traced from a copy under a fixed name in the trace's own folder", async () => {
    const t = recording(text(startUp));
    const report = await traceFirmware({ firmware: evil, peripherals: CHIP, core: "CM4" }, t);
    expect(report.ran).toBe(true);
    const lines = t.scripts[0]!.split("\n");
    const load = lines.filter((l) => l.startsWith("sysbus LoadELF"));
    expect(load).toHaveLength(1);
    expect(load[0]).toMatch(/^sysbus LoadELF @\S+[\\/]deployable-trace-[^\\/\s]+[\\/]image\.elf$/);
    expect(load[0]!.startsWith(`sysbus LoadELF @${os.tmpdir()}`)).toBe(true);
    expect(lines).not.toContain('python "x"');
    expect(lines).not.toContain("x.elf");
    // The only Python in a script without stimuli is the tracer's own last line before it quits.
    expect(lines.filter((l) => l.startsWith("python"))).toEqual(['python "from Antmicro.Renode.Logging import Logger; Logger.Flush()"']);
    expect(t.scripts[0]).not.toContain("fw.elf");
    // The programs that read the image read the copy, and the copy is the image.
    const image = load[0]!.slice("sysbus LoadELF @".length);
    expect(t.seen.image).toBe("the image with the odd name");
    for (const c of t.calls.filter((x) => x.command.startsWith("arm-none-eabi-"))) {
      expect(c.args.join(" ")).not.toContain("fw.elf");
      expect(c.args).toContain(image);
    }
  });

  it("nor does it in the one emulator kept for a trace's runs", async () => {
    const t = monitorTools(() => ({ log: text(startUp) }));
    const report = await traceFirmware({ firmware: evil, peripherals: CHIP, core: "CM4" }, t);
    expect(report.ran).toBe(true);
    expect(t.scripts[0]!.split("\n").filter((l) => l.startsWith("sysbus LoadELF"))).toEqual([expect.stringMatching(/[\\/]image\.elf$/)]);
    expect(t.scripts[0]).not.toContain('python "x"');
  });

  it("is not needed to be a plain one: a path the script cannot carry is told from one it can", () => {
    for (const ok of ["/tmp/deployable-trace-Ab12/image.elf", "C:\\Users\\me\\AppData\\Local\\Temp\\deployable-trace-1\\image.elf"]) expect(trace.scriptPath(ok)).toBe(true);
    for (const bad of ["/tmp/my folder/image.elf", "/tmp/a\nb/image.elf", "/tmp/a\rb", "/tmp/a\tb", '/tmp/a"b', "/tmp/a'b", "/tmp/a#b", "/tmp/a;b", "/tmp/a\u0000b", "/tmp/a\u001bb", ""]) expect(trace.scriptPath(bad)).toBe(false);
  });

  it("is refused with a plain reason, and no emulator is started, where the folder for temporary files has a path the script cannot carry", async () => {
    const odd = path.join(HOME, "temp files");
    mkdirSync(odd, { recursive: true });
    const before = process.env.TMPDIR;
    process.env.TMPDIR = odd;
    try {
      for (const t of [recording(text(startUp)), { ...recording(text(startUp)), oneEmulator: true }]) {
        const report = await traceFirmware({ firmware: FIRMWARE, peripherals: CHIP, core: "CM4" }, t);
        expect(report.ran).toBe(false);
        expect(report.reason).toMatch(/folder for temporary files .*temp files.* has a space/);
        expect(t.calls.filter((c) => c.command === "renode")).toEqual([]);
      }
      expect(readdirSync(odd)).toEqual([]);
    } finally {
      if (before === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = before;
    }
  });

  it("is said to be unreadable when there is no such file, or it is not a file", async () => {
    for (const firmware of [path.join(HOME, "missing.elf"), HOME]) {
      const t = recording(text(startUp));
      expect(await traceFirmware({ firmware, peripherals: CHIP, core: "CM4" }, t)).toMatchObject({ ran: false, reason: "the firmware image could not be read" });
      expect(t.calls).toEqual([]);
    }
  });
});

describe("where the emulator runs", () => {
  // The emulator looks for a file it is given by a relative name in its own folders and then in the folder it was
  // started in. Started in the folder this server was started in, that is the person's project.
  it("is the trace's own folder for an emulator of the run's own, never the folder this process is in", async () => {
    const t = recording(text(startUp));
    await traceFirmware({ firmware: FIRMWARE, peripherals: CHIP, core: "CM4" }, t);
    const emulator = t.calls.filter((c) => c.command === "renode");
    expect(emulator).toHaveLength(1);
    expect(emulator[0]!.cwd).toBe(path.dirname(emulator[0]!.args[emulator[0]!.args.length - 1]!));
    expect(emulator[0]!.cwd).not.toBe(process.cwd());
    expect(emulator[0]!.cwd!.startsWith(os.tmpdir())).toBe(true);
  });

  it("is a folder of its own for the one emulator kept for a trace, removed when the emulator ends", async () => {
    const t = monitorTools(() => ({ log: text(startUp) }));
    await traceFirmware({ firmware: FIRMWARE, peripherals: CHIP, core: "CM4" }, t);
    expect(t.cwds).toHaveLength(1);
    expect(path.basename(t.cwds[0]!)).toMatch(/^deployable-emulator-/);
    expect(t.cwds[0]).not.toBe(process.cwd());
    await new Promise((r) => setTimeout(r, 20));
    expect(existsSync(t.cwds[0]!)).toBe(false);
  });
});

describe("an image whose stored parts are far apart", () => {
  // Turned into one flat binary, such an image is as large as the distance between its parts: gigabytes, from a file
  // of a few kilobytes.
  const far = "  LOAD           0x001000 0x00000000 0x00000000 0x00400 0x00400 R E 0x1000\n  LOAD           0x002000 0x7ff00000 0x7ff00000 0x00100 0x00100 RW  0x1000\n";
  it("is refused before the binary is made", async () => {
    const calls: string[] = [];
    const run: TraceTools["run"] = async (command) => { calls.push(command); return { command, exitCode: 0, output: command.endsWith("readelf") ? far : "", durationMs: 0, timedOut: false }; };
    const report = await traceFirmware({ firmware: FIRMWARE, peripherals: CHIP, core: "CM4" }, { run });
    expect(report.ran).toBe(false);
    expect(report.reason).toMatch(/stored parts span 2048 MB .* up to 32 MB/);
    expect(calls).toEqual(["arm-none-eabi-readelf"]);
  });

  it("is refused too when only the binary shows it, and the binary is not read", async () => {
    const t = recording(text(startUp));
    const run: TraceTools["run"] = async (command, args, opts) => {
      if (!command.endsWith("objcopy")) return t.run(command, args, opts);
      // 33 MB that take no room: a file with a hole.
      writeFileSync(args[args.length - 1]!, "");
      truncateSync(args[args.length - 1]!, 33 * 1024 * 1024);
      return { command, exitCode: 0, output: "", durationMs: 0, timedOut: false };
    };
    const report = await traceFirmware({ firmware: FIRMWARE, peripherals: CHIP, core: "CM4" }, { run });
    expect(report.ran).toBe(false);
    expect(report.reason).toMatch(/stored parts span 33 MB/);
    expect(t.calls.filter((c) => c.command === "renode")).toEqual([]);
  });

  it("gets no memory layout: internal flash and an external memory are not one memory", () => {
    const external = "  LOAD           0x010000 0x08000000 0x08000000 0x00400 0x00400 R E 0x10000\n  LOAD           0x020000 0x90000000 0x90000000 0x00400 0x00400 R   0x10000\n  LOAD           0x030000 0x20000000 0x08000400 0x00010 0x00100 RW  0x10000\n";
    expect(trace.imageMemory(external, 0x20002000)).toBeUndefined();
    expect(trace.imageMemory(external.split("\n").filter((l) => !l.includes("0x90000000")).join("\n"), 0x20002000)).toBeDefined();
  });
});

/* ───── the one emulator of a trace, when it does not work ───── */

/**
 * The tools of a trace on a computer whose emulator, driven through its monitor, does not do what it is given: `how`
 * says in which way. Started for one run with a script of its own, the emulator works, as in `tools`.
 */
function brokenMonitor(emulate: (run: number, hooks: number) => Ran, how: "ends at once" | "is not installed" | "never answers" | "ends in its first run" | "works"): TraceTools & { starts: number; own: number; stops: number } {
  const plain = tools(emulate);
  const t = {
    starts: 0, own: 0, stops: 0, oneEmulator: true,
    run: async (command: string, args: string[], opts?: Parameters<TraceTools["run"]>[2]): Promise<RunResult> => {
      const done = (over: Partial<RunResult> = {}): RunResult => ({ command: "", exitCode: 0, output: "", durationMs: 0, timedOut: false, ...over });
      if (command !== "renode") return plain.run(command, args, opts);
      if (!opts?.stdin) { t.own++; return plain.run(command, args, opts); }
      t.starts++;
      if (how === "ends at once") return done({ exitCode: 1 });
      if (how === "is not installed") return done({ exitCode: null, spawnError: "spawn renode ENOENT" });
      return new Promise<RunResult>((resolve) => {
        opts.signal?.addEventListener("abort", () => { t.stops++; resolve(done({ exitCode: null })); }, { once: true });
        let queue = Promise.resolve();
        opts.stdin!((given) => {
          for (const line of given.split("\n").filter(Boolean)) queue = queue.then(async () => {
            const include = /^include @(\S+\.resc)$/.exec(line);
            if (include && how === "ends in its first run") {
              // Part of the run's log is written, and the emulator is gone.
              await writeFile(/^logFile @(\S+)/m.exec(await readFile(include[1]!, "utf8"))![1]!, text(startUp.slice(0, 1)));
              resolve(done({ exitCode: 134 }));
            }
            if (include && how === "works") await writeFile(/^logFile @(\S+)/m.exec(await readFile(include[1]!, "utf8"))![1]!, emulate(1, 0).log);
            const said = /^deployable_end (\d+)$/.exec(line);
            if (said && how === "works") opts.onOutput?.(`DEPLOYABLE-RUN-END ${said[1]}\n`);
            if (line === "quit") resolve(done());
          });
        });
      });
    },
  };
  return t;
}

describe("a trace whose one emulator does not work", () => {
  const first = [...startUp, ...reads(4200, 2, 0x10, 0, 0x8000200)];
  const second = [...startUp, ...reads(3, 2, 0x10, 0, 0x8000200), mark(PORTC_IN), write(2, 0x10, 0x2000, 0x8000200), read(2, 0x10, 0x2000, 0x8000200), write(1, 0x14, 3, 0x8000300)];
  const image = (_run: number, hooks: number) => ({ log: text([first, second][Math.min(hooks, 1)]!) });
  const request = { firmware: FIRMWARE, peripherals: CHIP, core: "CM4" };

  it("is made with an emulator started for each run instead, and gives the same report: the emulator ended at once, or ended in the middle of its first run", async () => {
    const own = await traceFirmware(request, tools(image));
    expect(own.ran).toBe(true);
    for (const how of ["ends at once", "ends in its first run"] as const) {
      const t = brokenMonitor(image, how);
      const report = await traceFirmware(request, t);
      expect(report).toEqual(own);
      expect(t.starts).toBe(1);
      expect(t.own).toBe(own.runs);
    }
  });

  it("is made that way too when the emulator never answers its first run, once the time a run is allowed is up", async () => {
    const own = await traceFirmware(request, tools(image));
    const t = brokenMonitor(image, "never answers");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const pending = traceFirmware(request, t);
      // Until the emulator has been started and given the run, which takes a few file operations.
      for (let i = 0; i < 200_000 && vi.getTimerCount() === 0; i++) await new Promise((r) => setImmediate(r));
      expect(t.starts).toBe(1);
      expect(t.own).toBe(0);
      await vi.advanceTimersByTimeAsync(26_000);
      const report = await pending;
      expect(report).toEqual(own);
      expect(t.own).toBe(own.runs);
      // The emulator that said nothing was stopped.
      expect(t.stops).toBe(1);
    } finally { vi.useRealTimers(); }
  });

  it("says the emulator is not installed when it is not, as before", async () => {
    const t = brokenMonitor(image, "is not installed");
    const never: TraceTools = { ...t, run: async (command, args, opts) => (command === "renode" ? { command, exitCode: null, output: "", durationMs: 0, timedOut: false, spawnError: "spawn renode ENOENT" } : t.run(command, args, opts)) };
    expect(await traceFirmware(request, never)).toMatchObject({ ran: false, reason: "the emulator (Renode) is not installed on this computer" });
  });

  it("is not tried that way again after it failed for two traces in a row, and no emulator is started ahead of a trace", async () => {
    const t = brokenMonitor(image, "ends at once");
    await traceFirmware(request, t);
    await traceFirmware(request, t);
    expect(t.starts).toBe(2);
    const third = await traceFirmware(request, t);
    expect(third.ran).toBe(true);
    expect(t.starts).toBe(2);
    trace.warmEmulator({ ...t, keepEmulator: true });
    expect(t.starts).toBe(2);
  });

  it("still counts a run stopped by its time, with accesses logged, as a run the image did not get through", async () => {
    // The emulator works and the image is slow: there is no result, as with an emulator of the run's own.
    let logged!: () => void;
    const wrote = new Promise<void>((resolve) => { logged = resolve; });
    const slow: TraceTools & { starts: number; own: number } = {
      starts: 0, own: 0, oneEmulator: true,
      run: async (command, args, opts) => {
        if (command !== "renode") return tools(image).run(command, args, opts);
        if (!opts?.stdin) { slow.own++; return { command, exitCode: 0, output: "", durationMs: 0, timedOut: false }; }
        slow.starts++;
        return new Promise<RunResult>((resolve) => {
          opts.signal?.addEventListener("abort", () => resolve({ command, exitCode: null, output: "", durationMs: 0, timedOut: false }), { once: true });
          opts.stdin!((given) => { const include = /^include @(\S+\.resc)$/m.exec(given); if (include) void readFile(include[1]!, "utf8").then((script) => writeFile(/^logFile @(\S+)/m.exec(script)![1]!, text(startUp))).then(logged); });
        });
      },
    };
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const pending = traceFirmware(request, slow);
      // The run has begun (its log holds accesses) and its end is waited for.
      await wrote;
      await vi.advanceTimersByTimeAsync(26_000);
      const report = await pending;
      expect(report).toMatchObject({ ran: false, expired: true });
      expect(slow.starts).toBe(1);
      expect(slow.own).toBe(0);
    } finally { vi.useRealTimers(); }
  });
});

describe("the emulator kept for the next trace", () => {
  const image = () => ({ log: text(startUp) });
  const request = { firmware: FIRMWARE, peripherals: CHIP, core: "CM4" };

  it("is let go after a minute without a trace", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const t = monitorTools(image, 0, true);
      expect((await traceFirmware(request, t)).ran).toBe(true);
      await vi.advanceTimersByTimeAsync(59_000);
      for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
      expect(t.quits).toBe(0);
      await vi.advanceTimersByTimeAsync(2_000);
      for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
      expect(t.quits).toBe(1);
    } finally { vi.useRealTimers(); }
  });

  it("is stopped, and its folder removed, when every program is stopped because the server is going", async () => {
    const t = monitorTools(image, 0, true);
    expect((await traceFirmware(request, t)).ran).toBe(true);
    expect(t.cwds).toHaveLength(1);
    expect(existsSync(t.cwds[0]!)).toBe(true);
    stopAllRuns();
    // At once: nothing is waited for when the process is about to end.
    expect(t.stops).toBe(1);
    expect(existsSync(t.cwds[0]!)).toBe(false);
    // And there is none left to give the next trace: it starts its own.
    expect((await traceFirmware(request, t)).ran).toBe(true);
    expect(t.starts).toBe(2);
    trace.releaseEmulator();
  });
});

/* ───── what the report says the image set ───── */

describe("what a trace says the image set", () => {
  // A timer whose reload register is one field of all 32 bits, a clock controller with status bits that can only be
  // read (one of them a "ready" flag the tracer presets), and a register the SVD names no field of.
  const info = (name: string, offset: number, width: number, access = "read-write", description = "") => ({ name, offset, width, access, description });
  const SOC: TracePeripheral[] = [
    { name: "RCC", base: "0x40023800", registers: [
      { name: "CR", offset: 0x00, reset: 0x83, fieldInfo: [info("HSION", 0, 1), info("HSIRDY", 1, 1, "read-only", "Internal high-speed clock ready flag"), info("HSEON", 16, 1), info("HSERDY", 17, 1, "read-only", "HSE clock ready flag"), info("PLLON", 24, 1), info("PLLRDY", 25, 1, "read-only", "PLL clock ready flag")] },
      { name: "CFGR", offset: 0x08, reset: 0, fieldInfo: [info("SW", 0, 2), info("SWS", 2, 2, "read-only", "System clock switch status")] },
    ] },
    { name: "TIM2", base: "0x40000000", registers: [
      { name: "ARR", offset: 0x2C, reset: 0xFFFFFFFF, fieldInfo: [info("ARR", 0, 32)] },
      { name: "CCR1", offset: 0x34, reset: 0, fieldInfo: [info("CCR1", 0, 32)] },
      { name: "PSC", offset: 0x28, reset: 0, fieldInfo: [info("PSC", 0, 16)] },
      { name: "OR", offset: 0x50, reset: 0, fieldInfo: [] },
      { name: "SMCR", offset: 0x08, reset: 0, fieldInfo: [info("SMS", 0, 3)] },
    ] },
  ];
  const soc = registerMap(SOC);
  const at = (name: string) => { const r = soc.find((x) => `${x.peripheral}.${x.register}` === name)!; return r.address; };
  /** A report of writes, each at a source line of its own, as a trace gives it. */
  const reportOf = (writes: [string, number, number?][], more: Partial<TraceReport> = {}): TraceReport => {
    const events = writes.map(([name, value, bits], i) => ({ op: "write" as const, address: at(name), value, bits: bits ?? 32, pc: 0x8000100 + i * 4, name }));
    const written: TraceReport["written"] = {};
    events.forEach((e, i) => { written[e.name] = { writes: (written[e.name]?.writes ?? 0) + 1, last: e.value, first: written[e.name]?.first ?? i + 1 }; });
    return { ran: true, events, truncated: false, written, irqsEnabled: [], unnamed: [], presetReady: [], sources: Object.fromEntries(events.map((e, i) => [e.pc, `drivers/x.c:${10 + i} (setup)`])), ...more };
  };

  it("does not call a 32-bit register that holds another value than its reset value 'every field at its reset value'", () => {
    const rows = trace.settingRows(reportOf([["TIM2.ARR", 0x0033E13F], ["TIM2.CCR1", 0x0018E700], ["TIM2.PSC", 0]]), soc);
    expect(rows[0]).toBe("drivers/x.c:10 TIM2->ARR: the built image writes 0x0033E13F here, its last write to this register: ARR = 3399999");
    expect(rows[1]).toMatch(/TIM2->CCR1: .* its last write to this register: CCR1 = 1632000$/);
    // One that does hold its reset value is still said to.
    expect(rows[2]).toMatch(/TIM2->PSC: .* \(every field at its reset value\)$/);
    expect(trace.settingRows(reportOf([["TIM2.ARR", 0xFFFFFFFF]]), soc)[0]).toMatch(/\(every field at its reset value\)$/);
  });

  it("says so when the register differs from reset only in bits the SVD names no field at, or has no fields at all", () => {
    const rows = trace.settingRows(reportOf([["TIM2.SMCR", 0x00010000], ["TIM2.OR", 0x40], ["TIM2.OR", 0]]), soc);
    expect(rows[0]).toMatch(/TIM2->SMCR: .* \(not its reset value, 0x00000000: it differs in bits the SVD names no field at, 0x00010000\)$/);
    expect(rows[1]).toMatch(/TIM2->OR: the built image writes 0x00000000 here, its last write to this register \(its reset value\)$/);
    expect(trace.settingRows(reportOf([["TIM2.OR", 0x40]]), soc)[0]).toMatch(/not its reset value, 0x00000000: it differs in bits the SVD names no field at, 0x00000040/);
    expect(rows.join("\n")).not.toMatch(/every field at its reset value/);
  });

  it("does not list as set by the image a field it cannot write: read-only status, and bits the tracer preset as ready", () => {
    // The image reads RCC.CR with the ready flags preset, and writes the value back with the PLL switched on.
    const report = reportOf([["RCC.CR", 0x03030083], ["RCC.CFGR", 0x0000000A]], { presetReady: ["RCC.CR.HSIRDY", "RCC.CR.HSERDY", "RCC.CR.PLLRDY"] });
    const rows = trace.settingRows(report, soc);
    expect(rows[0]).toMatch(/RCC->CR: the built image writes 0x03030083 here, its last write to this register: HSEON = 1, PLLON = 1; not set by the image, so not listed: HSERDY, PLLRDY \(/);
    expect(rows[0]!.split("; not set by the image")[0]).not.toMatch(/RDY/);
    expect(rows[1]).toMatch(/RCC->CFGR: .*: SW = 2; not set by the image, so not listed: SWS \(/);
    // Nothing but status differs: not "at its reset value", and nothing listed as set.
    expect(trace.settingRows(reportOf([["RCC.CR", 0x02020083]]), soc)[0]).toMatch(/this register \(no field the image can set differs from its reset value\); not set by the image, so not listed: HSERDY, PLLRDY/);
  });

  it("gives the fields of the value the register then holds, where the last write covered only part of it", () => {
    const report = reportOf([["TIM2.ARR", 0x00001234], ["TIM2.ARR", 0xFF, 8]]);
    report.written["TIM2.ARR"] = { writes: 2, last: 0xFF, first: 1, final: 0x000012FF };
    expect(trace.settingRows(report, soc)[0]).toBe("drivers/x.c:11 TIM2->ARR: the built image writes 0x000000FF here, its last write to this register (which then holds 0x000012FF): ARR = 4863");
  });

  it("says how many registers are left out of its rows, and in a short answer how many and in which evidence", () => {
    // 45 registers of one kind, the last five the ones the request is about.
    const many: TracePeripheral[] = [{ name: "PORT", base: "0x48000000", registers: Array.from({ length: 45 }, (_, i) => ({ name: `R${i}`, offset: i * 4, reset: 0, fieldInfo: [info("V", 0, 8)] })) }];
    const map = registerMap(many);
    const events = map.map((r, i) => ({ op: "write" as const, address: r.address, value: i < 10 ? 0 : i, bits: 32, pc: 0x8000000 + i * 4, name: `PORT.${r.register}` }));
    const report: TraceReport = { ran: true, events, truncated: false, written: Object.fromEntries(events.map((e, i) => [e.name, { writes: 1, last: e.value, first: i + 1 }])), irqsEnabled: [], unnamed: [], presetReady: [], sources: Object.fromEntries(events.map((e, i) => [e.pc, `main.c:${i + 1} (main)`])) };
    const rows = trace.settingRows(report, map);
    expect(rows).toHaveLength(45);
    // A list cut by its own limit ends by saying so.
    const cut = trace.settingRows(report, map, 30);
    expect(cut).toHaveLength(31);
    expect(cut[30]).toMatch(/^15 more registers the image wrote are not listed here/);

    const answer = trace.settingsText(rows, "E4");
    const lines = answer.split("\n");
    expect(lines[0]).toBe("What the image set, last write to each register:");
    expect(lines).toHaveLength(42);
    // The rows left out are the ones that say least: registers written with their reset value. The last registers written are all there.
    expect(lines.at(-1)).toBe("(5 more registers are not listed here, all written with their reset values: the whole list is in evidence E4, under `settings`.)");
    for (const n of [40, 41, 42, 43, 44]) expect(answer).toContain(`PORT->R${n}:`);
    expect(answer).not.toContain("PORT->R9:");
    expect(answer).toContain("PORT->R4:");
    // Not recorded as evidence: the answer says how to get the rest.
    expect(trace.settingsText(rows).split("\n").at(-1)).toMatch(/^\(5 more registers are not listed here.*run the trace again with `keep`/);
    // More left out than rows at reset: the rest are cut from the end, and counted.
    const tight = trace.settingsText(rows, "E7", 20).split("\n");
    expect(tight).toHaveLength(22);
    expect(tight.at(-1)).toBe("(25 more registers are not listed here, 10 of them written with their reset values: the whole list is in evidence E7, under `settings`.)");
    // Nothing left out: no note.
    expect(trace.settingsText(rows.slice(0, 12), "E4").split("\n")).toHaveLength(13);
    expect(trace.settingsText([], "E4")).toBe("");
  });
});

describe("what the image printed, as far as a trace shows it", () => {
  const DR = 0x40004404, SR = 0x40004400;
  const say = (word: string, where: string) => {
    const events = [...word].flatMap((c, i) => [
      { op: "read" as const, address: SR, value: 0xC0, bits: 32, pc: 0x8000200, name: "USART2.SR" },
      { op: "write" as const, address: DR, value: c.charCodeAt(0), bits: 32, pc: 0x8000210, name: "USART2.DR", ...(i ? {} : {}) },
    ]);
    return { events, sources: { 0x8000200: "stm32f4xx_ll_usart.h:1816 (LL_USART_IsActiveFlag_TXE)", 0x8000210: where } };
  };
  it("is rebuilt for a Zephyr image on an STM32, which hands each byte to the transmitter in its serial driver's poll_out", () => {
    // The write is at the line of the vendor's inlined helper, or, built without inlining, in the driver's routine.
    expect(trace.consoleText(say("*** Booting Zephyr OS ***\r\nbtn\r\n", "stm32f4xx_ll_usart.h:2428 (LL_USART_TransmitData8)"))).toBe("*** Booting Zephyr OS ***\nbtn\n");
    expect(trace.consoleText(say("hi", "uart_stm32.c:706 (uart_stm32_poll_out_visitor)"))).toBe("hi");
    expect(trace.consoleText(say("hi", "stm32g4xx_ll_lpuart.h:2551 (LL_LPUART_TransmitData8)"))).toBe("hi");
    expect(trace.consoleText(say("hi", "main.c:31 (uart_putc)"))).toBe("hi");
  });
  it("holds every byte written to that register, also those the emulator logged at the line of the status check beside the write", () => {
    // As traced on an STM32G4: the first byte is logged in the helper that writes it, the rest at the check before it.
    const said = say("*** Booting ***\r\n", "stm32g4xx_ll_usart.h:3025 (LL_USART_IsActiveFlag_TXE_TXFNF)");
    const first = said.events.find((e) => e.op === "write")!;
    first.pc = 0x8000220;
    expect(trace.consoleText({ events: said.events, sources: { ...said.sources, 0x8000220: "stm32g4xx_ll_usart.h:4276 (LL_USART_TransmitData8)" } })).toBe("*** Booting ***\n");
    // And where none is logged in the helper: a write in the serial driver to a transmitter's data register.
    expect(trace.consoleText(said)).toBe("*** Booting ***\n");
  });
  it("is not made up from writes of other routines to a data register, or of the serial driver to another register", () => {
    expect(trace.consoleText(say("hi", "protocol.c:12 (send_frame)"))).toBeUndefined();
    expect(trace.consoleText(say("hi", "gpio_stm32.c:438 (gpio_stm32_port_toggle_bits)"))).toBeUndefined();
    const control = say("hi", "stm32f4xx_ll_usart.h:412 (LL_USART_Enable)");
    for (const e of control.events) if (e.op === "write") { e.name = "USART2.CR1"; e.address = 0x4000440C; }
    expect(trace.consoleText(control)).toBeUndefined();
  });
});

describe("a reset value the chip's SVD gives wrongly", () => {
  const info = (name: string, offset: number, width: number, access = "read-write") => ({ name, offset, width, access });
  // As the vendor's SVD for the STM32F407 has them: PWR.CR resets to 0 and has no field at bit 14.
  const F4: TracePeripheral[] = [
    { name: "PWR", base: "0x40007000", registers: [{ name: "CR", offset: 0, reset: 0, fieldInfo: [info("LPDS", 0, 1), info("PDDS", 1, 1), info("DBP", 8, 1), info("FPDS", 9, 1)] }, { name: "CSR", offset: 4, reset: 0, fieldInfo: [info("WUF", 0, 1, "read-only"), info("EWUP", 8, 1)] }] },
    { name: "FLASH", base: "0x40023C00", registers: [{ name: "ACR", offset: 0, reset: 0, fieldInfo: [info("LATENCY", 0, 3), info("PRFTEN", 8, 1)] }] },
    { name: "RCC", base: "0x40023800", registers: [{ name: "CR", offset: 0, reset: 0x83, fieldInfo: [info("HSION", 0, 1), info("HSIRDY", 1, 1, "read-only"), info("HSEON", 16, 1)] }, { name: "CIR", offset: 0x0C, reset: 0, fieldInfo: [info("LSIRDYF", 0, 1, "read-only")] }] },
  ];

  it("is replaced by the reference manual's for the parts it is known for, and the register says so", () => {
    for (const part of ["STM32F407VG", "stm32f405rg", "STM32F415RGT6", "STM32F417IG"]) {
      const cr = registerMap(F4, part).find((r) => r.peripheral === "PWR" && r.register === "CR")!;
      expect(cr.reset).toBe(0x4000);
      expect(cr.corrected).toEqual({ svd: 0, source: expect.stringMatching(/^RM0090, .*PWR_CR.* reset value 0x0000 4000$/) });
      expect(cr.fields.find((f) => f.name === "VOS")).toMatchObject({ offset: 14, width: 1 });
    }
    // Other parts, and a trace that is not told the part, keep the SVD's word.
    for (const part of [undefined, "", "STM32F401RE", "STM32F427ZI", "STM32F446RE", "STM32G431RB", "STM32F103C8"]) {
      const cr = registerMap(F4, part).find((r) => r.peripheral === "PWR" && r.register === "CR")!;
      expect(cr).toMatchObject({ reset: 0 });
      expect(cr.corrected).toBeUndefined();
      expect(cr.fields.map((f) => f.name)).not.toContain("VOS");
    }
    // An SVD that already has the right value and the field is left as it is.
    const right = registerMap([{ name: "PWR", base: "0x40007000", registers: [{ name: "CR", offset: 0, reset: 0x4000, fieldInfo: [info("VOS", 14, 1)] }] }], "STM32F407VG")[0]!;
    expect(right.corrected).toBeUndefined();
    expect(right.fields).toHaveLength(1);
  });

  it("is what the image is started from, so that what the firmware reads there is what the chip gives", async () => {
    const t = recording(text(startUp));
    const report = await traceFirmware({ firmware: FIRMWARE, peripherals: [...CHIP, ...F4], core: "CM4", part: "STM32F407VG" }, t);
    expect(report.ran).toBe(true);
    expect(t.scripts[0]).toMatch(/\(0x40007000, 0x00004000\)/);
    const plain = recording(text(startUp));
    await traceFirmware({ firmware: FIRMWARE, peripherals: [...CHIP, ...F4], core: "CM4" }, plain);
    expect(plain.scripts[0]).not.toMatch(/0x40007000/);
  });

  // The firmware reads PWR.CR to choose the flash wait states, and never writes it: regions are FLASH's and RCC's page, then PWR's.
  const regions = trace.peripheralRegions(registerMap(F4));
  const region = (address: number) => regions.findIndex((r) => address >= r.start && address < r.end);
  const rd = (address: number, value: number, pc: number) => read(region(address), address - regions[region(address)]!.start, value, pc);
  const wr = (address: number, value: number, pc: number) => write(region(address), address - regions[region(address)]!.start, value, pc);
  const PWR_CR = 0x40007000, PWR_CSR = 0x40007004, FLASH_ACR = 0x40023C00, RCC_CR = 0x40023800, RCC_CIR = 0x4002380C;
  const boot = (vos: number) => text([rd(FLASH_ACR, 0, 0x8000100), wr(FLASH_ACR, 0x100, 0x8000100), rd(RCC_CIR, 0, 0x8000104), rd(PWR_CR, vos, 0x8000110), rd(PWR_CR, vos, 0x8000110), rd(FLASH_ACR, 0x100, 0x8000120), wr(FLASH_ACR, vos ? 0x105 : 0x104, 0x8000120), rd(RCC_CR, 0x83, 0x8000130), wr(RCC_CR, 0x10083, 0x8000130)]);

  it("is flagged where it is not known: a register the image only reads, which the SVD does not describe in full, makes what was written right after it one that may differ on hardware", () => {
    const map = registerMap(F4);
    const read = trace.readTrace(boot(0), regions, map);
    const flagged = trace.readsAtReset(read, map);
    // Only PWR.CR: RCC.CIR can only be read (status), and FLASH.ACR and RCC.CR are written by the image.
    expect(flagged).toEqual([{ name: "PWR.CR", value: 0, pc: 0x8000110, undescribed: 0xFFFFFCFC, next: ["FLASH.ACR"] }]);
    const report: TraceReport = { ran: true, ...read, presetReady: [], readAtReset: flagged, sources: { 0x8000110: "stm32f4xx_ll_pwr.h:521 (LL_PWR_GetRegulVoltageScaling)", 0x8000120: "stm32f4xx_ll_system.h:1545 (LL_FLASH_SetLatency)", 0x8000130: "stm32f4xx_ll_rcc.h:2952 (LL_RCC_HSE_Enable)" } };
    const judged = judgeTrace(report, map, []);
    expect(judged.findings).toEqual([]);
    expect(judged.notDecided.join("\n")).toMatch(/^PWR\.CR is read at stm32f4xx_ll_pwr\.h:521 \(LL_PWR_GetRegulVoltageScaling\) and never written by the image, so what the image read there \(0x00000000\) is the reset value the chip's SVD gives, and the SVD does not describe that register in full \(it names no field at bits 0xFFFFFCFC\)\. If the chip resets it to another value, what the firmware works out from that read may differ on hardware: right after it, the image wrote FLASH\.ACR\.$/m);
    const rows = trace.settingRows(report, map);
    expect(rows[0]).toBe("stm32f4xx_ll_system.h:1545 FLASH->ACR: the built image writes 0x00000104 here, its last write to this register (may differ on hardware: written right after the image read PWR.CR, which it never writes and the SVD does not describe in full): LATENCY = 4, PRFTEN = 1");
    expect(rows[1]).not.toMatch(/may differ/);
  });

  it("is not flagged where the value is the reference manual's, where a wait was looked into at the register, or where the image writes it", async () => {
    const corrected = registerMap(F4, "STM32F407VG");
    expect(trace.readsAtReset(trace.readTrace(boot(1), regions, corrected), corrected)).toEqual([]);
    const map = registerMap(F4);
    const read = trace.readTrace(boot(0), regions, map);
    expect(trace.readsAtReset({ ...read, assumedWaits: [{ name: "PWR.CR", pc: 0x8000110 }] }, map)).toEqual([]);
    expect(trace.readsAtReset({ ...read, presetReady: ["PWR.CR.VOSRDY"] }, map)).toEqual([]);
    expect(trace.readsAtReset(trace.readTrace(boot(0) + wr(PWR_CR, 0x100, 0x8000140) + "\n", regions, map), map)).toEqual([]);
    // A register with writable fields that the SVD describes bit for bit is taken at the SVD's word.
    const whole = registerMap([{ name: "PWR", base: "0x40007000", registers: [{ name: "CR", offset: 0, reset: 0, fieldInfo: [info("ALL", 0, 32)] }] }, ...F4.slice(1)]);
    expect(trace.readsAtReset(trace.readTrace(boot(0), regions, whole), whole)).toEqual([]);
    // PWR.CSR has a field the image could write and bits with no field: read alone, it is flagged too, with nothing written after it.
    const csr = trace.readsAtReset(trace.readTrace(text([rd(PWR_CSR, 0, 0x8000150)]), regions, map), map);
    expect(csr).toEqual([{ name: "PWR.CSR", value: 0, pc: 0x8000150, undescribed: 0xFFFFFEFE, next: [] }]);
  });

  it("comes out of a traced run: the report names the register read, and the correction where there is one", async () => {
    const svd = await traceFirmware({ firmware: FIRMWARE, peripherals: F4, core: "CM4" }, recording(boot(0)));
    expect(svd.readAtReset).toEqual([{ name: "PWR.CR", value: 0, pc: 0x8000110, undescribed: 0xFFFFFCFC, next: ["FLASH.ACR"] }]);
    expect(svd.resetCorrected).toBeUndefined();
    const manual = await traceFirmware({ firmware: FIRMWARE, peripherals: F4, core: "CM4", part: "STM32F407VG" }, recording(boot(1)));
    expect(manual.readAtReset).toBeUndefined();
    expect(manual.resetCorrected).toEqual([{ name: "PWR.CR", svd: 0, used: 0x4000, source: expect.stringContaining("RM0090") }]);
    expect(manual.written["FLASH.ACR"]?.last).toBe(0x105);
  });

  it("marks a field asked about whose register was written right after such a read", async () => {
    const { traceFields } = await import("./tracefields.js");
    const map = registerMap(F4);
    const read = trace.readTrace(boot(0), regions, map);
    const fields = traceFields({ ...read, readAtReset: trace.readsAtReset(read, map) }, map, [], ["FLASH.ACR.LATENCY", "RCC->CR.HSEON"]);
    expect(fields.fields).toMatchObject({ "FLASH.ACR.LATENCY": 4, "RCC.CR.HSEON": 1 });
    expect(fields.mayDiffer).toEqual([{ field: "FLASH.ACR.LATENCY", after: "PWR.CR" }]);
    expect(traceFields(read, map, [], ["FLASH.ACR.LATENCY"]).mayDiffer).toBeUndefined();
  });
});
