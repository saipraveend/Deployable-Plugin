import { lstat, mkdir, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const MANIFEST = ".deployable-manifest.json";
const MAX_FILES = 2000;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const ARTIFACT_EXT = new Set([".elf", ".bin", ".hex", ".uf2", ".axf", ".s19"]);
const SKIP_DIRS = new Set(["node_modules", ".git", ".deployable", "CMakeFiles", "deps", "incremental", ".fingerprint"]);
/** Zephyr's intermediate images (zephyr_pre0.elf, zephyr_pre1.elf): steps of the link, never what goes on a board. */
const INTERMEDIATE = /^zephyr_pre\d+\.elf$/;

export class WorkspaceStore {
  /**
   * @param mounts Existing directories exposed as projects (name -> absolute path). Used when another
   *   agent edits the files itself and the bridge only builds, simulates and flashes them.
   */
  constructor(readonly root: string, readonly mounts: Record<string, string> = {}) {}

  private chains = new Map<string, Promise<unknown>>();
  /**
   * Runs one thing at a time per project: a sync, a build, an analysis and an emulated run all read and write the
   * same folder, so two at once (two tabs, a second run started before the first ended) would build half-written files.
   */
  exclusive<T>(project: string, fn: () => Promise<T>): Promise<T> {
    const before = this.chains.get(project) ?? Promise.resolve();
    const run = before.catch(() => undefined).then(fn);
    const tail = run.catch(() => undefined);
    this.chains.set(project, tail);
    void tail.then(() => { if (this.chains.get(project) === tail) this.chains.delete(project); });
    return run;
  }

  /**
   * Frees disk on a long-running bench: the build folders of projects nobody has touched for a while are removed.
   * Sources and the evidence ledger stay; the next build simply starts from clean. Mounted folders are never touched.
   */
  async sweep(idleDays: number, now = Date.now()): Promise<string[]> {
    const freed: string[] = [];
    let names: string[] = [];
    try { names = await readdir(this.root); } catch { return freed; }
    for (const name of names) {
      if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name) || this.chains.has(name)) continue;
      const dir = path.join(this.root, name);
      let last = 0;
      try { last = (await stat(path.join(dir, MANIFEST))).mtimeMs; } catch { continue; }
      if (now - last < idleDays * 24 * 3600_000) continue;
      let removed = false;
      for (const sub of ["build", ".pio", "target", "twister-out"]) {
        try { await stat(path.join(dir, sub)); await rm(path.join(dir, sub), { recursive: true, force: true }); removed = true; } catch { /* not there */ }
      }
      if (removed) freed.push(name);
    }
    return freed;
  }

  isMounted(project: string): boolean {
    return Object.hasOwn(this.mounts, project);
  }

  projectDir(project: string): string {
    if (this.isMounted(project)) return this.mounts[project]!;
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(project)) {
      throw new Error("Invalid project name: use letters, digits, '-' and '_' only.");
    }
    return path.join(this.root, project);
  }

  private resolveInside(dir: string, rel: string): string {
    const full = path.resolve(dir, rel);
    if (full !== dir && !full.startsWith(dir + path.sep)) throw new Error(`Path escapes the project directory: ${rel}`);
    if (path.basename(full) === MANIFEST) throw new Error(`${MANIFEST} is reserved`);
    return full;
  }

  /** Writes the given files and, with `prune`, removes files a previous sync wrote that are no longer present. */
  async sync(project: string, files: { path: string; content: string }[], prune: boolean) {
    // A mounted directory is the user's own checkout; never overwrite or prune it from a sync.
    if (this.isMounted(project)) throw new Error(`"${project}" is a mounted directory. Edit its files directly; it is not synced.`);
    const dir = this.projectDir(project);
    if (files.length > MAX_FILES) throw new Error(`The project has ${files.length} files; the bench takes at most ${MAX_FILES} in one project (a guard against a vendor SDK or build output being sent as source). Remove generated files and whole vendor trees from the project; the bench's board package already provides the chip's headers.`);
    const total = files.reduce((n, f) => n + Buffer.byteLength(f.content), 0);
    if (total > MAX_TOTAL_BYTES) throw new Error(`The project's files are ${(total / 1048576).toFixed(1)} MB together; the bench takes at most ${MAX_TOTAL_BYTES / 1048576} MB in one project (firmware source is far smaller; this stops the bench's disk being filled). Remove binaries, build output and large data files from the project.`);

    const targets = files.map((f) => ({ rel: path.normalize(f.path).split(path.sep).join("/"), full: this.resolveInside(dir, f.path), content: f.content }));
    await mkdir(dir, { recursive: true });

    let previous: string[] = [];
    try {
      previous = JSON.parse(await readFile(path.join(dir, MANIFEST), "utf8")).files ?? [];
    } catch { /* first sync */ }

    // A build runs code a model wrote, and such code can leave a symbolic link in the project that points
    // elsewhere. Nothing is written through one: a link in the way is removed, and a folder that resolves outside
    // the project is refused.
    const realDir = await realpath(dir);
    let written = 0;
    for (const t of targets) {
      await mkdir(path.dirname(t.full), { recursive: true });
      const parent = await realpath(path.dirname(t.full));
      if (parent !== realDir && !parent.startsWith(realDir + path.sep)) throw new Error(`Path leaves the project through a link: ${t.rel}`);
      const link = await lstat(t.full).catch(() => undefined);
      if (link?.isSymbolicLink()) await rm(t.full, { force: true });
      let current: string | undefined;
      try { current = await readFile(t.full, "utf8"); } catch { /* new file */ }
      // Unchanged files keep their mtime so incremental builds stay incremental.
      if (current === t.content) continue;
      await mkdir(path.dirname(t.full), { recursive: true });
      await writeFile(t.full, t.content);
      written++;
    }

    let removed = 0;
    if (prune) {
      const keep = new Set(targets.map((t) => t.rel));
      for (const rel of previous) {
        if (keep.has(rel)) continue;
        try {
          // Removed only where it really is inside the project: a folder replaced by a link that leads out (a build
          // ran code a model wrote) must not take the person's own files with it.
          const full = this.resolveInside(dir, rel);
          const parent = await realpath(path.dirname(full)).catch(() => undefined);
          if (!parent || (parent !== realDir && !parent.startsWith(realDir + path.sep))) continue;
          await rm(path.join(parent, path.basename(full)), { force: true });
          removed++;
        } catch { /* stale manifest entry */ }
      }
    }
    await writeFile(path.join(dir, MANIFEST), JSON.stringify({ files: targets.map((t) => t.rel) }, null, 2));
    return { dir, written, removed, total: targets.length };
  }

  async exists(project: string): Promise<boolean> {
    try {
      return (await stat(this.projectDir(project))).isDirectory();
    } catch {
      return false;
    }
  }

  /** Finds flashable build outputs, newest first. */
  artifacts(project: string): Promise<{ path: string; bytes: number }[]> {
    return artifactsIn(this.projectDir(project));
  }
}

/** A file inside a project folder, with every link resolved: undefined when it is not there or resolves outside. */
export async function insideProject(dir: string, rel: string): Promise<string | undefined> {
  try {
    const root = await realpath(dir);
    const full = await realpath(path.resolve(dir, rel));
    return full.startsWith(root + path.sep) ? full : undefined;
  } catch {
    return undefined;
  }
}

/** Finds flashable build outputs under a directory, newest first. */
export async function artifactsIn(dir: string): Promise<{ path: string; bytes: number }[]> {
  const found: { path: string; bytes: number; mtime: number }[] = [];
  const walk = async (d: string, depth: number) => {
    if (depth > 7 || found.length > 200) return;
    let entries;
    try { entries = await readdir(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) await walk(full, depth + 1);
      } else if (ARTIFACT_EXT.has(path.extname(e.name).toLowerCase()) && !INTERMEDIATE.test(e.name)) {
        const s = await stat(full);
        found.push({ path: path.relative(dir, full), bytes: s.size, mtime: s.mtimeMs });
      }
    }
  };
  await walk(dir, 0);
  return found.sort((a, b) => b.mtime - a.mtime).slice(0, 12).map(({ path: p, bytes }) => ({ path: p, bytes }));
}
