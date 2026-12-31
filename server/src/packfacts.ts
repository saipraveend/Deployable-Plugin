/**
 * Holds a board package's interrupt vector table (packs.ts), read back out of the files it ships, to the chip maker's
 * own data. Only the tests use it (packs.test.ts, with the makers' start-up files in tests/fixtures/packs/).
 */
import type { BoardPack } from "./packs.js";

interface Row { item: string; pack: string; vendor: string; result: "match" | "MISMATCH" | "no vendor data"; note?: string }

/** What the vendor's data says. A part that is absent has its reason in `missing`. */
interface VendorData {
  /** Every interrupt the SVD lists, with its number. */
  interrupts?: { name: string; value: number }[];
  /** The device handlers of the vendor's own start-up file, by position: the authority for handler names. */
  startup?: Record<number, string>;
  missing: Record<string, string>;
}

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

/** The interrupt numbers board.c is built with, and the handler each is for: CONSOLE_IRQN, and TICK_IRQN where the tick is a device interrupt. */
function packIrqNumbers(boardC: string): { define: string; number: number; handler: string }[] {
  return [...boardC.matchAll(/^#define\s+(\w+_IRQN)\s+(\d+)u?\s*\/\*\s*(\w+)\s*\*\//gm)].map((m) => ({ define: m[1]!, number: Number(m[2]), handler: m[3]! }));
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
const handlerName = (interrupt: string): string => `${interrupt}_IRQHandler`;

const none = (data: VendorData, key: string, fallback: string): string => `no vendor data (${data.missing[key] ?? fallback})`;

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

