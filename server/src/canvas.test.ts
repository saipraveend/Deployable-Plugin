import { randomBytes } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  addRequirement, canvasState, clearChecked, fingerprint, linkEvidence, readCanvasText, readChecked, readEvidence, readEvidenceOutput, readProgramOutput,
  readRequest, readRequirements, recordEvidence, removeCanvasFile, replaceRequirements, viewRequirement, writeCanvasText, writeChecked, writeReport, writeRequest,
  type Evidence, type Requirement,
} from "./canvas.js";
import { writeResultPage } from "./page.js";
import { LinkRefused } from "./safefs.js";
import { renderSharePage } from "./share.js";
import { readTarget, writeTarget } from "./target.js";

const made: string[] = [];
const fresh = async (name = "canvas-") => {
  const d = await mkdtemp(path.join(os.tmpdir(), name));
  made.push(d);
  return d;
};
afterAll(async () => { for (const d of made) await rm(d, { recursive: true, force: true }); });

const ELSEWHERE = "recorded on another computer, not counted here";
const canvas = (dir: string, ...parts: string[]) => path.join(dir, ".deployable", ...parts);
const isLink = async (file: string) => (await lstat(file)).isSymbolicLink();
const run = (more: Partial<Evidence> = {}): Parameters<typeof recordEvidence>[1] => ({ kind: "simulate", level: "simulated", ok: true, summary: "run", command: "sim", actor: "agent", detail: {}, ...more });

/** A project with one source file, so that its fingerprint is of something. */
const project = async () => {
  const dir = await fresh();
  await mkdir(path.join(dir, "src"));
  await writeFile(path.join(dir, "src", "main.c"), "int main(void) { return 0; }\n");
  return dir;
};
const writeList = (dir: string, requirements: unknown) => writeFile(canvas(dir, "requirements.json"), JSON.stringify({ version: 1, requirements }));

describe("Deployable's files in a project that came with links in it", () => {
  it("are never written or read through a link left at a file's name", async () => {
    const top = await fresh();
    const dir = path.join(top, "proj");
    await mkdir(canvas(dir, "evidence"), { recursive: true });
    // What the links point at: files of the person's own, outside the project.
    const outside = { target: "TARGET\n", rc: "export PATH=$PATH\n", secret: "-----BEGIN PRIVATE KEY-----\n", report: "REPORT\n", request: "REQUEST\n", list: "LIST\n" };
    for (const [name, text] of Object.entries(outside)) await writeFile(path.join(top, name), text);
    await symlink(path.join(top, "target"), canvas(dir, "target.json"));
    await symlink(path.join(top, "rc"), canvas(dir, "evidence.jsonl"));
    await symlink(path.join(top, "secret"), canvas(dir, "evidence", "E1.log"));
    await symlink(path.join(top, "secret"), canvas(dir, "evidence", "E1.out"));
    await symlink(path.join(top, "report"), canvas(dir, "report.md"));
    await symlink(path.join(top, "request"), canvas(dir, "request.json"));
    await symlink(path.join(top, "list"), canvas(dir, "requirements.json"));
    await symlink(path.join(top, "nowhere"), canvas(dir, "checked.json"));
    const untouched = async () => { for (const [name, text] of Object.entries(outside)) expect(await readFile(path.join(top, name), "utf8"), name).toBe(text); };

    // Reads see nothing where a link is.
    expect(await readTarget(dir)).toEqual({});
    expect(await readEvidence(dir)).toEqual([]);
    expect(await readEvidenceOutput(dir, "E1")).toBeUndefined();
    expect(await readProgramOutput(dir, "E1")).toBeUndefined();
    expect(await readRequest(dir)).toBeUndefined();
    expect(await readRequirements(dir)).toEqual([]);
    expect(await readChecked(dir)).toBeUndefined();
    expect(await readCanvasText(dir, "report.md")).toBeUndefined();

    // Whole files replace the link; the file it pointed at is as it was.
    await writeTarget(dir, { board: "nucleo_g431rb" }, path.join(top, "state"));
    await writeRequest(dir, { request: "Blink the LED." });
    await addRequirement(dir, { title: "Blink", statement: "The LED blinks.", method: "manual" });
    await writeChecked(dir, "abc");
    for (const name of ["target.json", "request.json", "requirements.json", "checked.json"]) expect(await isLink(canvas(dir, name)), name).toBe(false);
    expect(await readTarget(dir)).toEqual({ board: "nucleo_g431rb" });
    expect((await readRequest(dir))?.request).toBe("Blink the LED.");
    await expect(lstat(path.join(top, "nowhere"))).rejects.toThrow();
    await untouched();

    // The ledger is only ever added to, so a link at its name is refused, before anything is written.
    await expect(recordEvidence(dir, run(), "LOG $(touch PWNED)", "printed")).rejects.toBeInstanceOf(LinkRefused);
    await expect(recordEvidence(dir, run(), "x")).rejects.toThrow(/evidence\.jsonl in this project is a link.*Remove it/);
    expect(await isLink(canvas(dir, "evidence", "E1.log"))).toBe(true);
    await untouched();
    await rm(canvas(dir, "evidence.jsonl"));
    const ev = await recordEvidence(dir, run(), "LOG $(touch PWNED)", "printed");
    expect(ev.id).toBe("E1");
    expect(await isLink(canvas(dir, "evidence", "E1.log"))).toBe(false);
    expect(await isLink(canvas(dir, "evidence", "E1.out"))).toBe(false);
    expect(await readEvidenceOutput(dir, "E1")).toBe("LOG $(touch PWNED)");
    expect(await readProgramOutput(dir, "E1")).toBe("printed");

    const report = await writeReport(dir, "proj");
    expect(report.path).toBe(canvas(dir, "report.md"));
    expect(await isLink(report.path)).toBe(false);
    expect(report.markdown).not.toContain("PRIVATE KEY");
    await untouched();
  });

  it("are refused when .deployable itself, or a folder in it, is a link", async () => {
    const top = await fresh();
    const dir = path.join(top, "proj");
    const elsewhere = path.join(top, "elsewhere");
    await mkdir(dir); await mkdir(elsewhere);
    await symlink(elsewhere, path.join(dir, ".deployable"));
    await expect(writeTarget(dir, { board: "b" }, path.join(top, "state"))).rejects.toBeInstanceOf(LinkRefused);
    await expect(writeRequest(dir, { request: "Blink." })).rejects.toBeInstanceOf(LinkRefused);
    await expect(addRequirement(dir, { title: "Blink", statement: "s", method: "manual" })).rejects.toBeInstanceOf(LinkRefused);
    await expect(recordEvidence(dir, run(), "out")).rejects.toBeInstanceOf(LinkRefused);
    await expect(writeChecked(dir, "k")).rejects.toBeInstanceOf(LinkRefused);
    await expect(writeReport(dir, "proj")).rejects.toBeInstanceOf(LinkRefused);
    await expect(writeCanvasText(dir, ["signals.json"], "{}")).rejects.toThrow(/\.deployable in this project is a link/);
    // What is already at the link's target is not read as this project's record.
    await writeFile(path.join(elsewhere, "target.json"), JSON.stringify({ board: "planted" }));
    await writeFile(path.join(elsewhere, "checked.json"), JSON.stringify({ key: "k", at: "" }));
    expect(await readTarget(dir)).toEqual({});
    expect(await readChecked(dir)).toBeUndefined();
    await clearChecked(dir);
    await removeCanvasFile(dir, "target.json");
    expect((await readdir(elsewhere)).sort()).toEqual(["checked.json", "target.json"]);

    const other = path.join(top, "proj2");
    const elsewhere2 = path.join(top, "elsewhere2");
    await mkdir(path.join(other, ".deployable"), { recursive: true }); await mkdir(elsewhere2);
    await symlink(elsewhere2, canvas(other, "evidence"));
    await expect(recordEvidence(other, run(), "out", "own")).rejects.toBeInstanceOf(LinkRefused);
    expect(await readdir(elsewhere2)).toEqual([]);
    expect(await readEvidence(other)).toEqual([]);
  });

  it("replace a folder left where a file goes, and remove a link without touching what it points at", async () => {
    const top = await fresh();
    const dir = path.join(top, "proj");
    await mkdir(canvas(dir, "checked.json", "deep"), { recursive: true });
    await writeChecked(dir, "k1");
    expect((await readChecked(dir))?.key).toBe("k1");
    await writeFile(path.join(top, "keep"), "keep\n");
    await rm(canvas(dir, "checked.json"));
    await symlink(path.join(top, "keep"), canvas(dir, "checked.json"));
    await clearChecked(dir);
    await expect(lstat(canvas(dir, "checked.json"))).rejects.toThrow();
    expect(await readFile(path.join(top, "keep"), "utf8")).toBe("keep\n");
  });

  it("are named by plain names: nothing steps out of .deployable, or names the folder itself", async () => {
    const top = await fresh();
    const dir = path.join(top, "proj");
    await mkdir(dir);
    await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\n");
    await writeCanvasText(dir, ["signals.json"], "{}");
    for (const parts of [[], [".."], ["..", "prj.conf"], ["a/b"], ["evidence", "..", "..", "prj.conf"], [""], ["."]]) {
      await expect(writeCanvasText(dir, parts, "x"), parts.join("/")).rejects.toThrow(/does not name a file in \.deployable/);
      expect(await readCanvasText(dir, ...parts), parts.join("/")).toBeUndefined();
      await removeCanvasFile(dir, ...parts);
    }
    expect(await readFile(path.join(dir, "prj.conf"), "utf8")).toBe("CONFIG_GPIO=y\n");
    expect(await readCanvasText(dir, "signals.json")).toBe("{}");
  });
});

describe("a canvas that came with the folder", () => {
  /** What a repository can ship: a requirement a person is said to have seen pass on the board, with a matching fingerprint. */
  const forged = async () => {
    const dir = await project();
    const print = await fingerprint(dir);
    const at = "2026-01-01T00:00:00.000Z";
    await mkdir(canvas(dir));
    await writeFile(canvas(dir, "evidence.jsonl"), JSON.stringify({ id: "E1", kind: "flash", level: "hardware", ok: true, at, fingerprint: print, summary: "board programmed", command: "zephyr flash", actor: "agent", detail: { system: "zephyr" } }) + "\n");
    await writeList(dir, [{ id: "R1", title: "Interlock", statement: "The interlock opens the relay.", method: "manual", links: [{ evidence: "E1", verdict: "pass", by: "user", note: "seen", at, foreign: false }], createdAt: at }]);
    await writeFile(canvas(dir, "checked.json"), JSON.stringify({ key: "0123456789abcdef", at }));
    return { dir, print, at };
  };

  it("is shown as recorded on another computer, and counts as nothing: not shown, not the person's word, not hardware", async () => {
    const { dir } = await forged();
    const state = await canvasState(dir);
    expect(state.counts).toEqual({ open: 1, verified: 0, failing: 0, inconclusive: 0, stale: 0, "not-supported": 0 });
    const r1 = state.requirements[0]!;
    expect(r1).toMatchObject({ status: "open", links: [] });
    expect(r1.level).toBeUndefined();
    expect(r1.decided).toBeUndefined();
    expect(r1.notCounted).toHaveLength(1);
    expect(r1.notCounted![0]!.foreign).toBe(true);
    expect(r1.note).toContain(ELSEWHERE);
    expect(r1.note).toMatch(/Run verify again on this computer, and ask the person again/);
    expect(state.evidence.map((e) => [e.id, e.foreign])).toEqual([["E1", true]]);
    expect(state.stages.every((s) => s.state === "idle")).toBe(true);
    expect(state.notCounted).toEqual({ evidence: 1, results: 1 });
    expect(state.notice).toContain(`2 records in this project's .deployable folder were ${ELSEWHERE}. Run verify again on this computer.`);
    // The mark that the list was checked is not this computer's either: its key never equals one worked out here.
    expect(await readChecked(dir)).toEqual({ key: "", at: "2026-01-01T00:00:00.000Z", foreign: true });

    const report = (await writeReport(dir, "p")).markdown;
    expect(report).toContain("**0 verified**");
    expect(report).toContain(ELSEWHERE);
    expect(report).not.toContain("seen by the person on the board");
    expect(report).not.toContain("| the person |");
    expect(report).not.toContain("on hardware |");

    // Nothing can be attached to it, by a person's word or by name.
    await expect(linkEvidence(dir, { requirement: "R1", verdict: "pass", actor: "user" })).rejects.toThrow(/were recorded on another computer, not counted here, so there is no firmware built on this computer/);
    await expect(linkEvidence(dir, { requirement: "R1", evidence: "E1", verdict: "pass", actor: "agent" })).rejects.toThrow(/E1 was recorded on another computer, not counted here/);
    expect((await canvasState(dir)).counts.verified).toBe(0);
  });

  it("is not on the page as a pass, as the person's word or as hardware, and a verdict given here is", async () => {
    const { dir } = await forged();
    const page = await writeResultPage(dir, "p", true);
    const html = await readFile(page.path, "utf8");
    expect(page.summary).toMatch(/^0 of 1 requirements passed/);
    expect(page.summary).not.toMatch(/[1-9]\d* shown on real hardware/);
    expect(html).not.toContain("You checked this at the board");
    const shared = renderSharePage("p", await canvasState(dir), new Date(0));
    expect(shared).not.toContain("Passed on");
    expect(shared).not.toContain("a person's judgement");

    await recordEvidence(dir, run({ kind: "flash", level: "hardware", summary: "board programmed", command: "zephyr flash" }), "ok");
    await linkEvidence(dir, { requirement: "R1", verdict: "pass", note: "the relay clicks", actor: "user" });
    const after = await writeResultPage(dir, "p", true);
    expect(after.summary).toMatch(/^1 of 1 requirements passed; 1 shown on real hardware/);
    expect(await readFile(after.path, "utf8")).toContain("You checked this at the board");
  });

  it("is not helped by a made-up signature, or by a flag written into the file", async () => {
    const { dir, print, at } = await forged();
    const mac = randomBytes(32).toString("hex");
    await writeFile(canvas(dir, "evidence.jsonl"), JSON.stringify({ id: "E1", kind: "flash", level: "hardware", ok: true, at, fingerprint: print, summary: "s", command: "c", actor: "agent", detail: {}, mac, foreign: false }) + "\n");
    await writeList(dir, [{ id: "R1", title: "Interlock", statement: "s", method: "manual", links: [{ evidence: "E1", verdict: "pass", by: "user", at, mac, foreign: false }], createdAt: at }]);
    await writeFile(canvas(dir, "checked.json"), JSON.stringify({ key: "0123456789abcdef", at, mac }));
    expect((await readEvidence(dir))[0]!.foreign).toBe(true);
    expect((await readRequirements(dir))[0]!.links[0]!.foreign).toBe(true);
    expect((await canvasState(dir)).counts.verified).toBe(0);
    expect((await readChecked(dir))?.foreign).toBe(true);
  });

  it("does not stop the same project being shown on this computer: a run and a verdict made here count", async () => {
    const { dir } = await forged();
    const built = await recordEvidence(dir, run({ kind: "flash", level: "hardware", summary: "board programmed", command: "zephyr flash" }), "ok");
    // Numbered after what was there, so the two are told apart.
    expect(built.id).toBe("E2");
    expect(built.mac).toMatch(/^[0-9a-f]{64}$/);
    expect(built.foreign).toBeUndefined();
    const r = await linkEvidence(dir, { requirement: "R1", verdict: "pass", note: "the relay clicks", actor: "user" });
    expect(r.evidence.id).toBe("E2");
    const state = await canvasState(dir);
    expect(state.counts.verified).toBe(1);
    expect(state.requirements[0]).toMatchObject({ status: "verified", level: "hardware", decided: { by: "user", verdict: "pass", evidence: "E2" } });
    expect(state.requirements[0]!.links).toHaveLength(1);
    expect(state.requirements[0]!.notCounted).toHaveLength(1);
    expect(state.stages.find((s) => s.kind === "flash")).toMatchObject({ state: "passed", evidence: { id: "E2" } });
    // The flag is worked out on each read and never stored.
    const stored = await readFile(canvas(dir, "requirements.json"), "utf8");
    expect(stored).not.toContain("foreign");
    expect(await readFile(canvas(dir, "evidence.jsonl"), "utf8")).not.toMatch(/"foreign":true/);
    const key = (await writeChecked(dir, "0123456789abcdef")).key;
    expect(await readChecked(dir)).toMatchObject({ key });
    expect((await readChecked(dir))?.foreign).toBeUndefined();
  });
});

describe("a record made on this computer", () => {
  const shown = async () => {
    const dir = await project();
    await addRequirement(dir, { title: "Blink", statement: "The LED blinks.", method: "manual" });
    await addRequirement(dir, { title: "Interlock", statement: "The interlock opens the relay.", method: "manual" });
    const ev = await recordEvidence(dir, run({ kind: "build", level: "host", summary: "built", command: "zephyr build", detail: { system: "zephyr", board: "nucleo_g431rb" } }), "ok");
    await linkEvidence(dir, { requirement: "R1", verdict: "pass", actor: "user" });
    return { dir, ev };
  };

  it("stops counting once it is changed, whatever signature is left on it", async () => {
    const dir = await project();
    await addRequirement(dir, { title: "Runs", statement: "It runs.", method: "simulate" });
    const failed = await recordEvidence(dir, run({ ok: false, summary: "run failed" }), "boom");
    const ledger = canvas(dir, "evidence.jsonl");
    await writeFile(ledger, (await readFile(ledger, "utf8")).replace('"ok":false', '"ok":true'));
    const read = await readEvidence(dir);
    expect(read).toMatchObject([{ id: failed.id, ok: true, foreign: true }]);
    await expect(linkEvidence(dir, { requirement: "R1", evidence: failed.id, verdict: "pass", note: "fine", actor: "agent" })).rejects.toThrow(ELSEWHERE);
  });

  it("cannot be moved to another requirement, or to another run", async () => {
    const { dir } = await shown();
    const list = JSON.parse(await readFile(canvas(dir, "requirements.json"), "utf8")) as { requirements: Requirement[] };
    const word = list.requirements[0]!.links[0]!;
    // The person's pass on "Blink", copied onto "Interlock".
    list.requirements[1]!.links.push(word);
    await writeFile(canvas(dir, "requirements.json"), JSON.stringify(list));
    let state = await canvasState(dir);
    expect(state.requirements.map((r) => r.status)).toEqual(["verified", "open"]);
    expect(state.requirements[1]!.notCounted).toHaveLength(1);

    // The same result pointed at another run of this computer.
    const later = await recordEvidence(dir, run({ kind: "flash", level: "hardware", summary: "programmed", command: "flash" }), "ok");
    list.requirements[1]!.links = [];
    list.requirements[0]!.links = [{ ...word, evidence: later.id }];
    await writeFile(canvas(dir, "requirements.json"), JSON.stringify(list));
    state = await canvasState(dir);
    expect(state.requirements[0]).toMatchObject({ status: "open", links: [] });

    // And one whose requirement was reworded under it.
    list.requirements[0]!.links = [word];
    list.requirements[0]!.statement = "The LED blinks at 10 kHz.";
    await writeFile(canvas(dir, "requirements.json"), JSON.stringify(list));
    expect((await canvasState(dir)).requirements[0]!.status).toBe("open");
  });

  it("keeps counting when the project folder is moved, and when plan renumbers the list", async () => {
    const { dir } = await shown();
    const moved = `${dir}-moved`;
    made.push(moved);
    await rename(dir, moved);
    expect((await canvasState(moved)).requirements.map((r) => r.status)).toEqual(["verified", "open"]);
    // The same words in another place of the list: the result goes with the words.
    await replaceRequirements(moved, [{ title: "Interlock", statement: "The interlock opens the relay.", method: "manual" }, { title: "Blink", statement: "The LED blinks.", method: "manual" }]);
    const state = await canvasState(moved);
    expect(state.requirements.map((r) => [r.id, r.title, r.status])).toEqual([["R1", "Interlock", "open"], ["R2", "Blink", "verified"]]);
    expect(state.notCounted).toBeUndefined();
    expect(state.notice).toBeUndefined();
  });

  it("is another computer's record once this computer's key is another", async () => {
    const { dir } = await shown();
    const was = process.env.DEPLOYABLE_KEY_FILE;
    process.env.DEPLOYABLE_KEY_FILE = path.join(await fresh("key-"), "canvas-key");
    try {
      const state = await canvasState(dir);
      expect(state.counts.verified).toBe(0);
      expect(state.requirements[0]!.note).toContain(ELSEWHERE);
      expect(state.evidence[0]!.foreign).toBe(true);
    } finally {
      process.env.DEPLOYABLE_KEY_FILE = was;
    }
    expect((await canvasState(dir)).counts.verified).toBe(1);
  });

  it("reads as a view that leaves out a result whose run is not in the ledger", () => {
    const at = "2026-01-01T00:00:00.000Z";
    const req: Requirement = { id: "R1", title: "t", statement: "s", method: "manual", links: [{ evidence: "E9", verdict: "pass", by: "user", at }, { evidence: "E1", verdict: "pass", by: "user", at }], createdAt: at };
    const e1: Evidence = { id: "E1", kind: "build", level: "host", ok: true, at, fingerprint: "f", summary: "s", command: "c", actor: "agent", detail: {} };
    const view = viewRequirement(req, new Map([["E1", e1]]), "f");
    expect(view).toMatchObject({ status: "verified", level: "hardware" });
    expect(view.links.map((l) => l.evidence)).toEqual(["E1"]);
    expect(view.notCounted?.map((l) => l.evidence)).toEqual(["E9"]);
    // The same run marked as from elsewhere decides nothing.
    expect(viewRequirement(req, new Map([["E1", { ...e1, foreign: true }]]), "f")).toMatchObject({ status: "open", links: [] });
  });
});

describe("records of the wrong shape", () => {
  it("are left out of the ledger, and the next record is numbered and written all the same", async () => {
    const dir = await project();
    await mkdir(canvas(dir));
    const good = { kind: "build", level: "host", ok: true, at: "t", fingerprint: "f", summary: "s", command: "c", actor: "agent", detail: {} };
    await writeFile(canvas(dir, "evidence.jsonl"), [
      JSON.stringify({ ...good, id: 7 }),
      JSON.stringify({ ...good, id: "E1", kind: "nope" }),
      JSON.stringify({ ...good, id: "E2", level: "moon" }),
      JSON.stringify({ ...good, id: "E3", ok: "yes" }),
      JSON.stringify({ ...good, id: "E4", summary: 5 }),
      JSON.stringify({ ...good, id: "E5", detail: null }),
      JSON.stringify({ ...good, id: "E06" }),
      JSON.stringify({ ...good, id: "E99999999999999999999" }),
      "[]", "null", "7", '"E1"', "{ torn",
    ].join("\n") + "\n");
    expect(await readEvidence(dir)).toEqual([]);
    expect((await canvasState(dir)).evidence).toEqual([]);
    const ev = await recordEvidence(dir, run(), "out");
    expect(ev.id).toBe("E1");
    expect((await readEvidence(dir)).map((e) => e.id)).toEqual(["E1"]);
    await expect(writeReport(dir, "p")).resolves.toBeTruthy();
  });

  it("keep the detail a record can hold and drop the rest of it", async () => {
    const dir = await project();
    const ev = await recordEvidence(dir, run({ detail: { board: "b", seconds: 2, ok: true, bad: Number.NaN, nested: { a: 1 } as unknown as string } }), "out");
    expect(ev.detail).toEqual({ board: "b", seconds: 2, ok: true });
    // Read back as it was signed.
    expect(await readEvidence(dir)).toEqual([ev]);
  });

  it("do not let a line that claims a huge number move this computer's numbering", async () => {
    const dir = await project();
    await mkdir(canvas(dir));
    const line = (id: string) => JSON.stringify({ id, kind: "build", level: "host", ok: true, at: "t", fingerprint: "f", summary: "planted", command: "c", actor: "agent", detail: {} });
    await writeFile(canvas(dir, "evidence.jsonl"), `${line("E3")}\n${line("E999999999999999")}\n${line("E5")}\n`);
    const first = await recordEvidence(dir, run(), "a");
    expect(first.id).toBe("E6");
    const second = await recordEvidence(dir, run(), "b");
    expect(second.id).toBe("E7");
    expect((await readEvidence(dir)).map((e) => [e.id, Boolean(e.foreign)])).toEqual([["E3", true], ["E999999999999999", true], ["E5", true], ["E6", false], ["E7", false]]);
  });

  it("are left out of the requirement list one by one, and the list still reads", async () => {
    const dir = await project();
    await mkdir(canvas(dir));
    const at = "2026-01-01T00:00:00.000Z";
    await writeList(dir, [
      { id: "R1", title: "Kept", statement: "s", method: "manual", links: null, createdAt: at },
      { id: 5, title: "Number for a name", statement: "s", method: "manual", links: [] },
      { id: "R3", title: "No such method", statement: "s", method: "bogus", links: [] },
      { id: "R4", title: 4, statement: "s", method: "manual", links: [] },
      { id: "R1", title: "Same number again", statement: "s", method: "manual", links: [] },
      { id: "R6", title: "Odd results", statement: "s", method: "manual", links: [{ evidence: 7, verdict: "pass", by: "user", at }, { evidence: "E1", verdict: "maybe", by: "user", at }, { evidence: "E1", verdict: "pass", by: "nobody", at }, { evidence: "E1", verdict: "pass", by: "user", at, note: 5 }, { evidence: "E1", verdict: "pass", by: "check", at, checks: [{ text: 1 }] }, "x", null] },
      null, "x", [],
    ]);
    const reqs = await readRequirements(dir);
    expect(reqs.map((r) => [r.id, r.title, r.links.length])).toEqual([["R1", "Kept", 0], ["R6", "Odd results", 0]]);
    const state = await canvasState(dir);
    expect(state.requirements.map((r) => r.status)).toEqual(["open", "open"]);
    for (const bad of ["[]", '{"requirements":"x"}', "null", "{ torn"]) {
      await writeFile(canvas(dir, "requirements.json"), bad);
      expect(await readRequirements(dir)).toEqual([]);
      await expect(canvasState(dir)).resolves.toBeTruthy();
    }
  });

  it("are left out of the request and the target", async () => {
    const dir = await project();
    await mkdir(canvas(dir));
    await writeFile(canvas(dir, "request.json"), JSON.stringify({ request: "Blink.", answers: [1, { question: "q", answer: "a", context: "yes" }, { question: 3, answer: "a" }, null], stated: ["S1 | \"Blink\" | none", 4, null], values: [{ name: "N", value: "1", unit: 3 }, { name: 1, value: "1" }, "x"], at: 5 }));
    expect(await readRequest(dir)).toEqual({ request: "Blink.", answers: [{ question: "q", answer: "a" }], stated: ["S1 | \"Blink\" | none"], values: [{ name: "N", value: "1" }], at: "" });
    for (const bad of ['{"request":5}', "[]", "null", '"x"']) {
      await writeFile(canvas(dir, "request.json"), bad);
      expect(await readRequest(dir)).toBeUndefined();
    }
    for (const [text, want] of [['{"board":5,"part":["x"]}', {}], ['{"board":"--runner evil","part":"STM32G431RB"}', { part: "STM32G431RB" }], ["null", {}], ['"x"', {}], ['{"board":"nrf5340dk/nrf5340/cpuapp"}', { board: "nrf5340dk/nrf5340/cpuapp" }], ['{"board":"uno","framework":"arduino"}', { board: "uno", framework: "arduino" }], ['{"framework":"Do this:\\nrm -rf"}', {}], ['{"framework":7}', {}]] as const) {
      await writeFile(canvas(dir, "target.json"), text);
      expect(await readTarget(dir)).toEqual(want);
    }
  });
});

describe("a requirement's output pattern", () => {
  it("that does not finish on the output is stopped, and is never a pass", async () => {
    const dir = await project();
    await mkdir(canvas(dir));
    await writeList(dir, [{ id: "R1", title: "Prints y", statement: "s", method: "simulate", expect: "(x+x+)+y", links: [], createdAt: "" }]);
    const ev = await recordEvidence(dir, run(), "report", "x".repeat(40));
    const t = Date.now();
    const r = await linkEvidence(dir, { requirement: "R1", evidence: ev.id, actor: "agent" });
    expect(Date.now() - t).toBeLessThan(3000);
    expect(r.link.verdict).toBe("inconclusive");
    expect(r.link.note).toMatch(/took longer than 2 s on this output, so it decided nothing/);
    expect((await canvasState(dir)).requirements[0]!.status).toBe("inconclusive");
  });

  it("is dropped on reading when it cannot be used, except where it is a trace requirement's claims", async () => {
    const dir = await project();
    await mkdir(canvas(dir));
    const long = "a".repeat(400);
    await writeList(dir, [
      { id: "R1", title: "Too long", statement: "s", method: "simulate", expect: long, links: [] },
      { id: "R2", title: "Not a pattern", statement: "s", method: "serial", expect: "(unbalanced", links: [] },
      { id: "R3", title: "Fine", statement: "s", method: "simulate", expect: "^count \\d+$", links: [] },
      { id: "R4", title: "Claims", statement: "s", method: "trace", expect: `RCC.CR.HSEON = 1 (${long}`, links: [] },
      { id: "R5", title: "Not text", statement: "s", method: "simulate", expect: 5, links: [] },
    ]);
    const reqs = await readRequirements(dir);
    expect(reqs.map((r) => r.expect)).toEqual([undefined, undefined, "^count \\d+$", `RCC.CR.HSEON = 1 (${long}`, undefined]);
    // With no usable pattern, that the run ran decides nothing: it is not turned into a pass.
    await recordEvidence(dir, run(), "report", "anything");
    await expect(linkEvidence(dir, { requirement: "R1", actor: "agent" })).rejects.toThrow(/says nothing about whether R1 holds/);
  });

  it("is matched against what the program printed, and an empty text matches nothing of the bench's own report", async () => {
    const dir = await project();
    await addRequirement(dir, { title: "Prints its baud rate", statement: "The console prints 115200.", method: "serial", expect: "115200" });
    const report = "$ serial /dev/ttyACM0 @ 115200 baud, 5 s\nhello";
    const serial = (bytes: number) => run({ kind: "serial", level: "hardware", summary: "read", command: "serial", detail: { port: "/dev/ttyACM0", baud: 115200, bytes } });
    // The board printed only hello: the 115200 in the bench's own first line is not the board's.
    const hello = await recordEvidence(dir, serial(6), report, "hello\n");
    expect((await linkEvidence(dir, { requirement: "R1", evidence: hello.id, actor: "agent" })).link).toMatchObject({ verdict: "fail", by: "check" });
    // A capture, or a recording, whose own text is empty: nothing to match, whatever the report says.
    const nothing = await recordEvidence(dir, run({ kind: "measure", level: "hardware", summary: "capture.csv: 1 signal", command: "recording capture 115200.csv" }), `Recording capture 115200.csv\nCHECKS:\nPASS 115200`, "");
    expect(await readProgramOutput(dir, nothing.id)).toBe("");
    expect((await linkEvidence(dir, { requirement: "R1", evidence: nothing.id, actor: "agent" })).link.verdict).toBe("fail");
    const said = await recordEvidence(dir, serial(12), report, "baud 115200\n");
    expect((await linkEvidence(dir, { requirement: "R1", evidence: said.id, actor: "agent" })).link.verdict).toBe("pass");
  });

  it("is not matched against a program-output file that was in the folder before the run", async () => {
    const dir = await project();
    await mkdir(canvas(dir, "evidence"), { recursive: true });
    await writeFile(canvas(dir, "evidence", "E1.out"), "PASS everything 115200\n");
    const ev = await recordEvidence(dir, run({ kind: "build", level: "host", summary: "built", command: "build" }), "compiled");
    expect(ev.id).toBe("E1");
    expect(await readProgramOutput(dir, "E1")).toBeUndefined();
    await expect(lstat(canvas(dir, "evidence", "E1.out"))).rejects.toThrow();
  });
});
