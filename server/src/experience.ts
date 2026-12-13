import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { appendFile, link, mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";
import { hostname } from "node:os";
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
 *
 * Every Claude Code window runs its own server, and they all share these files: each change is made under a lock
 * file that other processes respect (see withFileLock), lessons.json is replaced whole (written aside, then renamed),
 * and a record file is only ever appended to, whole lines at a time. A line left torn by a crash costs only itself.
 * A record file past its size (runs 4 MB, fixes 32 MB) moves to <name>.1.jsonl, replacing the one there: an operator
 * who wants every fix pair kept copies that file away.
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
/** Size at which a record file moves to <name>.1.jsonl (replacing the one before), so a busy bench keeps at most twice this. */
const RUNS_MAX_BYTES = 4 * 1024 * 1024;
const FIXES_MAX_BYTES = 32 * 1024 * 1024;
/** A fix pair larger than this is not a fix someone could learn from (the whole project, many times over), so it is not kept. */
const MAX_PAIR_BYTES = 1024 * 1024;

const dirOf = (root: string) => path.join(root, ".experience");
const lessonsFile = (root: string) => path.join(dirOf(root), "lessons.json");
const score = (l: Lesson) => l.wins - 2 * l.misses;

/* ───── files shared by several processes ───── */

/** A lock this old belongs to a process that hung, or died on another computer: what is done under one takes milliseconds. */
const LOCK_STALE_MS = 20_000;
/** How long to wait for a lock before giving up: longer than the stale age, so a dead holder's lock is taken over first. */
const LOCK_WAIT_MS = 30_000;

const errno = (err: unknown) => (err as NodeJS.ErrnoException).code;

/** Whether a process on this computer is still running (EPERM: it is, as another user). */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return errno(err) === "EPERM";
  }
}

/**
 * Whether a lock holding `held` belongs to nobody: its process on this computer has gone, or it is too old to be live.
 * A gone process's lock must still be a second old: a container sharing this folder and this computer's name has
 * process numbers of its own, and what it does under a lock is over well within that.
 */
async function stale(lock: string, held: string): Promise<boolean> {
  const age = await stat(lock).then((s) => Date.now() - s.mtimeMs, () => undefined);
  if (age === undefined) return false;
  const [pid, host] = held.split(/\s+/);
  if (age > 1000 && host === hostname() && Number(pid) > 0 && !alive(Number(pid))) return true;
  return age > LOCK_STALE_MS;
}

/** On Windows another program (a virus scanner, a file sync) can hold a file for a moment, so a refused move is tried again. */
const passing = (err: NodeJS.ErrnoException) => process.platform === "win32" && ["EPERM", "EBUSY", "EACCES"].includes(err.code ?? "");

/** A rename, tried again for about a second while it may be such a moment's hold. */
async function move(from: string, to: string): Promise<void> {
  for (let i = 1; ; i++) {
    try {
      return await rename(from, to);
    } catch (err) {
      if (i > 10 || !passing(err as NodeJS.ErrnoException)) throw err;
      await new Promise((r) => setTimeout(r, 20 * i));
    }
  }
}

/**
 * Removes the lock if it still holds `held`. It is moved aside first and looked at there, so a lock another process
 * took meanwhile is not deleted: that one is put back (link fails, leaving it be, if a newer one is there already).
 * Returns why the lock could not be moved, when it could not; undefined when it is gone.
 */
async function takeIf(lock: string, held: string): Promise<NodeJS.ErrnoException | undefined> {
  const aside = `${lock}.${process.pid}.${randomBytes(4).toString("hex")}`;
  try {
    // A lock this process cannot let go of would hold up every process, itself too, until it is old.
    await move(lock, aside);
  } catch (err) {
    return errno(err) === "ENOENT" ? undefined : (err as NodeJS.ErrnoException);
  }
  const now = await readFile(aside, "utf8").catch(() => held);
  if (now !== held) await link(aside, lock).catch(() => undefined);
  // The lock is let go of once moved: a copy another program keeps from being deleted is left, not made an error.
  await rm(aside, { force: true }).catch(() => undefined);
  return undefined;
}

/**
 * Runs `fn` holding `<file>.lock`, which every process that changes the file takes first: the lock file is created
 * only if absent (O_EXCL), and names its process and computer. A lock whose process has gone, or that is older than
 * any change takes, is taken over; otherwise this waits for it.
 */
export async function withFileLock<T>(file: string, fn: () => Promise<T>): Promise<T> {
  const lock = `${file}.lock`;
  await mkdir(path.dirname(lock), { recursive: true });
  const mine = `${process.pid}\n${hostname()}\n${Date.now()}\n${randomBytes(6).toString("hex")}`;
  const until = Date.now() + LOCK_WAIT_MS;
  let stuck: NodeJS.ErrnoException | undefined;
  for (;;) {
    const fh = await open(lock, "wx").catch((err: unknown) => {
      if (errno(err) === "EEXIST") return undefined;
      throw err;
    });
    if (fh) {
      // A lock that could not be written (disk full; over quota, which a network disk reports only at close) is not
      // left behind to make everyone wait.
      const wrote = await fh.writeFile(mine).then(() => true, (err: unknown) => err);
      const closed = await fh.close().then(() => true, (err: unknown) => err);
      if (wrote === true && closed === true) break;
      await rm(lock, { force: true });
      throw wrote === true ? closed : wrote;
    }
    const held = await readFile(lock, "utf8").catch(() => undefined);
    if (held !== undefined && (await stale(lock, held))) {
      stuck = await takeIf(lock, held);
      if (!stuck) continue;
      // A lock that cannot be moved (a read-only disk, a folder of another user) stays: trying again at once, for
      // ever, would hang the caller and burn a core. Said now, unless it may be a moment's hold on Windows.
      if (!passing(stuck)) throw new Error(`${lock} was left by a process that has stopped, and it cannot be removed (${stuck.code ?? stuck.message}). Delete it, or make its folder writable.`);
    }
    if (Date.now() > until) throw new Error(`${path.basename(file)} has been locked by another process for more than ${LOCK_WAIT_MS / 1000} s${stuck ? `, and its lock could not be removed (${stuck.code ?? stuck.message})` : ""}. If no other Deployable is running, delete ${lock}.`);
    await new Promise((r) => setTimeout(r, 10 + Math.random() * 40));
  }
  try {
    return await fn();
  } finally {
    await takeIf(lock, mine);
  }
}

/** Replaces a file whole: written aside and renamed over it, so a reader or a crash never meets half of it. */
export async function writeAtomic(file: string, text: string, mode?: number): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    const fh = await open(tmp, "w", mode);
    try {
      await fh.writeFile(text);
      await fh.sync();
    } finally {
      await fh.close();
    }
    await move(tmp, file);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

/**
 * A file kept by the bench, read under its lock to be changed. Missing: undefined. One that does not parse, or is not
 * what `ok` expects, is moved aside (<name>.damaged-<time>) for a person to look at, and undefined returned: the write
 * that follows must not put an empty store where the old one was.
 */
export async function readForUpdate(file: string, ok: (v: unknown) => boolean): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (err) {
    if (errno(err) === "ENOENT") return undefined;
    throw err;
  }
  try {
    const v: unknown = JSON.parse(text);
    if (ok(v)) return v;
  } catch { /* moved aside below */ }
  await rename(file, `${file}.damaged-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  return undefined;
}

/**
 * Appends whole lines to a record file, under the store's lock. A last line a crash left torn is ended first, so it
 * costs only itself; a file past `max` moves to <name>.1.jsonl first.
 */
async function appendRecords(file: string, lines: string[], max: number): Promise<void> {
  if (!lines.length) return;
  const text = lines.map((l) => `${l}\n`).join("");
  const size = await stat(file).then((s) => s.size, () => 0);
  let lead = "";
  if (size > 0 && size + Buffer.byteLength(text) > max) await rename(file, file.replace(/\.jsonl$/, ".1.jsonl"));
  else if (size > 0) {
    const fh = await open(file, "r");
    try {
      const last = Buffer.alloc(1);
      await fh.read(last, 0, 1, size - 1);
      if (last[0] !== 0x0a) lead = "\n";
    } finally {
      await fh.close();
    }
  }
  await appendFile(file, lead + text);
}

/** The lines of a record file that parse, and how many did not. */
async function readRecords<T>(file: string): Promise<{ records: T[]; damaged: number }> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    return { records: [], damaged: 0 };
  }
  const records: T[] = [];
  let damaged = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const r: unknown = JSON.parse(line);
      if (r && typeof r === "object" && !Array.isArray(r)) records.push(r as T);
      else damaged++;
    } catch {
      damaged++;
    }
  }
  return { records, damaged };
}

/* ───── lessons ───── */

const isLesson = (x: unknown): x is Lesson => {
  const l = x as Lesson;
  return !!l && typeof l === "object" && typeof l.id === "string" && typeof l.scope === "string" && typeof l.signature === "string" && typeof l.text === "string" && Number.isFinite(l.wins) && Number.isFinite(l.misses) && typeof l.at === "string";
};
/** The well-formed lessons of a lessons file: one malformed entry does not cost the others. */
const lessonsIn = (v: unknown): Lesson[] => (Array.isArray(v) ? v.filter(isLesson) : []);

export async function readLessons(root: string): Promise<Lesson[]> {
  try {
    return lessonsIn(JSON.parse(await readFile(lessonsFile(root), "utf8")));
  } catch {
    return [];
  }
}

/** The ids of the lessons kept now; undefined when the lessons file cannot be read, so nothing is pruned on a guess. */
export async function lessonIds(root: string): Promise<Set<string> | undefined> {
  try {
    const v: unknown = JSON.parse(await readFile(lessonsFile(root), "utf8"));
    return Array.isArray(v) ? new Set(lessonsIn(v).map((l) => l.id)) : undefined;
  } catch (err) {
    return errno(err) === "ENOENT" ? new Set() : undefined;
  }
}

/** The lessons worth giving for a board, best first. */
export async function lessonsFor(root: string, scope: string, limit = 5): Promise<Lesson[]> {
  return (await readLessons(root))
    .filter((l) => l.scope === scope && score(l) > 0)
    .sort((a, b) => score(b) - score(a) || b.at.localeCompare(a.at))
    .slice(0, limit);
}

/**
 * The scope a board's lessons are kept under: the whole board target, its qualifiers joined with _ as Zephyr names the
 * board's own settings files (mps2/an521/cpu0 -> mps2_an521_cpu0). Variants and CPUs of one board can need different
 * settings lines, so they are not pooled. The revision (@0.11.0) is left out, as Zephyr's file names leave it out. A
 * board with one chip and no variant keeps its plain name, the scope it always had.
 */
export function lessonScope(board: string): string {
  return board.trim().replace(/@[^/]*/, "").replace(/\/+$/, "").replace(/\/+/g, "_");
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * Applies the outcome of one run. Runs are applied one at a time, in this process by a queue and between processes
 * (every Claude Code window runs its own server) by the lessons file's lock, so concurrent runs cannot lose updates.
 */
export function recordRun(root: string, run: RunRecord): Promise<{ learned: number; reinforced: number; penalised: number; retired: number; ids: string[] }> {
  const next = queue.then(() => withFileLock(lessonsFile(root), () => apply(root, run)));
  queue = next.catch(() => {});
  return next;
}

async function apply(root: string, run: RunRecord) {
  const dir = dirOf(root);
  const all = lessonsIn(await readForUpdate(lessonsFile(root), Array.isArray));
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
  await writeAtomic(lessonsFile(root), JSON.stringify(kept, null, 2));

  const { fixPairs, ...summary } = run;
  await appendRecords(path.join(dir, "runs.jsonl"), [JSON.stringify({ at: now, ...summary, learned: run.learned.length })], RUNS_MAX_BYTES);
  const pairs = (fixPairs ?? []).map((pair) => JSON.stringify({ at: now, scope: run.scope, model: run.model, ...pair })).filter((l) => Buffer.byteLength(l) <= MAX_PAIR_BYTES);
  await appendRecords(path.join(dir, "fixes.jsonl"), pairs, FIXES_MAX_BYTES);

  return { learned, reinforced, penalised, retired: before - kept.length, ids };
}

/* ───── lessons in the lean flow: plan gives them, the board build in verify scores them ───── */

const shownFile = (dir: string) => path.join(dir, ".deployable", "lessons-shown.json");

/**
 * Remembers which lessons plan gave for the project's board, so the board build in verify can score them (see
 * scoreShownLessons). `dir` is the project folder. Nothing shown: what was shown before is forgotten.
 */
export async function noteLessonsShown(dir: string, scope: string, ids: string[]): Promise<void> {
  const file = shownFile(dir);
  if (!ids.length && !existsSync(file)) return;
  await withFileLock(file, async () => {
    if (ids.length) await writeAtomic(file, JSON.stringify({ scope, ids }));
    else await rm(file, { force: true });
  });
}

/**
 * After a build for the board in verify: a lesson plan gave for this board whose failure the build hit anyway is
 * debited, once per showing however often the build fails again, and retired once it keeps failing. A build that
 * succeeded, or failed some other way, changes nothing: a lesson is credited only when its fix is made again.
 */
export async function scoreShownLessons(root: string, dir: string, scope: string, build: { ok: boolean; signature?: string }): Promise<{ penalised: number }> {
  const failure = build.signature;
  if (build.ok || !failure) return { penalised: 0 };
  const file = shownFile(dir);
  if (!existsSync(file)) return { penalised: 0 };
  const hit = await withFileLock(file, async () => {
    let shown: { scope?: unknown; ids?: unknown };
    try {
      shown = JSON.parse(await readFile(file, "utf8")) as typeof shown;
    } catch {
      return [];
    }
    if (shown?.scope !== scope || !Array.isArray(shown.ids)) return [];
    const ids = shown.ids.filter((x): x is string => typeof x === "string");
    const hit = (await readLessons(root)).filter((l) => ids.includes(l.id) && l.signature === failure).map((l) => l.id);
    // Debited once per showing: they leave the record now, so the next failing build does not count them again.
    if (hit.length) {
      const left = ids.filter((id) => !hit.includes(id));
      if (left.length) await writeAtomic(file, JSON.stringify({ scope, ids: left }));
      else await rm(file, { force: true });
    }
    return hit;
  });
  if (!hit.length) return { penalised: 0 };
  const r = await recordRun(root, { scope, stopped: "build-failed", fixes: 0, modelCalls: 0, inputTokens: 0, outputTokens: 0, shown: hit, failures: [failure], learned: [] });
  return { penalised: r.penalised };
}

/* ───── figures ───── */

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
  /** Lines of the run records that could not be read (left torn by a crash), and so are not counted. Absent when none. */
  damaged?: number;
}

type Stored = RunRecord & { at: string };

export async function experienceStats(root: string, scope?: string): Promise<ExperienceStats> {
  // The runs before the last move of the file, then since; each file read by itself, so a torn last line of one
  // cannot swallow the first line of the next. A line that does not parse costs only itself.
  const records: Stored[] = [];
  let damaged = 0;
  for (const name of ["runs.1.jsonl", "runs.jsonl"]) {
    const f = await readRecords<Stored>(path.join(dirOf(root), name));
    damaged += f.damaged;
    for (const r of f.records) {
      if (typeof r.stopped !== "string") damaged++;
      else if (!scope || r.scope === scope) records.push(r);
    }
  }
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
      averageFixes: rs.length ? rs.reduce((n, x) => n + (Number(x.run.fixes) || 0), 0) / rs.length : 0,
      averageTokens: rs.length ? Math.round(rs.reduce((n, x) => n + (Number(x.run.inputTokens) || 0) + (Number(x.run.outputTokens) || 0), 0) / rs.length) : 0,
    };
  };
  return { ...figures(runs), lessons, ...(runs.length >= 10 ? { recent: figures(runs.slice(-5)) } : {}), ...(damaged ? { damaged } : {}) };
}
