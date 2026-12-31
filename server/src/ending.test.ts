import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { describe, expect, it, vi } from "vitest";
import { changedFilesThisTurn } from "./claude.js";
import { endBlock, holdsBlock, judgeEnd, keptOf, versionFor, type EndFacts, type TurnMemory } from "./ending.js";
import { boardLine, placeLine, placeOf, windowsPath } from "./place.js";

const sent: { text: string } = { text: "" };
vi.mock("./serial.js", async (original) => ({
  ...(await original<typeof import("./serial.js")>()),
  captureSerial: async (o: { onData?: (ms: number, d: Buffer) => void }) => { sent.text.split("\n").filter(Boolean).forEach((l, i) => o.onData?.(i * 1000, Buffer.from(`${l}\n`))); return sent.text; },
}));
const { buildMcp, TURN_TOOL } = await import("./server.js");
const { briefLog, briefRun, openerFor } = await import("./replies.js");
const { fingerprint, recordEvidence } = await import("./canvas.js");
const { readAtBoard, writeLight } = await import("./light.js");

const FACTS: EndFacts = { title: "lamp", version: "1.0", place: "linux", stale: false, ran: true, built: true, board: "Pico 2", passed: ["blinks twice a second"], failed: [], undecided: [], needBoard: ["bright enough"], onBoard: [], files: [{ name: "/p/main.c", use: "Your program" }, { name: "/p/lamp-v1.0.html", use: "Open it", start: true }], page: "/p/lamp-v1.0.html", load: "button" };
const end = (f: Partial<EndFacts> = {}) => endBlock({ ...FACTS, ...f });

describe("the END block", () => {
  it("takes the first status that fits", () => {
    expect(end().status).toBe("ready");
    expect(end({ board: undefined }).status).toBe("try");
    expect(end({ onBoard: ["blinks"], needBoard: [] }).status).toBe("confirmed");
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
    expect(judgeEnd(turn("Why? Because.\nIt blinks."), one, fresh())).toBeDefined();
    expect(judgeEnd(turn("It blinks.\n```\nx?\n```"), one, fresh())).toBeDefined();
  });
  it("tells the agent's edits from the person's", () => {
    const l = (o: unknown) => JSON.stringify(o), user = l({ type: "user", message: { content: "hi" } }), use = (name: string) => l({ type: "assistant", message: { content: [{ type: "tool_use", name }] } }), result = l({ type: "user", message: { content: [{ type: "tool_result" }] } });
    expect(changedFilesThisTurn([user, use("Edit"), result].join("\n"))).toBe(true);
    expect(changedFilesThisTurn([use("Edit"), result, user, use("Read"), result].join("\n"))).toBe(false);
  });
});

describe("confirmed on your board", () => {
  const partly = { onBoard: ["prints hello"], needBoard: ["beeps", "wakes on touch", "survives a restart"], passed: [] };
  it("needs everything that needs the board, not one line", () => {
    const e = end(partly);
    expect(e.status).toBe("ready");
    expect(e.block.split("\n")[0]).toBe("## lamp v1.0: ready to try on your board · 1 of 4 confirmed on your board");
    expect(e.block).toContain("**Next:** check on the board: beeps");
  });
  it("is not given while something asked for is undecided", () => {
    const e = end({ onBoard: ["a"], needBoard: [], undecided: ["b"] });
    expect(e.status).toBe("ready");
    expect(e.block).toContain("1 of 2 confirmed on your board");
  });
  it("is given when all of it was shown", () => {
    const e = end({ onBoard: ["a", "b"], needBoard: [] });
    expect(e.status).toBe("confirmed");
    expect(e.block.split("\n")[0]).toBe("## lamp v1.0: confirmed on your board");
  });
  it("is not given where what was asked for was never listed", () => {
    const e = end({ onBoard: [], boardExtra: ["prints hello"], unlisted: true, needBoard: [], passed: [] });
    expect(e.status).toBe("ready");
    expect(e.block).toMatch(/not recorded/);
    expect(e.block.split("\n")[0]).not.toContain(": confirmed");
  });
});

describe("nothing measured, or only built", () => {
  it("is in the heading, and testing first is the next step where it can be done", () => {
    const none = end({ passed: [], needBoard: ["the whole program"], canTest: true }), built = end({ ran: false, passed: [], canTest: true });
    expect(none.block.split("\n")[0]).toBe("## lamp v1.0: ready to try on your board · nothing measured");
    expect(built.block.split("\n")[0]).toBe("## lamp v1.0: ready to try on your board · only built, not tested");
    for (const e of [none, built]) expect(e.block).toMatch(/\*\*Next:\*\* say "test it"/);
    expect(end({ ran: false, passed: [], board: undefined }).block.split("\n")[0]).toBe("## lamp v1.0: ready to try · only built, not tested");
  });
  it("offers no test where none can be made, and says nothing of it where something was measured", () => {
    expect(end({ ran: false, passed: [], place: "mac" }).block).not.toContain("test it");
    expect(end({ canTest: true }).block).not.toMatch(/nothing measured|"test it"/);
  });
  it("does not count the project's own tests as a measurement of the program", () => {
    expect(end({ ran: false, passed: ["the project's own tests"], ownTests: true }).block.split("\n")[0]).toContain("only built");
  });
});

describe("a question at the end of a turn", () => {
  const m = (): TurnMemory => ({ sentBack: false, passed: new Map() }), t = (said: string, again = false) => ({ said, again, busy: false });
  const at = (f: Partial<EndFacts>, question?: string) => [{ key: "p", end: end(f), stale: Boolean(f.stale), ...(question ? { question } : {}) }];
  const failed = { failed: [{ what: "blinks twice a second", stated: true }], passed: [] };
  it("does not let a finished report with an offer pass", () => {
    for (const f of [{}, failed, { stale: true }]) for (const said of ["All done, everything works! Want me to add a display?", "The lamp is finished.\n\nWould you like a second mode?", "Your lamp blinks now.\n\nShall I add a button too?"])
      expect(judgeEnd(t(said), at(f), m()), said).toContain(end(f).block);
    expect(judgeEnd(t("Deine Lampe blinkt jetzt zweimal pro Sekunde, und der Taster schaltet sie um.\n\nWelche Farbe magst du?"), at({}), m())).toBeDefined();
  });
  it("lets a recorded question pass, and not another one in its place", () => {
    const q = "Which pin is the lamp on?";
    expect(judgeEnd(t(`The blink works so far.\n\nWhich pin is the lamp on, D5 or D6?`), at({ question: q }, q), m())).toBeUndefined();
    expect(judgeEnd(t("All done! Want me to add a display?"), at({ question: q }, q), m())).toBeDefined();
  });
  it("lets an unrecorded one pass where the work is open, or where the message is only that question", () => {
    expect(judgeEnd(t("The light changes every 600 ms and you asked for 500.\nDoes your board have a 16 MHz crystal?"), at(failed), m())).toBeUndefined();
    expect(judgeEnd(t("Which pin is the lamp on?\n- D5\n- D6"), at({}), m())).toBeUndefined();
  });
  it("does not let a failed check be hidden behind a question", () => {
    const fan = { failed: [{ what: "the fan turns on at 30 C: measured 34, asked 30", stated: true }], passed: [] }, gone = (f: Partial<EndFacts>, q?: string) => [{ ...at(f, q)[0]!, failed: ["the fan turns on at 30 C: measured 34, asked 30"] }];
    const hidden = "The fan now turns on at the right temperature. Which colour should the LED be?";
    expect(judgeEnd(t(hidden), gone(fan), m())).toContain("1 failed (the fan turns on at 30 C");
    // Also where the question is a recorded one, or stands alone and is not recorded, or the lines are split.
    expect(judgeEnd(t(hidden), gone({ ...fan, question: "Which colour should the LED be?" }, "Which colour should the LED be?"), m())).toBeDefined();
    expect(judgeEnd(t("Which colour should the LED be?"), gone(fan), m())).toBeDefined();
    expect(judgeEnd(t("The fan is quiet and turns on as asked.\n\nWhich colour should the LED be?\n- red\n- green"), gone(fan), m())).toBeDefined();
    // The real question passes where the failure is told, or where it was recorded and nothing else is said.
    expect(judgeEnd(t("The fan turns on at 34 C, not 30.\nWhich sensor is on your board, the A or the B?"), gone(fan), m())).toBeUndefined();
    expect(judgeEnd(t("The temperature check still fails. Which sensor is on your board?"), gone(fan), m())).toBeUndefined();
    expect(judgeEnd(t("Which colour should the LED be?"), gone({ ...fan, question: "Which colour should the LED be?" }, "Which colour should the LED be?"), m())).toBeUndefined();
  });
  it("says how a real question is kept, and never sends back twice", () => {
    const one = m();
    expect(judgeEnd(t("All done! Anything else?"), at({}), one)).toMatch(/question/);
    expect(judgeEnd(t("All done! Anything else?", true), at({}), one)).toBeUndefined();
    // A server that was started again in between remembers nothing: it must not begin anew.
    expect(judgeEnd(t("All done! Anything else?", true), at({}), m())).toBeUndefined();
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

describe("a failed build's reply", () => {
  const log = `BUILD OUTPUT:\n${Array.from({ length: 60 }, (_, i) => `  | line ${i}`).join("\n")}\nend`;
  it("leaves out the middle of a long log only where its errors are quoted, and says where it is", () => {
    const s = briefLog(`FIRST ERRORS:\n  | bad\n\n${log}`, "/ev");
    expect(s).toContain("45 lines left out; all of it: the .log files in /ev");
    expect(s).toContain("  | bad"); expect(s).toContain("line 59\nend");
    expect(briefLog(log, "/ev")).toBe(log);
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
  /** What verify keeps of the statements asked for, where there is no simulated run. */
  const asks = async (dir: string, ...says: string[]) => writeLight(dir, { fingerprint: await fingerprint(dir), ran: false, checks: [], notChecked: says.map((x) => ({ says: x, why: "board" })) });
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
    const alone = await call("serial_capture", read);
    expect(alone).toContain("WHAT WAS ASKED FOR IS NOT RECORDED");
    expect(alone).toContain("## fw v1.0: ready to try on your board · 1 result from your board");
    await asks(dir, "counts every second", "beeps", "wakes on touch", "keeps its count");
    expect(await call("serial_capture", read)).toContain("## fw v1.0: ready to try on your board · 1 of 4 confirmed on your board");
    await asks(dir, "Counts every second.");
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
      await log(dir, "build"); await asks(dir, "it blinks");
      const r = await call("requirement_witness", { project: "fw", says: "it blinks", verdict: "pass", note: "it blinks" });
      expect(r.includes("confirmed on your board")).toBe(yes);
      expect((await readAtBoard(dir)).length).toBe(yes ? 1 : 0);
      if (yes) expect((await readAtBoard(dir))[0]).toMatchObject({ by: "person", fingerprint: await fingerprint(dir) });
    }
  });
  it("keeps what was asked in a framework that is not simulated, also for the next version", async () => {
    const { dir, call } = await start();
    const { rm } = await import("node:fs/promises");
    await rm(path.join(dir, "fw.ino"));
    await writeFile(path.join(dir, "main.py"), "from machine import Pin\nprint('hi')\n");
    const v = await call("verify", { project: "fw", checks: [{ says: "counts every second", line: "count", measure: "count", expect: 3 }], notChecked: [{ says: "beeps", why: "sound" }] });
    expect(v).toContain("NOT SUPPORTED BY DEPLOYABLE");
    expect(v).toContain("KEPT: the 2 statements");
    await writeFile(path.join(dir, "main.py"), "from machine import Pin\nprint('ho')\n");
    await call("requirement_witness", { project: "fw", says: "beeps", verdict: "pass" });
    expect(await call("result_page", { project: "fw", open: false })).toMatch(/1 of 2 confirmed on your board[\s\S]*1 needs [^(]*\(counts every second\)/);
  });
  it("does not take a board result that was written by hand", async () => {
    const { dir, call } = await start();
    await log(dir, "build");
    await writeFile(path.join(dir, ".deployable", "atboard.json"), JSON.stringify({ record: JSON.stringify({ results: [{ says: "x", pass: true, by: "person", fingerprint: await fingerprint(dir) }] }), mac: "00" }));
    expect(await call("result_page", { project: "fw", open: false })).not.toContain("confirmed on your board");
  });
  it("remembers a failed check through an edit that was not checked, when a question follows it", async () => {
    const { dir, call } = await start();
    await writeLight(dir, { fingerprint: await fingerprint(dir), ran: true, checks: [{ says: "the fan turns on at 30 C", text: "FAIL pin D3 first_ms: measured 34, required 30", result: "fail" }], notChecked: [] });
    await call("result_page", { project: "fw", open: false });
    await writeFile(path.join(dir, "fw.ino"), "void setup() {}\nvoid loop() {;}\n");
    const said = "The fan now turns on at the right temperature. Which colour should the LED be?";
    expect(await call(TURN_TOOL, { event: "end", said, again: "false", tasks: "[]" })).toContain("call verify");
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
