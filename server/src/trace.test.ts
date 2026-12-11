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
  const first = [...startUp, ...reads(4200, 2, 0x10, 0, 0x8000200)];
  const second = [...startUp, ...reads(3, 2, 0x10, 0, 0x8000200), write(2, 0x10, 0x2000, 0x8000200), read(2, 0x10, 0x2000, 0x8000200), write(1, 0x14, 3, 0x8000300), ...reads(4200, 2, 0x20, 0, 0x8000400)];
  const third = [...second.slice(0, -4200), ...reads(3, 2, 0x20, 0, 0x8000400), write(2, 0x20, 1, 0x8000400), read(2, 0x20, 1, 0x8000400), write(1, 0x14, 7, 0x8000500)];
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
