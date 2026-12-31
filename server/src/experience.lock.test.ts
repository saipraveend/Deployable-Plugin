import { spawn } from "node:child_process";
import { readFileSync, readlinkSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { afterAll, describe, expect, it, vi } from "vitest";
import { withFileLock } from "./experience.js";

const made: string[] = [];
const fresh = async () => {
  const d = await mkdtemp(path.join(tmpdir(), "dp-lock-"));
  made.push(d);
  return d;
};
afterAll(async () => { for (const d of made) await rm(d, { recursive: true, force: true }); });
const linux = process.platform === "linux";
const boot = linux ? readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim() : "";
const ns = linux ? readlinkSync("/proc/self/ns/pid") : "";
const exited = () => new Promise<number>((done) => { const p = spawn(process.execPath, ["-e", ""]); p.on("exit", () => done(p.pid!)); });
const since = (t: number) => Date.now() - t;

/**
 * Runs `body` with a lock module whose file functions are partly replaced. vitest keeps one table of replaced modules
 * for the whole file, so two tests doing this at once would take each other's replacement, or none: with a slow import
 * that happened, and the real lock then rightly waited and "ran". So they never overlap, and it is an error if they do.
 */
type Fs = typeof import("node:fs/promises");
let replacing = false;
async function withFiles(replace: (real: Fs) => Partial<Record<keyof Fs, unknown>>, body: (locked: typeof withFileLock) => Promise<void>): Promise<void> {
  if (replacing) throw new Error("two tests replace node:fs/promises at the same moment");
  replacing = true;
  try {
    const real = await vi.importActual<Fs>("node:fs/promises");
    vi.doMock("node:fs/promises", () => ({ ...real, ...replace(real) }));
    vi.resetModules();
    await body((await import("./experience.js")).withFileLock);
  } finally {
    vi.doUnmock("node:fs/promises");
    vi.resetModules();
    replacing = false;
  }
}

describe.concurrent("a lock Deployable cannot use is said at once", () => {
  it("a folder where the lock file goes", async () => {
    const file = path.join(await fresh(), "lessons.json");
    await mkdir(`${file}.lock`);
    const t = Date.now();
    await expect(withFileLock(file, async () => "ran")).rejects.toThrow(/is a folder, not a lock Deployable made/);
    expect(since(t)).toBeLessThan(1000);
  });
});

describe.concurrent("a lock nobody holds is taken over", () => {
  it("an empty one, left by a crash between making it and writing in it", async () => {
    const file = path.join(await fresh(), "lessons.json");
    await writeFile(`${file}.lock`, "");
    const old = new Date(Date.now() - 5000);
    await utimes(`${file}.lock`, old, old);
    const t = Date.now();
    expect(await withFileLock(file, async () => "ran")).toBe("ran");
    expect(since(t)).toBeLessThan(1000);
  });
  it.runIf(linux)("one of an exited process of this boot and these process numbers, at once", async () => {
    const file = path.join(await fresh(), "lessons.json");
    await writeFile(`${file}.lock`, `${await exited()}\n${hostname()}\n${Date.now()}\nabc\n${boot}\n${ns}`);
    const t = Date.now();
    expect(await withFileLock(file, async () => "ran")).toBe("ran");
    expect(since(t)).toBeLessThan(1000);
  });
  it.runIf(linux)("one from an earlier boot of this computer, at once, whatever runs under its number now", async () => {
    const file = path.join(await fresh(), "lessons.json");
    await writeFile(`${file}.lock`, `${process.pid}\n${hostname()}\n${Date.now()}\nabc\n00000000-0000-0000-0000-000000000000\n${ns}`);
    const t = Date.now();
    expect(await withFileLock(file, async () => "ran")).toBe("ran");
    expect(since(t)).toBeLessThan(1000);
  });
  it("one stamped in the future by a computer whose clock is ahead, once it has not changed for 20 s", async () => {
    const file = path.join(await fresh(), "lessons.json");
    await writeFile(`${file}.lock`, `4242\nother-host\n${Date.now()}\ndef`);
    const ahead = new Date(Date.now() + 600_000);
    await utimes(`${file}.lock`, ahead, ahead);
    const t = Date.now();
    expect(await withFileLock(file, async () => "ran")).toBe("ran");
    expect(since(t)).toBeGreaterThanOrEqual(19_000);
    expect(since(t)).toBeLessThan(25_000);
  }, 40_000);
});

describe.concurrent("a lock someone holds is waited for", () => {
  it.runIf(linux)("a container with this computer's name and its own process numbers, while it refreshes its lock", async () => {
    const file = path.join(await fresh(), "lessons.json");
    await writeFile(`${file}.lock`, `999999\n${hostname()}\n${Date.now()}\nabc\n${boot}\npid:[1]`);
    const beat = setInterval(() => { const n = new Date(); void utimes(`${file}.lock`, n, n); }, 2000);
    setTimeout(() => { clearInterval(beat); void rm(`${file}.lock`, { force: true }); }, 23_000);
    const t = Date.now();
    expect(await withFileLock(file, async () => "ran")).toBe("ran");
    expect(since(t)).toBeGreaterThanOrEqual(22_500);
  }, 40_000);
  it("is refreshed by its holder while a slow change runs", async () => {
    const file = path.join(await fresh(), "lessons.json");
    const stamps: number[] = [];
    await withFileLock(file, async () => {
      for (let i = 0; i < 3; i++) { stamps.push((await stat(`${file}.lock`)).mtimeMs); await new Promise((r) => setTimeout(r, 3500)); }
    });
    expect(stamps.at(-1)!).toBeGreaterThan(stamps[0]!);
  }, 20_000);
});

// One after another: see withFiles.
describe("a lock on files that behave otherwise", () => {
  it.runIf(linux)("a lock another user made is said at once", async () => {
    const file = path.join(await fresh(), "lessons.json");
    await writeFile(`${file}.lock`, `1\n${hostname()}\n0\nroot`);
    await withFiles((real) => ({ readFile: async (p: string, o: unknown) => { if (String(p).endsWith(".lock")) throw Object.assign(new Error("EACCES"), { code: "EACCES" }); return real.readFile(p, o as never); } }), async (locked) => {
      const t = Date.now();
      await expect(locked(file, async () => "ran")).rejects.toThrow(/cannot be read \(EACCES\): it belongs to another user/);
      expect(since(t)).toBeLessThan(1000);
    });
  });
  it("another computer's is waited for, on a network disk whose clock is a minute behind this computer's", async () => {
    const dir = await fresh();
    const file = path.join(dir, "lessons.json");
    // Every time the disk stamps on a file in this folder is a minute behind.
    await withFiles((real) => ({ stat: async (p: string, o?: unknown) => { const s = await real.stat(p, o as never); if (String(p).startsWith(dir)) (s as { mtimeMs: number }).mtimeMs -= 60_000; return s; } }), async (locked) => {
      await writeFile(`${file}.lock`, `4242\nother-host\n${Date.now()}\nlive`);
      setTimeout(() => void rm(`${file}.lock`, { force: true }), 3000);
      const t = Date.now();
      expect(await locked(file, async () => "ran")).toBe("ran");
      // Before, the lock looked a minute old and was taken at once, with its holder still at work.
      expect(since(t)).toBeGreaterThanOrEqual(2900);
    });
  }, 20_000);
});

describe("several servers starting at once", () => {
  it("never let two of them change the file at the same moment", async () => {
    const dir = await fresh();
    const work = await fresh();
    const src = path.dirname(fileURLToPath(import.meta.url));
    await writeFile(path.join(work, "worker.ts"), `
      import { open, rm } from "node:fs/promises";
      import { withFileLock } from ${JSON.stringify(path.join(src, "experience.ts"))};
      const [dir] = process.argv.slice(2);
      const go = Date.now() + 400;
      while (Date.now() < go) { /* start together */ }
      for (let i = 0; i < 25; i++) await withFileLock(dir + "/shared.json", async () => {
        // Made only if absent: a second holder inside at the same moment fails here.
        const fh = await open(dir + "/inside", "wx");
        await new Promise((r) => setTimeout(r, Math.random() * 4));
        await fh.close();
        await rm(dir + "/inside");
      });
    `);
    await build({ entryPoints: [path.join(work, "worker.ts")], bundle: true, platform: "node", format: "esm", outfile: path.join(work, "worker.mjs"), logLevel: "silent" });
    const codes = await Promise.all(Array.from({ length: 8 }, () => new Promise<number | null>((done) => spawn(process.execPath, [path.join(work, "worker.mjs"), dir], { stdio: "inherit" }).on("exit", done))));
    expect(codes).toEqual(Array(8).fill(0));
    expect(await readdir(dir)).toEqual([]);
  }, 120_000);
});
