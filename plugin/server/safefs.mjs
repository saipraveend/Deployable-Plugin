import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, realpath, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
/**
 * File access that does not trust what is already in a project folder. A project can come from someone else's
 * repository, and such a repository can hold symbolic links where Deployable's own files and folders go
 * (`.deployable`, `.deployable/evidence.jsonl`, a "project" folder that is a link to the home directory). Nothing here
 * reads or writes through such a link, and nothing leaves the folder the person started in.
 */
/** Deployable's own folder inside a project. */
const CANVAS = ".deployable";
/**
 * What Deployable keeps in `.deployable` that is not for a commit: build trees (their `.config` repeats every setting,
 * a password included), copies of images, locks and pages made from the rest. Written once, when the folder is made;
 * a person's own edits to it are kept.
 */
const CANVAS_GITIGNORE = `# Written by Deployable. These are remade on this computer and are not for a commit.
sim-build/
sim/
trace-*.elf
result.html
light.json
atboard.json
*-v*.html
*-v*.zip
checked.json
lessons-shown.json
build-failure.json
*.lock
*.tmp
`;
/** Whether `full` is `root` or lies under it. Both must already be resolved (no links, no ".."). */
export const within = (root, full) => full === root || full.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
/** A path refused because it is, or passes through, a link that leads somewhere else. */
export class LinkRefused extends Error {
}
const code = (e) => e?.code;
/**
 * Where a folder named by a caller really is, refused unless that is inside `base` once every link on the way is
 * followed. The folder need not exist: the deepest part that does is resolved and the rest is added to it. With
 * `make`, the folder is created and then resolved again, so a link made in between is caught too.
 */
export async function realInside(base, folder, opts = {}) {
    const realBase = await realpath(base);
    const want = path.resolve(base, folder);
    const refuse = () => new LinkRefused(`The folder "${folder}" is not inside ${base} (it is outside it, or a link in it leads outside), so Deployable does not use it.`);
    const rest = [];
    let cur = want;
    let resolved;
    for (;;) {
        try {
            resolved = path.join(await realpath(cur), ...rest);
            break;
        }
        catch (e) {
            if (code(e) !== "ENOENT" && code(e) !== "ENOTDIR")
                throw e;
            // A link whose target is missing resolves to nothing, and a folder made "at" it would be made at its target.
            if ((await lstat(cur).catch(() => undefined))?.isSymbolicLink())
                throw refuse();
            const parent = path.dirname(cur);
            if (parent === cur)
                throw refuse();
            rest.unshift(path.basename(cur));
            cur = parent;
        }
    }
    if (!within(realBase, resolved))
        throw refuse();
    if (!opts.make)
        return resolved;
    await mkdir(resolved, { recursive: true });
    const made = await realpath(resolved);
    if (!within(realBase, made))
        throw refuse();
    return made;
}
/**
 * A place under a project's `.deployable` folder, for writing: every folder on the way is made if missing and must
 * be a real folder, not a link. The last part is the file's name and is not created. Throws LinkRefused otherwise.
 */
export async function canvasPath(dir, ...parts) {
    const root = await realpath(dir);
    let cur = root;
    const folders = [CANVAS, ...parts.slice(0, -1)];
    for (const [i, part] of folders.entries()) {
        cur = path.join(cur, part);
        try {
            await mkdir(cur);
        }
        catch (e) {
            if (code(e) !== "EEXIST")
                throw e;
        }
        if (!(await lstat(cur)).isDirectory())
            throw new LinkRefused(`${path.join(...folders.slice(0, i + 1))} in this project is a link or a file, not a folder, so Deployable does not write there. Remove it (it did not come from Deployable) and try again.`);
        // The ignore file is written whenever it is missing, not only into a new folder: a folder left by an earlier
        // version, or cloned with its records, would otherwise never get one, and the build tree in it (which repeats
        // every setting, passwords included) would be picked up by `git add`. "wx" never overwrites a person's own
        // file and never writes through a link put in its place.
        if (i === 0)
            await writeFile(path.join(cur, ".gitignore"), CANVAS_GITIGNORE, { flag: "wx" }).catch(() => undefined);
    }
    return parts.length ? path.join(cur, parts[parts.length - 1]) : cur;
}
/** The same place for reading: undefined when a folder on the way is missing or is a link. Nothing is created. */
export async function canvasPathForRead(dir, ...parts) {
    let cur;
    try {
        cur = await realpath(dir);
    }
    catch {
        return undefined;
    }
    for (const part of [CANVAS, ...parts.slice(0, -1)]) {
        cur = path.join(cur, part);
        const st = await lstat(cur).catch(() => undefined);
        if (!st?.isDirectory())
            return undefined;
    }
    return parts.length ? path.join(cur, parts[parts.length - 1]) : cur;
}
const NOFOLLOW = constants.O_NOFOLLOW ?? 0;
/**
 * A regular file's text, or undefined when it is missing, is a link, is not a regular file, or is larger than
 * `maxBytes`. The link check covers the file itself; the folders above it are the caller's to check (canvasPathForRead).
 */
export async function readRegular(file, maxBytes) {
    return (await readRegularBytes(file, maxBytes))?.toString("utf8");
}
/** As readRegular, for a file that is not text. */
export async function readRegularBytes(file, maxBytes = 64 * 1024 * 1024) {
    // Without O_NOFOLLOW (Windows), the link is looked for first: a narrower check, on a system where links need rights to make.
    if (!NOFOLLOW && (await lstat(file).catch(() => undefined))?.isSymbolicLink())
        return undefined;
    let fh;
    try {
        fh = await open(file, constants.O_RDONLY | NOFOLLOW);
    }
    catch {
        return undefined;
    }
    try {
        const st = await fh.stat();
        if (!st.isFile() || st.size > maxBytes)
            return undefined;
        return await fh.readFile();
    }
    catch {
        return undefined;
    }
    finally {
        await fh.close().catch(() => undefined);
    }
}
/**
 * Writes a whole file by writing a new one beside it and renaming it into place. A link left at the file's name is
 * replaced, never written through, and a reader never sees half a file.
 */
export async function writeWhole(file, content, mode) {
    const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${randomBytes(6).toString("hex")}.tmp`);
    try {
        await writeFile(tmp, content, { flag: "wx", ...(mode !== undefined ? { mode } : {}) });
        await rename(tmp, file);
    }
    catch (e) {
        await rm(tmp, { force: true }).catch(() => undefined);
        throw e;
    }
}
/** Adds text to the end of a regular file, making it if missing. Refuses (LinkRefused) a link or anything that is not a regular file. */
export async function appendRegular(file, text, mode) {
    if (!NOFOLLOW && (await lstat(file).catch(() => undefined))?.isSymbolicLink())
        throw new LinkRefused(`${path.basename(file)} is a link, so Deployable does not write to it.`);
    let fh;
    try {
        fh = await open(file, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | NOFOLLOW, mode ?? 0o644);
    }
    catch (e) {
        if (code(e) === "ELOOP" || code(e) === "EMLINK")
            throw new LinkRefused(`${path.basename(file)} is a link, so Deployable does not write to it.`);
        throw e;
    }
    try {
        if (!(await fh.stat()).isFile())
            throw new LinkRefused(`${path.basename(file)} is not a regular file, so Deployable does not write to it.`);
        await fh.appendFile(text);
    }
    finally {
        await fh.close().catch(() => undefined);
    }
}
/** Writes a file under `dir` at a relative name without following a link: the folder it goes in must resolve inside `dir`. */
export async function writeInside(dir, rel, content) {
    const root = await realpath(dir);
    const target = path.resolve(root, rel);
    if (!within(root, target) || target === root)
        throw new LinkRefused(`"${rel}" is not a file inside the project.`);
    const parent = await realInside(root, path.dirname(target), { make: true });
    const file = path.join(parent, path.basename(target));
    await writeWhole(file, content);
    return file;
}
/** A folder of Deployable's own in the person's home, readable by them alone (lessons, caches and keys are kept there). */
export async function privateDir(dir) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32")
        await chmod(dir, 0o700).catch(() => undefined);
    return dir;
}
/** Writes a file of Deployable's own in the person's home, readable by them alone. */
export const writePrivate = (file, content) => writeWhole(file, content, 0o600);
/**
 * This computer's own key, made on first use and kept in the person's home (never in a project). Records Deployable
 * writes into a project are signed with it, so a record that arrived with someone else's repository, which cannot
 * know the key, is told apart from one made here. DEPLOYABLE_KEY_FILE names another place for it (tests use that).
 */
const keyFile = () => process.env.DEPLOYABLE_KEY_FILE || path.join(os.homedir(), ".deployable", "canvas-key");
let cached;
export async function machineKey() {
    const file = keyFile();
    if (cached?.file === file)
        return cached.key;
    const read = async () => {
        const hex = (await readRegular(file, 4096))?.trim();
        return hex && /^[0-9a-f]{64}$/.test(hex) ? Buffer.from(hex, "hex") : undefined;
    };
    let key = await read();
    if (!key) {
        await privateDir(path.dirname(file));
        // "wx": two servers starting at once make one key between them; the loser reads the winner's.
        await writeFile(file, randomBytes(32).toString("hex") + "\n", { flag: "wx", mode: 0o600 }).catch((e) => { if (code(e) !== "EEXIST")
            throw e; });
        key = await read();
        if (!key) {
            // A file that is there but is not a key (cut short, edited): replaced, and what it signed no longer counts.
            await writePrivate(file, randomBytes(32).toString("hex") + "\n");
            key = await read();
        }
        if (!key)
            throw new Error(`Could not make this computer's key at ${file}.`);
    }
    cached = { file, key };
    return key;
}
/** The signature of a record made on this computer. */
export async function sign(text) {
    return createHmac("sha256", await machineKey()).update(text).digest("hex");
}
/** Whether a record carries this computer's signature. */
export async function signedHere(text, mac) {
    if (typeof mac !== "string" || !/^[0-9a-f]{64}$/.test(mac))
        return false;
    const want = Buffer.from(await sign(text), "hex");
    const got = Buffer.from(mac, "hex");
    return got.length === want.length && timingSafeEqual(got, want);
}
