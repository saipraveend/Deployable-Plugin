import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Experience: how the bench gets better with use.
 *
 * Every automatic fix that is followed by the failure going away teaches a lesson: one
 * sentence, scoped to a board, saying what caused the failure and how to avoid it. Later
 * runs on that board are given the best lessons up front, so the same mistake costs no
 * model call the next time.
 *
 * The verification result is the reward. A lesson is reinforced each time the same failure
 * is fixed again, and penalised each time it was shown and the failure happened anyway;
 * lessons that keep failing to help are retired. Nothing here depends on a particular
 * model, and no weights are trained: what improves is what each model is told.
 *
 * Verified fixes are also kept as before/after pairs. That is the raw material for training
 * a model of our own later, and it never leaves this bench.
 *
 * Files, under the bench's workspace directory:
 *   .experience/lessons.json   the lessons and their scores
 *   .experience/runs.jsonl     one line per autopilot run: outcome, fixes, tokens
 *   .experience/fixes.jsonl    verified fixes: the failure, and the files before and after
 */

export interface Lesson {
  id: string;
  /** The board pack or catalog target the lesson applies to. */
  scope: string;
  /** Normalised form of the failure it prevents. */
  signature: string;
  text: string;
  /** Times this failure was fixed in this way. */
  wins: number;
  /** Times the lesson was given and the failure happened anyway. */
  misses: number;
  at: string;
}

export interface RunRecord {
  scope: string;
  stopped: string;
  fixes: number;
  modelCalls: number;
  inputTokens: number;
  outputTokens: number;
  model?: string;
  /** Lessons that were given to the model in this run. */
  shown: string[];
  /** Signatures of every failure seen in this run. */
  failures: string[];
  /** Lessons learned from fixes that worked. */
  learned: { signature: string; text: string }[];
  /** Verified fixes, kept as training data. */
  fixPairs?: { signature: string; failure: string; before: Record<string, string>; after: Record<string, string> }[];
}

const MAX_LESSONS_PER_SCOPE = 40;
const RETIRE_AT = -2;

const dirOf = (root: string) => path.join(root, ".experience");
const score = (l: Lesson) => l.wins - 2 * l.misses;

export async function readLessons(root: string): Promise<Lesson[]> {
  try {
    return JSON.parse(await readFile(path.join(dirOf(root), "lessons.json"), "utf8")) as Lesson[];
  } catch {
    return [];
  }
}

/** The lessons worth giving for a board, best first. */
export async function lessonsFor(root: string, scope: string, limit = 5): Promise<Lesson[]> {
  return (await readLessons(root))
    .filter((l) => l.scope === scope && score(l) > 0)
    .sort((a, b) => score(b) - score(a) || b.at.localeCompare(a.at))
    .slice(0, limit);
}

let queue: Promise<unknown> = Promise.resolve();

/** Applies the outcome of one run. Runs are applied one at a time so concurrent runs cannot lose updates. */
export function recordRun(root: string, run: RunRecord): Promise<{ learned: number; reinforced: number; penalised: number; retired: number; ids: string[] }> {
  const next = queue.then(() => apply(root, run));
  queue = next.catch(() => {});
  return next;
}

async function apply(root: string, run: RunRecord) {
  const dir = dirOf(root);
  await mkdir(dir, { recursive: true });
  const all = await readLessons(root);
  const now = new Date().toISOString();
  const failures = new Set(run.failures);
  let learned = 0;
  let reinforced = 0;
  let penalised = 0;
  /** The lessons this run created or confirmed, so the graph can say where they apply. */
  const ids: string[] = [];

  for (const id of run.shown) {
    const l = all.find((x) => x.id === id);
    if (l && failures.has(l.signature)) {
      l.misses++;
      penalised++;
    }
  }
  for (const { signature, text } of run.learned) {
    const clean = text.replace(/\s+/g, " ").trim().slice(0, 900);
    if (!signature || clean.length < 12) continue;
    const same = all.find((x) => x.scope === run.scope && x.signature === signature);
    if (same) {
      same.wins++;
      // A lesson that was shown and did not prevent the failure is replaced by the one that just worked.
      if (same.misses > 0) same.text = clean;
      same.at = now;
      reinforced++;
      ids.push(same.id);
    } else {
      const id = `L${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      all.push({ id, scope: run.scope, signature, text: clean, wins: 1, misses: 0, at: now });
      learned++;
      ids.push(id);
    }
  }

  const before = all.length;
  let kept = all.filter((l) => score(l) > RETIRE_AT);
  // Bound each board's list: drop the weakest, oldest first.
  const scopes = new Set(kept.map((l) => l.scope));
  for (const s of scopes) {
    const mine = kept.filter((l) => l.scope === s).sort((a, b) => score(b) - score(a) || b.at.localeCompare(a.at));
    const drop = new Set(mine.slice(MAX_LESSONS_PER_SCOPE).map((l) => l.id));
    if (drop.size) kept = kept.filter((l) => !drop.has(l.id));
  }
  await writeFile(path.join(dir, "lessons.json"), JSON.stringify(kept, null, 2));

  const { fixPairs, ...summary } = run;
  await appendFile(path.join(dir, "runs.jsonl"), JSON.stringify({ at: now, ...summary, learned: run.learned.length }) + "\n");
  for (const pair of fixPairs ?? []) await appendFile(path.join(dir, "fixes.jsonl"), JSON.stringify({ at: now, scope: run.scope, model: run.model, ...pair }) + "\n");

  return { learned, reinforced, penalised, retired: before - kept.length, ids };
}

export interface Figures {
  /** Automatic runs that reached the bench. */
  runs: number;
  /** Runs whose result is known: decided by the checks, or later on the board. */
  checked: number;
  /** Of the checked runs, the share that passed with no fix at all. Absent when none is checked. */
  firstTimeRight?: number;
  averageFixes: number;
  averageTokens: number;
}

export interface ExperienceStats extends Figures {
  lessons: number;
  /** The same figures for the most recent runs, to show the trend. */
  recent?: Figures;
}

type Stored = RunRecord & { at: string };

export async function experienceStats(root: string, scope?: string): Promise<ExperienceStats> {
  let records: Stored[] = [];
  try {
    records = (await readFile(path.join(dirOf(root), "runs.jsonl"), "utf8"))
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Stored)
      .filter((r) => !scope || r.scope === scope);
  } catch { /* no runs yet */ }
  const lessons = (await readLessons(root)).filter((l) => (!scope || l.scope === scope) && score(l) > 0).length;

  // A run left unchecked (no emulator for the chip) is decided by the first board reading after it.
  const runs: { run: Stored; verdict?: "right" | "fixed" }[] = [];
  for (const r of records) {
    if (r.stopped === "board-passed" || r.stopped === "board-failed") {
      const last = runs.at(-1);
      if (last && !last.verdict) last.verdict = r.stopped === "board-passed" && last.run.fixes === 0 ? "right" : "fixed";
      continue;
    }
    if (!["verified", "failing", "unverified"].includes(r.stopped)) continue;
    runs.push({ run: r, ...(r.stopped === "unverified" ? {} : { verdict: r.stopped === "verified" && r.fixes === 0 ? "right" : "fixed" }) });
  }
  const figures = (rs: typeof runs): Figures => {
    const checked = rs.filter((x) => x.verdict);
    return {
      runs: rs.length,
      checked: checked.length,
      ...(checked.length ? { firstTimeRight: checked.filter((x) => x.verdict === "right").length / checked.length } : {}),
      averageFixes: rs.length ? rs.reduce((n, x) => n + x.run.fixes, 0) / rs.length : 0,
      averageTokens: rs.length ? Math.round(rs.reduce((n, x) => n + x.run.inputTokens + x.run.outputTokens, 0) / rs.length) : 0,
    };
  };
  return { ...figures(runs), lessons, ...(runs.length >= 10 ? { recent: figures(runs.slice(-5)) } : {}) };
}
