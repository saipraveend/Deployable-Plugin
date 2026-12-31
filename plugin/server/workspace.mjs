import { lstatSync, realpathSync } from "node:fs";
import { readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { within } from "./safefs.mjs";
const ARTIFACT_EXT = new Set([".elf", ".bin", ".hex", ".uf2", ".axf", ".s19"]);
const SKIP_DIRS = new Set(["node_modules", ".git", ".deployable", "CMakeFiles", "deps", "incremental", ".fingerprint"]);
/** Zephyr's intermediate images (zephyr_pre0.elf, zephyr_pre1.elf): steps of the link, never what goes on a board. */
const INTERMEDIATE = /^zephyr_pre\d+\.elf$/;
export class WorkspaceStore {
    root;
    mounts;
    /**
     * @param mounts Existing directories exposed as projects (name -> absolute path). Used when another
     *   agent edits the files itself and Deployable only builds, simulates and flashes them.
     */
    constructor(root, mounts = {}) {
        this.root = root;
        this.mounts = mounts;
    }
    chains = new Map();
    /**
     * Runs one thing at a time per project: a build, an analysis and an emulated run all read and write the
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
        // can leave one) is refused: every build and clean of the project would otherwise happen where it points.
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
                throw new Error(`The project "${project}" is a link that leads out of Deployable's workspace, so it is not used. Remove the link.`);
        }
        return dir;
    }
    async exists(project) {
        try {
            return (await stat(this.projectDir(project))).isDirectory();
        }
        catch {
            return false;
        }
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
