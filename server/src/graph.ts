import { readFile } from "node:fs/promises";
import path from "node:path";
import { lessonIds, readForUpdate, withFileLock, writeAtomic, type Lesson } from "./experience.js";

/**
 * The learning graph: what every run on this bench teaches, connected so it carries over.
 *
 *   (chip family) -uses-> (peripheral kind)          STM32G4 uses FDCAN, TIM
 *   (model) -does well / badly at-> (step, family, kind)    reward counts per step
 *   (failure) -seen with-> (family, kind)             pitfalls, with how often
 *   (lesson) -fixes-> (failure), -applies to-> (family, kinds)
 *
 * It learns from outcomes, not from text: a model is credited when its requirements were usable,
 * its code passed the checks, or its fix made the failure go away. Choosing a model is a bandit:
 * each model's record is a Beta distribution over success, and a model is picked by sampling from
 * it (Thompson sampling), so models that do well are chosen more, and models seldom tried still get
 * tried. Evidence is pooled from the most specific context to the broadest (step + family + kind,
 * step + family, step), so a little specific evidence counts without being over-trusted.
 *
 * File: .experience/graph.json under the bench's workspace directory. Written atomically, and changed under its lock,
 * since every Claude Code window runs its own server on the same file.
 */

export interface Arm {
  ok: number;
  bad: number;
  at: string;
}

export interface Pitfall {
  family: string;
  kind: string;
  signature: string;
  seen: number;
  /** The lesson that fixed it, when one did. */
  lesson?: string;
  at: string;
}

export interface Graph {
  version: 1;
  runs: number;
  /** context ("step|family|kind", with "*" for any) -> model -> counts */
  models: Record<string, Record<string, Arm>>;
  /** family -> kind -> runs that used it */
  uses: Record<string, Record<string, number>>;
  pitfalls: Pitfall[];
  /** lesson id -> where it applies, so it carries over to other boards of the family */
  lessonTags: Record<string, { family: string; kinds: string[] }>;
}

export interface Outcome {
  /** requirements, code or fix */
  step: string;
  model: string;
  /** 0..1: how well the step went */
  reward: number;
}

export interface GraphRecord {
  scope: string;
  family?: string;
  kinds?: string[];
  outcomes?: Outcome[];
  failures: string[];
  learned: { signature: string; text: string }[];
}

const empty = (): Graph => ({ version: 1, runs: 0, models: {}, uses: {}, pitfalls: [], lessonTags: {} });
const file = (root: string) => path.join(root, ".experience", "graph.json");

const isGraph = (g: unknown): g is Graph => !!g && typeof g === "object" && (g as Graph).version === 1;
/** A graph as read, with any part it lacks (a file written before that part existed) empty. */
const whole = (g: Graph): Graph => ({
  ...g,
  runs: Number(g.runs) || 0,
  models: g.models && typeof g.models === "object" ? g.models : {},
  uses: g.uses && typeof g.uses === "object" ? g.uses : {},
  pitfalls: Array.isArray(g.pitfalls) ? g.pitfalls : [],
  lessonTags: g.lessonTags && typeof g.lessonTags === "object" ? g.lessonTags : {},
});

export async function readGraph(root: string): Promise<Graph> {
  try {
    const g: unknown = JSON.parse(await readFile(file(root), "utf8"));
    return isGraph(g) ? whole(g) : empty();
  } catch {
    return empty();
  }
}

let queue: Promise<unknown> = Promise.resolve();
/**
 * Changes the graph under its lock, one change at a time in this process too. A graph file that cannot be read is set
 * aside rather than written over. Tags of lessons no longer kept are dropped, read under the lock so a lesson tagged
 * meanwhile is not dropped on an old list.
 */
function change(root: string, fn: (g: Graph) => void): Promise<void> {
  const next = queue.then(() =>
    withFileLock(file(root), async () => {
      const read = await readForUpdate(file(root), isGraph);
      const g = read ? whole(read as Graph) : empty();
      fn(g);
      const kept = await lessonIds(root);
      if (kept) for (const id of Object.keys(g.lessonTags)) if (!kept.has(id)) delete g.lessonTags[id];
      await writeAtomic(file(root), JSON.stringify(g));
    }),
  );
  queue = next.catch(() => {});
  return next;
}

/**
 * The key a chip's experience is kept under: its family. STM32G431RB -> STM32G4 and nRF52840 -> NRF52 by how those
 * part numbers are built (kept as they are, so what is already recorded under those keys is still found). For any
 * other part, the vendor's own series name where the caller has it (`family` in the device facts, from the chip's
 * CMSIS pack or SVD). Without one, the start of the part number up to where its numbering branches: its letters,
 * its first number, and the letters or hyphenated group after that (LM3S6965 -> LM3S, ESP32-S3 -> ESP32-S3,
 * RP2040 -> RP2040). That keeps different chips apart (ESP32-S3 from ESP32-C3, RP2040 from RP2350) at the price of
 * sometimes keeping relatives apart too; the series name is the way to pool them.
 */
export function familyOf(part: string, family?: string): string {
  const p = part.trim().toUpperCase();
  const built = /^STM32[A-Z]+\d/.exec(p)?.[0] ?? /^NRF\d\d/.exec(p)?.[0];
  if (built) return built;
  const named = family?.trim().toUpperCase().replace(/\s+/g, " ").slice(0, 40);
  return named || (/^[A-Z]+\d+(?:-[A-Z]+\d+|[A-Z]+)?/.exec(p)?.[0] ?? p.slice(0, 6));
}

/** The kinds of peripheral named in some text: FDCAN1, TIM2_CH1 -> FDCAN, TIM. */
export function kindsIn(text: string): string[] {
  const kinds = new Set<string>();
  for (const m of text.matchAll(/\b(LPTIM|TIM|ADC|DAC|SPI|I2C|I2S|LPUART|USART|UART|FDCAN|CAN|DMA|COMP|OPAMP|USB|RTC|IWDG|WWDG|SAI|QUADSPI|EXTI|PWR)\d*(?:_\w+)?\b/gi)) {
    // "can" in ordinary English ("see if you can run") is not the CAN bus: only CAN in capitals, with a number, or FDCAN.
    if (/^can$/i.test(m[1]!) && !/^CAN/.test(m[0]) && !/\d|_/.test(m[0])) continue;
    kinds.add(m[1]!.toUpperCase().replace(/^U?S?ART$|^LPUART$/, "UART"));
  }
  return [...kinds].sort();
}

/**
 * A record's own entry under `key`, made when missing. Names come from callers (a family, a peripheral, a model id): one
 * such as __proto__ or constructor gets an entry of its own, instead of reaching an object every other object inherits.
 */
function entry<T>(rec: Record<string, T>, key: string, make: () => T): T {
  if (!Object.hasOwn(rec, key)) Object.defineProperty(rec, key, { value: make(), enumerable: true, writable: true, configurable: true });
  return rec[key]!;
}

const contexts = (step: string, family: string, kinds: string[]) => [...kinds.map((k) => `${step}|${family}|${k}`), `${step}|${family}|*`, `${step}|*|*`];

/** Adds one run to the graph. Runs are applied one at a time, so concurrent runs cannot lose updates. */
export function recordInGraph(root: string, r: GraphRecord): Promise<void> {
  return change(root, (g) => {
    const now = new Date().toISOString();
    const family = r.family ?? "unknown";
    const kinds = r.kinds?.length ? r.kinds : [];
    g.runs++;
    for (const k of kinds) {
      const used = entry(g.uses, family, (): Record<string, number> => ({}));
      used[k] = entry(used, k, () => 0) + 1;
    }
    for (const o of r.outcomes ?? []) {
      const reward = Math.max(0, Math.min(1, o.reward));
      for (const c of contexts(o.step, family, kinds)) {
        const arm = entry(entry(g.models, c, (): Record<string, Arm> => ({})), o.model, () => ({ ok: 0, bad: 0, at: now }));
        arm.ok += reward;
        arm.bad += 1 - reward;
        arm.at = now;
      }
    }
    for (const sig of new Set(r.failures)) {
      for (const kind of kinds.length ? kinds : ["*"]) {
        const p = g.pitfalls.find((x) => x.family === family && x.kind === kind && x.signature === sig);
        if (p) {
          p.seen++;
          p.at = now;
        } else g.pitfalls.push({ family, kind, signature: sig.slice(0, 200), seen: 1, at: now });
      }
    }
    for (const l of r.learned) {
      for (const p of g.pitfalls.filter((x) => x.family === family && x.signature === l.signature.slice(0, 200))) p.lesson = l.text.slice(0, 280);
    }
    // Keep the graph bounded: the most seen pitfalls, most recent first among equals.
    g.pitfalls = g.pitfalls.sort((a, b) => b.seen - a.seen || b.at.localeCompare(a.at)).slice(0, 500);
  });
}

/** Remembers where lessons apply, so a lesson from one board reaches others of the same family using the same peripherals. */
export async function tagLessons(root: string, ids: string[], family: string, kinds: string[]) {
  if (!ids.length) return;
  return change(root, (g) => {
    for (const id of ids) g.lessonTags[id] = { family, kinds };
  });
}

/** A sample from Beta(a, b), from two Gamma samples (Marsaglia-Tsang). */
function betaSample(a: number, b: number, rand: () => number): number {
  const gamma = (k: number): number => {
    if (k < 1) return gamma(k + 1) * Math.pow(rand(), 1 / k);
    const d = k - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    for (;;) {
      let x: number;
      let v: number;
      do {
        // Standard normal by Box-Muller.
        x = Math.sqrt(-2 * Math.log(Math.max(rand(), 1e-12))) * Math.cos(2 * Math.PI * rand());
        v = 1 + c * x;
      } while (v <= 0);
      v = v * v * v;
      const u = rand();
      if (u < 1 - 0.0331 * x * x * x * x || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
  };
  const x = gamma(a);
  return x / (x + gamma(b));
}

export interface ModelAdvice {
  model: string;
  /** Posterior mean success, pooled over the contexts. */
  mean: number;
  /** How much evidence: runs' worth of outcomes. */
  n: number;
}

/**
 * Models for a step, in the order to try them: Thompson sampling over pooled evidence. Evidence from
 * the specific context counts fully, from the family half, from the step alone a quarter.
 */
/**
 * Evidence fades with age (half-life 30 days): free models change behind the same id, and a burst
 * of runs from one person long ago should not decide today's choice.
 */
export const HALF_LIFE_DAYS = 30;
const fade = (at: string, now: number) => {
  const days = Math.max(0, (now - Date.parse(at)) / 86_400_000);
  return Number.isFinite(days) ? Math.pow(0.5, days / HALF_LIFE_DAYS) : 1;
};

export function rankModels(g: Graph, step: string, family: string, kinds: string[], candidates: string[] = [], rand: () => number = Math.random, now: number = Date.now()): ModelAdvice[] {
  const weights: [string, number][] = [...kinds.map((k) => [`${step}|${family}|${k}`, 1 / Math.max(1, kinds.length)] as [string, number]), [`${step}|${family}|*`, 0.5], [`${step}|*|*`, 0.25]];
  const models = new Set<string>(candidates);
  for (const [c] of weights) for (const m of Object.keys(g.models[c] ?? {})) models.add(m);
  const out = [...models].map((model) => {
    let ok = 0;
    let bad = 0;
    for (const [c, w] of weights) {
      const arm = g.models[c] && Object.hasOwn(g.models[c], model) ? g.models[c][model] : undefined;
      if (arm) {
        const f = w * fade(arm.at, now);
        ok += f * arm.ok;
        bad += f * arm.bad;
      }
    }
    return { model, ok, bad, sample: betaSample(ok + 1, bad + 1, rand) };
  });
  return out.sort((a, b) => b.sample - a.sample).map(({ model, ok, bad }) => ({ model, mean: Math.round(((ok + 1) / (ok + bad + 2)) * 100) / 100, n: Math.round((ok + bad) * 10) / 10 }));
}

export interface Advice {
  models: Record<string, ModelAdvice[]>;
  /** Lessons for this board and, carried over, for boards of the same family using the same peripherals. */
  lessons: { id: string; text: string; from?: string }[];
  /** Failures seen more than once with this family and these peripherals, with the fix that worked. */
  pitfalls: { text: string; seen: number }[];
}

export async function advise(root: string, input: { scope: string; family: string; kinds: string[]; candidates?: Record<string, string[]>; lessons: Lesson[] }, rand: () => number = Math.random): Promise<Advice> {
  const g = await readGraph(root);
  const score = (l: Lesson) => l.wins - 2 * l.misses;
  const own = input.lessons.filter((l) => l.scope === input.scope && score(l) > 0);
  const carried = input.lessons.filter((l) => {
    if (l.scope === input.scope || score(l) <= 0) return false;
    const t = g.lessonTags[l.id];
    return t && t.family === input.family && (t.kinds.length === 0 || t.kinds.some((k) => input.kinds.includes(k)));
  });
  const lessons = [...own.sort((a, b) => score(b) - score(a)).slice(0, 4).map((l) => ({ id: l.id, text: l.text })), ...carried.sort((a, b) => score(b) - score(a)).slice(0, 3).map((l) => ({ id: l.id, text: l.text, from: l.scope }))];
  const pitfalls = g.pitfalls
    .filter((p) => p.family === input.family && p.seen >= 2 && (input.kinds.includes(p.kind) || p.kind === "*"))
    .slice(0, 4)
    .map((p) => ({ text: p.lesson ? `${p.signature.slice(0, 120)} — what fixed it: ${p.lesson}` : p.signature.slice(0, 160), seen: p.seen }));
  const steps = ["requirements", "code", "fix"];
  const models = Object.fromEntries(steps.map((s) => [s, rankModels(g, s, input.family, input.kinds, input.candidates?.[s] ?? [], rand).slice(0, 8)]));
  return { models, lessons, pitfalls };
}
