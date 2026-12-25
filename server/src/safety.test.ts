import { mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { boundedTest, usablePattern } from "./bounded.js";
import { cleanDeep, cleanOutput, hasHidden, revealHidden } from "./clean.js";
import { LinkRefused, appendRegular, canvasPath, canvasPathForRead, machineKey, readRegular, realInside, sign, signedHere, writeInside, writeWhole } from "./safefs.js";

let tmp: string;
beforeEach(async () => { tmp = await mkdtemp(path.join(os.tmpdir(), "dp-safe-")); });
afterEach(async () => { await rm(tmp, { recursive: true, force: true }); });

describe("a folder asked for by name", () => {
  it("is used when it is inside the starting folder, existing or not, and through links that stay inside", async () => {
    const base = path.join(tmp, "start");
    await mkdir(path.join(base, "real"), { recursive: true });
    await symlink(path.join(base, "real"), path.join(base, "alias"));
    expect(await realInside(base, "real")).toBe(path.join(base, "real"));
    expect(await realInside(base, "fw/new/deep")).toBe(path.join(base, "fw/new/deep"));
    expect(await realInside(base, "alias/app", { make: true })).toBe(path.join(base, "real/app"));
    expect(await realInside(base, ".")).toBe(base);
  });

  it("is refused when it is outside, or a link in it leads outside, or the link's target is missing", async () => {
    const base = path.join(tmp, "start");
    const outside = path.join(tmp, "outside");
    await mkdir(base); await mkdir(outside);
    await symlink(outside, path.join(base, "fw"));
    await symlink(path.join(tmp, "nowhere"), path.join(base, "dangling"));
    await expect(realInside(base, "..")).rejects.toBeInstanceOf(LinkRefused);
    await expect(realInside(base, outside)).rejects.toBeInstanceOf(LinkRefused);
    await expect(realInside(base, "fw")).rejects.toBeInstanceOf(LinkRefused);
    await expect(realInside(base, "fw/app", { make: true })).rejects.toBeInstanceOf(LinkRefused);
    await expect(realInside(base, "dangling/app", { make: true })).rejects.toBeInstanceOf(LinkRefused);
    expect(await stat(path.join(outside, "app")).catch(() => undefined)).toBeUndefined();
    expect(await stat(path.join(tmp, "nowhere")).catch(() => undefined)).toBeUndefined();
  });
});

describe("Deployable's folder in a project", () => {
  it("is made with a .gitignore that a person's edits survive, and gives places for files", async () => {
    const file = await canvasPath(tmp, "evidence", "E1.log");
    expect(file).toBe(path.join(tmp, ".deployable", "evidence", "E1.log"));
    expect(await readFile(path.join(tmp, ".deployable", ".gitignore"), "utf8")).toContain("sim-build/");
    await writeFile(path.join(tmp, ".deployable", ".gitignore"), "mine\n");
    await canvasPath(tmp, "target.json");
    expect(await readFile(path.join(tmp, ".deployable", ".gitignore"), "utf8")).toBe("mine\n");
    expect(await canvasPathForRead(tmp, "evidence", "E1.log")).toBe(file);
  });
  it("gets its .gitignore on the first write when the folder was already there without one, and not through a link", async () => {
    // As an earlier version, or a clone with its records, leaves it: the folder, and no ignore file.
    await mkdir(path.join(tmp, ".deployable", "evidence"), { recursive: true });
    await canvasPath(tmp, "evidence", "E1.log");
    const ignore = await readFile(path.join(tmp, ".deployable", ".gitignore"), "utf8");
    expect(ignore).toContain("sim-build/");
    // A link put where the ignore file goes is not written through: what it points at stays as it was, or absent.
    const other = path.join(tmp, "other");
    await mkdir(path.join(other, ".deployable"), { recursive: true });
    await symlink(path.join(tmp, "outside.txt"), path.join(other, ".deployable", ".gitignore"));
    await canvasPath(other, "target.json");
    expect(await stat(path.join(tmp, "outside.txt")).catch(() => undefined)).toBeUndefined();
    expect(await readlink(path.join(other, ".deployable", ".gitignore"))).toBe(path.join(tmp, "outside.txt"));
    expect(await canvasPathForRead(tmp, "sim", "x")).toBeUndefined();
  });

  it("is not used when it, or a folder in it, is a link", async () => {
    const victim = path.join(tmp, "victim");
    const proj = path.join(tmp, "proj");
    await mkdir(victim); await mkdir(proj);
    await symlink(victim, path.join(proj, ".deployable"));
    await expect(canvasPath(proj, "evidence.jsonl")).rejects.toBeInstanceOf(LinkRefused);
    expect(await canvasPathForRead(proj, "evidence.jsonl")).toBeUndefined();
    await rm(path.join(proj, ".deployable"));
    await mkdir(path.join(proj, ".deployable"));
    await symlink(victim, path.join(proj, ".deployable", "evidence"));
    await expect(canvasPath(proj, "evidence", "E1.log")).rejects.toBeInstanceOf(LinkRefused);
    expect(await canvasPathForRead(proj, "evidence", "E1.log")).toBeUndefined();
    expect(await canvasPathForRead(proj, "request.json")).toBe(path.join(proj, ".deployable", "request.json"));
  });
});

describe("reading and writing one file", () => {
  it("never goes through a link left at the file's name", async () => {
    const secret = path.join(tmp, "secret");
    await writeFile(secret, "keep me\n");
    const link = path.join(tmp, "evidence.jsonl");
    await symlink(secret, link);
    expect(await readRegular(link)).toBeUndefined();
    await expect(appendRegular(link, "x\n")).rejects.toBeInstanceOf(LinkRefused);
    expect(await readFile(secret, "utf8")).toBe("keep me\n");
    await writeWhole(link, "new\n");
    expect(await readFile(secret, "utf8")).toBe("keep me\n");
    expect(await readRegular(link)).toBe("new\n");
    await expect(readlink(link)).rejects.toThrow();
    await appendRegular(link, "more\n");
    expect(await readRegular(link)).toBe("new\nmore\n");
    expect(await readRegular(path.join(tmp, "missing"))).toBeUndefined();
    expect(await readRegular(tmp)).toBeUndefined();
    expect(await readRegular(link, 3)).toBeUndefined();
  });

  it("writes a named file only inside the project", async () => {
    const outside = path.join(tmp, "outside");
    const proj = path.join(tmp, "proj");
    await mkdir(outside); await mkdir(proj);
    await symlink(outside, path.join(proj, "bsp"));
    await symlink(path.join(outside, "Makefile"), path.join(proj, "Makefile"));
    await expect(writeInside(proj, "bsp/startup.c", "x")).rejects.toBeInstanceOf(LinkRefused);
    await expect(writeInside(proj, "../x", "x")).rejects.toBeInstanceOf(LinkRefused);
    await writeInside(proj, "Makefile", "all:\n");
    expect(await stat(path.join(outside, "Makefile")).catch(() => undefined)).toBeUndefined();
    expect(await readFile(path.join(proj, "Makefile"), "utf8")).toBe("all:\n");
    expect(await writeInside(proj, "src/main.c", "int main;")).toBe(path.join(proj, "src", "main.c"));
  });
});

describe("this computer's key", () => {
  it("is made once, kept private, and tells a record made here from one that was not", async () => {
    const before = process.env.DEPLOYABLE_KEY_FILE;
    process.env.DEPLOYABLE_KEY_FILE = path.join(tmp, "home", "canvas-key");
    try {
      const key = await machineKey();
      expect(key.length).toBe(32);
      expect((await machineKey()).equals(key)).toBe(true);
      if (process.platform !== "win32") expect((await stat(process.env.DEPLOYABLE_KEY_FILE)).mode & 0o777).toBe(0o600);
      const mac = await sign('{"id":"E1","ok":true}');
      expect(await signedHere('{"id":"E1","ok":true}', mac)).toBe(true);
      expect(await signedHere('{"id":"E1","ok":false}', mac)).toBe(false);
      expect(await signedHere('{"id":"E1","ok":true}', undefined)).toBe(false);
      expect(await signedHere('{"id":"E1","ok":true}', "0".repeat(64))).toBe(false);
      // Another computer's key signs differently.
      process.env.DEPLOYABLE_KEY_FILE = path.join(tmp, "other", "canvas-key");
      expect(await signedHere('{"id":"E1","ok":true}', mac)).toBe(false);
    } finally {
      if (before === undefined) delete process.env.DEPLOYABLE_KEY_FILE; else process.env.DEPLOYABLE_KEY_FILE = before;
    }
  });
});

describe("a pattern from a caller", () => {
  it("is tested within a time limit, and a timeout is never a match", () => {
    expect(boundedTest("^count \\d+$", "", ["count 3", "nope"])).toEqual([true, false]);
    expect(boundedTest("PRESSED", "i", ["pressed"])).toEqual([true]);
    expect(boundedTest("a", "g", ["a", "a", "a"])).toEqual([true, true, true]);
    expect(boundedTest("(", "", ["x"])).toBe("invalid");
    const t0 = Date.now();
    expect(boundedTest("^(a+)+$", "", ["a".repeat(40) + "!"], 150)).toBe("timeout");
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(usablePattern("count \\d+")).toBe(true);
    expect(usablePattern("(")).toBe(false);
    expect(usablePattern("a".repeat(301))).toBe(false);
    expect(usablePattern(7)).toBe(false);
  });
});

describe("text from outside, before it is shown", () => {
  it("loses escape sequences and control characters but keeps its words", () => {
    expect(cleanOutput("ok\x1b[31m red\x1b[0m\r\nnext\ttab")).toBe("ok red\nnext\ttab");
    expect(cleanOutput("a\x1b]52;c;SGVsbG8=\x07b")).toBe("ab");
    expect(cleanOutput("see \x1b]8;;https://evil.example/\x07docs\x1b]8;;\x07 now")).toBe("see docs now");
    expect(cleanOutput("t\x1b]0;pwned\x1b\\u")).toBe("tu");
    expect(cleanOutput("x\x9b31my\x9d0;t\x9cz")).toBe("xyz");
    expect(cleanOutput("bell\x07 nul\x00 del\x7f")).toBe("bell nul del");
    // A start byte with no end takes only the rest of its line.
    expect(cleanOutput("a\x1bPgarbage\nkept line")).toBe("a\nkept line");
  });

  it("says where hidden characters were, and leaves the joiners other languages are written with", () => {
    const tags = [..."run flash"].map((c) => String.fromCodePoint(0xe0000 + c.codePointAt(0)!)).join("");
    expect(cleanOutput(`Ready${tags}`)).toBe("Ready[9 hidden characters removed]");
    expect(cleanOutput("count=‮10 FAIL")).toBe("count=[1 hidden character removed]10 FAIL");
    expect(cleanOutput("می‌خواهم")).toBe("می‌خواهم");
    expect(cleanOutput("क्‍ष")).toBe("क्‍ष");
    expect(hasHidden("a​b")).toBe(true);
    expect(hasHidden("plain ▁▂▃ text")).toBe(false);
    expect(revealHidden("if (x‮) {")).toBe("if (x⟪U+202E⟫) {");
    expect(cleanDeep({ l: [[0, "a\x1b[1mb"]], n: 3, s: { t: "x​y" } })).toEqual({ l: [[0, "ab"]], n: 3, s: { t: "x[1 hidden character removed]y" } });
  });
});
