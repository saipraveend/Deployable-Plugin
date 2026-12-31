import { lstatSync, realpathSync } from "node:fs";
import { lstat, mkdir, readdir, realpath, rm, stat } from "node:fs/promises";
import path from "node:path";
import { LinkRefused, readRegular, realInside, within, writeWhole } from "./safefs.mjs";
const MANIFEST = ".deployable-manifest.json";
const MAX_FILES = 2000;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const ARTIFACT_EXT = new Set([".elf", ".bin", ".hex", ".uf2", ".axf", ".s19"]);
const SKIP_DIRS = new Set(["node_modules", ".git", ".deployable", "CMakeFiles", "deps", "incremental", ".fingerprint"]);
/** Zephyr's intermediate images (zephyr_pre0.elf, zephyr_pre1.elf): steps of the link, never what goes on a board. */
const INTERMEDIATE = /^zephyr_pre\d+\.elf$/;
export class WorkspaceStore {
    root;
    mounts;
    /**
     * @param mounts Existing directories exposed as projects (name -> absolute path). Used when another
     *   agent edits the files itself and the bridge only builds, simulates and flashes them.
     */
    constructor(root, mounts = {}) {
        this.root = root;
        this.mounts = mounts;
    }
    chains = new Map();
    /**
     * Runs one thing at a time per project: a sync, a build, an analysis and an emulated run all read and write the
     * same folder, so two at once (two tabs, a second run started before the first ended) would build half-written files.
     */
    exclusive(project, fn) {
        const before = this.chains.get(project) ?? Promise.resolve();
        const run = before.catch(() => undefined).then(fn);
        const tail = run.catch(() => undefined);
        this.chains.set(project, tail);
        void tail.then(() => { if (this.chains.get(project) === tail)
            this.chains.delete(project); });
        return run;
    }
    /**
     * Frees disk on a long-running bench: the build folders of projects nobody has touched for a while are removed.
     * Sources and the evidence ledger stay; the next build simply starts from clean. Mounted folders are never touched.
     */
    async sweep(idleDays, now = Date.now()) {
        const freed = [];
        let names = [];
        try {
            names = await readdir(this.root);
        }
        catch {
            return freed;
        }
        for (const name of names) {
            if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name))
                continue;
            const dir = path.join(this.root, name);
            // A project something is working in is left alone, whether its lock is held by its name or by its folder.
            if (this.chains.has(name) || this.chains.has(dir) || this.chains.has(await realpath(dir).catch(() => dir)))
                continue;
            // Only a real folder of the workspace is swept: through a link, the build folders removed would be someone else's.
            if (!(await lstat(dir).catch(() => undefined))?.isDirectory())
                continue;
            let last = 0;
            try {
                last = (await lstat(path.join(dir, MANIFEST))).mtimeMs;
            }
            catch {
                continue;
            }
            if (now - last < idleDays * 24 * 3600_000)
                continue;
            let removed = false;
            for (const sub of ["build", ".pio", "target", "twister-out"]) {
                // A link at one of these names is removed itself; what it leads to is left alone.
                try {
                    await lstat(path.join(dir, sub));
                    await rm(path.join(dir, sub), { recursive: true, force: true });
                    removed = true;
                }
                catch { /* not there */ }
            }
            if (removed)
                freed.push(name);
        }
        return freed;
    }
    isMounted(project) {
        return Object.hasOwn(this.mounts, project);
    }
    projectDir(project) {
        if (this.isMounted(project))
            return this.mounts[project];
        if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(project)) {
            throw new Error("Invalid project name: use letters, digits, '-' and '_' only.");
        }
        const dir = path.join(this.root, project);
        // A project is a folder of the workspace. A link at its name that leads out of the workspace (code a build ran
        // can leave one) is refused: every build, clean and sync of the project would otherwise happen where it points.
        let link = false;
        try {
            link = lstatSync(dir).isSymbolicLink();
        }
        catch { /* not made yet */ }
        if (link) {
            let inside = false;
            try {
                inside = within(realpathSync(this.root), realpathSync(dir));
            }
            catch { /* a link to nothing */ }
            if (!inside)
                throw new Error(`The project "${project}" is a link that leads out of the bench's workspace, so it is not used. Remove the link.`);
        }
        return dir;
    }
    resolveInside(dir, rel) {
        const full = path.resolve(dir, rel);
        if (full !== dir && !full.startsWith(dir + path.sep))
            throw new Error(`Path escapes the project directory: ${rel}`);
        if (path.basename(full) === MANIFEST)
            throw new Error(`${MANIFEST} is reserved`);
        return full;
    }
    /** Writes the given files and, with `prune`, removes files a previous sync wrote that are no longer present. */
    async sync(project, files, prune) {
        // A mounted directory is the user's own checkout; never overwrite or prune it from a sync.
        if (this.isMounted(project))
            throw new Error(`"${project}" is a mounted directory. Edit its files directly; it is not synced.`);
        const dir = this.projectDir(project);
        if (files.length > MAX_FILES)
            throw new Error(`The project has ${files.length} files; the bench takes at most ${MAX_FILES} in one project (a guard against a vendor SDK or build output being sent as source). Remove generated files and whole vendor trees from the project; the bench's board package already provides the chip's headers.`);
        const total = files.reduce((n, f) => n + Buffer.byteLength(f.content), 0);
        if (total > MAX_TOTAL_BYTES)
            throw new Error(`The project's files are ${(total / 1048576).toFixed(1)} MB together; the bench takes at most ${MAX_TOTAL_BYTES / 1048576} MB in one project (firmware source is far smaller; this stops the bench's disk being filled). Remove binaries, build output and large data files from the project.`);
        const targets = files.map((f) => ({ rel: path.normalize(f.path).split(path.sep).join("/"), full: this.resolveInside(dir, f.path), content: f.content }));
        await mkdir(dir, { recursive: true });
        // A build runs code a model wrote, and such code can leave a symbolic link in the project that points
        // elsewhere. Nothing is read, written or made through one: a file is written beside its name and moved into
        // place (which replaces a link left there), and a folder that resolves outside the project is refused before
        // anything is made in it.
        const realDir = await realpath(dir);
        let previous = [];
        try {
            const listed = JSON.parse((await readRegular(path.join(realDir, MANIFEST), 8 * 1024 * 1024)) ?? "")?.files;
            if (Array.isArray(listed))
                previous = listed.filter((f) => typeof f === "string");
        }
        catch { /* first sync */ }
        let written = 0;
        for (const t of targets) {
            let parent;
            try {
                parent = await realInside(realDir, path.dirname(t.full), { make: true });
            }
            catch (err) {
                if (err instanceof LinkRefused)
                    throw new Error(`Path leaves the project through a link: ${t.rel}`);
                throw err;
            }
            const full = path.join(parent, path.basename(t.full));
            // Unchanged files keep their mtime so incremental builds stay incremental. A link at the name is not read: it is replaced.
            if ((await readRegular(full)) === t.content)
                continue;
            await writeWhole(full, t.content);
            written++;
        }
        let removed = 0;
        if (prune) {
            const keep = new Set(targets.map((t) => t.rel));
            for (const rel of previous) {
                if (keep.has(rel))
                    continue;
                try {
                    // Removed only where it really is inside the project: a folder replaced by a link that leads out (a build
                    // ran code a model wrote) must not take the person's own files with it.
                    const full = this.resolveInside(dir, rel);
                    const parent = await realpath(path.dirname(full)).catch(() => undefined);
                    if (!parent || !within(realDir, parent))
                        continue;
                    await rm(path.join(parent, path.basename(full)), { force: true });
                    removed++;
                }
                catch { /* stale manifest entry */ }
            }
        }
        await writeWhole(path.join(realDir, MANIFEST), JSON.stringify({ files: targets.map((t) => t.rel) }, null, 2));
        return { dir, written, removed, total: targets.length };
    }
    async exists(project) {
        try {
            return (await stat(this.projectDir(project))).isDirectory();
        }
        catch {
            return false;
        }
    }
    /** Finds flashable build outputs, newest first. */
    artifacts(project) {
        return artifactsIn(this.projectDir(project));
    }
}
/**
 * A file inside a project folder, with every link resolved: undefined when it is not there, or when where it really
 * is lies outside the folder (a link in the project, or ".." in the name, leads out). The folder itself is taken as
 * given: whoever opens a project checks that it is inside the directory the person started in.
 */
export async function insideProject(dir, rel) {
    try {
        const root = await realpath(dir);
        const full = await realpath(path.resolve(root, rel));
        return full !== root && within(root, full) ? full : undefined;
    }
    catch {
        return undefined;
    }
}
/** Finds flashable build outputs under a directory, newest first. */
export async function artifactsIn(dir) {
    const found = [];
    const walk = async (d, depth) => {
        if (depth > 7 || found.length > 200)
            return;
        let entries;
        try {
            entries = await readdir(d, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const e of entries) {
            const full = path.join(d, e.name);
            if (e.isDirectory()) {
                if (!SKIP_DIRS.has(e.name))
                    await walk(full, depth + 1);
            }
            else if (ARTIFACT_EXT.has(path.extname(e.name).toLowerCase()) && !INTERMEDIATE.test(e.name)) {
                // A link counts only where it leads to a file inside the project: one that leads out, or to nothing, is no output of this build.
                if (e.isSymbolicLink() && !(await insideProject(dir, path.relative(dir, full))))
                    continue;
                const s = await stat(full).catch(() => undefined);
                if (!s?.isFile())
                    continue;
                found.push({ path: path.relative(dir, full), bytes: s.size, mtime: s.mtimeMs });
            }
        }
    };
    await walk(dir, 0);
    return found.sort((a, b) => b.mtime - a.mtime).slice(0, 12).map(({ path: p, bytes }) => ({ path: p, bytes }));
}
