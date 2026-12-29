/**
 * What a firmware image does to the chip's registers, found by running it.
 *
 * The image is run on a bare processor core with no peripheral models at all: every address the chip's SVD
 * gives to a peripheral is plain memory that reads back what was written, starting from the SVD's reset
 * values, and every access the processor makes to it is logged. Nothing here knows a chip, a vendor or a
 * peripheral: the processor core, the registers, their addresses and their reset values all come from the
 * SVD, and the memory the image needs comes from the image itself. A chip is supported when it has an SVD and
 * an Arm Cortex-M core the emulator knows.
 *
 * What this shows: which registers the firmware really writes, with which values (computed ones included) and
 * in which order, from start-up to its main loop. What it does not show: anything hardware does in answer. A
 * status bit that hardware would set stays as it was, so firmware that waits for one would wait for ever; the
 * bits an SVD describes as "ready" are therefore preset (see readyBits), and a wait that still does not end is
 * reported as such, never as a pass or a fail. Interrupts fire only from the core's own tick timer.
 *
 * A run may be given stimuli (TraceStimulus): at a stated moment the tracer itself writes a value into one field
 * of a register, as an input changing would, and the run goes on. The report then says, stretch by stretch,
 * what the firmware read and wrote after each such write. This stands in for an input only as far as the
 * firmware reads that register: no pin, no peripheral and no timing is modelled, and an interrupt the input
 * would raise does not fire.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { copyFile, mkdtemp, open, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { armTool } from "./build.js";
import { beforeStop, run } from "./exec.js";
import { scriptPath } from "./simulate.js";
import type { FieldInfo } from "./device.js";
import type { Stimulated } from "./tracestimulus.js";

/** Whether the emulator's script can carry a path: see simulate.ts. Every path a trace writes into a script is checked with it. */
export { scriptPath };

/** A peripheral as the tracer needs it: a subset of what parseSvd gives. */
export interface TracePeripheral {
  name: string;
  base?: string;
  registers: { name: string; offset?: number; reset?: number; fieldInfo?: FieldInfo[] }[];
}

/** One register of the chip, at its address. */
export interface TraceRegister {
  peripheral: string; register: string; address: number; reset: number; fields: FieldInfo[];
  /** Set where the reset value is not the SVD's but its reference manual's (see RESET_ERRATA): what the SVD gave, and where the value used is from. */
  corrected?: { svd: number; source: string };
}

/** A reset value a vendor's SVD gives wrongly, and the value the chip's reference manual gives. */
export interface ResetErratum {
  /** The parts it holds for, by their part number. */
  parts: RegExp;
  peripheral: string;
  register: string;
  reset: number;
  /** Fields the SVD leaves out at the bits concerned. */
  fields?: FieldInfo[];
  /** Where the value is from: the manual and the register's section in it. */
  source: string;
}

/**
 * Reset values known to be wrong in a vendor's SVD: a short list, each entry read from the manual it names. A trace
 * starts every register from its reset value, so firmware that reads such a register before writing it is traced
 * from a state the chip is never in, and what it works out from the read is wrong for the chip.
 */
export const RESET_ERRATA: ResetErratum[] = [
  // The SVD gives 0 and names no VOS field. The regulator is in scale 1 after reset on these parts (bit 14 set), and
  // the vendor's drivers read that bit to choose the flash wait states: from 0 they choose one too few above 150 MHz.
  {
    parts: /^STM32F4(?:05|07|15|17)/i, peripheral: "PWR", register: "CR", reset: 0x0000_4000,
    fields: [{ name: "VOS", offset: 14, width: 1, access: "read-write", description: "Regulator voltage scaling output selection" }],
    source: "RM0090, PWR power control register (PWR_CR) for STM32F405xx/07xx and STM32F415xx/17xx: reset value 0x0000 4000",
  },
];

/** The correction to a register's reset value for a part, where one is known. */
export function resetErratum(part: string | undefined, peripheral: string, register: string): ResetErratum | undefined {
  const p = (part ?? "").trim();
  return p ? RESET_ERRATA.find((e) => e.parts.test(p) && e.peripheral === peripheral && e.register === register) : undefined;
}
/** A range of addresses given to peripherals: [start, end). */
export interface Region { start: number; end: number }

export interface TraceEvent {
  op: "read" | "write";
  address: number;
  value: number;
  /** Width of the access in bits. */
  bits: number;
  /** Where in the program the access was made. */
  pc: number;
  /** "RCC.AHB2ENR" where the SVD names the address. */
  name?: string;
  /** How many times in a row this same access was made (a polling loop), where more than once. */
  times?: number;
  /** True for a write the tracer made itself: a bit taken to clear by itself, not something the firmware did. */
  assumed?: true;
  /** Made after the tracer wrote the stimulus of this number (1 is the first), in a run that was given stimuli. */
  after?: number;
}

/**
 * A value the tracer writes into one field of a register while the image runs, as an input changing would.
 * Everything in it comes from the chip's SVD (see resolveStimuli in tracestimulus.ts).
 */
export interface TraceStimulus {
  /** "PERIPHERAL.REGISTER.FIELD", as the SVD names it. */
  name: string;
  /** The register's name, "PERIPHERAL.REGISTER". */
  register: string;
  /** The aligned 32-bit word the field is in, the field's bits in that word, and the value placed at those bits. */
  address: number;
  mask: number;
  bits: number;
  /** The value of the field itself. */
  value: number;
  /** How long after the stimulus before it (or the start of the run) this one is written, in the run's own time. */
  afterMs: number;
}

/** What the firmware did in one stretch of a run that was given stimuli. */
export interface TracePhase {
  /** 0: before the first stimulus. n: after the nth and before the next. */
  after: number;
  /** How many register accesses the firmware made in this stretch. */
  accesses: number;
  /**
   * The first accesses of the stretch in order, runs of the same access collapsed (none for the stretch before the
   * first stimulus: `events` lists those). A stretch after a stimulus begins with the firmware's first read of
   * the stimulated register: until then it has not seen the change.
   */
  events: TraceEvent[];
  /**
   * Each register written in the stretch, by name: every different value written (in the register's own bit
   * positions, with the bits the write covered), how often, and where the first such write was made.
   */
  writes: Record<string, { value: number; covered: number; times: number; pc: number }[]>;
  /** Registers written with more different values than are listed. */
  more?: string[];
  /** How often each register was read in the stretch. */
  reads: Record<string, number>;
}

export interface TraceReport {
  ran: boolean;
  /** Why there is no trace, when `ran` is false: worded to follow "Not traced: ". */
  reason?: string;
  seconds?: number;
  /** The accesses in order, runs of the same access collapsed, cut off at `limit`. */
  events: TraceEvent[];
  /** True when more accesses were made than are listed. */
  truncated: boolean;
  /**
   * Each register the firmware wrote: how often, the last value written, and the position of its first write.
   * `final` is what the register holds after the last write where that is not the value written: a write narrower
   * than the register, or into its middle, changes only those bytes.
   */
  written: Record<string, { writes: number; last: number; first: number; final?: number }>;
  /**
   * Device interrupts enabled in the interrupt controller at the end of the run, by number: set in its set-enable
   * registers and not cleared again in its clear-enable registers.
   */
  irqsEnabled: number[];
  /** Addresses in a peripheral's range that the SVD names no register at. */
  unnamed: { address: number; op: "read" | "write"; pc: number }[];
  /** A wait that did not end: the firmware kept reading one register and did nothing else. */
  stuck?: { name: string; address: number; pc: number; reads: number; value: number };
  /** Status bits preset to "ready" because nothing in the run would set them (see readyBits). */
  presetReady: string[];
  /** Enabled device interrupts whose vector is still the default handler (see interruptHandlers). */
  irqsDefaulted?: number[];
  /** Enabled device interrupts whose handler the image does not show either way, and why (see interruptHandlers): never a finding. */
  irqsUnjudged?: { irq: number; reason: string }[];
  /**
   * True for a Zephyr image, whose vectors all lead to one routine (_isr_wrapper) that calls the handler listed in
   * its table (_sw_isr_table): `irqsDefaulted` and `irqsUnjudged` were then judged from that table.
   */
  zephyrIrqTable?: true;
  /** Bits taken to clear by themselves so that a wait on them ends (see traceFirmware): assumptions, each named. */
  assumedSelfClearing?: string[];
  /**
   * Waits taken to end (see traceFirmware): at each place named, the firmware kept reading one register for a
   * change only hardware would make. Assumptions, each named.
   */
  assumedWaits?: { name: string; pc: number }[];
  /** Where in the source each program address is, for the addresses the judgement names: "src/main.c:12 (main)". */
  sources?: Record<number, string>;
  /**
   * The stimuli the run was given, in order: whether each was written (the emulator's log shows the tracer's own
   * write), what the register held before and after it, whether the write changed the field (one that leaves the
   * field as it was changes nothing the firmware could answer), and if it was not written, why.
   */
  stimuli?: { name: string; value: number; afterMs: number; applied: boolean; was?: number; held?: number; changed?: boolean; reason?: string }[];
  /**
   * With stimuli: true when the access log itself was not read to its end (the run was stopped by the limit on
   * its log; one stopped by its real time gives no report at all). `truncated` also says that the list of `events` is shorter than the log; what
   * is said of each stretch (`phases`) is counted over all of the log that was read, so only this cuts it short.
   */
  logCut?: boolean;
  /**
   * With `ran` false: a run was stopped by the real time it is allowed on this bench before its log held all that
   * is read of a run. How far a run gets in that time depends on how fast and how busy the machine is, so nothing
   * of it is reported: there is no result, and `reason` says which run it was and how far it had got.
   */
  expired?: boolean;
  /** How many times the image was run for this trace: once, and once or twice more for each wait looked into (MAX_ASSUMPTIONS of them at most). */
  runs?: number;
  /** With stimuli: what the firmware did before the first and after each (see TracePhase). */
  phases?: TracePhase[];
  /** With stimuli: how many instructions the run counted as one millisecond. Not the chip's speed: no timing is modelled. */
  instructionsPerMs?: number;
  /**
   * Registers the image used whose reset value was taken from the chip's reference manual, the SVD's being a known
   * error (see RESET_ERRATA): the value the SVD gives, the value used, and where that one is from.
   */
  resetCorrected?: { name: string; svd: number; used: number; source: string }[];
  /**
   * Registers the image read and never wrote, which the SVD does not describe in full (see readsAtReset). What the
   * image read there is the SVD's reset value, taken on trust: where the chip resets to another value, what the
   * firmware worked out from the read differs on hardware. `next`: the registers it wrote right after such a read.
   * Never a finding.
   */
  readAtReset?: { name: string; value: number; pc: number; undescribed: number; next: string[] }[];
}

const PAGE = 0x400;
/**
 * Real time one run may take. It is a guard against an emulator that hangs, never a measure of the image: a run
 * it stops gives no result at all (see `expired`), and it is the same for every run of a trace, however long the
 * runs before it took. What bounds a trace is counted, not timed: the run's own time, the amount of log that is
 * read, the length of a wait (WAIT_TAIL_READS) and the number of runs (MAX_ASSUMPTIONS).
 */
const WALL_LIMIT_MS = 25_000;
/** How much of the end of the access log is looked at, while a run goes on, to see that it has become a wait. */
const WAIT_TAIL_BYTES = 512 * 1024;
/** How many accesses on end must be the same read, returning the same value, for a run to be stopped as a wait. */
const WAIT_TAIL_READS = 4000;
/** How many waits a trace looks into, each by running the image again once or twice with one more assumption. */
const MAX_ASSUMPTIONS = 24;
/** A bit, or bits, of one register taken to clear by themselves. */
export interface SelfClearing { address: number; mask: number }
/**
 * A wait taken to end: in the few instructions around `pc`, and only there, each read of the register at `address` finds
 * one of the bits in `mask` changed from what the wait kept reading (`base`), a different bit each time.
 */
export interface EndedWait {
  address: number; pc: number; mask: number; base: number;
  /**
   * Whole values of the register to try after the single bits: `base` with one field of two to four bits set to
   * each other value it can hold. A wait for a status field of several bits (which clock is in use, which mode
   * was entered) is not ended by changing one bit of it.
   */
  also?: number[];
}

/**
 * For a trace that ended in a wait nothing the firmware wrote explains: the wait itself, and the bits that may
 * be what it waits for (those the SVD names a one-bit field at; every bit where it names none).
 */
export function endedWaitGuess(read: Pick<TraceReport, "stuck">, registers: TraceRegister[]): EndedWait | undefined {
  const stuck = read.stuck;
  if (!stuck) return undefined;
  let mask = 0;
  const fields = registers.find((r) => r.address === stuck.address)?.fields ?? [];
  for (const f of fields) if (f.width === 1 && f.offset !== undefined) mask |= 1 << f.offset;
  const base = stuck.value >>> 0;
  const also: number[] = [];
  for (const f of fields) {
    if (f.offset === undefined || f.width < 2 || f.width > 4) continue;
    const m = (((1 << f.width) - 1) << f.offset) >>> 0;
    for (let v = 0; v < 1 << f.width; v++) { const whole = ((base & ~m) | (v << f.offset)) >>> 0; if (whole !== base) also.push(whole); }
  }
  return { address: stuck.address, pc: stuck.pc, mask: (mask || 0xFFFF_FFFF) >>> 0, base, ...(also.length ? { also: also.slice(0, 64) } : {}) };
}

/**
 * How far from the address logged for a wait its reading instruction may be. The emulator logs the address of
 * the stretch of code it is running, which for a loop of a few instructions is any of them.
 */
const WAIT_SPAN = 8;
const atWait = (w: EndedWait, pc: number) => Math.abs(pc - w.pc) <= WAIT_SPAN;

/** How many register writes of the firmware's own a trace holds: what "the run got further" is measured by. */
export const firmwareWrites = (read: Pick<TraceReport, "written">): number => Object.values(read.written).reduce((n, w) => n + w.writes, 0);

/**
 * The line a hook of the tracer's puts in the log just before it writes a register itself. The emulator logs that
 * write as the processor's, at the instruction whose read ran the hook, so nothing else tells it from a write of
 * the firmware's own: a flag cleared right after the loop that waited for it is written a few bytes further on.
 */
const HOOK_MARK = /\bDEPLOYABLE-ASSUMED (0x[0-9A-Fa-f]+)\b/;
/** Python, in a hook: log the mark for the register at `address`, then make the write. A mark that cannot be logged makes no write. */
const hookWrite = (address: string, value: string) => `(Logger.Log(LogLevel.Info, 'DEPLOYABLE-ASSUMED ${address}'), self.WriteDoubleWord(${address}, ${value}))`;
const HOOK_IMPORT = "from Antmicro.Renode.Logging import Logger, LogLevel; ";

/**
 * The emulator hook that ends a wait. It keeps nothing between calls: the bit changed last time is read back
 * from the register, and the next one in the mask is changed instead. Reads made anywhere else are left alone,
 * so the last bit changed, the one that ended the wait, stays as hardware would have left it.
 */
export function endedWaitHook(w: EndedWait): string {
  const a = hex(w.address), m = hex(w.mask), b = hex(w.base & w.mask);
  if (w.also?.length) {
    // The values to try, in order: the register as the wait kept reading it with each bit of the mask changed, then
    // each whole value in `also`. The one after the value the register holds now is written; nothing is kept between calls.
    const single: number[] = [];
    for (let k = 0; k < 32; k++) if ((w.mask >>> k) & 1) single.push((w.base ^ (1 << k)) >>> 0);
    const list = [...single, ...w.also].map(hex).join(", ");
    return `sysbus AddWatchpointHook ${a} DoubleWord Read "${HOOK_IMPORT}c = [${list}]; v = int(self.ReadDoubleWord(${a})); i = c.index(v) if v in c else -1; (abs(int(cpu.PC.RawValue) - ${hex(w.pc)}) <= ${WAIT_SPAN}) and ${hookWrite(a, "c[(i + 1) % len(c)]")}"`;
  }
  return `sysbus AddWatchpointHook ${a} DoubleWord Read "${HOOK_IMPORT}v = int(self.ReadDoubleWord(${a})); d = (v ^ ${b}) & ${m}; h = (${m} & ~((d << 1) - 1)) if d else ${m}; h = h or ${m}; (abs(int(cpu.PC.RawValue) - ${hex(w.pc)}) <= ${WAIT_SPAN}) and ${hookWrite(a, `(v & ${hex(~w.mask >>> 0)}) | ((${b} ^ (h & -h)) & ${m})`)}"`;
}

/** The emulator hook that clears bits taken to clear by themselves, just before each read of their register. */
export function selfClearingHook(c: SelfClearing): string {
  const a = hex(c.address);
  return `sysbus AddWatchpointHook ${a} DoubleWord Read "${HOOK_IMPORT}v = int(self.ReadDoubleWord(${a})); (v & ${hex(c.mask)}) and ${hookWrite(a, `v & ${hex(~c.mask >>> 0)}`)}"`;
}

/**
 * For a trace that ended in a wait: the bits of the register waited on that the firmware set in its last
 * write to that register and that are still set. Undefined when the wait is not of that shape.
 */
export function selfClearingGuess(read: Pick<TraceReport, "events" | "stuck">, resetValue = 0): SelfClearing | undefined {
  const stuck = read.stuck;
  if (!stuck) return undefined;
  const here = read.events.filter((e) => e.address === stuck.address && !e.assumed);
  let at = -1;
  for (let i = here.length - 1; i >= 0; i--) if (here[i]!.op === "write") { at = i; break; }
  if (at < 0) return undefined;
  // What the register held before that write: what was last read from it or written to it, else its reset value.
  const before = at > 0 ? here[at - 1]!.value : resetValue;
  const mask = (here[at]!.value & ~before & stuck.value) >>> 0;
  return mask ? { address: stuck.address, mask } : undefined;
}

const LOG_LIMIT_BYTES = 6 * 1024 * 1024;

/** How many stimuli one run takes, and the time between two where none is stated. */
export const MAX_STIMULI = 4;
export const STIMULUS_GAP_MS = 10;
/**
 * The processor's speed in a run with stimuli, in million instructions a second of the run's own time. Firmware
 * that polls an input logs an access every few instructions, and only so much log is read: at this speed a
 * stretch of 10 ms is 100,000 instructions, which a polling loop fits in. It is slower than any real chip; the
 * report says so, and nothing about timing is concluded from such a run.
 */
const STIMULUS_MIPS = 10;
/** Real time one run with stimuli may take: it has several stretches to get through. */
const STIMULUS_WALL_LIMIT_MS = 45_000;
/** The line the emulator's script puts in the log just before the tracer writes a stimulus. */
const STIMULUS_MARK = /\bDEPLOYABLE-STIMULUS (\d+)\b/;
/** The tracer's own write, as the emulator logs it: an access with no processor named. */
/** The tracer's own read of the word just before it: what the register held before the stimulus. */
const OWN_READ = /\]\s+periph\d+:\s+ReadU?Int\d+\s+from\s+0x[0-9A-Fa-f]+[^,]*,\s+returned\s+(0x[0-9A-Fa-f]+)/;
const OWN_WRITE = /\]\s+periph\d+:\s+WriteU?Int\d+\s+to\s+0x[0-9A-Fa-f]+[^,]*,\s+value\s+(0x[0-9A-Fa-f]+)/;
/** How many accesses of each stretch after a stimulus are listed, and how many different values of one register's writes. */
const PHASE_EVENTS = 40;
const PHASE_VALUES = 16;

/**
 * Whether the end of an access log is one wait: nothing but reads of one register returning one value, at least
 * `reads` of them. The first line of the text may be cut and is not counted.
 */
export function endsInWait(tail: string, reads = WAIT_TAIL_READS): boolean {
  const lines = tail.split("\n");
  lines.shift();
  if (lines[lines.length - 1] === "") lines.pop();
  if (lines.length < reads) return false;
  let same: string | undefined;
  for (let i = lines.length - 1; i >= lines.length - reads; i--) {
    const m = LINE.exec(lines[i]!);
    if (!m || m[3] !== "Read") return false;
    const what = `${m[1]} ${m[5]} ${m[6]}`;
    if (same === undefined) same = what;
    else if (what !== same) return false;
  }
  return true;
}

/**
 * An access log up to where it first becomes a wait: the same read of one register returning one value, `reads`
 * times on end. A run is stopped some time after its log shows this (see endsInWait), and how long after is the
 * machine's doing; what is read of it ends here, at the same line whenever it was stopped. `waited` says whether
 * the log holds such a wait at all.
 */
export function waitCut(log: string, reads = WAIT_TAIL_READS): { text: string; waited: boolean } {
  let same: string | undefined;
  let count = 0;
  for (let at = 0; at < log.length;) {
    const end = log.indexOf("\n", at);
    if (end < 0) break;
    const m = LINE.exec(log.slice(at, end));
    const what = m && m[3] === "Read" ? `${m[1]} ${m[5]} ${m[6]}` : undefined;
    if (what !== undefined && what === same) count++;
    else { same = what; count = what === undefined ? 0 : 1; }
    at = end + 1;
    if (count >= reads) return { text: log.slice(0, at), waited: true };
  }
  return { text: log, waited: false };
}

/** The last `limit` bytes of a file as text; empty when it cannot be read. */
async function readTail(file: string, limit: number): Promise<string> {
  let handle;
  try {
    handle = await open(file, "r");
    const { size } = await handle.stat();
    const length = Math.min(limit, size);
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, size - length);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } catch { return ""; } finally { await handle?.close().catch(() => undefined); }
}

/** The first `limit` bytes of a file as text; empty when it cannot be read. */
async function readHead(file: string, limit: number): Promise<string> {
  let handle;
  try {
    handle = await open(file, "r");
    const buffer = Buffer.alloc(limit);
    const { bytesRead } = await handle.read(buffer, 0, limit, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } catch { return ""; } finally { await handle?.close().catch(() => undefined); }
}
/**
 * Where the image keeps its vector table, from `nm` output: Zephyr's _vector_table, or the __isr_vector,
 * g_pfnVectors or __Vectors of vendor and CMSIS start-up code. Undefined where it names none.
 */
export function vectorTableOf(symbols: string): number | undefined {
  for (const name of ["_vector_table", "__isr_vector", "g_pfnVectors", "__Vectors", "__vectors", "__vector_table"]) {
    const m = new RegExp(`^([0-9a-fA-F]+)\\s+\\w\\s+${name}$`, "m").exec(symbols);
    if (m) return Number.parseInt(m[1]!, 16);
  }
  return undefined;
}

/** `limit` bytes of a file from `offset`; fewer when it is shorter or cannot be read. */
async function readAt(file: string, offset: number, limit: number): Promise<Buffer> {
  let handle;
  try {
    handle = await open(file, "r");
    const buffer = Buffer.alloc(limit);
    const { bytesRead } = await handle.read(buffer, 0, limit, offset);
    return buffer.subarray(0, bytesRead);
  } catch { return Buffer.alloc(0); } finally { await handle?.close().catch(() => undefined); }
}

/** The first `limit` bytes of a file; fewer when it is shorter or cannot be read. */
async function readStart(file: string, limit: number): Promise<Buffer> {
  let handle;
  try {
    handle = await open(file, "r");
    const buffer = Buffer.alloc(limit);
    const { bytesRead } = await handle.read(buffer, 0, limit, 0);
    return buffer.subarray(0, bytesRead);
  } catch { return Buffer.alloc(0); } finally { await handle?.close().catch(() => undefined); }
}
const hex = (n: number) => `0x${(n >>> 0).toString(16).toUpperCase().padStart(8, "0")}`;

/** The bits of a register a field of this place and width takes. */
const fieldBits = (f: { offset?: number; width: number }): number => (f.offset === undefined || !(f.width > 0) ? 0 : ((f.width >= 32 ? 0xFFFF_FFFF : ((1 << f.width) - 1)) << f.offset) >>> 0);
/** The bits of a register the SVD names a field at. */
const namedBits = (fields: FieldInfo[]): number => fields.reduce((m, f) => (m | fieldBits(f)) >>> 0, 0);

/**
 * Every register the SVD places at an address, in address order. A register with no offset is left out.
 * @param part the chip's part number: with it, a reset value the SVD is known to give wrongly for that part is
 *   replaced by the reference manual's (see RESET_ERRATA), and the register says so (`corrected`)
 */
export function registerMap(peripherals: Iterable<TracePeripheral>, part?: string): TraceRegister[] {
  const out: TraceRegister[] = [];
  for (const p of peripherals) {
    const base = p.base !== undefined ? Number(p.base) : NaN;
    if (!Number.isFinite(base)) continue;
    for (const r of p.registers) {
      if (r.offset === undefined || r.name.includes("%")) continue;
      // Some SVDs put the peripheral's name in front of each register's ("TIM2_CR1" in TIM2).
      const own = r.name.startsWith(`${p.name}_`) ? r.name.slice(p.name.length + 1) : r.name;
      const reset = Number.isFinite(r.reset) ? (r.reset as number) >>> 0 : 0;
      const fields = r.fieldInfo ?? [];
      const known = resetErratum(part, p.name, own);
      if (known && known.reset >>> 0 !== reset) {
        // The fields the SVD leaves out are added where it names none at their bits.
        const named = namedBits(fields);
        out.push({ peripheral: p.name, register: own, address: base + r.offset, reset: known.reset >>> 0, fields: [...fields, ...(known.fields ?? []).filter((f) => (fieldBits(f) & named) === 0)], corrected: { svd: reset, source: known.source } });
      } else out.push({ peripheral: p.name, register: own, address: base + r.offset, reset, fields });
    }
  }
  return out.sort((a, b) => a.address - b.address);
}

/**
 * The address ranges to back with memory: each register's page, neighbours joined. Only the range the
 * architecture gives to device peripherals is taken (0x40000000 to 0x5FFFFFFF on Arm Cortex-M): the core's own
 * peripherals above it are the emulator's.
 */
export function peripheralRegions(registers: TraceRegister[]): Region[] {
  const pages = [...new Set(registers.filter((r) => r.address >= 0x4000_0000 && r.address < 0x6000_0000).map((r) => Math.floor(r.address / PAGE) * PAGE))].sort((a, b) => a - b);
  const out: Region[] = [];
  for (const p of pages) {
    const last = out[out.length - 1];
    if (last && p <= last.end) last.end = Math.max(last.end, p + PAGE);
    else out.push({ start: p, end: p + PAGE });
  }
  return out;
}

/**
 * Status bits to preset: one-bit, read-only fields the SVD itself describes as a "ready" flag. Hardware sets
 * these some time after the firmware enables something; with no hardware, a wait for one would never end.
 * They are preset from the start, which lets an initialisation sequence run through; it says nothing about
 * whether the real hardware becomes ready. Each one preset is listed in the report.
 */
export function readyBits(registers: TraceRegister[]): { name: string; address: number; mask: number }[] {
  const out: { name: string; address: number; mask: number }[] = [];
  for (const r of registers) {
    for (const f of r.fields) {
      if (f.width !== 1 || f.offset === undefined || f.access !== "read-only") continue;
      // A flag by its own name or words, or any flag of a register that is itself a set of them (a reset
      // controller's RESET_DONE has one bit per peripheral, each named after the peripheral).
      if (!/(?:RDY|READY)F?$/i.test(f.name) && !/\bready\b/i.test(f.description ?? "") && !/(?:^|_)(?:RESET_DONE|RDY|READY)$/i.test(r.register)) continue;
      if (/\bnot ready\b|\binterrupt\b|\bflag clear\b/i.test(f.description ?? "")) continue;
      out.push({ name: `${r.peripheral}.${r.register}.${f.name}`, address: r.address, mask: (1 << f.offset) >>> 0 });
    }
  }
  return out;
}

/** The emulator's name for a processor core, from the SVD's name for it. Undefined: a core the tracer cannot run. */
export function emulatorCore(core: string | undefined, fpu?: string): string | undefined {
  const c = (core ?? "").toUpperCase().replace(/[\s_-]/g, "");
  const known: Record<string, string> = { CM0: "cortex-m0", "CM0+": "cortex-m0+", CM0PLUS: "cortex-m0+", CM3: "cortex-m3", CM4: fpu && fpu !== "none" ? "cortex-m4f" : "cortex-m4", CM7: "cortex-m7", CM23: "cortex-m23", CM33: "cortex-m33" };
  return known[c];
}

/** The memory an image needs, from its own program headers and its first word (the initial stack pointer). */
/** `extra`: memories beside the main one that the program writes, such as the chip that keeps a large screen's pictures. */
export interface ImageMemory { flash: Region; ram: Region; extra?: Region[] }

const up = (n: number, to: number) => Math.ceil(n / to) * to;
const down = (n: number, to: number) => Math.floor(n / to) * to;

/** The loadable segments of an image, from `readelf -lW` output: where each runs (vaddr), where it is stored (paddr), and its sizes. */
const loadSegments = (programHeaders: string) => [...programHeaders.matchAll(/^\s*LOAD\s+0x[0-9a-f]+\s+(0x[0-9a-f]+)\s+(0x[0-9a-f]+)\s+(0x[0-9a-f]+)\s+(0x[0-9a-f]+)\s+([RWE ]+?)\s+0x/gim)]
  .map((m) => ({ vaddr: Number(m[1]), paddr: Number(m[2]), filesz: Number(m[3]), memsz: Number(m[4]), flags: m[5]!.replace(/\s/g, "") }));

/**
 * Where the image's linker script says RAM ends, from `nm` output: Zephyr's __kernel_ram_end, or the _estack,
 * __StackTop or _eram of vendor and CMSIS linker scripts. Zephyr's C library hands the RAM above the image (up to
 * there) to malloc, and the initial stack pointer is only the top of the interrupt stack.
 */
export function ramEndOf(symbols: string): number | undefined {
  for (const name of ["__kernel_ram_end", "_estack", "__StackTop", "_eram"]) {
    const m = new RegExp(`^([0-9a-fA-F]+)\\s+\\w\\s+${name}$`, "m").exec(symbols);
    if (m) return Number.parseInt(m[1]!, 16);
  }
  return undefined;
}

/**
 * Reads `readelf -lW` output, the image's initial stack pointer and, where the linker script says it (ramEndOf),
 * where RAM ends. Undefined when the image has no loadable part.
 */
export function imageMemory(programHeaders: string, initialSp: number, ramEnd?: number): ImageMemory | undefined {
  const loads = loadSegments(programHeaders);
  const stored = loads.filter((l) => l.filesz > 0);
  if (!stored.length) return undefined;
  const flash = { start: down(Math.min(...stored.map((l) => l.paddr)), 0x1000), end: up(Math.max(...stored.map((l) => l.paddr + l.filesz)), 0x1000) };
  // Stored parts far apart (internal flash and an external memory) are not one memory: no microcontroller's is this large.
  if (flash.end - flash.start > 0x1000_0000) return undefined;
  // RAM: from the lowest writable address the image uses to the top of its stack.
  const top = up(initialSp, 0x1000);
  const all = loads.filter((l) => l.flags.includes("W") && l.memsz > 0 && (l.vaddr < flash.start || l.vaddr >= flash.end));
  // Memory far from the stack is another one: the chip beside the main one that keeps a screen's pictures.
  const near = (l: { vaddr: number }) => Math.abs(l.vaddr - top) < 0x1000_0000;
  const writable = all.filter(near);
  const extra = all.filter((l) => !near(l)).map((l) => ({ start: down(l.vaddr, 0x1000), end: up(l.vaddr + l.memsz, 0x1000) })).filter((e) => e.end - e.start <= 0x1000_0000);
  const lowest = writable.length ? Math.min(...writable.map((l) => l.vaddr)) : top - 0x10000;
  const ram = { start: down(Math.min(lowest, top - 0x1000), 0x10000), end: Math.max(top, up(Math.max(0, ...writable.map((l) => l.vaddr + l.memsz)), 0x1000)) };
  // RAM the image does not load but uses (a heap up to the end of RAM): unmapped, its writes would be lost and its
  // reads give 0, and the firmware traced would not be the firmware built.
  if (ramEnd !== undefined && ramEnd > ram.end && ramEnd - ram.start <= 0x1000_0000) ram.end = up(ramEnd, 0x1000);
  if (!(ram.end > ram.start) || ram.end - ram.start > 0x1000_0000) return undefined;
  return { flash, ram, ...(extra.length ? { extra } : {}) };
}

/** The emulator command that writes each register's starting value (a word, at an address): none when there is none to write. */
export function presetCommand(values: [number, number][]): string[] {
  if (!values.length) return [];
  return [`python "sb = self.Machine.SystemBus; [sb.WriteDoubleWord(a, v) for (a, v) in (${values.map(([a, v]) => `(${hex(a)}, ${hex(v)})`).join(", ")},)]"`];
}

/** The emulator's platform description: a core, its interrupt controller, the image's memory, and plain memory at every peripheral range. */
export function platformText(core: string, memory: ImageMemory, regions: Region[]): string {
  const block = (name: string, kind: string, r: Region) => `${name}: Memory.${kind} @ sysbus ${hex(r.start)}\n    size: 0x${(r.end - r.start).toString(16).toUpperCase()}\n`;
  return [
    "nvic: IRQControllers.NVIC @ sysbus 0xE000E000\n    -> cpu@0\n",
    `cpu: CPU.CortexM @ sysbus\n    cpuType: "${core}"\n    nvic: nvic\n`,
    block("flash", "MappedMemory", memory.flash),
    block("sram", "MappedMemory", memory.ram),
    ...(memory.extra ?? []).map((e, i) => block(`extra${i}`, "MappedMemory", e)),
    ...regions.map((r, i) => block(`periph${i}`, "ArrayMemory", r)),
  ].join("\n");
}

const LINE = /\]\s+(periph\d+|nvic):\s+\[cpu:\s*(0x[0-9A-Fa-f]+)\]\s+(Read|Write)U?Int(\d+)\s+(?:from|to)\s+(0x[0-9A-Fa-f]+)[^,]*,\s+(?:returned|value)\s+(0x[0-9A-Fa-f]+)/;
/** An access to an address nothing is mapped at: outside every range the SVD gives a peripheral. */
const UNMAPPED = /\[cpu:\s*(0x[0-9A-Fa-f]+)\]\s+(Read|Write)(?:U?Int\d+|Byte|Word|DoubleWord|QuadWord)\s+(?:from|to)\s+non existing peripheral at\s+(0x[0-9A-Fa-f]+)/;
const NVIC_BASE = 0xE000_E000;

/**
 * Reads the emulator's access log into a report.
 * @param limit the most events to list; the counts and final values still cover every access
 * @param clearing the bits taken to clear by themselves in this run, and `waits` the waits taken to end: a write
 *   the hook of one of them marks (see HOOK_MARK) is the tracer's, and is not counted as the firmware's
 * @param stimuli the address of the word each stimulus of the run was written to, in order: with any, the report
 *   says what was done before and after each
 */
export function readTrace(log: string, regions: Region[], registers: TraceRegister[], limit = 4000, clearing: SelfClearing[] = [], waits: EndedWait[] = [], stimuli: number[] = []): Omit<TraceReport, "ran" | "presetReady" | "seconds" | "reason" | "stimuli"> & { applied?: { held: number; was?: number }[] } {
  const byAddress = new Map(registers.map((r) => [r.address, r]));
  const events: TraceEvent[] = [];
  const written: TraceReport["written"] = {};
  const unnamed: TraceReport["unnamed"] = [];
  const irqs = new Set<number>();
  let total = 0;
  let last: TraceEvent | undefined;
  let waiting: { address: number; value: number; reads: number; pc: number; name: string | undefined; at: Map<number, number> } | undefined;
  // With stimuli: the stretch the run is in, and what was done in each. A stimulus is made when the emulator logs
  // the tracer's own write, after the script's mark for it. The stretch after it is counted from the firmware's
  // next read of the stimulated word: what the firmware does between the write and that read (the rest of a pass
  // of its loop, begun on the old value) it does without having seen the change, and belongs to the stretch before.
  const newPhase = (after: number): TracePhase => ({ after, accesses: 0, events: [], writes: {}, reads: {} });
  const phases: TracePhase[] = stimuli.length ? [newPhase(0)] : [];
  const applied: { held: number; was?: number }[] = [];
  let marked = 0;
  let was: number | undefined;
  let phaseLast: TraceEvent | undefined;
  // The tracer's own writes, made by its hooks (see HOOK_MARK): the next access logged after the hook's mark, when
  // it is a write to the register the mark names and a hook was set on that register.
  const hooked = new Set([...clearing.map((c) => c.address), ...waits.map((w) => w.address)].map((a) => a - (a % 4)));
  let hookAt: number | undefined;
  for (const line of log.split("\n")) {
    const hook = line.includes("[cpu:") ? null : HOOK_MARK.exec(line);
    if (hook) { const a = Number(hook[1]) - (Number(hook[1]) % 4); hookAt = hooked.has(a) ? a : undefined; continue; }
    if (stimuli.length && !line.includes("[cpu:")) {
      const mark = STIMULUS_MARK.exec(line);
      if (mark) { marked = Number(mark[1]); was = undefined; continue; }
      const before = marked === applied.length + 1 ? OWN_READ.exec(line) : null;
      if (before) { was = Number(before[1]) >>> 0; continue; }
      const own = marked === applied.length + 1 ? OWN_WRITE.exec(line) : null;
      if (own) {
        applied.push({ held: Number(own[1]) >>> 0, ...(was !== undefined ? { was } : {}) });
        // What follows is after a change the firmware did not make: nothing in it continues a wait or a run of accesses from before.
        waiting = undefined;
        last = undefined;
        continue;
      }
    }
    const stray = UNMAPPED.exec(line);
    if (stray) {
      const address = Number(stray[3]);
      const op = stray[2] === "Read" ? "read" as const : "write" as const;
      if (unnamed.length < 50 && !unnamed.some((u) => u.address === address && u.op === op)) unnamed.push({ address, op, pc: Number(stray[1]) });
      continue;
    }
    const m = LINE.exec(line);
    if (!m) continue;
    const [, where, pc, op, bits, offset, value] = m as unknown as [string, string, string, string, string, string, string];
    const base = where === "nvic" ? NVIC_BASE : regions[Number(where.slice(6))]?.start;
    if (base === undefined) continue;
    const address = base + Number(offset);
    const v = Number(value) >>> 0;
    if (where === "nvic") {
      // Interrupt set-enable registers from offset 0x100, clear-enable registers from 0x180: one bit per device
      // interrupt, 32 to a register, a written 1 enabling or disabling it. What is enabled at the end is reported.
      const set = (address - NVIC_BASE - 0x100) / 4, clear = (address - NVIC_BASE - 0x180) / 4;
      const bank = (n: number) => Number.isInteger(n) && n >= 0 && n < 16;
      if (op === "Write" && (bank(set) || bank(clear))) for (let b = 0; b < 32; b++) if ((v >>> b) & 1) { if (bank(set)) irqs.add(set * 32 + b); else irqs.delete(clear * 32 + b); }
      continue;
    }
    const reg = byAddress.get(address) ?? byAddress.get(address - (address % 4));
    const name = reg ? `${reg.peripheral}.${reg.register}` : undefined;
    if (phases.length && phases.length <= applied.length && op === "Read" && address - (address % 4) === stimuli[applied.length - 1]) {
      // The firmware's first read of the stimulated word since the last stimulus: where the stretches after the
      // stimuli made so far begin (a stimulus the firmware never read before the next has an empty stretch).
      while (phases.length <= applied.length) phases.push(newPhase(phases.length));
      phaseLast = undefined;
    }
    const phase = phases[phases.length - 1];
    const event: TraceEvent = { op: op === "Read" ? "read" : "write", address, value: v, bits: Number(bits), pc: Number(pc), ...(name ? { name } : {}), ...(applied.length ? { after: applied.length } : {}) };
    // How long the run has been doing nothing but read one register and get one value: a wait, wherever in the
    // loop each read is made (the emulator reports the address of the block of code, which can differ).
    // Where the wait is: the address most of its reads are logged at. The last one may be anywhere an interrupt
    // handler was running when the run stopped, and would name the handler's line as the place of the wait.
    if (event.op === "read" && waiting && waiting.address === address && waiting.value === v) {
      waiting.reads++;
      const seen = (waiting.at.get(event.pc) ?? 0) + 1;
      waiting.at.set(event.pc, seen);
      if (seen >= (waiting.at.get(waiting.pc) ?? 0)) waiting.pc = event.pc;
    } else waiting = event.op === "read" ? { address, value: v, reads: 1, pc: event.pc, name, at: new Map([[event.pc, 1]]) } : undefined;
    // The tracer's own write, clearing a bit taken to clear by itself or ending a wait: kept in the list, marked,
    // and not counted as the firmware's. Only the write the hook's mark names is: a write the firmware makes at
    // the same place (a flag cleared right after the loop that waited for it) is the firmware's.
    const ownWrite = hookAt !== undefined && event.op === "write" && address - (address % 4) === hookAt;
    hookAt = undefined;
    if (ownWrite) {
      event.assumed = true;
      last = event;
      if (events.length < limit) events.push(event);
      continue;
    }
    total++;
    if (phase) {
      phase.accesses++;
      if (name && event.op === "read") phase.reads[name] = (phase.reads[name] ?? 0) + 1;
      if (name && event.op === "write") {
        // The write in the register's own bit positions: a narrow write, or one into its middle, covers only those bits.
        const shift = (address - reg!.address) * 8;
        const covered = (Number(bits) >= 32 ? 0xFFFF_FFFF : (((1 << Number(bits)) - 1) << shift)) >>> 0;
        const placed = ((v << shift) & covered) >>> 0;
        const list = (phase.writes[name] ??= []);
        const same = list.find((w) => w.value === placed && w.covered === covered);
        if (same) same.times++;
        else if (list.length < PHASE_VALUES) list.push({ value: placed, covered, times: 1, pc: event.pc });
        else if (!phase.more?.includes(name)) (phase.more ??= []).push(name);
      }
      if (phase.after > 0) {
        if (phaseLast && phaseLast.op === event.op && phaseLast.address === event.address && phaseLast.value === event.value && phaseLast.pc === event.pc) phaseLast.times = (phaseLast.times ?? 1) + 1;
        else if (phase.events.length < PHASE_EVENTS) { phaseLast = { ...event }; phase.events.push(phaseLast); }
        else phaseLast = undefined;
      }
    }
    if (event.op === "write" && name) {
      const before = written[name] ? (written[name]!.final ?? written[name]!.last) : reg!.reset;
      const w = (written[name] ??= { writes: 0, last: 0, first: total });
      w.writes++;
      w.last = v;
      // The bytes this write changes, in the register as a whole.
      const shift = (address - reg!.address) * 8;
      const covered = (Number(bits) >= 32 ? 0xFFFF_FFFF : (((1 << Number(bits)) - 1) << shift)) >>> 0;
      const held = ((before & ~covered) | ((v << shift) & covered)) >>> 0;
      if (held !== v) w.final = held;
      else delete w.final;
    }
    if (!name && unnamed.length < 50 && !unnamed.some((u) => u.address === address && u.op === event.op)) unnamed.push({ address, op: event.op, pc: event.pc });
    if (last && last.op === event.op && last.address === event.address && last.value === event.value && last.pc === event.pc) { last.times = (last.times ?? 1) + 1; continue; }
    last = event;
    if (events.length < limit) events.push(event);
  }
  // A wait that did not end: the run finished while doing nothing but that read.
  const tail = waiting && waiting.reads >= 1000 ? waiting : undefined;
  return {
    events,
    truncated: Boolean(last && events[events.length - 1] !== last && events.length >= limit),
    written,
    irqsEnabled: [...irqs].sort((a, b) => a - b),
    unnamed,
    ...(tail ? { stuck: { name: tail.name ?? hex(tail.address), address: tail.address, pc: tail.pc, reads: tail.reads, value: tail.value } } : {}),
    ...(stimuli.length ? { phases, applied } : {}),
  };
}

export interface TraceRequest {
  /** The firmware image (ELF). */
  firmware: string;
  /** The chip's peripherals, from its SVD. */
  peripherals: Iterable<TracePeripheral>;
  /** The chip's part number, where known: reset values its SVD is known to give wrongly are then corrected (see RESET_ERRATA). */
  part?: string;
  /** The processor core as the SVD names it, and its floating-point unit. */
  core?: string;
  fpu?: string;
  /** Virtual time to run for. Start-up and the first passes of a main loop need little. */
  seconds?: number;
  /**
   * Values the tracer writes into register fields while the image runs, in order (at most MAX_STIMULI). The run
   * then lasts as long as they take, with a last stretch as long as the longest before it; `seconds` is not used.
   */
  stimuli?: TraceStimulus[];
  signal?: AbortSignal;
}

/**
 * The programs a trace starts, as it starts them: stood in for where a test states what each one answers.
 * `oneEmulator`: all the runs of a trace are made in one emulator, started once (see Emulator); without it, each run
 * starts the emulator anew. `keepEmulator`: that emulator is kept for the next trace once this one is done (see
 * warmEmulator).
 */
export interface TraceTools { run: typeof run; oneEmulator?: boolean; keepEmulator?: boolean }
/** The programs as a trace starts them on this bench. */
const BENCH_TOOLS: TraceTools = { run: (command, ...rest) => run(armTool(command), ...rest), oneEmulator: process.platform !== "win32", keepEmulator: true };

/**
 * How the emulator is started. Its log goes to the access log only (--hide-log): written to the console as well, a
 * line of it costs more than twice as much, and a trace writes hundreds of thousands.
 */
const RENODE_ARGS = ["--disable-xwt", "--console", "--plain", "--hide-log"];
/** How often a run's log is looked at while it goes on, to stop the run once its log is full or has become a wait. */
const WATCH_MS = 50;
/**
 * In one emulator kept for all the runs of a trace: how much of the run's own time, in microseconds, it runs between
 * two looks at whether the run is to stop. One of the emulator's time quanta: a run that has become a wait goes on for
 * a few thousand reads more at most, and pausing that often costs little (a few tenths of a second in a run of 0.2 s).
 * Run in such stretches or in one, the run is the same (the emulator pauses at the end of a quantum either way); each
 * pause logs a line (see PAUSE_LINE).
 */
const RUN_CHUNK_US = 100;
/** The line the emulator logs each time a run made in stretches pauses or resumes: nothing the firmware did. */
const PAUSE_LINE = /^[^\n]*\] [^\s:\]]+: Machine (?:paused|resumed)\.\r?\n/gm;
/** A run's log without the emulator's own pauses (see RUN_CHUNK_US). */
export const withoutPauses = (log: string): string => log.replace(PAUSE_LINE, "");
/** What the emulator prints once it has done all it was given for one run: see Emulator. */
const RUN_END = "DEPLOYABLE-RUN-END";
const RUN_END_LINE = new RegExp(`(?:^|\\s)${RUN_END} (\\d+)\\r?$`);
/**
 * Python for the emulator kept for a trace: `deployable_run` runs the emulation for a stated time, in stretches of
 * RUN_CHUNK_US, and stops early once the file named exists (the tracer makes it when it has read enough of the log).
 * `deployable_end` says that the emulator has done what it was given before it, at once: what the emulator prints
 * otherwise may wait in its output buffer until it quits.
 */
const SESSION_PY = [
  "import System",
  "from Antmicro.Renode.Time import TimeInterval",
  "def mc_deployable_run(microseconds, chunk, stop):",
  "    total = long(microseconds); step = long(chunk); done = long(0)",
  "    emulation = emulationManager.CurrentEmulation",
  "    while done < total and not System.IO.File.Exists(str(stop)):",
  "        now = min(step, total - done)",
  "        emulation.RunFor(TimeInterval.FromMicroseconds(now))",
  "        done += now",
  "def mc_deployable_end(n):",
  `    System.Console.Out.Write("${RUN_END} %s\\n" % n)`,
  "    System.Console.Out.Flush()",
  "",
].join("\n");
/** How many runs one emulator makes, over the traces it is kept for, before it is let go and another started. */
const EMULATOR_RUNS = 400;
/**
 * How long an emulator kept after a trace (or started ahead of one) waits for a trace before it is let go. A waiting
 * emulator holds several hundred megabytes of memory, so it is kept only for a trace that comes soon.
 */
const SPARE_MS = 60_000;
/** The largest image file a trace takes, and the widest range its stored parts may span: more than any microcontroller's flash. */
const MAX_IMAGE_FILE = 512 * 1024 * 1024;
const MAX_STORED_SPAN = 32 * 1024 * 1024;

/**
 * How one run of the emulator ended, as far as the trace needs to know. `answered`: the emulator did all of the run's
 * script (an emulator of the run's own has when it ends; the one kept for a trace says so, see RUN_END).
 */
interface EmulatorRun { exitCode: number | null; timedOut: boolean; spawnError?: string; answered: boolean }

/**
 * How many traces in a row found the emulator driven through its monitor unusable, by the program that starts it:
 * it did not start, it ended, or it never did the run it was given. Each such trace makes its runs in emulators of
 * their own instead, as a trace did before, and after two in a row the next ones do so from the start.
 */
const monitorFailures = new WeakMap<TraceTools["run"], number>();
const MONITOR_GIVE_UP = 2;
const monitorUsable = (tools: TraceTools): boolean => Boolean(tools.oneEmulator) && (monitorFailures.get(tools.run) ?? 0) < MONITOR_GIVE_UP;

/**
 * One emulator, driven through its monitor, for all the runs of a trace. Starting the emulator takes seconds, while a
 * run of an image's start-up takes a fraction of one, and a trace may make several runs: each run's script is given
 * to the one emulator in turn. Each script begins by clearing the emulation, so a run is the one it would be in an
 * emulator of its own. The emulator says when it has done all of a script (RUN_END). A run that takes longer than it
 * is allowed stops the emulator, as a run of its own would be stopped, and so does a cancelled trace; the next run
 * starts another.
 */
class Emulator {
  private live?: { write?: (text: string) => void; stop: AbortController; ready: Promise<void>; ended: Promise<EmulatorRun>; heard: string; done: Set<number>; listen?: () => void; folders: string[] };
  private count = 0;
  constructor(readonly tools: TraceTools) {}

  /** Whether it is running, or starting, and can be given more runs. */
  get usable(): boolean { return Boolean(this.live) && this.count < EMULATOR_RUNS; }

  private start(): NonNullable<Emulator["live"]> {
    const stop = new AbortController();
    // The emulator's own Python, in a folder of its own: it outlives the trace that started it. The emulator is
    // started in that folder, so a file it looks for by a relative name is never looked for in the person's project.
    const dir = mkdtempSync(path.join(os.tmpdir(), "deployable-emulator-"));
    const s: NonNullable<Emulator["live"]> = { stop, heard: "", done: new Set(), ready: Promise.resolve(), ended: undefined as unknown as Promise<EmulatorRun>, folders: [dir] };
    const python = path.join(dir, "session.py");
    if (!scriptPath(python)) { rmSync(dir, { recursive: true, force: true }); throw new Error("the folder for temporary files has a path the emulator cannot be given"); }
    writeFileSync(python, SESSION_PY);
    s.ended = this.tools.run("renode", RENODE_ARGS, {
      cwd: dir,
      stdin: (write) => { s.write = write; },
      onOutput: (chunk) => {
        // Only whole lines are looked at.
        const lines = (s.heard + chunk).split("\n");
        s.heard = lines.pop() ?? "";
        for (const line of lines) {
          const m = RUN_END_LINE.exec(line);
          if (m) { s.done.add(Number(m[1])); s.listen?.(); }
        }
        if (s.heard.length > 4096) s.heard = s.heard.slice(-4096);
      },
      // A guard only: each run has its own limit, and an emulator kept for the next trace is let go when it is not needed.
      timeoutMs: 6 * 3600_000,
      signal: stop.signal,
    }).then((r) => ({ exitCode: r.exitCode, timedOut: false, answered: false, ...(r.spawnError ? { spawnError: r.spawnError } : {}) }))
      .finally(() => {
        if (this.live === s) this.live = undefined;
        s.listen?.();
        for (const folder of s.folders.splice(0)) void rm(folder, { recursive: true, force: true }).catch(() => undefined);
      });
    // Its Python first: a run's script uses it. (Commands written before the emulator is ready wait for it.)
    s.ready = Promise.resolve().then(() => { s.write?.(`include @${python}\n`); });
    this.live = s;
    return s;
  }

  /**
   * Starts the emulator if it is not running, so that a trace that comes soon finds it ready, and has it make a small
   * machine of the same kind once: the emulator's first machine takes a second or two longer to make than the next.
   */
  warm(): void {
    if (this.live) return;
    let s: NonNullable<Emulator["live"]>;
    try { s = this.start(); } catch { return; }
    s.ready = s.ready.then(async () => {
      const dir = await mkdtemp(path.join(os.tmpdir(), "deployable-warm-"));
      // Gone while the folder was made: there is nothing to warm, and nothing else would remove the folder.
      if (this.live !== s) { await rm(dir, { recursive: true, force: true }); return; }
      s.folders.push(dir);
      const platform = path.join(dir, "warm.repl");
      const memory: ImageMemory = { flash: { start: 0x0800_0000, end: 0x0800_1000 }, ram: { start: 0x2000_0000, end: 0x2000_1000 } };
      await writeFile(platform, platformText("cortex-m4", memory, [{ start: 0x4000_0000, end: 0x4000_0400 }]));
      if (this.live !== s || !scriptPath(platform)) return;
      s.write?.([
        "mach create",
        `machine LoadPlatformDescription @${platform}`,
        "sysbus.cpu MaximumBlockSize 1",
        "sysbus LogPeripheralAccess sysbus.periph0 true",
        ...presetCommand([[0x4000_0000, 1]]),
        "Clear",
        "",
      ].join("\n"));
    }).catch(() => undefined);
  }

  /**
   * Runs one script in the emulator, started if need be. `limitMs` is the real time it may take; `signal` cancels it.
   * Either stops the emulator. `answered` is false when the emulator did not do the script: it could not be started,
   * it ended, or it said nothing in the time allowed.
   */
  async run(script: string, limitMs: number, signal?: AbortSignal): Promise<EmulatorRun> {
    let s: NonNullable<Emulator["live"]>;
    try { s = this.live ?? this.start(); } catch { return { exitCode: null, timedOut: false, answered: false }; }
    await s.ready;
    // Gone already (not installed, or stopped): how it ended is the answer.
    if (this.live !== s) return { ...(await s.ended), timedOut: false, answered: false };
    const n = ++this.count;
    let exited: EmulatorRun | undefined;
    void s.ended.then((r) => { exited = r; });
    s.write?.(`include @${script}\ndeployable_end ${n}\n`);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => s.listen?.();
    signal?.addEventListener("abort", cancel, { once: true });
    const expired = await new Promise<boolean>((resolve) => {
      s.listen = () => { if (s.done.has(n) || exited || signal?.aborted) resolve(false); };
      timer = setTimeout(() => resolve(true), limitMs);
      void s.ended.then(() => resolve(false));
      s.listen();
    }).finally(() => { clearTimeout(timer); s.listen = undefined; signal?.removeEventListener("abort", cancel); });
    if (expired || (signal?.aborted && !s.done.has(n))) {
      s.stop.abort();
      if (this.live === s) this.live = undefined;
      return { exitCode: null, timedOut: expired, answered: false };
    }
    if (s.done.has(n)) return { exitCode: null, timedOut: false, answered: true };
    return { ...(exited ?? (await s.ended)), answered: false };
  }

  /** Lets the emulator go: asked to quit, and stopped if it has not within a few seconds. */
  close(): void {
    const s = this.live;
    this.live = undefined;
    if (!s) return;
    s.write?.("quit\n");
    const kill = setTimeout(() => s.stop.abort(), 3000);
    kill.unref?.();
    void s.ended.then(() => clearTimeout(kill));
  }

  /** Lets the emulator go at once, without waiting for it: for when this process is itself about to end. Its folders are removed here and now. */
  drop(): void {
    const s = this.live;
    this.live = undefined;
    if (!s) return;
    s.stop.abort();
    for (const folder of s.folders.splice(0)) { try { rmSync(folder, { recursive: true, force: true }); } catch { /* nothing to remove */ } }
  }
}

/** The emulator kept for the next trace (see warmEmulator), and what lets it go when no trace comes. */
let spare: { emulator: Emulator; idle: ReturnType<typeof setTimeout> } | undefined;
/** The emulator kept for the next trace with these tools, taken for a trace; undefined when there is none. */
function takeSpare(with_: TraceTools): Emulator | undefined {
  const kept = spare;
  if (!kept || kept.emulator.tools.run !== with_.run) return undefined;
  spare = undefined;
  clearTimeout(kept.idle);
  if (kept.emulator.usable) return kept.emulator;
  kept.emulator.close();
  return undefined;
}
/** Keeps an emulator for the next trace, for SPARE_MS; one kept already is let go. */
function keepSpare(emulator: Emulator): void {
  if (!emulator.usable) { emulator.close(); return; }
  if (spare && spare.emulator !== emulator) { clearTimeout(spare.idle); spare.emulator.close(); }
  const idle = setTimeout(() => { if (spare?.emulator === emulator) spare = undefined; emulator.close(); }, SPARE_MS);
  idle.unref?.();
  spare = { emulator, idle };
}
/**
 * Starts an emulator ahead of a trace that is likely to come (a board build whose image is traced once it is made),
 * so that the trace does not wait seconds for it to start. Only on a bench where traces keep their emulator, and
 * where the emulator has not just failed to work that way; one already waiting is enough. It is let go if no trace
 * comes within SPARE_MS.
 */
export function warmEmulator(with_: TraceTools = BENCH_TOOLS): void {
  if (!monitorUsable(with_) || !with_.keepEmulator || (spare && spare.emulator.tools.run === with_.run && spare.emulator.usable)) return;
  const emulator = new Emulator(with_);
  emulator.warm();
  keepSpare(emulator);
}
/** Lets go of the emulator kept for the next trace, if any: for a test, or a caller that knows no trace is coming. */
export function releaseEmulator(): void {
  const kept = spare;
  spare = undefined;
  if (kept) { clearTimeout(kept.idle); kept.emulator.close(); }
}
// When the server goes, the emulator kept for the next trace goes with it: every program it started is stopped then
// (see stopAllRuns), and this forgets the emulator and removes its folders.
beforeStop(() => {
  const kept = spare;
  spare = undefined;
  if (kept) { clearTimeout(kept.idle); kept.emulator.drop(); }
});

/** Runs the image and reports its register accesses. Never throws for a missing tool or an image it cannot run: it says why. */
export async function traceFirmware(req: TraceRequest, tools: TraceTools = BENCH_TOOLS): Promise<TraceReport> {
  const none = (reason: string, more: Partial<TraceReport> = {}): TraceReport => ({ ran: false, reason, events: [], truncated: false, written: {}, irqsEnabled: [], unnamed: [], presetReady: [], ...more });
  const core = emulatorCore(req.core, req.fpu);
  if (!core) return none(req.core ? `the tracer has no ${req.core} core` : "the chip's SVD names no processor core");
  const registers = registerMap(req.peripherals, req.part);
  const regions = peripheralRegions(registers);
  if (!regions.length) return none("the chip's SVD places no register at an address");
  const dir = await mkdtemp(path.join(os.tmpdir(), "deployable-trace-"));
  // The emulator kept for this trace's runs, once there is a run to make.
  let session: Emulator | undefined;
  try {
    // The image is traced from a copy in the trace's own folder, under a name of this program's choosing, and only
    // that path is ever written into the emulator's script. The emulator reads its script a line at a time: the
    // image's own name, which whoever made the project chose, could hold a line end and a command after it.
    const image = path.join(dir, "image.elf");
    const bin = path.join(dir, "image.bin");
    const platform = path.join(dir, "platform.repl");
    const script = path.join(dir, "trace.resc");
    // Every file the script names is in this folder, under a plain name: the folder's own path is what could not be written.
    if (![image, platform, script].every(scriptPath)) {
      return none(`the emulator cannot be given a file in this computer's folder for temporary files (${os.tmpdir()}), because its path has a space, a quote, '#' or ';' in it. Set TMPDIR to a folder without, and trace again`);
    }
    try {
      const file = await stat(req.firmware);
      if (!file.isFile()) return none("the firmware image could not be read");
      if (file.size > MAX_IMAGE_FILE) return none(`the firmware image is ${Math.ceil(file.size / (1024 * 1024))} MB, and a trace takes an image of up to ${MAX_IMAGE_FILE / (1024 * 1024)} MB`);
      await copyFile(req.firmware, image);
    } catch { return none("the firmware image could not be read"); }
    const headers = await tools.run("arm-none-eabi-readelf", ["-lW", image], { timeoutMs: 30_000 });
    if (headers.spawnError || headers.exitCode !== 0) return none(headers.spawnError ? "the Arm binary tools are not installed on this bench" : "the firmware image could not be read");
    // The image as one flat binary runs from its lowest stored address to its highest: parts stored far apart (an
    // image with a part in external memory, or one made to look so) would make a binary of gigabytes. Such an
    // image is refused before the binary is made.
    const stored = loadSegments(headers.output).filter((l) => l.filesz > 0);
    const span = stored.length ? Math.max(...stored.map((l) => l.paddr + l.filesz)) - Math.min(...stored.map((l) => l.paddr)) : 0;
    const tooWide = (bytes: number) => `the image's stored parts span ${Math.ceil(bytes / (1024 * 1024))} MB (it keeps a part far from the rest, as an image with external memory does), and a trace takes an image whose parts span up to ${MAX_STORED_SPAN / (1024 * 1024)} MB`;
    if (span > MAX_STORED_SPAN) return none(tooWide(span));
    const copied = await tools.run("arm-none-eabi-objcopy", ["-O", "binary", image, bin], { timeoutMs: 30_000 });
    if (copied.exitCode !== 0) return none("the firmware image could not be read");
    // Only its first two words are needed here; the whole of it only if the image enables interrupts (see below).
    const flat = await stat(bin).then((i) => i.size, () => 0);
    if (flat > MAX_STORED_SPAN) return none(tooWide(flat));
    const nm = await tools.run("arm-none-eabi-nm", [image], { timeoutMs: 30_000, keepBytes: 16 * 1024 * 1024 });
    // Most images begin with their vector table. One that keeps something before it (the RP2040's second-stage
    // boot code fills the first 256 bytes of its flash) names the table by a symbol: the stack pointer and the
    // start address are then read from there, and the core is started there, as the chip's own boot code does.
    const lowest = stored.length ? Math.min(...stored.map((l) => l.paddr)) : 0;
    const table = nm.exitCode === 0 ? vectorTableOf(nm.output) : undefined;
    const vectorsAt = table !== undefined && table > lowest && table - lowest < flat - 8 ? table - lowest : 0;
    const first = await readAt(bin, vectorsAt, 8);
    if (first.length < 8) return none("the firmware image is empty");
    const memory = imageMemory(headers.output, first.readUInt32LE(0), nm.exitCode === 0 ? ramEndOf(nm.output) : undefined);
    if (!memory) return none(`the firmware image's memory layout could not be worked out: its first word (${hex(first.readUInt32LE(0))}) is not a stack pointer in RAM, and it names no vector table (_vector_table, __isr_vector, g_pfnVectors) to read one from`);
    const stimuli = (req.stimuli ?? []).slice(0, MAX_STIMULI);
    // With stimuli: a stretch before each, and one after the last as long as the longest of those.
    const lastMs = stimuli.length ? Math.max(...stimuli.map((s) => s.afterMs)) : 0;
    const seconds = stimuli.length ? (stimuli.reduce((t, s) => t + s.afterMs, 0) + lastMs) / 1000 : Math.min(5, Math.max(0.01, req.seconds ?? 0.2));
    const logLimit = LOG_LIMIT_BYTES * (stimuli.length + 1);
    const written = new Set(stimuli.map((s) => s.address));
    const ready = readyBits(registers);
    // Reset values, with the "ready" bits set on top: only registers whose value is not zero need writing.
    const initial = new Map<number, number>();
    for (const r of registers) if (r.reset && r.address % 4 === 0) initial.set(r.address, r.reset);
    for (const b of ready) if (b.address % 4 === 0) initial.set(b.address, ((initial.get(b.address) ?? 0) | b.mask) >>> 0);
    const inRegion = (a: number) => regions.some((r) => a >= r.start && a < r.end);
    await writeFile(platform, platformText(core, memory, regions));
    const limitMs = stimuli.length ? STIMULUS_WALL_LIMIT_MS : WALL_LIMIT_MS;
    if (monitorUsable(tools)) session = (tools.keepEmulator ? takeSpare(tools) : undefined) ?? new Emulator(tools);
    let runs = 0;
    type Pass = { read: ReturnType<typeof readTrace> & { logCut?: boolean } } | { fail: TraceReport };
    /**
     * One run of the image, with these bits taken to clear by themselves. "again": the emulator kept for the trace
     * did not make the run, and the trace has let it go; the run is to be made in an emulator of its own.
     */
    const once = async (clearing: SelfClearing[], waits: EndedWait[]): Promise<Pass | "again"> => {
      // In the one emulator of the trace, each run has a log of its own, and a file whose making stops the run.
      const log = path.join(dir, session ? `access-${runs}.log` : "access.log");
      const halt = path.join(dir, `stop-${runs}`);
      await rm(log, { force: true });
      // The run's own time, as the emulator is told it: in one go in an emulator of its own, in stretches in the one
      // kept for the trace, which stops early once the tracer has made the file `halt`.
      const runFor = (us: number, seconds: string) => (session ? `deployable_run ${Math.round(us)} ${RUN_CHUNK_US} "${halt}"` : `emulation RunFor "${seconds}"`);
      await writeFile(script, [
        // The emulator kept for the trace starts each run from an empty emulation.
        ...(session ? ["Clear"] : []),
        "mach create",
        `machine LoadPlatformDescription @${platform}`,
        `sysbus LoadELF @${image}`,
        // An image whose vector table is not at its start is started from the table, as the chip's boot code starts it.
        ...(vectorsAt ? [`sysbus.cpu VectorTableOffset ${hex(lowest + vectorsAt)}`, `sysbus.cpu SP ${hex(first.readUInt32LE(0))}`, `sysbus.cpu PC ${hex(first.readUInt32LE(4))}`] : []),
        // One instruction at a time: the address logged with each access is then the instruction's own, not the
        // start of a longer stretch of code, so a finding names the right source line.
        "sysbus.cpu MaximumBlockSize 1",
        ...(stimuli.length ? [`sysbus.cpu PerformanceInMips ${STIMULUS_MIPS}`] : []),
        // All in one command: a command of its own for each of a few hundred registers takes a tenth of a second.
        ...presetCommand([...initial].filter(([a]) => inRegion(a))),
        ...regions.map((_, i) => `sysbus LogPeripheralAccess sysbus.periph${i} true`),
        "sysbus LogPeripheralAccess sysbus.nvic true",
        // A bit taken to clear by itself (see below) is cleared just before each read of its register.
        ...clearing.map(selfClearingHook),
        ...waits.map(endedWaitHook),
        `logFile @${log} false`,
        // Each stimulus: run up to it, mark the log, and write the field's bits only, the rest of the word kept.
        // The emulator logs that write with no processor named, which is how it is told from the firmware's.
        ...stimuli.flatMap((s, i) => [
          runFor(s.afterMs * 1000, (s.afterMs / 1000).toFixed(6)),
          `log "DEPLOYABLE-STIMULUS ${i + 1}"`,
          `python "sb = self.Machine.SystemBus; sb.WriteDoubleWord(${hex(s.address)}, (int(sb.ReadDoubleWord(${hex(s.address)})) & ${hex(~s.mask >>> 0)}) | ${hex(s.bits)})"`,
        ]),
        runFor((stimuli.length ? lastMs / 1000 : seconds) * 1e6, `${stimuli.length ? (lastMs / 1000).toFixed(6) : seconds}`),
        // The emulator writes its log behind the run and drops what is still waiting when it quits: how much that
        // is depends on how busy the machine is (the same image, run to the end of its own time, was reported
        // with a different number of accesses each time). So the log is written out before every run ends.
        'python "from Antmicro.Renode.Logging import Logger; Logger.Flush()"',
        ...(session ? [] : ["quit"]),
        "",
      ].join("\n"));
      // Firmware that polls a register in a tight loop makes millions of accesses in a fraction of a second of its
      // own time, each one a line of log: only the start of the log is read, a fixed amount of it, and the report
      // says it was cut short. The run is stopped as soon as the log holds that much: nothing after it is used.
      const stop = new AbortController();
      const forward = () => stop.abort();
      req.signal?.addEventListener("abort", forward, { once: true });
      // An emulator of the run's own is stopped; the one kept for the trace is told to stop the run.
      const end = () => (session ? void writeFile(halt, "").catch(() => undefined) : stop.abort());
      // And as soon as its end shows the run has become a wait: more of the same read tells nothing new.
      let full = false;
      let waiting = false;
      let looking = false;
      const watch = setInterval(() => {
        void stat(log).then(async (info) => {
          if (full || waiting) return;
          if (info.size >= logLimit) { full = true; end(); return; }
          // A run with stimuli is not stopped for being a wait: the wait may be for the very input a stimulus changes.
          if (looking || stimuli.length) return;
          looking = true;
          try {
            // The emulator writes its log in blocks, not lines: a line still being written is not looked at.
            const tail = await readTail(log, WAIT_TAIL_BYTES);
            if (endsInWait(withoutPauses(tail.slice(0, tail.lastIndexOf("\n") + 1)))) { waiting = true; end(); }
          } finally { looking = false; }
        }, () => undefined);
      }, WATCH_MS);
      let r: EmulatorRun;
      try {
        // An emulator of the run's own is started in the trace's folder, never in the folder this server was started
        // in (the person's project): a file the emulator looks for by a relative name is not taken from there.
        r = session ? await session.run(script, limitMs, req.signal) : { ...(await tools.run("renode", [...RENODE_ARGS, script], { timeoutMs: limitMs, signal: stop.signal, cwd: dir })), answered: true };
      } finally {
        clearInterval(watch);
        req.signal?.removeEventListener("abort", forward);
      }
      if (req.signal?.aborted) return { fail: none("the trace was cancelled") };
      if (session) {
        // The emulator kept for the trace did not do the run: it could not be started, it ended, or it said nothing
        // in the time a run is allowed. That is a fault of this way of running the emulator, not of the image: the
        // run is made again in an emulator of its own, and so are the rest of the trace's. Only a run that was
        // stopped by its time with accesses already logged is the image's own doing, and is judged as such below.
        const logged = r.timedOut && (await stat(log).then((i) => i.size > 0, () => false));
        if (!r.answered && !logged) {
          // An emulator that is not installed is no fault of this way of running it.
          if (!r.spawnError) monitorFailures.set(tools.run, (monitorFailures.get(tools.run) ?? 0) + 1);
          session.close();
          session = undefined;
          return "again";
        }
        if (r.answered) monitorFailures.delete(tools.run);
      }
      if (r.spawnError) return { fail: none("the emulator (Renode) is not installed on this bench") };
      const text = await readHead(log, logLimit);
      const lines = withoutPauses(text.slice(0, text.lastIndexOf("\n") + 1));
      // What is read of the run is decided by the log alone, not by the moment the run was stopped: up to where it
      // became a wait, or the fixed amount that is read, or its end. (A run with stimuli is not ended by a wait.)
      const upTo = stimuli.length ? { text: lines, waited: false } : waitCut(lines);
      const cut = !upTo.waited && (full || text.length >= logLimit);
      // Stopped by the clock on the wall before its log held all that is read: how far it got is this machine's
      // doing, and a busier one would have got less far. Nothing of such a run is judged or reported.
      if (r.timedOut && !upTo.waited && !cut) {
        const accesses = lines.split("[cpu:").length - 1;
        return { fail: none(`the emulator did not get through the run in the ${limitMs / 1000} seconds of real time a run is allowed on this bench (run ${runs} of the trace; ${accesses} register access${accesses === 1 ? "" : "es"} had been logged when it was stopped). Nothing is concluded from part of a run stopped this way, because how far it gets depends on how fast and how busy the bench is: there is no result, and the trace can be made again`, { expired: true, runs }) };
      }
      if (!text) return { fail: none(`the emulator wrote no access log (exit code ${r.exitCode})`) };
      const read = readTrace(upTo.text, regions, registers, undefined, clearing, waits, stimuli.map((s) => s.address));
      if (cut) read.truncated = true;
      return { read: { ...read, ...(stimuli.length ? { logCut: cut } : {}) } };
    };
    const pass = async (clearing: SelfClearing[], waits: EndedWait[]): Promise<Pass> => {
      runs++;
      const made = await once(clearing, waits);
      // Made again at most once: without the emulator kept for the trace, a run is never "again".
      const again = made === "again" ? await once(clearing, waits) : made;
      return again === "again" ? { fail: none("the emulator did not make the run") } : again;
    };
    // A wait on a bit the firmware itself has just set, and that never changes, is the shape of a bit hardware
    // clears when the action it starts is done (a calibration, a reset, a start command). The SVD does not say
    // which bits those are. Each such wait is met by running again with that bit taken to clear by itself, so
    // the trace can go on to what the firmware does next; every bit so treated is named in the report as an
    // assumption, and a wait this does not explain ends the trace as before.
    //
    // A wait nothing the firmware wrote explains is a wait for hardware to change a status bit (a transmitter
    // becoming free, a conversion ending). Which bit, the SVD does not say either. Such a wait is met by running
    // again with the bits of that register changed one at a time, at the waiting instruction only, until the
    // firmware moves on. It is kept only if the firmware then writes more registers than before, and is named
    // in the report as an assumption: what the firmware does after it is what it would do if the hardware answered.
    //
    // How many waits are looked into is a count (MAX_ASSUMPTIONS), never the real time the runs took. A run that
    // could not be made (stopped by its real-time limit, or cancelled) ends the trace with no result: the runs
    // before it are not reported in its place, since a bench that was less busy would have reported more.
    const clearing: SelfClearing[] = [];
    const waits: EndedWait[] = [];
    let done = await pass(clearing, waits);
    for (let again = 0; again < MAX_ASSUMPTIONS && "read" in done && done.read.stuck; again++) {
      const stuck = done.read.stuck;
      // A register a stimulus writes is left to the stimulus: an assumption about it would change, by the tracer's
      // own hand and at a moment of its choosing, the very input the run is there to change at a stated one.
      if (written.has(stuck.address - (stuck.address % 4))) break;
      const guess = selfClearingGuess(done.read, registers.find((r) => r.address === stuck.address)?.reset ?? 0);
      if (guess && !clearing.some((c) => c.address === guess.address && (c.mask & guess.mask) === guess.mask)) {
        const tried = [...clearing.filter((c) => c.address !== guess.address), { address: guess.address, mask: ((clearing.find((c) => c.address === guess.address)?.mask ?? 0) | guess.mask) >>> 0 }];
        const next = await pass(tried, waits);
        if ("fail" in next) return next.fail;
        // An assumption is kept only if it explains the wait: the firmware still reading the same register at the
        // same place means it does not, whatever value it now reads there (clearing what was written changes the
        // value read without giving the wait what it waits for: a status field that is to take a value).
        // Nor does it explain the wait when the run then gets less far than before: a bit taken to clear by itself
        // is cleared at every read of the register, also at an earlier wait that was passed another way, and a run
        // that no longer passes that one has lost ground, whatever it ends in.
        const lostGround = firmwareWrites(next.read) < firmwareWrites(done.read);
        if (!lostGround && !(next.read.stuck && next.read.stuck.address === stuck.address && (next.read.stuck.value === stuck.value || Math.abs(next.read.stuck.pc - stuck.pc) <= WAIT_SPAN))) {
          clearing.splice(0, clearing.length, ...tried);
          done = next;
          continue;
        }
      }
      const wait = endedWaitGuess(done.read, registers);
      if (!wait || waits.some((w) => w.address === wait.address && atWait(w, wait.pc))) break;
      const next = await pass(clearing, [...waits, wait]);
      if ("fail" in next) return next.fail;
      if (firmwareWrites(next.read) <= firmwareWrites(done.read)) break;
      waits.push(wait);
      done = next;
    }
    if ("fail" in done) return done.fail;
    const { applied, ...read } = done.read;
    // A stimulus counts as made only when the log shows the tracer's write. One that is not there was not reached:
    // the run was stopped first, by the limit on its log.
    const given = stimuli.map((s, i) => ({ name: s.name, value: s.value, afterMs: s.afterMs, ...(applied?.[i] ? { applied: true, ...(applied[i]!.was !== undefined ? { was: applied[i]!.was!, changed: (((applied[i]!.was! ^ applied[i]!.held) & s.mask) >>> 0) !== 0 } : {}), held: applied[i]!.held } : { applied: false, reason: read.logCut ? "the trace was cut short before it (the firmware made more register accesses than are read)" : "the emulator's log does not show the write" }) }));
    const sources = await sourceLines(image, tools, [...(read.phases ?? []).flatMap((p) => [...p.events.map((e) => e.pc), ...Object.values(p.writes).flat().map((w) => w.pc)]), ...read.events.map((e) => e.pc), ...read.unnamed.map((u) => u.pc), ...(read.stuck ? [read.stuck.pc] : []), ...waits.map((w) => w.pc)], req.firmware);
    // Whether the interrupts it left enabled have a handler: from the vectors, and for an image that calls its
    // handlers through a table of its own (Zephyr), from that table, found by the image's own symbols.
    const symbols = read.irqsEnabled.length ? await tools.run("arm-none-eabi-readelf", ["-sW", image], { timeoutMs: 30_000, keepBytes: 64 * 1024 * 1024 }) : undefined;
    // The vectors and the table of handlers are read from the whole binary (of a size checked above), and only for an image that enables an interrupt.
    const whole = read.irqsEnabled.length ? await readFile(bin).then((b) => b.subarray(vectorsAt), () => first) : first;
    const handlers = interruptHandlers(whole, read.irqsEnabled, symbols && !symbols.spawnError && symbols.exitCode === 0 && !symbols.truncated ? { symbols: imageSymbols(symbols.output), programHeaders: headers.output } : undefined);
    const names = clearing.map((c) => { const reg = registers.find((r) => r.address === c.address); const bits = reg?.fields.filter((f) => f.offset !== undefined && f.width === 1 && ((c.mask >>> f.offset) & 1)).map((f) => f.name) ?? []; return `${reg ? `${reg.peripheral}.${reg.register}` : hex(c.address)}${bits.length ? `.${bits.join("/")}` : ` bits ${hex(c.mask)}`}`; });
    const nameOf = (address: number) => { const reg = registers.find((r) => r.address === address); return reg ? `${reg.peripheral}.${reg.register}` : hex(address); };
    const assumedWaits = waits.map((w) => ({ name: nameOf(w.address), pc: w.pc }));
    const presetReady = ready.filter((b) => inRegion(b.address)).map((b) => b.name);
    // Registers started from the reference manual's reset value where the SVD's is a known error: those the image used.
    const used = new Set(read.events.map((e) => e.name));
    const resetCorrected = registers.filter((r) => r.corrected && used.has(`${r.peripheral}.${r.register}`)).map((r) => ({ name: `${r.peripheral}.${r.register}`, svd: r.corrected!.svd, used: r.reset, source: r.corrected!.source }));
    const atReset = readsAtReset({ ...read, assumedWaits, assumedSelfClearing: names, presetReady }, registers);
    return { ran: true, seconds, runs, ...read, ...(resetCorrected.length ? { resetCorrected } : {}), ...(atReset.length ? { readAtReset: atReset } : {}), ...(stimuli.length ? { stimuli: given, instructionsPerMs: STIMULUS_MIPS * 1000 } : {}), ...(names.length ? { assumedSelfClearing: names } : {}), ...(waits.length ? { assumedWaits } : {}), ...(Object.keys(sources).length ? { sources } : {}), presetReady, irqsDefaulted: handlers.defaulted, ...(handlers.unjudged ? { irqsUnjudged: handlers.unjudged } : {}), ...(handlers.zephyr ? { zephyrIrqTable: true as const } : {}) };
  } finally {
    if (session && tools.keepEmulator && !req.signal?.aborted) keepSpare(session);
    else session?.close();
    await rm(dir, { recursive: true, force: true });
  }
}

/** How many accesses a trace's answer lists, and how long the answer may be: a caller reads it whole or not at all. */
const ANSWER_EVENTS = 150;
const ANSWER_CHARS = 48_000;

/**
 * A trace report as it is sent to a caller: the first accesses only, with how many there were (`eventsListed` of
 * `eventsKept`), and source lines only for the addresses still named. Everything a verdict is made from (the
 * values written, the fields, the findings) is kept as it is. Should the answer still be too long, the access
 * list is dropped altogether rather than sent cut in the middle. What a run with stimuli did after each of them
 * (`phases`) is short by construction, a fixed number of accesses and of written values a stretch, and is kept.
 */
export function boundedTrace<T extends Pick<TraceReport, "events" | "unnamed"> & Partial<Pick<TraceReport, "sources" | "stuck" | "assumedWaits" | "phases">>>(report: T, limit = ANSWER_CHARS): T & { eventsKept: number; eventsListed: number } {
  const build = (n: number) => {
    const events = report.events.slice(0, n);
    const named = new Set<number>([...events.map((e) => e.pc), ...report.unnamed.map((u) => u.pc), ...(report.stuck ? [report.stuck.pc] : []), ...(report.assumedWaits ?? []).map((w) => w.pc), ...(report.phases ?? []).flatMap((p) => [...p.events.map((e) => e.pc), ...Object.values(p.writes).flat().map((w) => w.pc)])]);
    const sources = report.sources ? Object.fromEntries(Object.entries(report.sources).filter(([pc]) => named.has(Number(pc)))) : undefined;
    return { ...report, events, ...(sources ? { sources } : {}), eventsKept: report.events.length, eventsListed: events.length };
  };
  const first = build(ANSWER_EVENTS);
  return JSON.stringify(first).length <= limit ? first : build(0);
}

// ── Judging a trace against the chip's own description ──────────────────────────────────────────────────────

/** A peripheral's clock gate: the bit of the clock controller that must be set before the peripheral is used. */
export interface TraceGate { peripheral: string; register: string; mask: number; field: string; /** Set after reset: nothing to enable. */ on: boolean }

export interface TraceJudgement {
  /** What the firmware does that the chip's description contradicts. Each is certain from the run itself. */
  findings: string[];
  /** What the run could not decide, and why: never a pass and never a failure. */
  notDecided: string[];
}

/**
 * The source line of each program address, from the image's debug information. Paths are given from the
 * project's folder. An image built without debug information gives none, and addresses are then shown as numbers.
 * @param builtAs where the image was built, when `firmware` is a copy of it somewhere else
 */
export async function sourceLines(firmware: string, tools: TraceTools, pcs: number[], builtAs = firmware): Promise<Record<number, string>> {
  const unique = [...new Set(pcs)].slice(0, 400);
  if (!unique.length) return {};
  const r = await tools.run("arm-none-eabi-addr2line", ["-e", firmware, "-f", "-p", ...unique.map((p) => hex(p))], { timeoutMs: 30_000 });
  if (r.spawnError || r.exitCode !== 0) return {};
  // Paths are given from the folder the image was built in, also when it is read from a copy elsewhere.
  const root = `${path.dirname(path.resolve(builtAs))}${path.sep}`;
  const out: Record<number, string> = {};
  r.output.trim().split("\n").forEach((line, i) => {
    // "main at /path/src/main.c:12" or "?? at ??:0"
    const m = /^(\S+) at (.+?):(\d+)/.exec(line.trim());
    if (!m || m[2] === "??" || m[3] === "0" || unique[i] === undefined) return;
    const file = path.resolve(m[2]!);
    out[unique[i]!] = `${file.startsWith(root) ? file.slice(root.length) : path.basename(file)}:${m[3]}${m[1] !== "??" ? ` (${m[1]})` : ""}`;
  });
  return out;
}

/**
 * What a trace shows to be wrong, by the SVD alone:
 * - a peripheral's registers accessed before its clock gate was opened (the access does nothing on the chip);
 * - an access inside a peripheral's range where the SVD names no register;
 * - a write to a register every field of which is read-only;
 * - a device interrupt enabled in the interrupt controller while its vector is still the default handler (for a
 *   Zephyr image: while its entry in the image's table of handlers is still z_irq_spurious; see interruptHandlers).
 * `events` must be the complete list for the order checks to hold: a truncated trace is said to be so.
 */
export function judgeTrace(report: TraceReport, registers: TraceRegister[], gates: TraceGate[], irqNames: Record<number, string> = {}, defaulted: number[] = []): TraceJudgement {
  const findings: string[] = [];
  const notDecided: string[] = [];
  // Where in the source, when the image says; the address otherwise.
  const at = (pc: number) => (report.sources?.[pc] ? `at ${report.sources[pc]}` : `at ${hex(pc)}`);
  if (!report.ran) return { findings, notDecided: [`The firmware's register accesses were not traced: ${report.reason ?? "no reason given"}.`] };
  const byName = new Map(registers.map((r) => [`${r.peripheral}.${r.register}`, r]));

  // Clock before use. The gate's own register is the controller's, which needs no gate.
  const open = new Set(gates.filter((g) => g.on).map((g) => g.peripheral));
  const gateOf = new Map(gates.map((g) => [g.peripheral, g]));
  const early = new Set<string>();
  for (const e of report.events) {
    if (!e.name) continue;
    if (e.op === "write") for (const g of gates) if (g.register === e.name && (e.value & g.mask) !== 0) open.add(g.peripheral);
    const peripheral = e.name.slice(0, e.name.indexOf("."));
    const gate = gateOf.get(peripheral);
    if (gate && !open.has(peripheral) && !early.has(peripheral)) {
      early.add(peripheral);
      findings.push(`${e.name} is ${e.op === "read" ? "read" : "written"} ${at(e.pc)} before the clock of ${peripheral} is enabled (${gate.register}.${gate.field} is not yet set): on the chip a peripheral without its clock ignores the access.`);
    }
  }
  if (report.truncated) notDecided.push("The trace was cut short (the firmware made more register accesses than are kept, as a loop that polls a register does): what it did after that point was not checked.");

  // The processor's own system registers (debug, trace, the system control block beyond the NVIC) are often left out
  // of a chip's SVD: an access there is not a finding, only something the trace did not check.
  const isSystem = (a: number) => a >= 0xE000_0000 && a < 0xE010_0000;
  for (const u of report.unnamed.filter((x) => !isSystem(x.address)).slice(0, 10)) findings.push(`The firmware ${u.op === "read" ? "reads" : "writes"} ${hex(u.address)} ${at(u.pc)}, where the chip's SVD names no register.`);
  const system = report.unnamed.filter((x) => isSystem(x.address));
  if (system.length) notDecided.push(`The firmware also uses the processor's own system registers, which the chip's SVD does not describe, so they were not checked: ${[...new Set(system.map((u) => `${hex(u.address)} ${at(u.pc)}`))].slice(0, 4).join("; ")}.`);

  // Bits outside every field, changed by a write; and writes to a register that can only be read.
  const current = new Map<string, number>();
  const told = new Set<string>();
  for (const e of report.events) {
    const reg = e.name ? byName.get(e.name) : undefined;
    if (!reg || e.op !== "write" || e.assumed || e.bits !== 32 || !reg.fields.length || told.has(e.name!)) continue;
    const placed = reg.fields.filter((f) => f.offset !== undefined && f.width > 0);
    if (placed.length !== reg.fields.length) continue;
    const mask = placed.reduce((m, f) => (m | (f.width >= 32 ? 0xFFFF_FFFF : (((1 << f.width) - 1) << f.offset!))) >>> 0, 0);
    const before = current.get(e.name!) ?? reg.reset;
    const stray = ((e.value ^ before) & ~mask) >>> 0;
    // Not a finding: a status register cleared by writing the complement of one flag (the usual way, where a
    // written 1 changes nothing) has exactly this shape, and an SVD seldom says which registers work that way.
    if (stray) { told.add(e.name!); notDecided.push(`${e.name} is written ${hex(e.value)} ${at(e.pc)}, with bits set that the SVD gives to no field of that register (${hex(stray)}). That is right for a register whose bits are cleared by writing 0 and ignore a written 1, and wrong for any other; the SVD does not say which this is.`); }
    else if (placed.every((f) => f.access === "read-only")) { told.add(e.name!); findings.push(`${e.name} is written ${at(e.pc)}, but the SVD describes every field of that register as read-only.`); }
    current.set(e.name!, e.value);
  }

  const irq = (n: number) => `Interrupt ${n}${irqNames[n] ? ` (${irqNames[n]})` : ""}`;
  for (const n of defaulted) findings.push(report.zephyrIrqTable
    ? `${irq(n)} is enabled in the interrupt controller, but no handler is connected to it: it still goes to Zephyr's handler for unconnected interrupts (z_irq_spurious), so the first such interrupt stops the firmware with a fatal error.`
    : `${irq(n)} is enabled in the interrupt controller, but its entry in the vector table is still the default handler: the first such interrupt stops the firmware.`);
  for (const u of report.irqsUnjudged ?? []) notDecided.push(`${irq(u.irq)} is enabled in the interrupt controller. Whether a handler is connected to it was not decided: ${u.reason}.`);

  if (report.stuck) notDecided.push(`The firmware waits on ${report.stuck.name} (${report.stuck.reads} reads ${at(report.stuck.pc)}, always ${hex(report.stuck.value)}) for something hardware would change. No hardware is modelled, so the run could not go past that wait: what the firmware does after it was not traced.`);
  if (report.assumedSelfClearing?.length) notDecided.push(`The firmware waited on ${report.assumedSelfClearing.join(", ")} after setting ${report.assumedSelfClearing.length === 1 ? "it" : "them"}: taken to be ${report.assumedSelfClearing.length === 1 ? "a bit" : "bits"} that hardware clears when the action is done, so the trace could go on. That the hardware does so is an assumption of this run, not something it shows.`);
  if (report.assumedWaits?.length) notDecided.push(`The firmware waited ${report.assumedWaits.map((w) => `on ${w.name} ${at(w.pc)}`).join(", ")} for something hardware would change. No hardware is modelled, so ${report.assumedWaits.length === 1 ? "that wait was" : "those waits were"} taken to end, and the trace went on to what the firmware does next. That the hardware ends ${report.assumedWaits.length === 1 ? "it" : "them"} is an assumption of this run, not something it showed.`);
  if (report.presetReady.length) notDecided.push(`${report.presetReady.length} status bits the SVD describes as "ready" flags were preset to ready, so that waits for them end. Whether the hardware really becomes ready is not shown by this run.`);
  // A register the image only reads has, in this run, the reset value the SVD gives. Where the SVD does not describe
  // the register in full, that value is the less to be relied on, and so is what the firmware made of it.
  for (const r of (report.readAtReset ?? []).slice(0, 4)) {
    notDecided.push(`${r.name} is read ${at(r.pc)} and never written by the image, so what the image read there (${hex(r.value)}) is the reset value the chip's SVD gives, and the SVD does not describe that register in full (${r.undescribed === 0xFFFF_FFFF ? "it names no field of it" : `it names no field at bits ${hex(r.undescribed)}`}). If the chip resets it to another value, what the firmware works out from that read may differ on hardware${r.next.length ? `: right after it, the image wrote ${r.next.join(", ")}` : ""}.`);
  }
  return { findings, notDecided };
}

/**
 * Registers the image read and never wrote, and which the SVD does not describe in full: it names no field at
 * some of their bits, or none at all. Such a register holds, all through the run, the reset value the SVD gives
 * it; the firmware reads it to decide something (which voltage range the regulator is in, which options are
 * set), and where the chip resets to another value, in bits the SVD says nothing of, it decides otherwise on
 * hardware. This is not a fault of the firmware and never a finding: it marks what the run shows as less certain.
 *
 * Left out: registers of the processor core, which the emulator models; registers that can only be read (status
 * that hardware sets, which no trace shows); registers a wait was looked into at, or with a bit preset as ready
 * (each of those is named as an assumption already); and registers whose reset value is from the reference manual.
 * `next` names what the image wrote right after such a read: the first register written within a few accesses.
 */
export function readsAtReset(report: Pick<TraceReport, "events" | "written"> & Partial<Pick<TraceReport, "assumedWaits" | "assumedSelfClearing" | "presetReady" | "stuck">>, registers: TraceRegister[]): NonNullable<TraceReport["readAtReset"]> {
  const byName = new Map(registers.map((r) => [`${r.peripheral}.${r.register}`, r]));
  const named = (list: string[] | undefined) => (list ?? []).map((n) => n.split(".").slice(0, 2).join("."));
  const assumed = new Set([...(report.assumedWaits ?? []).map((w) => w.name), ...named(report.assumedSelfClearing), ...named(report.presetReady), ...(report.stuck ? [report.stuck.name] : [])]);
  const out = new Map<string, NonNullable<TraceReport["readAtReset"]>[number]>();
  report.events.forEach((e, i) => {
    if (e.op !== "read" || !e.name || e.name in report.written || assumed.has(e.name)) return;
    const reg = byName.get(e.name);
    if (!reg || reg.corrected || reg.address < 0x4000_0000 || reg.address >= 0x6000_0000) return;
    const placed = reg.fields.filter((f) => f.offset !== undefined && f.width > 0);
    if (placed.length && placed.every((f) => f.access === "read-only")) return;
    const undescribed = ~namedBits(placed) >>> 0;
    if (!undescribed) return;
    let entry = out.get(e.name);
    if (!entry) { if (out.size >= 8) return; entry = { name: e.name, value: e.value >>> 0, pc: e.pc, undescribed, next: [] }; out.set(e.name, entry); }
    // What the image wrote right after: the first write among the next few accesses (reads of other registers may come between).
    const next = report.events.slice(i + 1, i + 1 + NEXT_WRITE_WITHIN).find((x) => x.op === "write" && x.name && !x.assumed);
    if (next?.name && !entry.next.includes(next.name) && entry.next.length < 4) entry.next.push(next.name);
  });
  return [...out.values()];
}
/** How many accesses after a read a write may come and still be called "right after" it. */
const NEXT_WRITE_WITHIN = 6;

/**
 * What the firmware left in each register it wrote, field by field, as one line per register at the source
 * line of its last write: "src/adc.c:41 ADC1->CFGR: the built image writes 0x00000540 here ...: EXTSEL = 21, ...".
 * A field is listed when the register then holds it different from its reset value, with the SVD's own words for
 * the value where it has any. These are facts about the run, for a reviewer to set beside the design.
 *
 * Only what the image can set is listed as set by it. A field the SVD says can only be read, and a status bit the
 * tracer preset as ready, come back in a value the image read and wrote again: they are named apart, as left out.
 * A register is said to be at its reset value only when the whole of it is: one that differs in a field of all 32
 * bits, or in bits the SVD names no field at, says so. A register written right after the image read one the SVD
 * does not describe in full (see readsAtReset) is marked as one that may differ on hardware. When more registers
 * were written than `limit`, the last row says how many are not listed.
 */
export function settingRows(report: TraceReport, registers: TraceRegister[], limit = 60): string[] {
  const byName = new Map(registers.map((r) => [`${r.peripheral}.${r.register}`, r]));
  const last = new Map<string, TraceEvent>();
  for (const e of report.events) if (e.op === "write" && e.name && !e.assumed) last.set(e.name, e);
  const preset = new Set(report.presetReady);
  const doubt = new Map<string, string>();
  for (const r of report.readAtReset ?? []) for (const n of r.next) if (!doubt.has(n)) doubt.set(n, r.name);
  const rows: string[] = [];
  let unlisted = 0;
  for (const [name, e] of last) {
    const reg = byName.get(name);
    const place = /^(\S+:\d+)/.exec(report.sources?.[e.pc] ?? "")?.[1];
    if (!reg || !place) continue;
    if (rows.length >= limit) { unlisted++; continue; }
    // What the register holds after that write: the write itself, or more where it was narrower than the register.
    const w = report.written[name];
    const held = (w ? (w.final ?? w.last) : e.value) >>> 0;
    const set: string[] = [];
    const cannot: string[] = [];
    for (const f of reg.fields) {
      const bits = fieldBits(f);
      if (!bits) continue;
      const value = ((held & bits) >>> f.offset!) >>> 0, reset = ((reg.reset & bits) >>> f.offset!) >>> 0;
      if (value === reset) continue;
      if (f.access === "read-only" || preset.has(`${name}.${f.name}`)) { cannot.push(f.name); continue; }
      const meaning = (f.values?.find((v) => v.value === value)?.description ?? ""); // already plain words: parseSvd decodes escapes
      set.push(`${f.name} = ${value}${meaning ? ` (${meaning.slice(0, 80)})` : ""}`);
    }
    // Bits that differ from reset where the SVD names no field.
    const stray = ((held ^ reg.reset) & ~namedBits(reg.fields)) >>> 0;
    const what = set.length ? `: ${set.slice(0, 14).join(", ")}${set.length > 14 ? `, and ${set.length - 14} more fields` : ""}`
      : held === reg.reset >>> 0 ? (reg.fields.length ? " (every field at its reset value)" : " (its reset value)")
      : stray ? ` (not its reset value, ${hex(reg.reset)}: it differs in bits the SVD names no field at, ${hex(stray)})`
      : " (no field the image can set differs from its reset value)";
    const [peripheral, register] = [name.slice(0, name.indexOf(".")), name.slice(name.indexOf(".") + 1)];
    rows.push(`${place} ${peripheral}->${register}: the built image writes ${hex(e.value)} here, its last write to this register${held !== e.value >>> 0 ? ` (which then holds ${hex(held)})` : ""}${doubt.has(name) ? ` (may differ on hardware: written right after the image read ${doubt.get(name)}, which it never writes and the SVD does not describe in full)` : ""}${what}${cannot.length ? `; not set by the image, so not listed: ${cannot.slice(0, 8).join(", ")}${cannot.length > 8 ? ", ..." : ""} (status the image can only read, or a bit the tracer preset as ready)` : ""}`);
  }
  if (unlisted) rows.push(`${unlisted} more register${unlisted === 1 ? "" : "s"} the image wrote ${unlisted === 1 ? "is" : "are"} not listed here: the trace's report has every one under \`written\` and \`fields\`.`);
  return rows;
}

/** How many rows of settings a short answer lists, and how long each may be. */
const ANSWER_ROWS = 40;
const ROW_CHARS = 320;
const AT_RESET = / \((?:every field at its reset value|its reset value)\)/;

/**
 * The rows of settingRows as the text of a short answer: at most `limit` of them, each cut to a length. When rows
 * are left out, the text says how many and where they are: in the evidence the trace was recorded as, or, where it
 * was not recorded, how to get them. Rows that only say a register was written with its reset value are left out
 * first, so that what the image changed is what is kept; the rest are cut from the end.
 * @param evidence the id of the evidence that holds the whole report, where the trace was recorded
 */
export function settingsText(rows: string[], evidence?: string, limit = ANSWER_ROWS): string {
  if (!rows.length) return "";
  let kept = rows;
  let atReset = 0;
  if (kept.length > limit) {
    // From the end: the first rows are the clock and the pins everything else needs.
    const drop = new Set<number>();
    for (let i = kept.length - 1; i >= 0 && kept.length - drop.size > limit; i--) if (AT_RESET.test(kept[i]!)) drop.add(i);
    atReset = drop.size;
    kept = kept.filter((_, i) => !drop.has(i));
  }
  const left = rows.length - Math.min(kept.length, limit);
  const where = evidence
    ? `the whole list is in evidence ${evidence}, under \`settings\``
    : "to get the whole list, run the trace again with `keep` (it is then recorded as evidence), or name the fields wanted in `report`";
  const note = left ? `(${left} more register${left === 1 ? " is" : "s are"} not listed here${atReset ? `, ${atReset === left ? (left === 1 ? "written with its reset value" : "all written with their reset values") : `${atReset} of them written with their reset values`}` : ""}: ${where}.)` : "";
  return [`What the image set, last write to each register:`, ...kept.slice(0, limit).map((x) => (x.length > ROW_CHARS ? `${x.slice(0, ROW_CHARS)}...` : x)), ...(note ? [note] : [])].join("\n");
}

/**
 * The source lines the traced run wrote each register from ("src/x.c:41"), by register name. A reader needs them
 * to know what the run did not show: a write the source makes at a line that is not here was not reached.
 */
export function writeLines(report: Pick<TraceReport, "events" | "sources">, perRegister = 12): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const e of report.events) {
    if (e.op !== "write" || !e.name || e.assumed) continue;
    const place = /^(\S+:\d+)/.exec(report.sources?.[e.pc] ?? "")?.[1];
    if (!place) continue;
    const list = (out[e.name] ??= []);
    if (!list.includes(place) && list.length < perRegister) list.push(place);
  }
  return out;
}

/**
 * The routines that hand one byte to the console's transmitter: the board packages' own (uart_putc, packs.ts), and
 * for a Zephyr image its serial driver's poll_out, by which the console prints (uart_stm32_poll_out and the like).
 * A driver that writes the byte through a vendor's inlined helper has the write at the helper's line: for the
 * STM32 drivers that is LL_USART_TransmitData8 or LL_LPUART_TransmitData8, which write the data register (DR, TDR).
 */
const CONSOLE_PUT = /\((?:uart_putc|\w*poll_out\w*|LL_(?:LP)?US?ART_TransmitData[89])\)$/;
/**
 * Failing that: a write made anywhere in a serial driver to a register named as a transmitter's data register. The
 * emulator does not always log a write at the instruction that made it (with a hook set on a register of the same
 * peripheral it may log the instruction of the read before), so a byte written in poll_out can be logged at the
 * line of the status check beside it.
 */
const SERIAL_ROUTINE = /\((?:\w*uart\w*|LL_(?:LP)?US?ART_\w+)\)$/i;
const TRANSMIT_DATA = /^(?:LP)?US?ART\d*\.(?:TDR|DR|TXDR|TXDATA|THR)$/;
const CONSOLE_CHARS = 2000;

/**
 * What the firmware printed, as far as a trace shows it: the bytes it wrote to the transmitter's data register, in
 * order. No UART is modelled, so nothing was sent anywhere; but a byte written there is a byte the firmware printed.
 * The data register is found from the image itself: of the registers its console routine writes, the one given the
 * most different values (a routine may also write a flag before each byte). Every write the firmware made to that
 * register is then a byte, wherever the emulator logged it. Undefined when the routine wrote nothing in the traced
 * run, or the trace has no source lines.
 */
export function consoleText(report: Pick<TraceReport, "events" | "sources">): string | undefined {
  const writes = report.events.filter((e) => e.op === "write" && e.name && !e.assumed);
  const made = (e: TraceEvent, routine: RegExp) => routine.test(report.sources?.[e.pc] ?? "");
  let put = writes.filter((e) => made(e, CONSOLE_PUT));
  if (!put.length) put = writes.filter((e) => TRANSMIT_DATA.test(e.name!) && made(e, SERIAL_ROUTINE));
  if (!put.length) return undefined;
  const distinct = new Map<string, Set<number>>();
  for (const e of put) (distinct.get(e.name!) ?? distinct.set(e.name!, new Set()).get(e.name!)!).add(e.value);
  const data = [...distinct].sort((a, b) => b[1].size - a[1].size)[0]![0];
  let text = "";
  for (const e of writes) {
    if (e.name !== data) continue;
    text += String.fromCharCode(e.value & 0xFF).repeat(Math.min(e.times ?? 1, 80));
    if (text.length >= CONSOLE_CHARS) break;
  }
  return text.replace(/\r\n?/g, "\n").slice(0, CONSOLE_CHARS);
}

/** A symbol of the image, as `readelf -sW` lists it. */
export interface ImageSymbol { name: string; value: number; size: number; type: string }

/** The symbols an image defines, from `readelf -sW` output. */
export function imageSymbols(text: string): ImageSymbol[] {
  const out: ImageSymbol[] = [];
  for (const m of text.matchAll(/^\s*\d+:\s+([0-9a-f]+)\s+(0x[0-9a-f]+|\d+)\s+(\w+)\s+\w+\s+\w+\s+(\w+)\s+(\S+)\s*$/gim)) {
    if (m[4] !== "UND") out.push({ name: m[5]!, value: Number.parseInt(m[1]!, 16) >>> 0, size: Number(m[2]), type: m[3]! });
  }
  return out;
}

/**
 * Where the bytes an image keeps at `address` are in its flat binary (objcopy -O binary: from its lowest stored
 * address on), and whether they are copied to where they run (into RAM, where the program may change them).
 */
function flatPlace(programHeaders: string, address: number, length: number): { offset: number; copied: boolean } | undefined {
  const stored = loadSegments(programHeaders).filter((l) => l.filesz > 0);
  if (!stored.length) return undefined;
  const base = Math.min(...stored.map((l) => l.paddr));
  const seg = stored.find((l) => address >= l.vaddr && address + length <= l.vaddr + l.filesz);
  return seg ? { offset: seg.paddr + (address - seg.vaddr) - base, copied: seg.vaddr !== seg.paddr } : undefined;
}

/**
 * A register field's name as a trace's report keys it, "PERIPHERAL.REGISTER.FIELD" in capitals, from the ways a
 * caller may write it: "GPIOA->MODER.MODE5", "gpioa.moder.mode5", with spaces. An interrupt asked about ("IRQ
 * EXTI15_10", "irq 40") keeps that form, with one space. The report keys a field asked about by this spelling of
 * the name asked, also where the chip's description spells the field another way (MODER5 for MODE5).
 */
export function canonicalField(name: string): string {
  const irq = /^\s*IRQ\s+(\S+)\s*$/i.exec(name);
  return irq ? `IRQ ${irq[1]}` : name.replace(/\s+/g, "").replace(/->/g, ".").toUpperCase();
}

/** How many findings a short answer lists, and how long each may be. */
const LEAN_FINDINGS = 12;
const LEAN_CHARS = 400;

/**
 * A run's stimuli, what the firmware's writes gave each field asked about before the first and after each, and
 * the findings, as short text for an answer that cannot carry the whole report. Empty when there is none of these.
 * @param asked the fields asked about, in any spelling canonicalField reads; interrupts in the list are passed over
 */
export function leanStimulated(report: Partial<Pick<TraceJudgement, "findings">> & { stimulated?: Stimulated }, asked: string[]): string {
  const out: string[] = [];
  const s = report.stimulated;
  if (s) {
    out.push(`Stimuli, each written into its register by the tracer itself, not by a pin (an interrupt the input would raise does not fire, and no timing is modelled${s.instructionsPerMs ? `: ${s.instructionsPerMs} instructions were counted as 1 ms` : ""}):`);
    s.steps.forEach((st, i) => out.push(`${i + 1}. ${st.field} = ${st.value}: ${st.applied
      ? `written${st.changed === false ? ", but the field already held that value, so there was nothing to answer" : ""}; the firmware read its register ${st.reads} time${st.reads === 1 ? "" : "s"} in the ${st.ms} ms after it${st.readsBefore !== undefined ? ` and ${st.readsBefore} in the stretch before` : ""}.`
      : `not written: ${st.reason ?? "no reason given"}.`}`));
    const stretch = (n: number) => (n === 0 ? "before the first stimulus" : `after stimulus ${n}`);
    const fields = [...new Set(asked.filter((a) => !/^\s*IRQ\s/i.test(a)).map(canonicalField))];
    // A run given no stimulus (one could not be placed, or the image was not run) keeps no stretches: an empty one
    // would read as "not written" for a field the firmware did write. A run cut short before its first keeps one.
    const split = s.cut || s.steps.some((st) => st.applied);
    if (fields.length && !split) out.push("No stimulus was made, so the firmware's writes are not split into stretches before and after one.");
    if (fields.length && split) out.push("What the firmware's own writes gave each field asked about (value, how often, where first):");
    for (const f of split ? fields.slice(0, 30) : []) {
      const w = s.writes[f];
      if (!w) { out.push(`${f}: not a field of the chip's description, so not followed.`); continue; }
      const parts = w.stretches.map((st, n) => `${stretch(n)}: ${st.values.length ? st.values.slice(0, 6).map((v) => `${v.value} (${v.times}x${v.at ? ` at ${v.at}` : ""})`).join(", ") : "not written"}${st.more || st.values.length > 6 ? ", and other values" : ""}`);
      out.push(`${f}${w.kind ? ` (${w.kind})` : ""}: ${parts.join("; ")}.`);
    }
    if (s.cut) out.push("The run's log was cut short: what is shown of the last stretch is only its beginning.");
  }
  const findings = report.findings ?? [];
  if (findings.length) out.push(`Findings, certain from the run:\n${findings.slice(0, LEAN_FINDINGS).map((f) => `- ${f.length > LEAN_CHARS ? `${f.slice(0, LEAN_CHARS)}…` : f}`).join("\n")}${findings.length > LEAN_FINDINGS ? `\n(and ${findings.length - LEAN_FINDINGS} more)` : ""}`);
  return out.join("\n");
}

/**
 * Which enabled device interrupts still have no handler, as far as the image shows.
 *
 * Most images point an interrupt's vector at its handler, and every interrupt nobody handles at one default routine:
 * see defaultedInterrupts. A Zephyr image does not: every device vector leads to one routine (_isr_wrapper), which
 * calls the handler its table lists for the interrupt (_sw_isr_table: an argument and a handler per interrupt), and
 * an interrupt nothing was connected to is listed with z_irq_spurious, which stops the firmware with a fatal error.
 * Its shared vector is therefore no default handler, and each interrupt is judged from its entry in that table.
 * What cannot be read from the image is reported as not judged, never as a fault.
 * @param image the firmware as a flat binary, starting with its vector table
 * @param elf the image's symbols and program headers (`readelf -lW`); without them only the vectors are looked at
 */
export function interruptHandlers(image: Uint8Array, enabled: number[], elf?: { symbols: ImageSymbol[]; programHeaders: string }): { defaulted: number[]; unjudged?: { irq: number; reason: string }[]; zephyr?: true } {
  const find = (...names: string[]) => elf?.symbols.find((s) => names.includes(s.name));
  const wrapper = find("_isr_wrapper"), table = find("_sw_isr_table");
  if (!elf || (!wrapper && !table)) return { defaulted: defaultedInterrupts(image, enabled) };
  const view = new DataView(image.buffer, image.byteOffset, image.byteLength);
  const word = (offset: number) => (offset >= 0 && offset + 4 <= view.byteLength ? view.getUint32(offset, true) : undefined);
  // Code addresses carry the Thumb bit: compared without it.
  const code = (a: number) => (a & ~1) >>> 0;
  // The device vectors: Zephyr's own table of them where the image names it, else after the 16 of the core.
  const vectors = find("_irq_vector_table");
  const vectorsAt = vectors && vectors.size >= 4 ? flatPlace(elf.programHeaders, vectors.value, vectors.size) : undefined;
  const vector = (irq: number) => (vectorsAt ? (irq * 4 < vectors!.size ? word(vectorsAt.offset + irq * 4) : undefined) : word((16 + irq) * 4));
  const spurious = find("z_irq_spurious", "_irq_spurious");
  // The table as the image stores it. Every handler in it must be a routine of the image: anything else means it
  // was not found where it was looked for, and nothing is concluded from it.
  let handlers: number[] | undefined;
  let why = "the image's table of interrupt handlers (_sw_isr_table) could not be read";
  const place = table && table.size >= 8 ? flatPlace(elf.programHeaders, table.value, table.size) : undefined;
  if (!table) why = "the image routes its interrupts through _isr_wrapper but has no _sw_isr_table to read the handler from";
  else if (place && place.offset + table.size <= view.byteLength) {
    // Routines only: a file's or a section's symbol is at 0, which a table read in the wrong place may well hold.
    const routines = new Set(elf.symbols.filter((s) => (s.type === "FUNC" || s.type === "NOTYPE") && s.value !== 0).map((s) => code(s.value)));
    const list = Array.from({ length: Math.floor(table.size / 8) }, (_, i) => code(view.getUint32(place.offset + i * 8 + 4, true)));
    if (list.every((h) => routines.has(h))) handlers = list;
  }
  // A table the image copies into RAM, or an image that can connect handlers while it runs, may hold another
  // handler by the time the interrupt comes: what it starts with is then no verdict.
  const changes = find("arch_irq_connect_dynamic", "z_isr_install")
    ? "this image can connect handlers while it runs (dynamic interrupts)"
    : place?.copied ? "the image copies that table into RAM at start-up, where the program can change it" : undefined;
  const defaulted: number[] = [];
  const unjudged: { irq: number; reason: string }[] = [];
  for (const irq of enabled) {
    const v = vector(irq);
    if (v === undefined) { unjudged.push({ irq, reason: "its vector is outside the image's vector table" }); continue; }
    if (v === 0 || (spurious && code(v) === code(spurious.value))) { defaulted.push(irq); continue; }
    // A vector of its own (a direct interrupt): its handler is that routine.
    if (!wrapper || code(v) !== code(wrapper.value)) continue;
    const h = handlers?.[irq];
    if (!handlers) unjudged.push({ irq, reason: why });
    else if (h === undefined) unjudged.push({ irq, reason: "the image's table of interrupt handlers (_sw_isr_table) has no entry for it" });
    else if (!spurious) unjudged.push({ irq, reason: "the image has no z_irq_spurious to tell an unconnected entry of _sw_isr_table by" });
    else if (h !== code(spurious.value)) continue;
    else if (changes) unjudged.push({ irq, reason: `its entry in _sw_isr_table is z_irq_spurious as the image starts, and ${changes}, which the trace does not show` });
    else defaulted.push(irq);
  }
  return { defaulted, ...(unjudged.length ? { unjudged } : {}), zephyr: true };
}

/**
 * Device interrupts whose vector is the default handler, among those enabled. The default handler is the address
 * most device vectors share (a start-up file points every interrupt nobody handles at one routine). Not for a
 * Zephyr image, whose vectors all share one routine that is no default handler: see interruptHandlers.
 * @param image the firmware as a flat binary, starting with its vector table
 */
export function defaultedInterrupts(image: Uint8Array, enabled: number[]): number[] {
  const view = new DataView(image.buffer, image.byteOffset, image.byteLength);
  const vector = (irq: number) => { const o = (16 + irq) * 4; return o + 4 <= view.byteLength ? view.getUint32(o, true) : undefined; };
  const counts = new Map<number, number>();
  for (let i = 0; i < 240; i++) { const v = vector(i); if (v === undefined) break; if (v) counts.set(v, (counts.get(v) ?? 0) + 1); }
  const [common, n] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [undefined, 0];
  // No shared routine (every interrupt has its own): nothing can be called the default.
  if (common === undefined || n < 4) return [];
  return enabled.filter((irq) => { const v = vector(irq); return v === undefined || v === 0 || v === common; });
}
