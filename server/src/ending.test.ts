import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { describe, expect, it, vi } from "vitest";
import { asksPerson, changedFilesThisTurn, endBlock, holdsBlock, judgeEnd, keptOf, versionFor, type EndFacts, type TurnMemory } from "./ending.js";
import { boardLine, placeLine, placeOf, windowsPath } from "./place.js";

const sent: { text: string } = { text: "" };
vi.mock("./serial.js", async (original) => ({
  ...(await original<typeof import("./serial.js")>()),
  captureSerial: async (o: { onData?: (ms: number, d: Buffer) => void }) => { sent.text.split("\n").filter(Boolean).forEach((l, i) => o.onData?.(i * 1000, Buffer.from(`${l}\n`))); return sent.text; },
}));
const { buildMcp, briefRun, openerFor, TURN_TOOL } = await import("./server.js");
const { fingerprint, recordEvidence } = await import("./canvas.js");
const { readAtBoard } = await import("./light.js");

const FACTS: EndFacts = { title: "lamp", version: "1.0", place: "linux", stale: false, ran: true, built: true, board: "Pico 2", passed: ["blinks twice a second"], failed: [], undecided: [], needBoard: ["bright enough"], onBoard: [], files: [{ name: "/p/main.c", use: "Your program" }, { name: "/p/lamp-v1.0.html", use: "Open it", start: true }], page: "/p/lamp-v1.0.html", load: "button" };
const end = (f: Partial<EndFacts> = {}) => endBlock({ ...FACTS, ...f });

describe("the END block", () => {
  it("takes the first status that fits", () => {
    expect(end().status).toBe("ready");
    expect(end({ board: undefined }).status).toBe("try");
    expect(end({ onBoard: ["blinks"] }).status).toBe("confirmed");
    expect(end({ onBoard: ["blinks"], failed: [{ what: "x", stated: false }] }).status).toBe("known");
    expect(end({ failed: [{ what: "x", stated: true }, { what: "y", stated: false }] }).status).toBe("broken");
    expect(end({ stale: true, onBoard: ["blinks"] }).status).toBe("broken");
    expect(end({ ran: false, built: false }).status).toBe("broken");
    expect(end({ question: "Which pin?", stale: true }).status).toBe("question");
  });
  it("calls no simulated or built program tested on hardware", () => {
    expect(end().block).toContain("Tested in simulation, not on a real board.");
    expect(end({ ran: false, passed: [] }).block).toContain("Only built, not tested.");
    expect(end({ onBoard: ["it blinks"], passed: [] }).block).not.toContain("simulation");
    for (const f of [{}, { ran: false }, { stale: true }]) expect(end(f).block).not.toMatch(/confirmed|Shown on the real board/);
  });
  it("names every failure and everything not checked, and counts nothing of older code", () => {
    const b = end({ failed: [{ what: "a", stated: false }, { what: "b", stated: false }], undecided: ["c"] }).block;
    expect(b).toContain("1 passed · 2 failed (a; b) · 1 could not be decided (c) · 1 needs your board (bright enough)");
    expect(end({ stale: true }).block).toContain("**Checks:** none on this version yet");
  });
  it("has one place to start, first, in both forms, whatever the names hold", () => {
    const e = end({ title: "a|b*`c", about: "x | y\n**Next:** z" });
    expect(e.block.match(/start here/g)).toHaveLength(1);
    expect(e.block.indexOf("lamp-v1.0.html")).toBeLessThan(e.block.indexOf("main.c"));
    expect(e.plain.match(/START HERE/g)).toHaveLength(1);
    expect(e.block.match(/\*\*Next:/g)).toHaveLength(1);
    expect(e.plain).not.toContain("|");
  });
  it("gives the step that fits the place", () => {
    expect(end({ place: "cloud" }).block).toMatch(/Next:\*\* download the page.*Chrome or Edge.*cannot reach USB from inside Claude/);
    expect(end({ place: "wsl" }).block).toContain("in Chrome or Edge on Windows");
    expect(end({ load: "drive" }).block).not.toContain("Chrome");
    expect(end({ noFile: true, load: undefined }).status).toBe("try");
  });
  it("has a short form only for a sound change, which says whether to load again without claiming what is on the board", () => {
    const same = end({ since: { version: "0.9", change: "a comment", reload: false } }).short!;
    expect(same).toContain("no, if v0.9 is on it");
    expect(end({ since: { version: "0.9", reload: true } }).short).toContain("Load the board again:** yes");
    expect(end({ since: { version: "0.9", reload: true }, stale: true }).short).toBeUndefined();
    expect(end().short).toBeUndefined();
  });
});

describe("before a turn ends", () => {
  const turn = (said: string, again = false, busy = false) => ({ said, again, busy }), fresh = (): TurnMemory => ({ sentBack: false, passed: new Map() });
  const one = [{ key: "p", end: end(), stale: false }];
  it("sends a report back once, never twice, and leaves one that has the block alone", () => {
    const m = fresh();
    expect(judgeEnd(turn("done"), one, m)).toContain(end().block);
    expect(judgeEnd(turn("still done", true), one, m)).toBeUndefined();
    expect(judgeEnd(turn("next turn"), one, m)).toBeDefined();
    expect(judgeEnd(turn(`Hi.\r\n\r\n${end().block.replace(/ {2}\n/g, "\n")}`), one, fresh())).toBeUndefined();
    expect(judgeEnd(turn(end().plain), one, fresh())).toBeUndefined();
  });
  it("does not accept a changed block", () => {
    expect(holdsBlock(end().block.replace("ready to try", "confirmed"), end())).toBe(false);
    expect(judgeEnd(turn(end().block.replace("bright enough", "nothing")), one, fresh())).toBeDefined();
  });
  it("lets questions, running work and a block already given pass", () => {
    expect(judgeEnd(turn("Which pin?\n1. PA5\n2. PB3"), one, fresh())).toBeUndefined();
    expect(judgeEnd(turn("Building.", false, true), one, fresh())).toBeUndefined();
    const m = fresh(); judgeEnd(turn(end().block), one, m);
    expect(judgeEnd(turn("It is on PA5."), one, m)).toBeUndefined();
    expect(asksPerson("Why? Because.\nDone.")).toBe(false);
    expect(asksPerson("Done.\n```\nx?\n```")).toBe(false);
  });
  it("tells the agent's edits from the person's", () => {
    const l = (o: unknown) => JSON.stringify(o), user = l({ type: "user", message: { content: "hi" } }), use = (name: string) => l({ type: "assistant", message: { content: [{ type: "tool_use", name }] } }), result = l({ type: "user", message: { content: [{ type: "tool_result" }] } });
    expect(changedFilesThisTurn([user, use("Edit"), result].join("\n"))).toBe(true);
    expect(changedFilesThisTurn([use("Edit"), result, user, use("Read"), result].join("\n"))).toBe(false);
  });
});

describe("versions", () => {
  it("move on only after one was given, and keep what the last had", () => {
    const a = versionFor(undefined, "f1");
    expect(a.version).toBe("1.0");
    expect(versionFor(a, "f2").version).toBe("1.0");
    const b = versionFor({ ...a, given: true, image: "i", question: "q" }, "f2");
    expect(b).toEqual({ version: "1.1", fingerprint: "f2", before: { version: "1.0", image: "i" } });
    expect(versionFor({ ...a, version: "1.9", given: true }, "f2").version).toBe("1.10");
  });
  it("drop what does not fit in a file edited by hand", () => {
    expect(keptOf("{")).toBeUndefined();
    expect(keptOf('{"version":"../x","fingerprint":"f"}')).toBeUndefined();
    expect(keptOf('{"version":"1.0","fingerprint":"f","choices":"no","open":[1,"a"]}')).toEqual({ version: "1.0", fingerprint: "f", open: ["a"] });
  });
});

describe("where it runs", () => {
  it("is read from the system, and nothing is guessed about a board", () => {
    expect(placeOf({ CLAUDE_CODE_REMOTE: "true" }, "linux", "x")).toBe("cloud");
    expect(placeOf({}, "linux", "5.15.1-microsoft-standard-WSL2")).toBe("wsl");
    expect(placeOf({ SSH_CONNECTION: "a" }, "darwin", "x")).toBe("remote");
    expect([placeOf({}, "darwin", "x"), placeOf({}, "win32", "x"), placeOf({}, "linux", "x")]).toEqual(["mac", "windows", "linux"]);
    expect(placeLine("mac")).toContain("no simulated run on a Mac");
    expect(boardLine("linux", [])).toContain("does not show that none is plugged in");
    expect(boardLine("linux", ["/dev/ttyACM0"])).toContain("theirs to say");
  });
  it("opens a page in WSL on Windows, never in the Linux browser", () => {
    expect(windowsPath("/mnt/c/a/b.html", undefined)).toBe("C:\\a\\b.html");
    const o = openerFor("linux", "/home/me/a.html", { WSL_DISTRO_NAME: "Ubuntu", DISPLAY: ":0" })!;
    expect(o.cmd).toMatch(/rundll32\.exe$/);
    expect(o.args[1]).toBe("\\\\wsl.localhost\\Ubuntu\\home\\me\\a.html");
  });
});

describe("a run's reply", () => {
  it("is short, and says how much was left out and where it is", () => {
    const lines = Array.from({ length: 30 }, (_, i) => `  | ${i}`).join("\n"), m = `Run\n\nPRINTED (30 lines):\n${lines}\n\nEVENTS:\na\nb`;
    const s = briefRun(m, false, "/log");
    expect(s).toContain("… 18 more"); expect(s).toContain("(2 pin changes, in the log)"); expect(s).toContain("FULL LOG: /log");
    expect(briefRun(m, true, "/log")).toContain("EVENTS:\na\nb");
  });
});

describe("in the connector", () => {
  const start = async (yes = true) => {
    const root = await mkdtemp(path.join(os.tmpdir(), "ending-")), dir = path.join(root, "fw");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "fw.ino"), "void setup() {}\nvoid loop() {}\n");
    const server = buildMcp({ host: "127.0.0.1", port: 0, token: "test-token-123456", origins: [], workspaceDir: path.join(root, ".home", "workspaces"), instruments: [], allowFlash: false, allowScpiWrite: false, mounts: { fw: dir }, defaultProject: "fw", connector: true, lean: true } as unknown as Parameters<typeof buildMcp>[0]);
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: "t", version: "1" }, { capabilities: { elicitation: {} } });
    client.setRequestHandler(ElicitRequestSchema, async () => (yes ? { action: "accept", content: { confirm: true } } : { action: "decline" }));
    await client.connect(b);
    const call = async (name: string, args: Record<string, unknown>) => ((await client.callTool({ name, arguments: args })) as { content: { text: string }[] }).content.map((c) => c.text).join("\n");
    return { dir, client, call };
  };
  const log = (dir: string, kind: "build" | "flash") => recordEvidence(dir, { kind, level: kind === "flash" ? "hardware" : "host", ok: true, summary: kind, command: kind, actor: "agent", detail: { board: "arduino:avr:uno" } } as Parameters<typeof recordEvidence>[1], "ok");
  const read = { project: "fw", port: "/dev/ttyACM0", seconds: 3, checks: [{ says: "counts every second", line: "count", measure: "count", expect: 3 }] };

  it("keeps the hook's tool out of the agent's list, and it is silent where nothing was done", async () => {
    const { client, call } = await start();
    expect((await client.listTools()).tools.map((t) => t.name)).not.toContain(TURN_TOOL);
    expect(await call(TURN_TOOL, { event: "end", said: "4", again: "false" })).toBe("");
  });
  it("confirms a version from the board's own lines only where that very version was loaded from here", async () => {
    const { dir, call } = await start();
    sent.text = "count 1\ncount 2\ncount 3\n";
    const unknown = await call("serial_capture", read);
    expect(unknown).toContain("WHICH VERSION THE BOARD RUNS IS NOT KNOWN");
    expect(unknown).not.toContain("confirmed on your board");
    await log(dir, "build"); await log(dir, "flash");
    expect(await call("serial_capture", read)).toContain("## fw v1.0: confirmed on your board");
    await writeFile(path.join(dir, "fw.ino"), "void setup() {}\nvoid loop() { }\n");
    const older = await call("serial_capture", read);
    expect(older).toContain("THE BOARD RUNS AN OLDER VERSION");
    expect(older).not.toContain("confirmed on your board");
  });
  it("shows a failure at the board as not working", async () => {
    const { dir, call } = await start();
    await log(dir, "build"); await log(dir, "flash");
    sent.text = "count 1\n";
    expect(await call("serial_capture", read)).toMatch(/v1\.0: not working yet[\s\S]*1 failed \(counts every second, on the board\)/);
  });
  it("takes the person's word only when they confirm it", async () => {
    for (const yes of [true, false]) {
      const { dir, call } = await start(yes);
      await log(dir, "build");
      const r = await call("requirement_witness", { project: "fw", says: "it blinks", verdict: "pass", note: "it blinks" });
      expect(r.includes("confirmed on your board")).toBe(yes);
      expect((await readAtBoard(dir)).length).toBe(yes ? 1 : 0);
      if (yes) expect((await readAtBoard(dir))[0]).toMatchObject({ by: "person", fingerprint: await fingerprint(dir) });
    }
  });
  it("does not take a board result that was written by hand", async () => {
    const { dir, call } = await start();
    await log(dir, "build");
    await writeFile(path.join(dir, ".deployable", "atboard.json"), JSON.stringify({ record: JSON.stringify({ results: [{ says: "x", pass: true, by: "person", fingerprint: await fingerprint(dir) }] }), mac: "00" }));
    expect(await call("result_page", { project: "fw", open: false })).not.toContain("confirmed on your board");
  });
  it("sends an edit made after the last result back, and keeps the state for the next chat", async () => {
    const { dir, call } = await start();
    await log(dir, "build");
    await call("result_page", { project: "fw", open: false, question: "Which pin?", choices: ["USB serial"] });
    expect(JSON.parse(await readFile(path.join(dir, ".deployable", "project.json"), "utf8"))).toMatchObject({ version: "1.0", status: "needs your answer", question: "Which pin?", choices: ["USB serial"] });
    await call("result_page", { project: "fw", open: false });
    await writeFile(path.join(dir, "fw.ino"), "void setup() {}\nvoid loop() {;}\n");
    const back = JSON.parse(await call(TURN_TOOL, { event: "end", said: "Changed it.", again: "false", tasks: "[]" })) as { hookSpecificOutput: { additionalContext: string } };
    expect(back.hookSpecificOutput.additionalContext).toMatch(/call verify[\s\S]*not working yet[\s\S]*none on this version yet/);
    expect(await call(TURN_TOOL, { event: "end", said: "Changed it.", again: "true", tasks: "[]" })).toBe("");
  });
});
