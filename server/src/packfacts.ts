/**
 * Board packages checked against vendor data. A board package (packs.ts) states facts about a chip and a board:
 * the interrupt vector table, the memory layout, the core and FPU it is compiled for, the console UART and its
 * pins, the LED, the clocks it enables. This file reads those facts back out of the files the package ships
 * (not out of the table they were typed into), and compares each with what the vendor's own data says:
 *
 *   interrupts        the SVD's interrupt list, and the vendor's start-up file where one can be fetched
 *   memory            the CMSIS pack description (.pdsc) for the part; else the sizes in the vendor's pin data
 *   core and FPU      the SVD's <cpu> block
 *   console pins      the vendor's pin data (that the pin can carry the UART's TX or RX)
 *   reserved pins     the board facts Deployable has (the vendor's board support code and board file)
 *   clocks            the SVD's clock-enable bits, against the bits board.c really sets
 *
 * Every comparison gives one row, and a row has one of three results: the two agree, they do not, or there is
 * no vendor data for it (which is said, with the reason, and is neither a pass nor a fail).
 *
 * Everything here works on text handed to it: packs.test.ts holds each pack's vector table to the vendor's start-up
 * files in tests/fixtures/packs/ with these functions. Nothing here is used at run time by a pack, and packs.ts does
 * not import it.
 */
import type { BoardPack } from "./packs.js";
import { clockFacts, parseSvd, parseSvdDevice, svdInPdsc } from "./device.js";

export type Result = "match" | "MISMATCH" | "no vendor data";
export interface Row { item: string; pack: string; vendor: string; result: Result; note?: string }

export interface Interrupt { name: string; value: number }
export interface MemoryRegion { name: string; start: number; size: number; access?: string }
export interface Cpu { core: string; fpu: "none" | "single" | "double" }
/** The clock-controller bit that enables a peripheral's clock; `bit` is absent where the SVD gives the field no position. */
export interface Gate { register: string; field: string; bit?: number }

/** What the vendor's data says about one pack's chip and board. A part that is absent has its reason in `missing`. */
export interface VendorData {
  /** Every interrupt the SVD lists, with its number. */
  interrupts?: Interrupt[];
  /** The device handlers of the vendor's own start-up file, by position: the authority for handler names. */
  startup?: Record<number, string>;
  cpu?: Cpu;
  /** The memories the pack description gives the part. */
  memory?: MemoryRegion[];
  /** Flash and RAM sizes in KB where only the vendor's pin data gives them (no addresses; the RAM is the chip's total). */
  sizes?: { flashK?: number; ramK?: number };
  /**
   * The memories of each variant of the part, where the part number does not say which variant it is and the vendor
   * publishes a linker script per variant (Nordic's nrf51_xxaa.ld, _xxab, _xxac): the pack must be one of them.
   */
  memoryVariants?: { name: string; regions: MemoryRegion[] }[];
  /** Pin -> the signals it can carry. */
  pins?: Record<string, string[]>;
  /** The SVD's name for the clock controller, and the enable bit of each peripheral in it. */
  clockController?: string;
  gates?: Record<string, Gate>;
  /** Board fact lines, "PA5: LED2: lit when the pin is high …" (see board.ts). */
  board?: string[];
  /** Where each kind of data came from, and why a kind is missing, by the keys above. */
  sources: Record<string, string>;
  missing: Record<string, string>;
}

// ── What a pack says, read from the files it ships ───────────────────────────────────────────

const num = (text: string): number => Number(text.trim().replace(/[uUlL]+$/, ""));

/** The device part of a pack's vector table: position -> handler name; a position left to the default handler is absent. */
export function packVectors(startupC: string): { handlers: Record<number, string>; length: number } | undefined {
  const table = /vectors\[\]\)\(void\)\s*=\s*\{([\s\S]*?)\n\};/.exec(startupC)?.[1];
  if (!table) return undefined;
  const entries = table.replace(/\/\*[\s\S]*?\*\//g, "").split(",").map((e) => e.trim()).filter(Boolean);
  // The first sixteen are the stack pointer and the core's own exceptions, the same on every Cortex-M.
  const device = entries.slice(16);
  const handlers: Record<number, string> = {};
  device.forEach((name, i) => { if (name !== "Default_Handler" && name !== "0") handlers[i] = name; });
  return { handlers, length: device.length };
}

/** The memories of a linker script: name -> where it starts and how long it is, in bytes. */
export function linkMemory(ld: string): Record<string, { origin: number; length: number }> {
  const out: Record<string, { origin: number; length: number }> = {};
  for (const m of ld.matchAll(/^\s*(\w+)\s*\([^)]*\)\s*:\s*ORIGIN\s*=\s*(0[xX][0-9A-Fa-f]+|\d+)\s*,\s*LENGTH\s*=\s*(0[xX][0-9A-Fa-f]+|\d+)[ \t]*([KkMm])?/gm)) {
    const unit = { k: 1024, m: 1024 * 1024 }[(m[4] ?? "").toLowerCase()] ?? 1;
    out[m[1]!] = { origin: Number(m[2]), length: Number(m[3]) * unit };
  }
  return out;
}

/** The code-generation flags of a pack's Makefile: the core, and the FPU and float ABI where given. */
export function buildFlags(makefile: string): { cpu?: string; fpu?: string; abi?: string } {
  const flags = /^CFLAGS\s*=\s*(.*)$/m.exec(makefile)?.[1] ?? "";
  const cpu = /-mcpu=(\S+)/.exec(flags)?.[1], fpu = /-mfpu=(\S+)/.exec(flags)?.[1], abi = /-mfloat-abi=(\S+)/.exec(flags)?.[1];
  return { ...(cpu ? { cpu } : {}), ...(fpu ? { fpu } : {}), ...(abi ? { abi } : {}) };
}

/** The interrupt numbers board.c is built with, and the handler each is for: CONSOLE_IRQN, and TICK_IRQN where the tick is a device interrupt. */
export function packIrqNumbers(boardC: string): { define: string; number: number; handler: string }[] {
  return [...boardC.matchAll(/^#define\s+(\w+_IRQN)\s+(\d+)u?\s*\/\*\s*(\w+)\s*\*\//gm)].map((m) => ({ define: m[1]!, number: Number(m[2]), handler: m[3]! }));
}

/** The console of a pack: the UART (from the handler board.c owns for it) and its pins (from the reserved list). */
export function packConsole(pack: BoardPack): { uart?: string; tx?: string; rx?: string } {
  const handler = packIrqNumbers(pack.files["bsp/board.c"] ?? "").find((d) => d.define === "CONSOLE_IRQN")?.handler;
  const uart = handler ? /^(\w+?)_IRQHandler$/.exec(handler)?.[1] : undefined;
  const pin = (dir: "TX" | "RX") => Object.entries(pack.reserved ?? {}).find(([, use]) => new RegExp(`console UART ${dir}\\b`).test(use))?.[0];
  const tx = pin("TX"), rx = pin("RX");
  return { ...(uart ? { uart } : {}), ...(tx ? { tx } : {}), ...(rx ? { rx } : {}) };
}

/**
 * The bits board.c sets in the registers of the clock controller: "REG" -> bit numbers. A register is written as
 * CONTROLLER_REG, and a bit as (1u << n), the way every board.c in packs.ts writes them.
 */
export function packClockBits(boardC: string, controller: string): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const m of boardC.matchAll(new RegExp(`\\b${controller}_(\\w+)\\s*\\|=\\s*([^;]+);`, "g"))) {
    const bits = [...m[2]!.matchAll(/\(\s*1u?\s*<<\s*(\d+)\s*\)/g)].map((b) => Number(b[1]));
    if (bits.length) (out[m[1]!] ??= []).push(...bits);
  }
  for (const bits of Object.values(out)) bits.sort((a, b) => a - b);   // the order they are written in says nothing
  return out;
}

// ── What the vendor says, read from its files ────────────────────────────────────────────────

/** Interrupts, the core and the clock-enable bits of a chip, from its SVD. */
export function svdFacts(xml: string): Pick<VendorData, "interrupts" | "cpu" | "clockController" | "gates"> {
  const map = parseSvd(xml);
  const interrupts = uniqueInterrupts([...map.values()].flatMap((p) => p.interrupts));
  const cpu = parseSvdDevice(xml).cpu;
  const clock = clockFacts(map);
  const controller = clock ? map.get(clock.controller) : undefined;
  return {
    ...(interrupts.length ? { interrupts } : {}),
    ...(cpu ? { cpu: { core: cpu.core, fpu: cpu.fpu } } : {}),
    ...(clock && controller ? { clockController: clock.controller, gates: gatesOf(clock.enables, controller) } : {}),
  };
}

/** Each interrupt once (an SVD repeats one under every peripheral that shares it), in number order. */
export function uniqueInterrupts(list: Interrupt[]): Interrupt[] {
  const seen = new Set<string>();
  return list.filter((i) => { const k = `${i.value} ${i.name}`; return seen.has(k) ? false : (seen.add(k), true); }).sort((a, b) => a.value - b.value || a.name.localeCompare(b.name));
}

/** The enable bit of each peripheral, with its position: `enables` is "REG.FIELD" per peripheral (see clockFacts). */
export function gatesOf(enables: Record<string, string>, controller: { name: string; registers: { name: string; fieldInfo?: { name: string; offset?: number }[] }[] }): Record<string, Gate> {
  const out: Record<string, Gate> = {};
  for (const [peripheral, at] of Object.entries(enables)) {
    const [register, field] = at.split(".") as [string, string];
    // Some SVDs prefix a register's name with its peripheral's ("RCC_APB2ENR").
    const reg = controller.registers.find((r) => r.name === register || r.name === `${controller.name}_${register}`);
    const bit = reg?.fieldInfo?.find((f) => f.name === field)?.offset;
    out[peripheral] = { register, field, ...(bit !== undefined ? { bit } : {}) };
  }
  return out;
}

/**
 * The memories a pack description gives a device, by the device's own name in the description. A device has the
 * memories written under it and those of the subfamily and family above it; one written lower down under the same
 * name replaces the one above.
 */
export function memoryInPdsc(pdsc: string, device: string): MemoryRegion[] {
  const levels: MemoryRegion[][] = [[]];
  let found: MemoryRegion[] | undefined;
  let inDevice = false;
  const attr = (text: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(text)?.[1];
  for (const m of pdsc.replace(/<!--[\s\S]*?-->/g, "").matchAll(/<(family|subFamily|device|variant)\b([^>]*?)(\/?)>|<\/(family|subFamily|device|variant)>|<memory\b([^>]*?)\/?>/g)) {
    if (m[1]) {
      const here = m[1] === "device" && attr(m[2] ?? "", "Dname") === device;
      if (m[3]) { if (here) found ??= merge(levels); continue; }
      levels.push([]);
      if (here) inDevice = true;
    } else if (m[4]) {
      if (m[4] === "device" && inDevice) { found ??= merge(levels); inDevice = false; }
      levels.pop();
    } else if (m[5] !== undefined) {
      const name = attr(m[5], "name") ?? attr(m[5], "id"), start = attr(m[5], "start"), size = attr(m[5], "size"), access = attr(m[5], "access");
      if (name && start && size && Number.isFinite(Number(start)) && Number.isFinite(Number(size))) levels[levels.length - 1]!.push({ name, start: Number(start), size: Number(size), ...(access ? { access } : {}) });
    }
  }
  return found ?? [];
}
const merge = (levels: MemoryRegion[][]): MemoryRegion[] => {
  const byName = new Map<string, MemoryRegion>();
  for (const level of levels) for (const r of level) byName.set(r.name, r);
  return [...byName.values()];
};

/** The device a pack description holds for a part, by the description's own name for it. */
export const deviceInPdsc = (pdsc: string, part: string): string | undefined => svdInPdsc(pdsc, part)?.device;

/**
 * Flash and RAM sizes from an ST pin-data file. One file serves several parts ("STM32F205R(B-C-E-F-G)Tx") and
 * lists a size for each choice in the brackets, in the same order; a file with one size has it for every part.
 */
export function sizesInPinData(xml: string, part: string): { flashK?: number; ramK?: number } {
  const ref = /<Mcu\b[^>]*\bRefName="([^"]+)"/.exec(xml)?.[1] ?? "";
  const choice = /^([^(]*)\(([^)]+)\)/.exec(ref);
  const letter = choice ? part.toUpperCase()[choice[1]!.length] : undefined;
  const index = choice && letter ? choice[2]!.split("-").indexOf(letter) : -1;
  const pick = (tagName: string) => {
    const all = [...xml.matchAll(new RegExp(`<${tagName}>\\s*(\\d+)\\s*</${tagName}>`, "g"))].map((m) => Number(m[1]));
    return all.length === 1 ? all[0] : index >= 0 && choice && all.length === choice[2]!.split("-").length ? all[index] : undefined;
  };
  const flashK = pick("Flash"), ramK = pick("Ram");
  return { ...(flashK !== undefined ? { flashK } : {}), ...(ramK !== undefined ? { ramK } : {}) };
}

/**
 * The device handlers of a vendor's GNU start-up file, by position: the words of its vector table after the
 * sixteenth (the stack pointer and the core's exceptions come first). A reserved position (0) is absent.
 */
export function startupVectors(asm: string): Record<number, string> | undefined {
  const text = asm.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(?:\/\/|@).*$/gm, "");
  const at = /^\s*(g_pfnVectors|__isr_vector|__Vectors|__vector_table)\s*:/m.exec(text);
  if (!at) return undefined;
  const words: string[] = [];
  for (const line of text.slice(at.index + at[0].length).split("\n")) {
    const w = /^\s*\.(?:word|long|4byte)\s+(\S+)\s*$/.exec(line)?.[1];
    if (w !== undefined) words.push(w);
    // The table ends at the first line that is neither one of its words nor blank.
    else if (line.trim() && words.length) break;
  }
  if (words.length < 16) return undefined;
  // A word the file defines as a number (ST's BootRAM, a magic value for starting from RAM) is not a handler.
  const constants = new Set([...text.matchAll(/^\s*\.(?:equ|set)\s+(\w+)\s*,/gm)].map((m) => m[1]!));
  const out: Record<number, string> = {};
  words.slice(16).forEach((w, i) => { if (!/^(?:0|0x0+)$/i.test(w) && !constants.has(w)) out[i] = w; });
  return out;
}

/** The handler name a vendor's start-up code gives an interrupt: the SVD's name for it with _IRQHandler behind. */
export const handlerName = (interrupt: string): string => `${interrupt}_IRQHandler`;

/** A vector table from an SVD's interrupt list: position -> handler. Where the SVD gives one position two names, they are joined in the order given. */
export function vectorsFromSvd(interrupts: Interrupt[]): Record<number, string> {
  const out: Record<number, string> = {};
  for (const i of uniqueInterrupts(interrupts)) out[i.value] ??= handlerName(i.name);
  return out;
}

/** The -mcpu name of a core as an SVD writes it: CM4 -> cortex-m4, CM0PLUS and CM0+ -> cortex-m0plus. */
export function gccCore(svdCore: string): string | undefined {
  const m = /^CM(\d+)(PLUS|\+|P)?$/i.exec(svdCore.trim());
  return m ? `cortex-m${m[1]}${m[2] ? "plus" : ""}` : undefined;
}

// ── The comparisons ──────────────────────────────────────────────────────────────────────────

const none = (data: VendorData, key: string, fallback: string): string => `no vendor data (${data.missing[key] ?? fallback})`;
const kb = (bytes: number): string => (bytes % 1024 === 0 ? `${bytes / 1024}K` : `${bytes} bytes`);
const hex = (n: number): string => `0x${n.toString(16).toUpperCase().padStart(8, "0")}`;

/**
 * The pack's vector table against the SVD's interrupt list: one row per position where either names a handler.
 * The vendor's start-up file, where there is one, is shown beside each difference: it is the authority for the
 * names an application must use, and an SVD is known to name some interrupts differently.
 */
export function checkInterrupts(pack: BoardPack, data: VendorData): Row[] {
  const table = packVectors(pack.files["bsp/startup.c"] ?? "");
  if (!table) return [];
  const rows: Row[] = [];
  const startup = data.startup;
  if (!data.interrupts && !startup) return [{ item: "interrupt vector table", pack: `${Object.keys(table.handlers).length} handlers`, vendor: none(data, "interrupts", "no SVD found for this part"), result: "no vendor data" }];
  const svdAt = new Map<number, string[]>();
  for (const i of data.interrupts ?? []) svdAt.set(i.value, [...(svdAt.get(i.value) ?? []), handlerName(i.name)]);
  const svdNumber = new Map((data.interrupts ?? []).map((i) => [handlerName(i.name), i.value]));
  const positions = [...new Set([...Object.keys(table.handlers).map(Number), ...svdAt.keys(), ...Object.keys(startup ?? {}).map(Number)])].sort((a, b) => a - b);
  let agree = 0;
  for (const n of positions) {
    const typed = table.handlers[n], svd = svdAt.get(n), vendor = startup?.[n];
    const says = [data.interrupts ? `SVD: ${svd?.join(" / ") ?? "none"}` : "", startup ? `start-up file: ${vendor ?? "reserved"}` : ""].filter(Boolean).join("; ");
    // With a start-up file, it decides; the SVD decides where there is none.
    const right = startup ? vendor : svd?.includes(typed ?? "") ? typed : svd?.[0];
    const svdAgrees = !data.interrupts || (typed ? svd?.includes(typed) === true : svd === undefined);
    if (typed === right && svdAgrees) { agree++; continue; }
    let kind: string;
    if (typed === right) kind = svd === undefined ? "not in the SVD" : typed === undefined ? "the SVD names an interrupt the vendor's start-up file reserves" : "the SVD names it differently";
    else if (!typed) kind = "missing from the pack";
    else if (!right) kind = "extra in the pack";
    else {
      const elsewhere = startup ? Object.entries(startup).find(([, h]) => h === typed)?.[0] : svdNumber.get(typed);
      kind = elsewhere !== undefined && Number(elsewhere) !== n ? `wrong position (the vendor has it at ${elsewhere})` : "misnamed in the pack";
    }
    rows.push({ item: `interrupt ${n}`, pack: typed ?? "default handler", vendor: says, result: typed === right ? "match" : "MISMATCH", note: kind });
  }
  const sources = [data.interrupts ? "the SVD" : "", startup ? "the vendor's start-up file" : ""].filter(Boolean).join(" and ");
  rows.unshift({ item: "interrupt vector table", pack: `${Object.keys(table.handlers).length} handlers, ${table.length} positions`, vendor: `${agree} of ${positions.length} positions agree with ${sources}`, result: rows.some((r) => r.result === "MISMATCH") ? "MISMATCH" : "match", ...(!startup ? { note: `no vendor start-up file (${data.missing.startup ?? "none fetched"})` } : !data.interrupts ? { note: `no SVD (${data.missing.interrupts ?? "none found"})` } : {}) });
  // The interrupt numbers board.c is built with.
  for (const d of packIrqNumbers(pack.files["bsp/board.c"] ?? "")) {
    const at = startup ? Object.entries(startup).find(([, h]) => h === d.handler)?.[0] : svdNumber.get(d.handler);
    rows.push({ item: `${d.define} (${d.handler})`, pack: String(d.number), vendor: at !== undefined ? String(at) : "the vendor names no such handler", result: at !== undefined && Number(at) === d.number ? "match" : "MISMATCH" });
  }
  return rows;
}

/** The linker script's flash and RAM against the pack description; failing that, their sizes against the pin data. */
export function checkMemory(pack: BoardPack, data: VendorData): Row[] {
  const ld = linkMemory(pack.files["bsp/link.ld"] ?? "");
  const rows: Row[] = [];
  for (const [name, label, key] of [["FLASH", "flash", "flashK"], ["RAM", "RAM", "ramK"]] as const) {
    const mine = ld[name];
    if (!mine) continue;
    if (data.memory?.length) {
      const region = data.memory.find((r) => r.start === mine.origin);
      rows.push({ item: `${label} origin`, pack: hex(mine.origin), vendor: region ? `${hex(region.start)} (${region.name})` : `no memory starts there: ${data.memory.map((r) => `${r.name} at ${hex(r.start)}`).join(", ")}`, result: region ? "match" : "MISMATCH" });
      if (region) rows.push({ item: `${label} size`, pack: kb(mine.length), vendor: `${kb(region.size)} (${region.name})`, result: mine.length === region.size ? "match" : "MISMATCH", ...(mine.length < region.size ? { note: "the pack uses less than the chip has" } : mine.length > region.size ? { note: "the pack claims more than the chip has" } : {}) });
    } else if (data.memoryVariants?.length) {
      // The variant whose flash and RAM both are the pack's; failing that, every variant is shown.
      const same = (v: { regions: MemoryRegion[] }, n: string) => v.regions.some((r) => r.name === n && r.start === ld[n]?.origin && r.size === ld[n]?.length);
      const variant = data.memoryVariants.find((v) => Object.keys(ld).every((n) => same(v, n)));
      const of = (v: { name: string; regions: MemoryRegion[] }, f: (r: MemoryRegion) => string) => `${v.regions.filter((r) => r.name === name).map(f).join(", ") || "none"} (${v.name})`;
      const shown = variant ? [variant] : data.memoryVariants;
      const note = variant ? `the part number does not say which variant; the pack is the vendor's ${variant.name}` : "no variant of the part has this flash and RAM together";
      rows.push({ item: `${label} origin`, pack: hex(mine.origin), vendor: shown.map((v) => of(v, (r) => hex(r.start))).join("; "), result: variant ? "match" : "MISMATCH", note });
      rows.push({ item: `${label} size`, pack: kb(mine.length), vendor: shown.map((v) => of(v, (r) => kb(r.size))).join("; "), result: variant ? "match" : "MISMATCH", note });
    } else {
      rows.push({ item: `${label} origin`, pack: hex(mine.origin), vendor: none(data, "memory", "no pack description found for this part"), result: "no vendor data" });
      const size = data.sizes?.[key];
      if (size === undefined) rows.push({ item: `${label} size`, pack: kb(mine.length), vendor: none(data, "memory", "no pack description found for this part"), result: "no vendor data" });
      else rows.push({ item: `${label} size`, pack: kb(mine.length), vendor: `${size}K (${name === "RAM" ? "all the chip's RAM, " : ""}pin data)`, result: mine.length === size * 1024 ? "match" : "MISMATCH", ...(mine.length < size * 1024 ? { note: "the pack uses less than the chip has" } : mine.length > size * 1024 ? { note: "the pack claims more than the chip has" } : {}) });
    }
  }
  return rows;
}

/** The Makefile's core and FPU flags against the SVD's <cpu> block. */
export function checkCpu(pack: BoardPack, data: VendorData): Row[] {
  const flags = buildFlags(pack.files.Makefile ?? "");
  const fpuText = flags.fpu ? `-mfpu=${flags.fpu}${flags.abi ? ` -mfloat-abi=${flags.abi}` : ""}` : "no FPU flags";
  if (!data.cpu) {
    const why = none(data, "cpu", "no SVD found for this part");
    return [{ item: "core", pack: `-mcpu=${flags.cpu ?? "?"}`, vendor: why, result: "no vendor data" }, { item: "FPU", pack: fpuText, vendor: why, result: "no vendor data" }];
  }
  const core = gccCore(data.cpu.core);
  // A single-precision unit is named …-sp-…; a double-precision one is not.
  const single = flags.fpu !== undefined && /-sp-/.test(flags.fpu), double = flags.fpu !== undefined && !/-sp-/.test(flags.fpu);
  const fpuOk = data.cpu.fpu === "none" ? !flags.fpu && flags.abi !== "hard" : data.cpu.fpu === "single" ? single : double || single;
  return [
    { item: "core", pack: `-mcpu=${flags.cpu ?? "?"}`, vendor: `${data.cpu.core}${core ? ` (-mcpu=${core})` : ""}`, result: core !== undefined && core === flags.cpu ? "match" : "MISMATCH" },
    { item: "FPU", pack: fpuText, vendor: { none: "no FPU", single: "single-precision FPU", double: "double-precision FPU" }[data.cpu.fpu], result: fpuOk ? "match" : "MISMATCH", ...(data.cpu.fpu === "double" && single ? { note: "the pack uses the unit in single precision only" } : {}) },
  ];
}

/** The console UART's pins against the pin data: that each can carry that UART's TX or RX. */
export function checkConsolePins(pack: BoardPack, data: VendorData): Row[] {
  const c = packConsole(pack);
  const rows: Row[] = [];
  for (const [dir, pin] of [["TX", c.tx], ["RX", c.rx]] as const) {
    if (!pin) continue;
    const item = `console ${dir} pin`, mine = `${pin}${c.uart ? ` as ${c.uart}_${dir}` : ""}`;
    if (!data.pins) { rows.push({ item, pack: mine, vendor: none(data, "pins", "no pin data published for this vendor"), result: "no vendor data" }); continue; }
    const signals = data.pins[pin];
    if (!signals) { rows.push({ item, pack: mine, vendor: `the pin data has no pin ${pin}`, result: "MISMATCH" }); continue; }
    const ok = c.uart !== undefined && signals.includes(`${c.uart}_${dir}`);
    rows.push({ item, pack: mine, vendor: ok ? `${pin} carries ${c.uart}_${dir}` : `${pin} carries ${signals.filter((s) => /U?ART\d*_(?:TX|RX)$/.test(s)).join(", ") || "no UART signal"}`, result: ok ? "match" : "MISMATCH" });
  }
  return rows;
}

/** Each reserved pin (the LED among them) against the board facts Deployable has for the board. */
export function checkReserved(pack: BoardPack, data: VendorData): Row[] {
  const c = packConsole(pack);
  const rows: Row[] = [];
  for (const [pin, use] of Object.entries(pack.reserved ?? {})) {
    const item = `reserved ${pin}`;
    if (!data.board) { rows.push({ item, pack: use, vendor: none(data, "board", "no board facts for this board"), result: "no vendor data" }); continue; }
    const line = data.board.find((l) => l.startsWith(`${pin}:`));
    if (!line) { rows.push({ item, pack: use, vendor: "no vendor data (the vendor's board data says nothing of this pin)", result: "no vendor data" }); continue; }
    const said = line.slice(pin.length + 1).trim();
    const dir = /console UART (TX|RX)\b/.exec(use)?.[1];
    if (/\bLED\b/i.test(use)) rows.push({ item, pack: use, vendor: said, result: /\bLED\d*\b|\bLD\d+\b/i.test(said) ? "match" : "MISMATCH" });
    else if (dir) {
      // The signal the vendor's board file routes the pin as stands first; a label in brackets is the other end's view.
      const signal = /^(\w*U?ART\d*)_(TX|RX)\b/.exec(said);
      const ok = signal?.[2] === dir;
      rows.push({ item, pack: use, vendor: said, result: ok ? "match" : "MISMATCH", ...(ok && c.uart && signal![1] !== c.uart ? { note: `the vendor's board data routes this pin as ${signal![1]}_${dir}; the pack drives the same pin as ${c.uart}_${dir}` } : {}) });
    } else rows.push({ item, pack: use, vendor: `no vendor data (not compared: the vendor's line is "${said}")`, result: "no vendor data" });
  }
  return rows;
}

/**
 * The clocks the pack says it enables against the SVD's enable bits and the bits board.c really sets: every
 * clock listed must have an enable bit that board.c sets, and every enable bit board.c sets must be listed.
 */
export function checkClocks(pack: BoardPack, data: VendorData): Row[] {
  const listed = pack.clocks ?? [];
  const rows: Row[] = [];
  if (!data.gates || !data.clockController) return listed.map((p) => ({ item: `clock ${p}`, pack: "enabled by the pack", vendor: none(data, "gates", "no SVD found for this part"), result: "no vendor data" as const }));
  const set = packClockBits(pack.files["bsp/board.c"] ?? "", data.clockController);
  const covered = new Set<string>();
  for (const p of listed) {
    const g = data.gates[p];
    if (!g) {
      // A gate that is not in the list is a mismatch only when the list covers that kind of peripheral at all
      // (GPIOZ beside GPIOA..GPIOG). Where the SVD's enable bits could be read for no peripheral of the kind
      // (a vendor that names its ports GPIO_PORTA and their gates another way), the list is silent, not contrary.
      const kind = (name: string) => name.toUpperCase().replace(/(?:\d+|(?<=[A-Z]{3})[A-Z])$/, "");
      const covered = Object.keys(data.gates).some((x) => kind(x) === kind(p));
      rows.push(covered
        ? { item: `clock ${p}`, pack: "enabled by the pack", vendor: `the SVD's ${data.clockController} has no enable bit for ${p}`, result: "MISMATCH" }
        : { item: `clock ${p}`, pack: "enabled by the pack", vendor: `no vendor data (the enable bits read from the SVD's ${data.clockController} name no ${kind(p)} peripheral at all, under this name: the SVD may name it another way)`, result: "no vendor data" });
      continue;
    }
    const where = `${data.clockController} ${g.register}.${g.field}${g.bit !== undefined ? ` (bit ${g.bit})` : ""}`;
    if (g.bit === undefined) { rows.push({ item: `clock ${p}`, pack: "enabled by the pack", vendor: `${where}: the SVD gives the bit no position`, result: "no vendor data" }); continue; }
    const done = set[g.register]?.includes(g.bit) === true;
    if (done) covered.add(`${g.register}.${g.bit}`);
    rows.push({ item: `clock ${p}`, pack: done ? `board.c sets ${data.clockController}_${g.register} bit ${g.bit}` : `board.c does not set ${data.clockController}_${g.register} bit ${g.bit}`, vendor: where, result: done ? "match" : "MISMATCH" });
  }
  // Enable bits board.c sets that the list does not name.
  for (const [register, bits] of Object.entries(set)) {
    for (const bit of bits) {
      if (covered.has(`${register}.${bit}`)) continue;
      const names = Object.entries(data.gates).filter(([, g]) => g.register === register && g.bit === bit).map(([p]) => p);
      if (names.length) rows.push({ item: `clock ${names.join(" / ")}`, pack: `board.c sets ${data.clockController}_${register} bit ${bit}; not in the pack's clocks list`, vendor: `${data.clockController} ${register}.${data.gates[names[0]!]!.field} (bit ${bit})`, result: "MISMATCH" });
    }
  }
  return rows;
}

/**
 * Vendor data cut down to what one pack's comparisons read, so it can be kept as a small file: the signals of the
 * pins the pack reserves, and the enable bits of the clocks it lists and of the registers its board.c writes.
 */
export function trimVendorData(pack: BoardPack, data: VendorData): VendorData {
  const out: VendorData = { ...data };
  if (data.pins) out.pins = Object.fromEntries(Object.keys(pack.reserved ?? {}).filter((p) => data.pins![p]).map((p) => [p, data.pins![p]!]));
  if (data.gates && data.clockController) {
    const written = new Set(Object.keys(packClockBits(pack.files["bsp/board.c"] ?? "", data.clockController)));
    out.gates = Object.fromEntries(Object.entries(data.gates).filter(([p, g]) => written.has(g.register) || (pack.clocks ?? []).includes(p)));
  }
  if (data.board) out.board = data.board.filter((l) => Object.keys(pack.reserved ?? {}).some((p) => l.startsWith(`${p}:`)));
  return out;
}

/** Every comparison for one pack. A Zephyr pack ships no start-up code, linker script or pin use of its own: nothing to compare. */
export function checkPack(pack: BoardPack, data: VendorData): Row[] {
  if (pack.buildSystem !== "make") return [];
  return [...checkInterrupts(pack, data), ...checkMemory(pack, data), ...checkCpu(pack, data), ...checkConsolePins(pack, data), ...checkReserved(pack, data), ...checkClocks(pack, data)];
}

/** A pack's rows as a text table. */
export function formatRows(rows: Row[]): string {
  const cells = rows.map((r) => [r.item, r.pack, r.vendor, r.result + (r.note ? `: ${r.note}` : "")]);
  const head = ["item", "pack", "vendor data", "result"];
  const width = head.map((h, i) => Math.min(i === 3 ? 200 : 70, Math.max(h.length, ...cells.map((c) => c[i]!.length))));
  const line = (c: string[]) => c.map((x, i) => (i === c.length - 1 ? x : x.padEnd(width[i]!))).join("  ").trimEnd();
  return [line(head), line(width.map((w) => "-".repeat(w))), ...cells.map(line)].join("\n");
}
