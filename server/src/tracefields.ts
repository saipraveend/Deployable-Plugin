/**
 * What a traced image left in each field, so that a claim about one field can be decided.
 *
 * A trace (trace.ts) reports the value last written to each register. A requirement may claim the value of one
 * field ("this field is 3"), or that an interrupt is enabled. This module turns the report into those facts: the
 * final value of every named field of every register the image wrote, and, for the registers and interrupts a
 * caller asks about by name, the same whether or not the image wrote them (a register never written holds its
 * reset value, from the SVD), with the names the SVD does not have said to be unknown.
 *
 * Everything is looked up in the chip's SVD as the register map gives it; no name is known here.
 */
import { canonicalField, type TraceRegister, type TraceReport } from "./trace.js";

export interface TraceFields {
  /** The final value of each field, by "PERIPHERAL.REGISTER.FIELD": every field of every register written, and every field asked about. */
  fields: Record<string, number>;
  /** Of the fields asked about, those whose register the image never wrote: the value given is the reset value. */
  notWritten: string[];
  /** Of the names asked about, those the SVD does not have. */
  unknown: string[];
  /** The SVD's names of the interrupts the image enabled. */
  irqNamesEnabled: string[];
  /**
   * Of the fields asked about, those that choose between things (see selectionFields) and whose value held no
   * vendor data describes: the trace shows the number, and nothing here says what the number selects.
   */
  undescribed?: string[];
  /**
   * Of the fields asked about, those in a register the image wrote right after reading one it never writes and the
   * SVD does not describe in full (see readsAtReset in trace.ts): the value traced rests on the SVD's reset value of
   * that other register, and may differ on hardware. Each with the register that was read.
   */
  mayDiffer?: { field: string; after: string }[];
}

const mask = (width: number) => (width >= 32 ? 0xFFFF_FFFF : ((1 << width) - 1) >>> 0);
/** The spelling a name is compared in, and the report is keyed by: capitals, "." between the parts (see canonicalField). */
const key = canonicalField;
/** An interrupt's name without the endings code gives it ("X_IRQn", "X_IRQHandler"). */
const irqKey = (name: string) => name.toUpperCase().replace(/_?IRQ(?:N|HANDLER)?$/, "");

/** The field a name asked about refers to: the register by its own name, or the one of its views that has the field. */
export function fieldOf(registers: TraceRegister[], raw: string): { view: TraceRegister; field: TraceRegister["fields"][number] } | undefined {
  const parts = key(raw).split(".");
  if (parts.length < 3) return undefined;
  const [peripheral, register, field] = [parts[0]!, parts.slice(1, -1).join("_"), parts[parts.length - 1]!];
  const views = registers.filter((r) => r.peripheral.toUpperCase() === peripheral && (r.register.toUpperCase() === register || r.register.toUpperCase().startsWith(`${register}_`)));
  const view = views.find((r) => r.fields.some((f) => f.name.toUpperCase() === field && f.offset !== undefined && f.width > 0));
  const f = view?.fields.find((x) => x.name.toUpperCase() === field);
  if (view && f) return { view, field: f };
  // A field the SVD gives bit by bit (SW0, SW1 for the header's SW): its bits in a row, taken as the one field.
  for (const r of views) {
    const bits = r.fields.filter((x) => x.offset !== undefined && x.width === 1 && new RegExp(`^${field}\\d+$`).test(x.name.toUpperCase())).sort((a, b) => a.offset! - b.offset!);
    const inRow = bits.length >= 2 && bits.every((b, i) => b.offset === bits[0]!.offset! + i && Number(/\d+$/.exec(b.name)![0]) === i);
    if (inRow) return { view: r, field: { ...bits[0]!, name: field, width: bits.length, description: bits.map((b) => b.name).join(", ") } };
  }
  // The same field under the other of a vendor's two spellings: its device header and its SVD often differ by a
  // letter before the number (MODE5 in one, MODER5 in the other). Taken only when exactly one field of the
  // register has the same number and a name that one of the two begins with; two candidates decide nothing.
  const split = (n: string) => /^(.*?)(\d*)$/.exec(n)!;
  const [, stem, number] = split(field);
  if (stem!.length < 2) return undefined;
  const near: { view: TraceRegister; field: TraceRegister["fields"][number] }[] = [];
  for (const r of views) for (const x of r.fields) {
    if (x.offset === undefined || !(x.width > 0)) continue;
    const [, s2, n2] = split(x.name.toUpperCase());
    if (n2 === number && s2!.length >= 2 && (s2!.startsWith(stem!) || stem!.startsWith(s2!)) && Math.abs(s2!.length - stem!.length) <= 2) near.push({ view: r, field: x });
  }
  return near.length === 1 ? near[0] : undefined;
}

/** Words by which an SVD says a field chooses between things, rather than holding an amount or a flag. */
const CHOOSES = /\b(?:select(?:s|ed|ion|or)?|source|trigger|mode|mux|multiplexer)\b/i;

/**
 * Of the names asked about, the fields that choose between things: wider than one bit, and described by the SVD
 * in those words. For such a field a number alone says nothing: which source, event or mode it stands for is in
 * the vendor's list of its values, where there is one. Judged from the SVD's own description of the field.
 */
export function selectionFields(registers: TraceRegister[], asked: string[]): string[] {
  const out: string[] = [];
  for (const raw of asked.slice(0, 60)) {
    const hit = fieldOf(registers, raw);
    if (hit && hit.field.width > 1 && CHOOSES.test(hit.field.description ?? "") && !out.includes(key(raw))) out.push(key(raw));
  }
  return out;
}

/**
 * Of those fields, the ones whose value held is not among the values vendor data describes (`meanings`: what the
 * settings check found for each, from the SVD and the vendor's header).
 */
export function undescribedSelections(choosing: string[], held: Record<string, number>, meanings: { ref: string; values: { value: number }[] }[]): string[] {
  return choosing.filter((ref) => held[ref] !== undefined && !meanings.some((m) => key(m.ref) === ref && m.values.some((v) => v.value === held[ref])));
}

/**
 * @param registers the chip's registers at their addresses (registerMap)
 * @param irqs every interrupt the SVD names, with its number; one number may have several names
 * @param asked names to report on beside what was written: "PERIPHERAL.REGISTER.FIELD", or "IRQ name" / "IRQ number"
 */
export function traceFields(report: Pick<TraceReport, "written" | "irqsEnabled"> & Partial<Pick<TraceReport, "readAtReset">>, registers: TraceRegister[], irqs: { name: string; value: number }[] = [], asked: string[] = []): TraceFields {
  const fields: Record<string, number> = {};
  const notWritten: string[] = [];
  const unknown: string[] = [];
  const mayDiffer: { field: string; after: string }[] = [];
  // The registers written right after a read whose value is only the SVD's word for it, with the register read.
  const doubt = new Map<string, string>();
  for (const r of report.readAtReset ?? []) for (const n of r.next) if (!doubt.has(n)) doubt.set(n, r.name);
  // What each address holds at the end: what the image last wrote there, under whichever of the register's names
  // the trace logged it (an SVD may describe one address as several registers, one per use of it).
  const final = new Map<number, number>();
  const byName = new Map(registers.map((r) => [`${r.peripheral}.${r.register}`, r]));
  for (const [name, w] of Object.entries(report.written)) {
    const reg = byName.get(name);
    if (reg) final.set(reg.address, (w.final ?? w.last) >>> 0);
  }
  const valueOf = (reg: TraceRegister, offset: number, width: number) => (((final.get(reg.address) ?? reg.reset) >>> offset) & mask(width)) >>> 0;
  for (const reg of registers) {
    if (!final.has(reg.address)) continue;
    for (const f of reg.fields) if (f.offset !== undefined && f.width > 0) fields[`${reg.peripheral}.${reg.register}.${f.name}`] = valueOf(reg, f.offset, f.width);
  }
  for (const raw of asked.slice(0, 60)) {
    const irq = /^IRQ\s+(\S+)$/i.exec(raw.trim());
    if (irq) {
      const known = /^\d+$/.test(irq[1]!) || irqs.some((i) => irqKey(i.name) === irqKey(irq[1]!));
      if (!known) unknown.push(raw.trim());
      continue;
    }
    if (key(raw).split(".").length < 3) { unknown.push(raw); continue; }
    const hit = fieldOf(registers, raw);
    if (!hit) { unknown.push(key(raw)); continue; }
    const { view, field: f } = hit;
    fields[key(raw)] = valueOf(view, f.offset!, f.width);
    if (!final.has(view.address)) notWritten.push(key(raw));
    const after = doubt.get(`${view.peripheral}.${view.register}`);
    if (after && !mayDiffer.some((m) => m.field === key(raw))) mayDiffer.push({ field: key(raw), after });
  }
  const enabled = new Set(report.irqsEnabled);
  return { fields, notWritten, unknown, irqNamesEnabled: [...new Set(irqs.filter((i) => enabled.has(i.value)).map((i) => i.name))], ...(mayDiffer.length ? { mayDiffer } : {}) };
}
