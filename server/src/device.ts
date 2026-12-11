import { execFile } from "node:child_process";
import { consoleText, judgeTrace, registerMap, settingRows, traceFirmware, writeLines, type TraceGate, type TraceJudgement, type TraceReport } from "./trace.js";
import { selectionFields, traceFields, undescribedSelections, type TraceFields } from "./tracefields.js";
import { resolveStimuli, stimulated, type Stimulated, type StimulusAsked } from "./tracestimulus.js";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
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
 *   2. Arm's public pack index (keil.com/pack/index.pidx): the pack is downloaded once;
 *   3. the pack's source on GitHub (Open-CMSIS-Pack), for vendors that publish it there.
 * Everything fetched is cached under the bench's data directory, so each family is fetched once.
 */

export interface DeviceFacts {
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
const clean = (s?: string) => s?.replace(/\s+/g, " ").trim();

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
    const registers: SvdPeripheral["registers"] = [];
    const regs = /<registers>([\s\S]*)<\/registers>/.exec(body)?.[1] ?? "";
    for (const r of regs.matchAll(/<register>([\s\S]*?)<\/register>/g)) {
      const rb = r[1]!;
      const rname = clean(tag(rb.split(/<fields>/)[0]!, "name"));
      if (!rname) continue;
      const fieldXml = [...(/<fields>([\s\S]*)<\/fields>/.exec(rb)?.[1] ?? "").matchAll(/<field>([\s\S]*?)<\/field>/g)].map((f) => f[1]!);
      const fields = fieldXml.map((f) => /<name>\s*([\w%\[\]]+)\s*<\/name>/.exec(f)?.[1]).filter((n): n is string => Boolean(n));
      // A field's width: <bitWidth>, <bitRange>[msb:lsb] or <lsb>/<msb>.
      const widthOf = (f: string) => {
        const w = /<bitWidth>\s*(\d+)/.exec(f)?.[1];
        if (w) return Number(w);
        const r = /<bitRange>\s*\[(\d+):(\d+)\]/.exec(f);
        if (r) return Number(r[1]) - Number(r[2]) + 1;
        const lsb = /<lsb>\s*(\d+)/.exec(f)?.[1], msb = /<msb>\s*(\d+)/.exec(f)?.[1];
        return lsb !== undefined && msb !== undefined ? Number(msb) - Number(lsb) + 1 : 0;
      };
      // The register's value width: its field of the same name (ARR in ARR), or all its fields together (BRR).
      const bare = rname.replace(/^\w+?_(?=[A-Z]+$)/, "");
      const own = fieldXml.find((f) => new RegExp(`<name>\\s*${bare}\\s*</name>`).test(f));
      const bits = own ? widthOf(own) : fieldXml.reduce((n, f) => n + widthOf(f), 0);
      const registerHead = rb.split(/<fields>/)[0]!;
      const registerAccess = clean(tag(registerHead, "access")) ?? peripheralAccess;
      const registerWrites = clean(tag(registerHead, "modifiedWriteValues"));
      const fieldInfo: FieldInfo[] = fieldXml.map((f) => {
        const name = /<name>\s*([\w%\[\]]+)\s*<\/name>/.exec(f)?.[1] ?? "";
        const values = [...f.matchAll(/<enumeratedValue>([\s\S]*?)<\/enumeratedValue>/g)]
          .map((e) => ({ value: Number(clean(tag(e[1]!, "value"))?.replace(/^#/, "0b") ?? NaN), description: clean(tag(e[1]!, "description")) ?? clean(tag(e[1]!, "name")) ?? "" }))
          .filter((e) => Number.isFinite(e.value));
        const off = /<bitOffset>\s*(\d+)/.exec(f)?.[1] ?? /<lsb>\s*(\d+)/.exec(f)?.[1] ?? /<bitRange>\s*\[\d+:(\d+)\]/.exec(f)?.[1];
        const head = f.split(/<enumeratedValues>/)[0]!;
        const description = clean(tag(head, "description"))?.slice(0, 120);
        const access = clean(tag(head, "access")) ?? registerAccess;
        const writeAction = clean(tag(head, "modifiedWriteValues")) ?? registerWrites;
        return { name, width: widthOf(f), ...(off !== undefined ? { offset: Number(off) } : {}), ...(values.length ? { values } : {}), ...(description && description !== name ? { description } : {}), ...(access ? { access } : {}), ...(writeAction && writeAction !== "modify" ? { writeAction } : {}) };
      }).filter((f) => f.name);
      const offsetText = clean(tag(rb.split(/<fields>/)[0]!, "addressOffset"));
      const addressOffset = offsetText !== undefined ? Number(offsetText) : NaN;
      const resetText = clean(tag(rb.split(/<fields>/)[0]!, "resetValue"));
      const reset = resetText !== undefined ? Number(resetText) : NaN;
      registers.push({ name: rname, ...(clean(tag(rb.split(/<fields>/)[0]!, "description")) ? { description: clean(tag(rb.split(/<fields>/)[0]!, "description"))!.slice(0, 80) } : {}), fields, ...(bits ? { bits } : {}), ...(fieldInfo.length ? { fieldInfo } : {}), ...(Number.isFinite(reset) ? { reset } : {}), ...(Number.isFinite(addressOffset) ? { offset: addressOffset } : {}) });
    }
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
export function parseSvdDevice(xml: string): { series?: string; cpu?: NonNullable<DeviceFacts["cpu"]> } {
  const head = xml.split(/<peripherals>/)[0]!;
  const series = clean(tag(head, "series"));
  const cpuXml = tag(head, "cpu");
  const core = cpuXml ? clean(tag(cpuXml, "name")) : undefined;
  // The device's <width> stands outside the <cpu> block: the size of its registers and its bus, in bits.
  const bits = Number(clean(tag(head.replace(/<cpu>[\s\S]*?<\/cpu>/, ""), "width")));
  if (!core || !cpuXml || !Number.isFinite(bits) || bits <= 0) return { ...(series ? { series } : {}) };
  const yes = (name: string) => /^(?:true|1)$/i.test(clean(tag(cpuXml, name)) ?? "");
  const fpu = !yes("fpuPresent") ? "none" : yes("fpuDP") ? "double" : "single";
  return { ...(series ? { series } : {}), cpu: { core, fpu, bits } };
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
const isOn = (r: SvdRegister, field: string): boolean => {
  const info = r.fieldInfo?.find((x) => x.name === field);
  return info?.offset !== undefined && r.reset !== undefined && ((r.reset >>> info.offset) & 1) === 1;
};

/** Clock gates named PERIPHERAL + EN in the enable registers of a controller (ST's RCC and those that follow its naming). */
function suffixGates(c: SvdPeripheral, map: Map<string, SvdPeripheral>): ClockGate[] {
  const regs = c.registers.filter((r) => /EN/.test(ownName(c, r.name)) && !/SMEN|LPEN|RST/.test(r.name));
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
    for (const r of p.registers) {
      const reg = r.name.replace(new RegExp(`^${escapeRe(p.name)}_`), "");
      if (!/^(?:ARR|PSC|BRR)$/.test(reg) || !r.bits) continue;
      // Timers with dithering (a DITHEN bit, as on the STM32G4) give the reload 4 extra fraction bits that count only
      // while dithering is on: ARR[19:0] is a 16-bit reload otherwise. A width already in whole bytes (32) is the reload's own.
      const dither = reg === "ARR" && r.bits % 8 !== 0 && p.registers.some((x) => /(?:^|_)CR1$/.test(x.name) && x.fields.includes("DITHEN"));
      widths[`${p.name}.${reg}`] = dither ? r.bits - 4 : r.bits;
    }
    const about = `${p.name} ${p.description ?? ""}`;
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
    const kind = /^[A-Z]+/.exec(peripheral)?.[0] ?? "";
    const key = [...vendor.values.keys()].find((k) => k.split("_")[0] === kind && k.endsWith(`_${field}`));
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
    const numbered = [...map.keys()].filter((k) => new RegExp(`^${owner}\\d+$`).test(k)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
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
        const bare = n.replace(new RegExp(`^${p.name}_`), "");
        return bare.includes(part[2]!) && [rn, `S${rn}`, `C${rn}`].includes(bare.replace(part[2]!, ""));
      }
      return [rn, `${pn}_${rn}`].some((k) => n === k || n.startsWith(`${k}_`)) || n.endsWith(`_${rn}`);
    };
    const views = regs.filter((x) => same(x.name));
    if (!views.length) {
      out.push(`${s.ref}: ${pn} has no register ${rn}; it has ${list([...new Set(regs.map((x) => x.name.replace(new RegExp(`^${pn}_`), "").replace(/_(?:ALTERNATE|INPUT|OUTPUT)$/i, "")))])}.`);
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
      out.push(`${s.ref}: ${pn}.${rn} has no field ${fn}; it has ${list([...new Set(views.flatMap((v) => v.fields))])}.`);
      continue;
    }
    if (f.width && s.value > 2 ** f.width - 1) {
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
      const BAD = /forbidden|reserved|cannot be written|not allowed|must not|wrong configuration|invalid|prohibited|not used/i;
      const named = f.values.find((v) => v.value === s.value);
      const good = f.values.filter((v) => !BAD.test(v.description));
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
      if (named && BAD.test(named.description)) out.push(`${s.ref} = ${s.value}: the chip's description says "${named.description}". Allowed: ${list(allowed, 6)}.`);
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
export function symbolHints(map: Map<string, SvdPeripheral>, names: string[], defined?: (name: string) => boolean): string[] {
  const out: string[] = [];
  for (const name of [...new Set(names)].slice(0, 10)) {
    // The vendor's own header is the final word: a name it defines is not the problem.
    if (defined?.(name)) continue;
    const m = /^([A-Z][A-Z0-9]*?)_([A-Z][A-Z0-9]*)_([A-Z][A-Z0-9]*?)(_Pos|_Msk|_\d+)?$/.exec(name);
    if (!m) continue;
    const [, per, reg, field, suffix = ""] = m;
    // The peripheral named, or for a kind (TIM, ADC, DAC), its instances.
    const ps = [...map.values()].filter((p) => p.name === per || p.name.replace(/\d+$/, "") === per);
    if (!ps.length) continue;
    const regsOf = (p: SvdPeripheral) => (p.registers.length ? p.registers : p.derivedFrom ? map.get(p.derivedFrom)?.registers ?? [] : []);
    // Register names as CMSIS writes them: without the instance or kind prefix the SVD may add (TIM2_CCMR1, DAC_CR).
    const bare = (p: SvdPeripheral, r: string) => r.toUpperCase().replace(new RegExp(`^(?:${p.name}|${p.name.replace(/\d+$/, "")})_`), "").replace(/_(?:ALTERNATE|INPUT|OUTPUT)$/i, "");
    // Already right somewhere: the problem is elsewhere (a missing include, say).
    if (ps.some((p) => regsOf(p).some((r) => bare(p, r.name) === reg && r.fields.some((f) => f.toUpperCase() === field)))) continue;
    const homes = [...new Set(ps.flatMap((p) => regsOf(p).filter((r) => r.fields.some((f) => f.toUpperCase() === field)).map((r) => bare(p, r.name))))];
    if (homes.length) {
      const fixed = `${per}_${homes[0]}_${field}${suffix}`;
      // Name the CMSIS spelling only when the header confirms it (or there is no header to ask).
      const sure = !defined || defined(fixed);
      out.push(`${name} does not exist: in this chip's SVD, ${field} is in ${per}->${homes[0]}${homes.length > 1 ? ` (also ${homes.slice(1, 3).join(", ")})` : ""}${sure ? `, so the CMSIS name is ${fixed}` : ""}.`);
    }
    else {
      const regFields = ps.flatMap((p) => regsOf(p).filter((r) => bare(p, r.name) === reg).flatMap((r) => r.fields));
      out.push(`${name} does not exist: this chip has no field ${field} in ${per}${regFields.length ? `; ${per}->${reg} has ${[...new Set(regFields)].slice(0, 10).join(", ")}` : ""}.`);
    }
  }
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
    const bare = (r: string) => r.toUpperCase().replace(new RegExp(`^(?:${p.name}|${p.name.replace(/\d+$/, "")})_`, "i"), "");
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
  const bare = (r: string) => r.toUpperCase().replace(new RegExp(`^(?:${p.name}|${p.name.replace(/\d+$/, "")})_`, "i"), "");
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
const ownRegister = (p: { name: string }, register: string) => register.toUpperCase().replace(new RegExp(`^(?:${p.name}|${p.name.replace(/\d+$/, "")})_`, "i"), "");

/** Without a vendor header: a name formed as CMSIS forms them (PERIPH_REG_FIELD, _Msk, _Pos) of a field the SVD has in this register. */
function svdNumber(fields: FieldInfo[], register: string, name: string): number | undefined {
  const m = new RegExp(`^[A-Z][A-Z0-9]*?_${register}_([A-Z0-9_]+?)(_Pos|_Msk)?$`).exec(name);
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
      const p = map?.get(u.instance.toUpperCase());
      const views = (p?.registers ?? []).filter((r) => r.name.toUpperCase().replace(new RegExp(`^(?:${p!.name}|${p!.name.replace(/\d+$/, "")})_`, "i"), "") === reg.toUpperCase());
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
  const svdField = (u: RegisterUse, field: string) => {
    const p = map?.get(u.instance.toUpperCase()) ?? map?.get(u.instance.replace(/_.*$/, "").toUpperCase());
    if (!p) return undefined;
    const regs = p.registers.length ? p.registers : p.derivedFrom ? map?.get(p.derivedFrom)?.registers ?? [] : [];
    const reg = u.register.toUpperCase().replace(/\[\d+\]$/, "");
    const views = regs.filter((r) => r.name.toUpperCase().replace(new RegExp(`^(?:${p.name}|${p.name.replace(/\d+$/, "")})_`), "").replace(/_(?:ALTERNATE|INPUT|OUTPUT)$/i, "") === reg);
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
      const sameReg = (k: string) => { const r = k.split("_")[1]!; return r === reg || (r.includes("x") && new RegExp(`^${r.replace(/x/g, "\\w*")}$`).test(reg)); };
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
  const BAD = /forbidden|reserved|cannot be written|not allowed|must not|wrong configuration|invalid|prohibited|not used/i;
  for (const u of uses) {
    const p = map.get(u.instance.toUpperCase());
    if (!p) continue;
    const regs = p.registers.length ? p.registers : p.derivedFrom ? map.get(p.derivedFrom)?.registers ?? [] : [];
    const bare = (r: string) => r.toUpperCase().replace(new RegExp(`^(?:${p.name}|${p.name.replace(/\d+$/, "")})_`), "").replace(/_(?:ALTERNATE|INPUT|OUTPUT)$/i, "");
    const reg = u.register.toUpperCase().replace(/\[\d+\]$/, "");
    const views = regs.filter((r) => bare(r.name) === reg);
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
        const good = f.values.filter((x) => !BAD.test(x.description));
        const complete = 2 ** f.width <= 8 || f.values.length >= 2 ** f.width / 2;
        // The value the register resets to is legal even where the description lists only the others.
        const view = views.find((x) => (x.fieldInfo ?? []).includes(f));
        const isReset = view?.reset !== undefined && f.offset !== undefined && f.width ? Math.floor(view.reset / 2 ** f.offset) % 2 ** f.width === v.value : false;
        const list = good.slice(0, 8).map((x) => `${x.value} ${x.description}`).join("; ");
        if (named && BAD.test(named.description)) out.push(`${u.file}:${u.line} writes ${v.value} into ${u.instance}->${u.register} ${f.name}; the SVD says "${named.description}". Values: ${list}.`);
        else if (!named && complete && !isReset) out.push(`${u.file}:${u.line} writes ${v.value} into ${u.instance}->${u.register} ${f.name}, which is not one of its values (${list}).`);
      }
    }
  }
  return [...new Set(out)];
}

// ── Packs ────────────────────────────────────────────────────────────────────────────────────

/** In a pack description (.pdsc): the SVD path for the first device whose name starts with the part number. */
export function svdInPdsc(pdsc: string, part: string): { device: string; svd: string; vendor?: string } | undefined {
  const want = part.toUpperCase();
  const vendor = /<vendor>\s*([^<]+?)\s*<\/vendor>/.exec(pdsc)?.[1];
  // Walk families, subfamilies and devices, remembering the nearest SVD declared above each device.
  const stack: (string | undefined)[] = [];
  let svd: string | undefined;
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
        if (m[1] === "device" && matches(name) && svd) return { device: name, svd, ...(vendor ? { vendor } : {}) };
        continue;
      }
      stack.push(svd);
      if (m[1] === "device") current = { name };
    } else if (m[4]) {
      if (m[4] === "device" && current) {
        const found = current.svd ?? svd;
        if (matches(current.name) && found) return { device: current.name, svd: found, ...(vendor ? { vendor } : {}) };
        current = undefined;
      }
      svd = stack.pop();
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
    if (n >= 3 && (n === stem.length || /^\d+$/.test(stem.slice(n)))) out.push({ url: a("url"), vendor: a("vendor"), name, version: a("version"), score: n });
  }
  return out.sort((x, y) => y.score - x.score).slice(0, 3).map(({ score: _s, ...rest }) => rest);
}

// ── Pins (ST open pin data) ──────────────────────────────────────────────────────────────────

/** Whether a pin-data file name such as "STM32G431R(6-8-B)Tx" covers the part; a part without a package matches any. */
export function pinFileMatches(fileName: string, part: string): { full: boolean } | undefined {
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

// ── The service ──────────────────────────────────────────────────────────────────────────────

/** An SVD and where it came from. */
type SvdFound = { xml: string; device: string; vendor?: string; family?: string; origin: string };
type Fetch = (url: string) => Promise<{ ok: boolean; status: number; text(): Promise<string>; arrayBuffer(): Promise<ArrayBuffer> }>;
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

export class Devices {
  private memo = new Map<string, Promise<DeviceFacts>>();

  constructor(
    private readonly cacheDir: string,
    private readonly opts: { fetch?: Fetch; packRoots?: string[]; offline?: boolean; packIndexUrl?: string; cmsisRoot?: string; /** Where the vendor's LL driver headers are, one folder per family (default: ll/ under the CMSIS root). */ llRoot?: string; /** A folder or address holding the vendor's configuration database, for clock limits (default: DEPLOYABLE_CUBEMX_DB; none: no limits). */ cubeDb?: string; /** Lists the file names in a folder of a git repository (default: a tree-only clone under the cache). */ list?: (repo: string, folder: string) => Promise<string[]> } = {},
  ) {}

  private get fetch(): Fetch {
    return this.opts.fetch ?? ((url) => fetch(url, { signal: AbortSignal.timeout(60_000) }));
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
        const res = await this.fetch(url).catch(() => undefined);
        if (!res?.ok) continue;
        const text = await res.text();
        if (text.length > 2_000_000) return undefined;
        await mkdir(dir, { recursive: true });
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
        const res = await this.fetch(src.url(use.file)).catch(() => undefined);
        const got = res?.ok ? await res.text() : undefined;
        if (got !== undefined && got.length <= 2_000_000) {
          await mkdir(path.dirname(local), { recursive: true });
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
      await mkdir(dir, { recursive: true });
      await writeFile(listFile, names.join("\n"));
      return names;
    })();
    this.folderLists.set(key, listing);
    // A list that could not be read is asked for again the next time, not remembered as absent.
    void listing.then((got) => { if (!got) this.folderLists.delete(key); });
    return listing;
  }

  private clones = new Map<string, Promise<string>>();
  /** The file names in a folder of a git repository, without their contents: a tree-only clone, made once under `dir`. */
  private async treeList(dir: string, url: string, folder: string): Promise<string[]> {
    const repo = path.join(dir, "repo");
    if (!this.clones.has(repo)) {
      const cloning = (async () => {
        await mkdir(dir, { recursive: true });
        if (!existsSync(repo)) await run("git", ["clone", "-q", "--depth", "1", "--filter=blob:none", "--no-checkout", url, repo], { timeout: 120_000 });
        return repo;
      })();
      this.clones.set(repo, cloning);
      cloning.catch(() => this.clones.delete(repo));
    }
    const { stdout } = await run("git", ["-C", await this.clones.get(repo)!, "ls-tree", "--name-only", "HEAD", `${folder}/`], { maxBuffer: 8 * 1024 * 1024 });
    return stdout.split("\n").filter(Boolean).map((f) => f.slice(folder.length + 1));
  }

  /** The facts for a part, cached. */
  facts(part: string): Promise<DeviceFacts> {
    const key = part.trim().toUpperCase();
    if (!this.memo.has(key)) this.memo.set(key, this.load(key).catch((e) => ({ part: key, peripherals: [], sources: [], missing: [`device data: ${(e as Error).message}`] })));
    return this.memo.get(key)!;
  }

  /** Registers and fields of some peripherals, from the SVD. */
  async registers(part: string, names: string[], enables: string[] = []): Promise<PeripheralRegisters[]> {
    const svd = await this.svd(part.trim().toUpperCase());
    if (!svd) return [];
    const map = parseSvd(svd.xml);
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
      const registers = control.convention === "suffix"
        ? ctl.registers
          .map((r) => ({ name: ownName(ctl, r.name), fields: r.fields.filter((f) => enableMatches(f, enables)) }))
          .filter((r) => r.fields.length && /EN/.test(r.name) && !/SMEN|LPEN/.test(r.name))
        : ctl.registers
          .map((r) => ({ name: ownName(ctl, r.name), fields: r.fields.filter((f) => control.gates.some((g) => g.register === ownName(ctl, r.name) && g.field === f && wanted.has(g.peripheral.toUpperCase()))) }))
          .filter((r) => r.fields.length);
      if (registers.length) sets.push({ peripheral: ctl.name, description: `clock enables for ${enables.join(", ")}`, registers });
    }
    return sets;
  }

  /**
   * The code's register accesses checked against the SVD (see checkRegisterUses), and what each means in the
   * vendor's words (see describeRegisterUses), where the bench has the chip's CMSIS header and its family's LL headers.
   */
  async checkCode(part: string, uses: RegisterUse[]): Promise<{ checked: boolean; problems: string[]; meanings: string[]; waits: VendorDelay[]; resets?: RegisterReset[]; enumerated?: EnumeratedRegister[]; kernelClocks?: KernelClock[]; selections: Selection[]; settings: FieldSettings[] }> {
    const svd = await this.svd(part.trim().toUpperCase()).catch(() => undefined);
    const map = svd ? parseSvd(svd.xml) : undefined;
    const vendor = await this.vendor(part).catch(() => undefined);
    const meanings = describeRegisterUses(map, vendor, uses);
    // The waits the vendor's driver requires for the peripherals these accesses are on, as data for the conductor's check.
    const waits = waitsFor(vendor, uses.map((u) => u.instance));
    // The selections the code writes, by the driver's name for each on the instance written, and the settings the
    // driver lists for the fields of the registers written: data for the conductor's checks.
    const chosen = selectionsOf(map, vendor, uses);
    if (!map) return { checked: false, problems: [], meanings, waits, ...chosen };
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
      this.vendorMemo.set(key, (async () => {
        const found = await this.vendorHeaders(key);
        return found?.ll.length ? vendorMeanings(found.cmsis, found.ll, [found.define, "USE_FULL_LL_DRIVER"]) : undefined;
      })().catch(() => undefined));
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

  /** The device header (stm32g431xx.h for STM32G431RB) in a folder of device headers by family. */
  private async deviceHeaderIn(root: string, stem: string, only?: string): Promise<{ family: string; text: string; define: string } | undefined> {
    for (const dir of only ? [only] : await readdir(root).catch(() => [] as string[])) {
      const files = await readdir(path.join(root, dir)).catch(() => [] as string[]);
      const f = files.find((x) => x.startsWith(stem) && x.endsWith(".h"));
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
      const cmsis = await this.deviceHeaderIn(path.join(imageRoot, "device"), stem);
      return cmsis ? { cmsis: cmsis.text, define: cmsis.define, ll: await this.llIn(path.join(llRoot, cmsis.family)) } : undefined;
    };
    const fromCache = async () => {
      const cmsis = await this.deviceHeaderIn(path.join(this.vendorCache, "device"), stem, family);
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
          await mkdir(tmp, { recursive: true });
          const clone = (repo: string, dir: string, folder: string) =>
            run("git", ["-c", "advice.detachedHead=false", "clone", "-q", "--depth", "1", "--filter=blob:none", "--sparse", `https://github.com/STMicroelectronics/${repo}`, dir], { cwd: tmp, timeout: 120_000 })
              .then(() => run("git", ["sparse-checkout", "set", folder], { cwd: path.join(tmp, dir), timeout: 120_000 }));
          await clone(`cmsis-device-${family}`, "device", "Include");
          await clone(`stm32${family}xx-hal-driver`, "driver", "Inc");
          const put = async (from: string, to: string, keep: RegExp) => {
            const names = (await readdir(from)).filter((f) => keep.test(f));
            if (!names.length) throw new Error("no headers");
            await rm(`${to}.new`, { recursive: true, force: true });
            await mkdir(`${to}.new`, { recursive: true });
            for (const f of names) await writeFile(path.join(`${to}.new`, f), await readFile(path.join(from, f)));
            await writeFile(path.join(`${to}.new`, ".fetched"), new Date().toISOString());
            await rm(to, { recursive: true, force: true });
            await rename(`${to}.new`, to);
          };
          await mkdir(path.join(this.vendorCache, "device"), { recursive: true });
          await mkdir(path.join(this.vendorCache, "ll"), { recursive: true });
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
    return (await this.deviceHeaderIn(path.join(this.opts.cmsisRoot ?? process.env.CMSIS_ROOT ?? "/opt/cmsis", "device"), stem))
      ?? (await this.deviceHeaderIn(path.join(this.vendorCache, "device"), stem));
  }

  /** Where the SVD puts the fields of register-bit names the compiler did not know (see symbolHints). */
  async symbolHints(part: string, names: string[]): Promise<string[]> {
    const svd = await this.svd(part.trim().toUpperCase()).catch(() => undefined);
    if (!svd) return [];
    // ST's CMSIS device header for the part, where the bench has it: stm32g431xx.h for STM32G431RB.
    const header = (await this.cmsisHeader(part.trim().toUpperCase()))?.text ?? "";
    const defined = header ? (n: string) => new RegExp(`^\\s*#\\s*define\\s+${n}\\b`, "m").test(header) : undefined;
    return symbolHints(parseSvd(svd.xml), names, defined);
  }

  /**
   * What a firmware image does to this chip's registers when it is run (see trace.ts): the registers, their
   * addresses, their reset values and the processor core all come from the chip's SVD.
   */
  async trace(part: string, firmware: string, seconds?: number, signal?: AbortSignal, report?: string[], stimuli?: StimulusAsked[]): Promise<TraceReport & TraceJudgement & { settings?: string[]; writeLines?: Record<string, string[]>; console?: string; undescribed?: string[]; stimulated?: Stimulated } & Partial<TraceFields>> {
    const svd = await this.svd(part.trim().toUpperCase()).catch(() => undefined);
    if (!svd) return { ran: false, reason: "no SVD for this chip", events: [], truncated: false, written: {}, irqsEnabled: [], unnamed: [], presetReady: [], findings: [], notDecided: ["The firmware's register accesses were not traced: no SVD for this chip."] };
    const cpu = parseSvdDevice(svd.xml).cpu;
    const map = parseSvd(svd.xml);
    // Stimuli are named by the caller and placed by the SVD. With one that cannot be placed, the image is traced
    // without any, and the answer says that none was made and why.
    const wanted = stimuli?.length ? resolveStimuli(registerMap(map.values()), stimuli) : undefined;
    const ran = await traceFirmware({ firmware, peripherals: map.values(), ...(cpu?.core ? { core: cpu.core } : {}), ...(cpu?.fpu ? { fpu: cpu.fpu } : {}), ...(seconds !== undefined ? { seconds } : {}), ...(wanted?.stimuli.length ? { stimuli: wanted.stimuli } : {}), ...(signal ? { signal } : {}) });
    // The clock gates, from the SVD's own clock controller, with each gate's bit.
    const control = clockControl(map);
    const controller = control ? map.get(control.controller) : undefined;
    const gates: TraceGate[] = [];
    for (const g of control?.gates ?? []) {
      const offset = controller?.registers.find((r) => ownName(controller, r.name) === g.register)?.fieldInfo?.find((f) => f.name === g.field)?.offset;
      if (offset !== undefined) gates.push({ peripheral: g.peripheral, register: `${control!.controller}.${g.register}`, field: g.field, mask: (1 << offset) >>> 0, on: g.on });
    }
    const irqNames: Record<number, string> = {};
    for (const p of map.values()) for (const i of p.interrupts) irqNames[i.value] ??= i.name;
    const registers = registerMap(map.values());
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
  async checkSettings(part: string, settings: Setting[]): Promise<{ checked: boolean; problems: string[]; meanings?: SettingMeaning[] }> {
    const svd = await this.svd(part.trim().toUpperCase()).catch(() => undefined);
    if (!svd) return { checked: false, problems: [] };
    const meanings: SettingMeaning[] = [];
    const problems = checkSettings(parseSvd(svd.xml), settings, await this.vendor(part).catch(() => undefined), meanings);
    return { checked: true, problems, ...(meanings.length ? { meanings } : {}) };
  }

  private async load(part: string): Promise<DeviceFacts> {
    // Versioned, so facts read by an older parser are read again.
    // Facts read with a database of clock limits set up are kept apart from those read without one.
    const cached = path.join(this.cacheDir, "facts", `${part.replace(/[^A-Z0-9_-]/g, "_")}.v9${this.cubeDb ? "-limits" : ""}.json`);
    try {
      const hit = JSON.parse(await readFile(cached, "utf8")) as DeviceFacts & { at: number };
      if (Date.now() - hit.at < 30 * 24 * 3600_000 && hit.peripherals.length) return hit;
    } catch { /* not cached */ }
    const facts: DeviceFacts = { part, peripherals: [], sources: [], missing: [] };
    const svd = await this.svd(part).catch((e) => (facts.missing.push(`SVD: ${(e as Error).message}`), undefined));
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
    } else if (!facts.missing.length) facts.missing.push("SVD: no CMSIS pack found for this part");
    if (/^STM32/i.test(part)) {
      const pins = await this.stPins(part).catch((e) => (facts.missing.push(`pins: ${(e as Error).message}`), undefined));
      if (pins) {
        facts.pins = pins.pins;
        if (pins.af && Object.keys(pins.af).length) facts.af = pins.af;
        if (pins.package) facts.package = pins.package;
        // The pin data lists the device's peripherals too; use it when no SVD was found.
        if (!facts.peripherals.length) facts.peripherals = [...new Set(pins.peripherals)].sort();
        facts.sources.push(`pins: ST open pin data (${pins.file}${pins.af && Object.keys(pins.af).length ? ", with alternate-function numbers" : ""})`);
        // The clocks each peripheral may be given, where the bench's owner has pointed it at the vendor's database.
        if (this.cubeDb) {
          const limits = await this.clockLimits(pins.file).catch(() => [] as ClockLimit[]);
          if (limits.length) {
            facts.clockLimits = limits;
            facts.sources.push(`peripheral clock limits: ST's STM32CubeMX database (${[...new Set(limits.map((l) => l.peripheral))].join(", ")}; read from ${/^https?:/i.test(this.cubeDb) ? new URL(this.cubeDb).host : "a folder on the bench"})`);
          } else facts.missing.push("peripheral clock limits: the vendor's database the bench is set up with gives none for this chip's peripherals in a form Deployable reads");
        }
      }
    } else facts.missing.push("pins: no pin data published for this vendor yet");
    // What register values mean in the vendor's words comes from its device header and driver headers (see vendor.ts).
    // The bench knows where one vendor publishes them; for any other, the checks that read them are not made.
    if (!stPart(part).stem) {
      facts.missing.push("device header: no source known for this vendor's CMSIS device header yet, so names the compiler does not know are looked up in the SVD alone");
      facts.missing.push("vendor driver headers: no source known for this vendor's driver headers yet, so register values are not explained in the vendor's words");
    }
    if (facts.peripherals.length) {
      await mkdir(path.dirname(cached), { recursive: true });
      await writeFile(cached, JSON.stringify({ ...facts, at: Date.now() }));
    }
    return facts;
  }

  // The SVD, through the three sources in order.
  private svd(part: string): Promise<SvdFound | undefined> {
    // One lookup per part at a time: the facts and the register checks of one request ask together.
    const running = this.svdLookups.get(part);
    if (running) return running;
    const lookup = this.findSvd(part).finally(() => this.svdLookups.delete(part));
    this.svdLookups.set(part, lookup);
    return lookup;
  }
  private svdLookups = new Map<string, Promise<SvdFound | undefined>>();

  private async findSvd(part: string): Promise<SvdFound | undefined> {
    const svdCache = path.join(this.cacheDir, "svd");
    const index = path.join(svdCache, `${part.replace(/[^A-Z0-9_-]/g, "_")}.json`);
    type Entry = { file: string; device: string; vendor?: string; family?: string; origin: string; v?: number };
    let old: SvdFound | undefined, oldEntry: Entry | undefined;
    try {
      const hit = JSON.parse(await readFile(index, "utf8")) as Entry;
      const cached = { xml: await readFile(path.join(svdCache, hit.file), "utf8"), device: hit.device, ...(hit.vendor ? { vendor: hit.vendor } : {}), ...(hit.family ? { family: hit.family } : {}), origin: hit.origin };
      // An entry written before the pack's series name was kept is looked up once more, where a pack can be reached;
      // it is used as it is where none can.
      if (hit.v === 2) return cached;
      old = cached;
      oldEntry = hit;
    } catch { /* not cached */ }
    // The pack's source on GitHub first where it exists: it serves the SVD file alone, while the pack index means
    // downloading the whole pack (tens of MB) to take one file out of it.
    const found = (await this.fromLocalPacks(part)) ?? (this.opts.offline ? undefined : ((await this.fromGitHub(part).catch(() => undefined)) ?? (await this.fromPackIndex(part).catch(() => undefined))));
    if (!found) {
      // Not asked again when the pack could have been reached and did not have it.
      if (oldEntry && !this.opts.offline) await writeFile(index, JSON.stringify({ ...oldEntry, v: 2 })).catch(() => undefined);
      return old;
    }
    await mkdir(svdCache, { recursive: true });
    const file = `${path.basename(found.svdPath).replace(/[^A-Za-z0-9_.-]/g, "_")}`;
    await writeFile(path.join(svdCache, file), found.xml);
    await writeFile(index, JSON.stringify({ file, device: found.device, vendor: found.vendor, family: found.family, origin: found.origin, v: 2 }));
    return found;
  }

  private async fromLocalPacks(part: string) {
    const roots = [...(this.opts.packRoots ?? []), process.env.CMSIS_PACK_ROOT, path.join(os.homedir(), ".cache", "arm", "packs"), path.join(os.homedir(), ".local", "stm32cube", "packs")].filter((r): r is string => Boolean(r) && existsSync(r!));
    for (const root of roots) {
      for (const pdscPath of await findFiles(root, /\.pdsc$/i, 4)) {
        const pdsc = await readFile(pdscPath, "utf8");
        const hit = svdInPdsc(pdsc, part);
        if (!hit) continue;
        const svdPath = path.join(path.dirname(pdscPath), hit.svd);
        if (existsSync(svdPath)) return { xml: await readFile(svdPath, "utf8"), device: hit.device, vendor: hit.vendor, family: familyInPdsc(pdsc, hit.device), svdPath, origin: `installed pack ${path.basename(pdscPath, ".pdsc")}` };
      }
    }
    return undefined;
  }

  private async fromPackIndex(part: string) {
    const cache = path.join(this.cacheDir, "packs");
    await mkdir(cache, { recursive: true });
    const idxFile = path.join(cache, "index.pidx");
    let index = "";
    try {
      if (Date.now() - (await stat(idxFile)).mtimeMs < 7 * 24 * 3600_000) index = await readFile(idxFile, "utf8");
    } catch { /* fetch it */ }
    if (!index) {
      const res = await this.fetch(this.opts.packIndexUrl ?? "https://www.keil.com/pack/index.pidx");
      if (!res.ok) throw new Error(`pack index: HTTP ${res.status}`);
      index = await res.text();
      await writeFile(idxFile, index);
    }
    for (const c of packCandidates(index, part)) {
      const base = c.url.endsWith("/") ? c.url : `${c.url}/`;
      const pdscRes = await this.fetch(`${base}${c.vendor}.${c.name}.pdsc`);
      if (!pdscRes.ok) continue;
      const pdsc = await pdscRes.text();
      const hit = svdInPdsc(pdsc, part);
      if (!hit) continue;
      const packFile = path.join(cache, `${c.vendor}.${c.name}.${c.version}.pack`);
      if (!existsSync(packFile)) {
        const packRes = await this.fetch(`${base}${c.vendor}.${c.name}.${c.version}.pack`);
        if (!packRes.ok) continue;
        await writeFile(packFile, Buffer.from(await packRes.arrayBuffer()));
      }
      // A pack is a zip archive; only the SVD is taken out of it.
      const { stdout } = await run("unzip", ["-p", packFile, hit.svd.replace(/\\/g, "/")], { maxBuffer: 64 * 1024 * 1024 });
      if (stdout.includes("<peripheral")) return { xml: stdout, device: hit.device, vendor: hit.vendor, family: familyInPdsc(pdsc, hit.device), svdPath: hit.svd, origin: `${c.vendor}.${c.name} ${c.version} (Arm pack index)` };
    }
    return undefined;
  }

  private async fromGitHub(part: string) {
    // The packs whose sources Arm publishes on GitHub, by how part numbers start.
    const repo = /^STM32([A-Z]\d)/i.exec(part) ? `STM32${part.slice(5, 7).toUpperCase()}xx_DFP` : undefined;
    if (!repo) return undefined;
    const raw = `https://raw.githubusercontent.com/Open-CMSIS-Pack/${repo}/main`;
    const pdscRes = await this.fetch(`${raw}/Keil.${repo}.pdsc`);
    if (!pdscRes.ok) return undefined;
    const pdsc = await pdscRes.text();
    const hit = svdInPdsc(pdsc, part);
    if (!hit) return undefined;
    const svdRes = await this.fetch(`${raw}/${hit.svd.replace(/\\/g, "/")}`);
    if (!svdRes.ok) return undefined;
    return { xml: await svdRes.text(), device: hit.device, vendor: hit.vendor, family: familyInPdsc(pdsc, hit.device), svdPath: hit.svd, origin: `Keil.${repo} (Open-CMSIS-Pack on GitHub)` };
  }

  /** Where the bench's owner keeps the vendor's configuration database: a folder or an address (see clocklimits.ts). */
  private get cubeDb(): string | undefined {
    const at = (this.opts.cubeDb ?? process.env.DEPLOYABLE_CUBEMX_DB ?? "").trim().replace(/\/+$/, "");
    return at || undefined;
  }

  /** The clock limits of a chip's peripherals: the rules of each peripheral file its pin file names, read once and kept. */
  private async clockLimits(pinFile: string): Promise<ClockLimit[]> {
    const db = this.cubeDb;
    if (!db) return [];
    const mcu = await readFile(path.join(this.cacheDir, "st-pins", `${pinFile}.xml`), "utf8").catch(() => "");
    const dir = path.join(this.cacheDir, "st-ip");
    const remote = /^https?:/i.test(db);
    const read = async (file: string): Promise<string> => {
      if (!remote) {
        for (const at of [path.join(db, "IP", file), path.join(db, "mcu", "IP", file), path.join(db, file)]) {
          const text = await readFile(at, "utf8").catch(() => undefined);
          if (text !== undefined) return text;
        }
        return "";
      }
      const local = path.join(dir, file);
      const kept = await readFile(local, "utf8").catch(() => undefined);
      if (kept !== undefined || this.opts.offline) return kept ?? "";
      const res = await this.fetch(`${db}/IP/${encodeURIComponent(file)}`).catch(() => undefined);
      // A file the copy does not have is remembered as empty, so it is not asked for again.
      const text = res?.ok ? await res.text() : res?.status === 404 ? "" : undefined;
      if (text === undefined) return "";
      await mkdir(dir, { recursive: true });
      await writeFile(local, text);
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
    return out;
  }

  private async stPins(part: string): Promise<{ pins: Record<string, string[]>; af?: Record<string, Record<string, number>>; peripherals: string[]; package?: string; file: string } | undefined> {
    const dir = path.join(this.cacheDir, "st-pins");
    const listFile = path.join(dir, "files.txt");
    let files: string[] = [];
    try {
      files = (await readFile(listFile, "utf8")).split("\n").filter(Boolean);
    } catch {
      if (this.opts.offline) return undefined;
      // The list of files, without their contents: a tree-only clone of ST's repository.
      files = (await this.treeList(dir, "https://github.com/STMicroelectronics/STM32_open_pin_data", "mcu")).filter((f) => /^STM32.*\.xml$/.test(f));
      await writeFile(listFile, files.join("\n"));
    }
    const matches = files.map((f) => ({ f, m: pinFileMatches(f, part) })).filter((x) => x.m);
    if (!matches.length) return undefined;
    // The usual package when the part number does not say: plain LQFP ("Tx") before BGA, CSP and variants.
    const rank = (f: string) => (/\)Tx\.xml$|[A-Z]Tx\.xml$/.test(f) ? 0 : /Tx[A-Z]+\.xml$/.test(f) ? 2 : 1);
    const file = matches.sort((a, b) => Number(b.m!.full) - Number(a.m!.full) || rank(a.f) - rank(b.f))[0]!.f;
    const local = path.join(dir, file);
    let xml = "";
    try {
      xml = await readFile(local, "utf8");
    } catch {
      if (this.opts.offline) return undefined;
      const res = await this.fetch(`https://raw.githubusercontent.com/STMicroelectronics/STM32_open_pin_data/master/mcu/${encodeURIComponent(file).replace(/%2F/g, "/")}`);
      if (!res.ok) throw new Error(`ST pin data: HTTP ${res.status}`);
      xml = await res.text();
      await writeFile(local, xml);
    }
    // The chip's GPIO data file names the alternate-function number of every pin and signal.
    const gpio = /<IP\b[^>]*\bName="GPIO"[^>]*\bVersion="([^"]+)"/.exec(xml)?.[1] ?? /<IP\b[^>]*\bVersion="([^"]+)"[^>]*\bName="GPIO"/.exec(xml)?.[1];
    let af: Record<string, Record<string, number>> | undefined;
    if (gpio && /^[\w.-]+$/.test(gpio)) {
      const modesFile = path.join(dir, `GPIO-${gpio}_Modes.xml`);
      let modes = "";
      try {
        modes = await readFile(modesFile, "utf8");
      } catch {
        if (!this.opts.offline) {
          const res = await this.fetch(`https://raw.githubusercontent.com/STMicroelectronics/STM32_open_pin_data/master/mcu/IP/GPIO-${gpio}_Modes.xml`).catch(() => undefined);
          if (res?.ok) {
            modes = await res.text();
            await writeFile(modesFile, modes);
          }
        }
      }
      if (modes) af = parseGpioModes(modes);
    }
    return { ...parsePinData(xml), ...(af ? { af } : {}), file: file.replace(/\.xml$/, "") };
  }
}

async function findFiles(root: string, re: RegExp, depth: number): Promise<string[]> {
  const out: string[] = [];
  const walk = async (d: string, left: number) => {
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

/** The registers of some peripherals as a short block for a model: names, and the field names of each register. */
export function registersBlock(sets: PeripheralRegisters[], budget = 3500, vendor?: VendorMeanings, inUse: string[] = []): string {
  const lines: string[] = [];
  let used = 0;
  // The vendor driver's names for a field's values, where the SVD lists none (trigger sources, DMA requests, dividers):
  // "7 EXT_TIM6_TRGO". A long list is cut to the entries that name a peripheral in use.
  const shown = new Set<string>();
  const vendorValues = (peripheral: string, field: string): string | undefined => {
    if (!vendor) return undefined;
    const kind = /^[A-Z]+/.exec(peripheral.toUpperCase())?.[0] ?? "";
    const key = [...vendor.values.keys()].find((k) => k.split("_")[0] === kind && k.endsWith(`_${field}`));
    const mine = `_${peripheral.toUpperCase()}_`;
    const every = key ? vendor.values.get(key)! : [];
    const all = every.some((v) => v.name.includes(mine)) ? every.filter((v) => v.name.includes(mine)) : every;
    // Once per peripheral: a register repeated per channel (C0CR … C15CR) has the same values each time.
    if (all.length < 2 || shown.has(`${peripheral}|${key}`)) return undefined;
    shown.add(`${peripheral}|${key}`);
    const prefix = all.map((v) => v.name).reduce((a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return a.slice(0, i); }).replace(/[A-Z0-9]+$/, "");
    const tokens = inUse.map((x) => x.toUpperCase().replace(/_.*$/, "")).filter((t) => t !== peripheral.toUpperCase());
    const named = (v: { name: string }) => tokens.some((t) => new RegExp(`(?:^|[^A-Z0-9])${t}(?:[^0-9]|$)`).test(v.name.slice(prefix.length).toUpperCase().replace(/_/g, " ")));
    const some = all.length > 16 ? all.filter(named).slice(0, 15) : all;
    if (!some.length) return undefined;
    // With a cut list, the value the field has when left alone is shown too.
    const pick = some.length < all.length ? [...all.filter((v) => v.value === 0).slice(0, 1), ...some].filter((v, i, a) => a.indexOf(v) === i) : some;
    return `    ${field} (the vendor driver's values${pick.length < all.length ? `, ${pick.length} of ${all.length}` : ""}): ${pick.map((v) => `${v.value} ${v.name.slice(prefix.length) || v.name}`).join("; ")}`;
  };
  // Bits that work the other way round from their name: clearing them switches the feature on.
  const inverted = (peripheral: string, register: string, field: string): string | undefined => {
    if (!vendor) return undefined;
    const kind = /^[A-Z]+/.exec(peripheral.toUpperCase())?.[0] ?? "";
    const b = vendor.bits.get(`${kind}_${register}_${field}`);
    return b?.clear && /^Enable\b/i.test(b.clear) && b.set && /^Disable\b/i.test(b.set) ? `    ${field}: CLEAR this bit to ${b.clear.replace(/\s*\(LL_\w+\)$/, "").replace(/^E/, "e")}; setting it does the opposite` : undefined;
  };
  // The names the vendor's header gives a register's fields, which are what the code must be written with. The SVD
  // often spells them differently (MODER5 in the SVD, GPIO_MODER_MODE5 in the header), and a model shown one
  // spelling invents the other. Fields are matched by bit position, so no table of spellings is kept.
  const headerNames = (peripheral: string, register: string, info: FieldInfo[]): { prefix: string; byOffset: Map<number, string> } | undefined => {
    if (!vendor) return undefined;
    const up = peripheral.toUpperCase();
    const kinds = [...new Set([up, up.replace(/\d+$/, ""), up.replace(/^(GPIO)[A-Z]$/, "$1"), /^[A-Z]+/.exec(up)?.[0] ?? up])];
    const reg = register.toUpperCase().replace(/_(?:OUTPUT|INPUT|ALTERNATE\d*)$/i, "");
    const regs = [...new Set([reg, reg.replace(/^C\d+(CR|FR)$/, "Cx$1"), reg.replace(/^(CCR|CNDTR|CPAR|CMAR)\d+$/, "$1"), reg.replace(/^RG\d+CR$/, "RGxCR"), reg.replace(/\d+$/, "")])];
    let bestFit: { prefix: string; byOffset: Map<number, string> } | undefined;
    for (const k of kinds) for (const rg of regs) {
      const prefix = `${k}_${rg}_`;
      const byOffset = new Map<number, string>();
      for (const f of info) {
        if (f.offset === undefined) continue;
        // The header's field at this bit position: its _Pos has this value and its mask this width.
        const direct = vendor.names.has(`${prefix}${f.name.toUpperCase()}_Pos`) && vendor.evaluate(`${prefix}${f.name.toUpperCase()}_Pos`) === f.offset ? f.name.toUpperCase() : undefined;
        if (direct) byOffset.set(f.offset, direct);
      }
      if (byOffset.size < info.filter((f) => f.offset !== undefined).length) {
        for (const n of vendor.names) {
          if (!n.startsWith(prefix) || !n.endsWith("_Pos")) continue;
          const pos = vendor.evaluate(n);
          if (pos !== undefined && !byOffset.has(pos) && info.some((f) => f.offset === pos)) byOffset.set(pos, n.slice(prefix.length, -4));
        }
      }
      if (byOffset.size > (bestFit?.byOffset.size ?? 0)) bestFit = { prefix, byOffset };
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
  for (const p of sets) {
    const head = `${p.peripheral}${p.base ? ` @ ${p.base}` : ""}${p.description ? ` — ${p.description}` : ""}`;
    lines.push(head);
    used += head.length;
    if (p.interrupts?.length) {
      const line = `  interrupts: ${p.interrupts.map((i) => `${i.name} = ${i.value}`).join(", ")}`;
      lines.push(line);
      used += line.length;
    }
    for (const r of p.registers) {
      const hn = headerNames(p.peripheral, r.name, r.fieldInfo ?? []);
      // Fields by the header's names where the header has them, in the SVD's order.
      const shown = hn && hn.byOffset.size ? (r.fieldInfo ?? []).map((f) => (f.offset !== undefined ? hn.byOffset.get(f.offset) : undefined) ?? f.name) : r.fields;
      const line = `  ${r.name}${hn && hn.byOffset.size ? ` [${hn.prefix}]` : ""}: ${shown.slice(0, 16).join(" ")}${shown.length > 16 ? " …" : ""}`;
      if (used + line.length > budget) { lines.push("  …"); break; }
      lines.push(line);
      used += line.length;
      if (hn) {
        const named = [...new Set([...hn.byOffset.values()])].map((f) => headerValues(hn.prefix, f)).filter((v) => v.length).slice(0, 6);
        for (const v of named) {
          const nline = `    named values: ${v.join(", ")}`;
          if (used + nline.length > budget) break;
          lines.push(nline);
          used += nline.length;
        }
      }
      // The values the SVD names for a field, with its own words: what to write, not what to remember.
      for (const f of r.fieldInfo ?? []) {
        const vals = (f.values ?? []).filter((v) => !/forbidden|reserved|cannot be written|not allowed|wrong configuration/i.test(v.description));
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
    if (used > budget) break;
  }
  return lines.join("\n");
}
