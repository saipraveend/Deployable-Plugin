import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { readForUpdate, withFileLock, writeAtomic } from "./experience.js";
import { privateDir } from "./safefs.js";

/**
 * Proven code: modules from projects that built and passed the checks, kept so that the next project on the same
 * chip family starts from code that already works instead of from a model's memory.
 *
 * Code is a customer's property, so it is never pooled: every library belongs to one owner (a random key the
 * studio keeps in that person's browser) and is only ever read back with the same key. The bench stores it under
 * a hash of the key, so the key itself is not on disk. An operator of a bench used by one team can pool on
 * purpose with BENCH_SHARED_EXAMPLES=1.
 *
 * What is kept improves by outcome, like the lessons: a module shown to a run that then passed is credited, one
 * shown to a run that failed is debited, and the weakest are dropped when the library is full.
 *
 * Files: .experience/examples/<hash of owner>.json under the bench's workspace directory, written atomically and
 * changed under the file's lock (several servers, one per Claude Code window or studio, can share a bench's folder).
 * The folders and the files are readable by the person running the bench alone.
 */

export interface ProvenModule {
  id: string;
  /** Chip family the code was proven on: STM32G4. */
  family: string;
  /** Board pack or target it came from. */
  scope: string;
  /** Peripheral kinds the module drives: ADC, DMA, TIM. */
  kinds: string[];
  /** src/adc.c, with its header when it has one. */
  path: string;
  code: string;
  header?: string;
  wins: number;
  misses: number;
  at: string;
}

const MAX_MODULES = 60;
const MAX_LIBRARIES = 5000;
const MAX_CODE = 12_000;
const MAX_HEADER = 3_000;
const OWNER = /^[A-Za-z0-9_-]{16,80}$/;

export const ownerOk = (owner: unknown): owner is string => typeof owner === "string" && OWNER.test(owner);

/** Where an owner's library lives. The shared library, when the operator pooled on purpose, has a fixed name. */
function fileOf(workspaceDir: string, owner: string): string {
  const shared = process.env.BENCH_SHARED_EXAMPLES === "1";
  const name = shared ? "shared" : createHash("sha256").update(`deployable-examples:${owner}`).digest("hex").slice(0, 40);
  return path.join(workspaceDir, ".experience", "examples", `${name}.json`);
}

const modules = (all: unknown): ProvenModule[] => (Array.isArray(all) ? (all as ProvenModule[]).filter((m) => m && typeof m.code === "string" && typeof m.path === "string") : []);

async function load(file: string): Promise<ProvenModule[]> {
  try {
    return modules(JSON.parse(await readFile(file, "utf8")));
  } catch {
    return [];
  }
}

/** The library read to be changed, under its lock: one that cannot be read is set aside, not written over with less. */
const loadForUpdate = async (file: string) => modules(await readForUpdate(file, Array.isArray));

/**
 * One change at a time per library file: two runs of one owner ending together must not lose each other's write. In
 * this process by a chain, between processes by the file's lock.
 */
const chains = new Map<string, Promise<unknown>>();
function serial<T>(file: string, fn: () => Promise<T>): Promise<T> {
  const run = (chains.get(file) ?? Promise.resolve()).catch(() => undefined).then(async () => {
    // Code out of a person's projects: the folders it is kept in are for them alone, from before the first file.
    await privateDir(path.dirname(path.dirname(file)));
    await privateDir(path.dirname(file));
    return withFileLock(file, fn);
  });
  const tail = run.catch(() => undefined);
  chains.set(file, tail);
  void tail.then(() => { if (chains.get(file) === tail) chains.delete(file); });
  return run;
}

async function save(file: string, all: ProvenModule[]): Promise<void> {
  await writeAtomic(file, JSON.stringify(all, null, 1), 0o600);
}

/** The peripheral kinds a C file drives, from its register accesses: ADC1->CR gives ADC. */
export function kindsOfCode(code: string): string[] {
  const text = code.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/.*$/gm, "");
  const kinds = new Set<string>();
  for (const m of text.matchAll(/\b([A-Z][A-Z0-9]*?)\d*(?:_[A-Za-z0-9]+)?\s*->\s*[A-Z]/g)) {
    const k = m[1]!.replace(/^(?:U?S?ART|LPUART)$/, "UART");
    if (k.length >= 2 && !/^(?:GPIO[A-Z]?|RCC|SCB|NVIC|FLASH|PWR|SysTick)$/.test(k)) kinds.add(k);
  }
  return [...kinds].sort();
}

const score = (m: ProvenModule) => (m.wins + 1) / (m.wins + m.misses + 2);

/**
 * Keeps the modules of a project that passed: each src/NAME.c other than main.c that drives a peripheral, with its
 * header. A module of the same family and path replaces the older one and keeps its record.
 */
export async function recordExamples(workspaceDir: string, owner: string, input: { family: string; scope: string; files: { path: string; content: string }[] }): Promise<{ kept: number }> {
  if (!ownerOk(owner)) return { kept: 0 };
  const file = fileOf(workspaceDir, owner);
  return serial(file, async () => {
  const all = await loadForUpdate(file);
  // A bound on how many libraries a bench keeps, so that made-up owner keys cannot fill its disk.
  if (!all.length && (await readdir(path.dirname(file)).catch(() => [] as string[])).filter((n) => n.endsWith(".json")).length >= MAX_LIBRARIES) return { kept: 0 };
  const byPath = new Map(input.files.map((f) => [f.path, f.content]));
  let kept = 0;
  for (const f of input.files) {
    const m = /^src\/([A-Za-z0-9_-]+)\.c$/.exec(f.path);
    if (!m || m[1] === "main" || f.content.length > MAX_CODE || f.content.length < 80) continue;
    const kinds = kindsOfCode(f.content);
    if (!kinds.length) continue;
    const header = byPath.get(`src/${m[1]}.h`);
    const id = createHash("sha256").update(`${input.family}\n${f.path}\n${f.content}`).digest("hex").slice(0, 16);
    const old = all.findIndex((x) => x.family === input.family && x.path === f.path);
    const record = old >= 0 ? { wins: all[old]!.wins, misses: all[old]!.misses } : { wins: 0, misses: 0 };
    const entry: ProvenModule = { id, family: input.family.slice(0, 40), scope: input.scope.slice(0, 80), kinds, path: f.path, code: f.content, ...(header && header.length <= MAX_HEADER ? { header } : {}), ...record, at: new Date().toISOString() };
    if (old >= 0) all[old] = entry;
    else all.push(entry);
    kept++;
  }
  // Full: the weakest by outcome go first, then the oldest.
  const bounded = all.sort((a, b) => score(b) - score(a) || b.at.localeCompare(a.at)).slice(0, MAX_MODULES);
  if (kept) await save(file, bounded);
  return { kept };
  });
}

/** The owner's proven modules for this chip family that drive the peripherals wanted, best first, within a size budget. */
export async function findExamples(workspaceDir: string, owner: string, want: { family: string; kinds: string[]; budget?: number }): Promise<{ ids: string[]; text: string }> {
  if (!ownerOk(owner)) return { ids: [], text: "" };
  const wanted = new Set(want.kinds.map((k) => k.toUpperCase()));
  const ranked = (await load(fileOf(workspaceDir, owner)))
    .filter((m) => m.family === want.family)
    .map((m) => ({ m, overlap: m.kinds.filter((k) => wanted.has(k)).length }))
    .filter((x) => x.overlap > 0 && score(x.m) >= 0.34)
    .sort((a, b) => b.overlap - a.overlap || score(b.m) - score(a.m) || b.m.at.localeCompare(a.m.at));
  const budget = Math.max(1000, Math.min(want.budget ?? 4000, 16_000));
  const ids: string[] = [];
  const parts: string[] = [];
  let used = 0;
  const covered = new Set<string>();
  for (const { m } of ranked) {
    // One module per peripheral kind is enough: a second for the same kinds adds tokens, not knowledge.
    if (m.kinds.filter((k) => wanted.has(k)).every((k) => covered.has(k))) continue;
    const block = `--- ${m.path} (drives ${m.kinds.join(", ")}; proven on ${m.scope})\n${m.header ? `/* ${m.path.replace(/\.c$/, ".h")} */\n${m.header.trim()}\n\n` : ""}${m.code.trim()}`;
    if (used + block.length > budget) continue;
    parts.push(block);
    ids.push(m.id);
    used += block.length;
    m.kinds.forEach((k) => covered.add(k));
  }
  return { ids, text: parts.join("\n\n") };
}

/** Credits or debits the modules a run was shown, by how the run ended. */
export async function scoreExamples(workspaceDir: string, owner: string, ids: string[], ok: boolean): Promise<void> {
  if (!ownerOk(owner) || !ids.length) return;
  const file = fileOf(workspaceDir, owner);
  await serial(file, async () => {
    const all = await loadForUpdate(file);
    let changed = false;
    for (const m of all) {
      if (!ids.includes(m.id)) continue;
      if (ok) m.wins++;
      else m.misses++;
      changed = true;
    }
    if (changed) await save(file, all);
  });
}
