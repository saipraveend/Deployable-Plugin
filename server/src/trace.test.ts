import { readFile, writeFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunResult } from "./exec.js";
import * as trace from "./trace.js";
import { judgeTrace, registerMap, traceFirmware, type TraceGate, type TracePeripheral, type TraceTools } from "./trace.js";

/**
 * A trace's report is a function of the image and of what is asked of it, not of how busy the bench is.
 *
 * No emulator is started here and nothing waits: the programs a trace starts are stood in for, and each test
 * states what the emulator's log held when the run ended and whether the run was stopped by its real-time limit.
 * That is all a busy machine changes: how much log there is when a run is stopped, and how long a run took.
 * The chip is described in the test, so nothing here is one vendor's.
 */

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
const traced = (emulate: (run: number, hooks: number) => Ran, clock?: { now: number }) => { const t = tools(emulate, clock); return traceFirmware({ firmware: "firmware.elf", peripherals: CHIP, core: "CM4" }, t).then((report) => ({ report, limits: t.limits })); };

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
    const report = await traceFirmware({ firmware: "firmware.elf", peripherals: CHIP, core: "CM4" }, t);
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
function monitorTools(emulate: (run: number, hooks: number) => Ran, paused = 0, keep = false): TraceTools & { starts: number; quits: number; scripts: string[] } {
  const done = (over: Partial<RunResult> = {}): RunResult => ({ command: "", exitCode: 0, output: "", durationMs: 0, timedOut: false, ...over });
  const t = {
    starts: 0, quits: 0, scripts: [] as string[], oneEmulator: true, keepEmulator: keep,
    run: async (command: string, args: string[], opts?: Parameters<TraceTools["run"]>[2]): Promise<RunResult> => {
      if (command.endsWith("readelf")) return done({ output: "  LOAD           0x010000 0x08000000 0x08000000 0x00400 0x00400 R E 0x10000\n  LOAD           0x020000 0x20000000 0x08000400 0x00010 0x00100 RW  0x10000\n" });
      if (command.endsWith("objcopy")) { const image = Buffer.alloc(64); image.writeUInt32LE(0x20002000, 0); await writeFile(args[args.length - 1]!, image); return done(); }
      if (command !== "renode" || !opts?.stdin) return done({ exitCode: 1 });
      t.starts++;
      let runs = 0;
      return new Promise<RunResult>((resolve) => {
        const end = (exitCode: number | null) => resolve(done({ exitCode }));
        opts.signal?.addEventListener("abort", () => end(null), { once: true });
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
  const request = { firmware: "firmware.elf", peripherals: CHIP, core: "CM4" };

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
    const report = await traceFirmware({ firmware: "zephyr.elf", peripherals: CHIP, core: "CM4" }, { run });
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
  });
  it("does not report the processor's own system registers as findings, only as not checked", () => {
    const report = { ran: true, events: [], truncated: false, written: {}, irqsEnabled: [], presetReady: [], unnamed: [{ address: 0xE0042004, op: "write" as const, pc: 0x8000100 }, { address: 0x40009000, op: "read" as const, pc: 0x8000200 }] };
    const judged = judgeTrace(report as Parameters<typeof judgeTrace>[0], registers, []);
    expect(judged.findings.join("\n")).toMatch(/0x40009000.*where the chip's SVD names no register/);
    expect(judged.findings.join("\n")).not.toMatch(/0xE0042004/i);
    expect(judged.notDecided.join("\n")).toMatch(/processor's own system registers[^]*0xE0042004/i);
  });
});
