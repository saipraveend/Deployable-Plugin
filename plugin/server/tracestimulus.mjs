/**
 * A stimulus in a register trace, and what the firmware did in answer.
 *
 * A trace (trace.ts) runs the image over plain memory, so an input never changes: firmware that reacts to one
 * (an output that follows an input) shows only what it does with the input as it is after reset. A caller may
 * therefore name a field of a register and a value, and the tracer writes that value into the field during the
 * run, as the input changing would be seen by firmware that reads the register. This module turns the caller's
 * names into addresses and bits, and turns the run's report into facts a claim can be decided from: for each
 * field asked about, the values the firmware's own writes gave it before the first stimulus and after each one.
 *
 * Why writes and not final values: many output registers are written to set or to clear bits (a written 1 sets
 * or resets an output, a written 0 does nothing). Plain memory keeps the value written and changes no other
 * register, so the output's state is not there to be read; the write is. Where the SVD says how a field is
 * accessed or what a write to it does, that is passed on, so that a report can say which kind of field it was.
 *
 * Everything is looked up in the chip's SVD as the register map gives it; no name is known here.
 */
import { MAX_STIMULI, STIMULUS_GAP_MS, canonicalField, peripheralRegions } from "./trace.mjs";
import { fieldOf } from "./tracefields.mjs";
const mask = (width) => (width >= 32 ? 0xFFFF_FFFF : ((1 << width) - 1) >>> 0);
const key = canonicalField;
/**
 * The stimuli as the tracer needs them, or what is wrong with them: a name the SVD does not have, a value the
 * field cannot hold, more stimuli than a run takes. With anything wrong, no stimulus is used at all: a run that
 * made only some of them would be another experiment than the one asked for.
 */
export function resolveStimuli(registers, asked) {
    const stimuli = [];
    const problems = [];
    // Only the registers the tracer backs with plain memory can be written this way. The core's own (its tick
    // timer, its control block) are the emulator's model: a write there would act, and is not this experiment.
    const plain = peripheralRegions(registers);
    if (asked.length > MAX_STIMULI)
        problems.push(`a run takes at most ${MAX_STIMULI} stimuli, and ${asked.length} were given`);
    for (const a of asked.slice(0, MAX_STIMULI)) {
        const hit = fieldOf(registers, a.field);
        if (!hit) {
            problems.push(`the chip's SVD has no register field ${key(a.field)}`);
            continue;
        }
        const { view, field } = hit;
        if (!Number.isInteger(a.value) || a.value < 0 || a.value > mask(field.width)) {
            problems.push(`${key(a.field)} is ${field.width} bit${field.width === 1 ? "" : "s"} wide and cannot hold ${a.value}`);
            continue;
        }
        // The field's place in the aligned 32-bit word it lies in (a register narrower than a word may start inside one).
        const address = view.address - (view.address % 4);
        const shift = (view.address % 4) * 8 + field.offset;
        if (shift + field.width > 32) {
            problems.push(`${key(a.field)} does not lie in one 32-bit word`);
            continue;
        }
        if (!plain.some((r) => address >= r.start && address < r.end)) {
            problems.push(`${key(a.field)} is a register of the processor core, which the tracer runs as the emulator's own model and not as plain memory: a stimulus is written only into a device peripheral's register`);
            continue;
        }
        stimuli.push({ name: `${view.peripheral}.${view.register}.${field.name}`, register: `${view.peripheral}.${view.register}`, address, mask: (mask(field.width) << shift) >>> 0, bits: (a.value << shift) >>> 0, value: a.value, afterMs: Math.min(200, Math.max(0.1, a.afterMs ?? STIMULUS_GAP_MS)) });
    }
    return problems.length ? { stimuli: [], problems } : { stimuli, problems };
}
/**
 * @param problems what was wrong with the stimuli asked for (resolveStimuli): each is then reported as not applied, with that reason
 * @param fields the fields to report writes of: "PERIPHERAL.REGISTER.FIELD"; other names in the list are passed over
 */
export function stimulated(report, registers, asked, problems, fields) {
    const phases = report.phases ?? [];
    const lastMs = Math.max(0, ...(report.stimuli ?? []).map((s) => s.afterMs));
    const steps = problems.length || !report.stimuli
        ? asked.map((a) => ({ field: key(a.field), value: a.value, applied: false, reason: problems.length ? problems.join("; ") : "the image was not run", ms: 0, reads: 0 }))
        : report.stimuli.map((s, i) => {
            const register = s.name.slice(0, s.name.lastIndexOf("."));
            const address = registers.find((r) => `${r.peripheral}.${r.register}` === register)?.address;
            // Reads of the register by whichever of its names the trace logged it under (one address may have several).
            const readsIn = (after) => Object.entries(phases.find((p) => p.after === after)?.reads ?? {}).reduce((n, [name, count]) => (registers.find((r) => `${r.peripheral}.${r.register}` === name)?.address === address ? n + count : n), 0);
            return { field: s.name.toUpperCase(), value: s.value, applied: s.applied, ...(s.reason ? { reason: s.reason } : {}), ms: report.stimuli[i + 1]?.afterMs ?? lastMs, reads: readsIn(i + 1), ...(s.applied ? { readsBefore: readsIn(i) } : {}), ...(s.changed !== undefined ? { changed: s.changed } : {}) };
        });
    const writes = {};
    const byName = new Map(registers.map((r) => [`${r.peripheral}.${r.register}`, r]));
    for (const raw of fields.slice(0, 60)) {
        if (/^IRQ\s/i.test(raw.trim()))
            continue;
        const hit = fieldOf(registers, raw);
        if (!hit)
            continue;
        const { view, field } = hit;
        const at = (mask(field.width) << field.offset) >>> 0;
        const kind = field.writeAction ?? (field.access && field.access !== "read-write" ? field.access : undefined);
        const stretches = Array.from({ length: (report.stimuli?.filter((s) => s.applied).length ?? 0) + 1 }, (_, n) => {
            const phase = phases.find((p) => p.after === n);
            const values = [];
            let more = false;
            for (const [name, list] of Object.entries(phase?.writes ?? {})) {
                if (byName.get(name)?.address !== view.address)
                    continue;
                if (phase.more?.includes(name))
                    more = true;
                for (const w of list) {
                    // A write that does not cover the whole field says nothing certain about the field's value.
                    if (((w.covered & at) >>> 0) !== at)
                        continue;
                    const value = ((w.value & at) >>> field.offset) >>> 0;
                    const place = /^(\S+:\d+)/.exec(report.sources?.[w.pc] ?? "")?.[1];
                    const same = values.find((v) => v.value === value);
                    if (same)
                        same.times += w.times;
                    else
                        values.push({ value, times: w.times, ...(place ? { at: place } : {}) });
                }
            }
            return { values, ...(more ? { more } : {}) };
        });
        writes[key(raw)] = { ...(kind ? { kind } : {}), stretches };
    }
    return { steps, cut: Boolean(report.logCut), writes, ...(report.instructionsPerMs ? { instructionsPerMs: report.instructionsPerMs } : {}) };
}
