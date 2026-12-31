import { execFile } from "node:child_process";
import { consoleText, judgeTrace, registerMap, settingRows, traceFirmware, writeLines, type TraceGate, type TraceJudgement, type TraceReport } from "./trace.js";
import { selectionFields, traceFields, undescribedSelections, type TraceFields } from "./tracefields.js";
import { resolveStimuli, stimulated, type Stimulated, type StimulusAsked } from "./tracestimulus.js";
import { existsSync } from "node:fs";
import { mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { askFirst } from "./agree.js";
import { privateDir, readRegular, within, writeWhole } from "./safefs.js";
import { cleanOutput } from "./clean.js";
import { zephyrRoot } from "./build.js";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { vendorMeanings, waitsFor, type FieldValue, type VendorDelay, type VendorMeanings } from "./vendor.js";
import { boardFileSources, combineBoardFacts, locateBoardSupport, matchBoardFile, NO_BOARD_SUPPORT, type BoardFileSource } from "./board.js";
import { ipFilesOf, parsePrescalerLimits, type ClockLimit } from "./clocklimits.js";

/**
 * Device facts: what a chip really has, from the vendors' own machine-readable data, so that
 * requirements, designs and code can be checked against it instead of against a model's memory.
 *
 *   Peripherals, registers and bit fields  from the chip's SVD file. SVD is part of Arm's
 *                                          CMSIS-Pack standard: every Cortex-M vendor ships one
 *                                          per device in its Device Family Pack, so this works for
 *                                          any vendor whose pack can be found.
 *   Pins and the signals each pin carries  from the vendor's pin data where it publishes it
 *                                          (ST: STM32_open_pin_data). SVD does not describe pins,
 *                                          so a vendor without pin data gets peripheral checks only.
 *
 * Where a pack comes from, tried in order:
 *   1. packs already installed on this machine (CMSIS_PACK_ROOT, ~/.cache/arm/packs, extra roots);
 *   2. the chip maker's module in the Zephyr workspace, where it ships the SVD (Nordic, Raspberry Pi): no network needed;
 *   3. the pack's source on GitHub (Open-CMSIS-Pack), for vendors that publish it there;
 *   4. Arm's public pack index (keil.com/pack/index.pidx): the pack is downloaded once.
 * Everything fetched is cached under the bench's data directory, so each family is fetched once. What is fetched is
 * someone else's file: it comes over https only, within a size limit, is read as data (never run), and the names in
 * it are used as file names or addresses only after they are checked to be plain names.
 */

export interface DeviceFacts {
  /**
   * Set when Deployable has no description of this chip's registers: the line to pass on, before anything else. It
   * begins "NOT SUPPORTED BY DEPLOYABLE" where no source has the chip, and "... ON THIS MACHINE YET" where a source
   * could not be reached.
   */
  notSupported?: string;
  /** The part number asked about, e.g. STM32G431RB. */
  part: string;
  /** The device as the pack names it, e.g. STM32G431RBTx. */
  device?: string;
  vendor?: string;
  /** Peripheral instances, e.g. ADC1, FDCAN1, TIM2. */
  peripherals: string[];
  /** Pin name -> the signals it can carry, e.g. PA11 -> [FDCAN1_RX, USART1_CTS, …]. */
  pins?: Record<string, string[]>;
  /** Pin -> signal -> alternate-function number, from the vendor's GPIO data (ST: GPIO_AFn), where the chip selects signals that way. */
  af?: Record<string, Record<string, number>>;
  /** Widths in bits of the value registers whose range decides a configuration: "TIM6.ARR" -> 16, "TIM2.ARR" -> 32, "USART1.BRR" -> 16. */
  widths?: Record<string, number>;
  /** Peripheral -> the clock-controller bit that enables its clock, from the SVD: "DAC1" -> "AHB2ENR.DAC1EN". */
  enables?: Record<string, string>;
  /** Peripheral -> the clock selector that resets to "no clock", and the SVD's words for that: "ADC1" -> "CCIPR.ADC12SEL|No clock selected". */
  clockSelects?: Record<string, string>;
  /** Peripherals the SVD describes as doing computation in hardware: "CORDIC: CORDIC Co-processor". */
  accelerators?: string[];
  /** The vendor's series name for the part, from its CMSIS pack description or the SVD's <series>: "STM32G4", "nRF51". Absent when unknown. */
  family?: string;
  /** The processor core, from the SVD's <cpu> block and the device's <width>: its name as the SVD writes it ("CM4"), its floating-point unit, its word size. */
  cpu?: { core: string; fpu: "none" | "single" | "double"; bits: number };
  /** The SVD peripheral that holds the peripheral clock enables ("RCC", "SIM", "SYSCTL"): the registers in `enables` and `clockSelects` are its. */
  clockController?: string;
  /** Peripheral -> base address as hex text, from the SVD: "TIM2" -> "0x40000000". */
  bases?: Record<string, string>;
  package?: string;
  /** The lowest and highest clock a peripheral may be given, per clock setting, from the vendor's own configuration data (see clocklimits.ts). Absent where the bench has no such data. */
  clockLimits?: ClockLimit[];
  /** Where each kind of fact came from. */
  sources: string[];
  /** What could not be found, and why: the checks that depend on it are not made. */
  missing: string[];
}

export interface PeripheralRegisters {
  peripheral: string;
  base?: string;
  description?: string;
  registers: { name: string; description?: string; fields: string[]; bits?: number; fieldInfo?: FieldInfo[]; reset?: number; /** Where the register is, from its peripheral's base address, in bytes. */ offset?: number }[];
  /** The peripheral's interrupts and their numbers (positions in the vector table). */
  interrupts?: { name: string; value: number }[];
}

/** A register field from the SVD: its width and, where the SVD names them, its allowed values. */
export interface FieldInfo {
  name: string;
  width: number;
  /** Bit position in the register. */
  offset?: number;
  values?: { value: number; description: string }[];
  /** The SVD's words for the field ("Main regulator in Range 1 normal mode"). */
  description?: string;
  /** How the field may be accessed, in the SVD's word ("read-write", "read-only", "write-only"): its own, or its register's, peripheral's or device's. */
  access?: string;
  /** The SVD says a write does something other than store the value (<modifiedWriteValues>: "oneToClear", ...). */
  writeAction?: string;
}

/**
 * Peripherals whose clock is also chosen by a selector that resets to "no clock" (the ADC of the STM32G4):
 * enabled but never given a source, such a peripheral does nothing, and a wait on its flags never ends. The
 * selector is the field named as the enable bit with SEL for EN; what its reset value selects is the SVD's wording.
 */
export function clockSelects(rcc: SvdPeripheral, enables: Record<string, string>): Record<string, string> {
  const selects: Record<string, string> = {};
  for (const [p, at] of Object.entries(enables)) {
    const stem = (at.split(".")[1] ?? "").replace(/EN$/, "");
    if (!stem) continue;
    for (const r of rcc.registers) {
      const f = r.fieldInfo?.find((x) => x.name.toUpperCase() === `${stem}SEL`.toUpperCase());
      if (!f || f.offset === undefined || r.reset === undefined || !f.values?.length) continue;
      const atReset = (r.reset >>> f.offset) & ((2 ** f.width) - 1);
      const meaning = f.values.find((v) => v.value === atReset)?.description ?? "";
      if (NO_CLOCK.test(meaning)) selects[p] = `${ownName(rcc, r.name)}.${f.name}|${meaning.slice(0, 80)}`;
    }
  }
  return selects;
}

/** A selector value that leaves the peripheral without a clock, in the SVD's words. */
const NO_CLOCK = /\bno clock\b|clock (?:is )?(?:disabled|off|gated)|not clocked/i;
/** A register's name without its peripheral's name in front ("RCC_AHB2ENR" in RCC is AHB2ENR). */
const ownName = (p: { name: string }, register: string) => (register.startsWith(`${p.name}_`) ? register.slice(p.name.length + 1) : register);

// ── SVD ──────────────────────────────────────────────────────────────────────────────────────

interface SvdPeripheral {
  name: string;
  base?: string;
  description?: string;
  derivedFrom?: string;
  registers: PeripheralRegisters["registers"];
  interrupts: { name: string; value: number }[];
}

const tag = (xml: string, name: string) => new RegExp(`<${name}>\\s*([\\s\\S]*?)\\s*</${name}>`).exec(xml)?.[1];
/** The five named escapes of XML, and numeric ones (&#60; &#x3C;), each read once: "&amp;lt;" gives "&lt;". */
const unescapeXml = (s: string) => s.replace(/&(?:#(\d{1,7})|#[xX]([0-9A-Fa-f]{1,6})|(lt|gt|amp|quot|apos));/g, (m, dec?: string, hex?: string, name?: string) => {
  if (name) return ({ lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" } as Record<string, string>)[name]!;
  const code = dec !== undefined ? Number(dec) : parseInt(hex!, 16);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
});
/**
 * An SVD's text as plain words, before anything is cut from it, so no cut falls inside an escape. Its XML escapes are
 * read, then the HTML some vendors write inside the text: ST marks subscripts and footnotes ("t<sub>DTS</sub>",
 * "gating<sup>(1)</sup>"), which read as "tDTS" and "gating(1)", and escapes some text twice ("sample &amp;amp; hold"),
 * which is the "&" the escape stands for. Without this the model was shown "t&lt;sub&gt;DTS&lt;/sub&gt;", cut mid-escape.
 */
const clean = (s?: string) => {
  if (s === undefined) return undefined;
  const html = unescapeXml(s).replace(/<\/?(?:sub|sup)\s*>/gi, "").replace(/<br\s*\/?>/gi, " ");
  // Shown to the model and the person: no escape sequences, control or hidden characters.
  return cleanOutput(unescapeXml(html)).replace(/\s+/g, " ").trim();
};

/** The <register> and <cluster> elements directly inside a piece of SVD (not those inside a cluster), with their attributes and content. */
function svdChildren(xml: string): { tag: string; attrs: string; body: string }[] {
  const out: { tag: string; attrs: string; body: string }[] = [];
  let depth = 0, start = 0, kind = "", attrs = "";
  for (const m of xml.matchAll(/<(\/?)(register|cluster)\b([^>]*?)(\/?)>/g)) {
    if (!m[1]) {
      if (m[4]) { if (!depth) out.push({ tag: m[2]!, attrs: m[3] ?? "", body: "" }); continue; }
      if (!depth++) { start = m.index! + m[0].length; kind = m[2]!; attrs = m[3] ?? ""; }
    } else if (depth && !--depth) out.push({ tag: kind, attrs, body: xml.slice(start, m.index) });
  }
  return out;
}

/** Above this many copies an SVD array is left as its template (a name with %s, which no address is given for). */
const MAX_DIM = 512;
/**
 * The most registers read for one peripheral. Arrays inside arrays multiply (five levels of 512 copies is more than
 * memory holds), and an SVD is a downloaded file: past this number the rest of the peripheral is left out. The
 * largest real peripherals have a few thousand.
 */
const MAX_REGISTERS = 20_000;

/**
 * The copies of an SVD element repeated with <dim> (an array PIN_CNF[%s], or a list CH%s_CTRL), each with its name
 * and how far it lies from the first; the element alone where it has no <dim>.
 */
function dims(head: string, name: string): { name: string; step: number }[] {
  const dim = Number(clean(tag(head, "dim")));
  if (!Number.isInteger(dim) || dim < 1 || dim > MAX_DIM || !name.includes("%s")) return [{ name, step: 0 }];
  const step = Number(clean(tag(head, "dimIncrement")) ?? 0) || 0;
  const count = [...Array(dim).keys()].map(String);
  // An array is indexed by number; a list by its <dimIndex>: "0-3", "A-D" or "A,B,C".
  let index = count;
  const text = clean(tag(head, "dimIndex"));
  if (text && !name.includes("[%s]")) {
    const range = /^(\d+)\s*-\s*(\d+)$/.exec(text) ?? /^([A-Z])\s*-\s*([A-Z])$/.exec(text);
    const list = range
      ? (/\d/.test(range[1]!) ? [...Array(Number(range[2]) - Number(range[1]) + 1).keys()].map((k) => String(Number(range[1]) + k)) : [...Array(range[2]!.charCodeAt(0) - range[1]!.charCodeAt(0) + 1).keys()].map((k) => String.fromCharCode(range[1]!.charCodeAt(0) + k)))
      : text.split(",").map((x) => x.trim());
    if (list.length === dim) index = list;
  }
  return index.map((x, i) => ({ name: name.replace("%s", x), step: i * step }));
}

/** A field's width: <bitWidth>, <bitRange>[msb:lsb] or <lsb>/<msb>; 0 where it states none. */
const widthOf = (f: string) => {
  const w = /<bitWidth>\s*(\d+)/.exec(f)?.[1];
  if (w) return Number(w);
  const r = /<bitRange>\s*\[(\d+):(\d+)\]/.exec(f);
  if (r) return Number(r[1]) - Number(r[2]) + 1;
  const lsb = /<lsb>\s*(\d+)/.exec(f)?.[1], msb = /<msb>\s*(\d+)/.exec(f)?.[1];
  return lsb !== undefined && msb !== undefined ? Number(msb) - Number(lsb) + 1 : 0;
};

/** One <register> of an SVD as it is written, before its place in a cluster or an array is applied. */
function readRegister(rb: string, inherited: string | undefined): SvdRegister | undefined {
  const registerHead = rb.split(/<fields>/)[0]!;
  const rname = clean(tag(registerHead, "name"));
  if (!rname) return undefined;
  const registerAccess = clean(tag(registerHead, "access")) ?? inherited;
  const registerWrites = clean(tag(registerHead, "modifiedWriteValues"));
  const fieldInfo: FieldInfo[] = [];
  for (const m of (/<fields>([\s\S]*)<\/fields>/.exec(rb)?.[1] ?? "").matchAll(/<field\b([^>]*)>([\s\S]*?)<\/field>/g)) {
    const f = m[2]!;
    const head = f.split(/<enumeratedValues\b/)[0]!;
    const name = /<name>\s*([\w%\[\]]+)\s*<\/name>/.exec(head)?.[1] ?? "";
    if (!name) continue;
    const values = [...f.matchAll(/<enumeratedValue>([\s\S]*?)<\/enumeratedValue>/g)]
      .map((e) => ({ value: Number(clean(tag(e[1]!, "value"))?.replace(/^#/, "0b") ?? NaN), description: clean(tag(e[1]!, "description")) ?? clean(tag(e[1]!, "name")) ?? "" }))
      .filter((e) => Number.isFinite(e.value));
    const off = /<bitOffset>\s*(\d+)/.exec(f)?.[1] ?? /<lsb>\s*(\d+)/.exec(f)?.[1] ?? /<bitRange>\s*\[\d+:(\d+)\]/.exec(f)?.[1];
    const description = clean(tag(head, "description"))?.slice(0, 120);
    const access = clean(tag(head, "access")) ?? registerAccess;
    const writeAction = clean(tag(head, "modifiedWriteValues")) ?? registerWrites;
    let info: FieldInfo = { name, width: widthOf(f), ...(off !== undefined ? { offset: Number(off) } : {}), ...(values.length ? { values } : {}), ...(description && description !== name ? { description } : {}), ...(access ? { access } : {}), ...(writeAction && writeAction !== "modify" ? { writeAction } : {}) };
    // A field derived from another of the register takes what it does not state itself (its width, its values).
    const from = /derivedFrom="([^"]+)"/.exec(m[1] ?? "")?.[1]?.split(".").pop();
    const base = from ? fieldInfo.find((x) => x.name === from) : undefined;
    if (base) info = { ...base, ...info, width: info.width || base.width };
    // Fields repeated with <dim> (PIN%s in a port's direction register), one per bit group.
    for (const d of dims(head, name)) fieldInfo.push(d.step ? { ...info, name: d.name, ...(info.offset !== undefined ? { offset: info.offset + d.step } : {}) } : { ...info, name: d.name });
  }
  // The register's value width: its field of the same name (ARR in ARR), or all its fields together (BRR).
  const bare = rname.replace(/^\w+?_(?=[A-Z]+$)/, "");
  const own = fieldInfo.find((f) => f.name === bare);
  const bits = own ? own.width : fieldInfo.reduce((n, f) => n + f.width, 0);
  const offsetText = clean(tag(registerHead, "addressOffset"));
  const addressOffset = offsetText !== undefined ? Number(offsetText) : NaN;
  const resetText = clean(tag(registerHead, "resetValue"));
  const reset = resetText !== undefined ? Number(resetText) : NaN;
  const description = clean(tag(registerHead, "description"));
  return { name: rname, ...(description ? { description: description.slice(0, 80) } : {}), fields: fieldInfo.map((f) => f.name), ...(bits ? { bits } : {}), ...(fieldInfo.length ? { fieldInfo } : {}), ...(Number.isFinite(reset) ? { reset } : {}), ...(Number.isFinite(addressOffset) ? { offset: addressOffset } : {}) };
}

/**
 * The registers in a piece of SVD, each at its offset from the peripheral's base. A register inside a <cluster> lies
 * at the cluster's offset plus its own and is named after the cluster, with an underscore, as code names its part of
 * the peripheral's struct (PSEL_RTS for NRF_UARTE0->PSEL.RTS); one repeated with <dim> becomes one register per copy
 * (PIN_CNF[13], CH[2]_EN). A register derived from another takes the fields, values and reset of that one.
 */
function readRegisters(xml: string, access: string | undefined, prefix = "", at = 0, depth = 0): SvdRegister[] {
  const out: SvdRegister[] = [];
  const read: SvdRegister[] = [];
  for (const c of svdChildren(xml)) {
    if (out.length >= MAX_REGISTERS) break;
    if (c.tag === "cluster") {
      const head = c.body.split(/<(?:register|cluster)\b/)[0]!;
      const name = clean(tag(head, "name"));
      const offset = Number(clean(tag(head, "addressOffset")) ?? 0);
      if (!name || !Number.isFinite(offset) || depth > 4) continue;
      for (const d of dims(head, name)) {
        if (out.length >= MAX_REGISTERS) break;
        for (const r of readRegisters(c.body, clean(tag(head, "access")) ?? access, `${prefix}${d.name}_`, at + offset + d.step, depth + 1)) out.push(r);
      }
      continue;
    }
    let r = readRegister(c.body, access);
    if (!r) continue;
    const from = /derivedFrom="([^"]+)"/.exec(c.attrs)?.[1]?.split(".").pop();
    const base = from ? read.find((x) => x.name === from) : undefined;
    if (base) r = { ...base, ...r, fields: r.fields.length ? r.fields : base.fields };
    read.push(r);
    for (const d of dims(c.body.split(/<fields>/)[0]!, r.name)) out.push({ ...r, name: `${prefix}${d.name}`, ...(r.offset !== undefined ? { offset: at + r.offset + d.step } : {}) });
  }
  return out;
}

/** Reads the peripherals of an SVD file, with their registers and fields. Derived peripherals inherit their registers. */
export function parseSvd(xml: string): Map<string, SvdPeripheral> {
  const out = new Map<string, SvdPeripheral>();
  // Access where a field does not state its own: its register's, then its peripheral's, then the device's.
  const deviceAccess = clean(tag(xml.split(/<peripherals>/)[0]!.replace(/<cpu>[\s\S]*?<\/cpu>/, ""), "access"));
  for (const m of xml.matchAll(/<peripheral(\s[^>]*)?>([\s\S]*?)<\/peripheral>/g)) {
    const attrs = m[1] ?? "";
    const body = m[2]!;
    const head = body.split(/<registers>/)[0]!;
    const peripheralAccess = clean(tag(head.replace(/<(interrupt|addressBlock)>[\s\S]*?<\/\1>/g, ""), "access")) ?? deviceAccess;
    const name = clean(tag(head, "name"));
    if (!name) continue;
    const registers = readRegisters(/<registers>([\s\S]*)<\/registers>/.exec(body)?.[1] ?? "", peripheralAccess);
    const interrupts = [...head.matchAll(/<interrupt>([\s\S]*?)<\/interrupt>/g)]
      .map((i) => ({ name: clean(tag(i[1]!, "name")) ?? "", value: Number(clean(tag(i[1]!, "value"))) }))
      .filter((i) => i.name && Number.isFinite(i.value));
    out.set(name, {
      name,
      interrupts,
      base: clean(tag(head, "baseAddress")),
      // The peripheral's own words: an interrupt's or an address block's description is not the peripheral's.
      description: clean(tag(head.replace(/<(interrupt|addressBlock)>[\s\S]*?<\/\1>/g, ""), "description"))?.slice(0, 80),
      derivedFrom: /derivedFrom="([^"]+)"/.exec(attrs)?.[1],
      registers,
    });
  }
  for (const p of out.values()) if (!p.registers.length && p.derivedFrom) p.registers = out.get(p.derivedFrom)?.registers ?? [];
  return out;
}

/** Whether a clock-enable field (TIM2EN, ADC12EN, GPIOAEN, IOPAEN, DACEN) is for one of these peripherals. */
export function enableMatches(field: string, instances: string[]): boolean {
  const f = field.toUpperCase();
  if (!/EN$/.test(f) || /LPEN$|SMEN$/.test(f)) return false;
  const stem = f.slice(0, -2);
  return instances.some((raw) => {
    const i = raw.toUpperCase();
    const kind = i.replace(/\d+$/, "");
    const port = /^GPIO([A-K])$/.exec(i)?.[1];
    // ADC12EN serves ADC1 and ADC2; DACEN serves DAC1 on chips with one DAC; IOPAEN is GPIOA on the STM32F1.
    // A shared enable lists its instances' digits in rising order: ADC12 (ADC1, ADC2), ADC345; TIM20 is another timer.
    const shared = (() => {
      if (!stem.startsWith(kind) || i.length === kind.length) return false;
      const digits = stem.slice(kind.length);
      if (!/^\d{2,}$/.test(digits) || !digits.includes(i.slice(kind.length))) return false;
      return [...digits].every((d, k) => k === 0 || d > digits[k - 1]!) && i.slice(kind.length).length === 1;
    })();
    return stem === i || shared || (stem === kind && i === `${kind}1`) || (port !== undefined && (stem === `IOP${port}` || stem === `GPIO${port}`));
  });
}

/** What an SVD says about the device as a whole: its series, and its processor core (<cpu>) and word size (<width>). */
export function parseSvdDevice(xml: string): { series?: string; cpu?: NonNullable<DeviceFacts["cpu"]>; /** Where the SVD's <cpu> block says what its core cannot have, and what was taken instead. */ corrected?: string } {
  const head = xml.split(/<peripherals>/)[0]!;
  const series = clean(tag(head, "series"));
  const cpuXml = tag(head, "cpu");
  const core = cpuXml ? clean(tag(cpuXml, "name")) : undefined;
  // The device's <width> stands outside the <cpu> block: the size of its registers and its bus, in bits.
  const bits = Number(clean(tag(head.replace(/<cpu>[\s\S]*?<\/cpu>/, ""), "width")));
  if (!core || !cpuXml || !Number.isFinite(bits) || bits <= 0) return { ...(series ? { series } : {}) };
  const yes = (name: string) => /^(?:true|1)$/i.test(clean(tag(cpuXml, name)) ?? "");
  const said = !yes("fpuPresent") ? "none" : yes("fpuDP") ? "double" : "single";
  // Arm makes the Cortex-M0, M0+, M1, M3 and M23 without a floating-point unit, nor the SecurCore SC000 and SC300 or
  // a v8-M baseline core (the SVD names ARMV8MBL), whatever a vendor's SVD says (ST's STM32C031 SVD gives its M0
  // one): building for an FPU there breaks the ABI.
  const noFpu = /^(?:CM(?:0\+?|0PLUS|1|3|23)|SC(?:000|300)|ARMV8MBL)$/i.test(core.replace(/[\s_-]/g, ""));
  const fpu = noFpu ? "none" : said;
  return { ...(series ? { series } : {}), cpu: { core, fpu, bits }, ...(fpu !== said ? { corrected: `the SVD says this ${core} core has a ${said}-precision FPU, which no such Arm core has: taken as none` } : {}) };
}

/** A base address as hex text ("0x40000000"), however the SVD writes the number. */
const hexAddress = (text?: string): string | undefined => {
  const n = text ? Number(text.replace(/^#/, "0b")) : NaN;
  return Number.isFinite(n) && n >= 0 ? `0x${n.toString(16).toUpperCase().padStart(8, "0")}` : undefined;
};

/** One peripheral's clock gate in the clock controller: the register and the bit, and whether the bit is set after reset. */
export interface ClockGate { peripheral: string; register: string; field: string; on: boolean }
export interface ClockControl { controller: string; convention: "suffix" | "described"; gates: ClockGate[] }

/**
 * The chip's clock controller, found in the SVD and not by its name: the peripheral whose registers hold the
 * clock-enable bits of the most other peripherals. Vendors name it differently (RCC, RCU, SIM, SYSCTL, CMU, PM…),
 * and two conventions for its bits are read:
 *   "suffix"     a bit named after its peripheral with EN behind it, in a register with EN in its name
 *                (TIM2EN in APB1ENR1). One bit may serve several instances (ADC12EN); see enableMatches.
 *   "described"  a one-bit field in a register the SVD describes as a clock gate or clock enable, whose name
 *                contains the peripheral's name (UART0 in SCGC4, PCUART0 in PCONP) or whose description names
 *                it ("UART Module 0 Run Mode Clock Gating Control" for R0 in RCGCUART).
 * A controller that follows the first is read by it alone. Nothing is returned for a chip whose SVD shows no such
 * peripheral (one whose peripherals need no clock enabling, or whose SVD does not say).
 */
export function clockControl(map: Map<string, SvdPeripheral>): ClockControl | undefined {
  let best: ClockControl | undefined;
  for (const c of map.values()) {
    const suffix = suffixGates(c, map);
    const described = suffix.length >= 2 ? [] : describedGates(c, map);
    const found: ClockControl | undefined = suffix.length >= 1 && (suffix.length >= 2 || described.length < 2)
      ? { controller: c.name, convention: "suffix", gates: suffix }
      : described.length >= 2 ? { controller: c.name, convention: "described", gates: described } : undefined;
    if (found && found.gates.length > (best?.gates.length ?? 0)) best = found;
  }
  return best;
}

type SvdRegister = SvdPeripheral["registers"][number];
/** A clock controller's per-core copy of a register: C1_APB2ENR, C2_AHB1ENR. */
const CORE_COPY = /^C\d_/;
/**
 * A gate's other registers: the per-core copies of the controller that hold the same bit (C1_APB2ENR.SPI1EN for
 * APB2ENR.SPI1EN). A write to either one turns the clock on.
 */
export function gateCopies(controller: { name: string; registers: SvdRegister[] }, register: string, field: string): string[] {
  const offset = controller.registers.find((r) => ownName(controller, r.name) === register)?.fieldInfo?.find((f) => f.name === field)?.offset;
  if (offset === undefined) return [];
  return controller.registers
    .map((r) => ownName(controller, r.name))
    .filter((n) => n !== register && CORE_COPY.test(n) && n.replace(CORE_COPY, "") === register.replace(CORE_COPY, ""))
    .filter((n) => controller.registers.find((r) => ownName(controller, r.name) === n)?.fieldInfo?.some((f) => f.name === field && f.offset === offset));
}
const isOn = (r: SvdRegister, field: string): boolean => {
  const info = r.fieldInfo?.find((x) => x.name === field);
  return info?.offset !== undefined && r.reset !== undefined && ((r.reset >>> info.offset) & 1) === 1;
};

/** Clock gates named PERIPHERAL + EN in the enable registers of a controller (ST's RCC and those that follow its naming). */
function suffixGates(c: SvdPeripheral, map: Map<string, SvdPeripheral>): ClockGate[] {
  // A dual-core family's controller has a copy of each enable register per core (C1_APB2ENR beside APB2ENR on the
  // STM32H7), sometimes first in the SVD: the plain register is the one the device header's struct and the drivers
  // use, so it is taken before its per-core copy.
  const regs = c.registers.filter((r) => /EN/.test(ownName(c, r.name)) && !/SMEN|LPEN|RST/.test(r.name))
    .sort((a, b) => Number(CORE_COPY.test(ownName(c, a.name))) - Number(CORE_COPY.test(ownName(c, b.name))));
  if (!regs.some((r) => r.fields.some((f) => /EN$/i.test(f)))) return [];
  const gates: ClockGate[] = [];
  for (const p of map.keys()) {
    if (p === c.name) continue;
    // The exact bit first (TIM2EN), then a shared one (ADC12EN for ADC1 and ADC2), then the first instance's
    // (DMAMUX1EN for the DMAMUX): never TIM12EN for TIM2.
    const names = [p, ...(/\d$/.test(p) ? [] : [`${p}1`])];
    const pick = (exact: boolean) => {
      for (const r of regs) {
        const f = r.fields.find((x) => (exact ? names.some((n) => x.toUpperCase() === `${n}EN`) : enableMatches(x, names)));
        if (f) return { r, f };
      }
      return undefined;
    };
    const hit = pick(true) ?? pick(false);
    if (hit) gates.push({ peripheral: p, register: ownName(c, hit.r.name), field: hit.f, on: isOn(hit.r, hit.f) });
  }
  return gates;
}

/**
 * The clock gates a trace is judged by (see judgeTrace), from the SVD's own clock controller, each with its bit. The
 * controller's per-core copies of a gate's register (C1_APB2ENR on the STM32H7) turn the same clock on, so a write
 * to any of them opens the gate. They go first, because the last gate given for a peripheral is the one a finding
 * names, and that is the register the device header's struct and the drivers use.
 */
export function traceGates(map: Map<string, SvdPeripheral>): TraceGate[] {
  const control = clockControl(map);
  const controller = control ? map.get(control.controller) : undefined;
  const gates: TraceGate[] = [];
  for (const g of control?.gates ?? []) {
    const offset = controller?.registers.find((r) => ownName(controller, r.name) === g.register)?.fieldInfo?.find((f) => f.name === g.field)?.offset;
    if (offset === undefined || !controller) continue;
    const gate: TraceGate = { peripheral: g.peripheral, register: `${controller.name}.${g.register}`, field: g.field, mask: (1 << offset) >>> 0, on: g.on };
    for (const copy of gateCopies(controller, g.register, g.field)) gates.push({ ...gate, register: `${controller.name}.${copy}` });
    gates.push(gate);
  }
  return gates;
}

/** What the SVD's words say a bit is: a clock gate, and not the gate for a sleep mode, a reset or a status. */
const GATE_WORDS = /clock\s*(?:gat|enabl|control)|(?:gat|enabl)\w*\s+(?:the\s+)?(?:\w+\s+){0,3}clock|clk_?en|clock_?en/i;
const escapeRe = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NOT_RUN_GATE = /sleep|stop mode|low[- ]power mode|deep|reset control|software reset|peripheral reset|\bready\b|\bpresent\b/i;
/** What may stand beside a peripheral's name in the name of its clock gate, and of its clock selector: words for the clock itself. */
const GATE_AFFIX = /^(?:CLK|CLOCK|CK|EN|ENABLE|GATE|CG)*$/, SELECT_AFFIX = /^(?:CLK|CLOCK|CK|SEL|SRC|SOURCE|S)*$/;

/**
 * How a field of the controller names a peripheral: 4 when its name is the peripheral's, 3 when it is the
 * peripheral's with words for the clock around it (UART0_CLK_EN), 2 the same by the peripheral's kind (LPTMR for
 * LPTMR0, one gate for the only instance or for all of them), 1 when its description names the peripheral as a word
 * ("UART0 power/clock control bit", "UART Module 0 Run Mode Clock Gating Control"); 0 not at all. A name with
 * anything else in it (DMAMUX for the DMA, LPUART1 for UART1, DEDICATED_GPIO for the GPIO) is another thing's.
 */
function namesPeripheral(field: { name: string; description?: string }, p: string, prefixes: string[], affix: RegExp): number {
  // Some SVDs put the controller's and the register's name in front of each field (SYSCTL_RCGC1_UART0).
  let F = field.name.toUpperCase();
  for (const x of prefixes) if (F.startsWith(`${x.toUpperCase()}_`)) F = F.slice(x.length + 1);
  const N = p.toUpperCase();
  if (F === N) return 4;
  const around = (name: string) => {
    const at = F.indexOf(name);
    return at >= 0 && !/\d/.test(F[at + name.length] ?? "") && affix.test(`${F.slice(0, at)}${F.slice(at + name.length)}`.replace(/_/g, ""));
  };
  if (around(N)) return 3;
  const kind = N.replace(/\d+$/, "");
  if (kind !== N && kind.length >= 2 && around(kind)) return 2;
  const letters = N.replace(/[^A-Z0-9]/g, "");
  if (field.description && letters.length >= 3) {
    const sep = "[\\s-]*";
    const digits = /\d+$/.exec(letters)?.[0] ?? "";
    const stem = letters.slice(0, letters.length - digits.length);
    const spelled = `${[...stem].join(sep)}${digits ? `${sep}(?:MODULE${sep})?${[...digits].join(sep)}` : ""}`;
    if (stem && new RegExp(`(?:^|[^A-Z0-9_])${spelled}(?![A-Z0-9_])`, "i").test(field.description)) return 1;
  }
  return 0;
}

/** Clock gates a controller's SVD describes as such, each matched to the peripheral it names (see clockControl). */
function describedGates(c: SvdPeripheral, map: Map<string, SvdPeripheral>): ClockGate[] {
  const candidates: { r: SvdRegister; f: FieldInfo; register: string }[] = [];
  for (const r of c.registers) for (const f of r.fieldInfo ?? []) {
    if (f.width !== 1) continue;
    const register = ownName(c, r.name);
    const words = `${register} ${r.description ?? ""} ${f.name} ${f.description ?? ""}`;
    if (GATE_WORDS.test(words) && !NOT_RUN_GATE.test(words) && !/RST|RESET/i.test(register)) candidates.push({ r, f, register });
  }
  if (candidates.length < 2) return [];
  // Every gate that names each peripheral, best first (a stable sort: the SVD's order among equals).
  const hits = new Map<string, { r: SvdRegister; f: FieldInfo; register: string; rank: number }[]>();
  for (const p of map.keys()) {
    if (p === c.name) continue;
    const mine = candidates.map((x) => ({ ...x, rank: namesPeripheral(x.f, p, [c.name, x.register], GATE_AFFIX) })).filter((x) => x.rank > 0).sort((a, b) => b.rank - a.rank);
    if (mine.length) hits.set(p, mine);
  }
  // A register that gates every instance of a kind is that kind's register (RCGCUART for UART0 to UART7), before
  // one that gates only some of them under their names.
  const chosen = new Map<string, string>();
  const kinds = new Map<string, string[]>();
  for (const p of hits.keys()) if (/\d$/.test(p)) kinds.set(p.replace(/\d+$/, ""), [...(kinds.get(p.replace(/\d+$/, "")) ?? []), p]);
  for (const instances of kinds.values()) {
    if (instances.length < 2 || new Set(instances.map((p) => hits.get(p)![0]!.register)).size < 2) continue;
    const whole = [...new Set(hits.get(instances[0]!)!.map((h) => h.register))].find((reg) => instances.every((p) => hits.get(p)!.some((h) => h.register === reg)));
    if (whole) for (const p of instances) chosen.set(p, whole);
  }
  const gates: ClockGate[] = [];
  for (const [p, mine] of hits) {
    const hit = mine.find((h) => h.register === chosen.get(p)) ?? mine[0]!;
    gates.push({ peripheral: p, register: hit.register, field: hit.f.name, on: isOn(hit.r, hit.f.name) });
  }
  return gates;
}

/**
 * For a controller read by its descriptions: peripherals whose clock source selector resets to "no clock". The
 * selector is a field of the controller with listed values, named after the peripheral or its kind with words for
 * a clock selection around it (UART0SRC, TPMSRC).
 */
function describedSelects(c: SvdPeripheral, gates: ClockGate[]): Record<string, string> {
  const selects: Record<string, string> = {};
  for (const g of gates) {
    for (const r of c.registers) for (const f of r.fieldInfo ?? []) {
      if (selects[g.peripheral] || f.width < 2 || !f.values?.length || f.offset === undefined || r.reset === undefined) continue;
      const rank = namesPeripheral({ name: f.name }, g.peripheral, [c.name, ownName(c, r.name)], SELECT_AFFIX);
      if (rank < 2 || rank === 4) continue;
      const atReset = (r.reset >>> f.offset) & ((2 ** f.width) - 1);
      const meaning = f.values.find((v) => v.value === atReset)?.description ?? "";
      if (NO_CLOCK.test(meaning)) selects[g.peripheral] = `${ownName(c, r.name)}.${f.name}|${meaning.slice(0, 80)}`;
    }
  }
  return selects;
}

/**
 * The clock facts of a chip, from its SVD: its clock controller, the bit that enables each peripheral's clock (one
 * already set after reset needs no enabling and is left out), and the selectors that reset to "no clock".
 */
export function clockFacts(map: Map<string, SvdPeripheral>): { controller: string; enables: Record<string, string>; selects: Record<string, string> } | undefined {
  const control = clockControl(map);
  const c = control ? map.get(control.controller) : undefined;
  if (!control || !c) return undefined;
  const enables: Record<string, string> = {};
  for (const g of control.gates) if (!g.on) enables[g.peripheral] = `${g.register}.${g.field}`;
  const selects = control.convention === "suffix" ? clockSelects(c, enables) : describedSelects(c, control.gates.filter((g) => !g.on));
  return { controller: control.controller, enables, selects };
}

/**
 * Widths of the registers that bound a timer's or a UART's range, per instance: "TIM6.ARR" -> 16. ARR, PSC and BRR
 * by name, as ST writes them; under any other name, a timer's register the SVD describes as its reload, period or
 * prescaler, and a UART's the SVD describes as its baud rate, with the width of the field that holds the value.
 */
export function valueWidths(map: Map<string, SvdPeripheral>): Record<string, number> {
  const widths: Record<string, number> = {};
  const TIMER = /tim(?:er)?\d*\b|timer|counter|pulse.width|\bpwm\b/i, UART = /us?art|asynchronous|serial communication/i;
  const TIMER_VALUE = /\b(?:auto[- ]?)?reload\b|\bperiod\b|\bprescal(?:er|e|ing)\b/i, BAUD = /\bbaud/i;
  for (const p of map.values()) {
    const about = `${p.name} ${p.description ?? ""}`;
    // ST's names are read as value registers only in a timer (ARR, PSC), and a BRR only in a UART or where the SVD
    // calls it a baud or bit rate register: a GPIO port's BRR resets bits.
    const byName = new RegExp(`^(?:${[...(TIMER.test(about) ? ["ARR", "PSC"] : []), ...(UART.test(about) ? ["BRR"] : [])].join("|") || "(?!)"})$`);
    for (const r of p.registers) {
      const reg = r.name.replace(new RegExp(`^${escapeRe(p.name)}_`), "");
      if (!(byName.test(reg) || (reg === "BRR" && /\bbaud|\bbit ?rate/i.test(r.description ?? ""))) || !r.bits) continue;
      // Timers with dithering (a DITHEN bit, as on the STM32G4) give the reload 4 extra fraction bits that count only
      // while dithering is on: ARR[19:0] is a 16-bit reload otherwise. A width already in whole bytes (32) is the reload's own.
      const dither = reg === "ARR" && r.bits % 8 !== 0 && p.registers.some((x) => /(?:^|_)CR1$/.test(x.name) && x.fields.includes("DITHEN"));
      widths[`${p.name}.${reg}`] = dither ? r.bits - 4 : r.bits;
    }
    const wanted = [...(TIMER.test(about) ? [TIMER_VALUE] : []), ...(UART.test(about) ? [BAUD] : [])];
    if (!wanted.length) continue;
    for (const r of p.registers) {
      const reg = ownName(p, r.name);
      const key = `${p.name}.${reg}`;
      const says = wanted.find((w) => w.test(r.description ?? ""));
      // Registers under ST's names are read by name above, or not at all; a register template ("RR[%s]") is no one register.
      if (!says || widths[key] !== undefined || !r.fieldInfo?.length || /(?:^|_)(?:ARR|PSC|BRR)$/.test(reg) || reg.includes("%")) continue;
      // The value's own field: the only one, the one named as the register, or the widest the SVD describes the same way.
      const own = r.fieldInfo.length === 1 ? r.fieldInfo[0]! : r.fieldInfo.find((f) => f.name.toUpperCase() === reg.toUpperCase())
        ?? r.fieldInfo.filter((f) => says.test(`${f.name} ${f.description ?? ""}`)).sort((a, b) => b.width - a.width)[0];
      if (own && own.width >= 2) widths[key] = own.width;
    }
  }
  return widths;
}

/**
 * The names a vendor's header may give a peripheral's kind, most particular first: I2C1 -> I2C1, I2C; GPIOA -> GPIOA,
 * GPIO; ADC12_Common -> ADC12_COMMON, ADC12, ADC. Header keys are written KIND_REGISTER_FIELD (I2C_CR1_ANFOFF).
 */
export function kindsOf(peripheral: string): string[] {
  const up = peripheral.toUpperCase();
  const head = up.replace(/_.*$/, "");
  return [...new Set([up, head, head.replace(/\d+$/, ""), head.replace(/^(GPIO)[A-Z]$/, "$1"), /^[A-Z]+/.exec(head)?.[0] ?? head].filter(Boolean))];
}

/** The key of a vendor table for a peripheral's field: KIND_..._FIELD, by the most particular of its kinds that has one. */
const vendorKey = (keys: Iterable<string>, peripheral: string, field: string): string | undefined => {
  const all = [...keys];
  for (const kind of kindsOf(peripheral)) {
    const key = all.find((k) => k.startsWith(`${kind}_`) && k.split("_")[0] === kind.split("_")[0] && k.endsWith(`_${field}`));
    if (key) return key;
  }
  return undefined;
};

/** A register setting to check: "PWR.CR5.R1MODE" = 0. */
export interface Setting {
  ref: string;
  value: number;
  /** What the design says the setting is for ("DAC1_CH1 request"): compared with the vendor's name for the value. */
  why?: string;
}

/**
 * What the values of one setting's field mean, in the vendor's own words: the SVD's description of each value it
 * lists, and the names the vendor's driver header gives them. Data for a reader to compare a design's words with;
 * nothing is judged here. Given only for a field with two or more values described.
 */
export interface SettingMeaning {
  /** The setting as it was asked about. */
  ref: string;
  /** The value the setting writes. */
  value: number;
  values: { value: number; says?: string; names?: string[] }[];
}

/**
 * Register settings checked against the SVD: the peripheral, register and field exist, the value fits
 * the field, and where the SVD names the field's values, the value is one of them and not one it marks
 * forbidden or reserved. Returns one sentence per problem.
 */
export function checkSettings(map: Map<string, SvdPeripheral>, settings: Setting[], vendor?: VendorMeanings, meanings?: SettingMeaning[]): string[] {
  const out: string[] = [];
  const list = (xs: string[], n = 8) => (xs.length > n ? `${xs.slice(0, n).join(", ")}, …` : xs.join(", "));
  // The vendor driver's names for a field's values, where its headers give them (see vendor.ts).
  const vendorValues = (peripheral: string, field: string) => {
    if (!vendor) return [];
    const key = vendorKey(vendor.values.keys(), peripheral, field);
    const every = key ? vendor.values.get(key)! : [];
    const mine = `_${peripheral}_`;
    return every.some((v) => v.name.includes(mine)) ? every.filter((v) => v.name.includes(mine)) : every;
  };
  const words = (x: string) => ` ${x.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim()} `;
  for (const s of settings) {
    const parts = s.ref.toUpperCase().replace(/->/g, ".").split(/[.\s]+/).filter(Boolean);
    if (parts.length < 3) {
      out.push(`${s.ref}: write it as PERIPHERAL.REGISTER.FIELD, e.g. PWR.CR5.R1MODE.`);
      continue;
    }
    const [pn, rn, fn] = [parts[0]!, parts.slice(1, -1).join("_"), parts[parts.length - 1]!];
    // A peripheral written without its number (DAC for DAC1, ADC for ADC1): the instances share one layout, so the
    // first of them answers what the register and field are.
    // A part of a peripheral written the way the code names it (DMA2_Stream5.CR, DMA1_Channel3.CCR,
    // DMAMUX1_Channel0.CCR): the chip's description has the peripheral, and one register per part (S5CR, CCR3, C0CR).
    const part = /^([A-Z]+\d*)_(?:STREAM|CHANNEL)(\d+)$/.exec(pn);
    const owner = part ? part[1]! : pn;
    const numbered = [...map.keys()].filter((k) => new RegExp(`^${escapeRe(owner)}\\d+$`).test(k)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    // An SVD may spell a peripheral's name with small letters (a block shared by two instances, "X12_Common"):
    // the name asked about is compared without regard to case.
    const byName = (name: string) => map.get(name) ?? [...map.values()].find((x) => x.name.toUpperCase() === name);
    const p = byName(owner) ?? (numbered.length ? map.get(numbered[0]!) : undefined) ?? (part ? byName(owner.replace(/\d+$/, "")) : undefined);
    if (!p) {
      out.push(`${s.ref}: this chip has no peripheral ${pn}.`);
      continue;
    }
    const regs = p.registers.length ? p.registers : (p.derivedFrom ? map.get(p.derivedFrom)?.registers ?? [] : []);
    // A register can have several views in the SVD (ST: TIM2_CCMR1 for input capture, TIM2_CCMR1_Alternate for
    // output compare): its fields are those of all its views.
    const same = (x: string) => {
      const n = x.toUpperCase();
      if (part) {
        // The part's own register: the register's name with the part's number in it.
        const bare = n.replace(new RegExp(`^${escapeRe(p.name)}_`), "");
        return bare.includes(part[2]!) && [rn, `S${rn}`, `C${rn}`].includes(bare.replace(part[2]!, ""));
      }
      return [rn, `${pn}_${rn}`].some((k) => n === k || n.startsWith(`${k}_`)) || n.endsWith(`_${rn}`);
    };
    const views = regs.filter((x) => same(x.name));
    if (!views.length) {
      out.push(`${s.ref}: ${pn} has no register ${rn}; it has ${list([...new Set(regs.map((x) => x.name.replace(new RegExp(`^${escapeRe(pn)}_`), "").replace(/_(?:ALTERNATE|INPUT|OUTPUT)$/i, "")))])}.`);
      continue;
    }
    const f = views.flatMap((v) => v.fieldInfo ?? []).find((x) => x.name.toUpperCase() === fn);
    if (!f) {
      // The SVD and the vendor's header sometimes name one field differently (AFRL5 in the SVD, GPIO_AFRL_AFSEL5 in
      // the header the code is written with). A name the header defines for this register is a real field.
      const kinds = [...new Set([pn, pn.replace(/\d+$/, ""), pn.replace(/^(GPIO)[A-Z]$/, "$1")])];
      const inHeader = vendor ? kinds.map((k) => vendor.fieldOf(`${k}_${rn}_${fn}`)).find((x) => x && x.base.endsWith(`_${fn}`)) : undefined;
      if (inHeader) {
        const max = inHeader.mask >>> inHeader.pos;
        if (s.value > max) out.push(`${s.ref} = ${s.value}: the field holds at most ${max} (vendor's header).`);
        continue;
      }
      // A bit the header names apart from the SVD (TIM_CCMR1_OC1M_3, which the STM32G4 SVD calls OC1M_1): the SVD's
      // one-bit field at that bit.
      const bit = vendor ? kinds.map((k) => vendor.evaluate(`${k}_${rn}_${fn}`)).find((v) => v !== undefined && v > 0 && Number.isInteger(Math.log2(v))) : undefined;
      const same = bit !== undefined ? views.flatMap((v) => v.fieldInfo ?? []).find((x) => x.width === 1 && x.offset === Math.log2(bit)) : undefined;
      if (same) {
        if (s.value > 1) out.push(`${s.ref} = ${s.value}: it is one bit (bit ${same.offset}, ${same.name} in the SVD), so 0 or 1.`);
        continue;
      }
      out.push(`${s.ref}: ${pn}.${rn} has no field ${fn}; it has ${list([...new Set(views.flatMap((v) => v.fields))])}.`);
      continue;
    }
    if (f.width && s.value > 2 ** f.width - 1) {
      // A setting split over two fields (TIM OC1M[2:0] and its fourth bit elsewhere in the register): the value is
      // written in two parts. The SVDs name that bit OC1M_3 (STM32H7) or OC1M_1 (STM32G4): a one-bit field of the
      // name and a number, above the field's own bits. The device header's name for it is given where it has one.
      const own = views.find((v) => (v.fieldInfo ?? []).includes(f))?.fieldInfo ?? [];
      const apart = own.filter((x) => x.width === 1 && x.offset !== undefined && f.offset !== undefined && x.offset >= f.offset + f.width && new RegExp(`^${escapeRe(fn)}_?\\d+$`).test(x.name.toUpperCase()));
      const high = apart.find((x) => x.name.toUpperCase() === `${fn}_${f.width}`) ?? (apart.length === 1 ? apart[0] : undefined);
      if (high && s.value < 2 ** (f.width + 1)) {
        const named = vendor && high.offset !== undefined ? kindsOf(pn).map((k) => `${k}_${rn}_${fn}_${f.width}`).find((n) => vendor.evaluate(n) === 2 ** high.offset!) : undefined;
        out.push(`${s.ref} = ${s.value}: the field is ${f.width} bits wide (at most ${2 ** f.width - 1}); the value's bit ${f.width} is the separate field ${high.name}${high.offset !== undefined ? ` (bit ${high.offset}${named ? `, ${named} in the device header` : ""})` : ""}: write ${f.name} = ${s.value & (2 ** f.width - 1)} and ${high.name} = 1.`);
        continue;
      }
      // Often the right register and the wrong one of two similar fields: name the one that can hold the value.
      const roomy = views.flatMap((v) => v.fieldInfo ?? []).filter((x) => x.name.toUpperCase() !== fn && x.name.toUpperCase().startsWith(fn) && x.width && s.value <= 2 ** x.width - 1);
      out.push(`${s.ref} = ${s.value}: the field is ${f.width} bit${f.width === 1 ? "" : "s"} wide (at most ${2 ** f.width - 1}).${roomy.length ? ` Did you mean ${roomy.map((x) => `${x.name} (${x.width} bits)`).join(" or ")}?` : ""}`);
      continue;
    }
    // What each value of the field means, for whoever asked: the SVD's words and the vendor driver's names, as they are.
    if (meanings) {
      const described = new Map<number, { value: number; says?: string; names?: string[] }>();
      for (const v of f.values ?? []) described.set(v.value, { value: v.value, ...(v.description ? { says: v.description.slice(0, 200) } : {}) });
      for (const v of vendorValues(pn, fn)) {
        const d = described.get(v.value) ?? { value: v.value };
        d.names = [...(d.names ?? []), v.name].slice(0, 4);
        described.set(v.value, d);
      }
      if (described.size >= 2) meanings.push({ ref: s.ref, value: s.value, values: [...described.values()].slice(0, 48) });
    }
    // What the design says the value is for, against the vendor driver's name for that value: request 30 noted
    // as "DAC1_CH1 request" when the vendor's DAC1_CH1 request is 6.
    const named = s.why ? vendorValues(pn, fn) : [];
    if (named.length >= 2) {
      const prefix = named.map((v) => v.name).reduce((a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return a.slice(0, i); }).replace(/[A-Z0-9]+$/, "");
      const why = words(s.why!);
      // A value's name may carry a leading qualifier the note leaves out (EXT_TIM6_TRGO, noted as "TIM6 TRGO"): the
      // longest run of its closing words found in the note counts, when that run names something (two words, or one with a number).
      const tail = (label: string) => {
        const t = label.split("_").filter(Boolean);
        for (let i = 0; i < t.length; i++) {
          const run = t.slice(i);
          if (run.length < 2 && !(/\d/.test(run[0] ?? "") && (run[0] ?? "").length >= 4)) break;
          if (why.includes(words(run.join(" ")))) return run.join("_");
        }
        return "";
      };
      const said = named.map((v) => ({ v, label: v.name.slice(prefix.length), hit: tail(v.name.slice(prefix.length)) })).filter((x) => x.hit);
      const longest = Math.max(0, ...said.map((x) => x.hit.length));
      const meant = said.filter((x) => x.hit.length === longest);
      const actual = named.filter((v) => v.value === s.value);
      if (meant.length === 1 && meant[0]!.v.value !== s.value && !meant.some((x) => x.v.value === s.value)) {
        out.push(`${s.ref} = ${s.value} is noted as "${s.why!.slice(0, 60)}", but by the vendor's driver header ${meant[0]!.label} is ${meant[0]!.v.value} (${meant[0]!.v.name})${actual.length ? `, and ${s.value} is ${actual.map((a) => a.name.slice(prefix.length)).slice(0, 2).join(" or ")}` : ""}. Use ${meant[0]!.v.value}.`);
        continue;
      }
    }
    if (f.values?.length) {
      // Only words that say the value itself is not to be used: "Access to reserved address occurred" is an event.
      const named = f.values.find((v) => v.value === s.value);
      const good = f.values.filter((v) => !reservedWording(v.description));
      const allowed = good.map((v) => `${v.value} ${v.description}`);
      // A narrow field, or one whose values are all listed (VOS: 0 forbidden, 1 range 1, 2 range 2), allows only those.
      // A wide field often lists examples only (PLLN: 8, 9 … 127): any value in their range is allowed, unless listed as wrong.
      const complete = 2 ** f.width <= 8 || f.values.length >= 2 ** f.width / 2;
      // A description may leave out the value a field has by default ("not divided" for a prescaler, listed only
      // for the dividing values). The value the register resets to is always a legal one, and so is any value the
      // vendor's own driver names.
      const view = views.find((v) => (v.fieldInfo ?? []).includes(f));
      const resetValue = view?.reset !== undefined && f.offset !== undefined && f.width ? Math.floor(view.reset / 2 ** f.offset) % 2 ** f.width : undefined;
      const usual = s.value === resetValue || vendorValues(pn, fn).some((v) => v.value === s.value);
      if (named && reservedWording(named.description)) out.push(`${s.ref} = ${s.value}: the chip's description says "${named.description}". Allowed: ${list(allowed, 6)}.`);
      else if (!named && usual) { /* allowed */ }
      else if (!named && complete) out.push(`${s.ref} = ${s.value} is not one of its values (${list(allowed, 6)}).`);
      else if (!named && good.length) {
        const lo = Math.min(...good.map((v) => v.value)), hi = Math.max(...good.map((v) => v.value));
        if (s.value < lo || s.value > hi) out.push(`${s.ref} = ${s.value} is outside the values the chip's description gives (${lo} to ${hi}).`);
      }
    }
  }
  return out;
}

/**
 * CMSIS register-bit names the compiler did not know (RCC_APB1ENR1_DAC1EN), looked up in the SVD: where the field
 * really is (RCC_AHB2ENR_DAC1EN), or that the chip has no such field. CMSIS names a bit PERIPHERAL_REGISTER_FIELD,
 * with _Pos, _Msk or a bit number (_0, _1) after it; the peripheral is an instance (RCC) or a kind (TIM, ADC).
 */
export function symbolHints(map: Map<string, SvdPeripheral>, names: string[], defined?: (name: string) => boolean, /** The device header's field positions: GPIO_MODER_MODE5_Pos -> 10. */ positions?: Map<string, number>): string[] {
  const out: string[] = [];
  for (const name of [...new Set(names)].slice(0, 10)) {
    // The vendor's own header is the final word: a name it defines is not the problem.
    if (defined?.(name)) continue;
    const m = /^([A-Z][A-Z0-9]*?)_([A-Z][A-Z0-9]*)_([A-Z][A-Z0-9]*?)(_Pos|_Msk|_\d+)?$/.exec(name);
    if (!m) continue;
    const [, per = "", reg = ""] = m;
    let field = m[3]!, suffix = m[4] ?? "";
    // The peripheral named, or for a kind, its instances: TIM for TIM2, GPIO for GPIOA, ADC for ADC1 and ADC12_Common.
    const ps = [...map.values()].filter((p) => {
      const n = p.name.toUpperCase();
      return n === per || n.replace(/\d+$/, "") === per || (per === "GPIO" && /^GPIO[A-Z]$/.test(n)) || new RegExp(`^${escapeRe(per)}\\d*_COMMON$`).test(n);
    });
    if (!ps.length) continue;
    const regsOf = (p: SvdPeripheral) => (p.registers.length ? p.registers : p.derivedFrom ? map.get(p.derivedFrom)?.registers ?? [] : []);
    // Register names as CMSIS writes them: without the instance or kind prefix the SVD may add (TIM2_CCMR1, DAC_CR).
    const bare = (p: SvdPeripheral, r: string) => r.toUpperCase().replace(new RegExp(`^(?:${escapeRe(p.name)}|${escapeRe(p.name.replace(/\d+$/, ""))})_`, "i"), "").replace(/_(?:ALTERNATE|INPUT|OUTPUT)$/i, "");
    const has = (f: string) => ps.some((p) => regsOf(p).some((r) => r.fields.some((x) => x.toUpperCase() === f)));
    // A bit number written apart from its field (GPIO_BSRR_BS_5 for the field BS5).
    if (!has(field) && /^_\d+$/.test(suffix) && has(`${field}${suffix.slice(1)}`)) { field = `${field}${suffix.slice(1)}`; suffix = ""; }
    // Where the device header names the field at the same bit of a register differently (GPIO_MODER_MODE5 for the
    // SVD's MODER5): the header's name, which is the one the code compiles with.
    const headerName = (r: string): { name: string; bit: number } | undefined => {
      const bit = ps.flatMap((p) => regsOf(p).filter((x) => bare(p, x.name) === r)).flatMap((x) => x.fieldInfo ?? []).find((f) => f.name.toUpperCase() === field)?.offset;
      if (bit === undefined || !positions) return undefined;
      const hit = [...positions].filter(([n, v]) => v === bit && n.startsWith(`${per}_${r}_`) && n.endsWith("_Pos")).map(([n]) => n.slice(0, -4)).sort((a, b) => a.length - b.length)[0];
      return hit ? { name: hit, bit } : undefined;
    };
    // Right in the SVD: the problem is elsewhere (a missing include, say), or the header spells the field otherwise.
    if (ps.some((p) => regsOf(p).some((r) => bare(p, r.name) === reg && r.fields.some((f) => f.toUpperCase() === field)))) {
      const h = defined ? headerName(reg) : undefined;
      if (h && `${h.name}${suffix}` !== name) out.push(`${name} is not defined in this chip's device header: it names that field (bit ${h.bit} of ${per}->${reg}) ${h.name}${suffix}.`);
      continue;
    }
    const homes = [...new Set(ps.flatMap((p) => regsOf(p).filter((r) => r.fields.some((f) => f.toUpperCase() === field)).map((r) => bare(p, r.name))))];
    if (homes.length) {
      const fixed = `${per}_${homes[0]}_${field}${suffix}`;
      // Name the CMSIS spelling only when the header confirms it (or there is no header to ask).
      const sure = !defined || defined(fixed);
      const h = sure ? undefined : headerName(homes[0]!);
      out.push(`${name} does not exist: in this chip's SVD, ${field} is in ${per}->${homes[0]}${homes.length > 1 ? ` (also ${homes.slice(1, 3).join(", ")})` : ""}${sure ? `, so the CMSIS name is ${fixed}` : h ? `, which the device header names ${h.name}${suffix}` : ""}.`);
    }
    else {
      const regFields = ps.flatMap((p) => regsOf(p).filter((r) => bare(p, r.name) === reg).flatMap((r) => r.fields));
      out.push(`${name} does not exist: this chip has no field ${field} in ${per}${regFields.length ? `; ${per}->${reg} has ${[...new Set(regFields)].slice(0, 10).join(", ")}` : ""}.`);
    }
  }
  return out;
}

/** The field positions a device header defines: GPIO_MODER_MODE5_Pos -> 10. */
export function headerPositions(header: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of header.matchAll(/^[ \t]*#[ \t]*define[ \t]+(\w+_Pos)[ \t]+\(?[ \t]*(\d+)U?L?[ \t]*\)?/gm)) out.set(m[1]!, Number(m[2]));
  return out;
}

/** A register the code writes or tests, with the CMSIS names and field values it uses there. */
export interface RegisterUse {
  file: string;
  line: number;
  /** The instance as written: ADC1, RCC, TIM2, DMA1_Channel1. */
  instance: string;
  /** The register as written: CFGR, CR, AFR[0]. */
  register: string;
  /** CMSIS bit names on the line: ADC_CFGR_DMAEN, TIM_CCMR1_OC1M_1. */
  names: string[];
  /** Values written into a field by name: (13U << ADC_CFGR_EXTSEL_Pos). */
  values: { field: string; value: number }[];
  /** Names the statement clears (after ~). */
  cleared?: string[];
  /** A plain number written to the whole register (DMAMUX1_Channel0->CCR = 5). */
  raw?: number;
  /** The statement assigns the whole register (PERIPH->REG = …, not |= or &=, and without reading it). */
  whole?: boolean;
}

/**
 * A register the code writes whole, with what the SVD says it holds after reset: only for registers whose reset
 * value is not zero, and only their fields that are not zero then. With it go the numbers of the names the code
 * uses on that register (from the vendor's device header; from the SVD's field positions where the bench has no
 * header), so that what a whole write leaves at zero can be worked out where the code is read.
 */
export interface RegisterReset {
  /** As the code writes them: FLASH, ACR. */
  instance: string;
  register: string;
  reset: number;
  /** Name -> number: FLASH_ACR_PRFTEN -> 256, RCC_PLLCFGR_PLLN_Pos -> 8. */
  names: Record<string, number>;
  fields: {
    name: string;
    offset: number;
    width: number;
    /** The field's value after reset (not zero). */
    reset: number;
    access?: string;
    writeAction?: string;
    description?: string;
    /** The SVD's words for the reset value and for zero, where it names them. */
    atReset?: string;
    atZero?: string;
  }[];
}

/** The registers the code writes whole whose reset value is not zero (see RegisterReset). */
export function registerResets(map: Map<string, SvdPeripheral>, vendor: Pick<VendorMeanings, "evaluate"> | undefined, uses: RegisterUse[]): RegisterReset[] {
  const out = new Map<string, RegisterReset>();
  const byName = new Map([...map.values()].map((p) => [p.name.toUpperCase(), p]));
  for (const u of uses) {
    if (!u.whole) continue;
    const key = `${u.instance}->${u.register}`;
    if (out.has(key)) continue;
    const p = byName.get(u.instance.toUpperCase());
    // A peripheral the SVD only derives from another has that one's reset values written for it, which need not be
    // its own (a port without debug pins derived from one with them): nothing is said of it.
    if (!p || !p.registers.length || (p.derivedFrom && map.get(p.derivedFrom)?.registers === p.registers)) continue;
    const regs = p.registers;
    const bare = (r: string) => r.toUpperCase().replace(new RegExp(`^(?:${escapeRe(p.name)}|${escapeRe(p.name.replace(/\d+$/, ""))})_`, "i"), "");
    // One register by that name: where the SVD gives several views of one address (input and output modes), none is chosen.
    const views = regs.filter((r) => bare(r.name) === u.register.toUpperCase());
    const r = views[0];
    if (views.length !== 1 || !r || !r.reset || !r.fieldInfo?.length) continue;
    const fields: RegisterReset["fields"] = [];
    for (const f of r.fieldInfo) {
      if (f.offset === undefined || !f.width) continue;
      const atReset = Math.floor(r.reset / 2 ** f.offset) % 2 ** f.width;
      if (!atReset) continue;
      const words = (v: number) => f.values?.find((x) => x.value === v)?.description.slice(0, 100);
      fields.push({ name: f.name, offset: f.offset, width: f.width, reset: atReset, ...(f.access ? { access: f.access } : {}), ...(f.writeAction ? { writeAction: f.writeAction } : {}), ...(f.description ? { description: f.description } : {}), ...(words(atReset) ? { atReset: words(atReset)! } : {}), ...(words(0) ? { atZero: words(0)! } : {}) });
    }
    if (!fields.length) continue;
    // Every name the code uses on this register, in any statement: another statement may set what this one clears.
    const names: Record<string, number> = {};
    for (const other of uses) {
      if (other.instance !== u.instance || other.register !== u.register) continue;
      for (const n of other.names) {
        if (n in names) continue;
        const v = vendor?.evaluate(n) ?? svdNumber(r.fieldInfo, u.register.toUpperCase(), n);
        if (v !== undefined && Number.isFinite(v)) names[n] = v >>> 0;
      }
    }
    out.set(key, { instance: u.instance, register: u.register, reset: r.reset, names, fields: fields.slice(0, 40) });
  }
  return [...out.values()].slice(0, 60);
}

/**
 * Whether an SVD's words for one value of a field say the value is not to be used, and in which way. Read from the
 * SVDs of several vendors; two families are accepted, and only where the words begin with them (or, for the last,
 * end with them), because the same words inside a sentence describe an event ("Access to reserved address
 * occurred", "…where this is not allowed"), not the value:
 * - "reserved": "Reserved", "Reserved.", "Reserved, must be kept at reset value";
 * - "not allowed": "Cannot be written (forbidden by hardware)", "Must not be used", "Not allowed", "Forbidden",
 *   "Prohibited", "Do not use", "Invalid setting", "PLLN = 0 wrong configuration".
 * Words that go on to say what the value does after all ("Reserved, same as 0") are not taken: the vendor then
 * defines it. "No effect", "Not used" and "Do not …" something else are ordinary settings and are not taken either.
 */
export function reservedWording(text: string): "reserved" | "not allowed" | undefined {
  const t = text.replace(/\s+/g, " ").trim();
  if (/^(?:reserved|rsvd)\b/i.test(t)) return /\b(?:same as|equivalent|identical|behaves?|treated|defaults?|acts?|selects?|selected|enabled?|disabled?)\b/i.test(t) ? undefined : "reserved";
  if (/^(?:(?:this (?:value|setting|combination|configuration) )?(?:cannot|can not|must not|shall not|should not|may not) be (?:written|used|programmed|selected|set)|not allowed|not permitted|forbidden|prohibited|do not use|(?:illegal|invalid) (?:value|setting|configuration|combination))\b/i.test(t)) return "not allowed";
  if (/\bwrong configuration\.?$/i.test(t)) return "not allowed";
  return undefined;
}

/**
 * A register the code uses in which the SVD marks a value of some field as reserved or not allowed (see
 * reservedWording): those fields with every value the SVD lists for them, in its words, and the numbers of the names
 * the code uses on the register. Data for the conductor's check of a field written with, or awaited at, such a
 * value; nothing is judged here.
 */
export interface EnumeratedRegister {
  instance: string;
  register: string;
  /** The register's value after reset, where the SVD gives it for this peripheral itself (not through one it derives from). */
  reset?: number;
  names: Record<string, number>;
  fields: { name: string; offset: number; width: number; access?: string; values: { value: number; text: string; marked?: "reserved" | "not allowed" }[] }[];
}

/** The one register of a peripheral that the code's name for it means; none where the SVD has several views of it. */
function registerOf(map: Map<string, SvdPeripheral>, byName: Map<string, SvdPeripheral>, instance: string, register: string): { p: SvdPeripheral; r: SvdRegister; own: boolean } | undefined {
  const p = byName.get(instance.toUpperCase());
  if (!p || !p.registers.length) return undefined;
  const bare = (r: string) => r.toUpperCase().replace(new RegExp(`^(?:${escapeRe(p.name)}|${escapeRe(p.name.replace(/\d+$/, ""))})_`, "i"), "");
  const views = p.registers.filter((r) => bare(r.name) === register.toUpperCase());
  if (views.length !== 1) return undefined;
  return { p, r: views[0]!, own: !(p.derivedFrom && map.get(p.derivedFrom)?.registers === p.registers) };
}

/** The numbers of the names the code uses on one register, from the vendor's device header, else by the SVD's field positions. */
function namesOn(uses: RegisterUse[], instance: string, register: string, r: SvdRegister, vendor: Pick<VendorMeanings, "evaluate"> | undefined): Record<string, number> {
  const names: Record<string, number> = {};
  for (const u of uses) {
    if (u.instance.toUpperCase() !== instance.toUpperCase() || u.register !== register) continue;
    for (const n of u.names) {
      if (n in names) continue;
      const v = vendor?.evaluate(n) ?? svdNumber(r.fieldInfo ?? [], register.toUpperCase(), n);
      if (v !== undefined && Number.isFinite(v)) names[n] = v >>> 0;
    }
  }
  return names;
}

export function enumeratedRegisters(map: Map<string, SvdPeripheral>, vendor: Pick<VendorMeanings, "evaluate"> | undefined, uses: RegisterUse[]): EnumeratedRegister[] {
  const out = new Map<string, EnumeratedRegister>();
  const byName = new Map([...map.values()].map((p) => [p.name.toUpperCase(), p]));
  for (const u of uses) {
    const key = `${u.instance}->${u.register}`;
    if (out.has(key)) continue;
    const found = registerOf(map, byName, u.instance, u.register);
    if (!found?.r.fieldInfo?.length) continue;
    const fields: EnumeratedRegister["fields"] = [];
    for (const f of found.r.fieldInfo) {
      if (f.offset === undefined || !f.width || f.offset + f.width > 32 || !f.values?.length || f.values.length > 64) continue;
      const values = f.values.map((v) => { const marked = reservedWording(v.description); return { value: v.value, text: v.description.slice(0, 120), ...(marked ? { marked } : {}) }; });
      // A value listed twice with different words is not one the SVD is clear about.
      if (!values.some((v) => v.marked) || new Set(values.map((v) => v.value)).size !== values.length) continue;
      fields.push({ name: f.name, offset: f.offset, width: f.width, ...(f.access ? { access: f.access } : {}), values });
    }
    if (!fields.length) continue;
    out.set(key, { instance: u.instance, register: u.register, ...(found.own && found.r.reset !== undefined ? { reset: found.r.reset } : {}), names: namesOn(uses, u.instance, u.register, found.r, vendor), fields: fields.slice(0, 32) });
  }
  return [...out.values()].slice(0, 80);
}

/**
 * How a peripheral gets its clock where it can take one chosen in the clock controller (its "kernel" clock), for
 * the peripherals the vendor gives clock limits for: the controller's selector with what the SVD says each of its
 * values selects, and the peripheral's own register that chooses between the clocks and divides them, with the
 * number each of the vendor's named settings has there (from the vendor's driver header) and the register's value
 * after reset. With these the conductor can tell which clock, divided by what, the code leaves a peripheral on,
 * also where the code never writes the peripheral's own setting. Nothing is judged here.
 *
 * The selector is the field of the controller named as the peripheral's clock-enable bit with SEL for EN (as in
 * clockSelects). The peripheral's register is the one the driver's setter writes the named settings to; on which
 * instance of the SVD it lies is taken from the selector's own name (ADC12SEL: the peripheral whose name begins
 * ADC12), or is the only one there is. Where any of this is not clear, nothing is returned for that peripheral.
 */
export interface KernelClock {
  /** The peripheral kind as the limits name it, and the instances it is for. */
  peripheral: string;
  instances: string[];
  selector: {
    instance: string;
    register: string;
    field: string;
    offset: number;
    width: number;
    /** The field's value after reset. */
    reset: number;
    /** What the SVD says each value selects; `source` where its words say the system clock, or no clock at all. */
    values: { value: number; text: string; source?: "system" | "none" }[];
  };
  setting: {
    /** The instance as the SVD names it (ADC12_Common); the code may write it in capitals. */
    instance: string;
    register: string;
    /** The bits of the register the named settings occupy, and what they hold after reset. */
    mask: number;
    reset: number;
    settings: { setting: string; value: number }[];
  };
  /** Numbers of the names the code uses on those two registers. */
  names: Record<string, number>;
}

/** The SVD's words for a selector value that takes the system clock as it is. */
const SYSTEM_CLOCK = /\bsystem clock\b|\bSYSCLK\b/i;
/** …and for one that takes it divided ("SYSCLK/2", "system clock divided by 8"): not the system clock as it is. */
const DIVIDED = /divided|\bdiv(?:ider|ision)?\b|prescal|(?:clock|clk)\s*\/\s*\d/i;

export function kernelClocks(map: Map<string, SvdPeripheral>, vendor: VendorMeanings | undefined, limits: ClockLimit[], uses: RegisterUse[]): KernelClock[] {
  if (!vendor || !limits.some((l) => l.clock === "kernel")) return [];
  const clock = clockFacts(map);
  const controller = clock ? map.get(clock.controller) : undefined;
  if (!clock || !controller) return [];
  const byName = new Map([...map.values()].map((p) => [p.name.toUpperCase(), p]));
  const out: KernelClock[] = [];
  const kinds = [...new Set(limits.filter((l) => l.clock === "kernel").map((l) => l.peripheral))];
  for (const kind of kinds) {
    const own = limits.filter((l) => l.peripheral === kind);
    // The driver's name for each setting, and the fields its setter writes them to.
    const settingNames = [...new Set(own.map((l) => l.setting))];
    const found = new Map<string, string>();
    const bases = new Set<string>();
    let clear = true;
    for (const [base, list] of vendor.values) {
      for (const v of list) {
        const setting = settingNames.find((s) => v.name === s || v.name.endsWith(`_${s}`));
        if (!setting) continue;
        if (found.has(setting) && found.get(setting) !== v.name) clear = false;
        found.set(setting, v.name);
        bases.add(base);
      }
    }
    const fields = [...bases].map((b) => ({ base: b, f: vendor.fieldOf(b) }));
    const registers = new Set([...bases].map((b) => b.split("_")[1]));
    if (!clear || !bases.size || registers.size !== 1 || fields.some((x) => !x.f) || !own.filter((l) => l.clock === "kernel").every((l) => found.has(l.setting))) continue;
    const register = [...registers][0]!;
    const mask = fields.reduce((m, x) => (m | x.f!.mask) >>> 0, 0);
    const settings: KernelClock["setting"]["settings"] = [];
    for (const [setting, name] of found) {
      const v = vendor.evaluate(name);
      if (v !== undefined && ((v & ~mask) >>> 0) === 0) settings.push({ setting, value: v >>> 0 });
    }
    // Two settings with one number cannot be told apart from the register.
    if (new Set(settings.map((s) => s.value)).size !== settings.length) continue;
    const fieldNames = fields.map((x) => x.base.split("_").slice(2).join("_").toUpperCase());
    const holders = [...map.values()].filter((p) => p.name.toUpperCase().startsWith(kind.toUpperCase()) && p.registers.some((r) => ownRegister(p, r.name) === register.toUpperCase() && fieldNames.every((n) => r.fields.some((f) => f.toUpperCase() === n))));
    // Per selector of the controller: the instances it clocks.
    const bySelector = new Map<string, string[]>();
    for (const inst of [...new Set(own.flatMap((l) => l.instances))]) {
      const stem = (clock.enables[inst]?.split(".")[1] ?? "").replace(/EN$/i, "");
      if (stem) bySelector.set(stem.toUpperCase(), [...(bySelector.get(stem.toUpperCase()) ?? []), inst]);
    }
    for (const [stem, instances] of bySelector) {
      let selector: KernelClock["selector"] | undefined;
      let selectorRegister: SvdRegister | undefined;
      for (const r of controller.registers) {
        const f = r.fieldInfo?.find((x) => x.name.toUpperCase() === `${stem}SEL`);
        if (!f || f.offset === undefined || !f.width || r.reset === undefined || !f.values?.length) continue;
        // Found twice: not clear which is meant.
        if (selector) { selector = undefined; break; }
        selectorRegister = r;
        selector = {
          instance: controller.name, register: ownName(controller, r.name), field: f.name, offset: f.offset, width: f.width,
          reset: Math.floor(r.reset / 2 ** f.offset) % 2 ** f.width,
          values: f.values.map((v) => { const source = NO_CLOCK.test(v.description) ? "none" as const : SYSTEM_CLOCK.test(v.description) && !DIVIDED.test(v.description) &&!reservedWording(v.description) ? "system" as const : undefined; return { value: v.value, text: v.description.slice(0, 100), ...(source ? { source } : {}) }; }),
        };
      }
      if (!selector || !selectorRegister) continue;
      const named = holders.filter((p) => p.name.toUpperCase().startsWith(stem));
      const holder = named.length === 1 ? named[0]! : holders.length === 1 ? holders[0]! : undefined;
      const at = holder ? registerOf(map, byName, holder.name, register) : undefined;
      if (!holder || !at || at.r.reset === undefined) continue;
      // Only where the code uses the peripheral at all.
      const mine = new Set([...instances, holder.name].map((x) => x.toUpperCase()));
      if (!uses.some((u) => mine.has(u.instance.toUpperCase()))) continue;
      const holderWritten = uses.find((u) => u.instance.toUpperCase() === holder.name.toUpperCase())?.instance ?? holder.name;
      out.push({
        peripheral: kind, instances,
        selector,
        setting: { instance: holder.name, register, mask, reset: (at.r.reset & mask) >>> 0, settings },
        names: { ...namesOn(uses, controller.name, selector.register, selectorRegister, vendor), ...namesOn(uses, holderWritten, register, at.r, vendor) },
      });
    }
  }
  return out.slice(0, 16);
}

/** A register's name as the code writes it after the arrow: without its peripheral's name, or its kind's, in front. */
const ownRegister = (p: { name: string }, register: string) => register.toUpperCase().replace(new RegExp(`^(?:${escapeRe(p.name)}|${escapeRe(p.name.replace(/\d+$/, ""))})_`, "i"), "");

/** Without a vendor header: a name formed as CMSIS forms them (PERIPH_REG_FIELD, _Msk, _Pos) of a field the SVD has in this register. */
function svdNumber(fields: FieldInfo[], register: string, name: string): number | undefined {
  const m = new RegExp(`^[A-Z][A-Z0-9]*?_${escapeRe(register)}_([A-Z0-9_]+?)(_Pos|_Msk)?$`).exec(name);
  const f = m && fields.find((x) => x.name.toUpperCase() === m[1]);
  if (!m || !f || f.offset === undefined || !f.width) return undefined;
  return m[2] === "_Pos" ? f.offset : (2 ** f.width - 1) * 2 ** f.offset;
}

/**
 * What a number in a selection field is called on the instance written. Where two instances share a field
 * (DMAMUX1, DMAMUX2) the names of this instance only; where the driver header's own notes limit a name to some
 * instances (the same number is one timer's trigger on DAC3 and another's on DAC1), the names for this instance
 * only, with the others kept apart as `elsewhere`. The notes decide only for an instance written as they write
 * them (DAC1, not a pointer or an alias): otherwise every name stands, as where the header has no such notes.
 */
export function resolveValue(m: Pick<VendorMeanings, "values">, base: string, value: number, instance: string): { own: string; hits: FieldValue[]; elsewhere: FieldValue[]; all: FieldValue[] } {
  const own = instance.replace(/_.*$/, "").toUpperCase();
  const list = m.values.get(base) ?? [];
  const ofOwn = (v: FieldValue) => v.name.includes(`_${own}_`);
  const valued = list.filter((v) => v.value === value);
  const same = own && valued.some(ofOwn) ? valued.filter(ofOwn) : valued;
  const mine = own && valued.length ? list.filter((v) => ofOwn(v) || !list.some(ofOwn)) : list;
  // The notes speak of instances of one peripheral by number: they apply where the instance written is one of that kind.
  const kinds = new Set(list.flatMap((v) => v.only ?? []).map((x) => x.replace(/\d+$/, "")));
  const decides = /\d$/.test(own) && kinds.has(own.replace(/\d+$/, ""));
  const here = (v: FieldValue) => !decides || !v.only || v.only.includes(own);
  return { own, hits: same.filter(here), elsewhere: same.filter((v) => !here(v)), all: mine.filter(here) };
}

/** A selection the code writes, with what the vendor's driver calls the number on that instance and what it draws on. */
export interface Selection {
  file: string;
  line: number;
  instance: string;
  register: string;
  /** The field, by its name in the device header: DAC_CR_TSEL1. */
  field: string;
  value: number;
  /** The driver's name or names for the number on this instance, with the driver's words. */
  names: { name: string; text: string; only?: string[] }[];
  /** The same number's names on other instances, by the driver's notes. */
  elsewhere?: { name: string; only: string[] }[];
  /** Other peripherals of this chip every one of those names carries (TIM8 in …_EXT_TIM8_TRGO): what the selection draws on. */
  sources: { peripheral: string; /** The bit that starts its counter, where the driver has a function that does only that. */ start?: { bit: string; register: string; text: string } }[];
}

/** A field of a register the code writes whose settings the vendor's driver lists, for the check of a value none of them names. */
export interface FieldSettings {
  instance: string;
  register: string;
  /** Numbers of the names the code uses on this register. */
  names: Record<string, number>;
  /** The register's value after reset, where the SVD gives it. */
  reset?: number;
  fields: { name: string; offset: number; width: number; values: { value: number; name: string }[]; /** Values the SVD itself describes. */ svd?: number[] }[];
}

/**
 * The selections the code writes (a number in a field whose values the vendor's driver names), resolved for the
 * instance written, and the registers it writes with the settings the driver lists for their fields. Data for the
 * conductor's checks; nothing is judged here.
 */
export function selectionsOf(map: Map<string, SvdPeripheral> | undefined, m: VendorMeanings | undefined, uses: RegisterUse[]): { selections: Selection[]; settings: FieldSettings[] } {
  if (!m) return { selections: [], settings: [] };
  const kindOf = (inst: string) => inst.replace(/_.*$/, "").replace(/\d+$/, "");
  const peripherals = new Set([...(map?.values() ?? [])].map((p) => p.name.toUpperCase()));
  const byName = new Map([...(map?.values() ?? [])].map((p) => [p.name.toUpperCase(), p]));
  // The bit that starts a counter, per peripheral kind: a driver function that only sets one bit and says it enables the counter.
  const startOf = (kind: string) => {
    for (const [bit, b] of m.bits) {
      if (!bit.startsWith(`${kind}_`) || !b.set || !/^Enable\b[^()]*\bcounter\b/i.test(b.set)) continue;
      return { bit, register: bit.split("_")[1]!, text: b.set };
    }
    return undefined;
  };
  const selections: Selection[] = [];
  const add = (u: RegisterUse, base: string, value: number) => {
    const r = resolveValue(m, base, value, u.instance);
    if (!r.hits.length && !r.elsewhere.length) return;
    // What every name for the number on this instance names, in the part of the name that tells it from the field's
    // other values (TIM8 in …_EXT_TIM8_TRGO; not USART1 in a list that is all …_USART1_CLKSOURCE_…): parts that are
    // peripherals of this chip.
    const parts = r.all.map((v) => v.name.split("_"));
    let shared = 0;
    while (parts.length > 1 && parts.every((x) => x.length > shared + 1 && x[shared] === parts[0]![shared])) shared++;
    const partsOf = (name: string) => (parts.length > 1 ? name.split("_").slice(shared) : []).filter((x) => peripherals.has(x) && x !== r.own && x !== u.instance.toUpperCase());
    const common = r.hits.length ? partsOf(r.hits[0]!.name).filter((x) => r.hits.every((h) => partsOf(h.name).includes(x))) : [];
    selections.push({
      file: u.file, line: u.line, instance: u.instance, register: u.register, field: base, value,
      names: r.hits.slice(0, 4).map((h) => ({ name: h.name, text: h.text, ...(h.only ? { only: h.only } : {}) })),
      ...(r.elsewhere.length ? { elsewhere: r.elsewhere.slice(0, 4).map((e) => ({ name: e.name, only: e.only! })) } : {}),
      sources: [...new Set(common)].map((x) => { const start = startOf(kindOf(x)); return { peripheral: x, ...(start ? { start } : {}) }; }),
    });
  };
  const settings = new Map<string, FieldSettings>();
  for (const u of uses) {
    const kind = kindOf(u.instance);
    const reg = u.register.replace(/\[\d+\]$/, "");
    const cleared = new Set(u.cleared ?? []);
    const byField = new Map<string, { value: number; pos: number }>();
    for (const n of u.names) {
      if (/_Pos$/.test(n)) continue;
      const f = m.fieldOf(n), v = m.evaluate(n);
      if (!f || v === undefined || (f.mask & (f.mask - 1)) === 0 || n === f.base || /_Msk$/.test(n) || cleared.has(n)) continue;
      const e = byField.get(f.base) ?? { value: 0, pos: f.pos };
      e.value |= v & f.mask;
      byField.set(f.base, e);
    }
    for (const [base, e] of byField) add(u, base, (e.value >>> 0) >>> e.pos);
    for (const v of u.values) {
      const base = [`${kind}_${reg}_${v.field}`, ...[...m.values.keys()].filter((k) => k.startsWith(`${kind}_`) && k.endsWith(`_${v.field}`))].find((k) => m.values.has(k));
      if (base) add(u, base, v.value);
    }
    // The settings of this register's fields, for a register the code writes whole or puts a number into.
    const key = `${u.instance}->${u.register}`;
    if ((u.whole || u.values.length) && !settings.has(key)) {
      const fields: FieldSettings["fields"] = [];
      const p = byName.get(u.instance.toUpperCase());
      const views = (p?.registers ?? []).filter((r) => r.name.toUpperCase().replace(new RegExp(`^(?:${escapeRe(p!.name)}|${escapeRe(p!.name.replace(/\d+$/, ""))})_`, "i"), "") === reg.toUpperCase());
      const svdReg = views.length === 1 ? views[0] : undefined;
      for (const base of [...m.values.keys()].filter((k) => k.startsWith(`${kind}_${reg}_`))) {
        const f = m.fieldOf(base);
        if (!f) continue;
        const width = Math.round(Math.log2((f.mask >>> f.pos) + 1));
        const all = resolveValue(m, base, 0, u.instance).all;
        if (!all.length || all.length > 64 || !Number.isInteger(width) || width < 1) continue;
        const name = base.split("_").slice(2).join("_");
        const svd = svdReg?.fieldInfo?.find((x) => x.name.toUpperCase() === name.toUpperCase())?.values?.map((x) => x.value);
        fields.push({ name, offset: f.pos, width, values: all.map((v) => ({ value: v.value, name: v.name })), ...(svd?.length ? { svd: svd.slice(0, 64) } : {}) });
      }
      if (fields.length) settings.set(key, { instance: u.instance, register: u.register, names: {}, ...(svdReg?.reset !== undefined ? { reset: svdReg.reset } : {}), fields: fields.slice(0, 32) });
    }
  }
  // The numbers of every name the code uses on those registers, so that what a whole write leaves a field at can be worked out.
  for (const u of uses) {
    const s = settings.get(`${u.instance}->${u.register}`);
    if (!s) continue;
    for (const n of u.names) {
      if (n in s.names) continue;
      const v = m.evaluate(n);
      if (v !== undefined && Number.isFinite(v)) s.names[n] = v >>> 0;
    }
  }
  return { selections: selections.slice(0, 200), settings: [...settings.values()].slice(0, 60) };
}

/**
 * What each register access in the code means, in the vendor's words: the value of each field it writes, by the
 * names of ST's LL drivers and the SVD's description, what setting or clearing each bit does, and selection fields
 * of the register the code leaves at a reset value that selects software or nothing. Used to compare comments and
 * intent with what the code really does; it judges nothing itself.
 */
export function describeRegisterUses(map: Map<string, SvdPeripheral> | undefined, m: VendorMeanings | undefined, uses: RegisterUse[]): string[] {
  if (!m) return [];
  const out: string[] = [];
  const kindOf = (inst: string) => inst.replace(/_.*$/, "").replace(/\d+$/, "");
  const byName = new Map([...(map?.values() ?? [])].map((p) => [p.name.toUpperCase(), p]));
  const svdField = (u: RegisterUse, field: string) => {
    const p = byName.get(u.instance.toUpperCase()) ?? byName.get(u.instance.replace(/_.*$/, "").toUpperCase());
    if (!p) return undefined;
    const regs = p.registers.length ? p.registers : p.derivedFrom ? map?.get(p.derivedFrom)?.registers ?? [] : [];
    const reg = u.register.toUpperCase().replace(/\[\d+\]$/, "");
    const views = regs.filter((r) => r.name.toUpperCase().replace(new RegExp(`^(?:${escapeRe(p.name)}|${escapeRe(p.name.replace(/\d+$/, ""))})_`, "i"), "").replace(/_(?:ALTERNATE|INPUT|OUTPUT)$/i, "") === reg);
    return views.flatMap((v) => v.fieldInfo ?? []).find((f) => f.name.toUpperCase() === field.toUpperCase());
  };
  const meaning = (base: string, value: number, instance = "") => {
    const r = resolveValue(m, base, value, instance);
    const hits = r.hits.slice(0, 3);
    if (!hits.length) {
      // Named, but by the driver's notes only for other instances: on this one the number has no name.
      if (r.elsewhere.length) return ` (no LL value of the vendor's has this number on ${r.own}: ${r.elsewhere.map((e) => `${e.name} is only available on ${e.only!.join(", ")}`).join("; ")})`;
      return m.values.get(base)?.length ? " (no LL value of the vendor's has this number)" : "";
    }
    // The field's other named values, where they are few: a comment that names one of them beside this number is wrong.
    const rest = r.all.filter((v) => v.value !== value);
    const others = rest.length && rest.length <= 40 ? ` [the field's other values: ${rest.map((v) => `${v.value} = ${v.name}`).join("; ")}]` : "";
    // The same number under another name on other instances: what a comment written for those would say.
    const apart = r.elsewhere.length ? ` [on ${r.own}, by the notes in the vendor's driver header; the same number on other instances: ${r.elsewhere.map((e) => `${e.name} (only on ${e.only!.join(", ")})`).join("; ")}]` : "";
    return ` (${hits.map((h) => `${h.name}${h.text ? `: ${h.text}` : ""}`).join(" | ")})${others}${apart}`;
  };
  const fieldName = (base: string) => base.split("_").slice(2).join("_");
  // What the SVD says the number written selects ("PLLR = 4" for the value 1): a field's number is often not the
  // quantity it stands for, and a comment that confuses the two is a wrong clock.
  const svdValue = (u: RegisterUse, field: string, value: number) => {
    const all = svdField(u, field)?.values ?? [];
    const hit = all.find((v) => v.value === value)?.description;
    if (!hit) return "";
    // The field's other values, where they are few: what the number meant may be one of them.
    const others = all.length <= 16 ? all.filter((v) => v.value !== value).map((v) => `${v.value} = "${v.description.slice(0, 60)}"`) : [];
    return `; the SVD says the value ${value} selects: "${hit.slice(0, 90)}"${others.length ? ` [other values: ${others.join("; ")}]` : ""}`;
  };
  // Which fields each register is given anywhere in the same file.
  const touched = new Map<string, Set<string>>();
  for (const u of uses) {
    const key = `${u.file}|${u.instance}|${u.register}`;
    const set = touched.get(key) ?? new Set<string>();
    for (const n of u.names) { const f = m.fieldOf(n); if (f) set.add(f.base); }
    for (const v of u.values) set.add(v.field);
    if (u.raw !== undefined) set.add("*");
    touched.set(key, set);
  }
  const reported = new Set<string>();
  for (const u of uses) {
    const parts: string[] = [];
    const kind = kindOf(u.instance);
    const reg = u.register.replace(/\[\d+\]$/, "");
    const cleared = new Set(u.cleared ?? []);
    // Named values and bits, by field.
    const byField = new Map<string, { value: number; names: string[]; mask: number; pos: number }>();
    for (const n of u.names) {
      if (/_Pos$/.test(n)) continue;
      const f = m.fieldOf(n);
      const v = m.evaluate(n);
      if (!f || v === undefined) continue;
      const single = (f.mask & (f.mask - 1)) === 0;
      if (single) {
        const b = m.bits.get(f.base);
        const desc = svdField(u, fieldName(f.base))?.description;
        // What this statement does with the bit, in the vendor's words; both directions where the bit is only tested.
        const does = cleared.has(n) ? (b?.clear ? `cleared here = ${b.clear}` : "cleared here") : (b?.set ? `set = ${b.set}` : "");
        const other = !cleared.has(n) && b?.clear && /\b(?:Enable|Disable)\b/.test(b.clear) && !/\bDisable\b/.test(b.clear) ? `(clearing it would: ${b.clear})` : "";
        const text = [does, other, desc ? `SVD: "${desc.slice(0, 70)}"` : ""].filter(Boolean).join("; ");
        if (text) parts.push(`${f.base}: ${text}`);
        continue;
      }
      if (n === f.base || /_Msk$/.test(n) || cleared.has(n)) continue;
      const e = byField.get(f.base) ?? { value: 0, names: [], mask: f.mask, pos: f.pos };
      e.value |= v & f.mask;
      e.names.push(n);
      byField.set(f.base, e);
    }
    for (const [base, e] of byField) {
      const value = (e.value >>> 0) >>> e.pos;
      const desc = svdField(u, fieldName(base))?.description;
      parts.push(`${base} = ${value} from ${e.names.join(" | ")}${meaning(base, value, u.instance)}${desc ? `; SVD: "${desc}"` : ""}${svdValue(u, fieldName(base), value)}`);
    }
    // Numbers shifted into a field.
    for (const v of u.values) {
      const base = [`${kind}_${reg}_${v.field}`, ...[...m.values.keys()].filter((k) => k.startsWith(`${kind}_`) && k.endsWith(`_${v.field}`))].find((k) => m.values.has(k)) ?? `${kind}_${reg}_${v.field}`;
      const desc = svdField(u, v.field)?.description;
      parts.push(`${v.field} = ${v.value}${meaning(base, v.value, u.instance)}${desc ? `; SVD: "${desc}"` : ""}${svdValue(u, v.field, v.value)}`);
    }
    // A plain number for the whole register: each field with named values, decoded.
    if (u.raw !== undefined) {
      // The header's name for the register may stand for several (DMAMUX_CxCR for CCR of each channel).
      const sameReg = (k: string) => { const r = k.split("_")[1]!; return r === reg || (r.includes("x") && new RegExp(`^${escapeRe(r).replace(/x/g, "\\w*")}$`).test(reg)); };
      for (const base of [...m.values.keys()].filter((k) => k.startsWith(`${kind}_`) && sameReg(k))) {
        const f = m.fieldOf(base);
        if (!f) continue;
        const value = ((u.raw & f.mask) >>> 0) >>> f.pos;
        const hit = meaning(base, value, u.instance);
        if (value !== 0 && hit) parts.push(`${fieldName(base)} = ${value}${hit}`);
      }
    }
    // Selection fields of this register the file never sets, whose reset value selects software or nothing.
    const key = `${u.file}|${u.instance}|${u.register}`;
    const seen = touched.get(key)!;
    if (!seen.has("*") && (u.names.length || u.values.length) && !reported.has(key)) {
      reported.add(key);
      for (const base of [...m.values.keys()].filter((k) => k.startsWith(`${kind}_${reg}_`))) {
        if (seen.has(base) || [...seen].some((s) => base.endsWith(`_${s}`))) continue;
        const zero = (m.values.get(base) ?? []).find((v) => v.value === 0);
        if (zero && /software|SW start/i.test(`${zero.name} ${zero.text}`)) parts.push(`${fieldName(base)} is not set anywhere in ${u.file}: it stays 0 (${zero.name}${zero.text ? `: ${zero.text}` : ""})`);
      }
    }
    if (parts.length) out.push(`${u.file}:${u.line} ${u.instance}->${u.register}: ${parts.join("; ")}`);
  }
  return out.slice(0, 120);
}

/**
 * The code's register accesses checked against the SVD, where the SVD settles it: a CMSIS bit name used on a register
 * whose field list does not have it (while another register of the peripheral does); a value written into a field
 * that does not fit, or that the SVD lists as forbidden, or (for a field whose values the SVD lists in full) is not one
 * of them. Instances the SVD does not describe as a peripheral (DMA channels, say) are left alone.
 */
export function checkRegisterUses(map: Map<string, SvdPeripheral>, uses: RegisterUse[]): string[] {
  const out: string[] = [];
  // SVD names may have small letters (ADC12_Common); the code writes them in capitals (ADC12_COMMON).
  const byName = new Map([...map.values()].map((p) => [p.name.toUpperCase(), p]));
  for (const u of uses) {
    const p = byName.get(u.instance.toUpperCase());
    if (!p) continue;
    const regs = p.registers.length ? p.registers : p.derivedFrom ? map.get(p.derivedFrom)?.registers ?? [] : [];
    const bare = (r: string) => r.toUpperCase().replace(new RegExp(`^(?:${escapeRe(p.name)}|${escapeRe(p.name.replace(/\d+$/, ""))})_`, "i"), "").replace(/_(?:ALTERNATE|INPUT|OUTPUT)$/i, "");
    const reg = u.register.toUpperCase().replace(/\[\d+\]$/, "");
    // An array element (PIN_CNF[13]) is its own register where the SVD's array was read into one per element.
    const indexed = u.register.toUpperCase();
    const views = regs.filter((r) => bare(r.name) === indexed).length ? regs.filter((r) => bare(r.name) === indexed) : regs.filter((r) => bare(r.name) === reg);
    if (!views.length) continue;
    const fieldsHere = new Set(views.flatMap((v) => v.fields.map((f) => f.toUpperCase())));
    const where = (field: string) => [...new Set(regs.filter((r) => r.fields.some((f) => f.toUpperCase() === field)).map((r) => bare(r.name)))];
    for (const n of u.names) {
      const m = /^[A-Z][A-Z0-9]*?_([A-Z][A-Z0-9]*)_([A-Z][A-Z0-9]*?)(?:_Pos|_Msk|_\d+|_[A-Z][A-Z0-9]*)?$/.exec(n);
      if (!m || m[1] !== reg) {
        // A name of another register of this peripheral, used on this one: TIM_DIER_UIE written to TIM2->CR1. The
        // ending is how the vendor's header names a field's mask and position (_Msk and _Pos, or _MASK and _SHIFT).
        const other = /^[A-Z][A-Z0-9]*?_([A-Z][A-Z0-9]*)_([A-Z][A-Z0-9]*?)(?:_Pos|_Msk|_MASK|_SHIFT|_\d+)?$/.exec(n);
        if (other && other[1] !== reg && regs.some((r) => bare(r.name) === other[1]) && !fieldsHere.has(other[2]!) && where(other[2]!).includes(other[1]!)) {
          out.push(`${u.file}:${u.line} uses ${n} on ${u.instance}->${u.register}, but ${other[2]} is a field of ${other[1]}, not ${reg} (SVD).`);
        }
        continue;
      }
    }
    for (const v of u.values) {
      const f = views.flatMap((x) => x.fieldInfo ?? []).find((x) => x.name.toUpperCase() === v.field);
      if (!f) {
        const homes = where(v.field);
        if (homes.length) out.push(`${u.file}:${u.line} writes ${v.field} through ${u.instance}->${u.register}, but ${v.field} is in ${homes.join(", ")} (SVD).`);
        continue;
      }
      if (f.width && v.value > 2 ** f.width - 1) {
        out.push(`${u.file}:${u.line} writes ${v.value} into ${u.instance}->${u.register} ${f.name}, a ${f.width}-bit field (at most ${2 ** f.width - 1}).`);
        continue;
      }
      if (f.values?.length) {
        const named = f.values.find((x) => x.value === v.value);
        const good = f.values.filter((x) => !reservedWording(x.description));
        const complete = 2 ** f.width <= 8 || f.values.length >= 2 ** f.width / 2;
        // The value the register resets to is legal even where the description lists only the others.
        const view = views.find((x) => (x.fieldInfo ?? []).includes(f));
        const isReset = view?.reset !== undefined && f.offset !== undefined && f.width ? Math.floor(view.reset / 2 ** f.offset) % 2 ** f.width === v.value : false;
        const list = good.slice(0, 8).map((x) => `${x.value} ${x.description}`).join("; ");
        if (named && reservedWording(named.description)) out.push(`${u.file}:${u.line} writes ${v.value} into ${u.instance}->${u.register} ${f.name}; the SVD says "${named.description}". Values: ${list}.`);
        else if (!named && complete && !isReset) out.push(`${u.file}:${u.line} writes ${v.value} into ${u.instance}->${u.register} ${f.name}, which is not one of its values (${list}).`);
      }
    }
  }
  return [...new Set(out)];
}

// ── Packs ────────────────────────────────────────────────────────────────────────────────────

/**
 * In a pack description (.pdsc): the SVD path for the first device whose name starts with the part number, and the
 * chip's maker: the Dvendor of the nearest family, subfamily or device ("STMicroelectronics:13" -> STMicroelectronics),
 * not the pack's publisher (Keil publishes ST's packs), which is taken only where no Dvendor is given.
 */
export function svdInPdsc(pdsc: string, part: string): { device: string; svd: string; vendor?: string } | undefined {
  const want = part.toUpperCase();
  const publisher = /<vendor>\s*([^<]+?)\s*<\/vendor>/.exec(pdsc)?.[1];
  // Walk families, subfamilies and devices, remembering the nearest SVD and maker declared above each device.
  const stack: { svd?: string; maker?: string }[] = [];
  let svd: string | undefined, maker: string | undefined;
  const makerIn = (attrs: string) => /\bDvendor="([^":]+)/.exec(attrs)?.[1]?.trim();
  const found = (device: string, at: string, own?: string) => { const vendor = own ?? maker ?? publisher; return { device, svd: at, ...(vendor ? { vendor } : {}) }; };
  const re = /<(family|subFamily|device)\b([^>]*?)(\/?)>|<\/(family|subFamily|device)>|<debug\b[^>]*\bsvd="([^"]+)"/g;
  let m: RegExpExecArray | null;
  let current: { name: string; svd?: string } | undefined;
  // A device name covers the part when one begins the other. A small "x" in a pack's device name stands for any
  // one character, wherever it is: at the end (ST's STM32G431RBTx) or in the middle (NXP's MK64FN1M0xxx12, which
  // is the MK64FN1M0VLL12 and its sister packages).
  const matches = (name: string) => {
    const n = name.trim().replace(/X+$/i, "");
    if (!n) return false;
    for (let i = 0; i < Math.min(n.length, want.length); i++) if (n[i] !== "x" && n[i]!.toUpperCase() !== want[i]) return false;
    return true;
  };
  while ((m = re.exec(pdsc))) {
    if (m[1]) {
      const name = /\bD(?:family|subFamily|name)="([^"]+)"/.exec(m[2] ?? "")?.[1] ?? "";
      if (m[3]) {
        // <device Dname="…"/>: a device with nothing of its own.
        if (m[1] === "device" && matches(name) && svd) return found(name, svd, makerIn(m[2] ?? ""));
        continue;
      }
      stack.push({ svd, maker });
      maker = makerIn(m[2] ?? "") ?? maker;
      if (m[1] === "device") current = { name };
    } else if (m[4]) {
      if (m[4] === "device" && current) {
        const at = current.svd ?? svd;
        if (matches(current.name) && at) return found(current.name, at);
        current = undefined;
      }
      ({ svd, maker } = stack.pop() ?? {});
    } else if (m[5]) {
      if (current) current.svd = m[5];
      else svd = m[5];
    }
  }
  return undefined;
}

/**
 * In a pack description (.pdsc): the vendor's series name for a device, as the pack groups it. The family the
 * device stands under ("STM32G4 Series" -> STM32G4, "nRF51 Series" -> nRF51), else its subfamily.
 */
export function familyInPdsc(pdsc: string, device: string): string | undefined {
  let family: string | undefined, sub: string | undefined;
  for (const m of pdsc.matchAll(/<(family|subFamily|device)\b([^>]*?)\/?>|<\/(family|subFamily)>/g)) {
    if (m[3] === "family") family = sub = undefined;
    else if (m[3] === "subFamily") sub = undefined;
    else if (m[1] === "family") family = /\bDfamily="([^"]+)"/.exec(m[2] ?? "")?.[1];
    else if (m[1] === "subFamily") sub = /\bDsubFamily="([^"]+)"/.exec(m[2] ?? "")?.[1];
    else if (m[1] === "device" && /\bDname="([^"]+)"/.exec(m[2] ?? "")?.[1] === device) return seriesName(family ?? sub);
  }
  return undefined;
}

/** A series name without the word that only says it is one: "STM32G4 Series" -> STM32G4. */
const seriesName = (name?: string): string | undefined => name?.replace(/\s+(?:series|family)$/i, "").trim().slice(0, 40) || undefined;

/** A pack's vendor, name or version as a plain word: letters, digits and . _ + -, never a folder or "..". */
const packWord = (x: string): boolean => /^[A-Za-z0-9][A-Za-z0-9._+-]{0,79}$/.test(x) && !x.includes("..");

/**
 * The place of a file inside a pack, as its description names it ("SVD/STM32G431.svd", or the Windows way), as a
 * path that stays inside the pack: no "..", no absolute path, nothing an unpacking tool could read as an option
 * or a pattern. Undefined for anything else: a pack description is a downloaded file.
 */
export function packMember(named: string): string | undefined {
  const member = named.trim().replace(/\\/g, "/").replace(/^\.\//, "");
  if (!/^[A-Za-z0-9_][A-Za-z0-9_ .+()-]*(?:\/[A-Za-z0-9_][A-Za-z0-9_ .+()-]*)*$/.test(member) || member.split("/").some((seg) => seg.includes("..")) || member.length > 300) return undefined;
  return member;
}

/** Pack names that may hold a part, from Arm's index: those whose name starts like the part does. */
export function packCandidates(index: string, part: string): { url: string; vendor: string; name: string; version: string }[] {
  const p = part.toUpperCase();
  const out: { url: string; vendor: string; name: string; version: string; score: number }[] = [];
  for (const m of index.matchAll(/<pdsc\b([^>]*)\/?>/g)) {
    const a = (k: string) => new RegExp(`\\b${k}="([^"]*)"`).exec(m[1]!)?.[1] ?? "";
    const name = a("name");
    if (!/_DFP$|DeviceFamilyPack/i.test(name)) continue;
    // "STM32G4xx_DFP" -> STM32G4; "nRF_DeviceFamilyPack" -> NRF.
    const stem = name.toUpperCase().replace(/_DFP$|_DEVICEFAMILYPACK$/, "").replace(/X+$/, "");
    // "STM32G4xx_DFP" serves STM32G431RB; "MK64F12_DFP" serves MK64FN1M0VLL12; the longest shared start wins.
    let n = 0;
    while (n < stem.length && n < p.length && stem[n] === p[n]) n++;
    // The whole stem must match, except trailing digits (NXP's "MK64F12" serves "MK64FN1M0VLL12").
    if (!(n >= 3 && (n === stem.length || /^\d+$/.test(stem.slice(n))))) continue;
    // The index is a downloaded file. Its entries name where a pack is fetched from and the file it is kept in, so
    // only an https address is followed, and only names that are plain file names are used (no folders, no "..").
    const url = a("url"), vendor = a("vendor"), version = a("version");
    if (!/^https:\/\/[A-Za-z0-9.-]+(?::\d+)?(?:\/[^\s"<>\\]*)?$/.test(url) || ![vendor, name, version].every(packWord)) continue;
    out.push({ url, vendor, name, version, score: n });
  }
  return out.sort((x, y) => y.score - x.score).slice(0, 3).map(({ score: _s, ...rest }) => rest);
}

// ── Pins (ST open pin data) ──────────────────────────────────────────────────────────────────

/**
 * Whether a pin-data file name such as "STM32G431R(6-8-B)Tx" covers the part; a part without a package matches any.
 * An ordering code may go on past the file's name with its packing and options (STM32G431RBT6TR, TR for tape and
 * reel): up to three such letters are passed over, and `ignored` says which, so a file that names them wins.
 */
export function pinFileMatches(fileName: string, part: string): { full: boolean; ignored?: string } | undefined {
  const exact = pinFileMatchesExactly(fileName, part);
  if (exact) return exact;
  const want = part.toUpperCase();
  for (let cut = 1; cut <= 3 && want.length - cut > 9; cut++) {
    const hit = pinFileMatchesExactly(fileName, want.slice(0, -cut));
    if (hit?.full && /^[A-Z0-9]+$/.test(want.slice(-cut))) return { full: true, ignored: want.slice(-cut) };
  }
  return undefined;
}

function pinFileMatchesExactly(fileName: string, part: string): { full: boolean } | undefined {
  const name = fileName.replace(/\.xml$/, "");
  const want = part.toUpperCase();
  let i = 0;
  for (let k = 0; k < name.length && i < want.length; ) {
    if (name[k] === "(") {
      const end = name.indexOf(")", k);
      const choices = name.slice(k + 1, end).split("-");
      if (!choices.includes(want[i]!)) return undefined;
      i++;
      k = end + 1;
    } else if (name[k] === "x") {
      i++;
      k++;
    } else {
      if (name[k]!.toUpperCase() !== want[i]) return undefined;
      i++;
      k++;
    }
  }
  return i >= want.length ? { full: i >= name.replace(/\([^)]*\)/g, "_").length } : undefined;
}

/** Pins and their signals from an ST pin-data file. "PC14-OSC32_IN" is pin PC14. */
export function parsePinData(xml: string): { package?: string; pins: Record<string, string[]>; peripherals: string[] } {
  const pins: Record<string, string[]> = {};
  for (const m of xml.matchAll(/<Pin\b[^>]*?\bName="([^"]+)"[^>]*?(?:\/>|>([\s\S]*?)<\/Pin>)/g)) {
    const pin = m[1]!.split(/[-\s/]/)[0]!;
    if (!/^P[A-Z]\d{1,2}$/.test(pin)) continue;
    pins[pin] = [...(m[2] ?? "").matchAll(/<Signal\b[^>]*\bName="([^"]+)"/g)].map((s) => s[1]!).filter((s) => s !== "GPIO");
  }
  const peripherals = [...xml.matchAll(/<IP\b[^>]*\bInstanceName="([^"]+)"/g)].map((m) => m[1]!);
  return { package: /<Mcu\b[^>]*\bPackage="([^"]+)"/.exec(xml)?.[1], pins, peripherals };
}

/**
 * Alternate-function numbers from an ST GPIO data file (mcu/IP/GPIO-*_Modes.xml):
 * <GPIO_Pin Name="PA5"> <PinSignal Name="TIM2_CH1"> … <PossibleValue>GPIO_AF1_TIM2</PossibleValue>.
 * Families that select signals by remapping instead (STM32F1) have no AF numbers: the result is empty.
 */
export function parseGpioModes(xml: string): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const m of xml.matchAll(/<GPIO_Pin\b[^>]*\bName="([^"]+)"[^>]*>([\s\S]*?)<\/GPIO_Pin>/g)) {
    const pin = m[1]!.split(/[-\s/]/)[0]!;
    if (!/^P[A-Z]\d{1,2}$/.test(pin)) continue;
    for (const s of m[2]!.matchAll(/<PinSignal\b[^>]*\bName="([^"]+)"[^>]*>([\s\S]*?)<\/PinSignal>/g)) {
      const af = /GPIO_AF(\d{1,2})_/.exec(s[2]!)?.[1];
      if (af !== undefined) (out[pin] ??= {})[s[1]!] = Number(af);
    }
  }
  return out;
}

/** Registers and fields of some peripherals of an SVD, with the clock-enable bits of others (see Devices.registers). */
function registersOf(map: Map<string, SvdPeripheral>, names: string[], enables: string[]): PeripheralRegisters[] {
  const sets = names
    .map((n) => map.get(n.toUpperCase()) ?? [...map.values()].find((p) => p.name.toUpperCase() === n.toUpperCase()))
    .filter((p): p is SvdPeripheral => Boolean(p))
    // Some SVDs prefix register names with the peripheral ("TIM2_CR1"); code writes TIM2->CR1.
    .map((p) => ({ peripheral: p.name, ...(p.base ? { base: p.base } : {}), ...(p.description ? { description: p.description } : {}), registers: p.registers.map((r) => ({ ...r, name: r.name.startsWith(`${p.name}_`) ? r.name.slice(p.name.length + 1) : r.name })), ...(p.interrupts.length ? { interrupts: p.interrupts } : {}) }));
  // The clock-enable bits of the peripherals in use, from the clock controller: which register holds each varies by family.
  // The controller is the one the SVD shows (see clockControl): RCC on ST's chips, another name elsewhere.
  const control = enables.length ? clockControl(map) : undefined;
  const ctl = control ? map.get(control.controller) : undefined;
  if (control && ctl && !sets.some((x) => x.peripheral === ctl.name)) {
    const wanted = new Set(enables.map((e) => e.toUpperCase()));
    // Each register with only the enable bits asked for, and where they are.
    const only = (r: SvdRegister, keep: (f: string) => boolean) => {
      const fields = r.fields.filter(keep);
      const info = r.fieldInfo?.filter((f) => fields.includes(f.name));
      return { name: ownName(ctl, r.name), fields, ...(info?.length ? { fieldInfo: info } : {}), ...(r.offset !== undefined ? { offset: r.offset } : {}), ...(r.reset !== undefined ? { reset: r.reset } : {}) };
    };
    const registers = control.convention === "suffix"
      ? ctl.registers
        .map((r) => only(r, (f) => enableMatches(f, enables)))
        // A per-core copy (C1_APB2ENR) is left out where the plain register holds the same bits.
        .filter((r) => r.fields.length && /EN/.test(r.name) && !/SMEN|LPEN/.test(r.name) && !(CORE_COPY.test(r.name) && ctl.registers.some((x) => ownName(ctl, x.name) === r.name.replace(CORE_COPY, ""))))
      : ctl.registers
        .map((r) => only(r, (f) => control.gates.some((g) => g.register === ownName(ctl, r.name) && g.field === f && wanted.has(g.peripheral.toUpperCase()))))
        .filter((r) => r.fields.length);
    if (registers.length) sets.push({ peripheral: ctl.name, description: `clock enables for ${enables.join(", ")}`, registers });
  }
  return sets;
}

// ── The service ──────────────────────────────────────────────────────────────────────────────

/** An SVD and where it came from. */
type SvdFound = { xml: string; device: string; vendor?: string; family?: string; origin: string };
type Fetch = (url: string) => Promise<{ ok: boolean; status: number; /** The address that answered, after redirects. */ url?: string; text(): Promise<string>; arrayBuffer(): Promise<ArrayBuffer> }>;

/** The most a description file may hold (an SVD, a pack index, a pack description, a pin file): the largest real ones are under 30 MB. */
const MAX_TEXT_BYTES = 64 * 1024 * 1024;
/** The most a whole CMSIS pack may hold. The largest packs published are a few hundred MB. */
const MAX_PACK_BYTES = 1536 * 1024 * 1024;

/** A body read to its end, or given up with a plain reason once it is larger than `max`: a server is not trusted to stop. */
async function bodyWithin(res: Response, max: number, host: string): Promise<Uint8Array> {
  const said = Number(res.headers.get("content-length") ?? 0);
  const tooLarge = () => new Said(`${host} sent more than ${Math.round(max / (1024 * 1024))} MB, which is no file of the kind asked for; it was not kept`);
  if (said > max) { await res.body?.cancel().catch(() => undefined); throw tooLarge(); }
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > max) throw tooLarge();
    parts.push(chunk);
  }
  return Buffer.concat(parts);
}

/** The usual fetch: a minute at most, and a body no larger than a description file is. */
const plainFetch: Fetch = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  const host = /^https?:\/\/([^/]+)/.exec(url)?.[1] ?? url;
  let body: Promise<Uint8Array> | undefined;
  const read = () => (body ??= bodyWithin(res, MAX_TEXT_BYTES, host));
  return { ok: res.ok, status: res.status, url: res.url, text: async () => Buffer.from(await read()).toString("utf8"), arrayBuffer: async () => { const b = await read(); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; } };
};

/** Whether this machine is set up to reach the network through a proxy. */
const proxySet = (): boolean => Boolean(process.env.HTTPS_PROXY || process.env.https_proxy || process.env.ALL_PROXY || process.env.all_proxy);
const run = promisify(execFile);

/**
 * An ST part number as ST names its files: the family its repositories are named after (g4, f1, wb) and the start
 * of its device header's name (stm32g431, stm32l4r5, stm32wb55). One-letter series carry a digit in the family
 * (STM32G4…), two-letter and longer ones do not (STM32WB…).
 */
export function stPart(part: string): { stem?: string; family?: string } {
  // A part number as vendors write them: bounded, so a made-up one cannot name an arbitrary repository or folder.
  const m = /^STM32([A-Z]{1,3})([A-Z0-9]{2,12})$/i.exec(part.trim());
  if (!m) return {};
  const series = m[1]!.toLowerCase(), rest = m[2]!.toLowerCase();
  if (series.length === 1) return rest.length >= 3 ? { family: series + rest[0], stem: `stm32${series}${rest.slice(0, 3)}` } : {};
  return rest.length >= 2 ? { family: series, stem: `stm32${series}${rest.slice(0, 2)}` } : {};
}

/** ST's flash-size letters in rising order: 4 (16 KB), 6, 8, B (128 KB), Z, C, D, E (512 KB), F, G (1 MB), H, I. */
const FLASH_ORDER = "468BZCDEFGHI";

/**
 * Of the device headers in a family folder, the one for a part (stm32f103xb.h for STM32F103C8). The rest of a
 * header's name after the part's stem is matched letter by letter, x for any letter (stm32f410rx.h for STM32F410RB),
 * the most particular first. A family split by flash density names each header after the largest size it covers
 * (stm32f103x6.h for 16 and 32 KB, xb for 64 and 128 KB, xe up to 512 KB, xg to 1 MB): a part with no header of its
 * own size takes the smallest above it, and one whose number gives no size the largest, which has every peripheral.
 */
export function deviceHeaderFor(files: string[], part: string): string | undefined {
  const { stem } = stPart(part);
  if (!stem) return undefined;
  const rest = part.trim().toLowerCase().slice(stem.length);
  const headers = files.filter((f) => f.startsWith(stem) && f.endsWith(".h")).sort();
  if (headers.length <= 1) return headers[0];
  const tail = (f: string) => f.slice(stem.length, -2);
  const named = (f: string) => [...tail(f)].filter((c) => c !== "x").length;
  const fits = headers.filter((f) => [...tail(f)].every((c, i) => c === "x" || c === rest[i])).sort((a, b) => named(b) - named(a));
  if (fits.length) return fits[0];
  const sized = headers
    .map((f) => ({ f, at: FLASH_ORDER.indexOf((/^x([0-9a-z])$/.exec(tail(f))?.[1] ?? "?").toUpperCase()) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => a.at - b.at);
  const flash = FLASH_ORDER.indexOf((rest[1] ?? "?").toUpperCase());
  return (flash >= 0 ? sized.find((x) => x.at >= flash) : undefined)?.f ?? sized[sized.length - 1]?.f ?? headers[0];
}

/** Whether a fetched text is a whole XML file of the kind asked for (its root element opened and closed), not a page put in its place. */
export function whole(text: string, root: string): boolean {
  if (!new RegExp(`<${root}\\b`).test(text)) return false;
  // After the last closing tag only space and comments may follow. Read by hand, one comment at a time: a pattern
  // for "any number of comments" takes time without bound on a file made of many of them.
  let at = text.lastIndexOf(`</${root}>`);
  if (at < 0) return false;
  at += root.length + 3;
  for (;;) {
    while (at < text.length && /\s/.test(text[at]!)) at++;
    if (at >= text.length) return true;
    if (!text.startsWith("<!--", at)) return false;
    const end = text.indexOf("-->", at + 4);
    if (end < 0) return false;
    at = end + 3;
  }
}

/** An SVD that is whole: one with peripherals, not cut short (a download stopped part-way leaves no </device>). */
const svdWhole = (xml: string) => xml.includes("<peripheral") && whole(xml, "device");

/** A failure already put in words for a person: passed on as it is. */
class Said extends Error {}

/**
 * What went wrong in a fetch or a tool, in words a person can act on: what could not be reached and why, or which
 * tool is missing. Never the command line.
 */
export function failureText(e: unknown): string {
  if (e instanceof Said) return e.message;
  const err = (e ?? {}) as { name?: string; message?: string; code?: unknown; killed?: boolean; path?: string; syscall?: string; stderr?: unknown; cause?: { code?: unknown; message?: string } };
  const code = typeof err.cause?.code === "string" ? err.cause.code : typeof err.code === "string" ? err.code : "";
  const all = `${err.message ?? ""} ${err.cause?.message ?? ""} ${String(err.stderr ?? "")} ${code}`;
  if (code === "ENOENT" && /^spawn/.test(err.syscall ?? "")) return `${err.path ?? "a tool it needs"} is not installed on this machine`;
  if (err.name === "TimeoutError" || err.killed || /timed? ?out|TIMEOUT/i.test(all)) return "it timed out";
  // On a machine that reaches the network through a proxy, a name that does not resolve is usually the proxy's doing
  // (it refused the host, or only the proxy can look names up): saying "DNS" there sends the person the wrong way.
  if (/ENOTFOUND|EAI_AGAIN|could not resolve host/i.test(all)) return proxySet()
    ? "the request did not get through: this machine reaches the network through a proxy (HTTPS_PROXY is set), and either the proxy does not allow this host or this program was started without the proxy in use"
    : "the host's name could not be resolved (no network, or a DNS problem)";
  // A proxy that refuses the tunnel: Node reports it as a cancelled request, curl and git by the proxy's status.
  if (/\b(?:403|407)\b.*(?:proxy|CONNECT)|(?:proxy|CONNECT).*\b(?:403|407)\b|proxy.*(?:refus|denied|reject)/i.test(all) || (proxySet() && /request was cancelled/i.test(all))) return "this machine's proxy refused the host (it is not on the proxy's allowed list)";
  // Not git's "unable to access", which it says before every cause (a certificate, a refusal, an HTTP status).
  if (/ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|EPIPE|connection (?:was )?(?:refused|reset|closed)|other side closed/i.test(all)) return `the connection failed${code ? ` (${code})` : ""}: no network, or a proxy or firewall in the way`;
  if (/CERT|certificate|SSL|TLS/i.test(all)) return "the secure connection could not be set up (a proxy or a certificate problem)";
  // A tool's own first line of complaint, without "fatal:" and without the command that was run.
  const said = String(err.stderr ?? "").split("\n").map((x) => x.replace(/^(?:fatal|error):\s*/i, "").trim()).find(Boolean);
  return (said ?? (err.message ?? String(e)).replace(/^Command failed:[^\n]*\n?/, "").trim() ?? "").slice(0, 200) || "it failed";
}

/**
 * Where the Zephyr workspace keeps the modules it fetched: under Deployable's own workspace, and beside the Zephyr
 * tree ZEPHYR_BASE names (a workspace is the folder that holds both zephyr/ and modules/).
 */
export function moduleRoots(): string[] {
  const base = process.env.ZEPHYR_BASE?.trim();
  return [...new Set([path.join(zephyrRoot(), "ws", "modules"), ...(base ? [path.join(path.resolve(base), "..", "modules")] : [])])];
}

const strings = (x: unknown): x is string[] => Array.isArray(x) && x.every((v) => typeof v === "string");
/** Whether a value read back from the cache has the shape of the facts this code writes. */
function factsShaped(x: unknown): x is DeviceFacts {
  const f = x as Partial<DeviceFacts> | null;
  return Boolean(f) && typeof f === "object" && typeof f!.part === "string" && strings(f!.peripherals) && strings(f!.sources) && strings(f!.missing)
    && (f!.pins === undefined || (typeof f!.pins === "object" && f!.pins !== null && Object.values(f!.pins).every(strings)));
}

/** A part number as makers write them: letters, digits and a few marks, of a sensible length. It becomes a file name in the cache and part of what is looked up. */
const partNamed = (part: string): boolean => /^[A-Za-z0-9][A-Za-z0-9_.+-]{1,47}$/.test(part) && !part.includes("..");
const NOT_A_PART = "that is not a part number (letters, digits and - _ . + only, 2 to 48 characters); give the chip's part number, such as STM32G431RB or nRF52840";

/**
 * The line that says Deployable has no register or pin data for a chip, in the one form every such reply takes.
 * `transient` is a lookup that failed on the way (the network, a tool): that may pass, so it is "on this machine yet".
 */
export function notSupportedChip(part: string, why: string, transient: boolean, what = "register and pin data"): string {
  const name = cleanOutput(part).replace(/\s+/g, " ").slice(0, 60);
  const reason = why.replace(/[.\s]+$/, "");
  return `NOT SUPPORTED BY DEPLOYABLE${transient ? " ON THIS MACHINE YET" : ""}: ${what} for ${name} (${reason}). Answer from the maker's datasheet instead, and say that is where it came from.\nCARRY ON: write the code from the datasheet and reference manual, record no result from Deployable for this chip's registers or pins, and tell the person Deployable did not check them.`;
}

/** Facts with the "not supported" line first, where no description of the chip's registers was found. */
function withNotSupported(facts: DeviceFacts, transient: boolean): DeviceFacts {
  const noSvd = facts.missing.find((m) => /^(?:SVD|device data): /.test(m));
  if (!noSvd) return facts;
  const { notSupported: _old, ...rest } = facts;
  const why = noSvd.replace(/^(?:SVD|device data): /, "");
  // A chip whose pins are known (ST's pin data) lacks only its registers.
  return { notSupported: notSupportedChip(facts.part, why, transient, facts.pins ? "register data" : "register and pin data"), ...rest };
}

/** The SVD index's version: an entry of an older one is looked up again where a source can be reached. */
const SVD_INDEX = 3;
/** How long a lookup that failed for a reason that may pass (the network, a tool) is kept before it is made again. */
const RETRY_MS = 60_000;
const DAY = 24 * 3600_000;

/** What a look-up of a chip's SVD came to: the SVD, or why there is none and whether another try may find it. */
type SvdLookup = { found: SvdFound; why?: undefined; /** An older reader's entry, used because the sources could not be asked. */ stale?: boolean } | { found?: undefined; why: string; transient: boolean };
/** A name in ST's list of pin-data files that is a plain file name (STM32G431R(6-8-B)Tx.xml): the list is fetched, and each name becomes a file in the cache and part of an address. */
const pinFileName = (f: string): boolean => /^STM32[A-Za-z0-9_()+,.-]{1,80}\.xml$/.test(f) && !f.includes("..");
/** What ST's pin data says of a part. */
type PinData = { pins: Record<string, string[]>; af?: Record<string, Record<string, number>>; peripherals: string[]; package?: string; file: string; others: string[]; afMissing?: { why: string; transient: boolean } };

export class Devices {
  private memo = new Map<string, { facts: Promise<DeviceFacts>; retryAt?: number }>();

  constructor(
    private readonly cacheDir: string,
    private readonly opts: { fetch?: Fetch; packRoots?: string[]; offline?: boolean; packIndexUrl?: string; cmsisRoot?: string; /** Where the vendor's LL driver headers are, one folder per family (default: ll/ under the CMSIS root). */ llRoot?: string; /** A folder or address holding the vendor's configuration database, for clock limits (default: DEPLOYABLE_CUBEMX_DB; none: no limits). */ cubeDb?: string; /** Lists the file names in a folder of a git repository (default: a tree-only clone under the cache). */ list?: (repo: string, folder: string) => Promise<string[]>; /** How long facts that could not all be fetched are kept in memory before they are looked up again, in ms (default a minute). */ retryMs?: number; /** Folders holding the Zephyr workspace's fetched modules (default: modules/ of Deployable's own workspace and of the one ZEPHYR_BASE is in). */ moduleRoots?: string[] } = {},
  ) {}

  /**
   * A folder of the cache, made if missing. The cache is kept for the person alone: what was looked up says what
   * they are working on.
   */
  private async folder(dir: string): Promise<void> {
    await (this.cacheMade ??= privateDir(this.cacheDir).then(() => undefined, () => undefined));
    await mkdir(dir, { recursive: true, mode: 0o700 });
  }
  private cacheMade?: Promise<void>;

  private get fetch(): Fetch {
    return this.opts.fetch ?? plainFetch;
  }

  /**
   * A fetch whose failures say what could not be reached and why. Undefined where the server says the file is not
   * there (404, 410): a fact about the source. Anything else that is not the file (a refusal, a limit, an error of
   * the server or of the network) is thrown, as a failure that may pass.
   */
  private async get(url: string): Promise<Awaited<ReturnType<Fetch>> | undefined> {
    const host = /^https?:\/\/([^/]+)/.exec(url)?.[1] ?? url;
    let res: Awaited<ReturnType<Fetch>>;
    // Only https: what is fetched becomes facts about a chip, and a plain http answer can be swapped on the way.
    if (!/^https:\/\//i.test(url)) throw new Said(`${host} is not an https address; not used`);
    try { res = await this.fetch(url); } catch (e) { throw new Said(`could not reach ${host}: ${failureText(e)}`); }
    if (res.url && !/^https:/i.test(res.url)) throw new Said(`${host} redirected to a plain http address; not used`);
    if (res.ok) return res;
    if (res.status === 404 || res.status === 410) return undefined;
    throw new Said(`${host} answered HTTP ${res.status}${res.status === 429 ? " (too many requests)" : res.status === 403 || res.status === 407 ? " (refused, perhaps by a proxy)" : res.status >= 500 ? " (a server error)" : ""}`);
  }

  /**
   * Downloads a file to `to`, whole or not at all. A large download (a CMSIS pack is tens to hundreds of MB) may take
   * as long as it keeps coming; one that stalls for a minute is given up. False where the server has no such file.
   * One download per file at a time: two parts of one pack looked up together share it.
   */
  private download(url: string, to: string): Promise<boolean> {
    const running = this.downloads.get(to);
    if (running) return running;
    const once = this.downloadOnce(url, to).finally(() => this.downloads.delete(to));
    this.downloads.set(to, once);
    return once;
  }
  private downloads = new Map<string, Promise<boolean>>();

  private async downloadOnce(url: string, to: string): Promise<boolean> {
    if (this.opts.fetch) {
      const res = await this.get(url);
      if (!res) return false;
      await writeWhole(to, Buffer.from(await res.arrayBuffer()));
      return true;
    }
    const host = /^https?:\/\/([^/]+)/.exec(url)?.[1] ?? url;
    if (!/^https:\/\//i.test(url)) throw new Said(`${host} is not an https address; not used`);
    const stall = new AbortController();
    let timer = setTimeout(() => stall.abort(), 60_000);
    const tmp = `${to}.${process.pid}-${Math.random().toString(36).slice(2, 8)}.part`;
    try {
      const res = await fetch(url, { signal: stall.signal }).catch((e: unknown) => { throw new Said(`could not reach ${host}: ${failureText(e)}`); });
      if (res.url && !/^https:/i.test(res.url)) throw new Said(`${host} redirected to a plain http address; not used`);
      if (res.status === 404 || res.status === 410) return false;
      if (!res.ok || !res.body) throw new Said(`${host} answered HTTP ${res.status}${res.status === 403 || res.status === 407 ? " (refused, perhaps by a proxy)" : ""}`);
      const out = await open(tmp, "wx", 0o600);
      let size = 0;
      try {
        for await (const chunk of res.body) {
          size += chunk.byteLength;
          if (size > MAX_PACK_BYTES) throw new Said(`the download from ${host} went past ${MAX_PACK_BYTES / (1024 * 1024)} MB, which is no CMSIS pack; it was not kept`);
          clearTimeout(timer);
          timer = setTimeout(() => stall.abort(), 60_000);
          await out.write(chunk);
        }
      } finally { await out.close(); }
      await rename(tmp, to);
      return true;
    } catch (e) {
      throw stall.signal.aborted ? new Said(`the download from ${host} stalled for a minute`) : e;
    } finally {
      clearTimeout(timer);
      await rm(tmp, { force: true }).catch(() => undefined);
    }
  }

  /**
   * What the vendor's own data says about a board's parts: the LEDs and buttons from its board support code (pin,
   * and which way round each works), and the pins its board file names beside those (see board.ts). Fetched once
   * and cached. The support code is looked up by the name given, or by the vendor's own name for the board where
   * a board file gave one. Where no facts come of it, the reason is given instead, in words that can be passed on.
   */
  async board(board: string, part?: string): Promise<{ source: string; parts: string[] } | { missing: string }> {
    const file = await this.boardFile(board, part);
    const support = await this.boardSupport(board, file?.name);
    const fromFile = file && "parts" in file ? file : undefined;
    if ("parts" in support) return fromFile ? { source: `${support.source}; ${fromFile.source}`, parts: combineBoardFacts(support.parts, fromFile.parts) } : support;
    if (fromFile) return { source: fromFile.source, parts: fromFile.parts };
    return { missing: file && "missing" in file ? `${support.missing}; ${file.missing}` : support.missing };
  }

  /** The LEDs and buttons a vendor's board support code names, for the first of the names a locator knows. */
  private async boardSupport(...names: (string | undefined)[]): Promise<{ source: string; parts: string[] } | { missing: string }> {
    const found = names.map((n) => (n ? locateBoardSupport(n) : undefined)).find(Boolean);
    if (!found) return { missing: NO_BOARD_SUPPORT };
    const { locator, where } = found;
    const dir = path.join(this.cacheDir, "vendor", "board", where.repo);
    const read = async (ext: "h" | "c"): Promise<string | undefined> => {
      const file = path.join(dir, `${where.file}.${ext}`);
      try { return await readFile(file, "utf8"); } catch { /* not fetched yet */ }
      if (this.opts.offline) return undefined;
      for (const url of locator.urls(where, ext)) {
        const res = await this.get(url).catch(() => undefined);
        if (!res?.ok) continue;
        const text = await res.text();
        if (text.length > 2_000_000) return undefined;
        await this.folder(dir);
        await writeFile(file, text);
        return text;
      }
      return undefined;
    };
    const header = await read("h");
    if (!header) return { missing: `the board support code could not be read (${locator.source(where)})` };
    const parts = locator.parse(header, (await read("c")) ?? "", where);
    return parts.length ? { source: locator.source(where), parts } : { missing: `the board support code names no LEDs or buttons the bench could read (${locator.source(where)})` };
  }

  /**
   * What a vendor's board file says of a board: the first source that covers the part and has a file for the
   * board. Undefined when no source covers the part; otherwise the pins, or why there are none. `name` is the
   * vendor's own name for the board, known as soon as a file is found for it.
   */
  private async boardFile(board: string, part?: string): Promise<{ source: string; parts: string[]; name: string } | { missing: string; name?: string } | undefined> {
    let reason: { missing: string; name?: string } | undefined;
    for (const src of boardFileSources) {
      if (!src.covers(part)) continue;
      const names = await this.folderList(src);
      if (!names) { reason ??= { missing: `the list of board files could not be read (${src.where})` }; continue; }
      const found = matchBoardFile(names.map((n) => src.entry(n)).filter((e) => e !== undefined), board, part);
      if ("missing" in found) { reason ??= { missing: `${found.missing} in ${src.where}` }; continue; }
      const { use, others } = found;
      const source = `${src.source(use)}${others.length ? `, chosen from ${others.length + 1} files that match the name${part ? ` by the part ${part.trim().toUpperCase()}` : ""}` : ""}`;
      const local = path.join(this.cacheDir, src.cache, src.folder, use.file);
      let text = await readFile(local, "utf8").catch(() => undefined);
      if (text === undefined && !this.opts.offline) {
        const res = await this.get(src.url(use.file)).catch(() => undefined);
        const got = res?.ok ? await res.text() : undefined;
        if (got !== undefined && got.length <= 2_000_000) {
          await this.folder(path.dirname(local));
          await writeFile(local, got);
          text = got;
        }
      }
      if (text === undefined) { reason ??= { missing: `the board file could not be read (${src.source(use)})`, name: use.board }; continue; }
      const parts = src.parse(text);
      if (parts.length) return { source, parts, name: use.board };
      reason ??= { missing: `the board file names no pins the bench could read (${src.source(use)})`, name: use.board };
    }
    return reason;
  }

  private folderLists = new Map<string, Promise<string[] | undefined>>();
  /**
   * The names of the files in a folder of a vendor's repository, listed once and kept under the cache (one list
   * for every board asked about); undefined when it is not cached and cannot be fetched.
   */
  private folderList(src: Pick<BoardFileSource, "repo" | "folder" | "cache">): Promise<string[] | undefined> {
    const key = `${src.repo} ${src.folder}`;
    const known = this.folderLists.get(key);
    if (known) return known;
    const listing = (async () => {
      const dir = path.join(this.cacheDir, src.cache);
      const listFile = path.join(dir, `${src.folder.replace(/[^\w-]+/g, "_")}.txt`);
      try { return (await readFile(listFile, "utf8")).split("\n").filter(Boolean); } catch { /* not listed yet */ }
      if (this.opts.offline) return undefined;
      const names = await (this.opts.list ?? ((repo: string, folder: string) => this.treeList(dir, repo, folder)))(src.repo, src.folder).catch(() => undefined);
      if (!names) return undefined;
      await this.folder(dir);
      await writeFile(listFile, names.join("\n"));
      return names;
    })();
    this.folderLists.set(key, listing);
    // A list that could not be read is asked for again the next time, not remembered as absent.
    void listing.then((got) => { if (!got) this.folderLists.delete(key); });
    return listing;
  }

  private clones = new Map<string, Promise<string>>();
  /**
   * The file names in a folder of a git repository, without their contents: a tree-only clone, made once under
   * `dir`; with `fresh`, the repository's latest tree is fetched into it first.
   */
  private async treeList(dir: string, url: string, folder: string, fresh = false): Promise<string[]> {
    const repo = path.join(dir, "repo");
    if (!this.clones.has(repo)) {
      const cloning = (async () => {
        await this.folder(dir);
        // A clone cut short leaves a folder without a usable tree: it is made again.
        if (existsSync(repo) && !(existsSync(path.join(repo, ".git")) && (await run("git", ["-C", repo, "rev-parse", "--verify", "-q", "HEAD^{tree}"]).then(() => true, () => false)))) await rm(repo, { recursive: true, force: true });
        if (!existsSync(repo)) await run("git", ["clone", "-q", "--depth", "1", "--filter=blob:none", "--no-checkout", url, repo], { timeout: 120_000 }).catch(async (e: unknown) => { await rm(repo, { recursive: true, force: true }).catch(() => undefined); throw e; });
        return repo;
      })();
      this.clones.set(repo, cloning);
      cloning.catch(() => this.clones.delete(repo));
    }
    const at = await this.clones.get(repo)!;
    if (fresh) await run("git", ["-C", at, "fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", "HEAD"], { timeout: 120_000 });
    const { stdout } = await run("git", ["-C", at, "ls-tree", "--name-only", fresh ? "FETCH_HEAD" : "HEAD", `${folder}/`], { maxBuffer: 8 * 1024 * 1024 });
    return stdout.split("\n").filter(Boolean).map((f) => f.slice(folder.length + 1));
  }

  /**
   * The facts for a part, cached. Facts that could not all be fetched (the network or a tool failed) are kept for a
   * minute only, so that one request's lookups are shared and a later request looks again.
   */
  facts(part: string): Promise<DeviceFacts> {
    const key = part.trim().toUpperCase();
    if (!partNamed(key)) return Promise.resolve(withNotSupported({ part: key.slice(0, 60), peripherals: [], sources: [], missing: [`SVD: ${NOT_A_PART}`] }, false));
    const known = this.memo.get(key);
    if (known && (known.retryAt === undefined || Date.now() < known.retryAt)) return known.facts;
    const entry = {} as { facts: Promise<DeviceFacts>; retryAt?: number };
    const again = () => { entry.retryAt = Date.now() + (this.opts.retryMs ?? RETRY_MS); };
    entry.facts = this.load(key).then(
      ({ facts, settled, svdMayCome }) => { if (!settled) again(); return withNotSupported(facts, Boolean(svdMayCome)); },
      (e: unknown) => { again(); return withNotSupported({ part: key, peripherals: [], sources: [], missing: [`device data: ${failureText(e)}`] }, true); },
    );
    this.memo.set(key, entry);
    return entry.facts;
  }

  /** Registers and fields of some peripherals, from the SVD. */
  async registers(part: string, names: string[], enables: string[] = []): Promise<PeripheralRegisters[]> {
    const lookup = await this.svd(part.trim().toUpperCase());
    return lookup.found ? registersOf(parseSvd(lookup.found.xml), names, enables) : [];
  }

  /**
   * The reply to a question for registers: the registers block (see registersBlock), and in words what is not in it
   * and why: no SVD, and why there is none; peripherals the SVD does not have, with those it has. With `only`, the
   * named peripherals' registers are cut to those (CR1, ISR; CCMR1 takes its views CCMR1_Input and CCMR1_Output),
   * so that one register's every field fits.
   */
  async registersText(part: string, names: string[], enables: string[] = [], budget = 6000, only: string[] = []): Promise<string> {
    const key = part.trim().toUpperCase();
    const lookup = await this.svd(key);
    if (!lookup.found) return `${notSupportedChip(key, lookup.why, lookup.transient)}\nNo register data for ${names.join(", ")} on ${cleanOutput(key).slice(0, 60)}.`;
    const map = parseSvd(lookup.found.xml);
    const wanted = only.map((r) => r.trim().toUpperCase()).filter(Boolean);
    // A register by its name, with its views (CCMR1_Output), a cluster's registers (PSEL_RTS) or an array's (PIN_CNF[3]).
    const picked = (r: string) => wanted.some((w) => r.toUpperCase() === w || r.toUpperCase().startsWith(`${w}_`) || r.toUpperCase().startsWith(`${w}[`));
    // The peripherals asked for, then the clock controller's enable bits where those were asked for too.
    const asked = registersOf(map, names, []);
    const all = registersOf(map, names, enables);
    const cut = asked.map((p) => ({ ...p, registers: p.registers.filter((r) => picked(r.name)) }));
    const sets = wanted.length ? [...cut, ...all.slice(asked.length)] : all;
    const block = registersBlock(sets, budget, await this.vendor(key).catch(() => undefined), [...names, ...enables]);
    const known = new Set([...map.keys()].map((n) => n.toUpperCase()));
    const unknown = [...names, ...enables].filter((n) => !known.has(n.toUpperCase()));
    const notes = [
      unknown.length ? `${unknown.join(", ")}: not in this chip's SVD (${lookup.found.device}). Its peripherals: ${[...map.keys()].sort().join(", ")}.` : "",
      ...(wanted.length ? cut.flatMap((p, i) => (p.registers.length ? [] : [`${p.peripheral} has none of the registers ${only.join(", ")}; it has ${asked[i]!.registers.map((r) => r.name).join(", ")}.`])) : []),
    ];
    return [block, ...notes].filter(Boolean).join("\n") || `No register data for ${names.join(", ")} on ${key}.`;
  }

  /**
   * The code's register accesses checked against the SVD (see checkRegisterUses), and what each means in the
   * vendor's words (see describeRegisterUses), where the bench has the chip's CMSIS header and its family's LL headers.
   */
  async checkCode(part: string, uses: RegisterUse[]): Promise<{ checked: boolean; reason?: string; problems: string[]; meanings: string[]; waits: VendorDelay[]; resets?: RegisterReset[]; enumerated?: EnumeratedRegister[]; kernelClocks?: KernelClock[]; selections: Selection[]; settings: FieldSettings[] }> {
    const lookup = await this.svd(part.trim().toUpperCase());
    const map = lookup.found ? parseSvd(lookup.found.xml) : undefined;
    const vendor = await this.vendor(part).catch(() => undefined);
    const meanings = describeRegisterUses(map, vendor, uses);
    // The waits the vendor's driver requires for the peripherals these accesses are on, as data for the conductor's check.
    const waits = waitsFor(vendor, uses.map((u) => u.instance));
    // The selections the code writes, by the driver's name for each on the instance written, and the settings the
    // driver lists for the fields of the registers written: data for the conductor's checks.
    const chosen = selectionsOf(map, vendor, uses);
    if (!map) return { checked: false, reason: `nothing was checked against the SVD: ${lookup.why}`, problems: [], meanings, waits, ...chosen };
    // What the registers written whole hold after reset: data for the conductor's check of what such a write clears.
    // The fields of the registers used in which the SVD marks a value as reserved or not allowed, with all their values:
    // data for the conductor's check of a field written with, or awaited at, such a value.
    // How each peripheral with clock limits takes a clock chosen in the clock controller: data for the conductor's
    // check of that clock against the limits (none where the bench has no limits for the chip).
    const limits = (await this.facts(part).catch(() => undefined))?.clockLimits ?? [];
    return { checked: true, problems: checkRegisterUses(map, uses), meanings, waits, resets: registerResets(map, vendor, uses), enumerated: enumeratedRegisters(map, vendor, uses), kernelClocks: kernelClocks(map, vendor, limits, uses), ...chosen };
  }

  private vendorMemo = new Map<string, Promise<VendorMeanings | undefined>>();
  private vendorFetches = new Map<string, Promise<boolean>>();

  /**
   * What register values mean for a chip, from its CMSIS device header and its family's LL driver headers
   * (see vendor.ts), read once per chip. The headers come from the bench image where it has them; for any other
   * family, and to follow the vendor's releases, the bench fetches them itself into its data folder.
   */
  vendor(part: string): Promise<VendorMeanings | undefined> {
    const key = part.trim().toUpperCase();
    if (!this.vendorMemo.has(key)) {
      const meanings = (async () => {
        const found = await this.vendorHeaders(key);
        return found?.ll.length ? vendorMeanings(found.cmsis, found.ll, [found.define, "USE_FULL_LL_DRIVER"]) : undefined;
      })().catch(() => undefined);
      this.vendorMemo.set(key, meanings);
      // Headers that could not be had are asked for again next time (a fetch that failed is itself retried at most hourly).
      void meanings.then((m) => { if (!m && this.vendorMemo.get(key) === meanings) this.vendorMemo.delete(key); });
    }
    return this.vendorMemo.get(key)!;
  }

  private get vendorCache(): string {
    return path.join(this.cacheDir, "vendor");
  }
  /** Fetching is off when offline, and when the headers' place is given (a fixed set, as in the tests). */
  private get mayFetchVendor(): boolean {
    return !this.opts.offline && !this.opts.llRoot && !process.env.DEPLOYABLE_LL_ROOT;
  }

  /** The device header (stm32g431xx.h for STM32G431RB, stm32f103xb.h for STM32F103C8) in a folder of device headers by family. */
  private async deviceHeaderIn(root: string, part: string, only?: string): Promise<{ family: string; text: string; define: string } | undefined> {
    for (const dir of only ? [only] : await readdir(root).catch(() => [] as string[])) {
      const files = await readdir(path.join(root, dir)).catch(() => [] as string[]);
      const f = deviceHeaderFor(files, part);
      // The name the build defines for this header: STM32L476xx for stm32l476xx.h, STM32F100xB for stm32f100xb.h.
      if (f) return { family: dir, text: await readFile(path.join(root, dir, f), "utf8").catch(() => ""), define: f.replace(/\.h$/, "").replace(/[^x]/g, (c) => c.toUpperCase()) };
    }
    return undefined;
  }

  private async llIn(dir: string): Promise<string[]> {
    const files = (await readdir(dir).catch(() => [] as string[])).filter((f) => /_ll_\w+\.h$/.test(f));
    return (await Promise.all(files.map((f) => readFile(path.join(dir, f), "utf8").catch(() => "")))).filter(Boolean);
  }

  /** The chip's device header and its family's LL headers: the bench's own fetched copy first (it follows the vendor), else the image's. */
  private async vendorHeaders(part: string): Promise<{ cmsis: string; ll: string[]; define: string } | undefined> {
    const { stem, family } = stPart(part);
    if (!stem || !family) return undefined;
    const imageRoot = this.opts.cmsisRoot ?? process.env.CMSIS_ROOT ?? "/opt/cmsis";
    const llRoot = this.opts.llRoot ?? process.env.DEPLOYABLE_LL_ROOT ?? path.join(imageRoot, "ll");
    const fromImage = async () => {
      const cmsis = await this.deviceHeaderIn(path.join(imageRoot, "device"), part);
      return cmsis ? { cmsis: cmsis.text, define: cmsis.define, ll: await this.llIn(path.join(llRoot, cmsis.family)) } : undefined;
    };
    const fromCache = async () => {
      const cmsis = await this.deviceHeaderIn(path.join(this.vendorCache, "device"), part, family);
      const ll = cmsis ? await this.llIn(path.join(this.vendorCache, "ll", family)) : [];
      return cmsis && ll.length ? { cmsis: cmsis.text, define: cmsis.define, ll } : undefined;
    };
    if (!this.mayFetchVendor) return fromImage();
    const cached = await fromCache();
    const age = Date.now() - ((await stat(path.join(this.vendorCache, "ll", family, ".fetched")).catch(() => undefined))?.mtimeMs ?? 0);
    if (cached) {
      // Follow the vendor's releases: refreshed in the background once a month, the copy in hand used meanwhile.
      if (age > 30 * 24 * 3600_000) void this.fetchVendor(family).then((ok) => ok && this.vendorMemo.delete(part));
      return cached;
    }
    const image = await fromImage();
    if (image?.ll.length) {
      void this.fetchVendor(family).then((ok) => ok && this.vendorMemo.delete(part));
      return image;
    }
    // A family the image does not carry: fetched now, once.
    return (await this.fetchVendor(family)) ? ((await fromCache()) ?? image) : image;
  }

  /** ST's device headers and LL driver headers for a family, from the vendor's repositories, into the data folder. */
  private fetchVendor(family: string): Promise<boolean> {
    if (!this.vendorFetches.has(family)) {
      this.vendorFetches.set(family, (async () => {
        const tmp = path.join(this.vendorCache, `.tmp-${family}-${process.pid}`);
        try {
          await rm(tmp, { recursive: true, force: true });
          await this.folder(tmp);
          const clone = (repo: string, dir: string, folder: string) =>
            run("git", ["-c", "advice.detachedHead=false", "clone", "-q", "--depth", "1", "--filter=blob:none", "--sparse", `https://github.com/STMicroelectronics/${repo}`, dir], { cwd: tmp, timeout: 120_000 })
              .then(() => run("git", ["sparse-checkout", "set", folder], { cwd: path.join(tmp, dir), timeout: 120_000 }));
          await clone(`cmsis-device-${family}`, "device", "Include");
          await clone(`stm32${family}xx-hal-driver`, "driver", "Inc");
          const put = async (from: string, to: string, keep: RegExp) => {
            const names = (await readdir(from)).filter((f) => keep.test(f));
            if (!names.length) throw new Error("no headers");
            await rm(`${to}.new`, { recursive: true, force: true });
            await this.folder(`${to}.new`);
            // Regular files only: a link in a cloned repository could point at any file of this computer.
            let kept = 0;
            for (const f of names) {
              const text = await readRegular(path.join(from, f), MAX_TEXT_BYTES);
              if (text === undefined) continue;
              await writeFile(path.join(`${to}.new`, f), text);
              kept++;
            }
            if (!kept) throw new Error("no headers");
            await writeFile(path.join(`${to}.new`, ".fetched"), new Date().toISOString());
            await rm(to, { recursive: true, force: true });
            await rename(`${to}.new`, to);
          };
          await this.folder(path.join(this.vendorCache, "device"));
          await this.folder(path.join(this.vendorCache, "ll"));
          await put(path.join(tmp, "device", "Include"), path.join(this.vendorCache, "device", family), /\.h$/);
          await put(path.join(tmp, "driver", "Inc"), path.join(this.vendorCache, "ll", family), /_ll_\w+\.h$/);
          return true;
        } catch {
          return false;
        } finally {
          await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
          // A failed fetch may be tried again later; a finished one is not repeated in this process.
          setTimeout(() => this.vendorFetches.delete(family), 3600_000).unref();
        }
      })());
    }
    return this.vendorFetches.get(family)!;
  }

  /** ST's CMSIS device header for a part (stm32g431xx.h for STM32G431RB), with the family folder it is in. */
  private async cmsisHeader(part: string): Promise<{ family: string; text: string } | undefined> {
    const { stem } = stPart(part);
    if (!stem) return undefined;
    return (await this.deviceHeaderIn(path.join(this.opts.cmsisRoot ?? process.env.CMSIS_ROOT ?? "/opt/cmsis", "device"), part))
      ?? (await this.deviceHeaderIn(path.join(this.vendorCache, "device"), part));
  }

  /** Where the SVD puts the fields of register-bit names the compiler did not know (see symbolHints). */
  async symbolHints(part: string, names: string[]): Promise<string[]> {
    const svd = (await this.svd(part.trim().toUpperCase())).found;
    if (!svd) return [];
    // ST's CMSIS device header for the part, where the bench has it: stm32g431xx.h for STM32G431RB.
    const header = (await this.cmsisHeader(part.trim().toUpperCase()))?.text ?? "";
    const defined = header ? (n: string) => new RegExp(`^\\s*#\\s*define\\s+${escapeRe(n)}\\b`, "m").test(header) : undefined;
    return symbolHints(parseSvd(svd.xml), names, defined, header ? headerPositions(header) : undefined);
  }

  /**
   * What a firmware image does to this chip's registers when it is run (see trace.ts): the registers, their
   * addresses, their reset values and the processor core all come from the chip's SVD.
   */
  async trace(part: string, firmware: string, seconds?: number, signal?: AbortSignal, report?: string[], stimuli?: StimulusAsked[]): Promise<TraceReport & TraceJudgement & { settings?: string[]; writeLines?: Record<string, string[]>; console?: string; undescribed?: string[]; stimulated?: Stimulated } & Partial<TraceFields>> {
    const lookup = await this.svd(part.trim().toUpperCase());
    const svd = lookup.found;
    if (!svd) return { ran: false, reason: `no SVD for this chip: ${lookup.why}`, events: [], truncated: false, written: {}, irqsEnabled: [], unnamed: [], presetReady: [], findings: [], notDecided: [`The firmware's register accesses were not traced: there is no SVD for this chip (${lookup.why}).`] };
    const cpu = parseSvdDevice(svd.xml).cpu;
    const map = parseSvd(svd.xml);
    // Stimuli are named by the caller and placed by the SVD. With one that cannot be placed, the image is traced
    // without any, and the answer says that none was made and why.
    const wanted = stimuli?.length ? resolveStimuli(registerMap(map.values(), part), stimuli) : undefined;
    const ran = await traceFirmware({ firmware, part, peripherals: map.values(), ...(cpu?.core ? { core: cpu.core } : {}), ...(cpu?.fpu ? { fpu: cpu.fpu } : {}), ...(seconds !== undefined ? { seconds } : {}), ...(wanted?.stimuli.length ? { stimuli: wanted.stimuli } : {}), ...(signal ? { signal } : {}) });
    // The clock gates, from the SVD's own clock controller, with each gate's bit.
    const gates = traceGates(map);
    const irqNames: Record<number, string> = {};
    for (const p of map.values()) for (const i of p.interrupts) irqNames[i.value] ??= i.name;
    // The part goes with the map, so a reset value the SVD is known to have wrong for this chip is corrected.
    const registers = registerMap(map.values(), part);
    // The final value of each field written, and of the fields and interrupts the caller asks about by name, so
    // that a requirement stated as a register value can be decided from this run (tracefields.ts).
    const fields = ran.ran ? traceFields(ran, registers, [...map.values()].flatMap((p) => p.interrupts), report ?? []) : undefined;
    // Of the fields asked about that choose between things, those whose value neither the SVD nor the vendor's
    // header describes: the number is traced, what it selects is not known here, and the answer says so.
    let undescribed: string[] | undefined;
    const choosing = fields ? selectionFields(registers, report ?? []).filter((ref) => fields.fields[ref] !== undefined) : [];
    if (fields && choosing.length) {
      const meanings: SettingMeaning[] = [];
      checkSettings(map, choosing.map((ref) => ({ ref, value: fields.fields[ref]! })), await this.vendor(part).catch(() => undefined), meanings);
      undescribed = undescribedSelections(choosing, fields.fields, meanings);
    }
    return { ...ran, ...judgeTrace(ran, registers, gates, irqNames, ran.irqsDefaulted ?? []), settings: settingRows(ran, registers), ...(ran.ran ? { writeLines: writeLines(ran) } : {}), ...(ran.ran && consoleText(ran) !== undefined ? { console: consoleText(ran)! } : {}), ...(fields ?? {}), ...(undescribed?.length ? { undescribed } : {}), ...(wanted && stimuli ? { stimulated: stimulated(ran, registers, stimuli, wanted.problems, report ?? []) } : {}) };
  }

  /** Register settings checked against the chip's SVD (see checkSettings). Nothing is checked without an SVD. */
  async checkSettings(part: string, settings: Setting[]): Promise<{ /** Set when the chip has no description here: the line to pass on, first. */ notSupported?: string; checked: boolean; reason?: string; problems: string[]; meanings?: SettingMeaning[] }> {
    const lookup = await this.svd(part.trim().toUpperCase());
    const svd = lookup.found;
    if (!svd) return { notSupported: notSupportedChip(part.trim().toUpperCase(), lookup.why, lookup.transient), checked: false, reason: `nothing was checked: ${lookup.why}`, problems: [] };
    const meanings: SettingMeaning[] = [];
    const problems = checkSettings(parseSvd(svd.xml), settings, await this.vendor(part).catch(() => undefined), meanings);
    return { checked: true, problems, ...(meanings.length ? { meanings } : {}) };
  }

  private async load(part: string): Promise<{ facts: DeviceFacts; settled: boolean; /** No SVD was found, for a reason that may pass (the network, a tool). */ svdMayCome?: boolean }> {
    // Versioned, so facts read by an older parser are read again.
    // Facts read with a database of clock limits set up are kept apart from those read without one.
    const cached = path.join(this.cacheDir, "facts", `${part.replace(/[^A-Z0-9_-]/g, "_")}.v10${this.cubeDb ? "-limits" : ""}.json`);
    try {
      const { at, ...hit } = JSON.parse((await readRegular(cached, MAX_TEXT_BYTES)) ?? "") as DeviceFacts & { at: number };
      // Only a file of the shape this code writes is used: anything else is looked up again.
      if (typeof at === "number" && Date.now() - at < 30 * DAY && factsShaped(hit) && hit.peripherals.length) return { facts: hit, settled: true };
    } catch { /* not cached */ }
    const facts: DeviceFacts = { part, peripherals: [], sources: [], missing: [] };
    // Whether everything was either found or is known not to exist: only then are the facts kept on disk. A source
    // that could not be reached says nothing about the chip, and is asked again.
    let settled = true;
    const lookup = await this.svd(part);
    const svd = lookup.found;
    if (!svd) {
      facts.missing.push(`SVD: ${lookup.why}`);
      if (lookup.transient) settled = false;
    } else if (lookup.stale) settled = false;
    if (svd) {
      facts.device = svd.device;
      if (svd.vendor) facts.vendor = svd.vendor;
      const parsed = parseSvd(svd.xml);
      facts.peripherals = [...parsed.keys()].sort();
      // The device as a whole: its series (the pack's name for it, else the SVD's), its core, where each peripheral is.
      const about = parseSvdDevice(svd.xml);
      const family = svd.family ?? seriesName(about.series);
      if (family) facts.family = family;
      if (about.cpu) facts.cpu = about.cpu;
      const bases: Record<string, string> = {};
      for (const p of parsed.values()) {
        const base = hexAddress(p.base);
        if (base) bases[p.name] = base;
      }
      if (Object.keys(bases).length) facts.bases = bases;
      // How wide the registers that bound a timer's or a UART's range are, per instance.
      const widths = valueWidths(parsed);
      if (Object.keys(widths).length) facts.widths = widths;
      // Hardware that does work the code would otherwise do in software, by the SVD's own description of each
      // peripheral (a co-processor, an accelerator, a calculation unit, a random number generator).
      const accelerators = [...parsed.values()]
        .filter((p) => !p.derivedFrom && /accelerat|co-?processor|calculation\s+unit|random number|encryption|\bhash\b/i.test(p.description ?? ""))
        .map((p) => `${p.name}: ${(p.description ?? "").replace(/\s+/g, " ").trim().slice(0, 80)}`);
      if (accelerators.length) facts.accelerators = accelerators.slice(0, 12);
      // Which bit of the clock controller enables each peripheral's clock: a peripheral used without it does nothing,
      // and waits on it hang. A clock already on after reset (FLASHEN on the STM32G4) needs no enabling.
      const clock = clockFacts(parsed);
      if (clock) {
        facts.clockController = clock.controller;
        if (Object.keys(clock.enables).length) facts.enables = clock.enables;
        if (Object.keys(clock.selects).length) facts.clockSelects = clock.selects;
      } else facts.missing.push("clock enables: the SVD shows no clock controller with per-peripheral enables, so clock enables were not checked");
      facts.sources.push(`peripherals and registers: ${svd.origin}`);
      if (about.corrected) facts.sources.push(`processor core: ${about.corrected}`);
    }
    if (/^STM32/i.test(part)) {
      const pins = await this.stPins(part).catch((e: unknown) => ({ why: failureText(e), transient: true }));
      if ("why" in pins) {
        facts.missing.push(`pins: ${pins.why}`);
        if (pins.transient) settled = false;
      } else {
        facts.pins = pins.pins;
        if (pins.af && Object.keys(pins.af).length) facts.af = pins.af;
        if (pins.package) facts.package = pins.package;
        // The pin data lists the device's peripherals too; use it when no SVD was found.
        if (!facts.peripherals.length) facts.peripherals = [...new Set(pins.peripherals)].sort();
        // A part number that does not say the package matches several files: which was taken, and how to choose.
        const choice = pins.others.length ? `; ${part} also matches ${pins.others.slice(0, 4).join(", ")}${pins.others.length > 4 ? ", …" : ""}: give the full part number, with its package letter, to choose` : "";
        facts.sources.push(`pins: ST open pin data (${pins.file}${pins.af && Object.keys(pins.af).length ? ", with alternate-function numbers" : ""}${choice})`);
        if (pins.afMissing) {
          facts.missing.push(`alternate-function numbers: ${pins.afMissing.why}`);
          if (pins.afMissing.transient) settled = false;
        }
        // The clocks each peripheral may be given, where the bench's owner has pointed it at the vendor's database.
        if (this.cubeDb) {
          const { limits, unreachable } = await this.clockLimits(pins.file).catch((e: unknown) => ({ limits: [] as ClockLimit[], unreachable: failureText(e) }));
          if (limits.length) {
            facts.clockLimits = limits;
            facts.sources.push(`peripheral clock limits: ST's STM32CubeMX database (${[...new Set(limits.map((l) => l.peripheral))].join(", ")}; read from ${/^https?:/i.test(this.cubeDb) ? new URL(this.cubeDb).host : "a folder on the bench"})`);
          }
          if (unreachable) {
            facts.missing.push(`peripheral clock limits: some of the vendor's database could not be read (${unreachable})`);
            settled = false;
          } else if (!limits.length) facts.missing.push("peripheral clock limits: the vendor's database the bench is set up with gives none for this chip's peripherals in a form Deployable reads");
        }
      }
    } else facts.missing.push("pins: no pin data published for this vendor yet");
    // What register values mean in the vendor's words comes from its device header and driver headers (see vendor.ts).
    // The bench knows where one vendor publishes them; for any other, the checks that read them are not made.
    if (!stPart(part).stem) {
      facts.missing.push("device header: no source known for this vendor's CMSIS device header yet, so names the compiler does not know are looked up in the SVD alone");
      facts.missing.push("vendor driver headers: no source known for this vendor's driver headers yet, so register values are not explained in the vendor's words");
    }
    if (facts.peripherals.length && settled) {
      await this.folder(path.dirname(cached));
      await writeWhole(cached, JSON.stringify({ ...facts, at: Date.now() }));
    }
    return { facts, settled, ...(lookup.found ? {} : { svdMayCome: lookup.transient }) };
  }

  // The SVD, through the three sources in order.
  private svd(part: string): Promise<SvdLookup> {
    // One lookup per part at a time: the facts and the register checks of one request ask together.
    if (!partNamed(part)) return Promise.resolve({ why: NOT_A_PART, transient: false });
    const running = this.svdLookups.get(part);
    if (running) return running;
    const lookup = this.findSvd(part).catch((e: unknown): SvdLookup => ({ why: `the SVD could not be read: ${failureText(e)}`, transient: true })).finally(() => this.svdLookups.delete(part));
    this.svdLookups.set(part, lookup);
    return lookup;
  }
  private svdLookups = new Map<string, Promise<SvdLookup>>();

  private async findSvd(part: string): Promise<SvdLookup> {
    const svdCache = path.join(this.cacheDir, "svd");
    const index = path.join(svdCache, `${part.replace(/[^A-Z0-9_-]/g, "_")}.json`);
    type Entry = { file: string; device: string; vendor?: string; family?: string; origin: string; v?: number };
    let old: SvdFound | undefined, oldEntry: Entry | undefined;
    try {
      const hit = JSON.parse((await readRegular(index, 1024 * 1024)) ?? "") as Entry;
      // The entry names a file in this folder, by a plain name: nothing else is read on its word.
      if (typeof hit.file !== "string" || path.basename(hit.file) !== hit.file || !/^[A-Za-z0-9_.-]+$/.test(hit.file) || typeof hit.device !== "string" || typeof hit.origin !== "string" || [hit.vendor, hit.family].some((x) => x !== undefined && typeof x !== "string")) throw new Error("not an entry");
      const cached = { xml: (await readRegular(path.join(svdCache, hit.file), MAX_TEXT_BYTES)) ?? "", device: hit.device, ...(hit.vendor ? { vendor: hit.vendor } : {}), ...(hit.family ? { family: hit.family } : {}), origin: hit.origin };
      // An entry written by an older reader (one without the pack's series name, or with the pack's publisher for
      // the chip's maker) is looked up once more, where a pack can be reached; it is used as it is where none can.
      // A file cut short is no SVD: not used, not even where nothing else can be had.
      if (svdWhole(cached.xml)) {
        if (hit.v === SVD_INDEX) return { found: cached };
        old = cached;
        oldEntry = hit;
      }
    } catch { /* not cached */ }
    // Each source either has the part, or says it has not, or cannot be asked (the network, a tool): the last is
    // kept apart, because it says nothing about the chip.
    const problems: string[] = [];
    const ask = async (source: string, look: () => Promise<(SvdFound & { svdPath: string }) | undefined>) => {
      try { return await look(); } catch (e) { problems.push(`${source}: ${failureText(e)}`); return undefined; }
    };
    // The pack's source on GitHub first where it exists: it serves the SVD file alone, while the pack index means
    // downloading the whole pack (tens of MB) to take one file out of it.
    // The Zephyr workspace's own modules come before any network source: the chip maker's module, fetched for the
    // board build, often carries the SVD (Nordic's, Raspberry Pi's), and a machine behind a proxy reaches no pack index.
    const found = (await ask("installed packs", () => this.fromLocalPacks(part)))
      ?? (await ask("the Zephyr workspace's modules", () => this.fromModules(part)))
      ?? (this.opts.offline ? undefined : ((await ask("Open-CMSIS-Pack on GitHub", () => this.fromGitHub(part))) ?? (await ask("Arm's pack index", () => this.fromPackIndex(part)))));
    if (!found) {
      if (old) {
        // Not asked again when every source could be asked and none had it.
        if (oldEntry && !this.opts.offline && !problems.length) await writeWhole(index, JSON.stringify({ ...oldEntry, v: SVD_INDEX })).catch(() => undefined);
        // Otherwise it serves for now, and is looked up again later: what an older reader kept (the pack's publisher
        // for the chip's maker) is not to be kept as facts for a month.
        return { found: old, ...(problems.length || this.opts.offline ? { stale: true } : {}) };
      }
      if (this.opts.offline) return { why: "the bench works offline, and neither a CMSIS pack installed on this machine nor a module of the Zephyr workspace has this part", transient: true };
      if (problems.length) return { why: `not found, and not every source could be asked (${problems.join("; ")}): this says nothing about the chip, and it is looked up again on the next request`, transient: true };
      return { why: "no CMSIS pack found for this part (looked in the packs installed on this machine, the Zephyr workspace's modules, Open-CMSIS-Pack on GitHub and Arm's pack index); check the part number", transient: false };
    }
    await this.folder(svdCache);
    const file = `${path.basename(found.svdPath.replace(/\\/g, "/")).replace(/[^A-Za-z0-9_.-]/g, "_")}`;
    await writeWhole(path.join(svdCache, file), found.xml);
    await writeWhole(index, JSON.stringify({ file, device: found.device, vendor: found.vendor, family: found.family, origin: found.origin, v: SVD_INDEX }));
    const { svdPath: _p, ...svd } = found;
    return { found: svd };
  }

  private async fromLocalPacks(part: string) {
    const roots = [...(this.opts.packRoots ?? []), process.env.CMSIS_PACK_ROOT, path.join(os.homedir(), ".cache", "arm", "packs"), path.join(os.homedir(), ".local", "stm32cube", "packs")].filter((r): r is string => Boolean(r) && existsSync(r!));
    for (const root of roots) {
      for (const pdscPath of await findFiles(root, /\.pdsc$/i, 4)) {
        const pdsc = (await readRegular(pdscPath, MAX_TEXT_BYTES)) ?? "";
        const hit = svdInPdsc(pdsc, part);
        if (!hit) continue;
        // A pack description may write the path the Windows way (SVD\ACME1.svd). The file it names is read only
        // where it lies inside the pack's own folder.
        const member = packMember(hit.svd);
        if (!member) continue;
        const svdPath = path.join(path.dirname(pdscPath), ...member.split("/"));
        if (!within(path.dirname(pdscPath), svdPath)) continue;
        const xml = await readRegular(svdPath, MAX_TEXT_BYTES);
        if (xml !== undefined && svdWhole(xml)) return { xml, device: hit.device, vendor: hit.vendor, family: familyInPdsc(pdsc, hit.device), svdPath, origin: `installed pack ${path.basename(pdscPath, ".pdsc")}` };
      }
    }
    return undefined;
  }

  private async fromPackIndex(part: string) {
    const cache = path.join(this.cacheDir, "packs");
    await this.folder(cache);
    const idxFile = path.join(cache, "index.pidx");
    let index = "";
    try {
      if (Date.now() - (await stat(idxFile)).mtimeMs < 7 * DAY) index = await readFile(idxFile, "utf8");
    } catch { /* fetch it */ }
    if (!whole(index, "index")) {
      const at = this.opts.packIndexUrl ?? "https://www.keil.com/pack/index.pidx";
      const res = await this.get(at);
      if (!res) throw new Said(`there is no pack index at ${at} (HTTP 404)`);
      index = await res.text();
      // A page put in its place (a proxy's or a sign-in page, answered "200 OK"), or one cut short, is not kept: it
      // would say for a week that no pack has the part.
      if (!whole(index, "index")) throw new Said(`${new URL(at).host} sent something other than a whole pack index`);
      await writeWhole(idxFile, index);
    }
    for (const c of packCandidates(index, part)) {
      const base = c.url.endsWith("/") ? c.url : `${c.url}/`;
      const pdscRes = await this.get(`${base}${c.vendor}.${c.name}.pdsc`);
      if (!pdscRes) continue;
      const pdsc = await pdscRes.text();
      if (!whole(pdsc, "package")) throw new Said(`${new URL(base).host} sent something other than a whole pack description for ${c.vendor}.${c.name}`);
      const hit = svdInPdsc(pdsc, part);
      if (!hit) continue;
      const packFile = path.join(cache, `${c.vendor}.${c.name}.${c.version}.pack`);
      // Written whole or not at all (see download), so a pack under its name is complete.
      const ask = existsSync(packFile) || this.opts.fetch ? undefined : askFirst(`the pack ${c.vendor}.${c.name} from ${new URL(base).host} (tens to hundreds of MB)`);
      if (ask) throw new Said(ask);
      if (!existsSync(packFile) && !(await this.download(`${base}${c.vendor}.${c.name}.${c.version}.pack`, packFile))) continue;
      // A pack is a zip archive; only the SVD is taken out of it.
      const member = packMember(hit.svd);
      if (!member) throw new Said(`the pack description of ${c.vendor}.${c.name} names its SVD in a way that is not a file inside the pack; not used`);
      // unzip reads [ ] * ? in a name as a pattern: each is escaped, so only the file named is taken out.
      const out = await run("unzip", ["-p", packFile, member.replace(/[\[\]*?\\]/g, "\\$&")], { maxBuffer: 64 * 1024 * 1024 }).catch(async (e: unknown) => {
        const said = String((e as { stderr?: unknown }).stderr ?? "");
        // The pack has no such file: it does not have this part's SVD after all.
        if (/not matched|cannot find .*\bin\b/i.test(said) && !/zipfile|central directory/i.test(said)) return undefined;
        if ((e as { code?: unknown }).code === "ENOENT") throw new Said("unzip is not installed on this machine, and a CMSIS pack is a zip archive");
        // A damaged archive (one from before downloads were written whole) is deleted, to be fetched again.
        await rm(packFile, { force: true }).catch(() => undefined);
        throw new Said(`the pack ${c.vendor}.${c.name} ${c.version} could not be unpacked (${failureText(e)}); it was deleted and is downloaded again next time`);
      });
      if (out && svdWhole(out.stdout)) return { xml: out.stdout, device: hit.device, vendor: hit.vendor, family: familyInPdsc(pdsc, hit.device), svdPath: hit.svd, origin: `${c.vendor}.${c.name} ${c.version} (Arm pack index)` };
    }
    return undefined;
  }

  /**
   * The chip's SVD in the Zephyr workspace's fetched modules, where its maker ships one there: Nordic's
   * (modules/hal/nordic/nrfx/mdk/nrf52840.svd), Raspberry Pi's (modules/hal/rpi_pico/src/rp2040/hardware_regs/RP2040.svd).
   * The file is the one named after the part, whatever the case of its letters; a part with a package or ordering
   * suffix (nRF52840-QIAA) takes the file named after its start, and a chip with one file per core (nrf5340_application,
   * nrf5340_network) takes the first by name, which the source line says.
   */
  private async fromModules(part: string) {
    const want = part.toLowerCase();
    const roots = this.opts.moduleRoots ?? moduleRoots();
    for (const root of roots) {
      const files = await this.moduleSvds(root);
      const stem = (f: string) => path.basename(f).replace(/\.svd$/i, "").toLowerCase();
      const sep = /^[-_]/;
      const exact = files.filter((f) => stem(f) === want);
      const longer = files.filter((f) => stem(f).startsWith(want) && sep.test(stem(f).slice(want.length)));
      const shorter = files.filter((f) => stem(f).length >= 5 && want.startsWith(stem(f)) && sep.test(want.slice(stem(f).length))).sort((a, b) => stem(b).length - stem(a).length);
      for (const file of [...exact, ...longer.sort(), ...shorter].slice(0, 4)) {
        const xml = await readRegular(file, MAX_TEXT_BYTES);
        if (xml === undefined || !svdWhole(xml)) continue;
        const head = xml.split(/<peripherals>/)[0]!;
        const rel = path.relative(root, file).split(path.sep).join("/");
        const others = longer.length > 1 && !exact.length ? `; one of ${longer.length} files for this part: ${longer.map((f) => path.basename(f)).sort().slice(0, 4).join(", ")}` : "";
        const vendor = clean(tag(head, "vendor"))?.slice(0, 60);
        return { xml, device: (clean(tag(head, "name")) ?? part).slice(0, 60), ...(vendor ? { vendor } : {}), svdPath: file, origin: `the chip maker's module in the Zephyr workspace (modules/${rel}${others})` };
      }
    }
    return undefined;
  }

  /** The .svd files under a modules folder, listed at most once a minute: a board build may fetch a module at any time. */
  private async moduleSvds(root: string): Promise<string[]> {
    const known = this.moduleLists.get(root);
    if (known && Date.now() - known.at < 60_000) return known.files;
    const files = existsSync(root) ? await findFiles(root, /\.svd$/i, 8, 20_000) : [];
    this.moduleLists.set(root, { at: Date.now(), files });
    return files;
  }
  private moduleLists = new Map<string, { at: number; files: string[] }>();

  private async fromGitHub(part: string) {
    // The packs whose sources Arm publishes on GitHub, by how part numbers start: ST's, one per series
    // (STM32G4xx_DFP, STM32WBxx_DFP, STM32WBAxx_DFP). A series without one is not found there (404) and is looked
    // for in the pack index.
    const { family } = stPart(part);
    if (!family) return undefined;
    const repo = `STM32${family.toUpperCase()}xx_DFP`;
    const raw = `https://raw.githubusercontent.com/Open-CMSIS-Pack/${repo}/main`;
    const pdscRes = await this.get(`${raw}/Keil.${repo}.pdsc`);
    if (!pdscRes) return undefined;
    const pdsc = await pdscRes.text();
    if (!whole(pdsc, "package")) throw new Said(`raw.githubusercontent.com sent something other than a whole pack description for ${repo}`);
    const hit = svdInPdsc(pdsc, part);
    if (!hit) return undefined;
    const member = packMember(hit.svd);
    if (!member) return undefined;
    const svdRes = await this.get(`${raw}/${member.split("/").map(encodeURIComponent).join("/")}`);
    if (!svdRes) return undefined;
    const xml = await svdRes.text();
    if (!svdWhole(xml)) throw new Said(`the SVD ${hit.svd} from GitHub came incomplete`);
    return { xml, device: hit.device, vendor: hit.vendor, family: familyInPdsc(pdsc, hit.device), svdPath: hit.svd, origin: `Keil.${repo} (Open-CMSIS-Pack on GitHub)` };
  }

  /** Where the bench's owner keeps the vendor's configuration database: a folder or an address (see clocklimits.ts). */
  private get cubeDb(): string | undefined {
    const at = (this.opts.cubeDb ?? process.env.DEPLOYABLE_CUBEMX_DB ?? "").trim().replace(/\/+$/, "");
    return at || undefined;
  }

  /**
   * The clock limits of a chip's peripherals: the rules of each peripheral file its pin file names, read once and
   * kept. `unreachable` says why some file could not be read from a remote copy (that may pass; nothing is kept then).
   */
  private async clockLimits(pinFile: string): Promise<{ limits: ClockLimit[]; unreachable?: string }> {
    const db = this.cubeDb;
    if (!db) return { limits: [] };
    const mcu = await readFile(path.join(this.cacheDir, "st-pins", `${pinFile}.xml`), "utf8").catch(() => "");
    const dir = path.join(this.cacheDir, "st-ip");
    const remote = /^https?:/i.test(db);
    let unreachable: string | undefined;
    let found = 0;
    const absent: string[] = [];
    const read = async (file: string): Promise<string> => {
      if (!remote) {
        for (const at of [path.join(db, "IP", file), path.join(db, "mcu", "IP", file), path.join(db, file)]) {
          const text = await readFile(at, "utf8").catch(() => undefined);
          if (text !== undefined) { found++; return text; }
        }
        return "";
      }
      const local = path.join(dir, file);
      const kept = await readFile(local, "utf8").catch(() => undefined);
      if (kept) found++;
      if (kept !== undefined || this.opts.offline) return kept ?? "";
      // A file the copy does not have is remembered as empty, so it is not asked for again (see below); one that
      // could not be fetched is not remembered at all.
      const res = await this.get(`${db}/IP/${encodeURIComponent(file)}`).catch((e: unknown) => { unreachable ??= (e as Error).message; return null; });
      if (res === null) return "";
      if (!res) { absent.push(local); return ""; }
      const text = await res.text();
      await this.folder(dir);
      await writeWhole(local, text);
      found++;
      return text;
    };
    const out: ClockLimit[] = [];
    // The GPIO file is the pin data read elsewhere, and large; it holds no clock rules.
    const files = ipFilesOf(mcu).filter((f) => f.peripheral !== "GPIO");
    for (let i = 0; i < files.length; i += 4) {
      const texts = await Promise.all(files.slice(i, i + 4).map((f) => read(f.file)));
      texts.forEach((text, k) => {
        const f = files[i + k]!;
        for (const l of text ? parsePrescalerLimits(text) : []) out.push({ peripheral: f.peripheral, instances: f.instances, ...l });
      });
    }
    // A folder or address with none of the chip's files is not the database (a wrong setting, a drive not mounted):
    // said, and nothing is remembered of it, so the limits are read once it is set right.
    if (files.length && !found && !unreachable) {
      unreachable = `${remote ? new URL(db).host : db} has none of this chip's peripheral files (such as ${files[0]!.file}); DEPLOYABLE_CUBEMX_DB should name the db/mcu folder of an installed STM32CubeMX, or a copy of it`;
    } else if (absent.length) {
      await this.folder(dir);
      for (const local of absent) await writeWhole(local, "");
    }
    return { limits: out, ...(unreachable ? { unreachable } : {}) };
  }

  /** When ST's list of pin-data files was last asked for again in this process (see stPins). */
  private pinListAsked = 0;

  /**
   * ST's pin data for a part: the file that covers it, or why there is none and whether that may change. The list
   * of files is kept under the cache and asked for again once a month, and sooner (a day after the last time, at
   * most every ten minutes) when it has no file for the part: ST adds parts to it.
   */
  private async stPins(part: string): Promise<PinData | { why: string; transient: boolean }> {
    const dir = path.join(this.cacheDir, "st-pins");
    const listFile = path.join(dir, "files.txt");
    const repo = "https://github.com/STMicroelectronics/STM32_open_pin_data";
    // The list of files, without their contents: a tree-only clone of ST's repository.
    const relist = async (fresh: boolean) => {
      const listed = await (this.opts.list ? this.opts.list(repo, "mcu") : this.treeList(dir, repo, "mcu", fresh))
        .catch((e: unknown) => { throw new Said(`could not list ST's pin-data files on github.com: ${failureText(e)}`); });
      const names = listed.filter(pinFileName);
      if (!names.length) throw new Said("ST's pin data lists no files");
      await this.folder(dir);
      await writeWhole(listFile, names.join("\n"));
      return names;
    };
    let files: string[] | undefined, age = 0;
    try {
      files = (await readFile(listFile, "utf8")).split("\n").filter(pinFileName);
      age = Date.now() - (await stat(listFile)).mtimeMs;
    } catch { /* not listed yet */ }
    if (!files?.length) {
      if (this.opts.offline) return { why: "the bench works offline and has no copy of ST's pin data", transient: true };
      files = await relist(false);
      age = 0;
    }
    const matching = (list: string[]) => list.map((f) => ({ f, m: pinFileMatches(f, part) })).filter((x): x is { f: string; m: NonNullable<ReturnType<typeof pinFileMatches>> } => Boolean(x.m));
    let matches = matching(files);
    let behind = false;
    if ((!matches.length && age > DAY) || age > 30 * DAY) {
      if (!this.opts.offline && Date.now() - this.pinListAsked > 10 * 60_000) {
        this.pinListAsked = Date.now();
        const fresh = await relist(true).catch(() => undefined);
        if (fresh) { files = fresh; matches = matching(files); } else behind = true;
      } else behind = true;
    }
    if (!matches.length) {
      // The files that cover the longest start of the part number: what was probably meant.
      let near: string[] = [];
      for (let k = part.length - 1; k >= 9 && !near.length; k--) near = files.filter((f) => pinFileMatches(f, part.slice(0, k))).slice(0, 6);
      const named = near.map((f) => f.replace(/\.xml$/, ""));
      return {
        why: `no file of ST's pin data matches ${part}${named.length ? ` (the nearest: ${named.join(", ")})` : ""}, so pins and alternate functions were not checked${behind ? `; the bench's list of ST's files is ${Math.round(age / DAY)} days old and could not be fetched again` : ""}`,
        transient: behind,
      };
    }
    // The usual package when the part number does not say: plain LQFP ("Tx") before BGA, CSP and variants. A file
    // that names the whole part number beats one that passes over its last letters (see pinFileMatches).
    const rank = (f: string) => (/\)Tx\.xml$|[A-Z]Tx\.xml$/.test(f) ? 0 : /Tx[A-Z]+\.xml$/.test(f) ? 2 : 1);
    matches.sort((a, b) => Number(b.m.full) - Number(a.m.full) || (a.m.ignored?.length ?? 0) - (b.m.ignored?.length ?? 0) || rank(a.f) - rank(b.f));
    const file = matches[0]!.f;
    // Other files the part number covers as well, where it does not name the package.
    const others = matches[0]!.m.full ? [] : matches.slice(1).map((x) => x.f.replace(/\.xml$/, ""));
    const local = path.join(dir, file);
    let xml = await readFile(local, "utf8").catch(() => undefined);
    if (xml === undefined || !/<Pin\b/.test(xml)) {
      if (this.opts.offline) return { why: `the bench works offline and has not fetched ST's pin data for ${file.replace(/\.xml$/, "")}`, transient: true };
      const res = await this.get(`https://raw.githubusercontent.com/STMicroelectronics/STM32_open_pin_data/master/mcu/${encodeURIComponent(file).replace(/%2F/g, "/")}`);
      // Listed but not there: the list is out of date. It is asked for again now, for the next request.
      if (!res) {
        await relist(true).catch(() => undefined);
        return { why: `ST's pin data no longer has ${file.replace(/\.xml$/, "")}, which the bench's list of its files named`, transient: true };
      }
      xml = await res.text();
      await this.folder(dir);
      await writeWhole(local, xml);
    }
    // The chip's GPIO data file names the alternate-function number of every pin and signal.
    const gpio = /<IP\b[^>]*\bName="GPIO"[^>]*\bVersion="([^"]+)"/.exec(xml)?.[1] ?? /<IP\b[^>]*\bVersion="([^"]+)"[^>]*\bName="GPIO"/.exec(xml)?.[1];
    let af: Record<string, Record<string, number>> | undefined;
    let afMissing: PinData["afMissing"];
    if (gpio && /^[\w.-]+$/.test(gpio)) {
      const modesFile = path.join(dir, `GPIO-${gpio}_Modes.xml`);
      let modes = await readFile(modesFile, "utf8").catch(() => "");
      if (!modes && !this.opts.offline) {
        try {
          const res = await this.get(`https://raw.githubusercontent.com/STMicroelectronics/STM32_open_pin_data/master/mcu/IP/GPIO-${gpio}_Modes.xml`);
          if (res) {
            modes = await res.text();
            await writeWhole(modesFile, modes);
          } else afMissing = { why: `ST's pin data has no GPIO file GPIO-${gpio}_Modes.xml`, transient: false };
        } catch (e) { afMissing = { why: `ST's GPIO data could not be fetched (${(e as Error).message})`, transient: true }; }
      } else if (!modes) afMissing = { why: "the bench works offline and has not fetched ST's GPIO data for this chip", transient: true };
      if (modes) af = parseGpioModes(modes);
    }
    return { ...parsePinData(xml), ...(af ? { af } : {}), file: file.replace(/\.xml$/, ""), others, ...(afMissing ? { afMissing } : {}) };
  }
}

async function findFiles(root: string, re: RegExp, depth: number, maxFolders = 5_000): Promise<string[]> {
  const out: string[] = [];
  let folders = 0;
  const walk = async (d: string, left: number) => {
    if (++folders > maxFolders) return;
    let items;
    try { items = await readdir(d, { withFileTypes: true }); } catch { return; }
    for (const it of items) {
      const full = path.join(d, it.name);
      if (it.isFile() && re.test(it.name)) out.push(full);
      else if (it.isDirectory() && left > 0 && !it.name.startsWith(".")) await walk(full, left - 1);
    }
  };
  await walk(root, depth);
  return out;
}

const ACCESS_MARK: Record<string, string> = { "read-only": "ro", "write-only": "wo", "read-write": "rw", writeOnce: "w1", "read-writeOnce": "rw1" };
const WRITE_MARK: Record<string, string> = { oneToClear: "w1c", oneToSet: "w1s", oneToToggle: "w1t", zeroToClear: "w0c", zeroToSet: "w0s", zeroToToggle: "w0t", clear: "wc", set: "ws" };

/**
 * A register's fields as a model needs them to write code without recalling anything: every field, lowest bit first,
 * with its bit or bits (UE[0] M0[12] DEDT[20:16]), by the header's name where it has one (byOffset), and how it may be
 * written where that is not plain read-write. Access all fields share is said once, before the list.
 */
/**
 * The device header's names for a register's fields, by bit position: a field under another name (byOffset), one
 * header field over several of the SVD's (spans), and an SVD field the header names bit by bit (splits).
 */
interface HeaderNames { prefix: string; byOffset: Map<number, string>; spans: Map<number, { name: string; width: number }>; splits: Map<number, string[]> }

function fieldsText(r: PeripheralRegisters["registers"][number], hn?: HeaderNames): string {
  const byOffset = hn?.byOffset, spans = hn?.spans;
  const info = r.fieldInfo ?? [];
  if (!info.length) return r.fields.length ? `: ${r.fields.join(" ")}` : "";
  const accesses = [...new Set(info.map((f) => f.access ?? ""))];
  const common = accesses.length === 1 && accesses[0] ? accesses[0] : undefined;
  const sorted = [...info].sort((a, b) => (a.offset ?? 99) - (b.offset ?? 99));
  const marksOf = (f: FieldInfo) => [
    ...(f.access && f.access !== common && (f.access !== "read-write" || common) ? [ACCESS_MARK[f.access] ?? f.access] : []),
    ...(f.writeAction ? [WRITE_MARK[f.writeAction] ?? f.writeAction] : []),
  ].join(",");
  const words: string[] = [];
  let skipTo = -1;
  for (const f of sorted) {
    if (f.offset !== undefined && f.offset < skipTo) continue;
    // A field the header names as one over several of the SVD's (DEDT[20:16] for DEDT0 … DEDT4): written as the header's.
    const span = f.offset !== undefined ? spans?.get(f.offset) : undefined;
    if (span) {
      skipTo = f.offset! + span.width;
      const marks = [...new Set(sorted.filter((x) => x.offset !== undefined && x.offset >= f.offset! && x.offset < skipTo).map(marksOf))];
      words.push(`${span.name}[${skipTo - 1}:${f.offset}]${marks.length === 1 && marks[0] ? `:${marks[0]}` : ""}`);
      continue;
    }
    const marks = marksOf(f);
    const split = f.offset !== undefined ? hn?.splits.get(f.offset) : undefined;
    if (split) {
      split.forEach((n, i) => words.push(`${n}[${f.offset! + i}]${marks ? `:${marks}` : ""}`));
      continue;
    }
    const name = (f.offset !== undefined ? byOffset?.get(f.offset) : undefined) ?? f.name;
    const bits = f.offset === undefined ? "" : f.width > 1 ? `[${f.offset + f.width - 1}:${f.offset}]` : `[${f.offset}]`;
    words.push(`${name}${bits}${marks ? `:${marks}` : ""}`);
  }
  return `${common && common !== "read-write" ? ` ${ACCESS_MARK[common] ?? common}` : ""}: ${words.join(" ")}`;
}

/** The registers of some peripherals as a short block for a model: each register's place, reset and fields with their bits. */
export function registersBlock(sets: PeripheralRegisters[], budget = 3500, vendor?: VendorMeanings, inUse: string[] = []): string {
  if (!sets.length) return "";
  const lines: string[] = [];
  let used = 0;
  // The vendor driver's names for a field's values, where the SVD lists none (trigger sources, DMA requests, dividers):
  // "7 EXT_TIM6_TRGO". A long list is cut to the entries that name a peripheral in use.
  const shown = new Set<string>();
  const vendorValues = (peripheral: string, field: string): string | undefined => {
    if (!vendor) return undefined;
    const key = vendorKey(vendor.values.keys(), peripheral, field);
    const mine = `_${peripheral.toUpperCase()}_`;
    const every = key ? vendor.values.get(key)! : [];
    const all = every.some((v) => v.name.includes(mine)) ? every.filter((v) => v.name.includes(mine)) : every;
    // Once per peripheral: a register repeated per channel (C0CR … C15CR) has the same values each time.
    if (all.length < 2 || shown.has(`${peripheral}|${key}`)) return undefined;
    shown.add(`${peripheral}|${key}`);
    const prefix = all.map((v) => v.name).reduce((a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return a.slice(0, i); }).replace(/[A-Z0-9]+$/, "");
    const tokens = inUse.map((x) => x.toUpperCase().replace(/_.*$/, "")).filter((t) => t !== peripheral.toUpperCase());
    const named = (v: { name: string }) => tokens.some((t) => new RegExp(`(?:^|[^A-Z0-9])${escapeRe(t)}(?:[^0-9]|$)`).test(v.name.slice(prefix.length).toUpperCase().replace(/_/g, " ")));
    const some = all.length > 16 ? all.filter(named).slice(0, 15) : all;
    if (!some.length) return undefined;
    // With a cut list, the value the field has when left alone is shown too.
    const pick = some.length < all.length ? [...all.filter((v) => v.value === 0).slice(0, 1), ...some].filter((v, i, a) => a.indexOf(v) === i) : some;
    return `    ${field} (the vendor driver's values${pick.length < all.length ? `, ${pick.length} of ${all.length}` : ""}): ${pick.map((v) => `${v.value} ${v.name.slice(prefix.length) || v.name}`).join("; ")}`;
  };
  // Bits that work the other way round from their name: clearing them switches the feature on.
  const inverted = (peripheral: string, register: string, field: string): string | undefined => {
    if (!vendor) return undefined;
    // By the header's kind for the peripheral: I2C for I2C1, GPIO for GPIOA (I2C_CR1_ANFOFF).
    const reg = register.toUpperCase().replace(/_(?:OUTPUT|INPUT|ALTERNATE\d*)$/i, "");
    const b = kindsOf(peripheral).map((k) => vendor.bits.get(`${k}_${reg}_${field.toUpperCase()}`)).find(Boolean);
    return b?.clear && /^Enable\b/i.test(b.clear) && b.set && /^Disable\b/i.test(b.set) ? `    ${field}: CLEAR this bit to ${b.clear.replace(/\s*\(LL_\w+\)$/, "").replace(/^E/, "e")}; setting it does the opposite` : undefined;
  };
  // The names the vendor's header gives a register's fields, which are what the code must be written with. The SVD
  // often spells them differently (MODER5 in the SVD, GPIO_MODER_MODE5 in the header), and a model shown one
  // spelling invents the other. Fields are matched by bit position, so no table of spellings is kept.
  const headerNames = (peripheral: string, register: string, info: FieldInfo[]): HeaderNames | undefined => {
    if (!vendor) return undefined;
    const kinds = kindsOf(peripheral);
    const reg = register.toUpperCase().replace(/_(?:OUTPUT|INPUT|ALTERNATE\d*)$/i, "");
    const regs = [...new Set([reg, reg.replace(/^C\d+(CR|FR)$/, "Cx$1"), reg.replace(/^(CCR|CNDTR|CPAR|CMAR)\d+$/, "$1"), reg.replace(/^RG\d+CR$/, "RGxCR"), reg.replace(/\d+$/, "")])];
    // How many bits a header field's mask covers from its position on (3 for OC1M, whose fourth bit lies apart; none
    // for EXTI_EMR2_EM, a mask of several lines that leaves out bit 0 where its _Pos is).
    const widthIn = (name: string, pos: number): number | undefined => {
      const mask = vendor.evaluate(`${name}_Msk`);
      if (mask === undefined) return undefined;
      let w = 0;
      while (pos + w < 32 && Math.floor(mask / 2 ** (pos + w)) % 2 === 1) w++;
      return w;
    };
    let bestFit: HeaderNames | undefined;
    let bestCount = 0;
    for (const k of kinds) for (const rg of regs) {
      const prefix = `${k}_${rg}_`;
      const byOffset = new Map<number, string>();
      for (const f of info) {
        if (f.offset === undefined) continue;
        // The header's field at this bit position: its _Pos has this value and its mask this width.
        const direct = vendor.names.has(`${prefix}${f.name.toUpperCase()}_Pos`) && vendor.evaluate(`${prefix}${f.name.toUpperCase()}_Pos`) === f.offset ? f.name.toUpperCase() : undefined;
        if (direct) byOffset.set(f.offset, direct);
      }
      // Header fields at the position of an SVD field under another name. Taken only where the widths agree: the
      // header's USART_BRR_LPUART (20 bits at 0) is not the SVD's DIV_Fraction (4 bits at 0). A header field that
      // covers several whole SVD fields (USART_CR1_DEDT over DEDT0 … DEDT4) stands for them all.
      const spans = new Map<number, { name: string; width: number }>();
      const splits = new Map<number, string[]>();
      if (byOffset.size < info.filter((f) => f.offset !== undefined).length) {
        for (const n of vendor.names) {
          if (!n.startsWith(prefix) || !n.endsWith("_Pos")) continue;
          const pos = vendor.evaluate(n);
          const f = pos !== undefined && !byOffset.has(pos) ? info.find((x) => x.offset === pos) : undefined;
          if (!f || pos === undefined) continue;
          const name = n.slice(prefix.length, -4);
          const width = widthIn(n.slice(0, -4), pos);
          if (width === undefined || width === f.width) { byOffset.set(pos, name); continue; }
          const covered = info.filter((x) => x.offset !== undefined && x.offset >= pos && x.offset < pos + width);
          const exact = covered.length > 1 && covered.every((x) => x.offset! + x.width <= pos + width && !byOffset.has(x.offset!)) && Math.max(...covered.map((x) => x.offset! + x.width)) === pos + width;
          if (exact && ![...spans].some(([p, s]) => p < pos + width && pos < p + s.width)) spans.set(pos, { name, width });
        }
        // A field the header names under its own width is shown as that, not inside a wider one.
        for (const [p, s] of spans) if ([...byOffset.keys()].some((o) => o >= p && o < p + s.width)) spans.delete(p);
        // A field the header names only bit by bit, as bits of another (the SVD's OC1M_1 at bit 16 is the header's
        // TIM_CCMR1_OC1M_3, while its TIM_CCMR1_OC1M_1 is bit 5; the SVD's TS_1[21:20] is TS_3 and TS_4): the
        // header's names whose values are those bits.
        const bits = [...vendor.names].filter((n) => n.startsWith(prefix) && /_\d+$/.test(n)).sort((a, b) => a.length - b.length);
        for (const f of info) {
          if (!f.width || f.offset === undefined || byOffset.has(f.offset) || [...spans].some(([p, s]) => f.offset! >= p && f.offset! < p + s.width)) continue;
          const named = [...Array(f.width).keys()].map((i) => bits.find((x) => vendor.evaluate(x) === 2 ** (f.offset! + i))?.slice(prefix.length));
          // All bits of one header field (TS_3, TS_4), or the field is not the header's.
          if (!named.every(Boolean) || new Set(named.map((n) => n!.replace(/_\d+$/, ""))).size !== 1) continue;
          if (f.width === 1) byOffset.set(f.offset, named[0]!);
          else splits.set(f.offset, named as string[]);
        }
      }
      const count = byOffset.size + spans.size + splits.size;
      if (count > bestCount) { bestFit = { prefix, byOffset, spans, splits }; bestCount = count; }
    }
    return bestFit;
  };
  // Value names the header defines for a field (RCC_CFGR_SW_PLL), bit names and masks aside. Where it defines none,
  // a value is written as a number shifted to the field's position.
  const headerValues = (prefix: string, field: string): string[] =>
    vendor ? [...vendor.names].filter((n) => n.startsWith(`${prefix}${field}_`) && !/_(?:Pos|Msk)$/.test(n) && !/_\d+$/.test(n)).slice(0, 10) : [];
  if (vendor) {
    const note = "How names are written (from the vendor's header, which the code includes): PERIPHERAL->REGISTER, and for a field PREFIX_FIELD (its mask), PREFIX_FIELD_Pos (its position) and PREFIX_FIELD_Msk, with the PREFIX given beside each register. A field's value is written (value << PREFIX_FIELD_Pos); a name for a value exists only where it is listed under \"named values\". No other names exist.";
    lines.push(note);
    used += note.length;
  }
  // Waits the vendor's driver says these peripherals need: nothing in a register description states them.
  const delays = waitsFor(vendor, sets.map((p) => p.peripheral));
  if (delays.length) {
    const block = `Waits the vendor's driver requires for these peripherals (from its headers; the code must make each one where it applies, by a counted loop or a timer, never by assuming the instructions in between take long enough):\n${delays.map((d) => `- ${d.peripheral}: at least ${d.value} ${d.unit}: ${d.text} (${d.name})`).join("\n")}`;
    lines.push(block);
    used += block.length;
  }
  // How fields are written below: positions and access, from the SVD.
  const legend = "Each register: its offset from the peripheral's base (@), its value after reset, and its fields lowest bit first, as NAME[bit] or NAME[msb:lsb]; ro read-only, wo write-only, w1c write 1 to clear (other marks as the SVD names the write).";
  lines.push(legend);
  used += legend.length;
  const left: string[] = [];
  for (const p of sets) {
    if (used > budget) { left.push(p.peripheral); continue; }
    const head = `${p.peripheral}${p.base ? ` @ ${p.base}` : ""}${p.description ? ` — ${p.description}` : ""}`;
    lines.push(head);
    used += head.length;
    if (p.interrupts?.length) {
      const line = `  interrupts: ${p.interrupts.map((i) => `${i.name} = ${i.value}`).join(", ")}`;
      lines.push(line);
      used += line.length;
    }
    for (const [ri, r] of p.registers.entries()) {
      const hn = headerNames(p.peripheral, r.name, r.fieldInfo ?? []);
      const line = `  ${r.name}${r.offset !== undefined ? ` @0x${r.offset.toString(16).toUpperCase().padStart(2, "0")}` : ""}${r.reset !== undefined ? `, reset 0x${(r.reset >>> 0).toString(16).toUpperCase().padStart(8, "0")}` : ""}${hn ? ` [${hn.prefix}]` : ""}${fieldsText(r, hn)}`;
      if (used + line.length > budget) {
        // Said, with what is left out: a register list cut without a word reads as the whole of it.
        const rest = p.registers.slice(ri).map((x) => x.name);
        lines.push(`  … ${rest.length} more register${rest.length === 1 ? "" : "s"} of ${p.peripheral} not shown for lack of room: ${rest.slice(0, 16).join(", ")}${rest.length > 16 ? ", …" : ""}`);
        used = budget + 1;
        break;
      }
      lines.push(line);
      used += line.length;
      if (hn) {
        const named = [...new Set([...hn.byOffset.values(), ...[...hn.spans.values()].map((s) => s.name)])].map((f) => headerValues(hn.prefix, f)).filter((v) => v.length).slice(0, 6);
        for (const v of named) {
          const nline = `    named values: ${v.join(", ")}`;
          if (used + nline.length > budget) break;
          lines.push(nline);
          used += nline.length;
        }
      }
      // The values the SVD names for a field, with its own words: what to write, not what to remember. Values it
      // says are not to be used are left out (see reservedWording); words that only mention one are kept.
      for (const f of r.fieldInfo ?? []) {
        const vals = (f.values ?? []).filter((v) => !reservedWording(v.description));
        if (vals.length < 2 || vals.length > 16 || /^(?:\w+ = \d+)$/.test(vals[0]!.description)) {
          const extra = (f.width > 1 && vals.length < 2 ? vendorValues(p.peripheral, f.name) : undefined) ?? (f.width === 1 ? inverted(p.peripheral, r.name, f.name) : undefined);
          if (extra && used + extra.length <= budget) { lines.push(extra); used += extra.length; }
          continue;
        }
        // A switch whose two values only say "disabled" and "enabled" tells nothing its name does not.
        if (f.width === 1 && vals.length === 2 && vals.every((v) => /\b(?:dis|en)abled?\b|\bon\b|\boff\b/i.test(v.description))) continue;
        const shownName = (hn && f.offset !== undefined ? hn.byOffset.get(f.offset) : undefined) ?? f.name;
        const vline = `    ${shownName}: ${vals.map((v) => `${v.value} ${v.description.replace(/\s+/g, " ").slice(0, 40)}`).join("; ")}`;
        if (used + vline.length > budget) break;
        lines.push(vline);
        used += vline.length;
      }
    }
  }
  if (left.length) lines.push(`Not shown for lack of room: ${left.join(", ")}.`);
  if (used > budget) lines.push("Ask again for fewer peripherals at a time, or with a larger budget (up to 24000), for what was left out.");
  return lines.join("\n");
}
