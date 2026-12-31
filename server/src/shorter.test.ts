import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { downloadsAgreed } from "./agree.js";
import { endBlock, holdsBlock, judgeEnd, readable, type EndFacts } from "./ending.js";
import { boardLine, placeLine, type Place } from "./place.js";
import { buildMcp, TURN_TOOL, type BridgeOptions } from "./server.js";

const CLOUD = { CLAUDE_CODE_REMOTE: "true", CLAUDE_CODE_REMOTE_ENVIRONMENT_TYPE: "cloud_default", CLAUDE_CODE_CONTAINER_ID: "container_x" };
const GIGA: EndFacts = { title: readable("red_blink"), version: "1.0", place: "cloud", about: "The red light blinks twice a second", stale: false, ran: true, built: true, board: "Arduino GIGA R1 WiFi", passed: ["blinks twice a second"], failed: [], undecided: [], needBoard: ["the light is the red one"], onBoard: [], page: { name: "red_blink-v1.0.html", at: "/w/red_blink-v1.0.html" }, keep: { name: "red_blink-v1.0.zip", at: "/w/red_blink-v1.0.zip", use: "your code and the firmware" }, load: "button" };
const end = (f: Partial<EndFacts> = {}) => endBlock({ ...GIGA, ...f });
const lines = (b: string) => b.split("\n").map((l) => l.trim());

describe("the END block for one page and a zip", () => {
  it("is the five short parts, with no table", () => {
    expect(lines(end({ good: ["It is written for Zephyr, not as an Arduino sketch"] }).block)).toEqual([
      "## Red blink v1.0: ready to try on your board",
      "The red light blinks twice a second. Tested in simulation, not on a real board.",
      "",
      "**Load it:** `red_blink-v1.0.html`, just above. Download it and open it in Chrome or Edge on the computer your Arduino GIGA R1 WiFi is plugged into. It guides you from there.",
      "**Checks:** 1 passed · 0 failed · 1 needs your board (the light is the red one)",
      "**Good to know:** It is written for Zephyr, not as an Arduino sketch. Loading replaces the program that is on the board.",
      "**Keep:** `red_blink-v1.0.zip`, just above: your code and the firmware.",
    ]);
  });
  it("says one step in place of loading where there is nothing to load, in every status", () => {
    const next: [string, Partial<EndFacts>, RegExp][] = [
      ["question", { question: "Which pin drives the pump?" }, /answer this: Which pin drives the pump\?/i],
      ["stale", { stale: true }, /check it/],
      ["broken", { failed: [{ what: "blinks", stated: true }] }, /carry on/],
      ["confirmed", { onBoard: ["blinks"], needBoard: [] }, /next change/],
      ["partly", { onBoard: ["blinks"], needBoard: ["beeps"] }, /beeps/],
      ["no board", { board: undefined, load: undefined, live: true }, /try it.*which one you have/is],
      ["same program", { since: { version: "0.9", reload: false } }, /Nothing to load/],
      ["no file yet", { load: undefined, noFile: true }, /make the file/],
      ["own tool", { load: undefined, otherWay: "Open the sketch in the Arduino IDE and press Upload" }, /Arduino IDE/],
    ];
    for (const [what, f, want] of next) {
      const b = end(f).block;
      expect(b.match(/\*\*Next:\*\*/g), what).toHaveLength(1);
      expect(b, what).not.toContain("**Load it:**");
      expect(b, what).toMatch(want);
      expect(b, what).not.toMatch(/Loading replaces/);
    }
    for (const f of [{}, { failed: [{ what: "own", stated: false }] }, { since: { version: "0.9", reload: true, change: "slower" } }]) {
      expect(end(f).block).toContain("**Load it:**");
      expect(end(f).block).not.toContain("**Next:**");
    }
    expect(end({ since: { version: "0.9", reload: true, change: "slower" } }).block).toContain("Changed since v0.9: slower.");
  });
  it("fits the place: full paths on the person's own computer, Windows for WSL, no browser named for a drive or a maker's tool", () => {
    const own = (place: Place, name: string, f: Partial<EndFacts> = {}) => end({ place, page: { name, at: name }, keep: undefined, ...f }).block;
    expect(own("linux", "/home/a/p/x.html")).toMatch(/Load it:\*\* `\/home\/a\/p\/x\.html`\. Open it in Chrome or Edge, with your Arduino GIGA R1 WiFi plugged in/);
    expect(own("wsl", "\\\\wsl.localhost\\U\\x.html")).toContain("in Chrome or Edge on Windows");
    for (const load of ["drive", "tool"] as const) { expect(own("linux", "/x.html", { load })).not.toContain("Chrome"); expect(end({ load }).block).toContain("Download it and open it on the computer"); }
    expect(own("linux", "/x.html")).not.toContain("just above");
  });
  it("says just above only for files that were sent, and else where they are", () => {
    const e = end();
    expect(e.unsent).not.toContain("just above");
    expect(e.unsent).toContain("/w/red_blink-v1.0.html");
    expect(e.unsent).toMatch(/could not be sent/);
    expect(holdsBlock(e.unsent!, e)).toBe(true);
    expect(end({ place: "linux" }).unsent).toBeUndefined();
  });
  it("uses a table for three files or more", () => {
    const b = end({ more: [{ name: "wiring.pdf", at: "/w/wiring.pdf", use: "how to wire it" }] }).block;
    expect(b).toContain("| File | What it is for |");
    expect(b).not.toContain("**Keep:**");
  });
  it("keeps every failure, what was not measured, and a warning, however short it is", () => {
    const b = end({ failed: [{ what: "a", stated: false }, { what: "b", stated: false }], undecided: ["c"], good: ["Disconnect the heater before you load it"] }).block;
    expect(b).toMatch(/2 failed \(a; b\).*1 could not be decided \(c\)/);
    expect(b).toContain("Disconnect the heater before you load it");
    expect(end({ passed: [], canTest: true }).block).toMatch(/nothing measured[\s\S]*"test it"/);
  });
  it("says that a program tested in simulation was not built for the board, where it was not", () => {
    const b = end({ built: false, load: undefined, otherWay: "open x.ino in the Arduino IDE" }).block;
    expect(b).toContain("Tested in simulation, not on a real board. Not built for your Arduino GIGA R1 WiFi here.");
    expect(end({ built: false, load: undefined, noFile: true }).block).toContain("Not built for your");
    expect(end().block).not.toContain("Not built");
    expect(end({ board: undefined, built: false, load: undefined }).block).not.toContain("Not built");
  });
  it("has a plain form that says the same without marks", () => {
    const p = end().plain;
    expect(p).not.toMatch(/[*`#|]/);
    expect(p).toContain("LOAD IT: red_blink-v1.0.html");
  });
  it("gives a project an everyday name", () => {
    expect(["red_blink", "giga-test", "LiquidTank", "esp32-usb_led", "blink"].map(readable)).toEqual(["Red blink", "GIGA test", "Liquid tank", "ESP32 USB LED", "Blink"]);
  });
});

describe("the reply", () => {
  const before = { ...process.env };
  afterEach(() => { for (const k of Object.keys(process.env)) if (!(k in before)) delete process.env[k]; Object.assign(process.env, before); });
  /** What a run of the code as it is leaves behind. */
  const light = async (dir: string) => {
    const { recordEvidence } = await import("./canvas.js"), { writeLight } = await import("./light.js"), { fingerprint } = await import("./canvas.js");
    await recordEvidence(dir, { kind: "simulate", level: "simulated", ok: true, summary: "run", command: "run", actor: "agent", detail: {} } as unknown as Parameters<typeof recordEvidence>[1], "ok");
    await writeLight(dir, { fingerprint: await fingerprint(dir), ran: true, checks: [{ says: "blinks twice a second", text: "PASS pin D13 period_ms: measured 500, required 500", result: "pass" }], notChecked: [] });
  };
  const start = async (cloud: boolean) => {
    if (cloud) Object.assign(process.env, CLOUD);
    const root = mkdtempSync(path.join(tmpdir(), "shorter-")), dir = path.join(root, "red_blink");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "red_blink.ino"), "void setup() {}\nvoid loop() {}\n");
    const server = buildMcp({ workspaceDir: path.join(root, ".home", "workspaces"), mounts: { red_blink: dir }, defaultProject: "red_blink", instruments: [], allowFlash: true, allowScpiWrite: false, token: "", origins: [], connector: true, lean: true, noSync: true } as unknown as BridgeOptions);
    const client = new Client({ name: "t", version: "1" }), [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const call = async (name: string, args: Record<string, unknown>) => ((await client.callTool({ name, arguments: args })).content as { text: string }[]).map((c) => c.text).join("\n");
    await light(dir);
    return { dir, client, call };
  };
  it("in the browser: the page, then the files as the last action, then the block, which is the whole message", async () => {
    const { call } = await start(true);
    const r = await call("result_page", { project: "red_blink", open: false });
    const at = ["publish this file", "As your last action", "\nEND BLOCK ("].map((s) => r.indexOf(s));
    expect(at.every((x) => x > 0), r).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(r).toMatch(/whole final message/);
    expect(r).not.toMatch(/may go before it|short explanation/);
    expect(r).toMatch(/caption/i);
    const unsent = await call("result_page", { project: "red_blink", open: false, sent: false });
    expect(unsent.slice(unsent.indexOf("END BLOCK ("))).not.toContain("just above");
  });
  it("gives loading steps only where the person is stuck, and then asks for one step, not the guide", async () => {
    const { client } = await start(true);
    const page = (await client.listTools()).tools.find((t) => t.name === "result_page")!;
    expect(JSON.stringify(page.inputSchema)).toMatch(/"stuck"/);
    const source = readFileSync("server/src/server.ts", "utf8");
    expect(source.match(/WHAT EACH COMPUTER NEEDS/g)).toHaveLength(1);
    expect(source).toMatch(/one next step/);
  });
  it("waits for a board file that is still being built, and never says that it is not working", async () => {
    const { call, dir } = await start(false);
    const { building, BUILD_WAIT } = await import("./replies.js"), { fingerprint } = await import("./canvas.js"), { writeTarget } = await import("./target.js");
    await writeTarget(dir, { framework: "arduino", board: "arduino_giga_r1" } as Parameters<typeof writeTarget>[1], path.dirname(dir));
    const was = { ...BUILD_WAIT };
    let done!: (r: { ok: boolean; report: string }) => void;
    const begin = async (since = Date.now()) => {
      const e = { job: new Promise((r) => { done = r; }), board: "arduino_giga_r1", fingerprint: await fingerprint(dir), since } as unknown as NonNullable<ReturnType<typeof building.get>>;
      void e.job.then((r) => { e.result = r; });
      building.set(dir, e);
    };
    try {
      // Finished within the call: the call waited for it.
      await begin();
      const page = call("result_page", { project: "red_blink", open: false });
      setTimeout(() => done({ ok: true, report: "" }), 400);
      expect(await page).toMatch(/END BLOCK[^]*## Red blink v1\.0: ready/);
      // Not within the call: the agent asks again by itself, and has nothing yet to end with.
      BUILD_WAIT.call = 50;
      await begin();
      const more = await call("result_page", { project: "red_blink", open: false });
      expect(more).toMatch(/call result_page again now/i);
      expect(more).not.toMatch(/END BLOCK \(|not working|carry on/);
      // A turn that ends all the same is sent on to wait, once.
      writeFileSync(path.join(dir, "red_blink.ino"), "void setup() {}\nvoid loop() { }\n");
      await light(dir);
      const back = await call(TURN_TOOL, { event: "end", said: "All done.", again: "false", tasks: "[]" });
      expect(back).toMatch(/call result_page/i);
      expect(back).not.toMatch(/not working|carry on/);
      expect(await call(TURN_TOOL, { event: "end", said: "All done.", again: "true", tasks: "[]" })).toBe("");
      // Really too long: said as it is.
      await begin(Date.now() - BUILD_WAIT.whole - 1);
      const long = await call("result_page", { project: "red_blink", open: false });
      expect(long).toMatch(/## Red blink v1\.0: still being built/);
      expect(long).not.toMatch(/not working yet|carry on/);
      // Failed: the agent is told to fix it, not the person to ask.
      BUILD_WAIT.call = was.call;
      await begin();
      const failed = call("result_page", { project: "red_blink", open: false });
      setTimeout(() => done({ ok: false, report: "error" }), 200);
      expect(await failed).toMatch(/FAILED\. Call verify/);
      expect(await call("result_page", { project: "red_blink", open: false })).toMatch(/END BLOCK \(/);
    } finally { Object.assign(BUILD_WAIT, was); building.delete(dir); }
  });
  it("on the person's own computer names paths and sends nothing", async () => {
    const { call, dir } = await start(false);
    const r = await call("result_page", { project: "red_blink", open: false });
    expect(r).toContain(path.join(dir, ".deployable", "red_blink-v1.0.html"));
    expect(r).not.toMatch(/last action|just above/);
  });
  it("lets the hook be unnoticed when the block is there: no text, no new file, no wait", async () => {
    const { call, dir } = await start(true);
    const r = await call("result_page", { project: "red_blink", open: false }), block = r.slice(r.indexOf("## "));
    const files = () => readdirSync(dir, { recursive: true }).map(String).sort();
    const had = files(), t = performance.now();
    expect(await call(TURN_TOOL, { event: "end", said: block, again: "false", tasks: "[]" })).toBe("");
    expect(performance.now() - t).toBeLessThan(1500);
    expect(files()).toEqual(had);
    // Loading told twice is no reason to send Claude back.
    expect(judgeEnd({ said: `Download the page, open it in Chrome.\n\n${end().block}`, again: false, busy: false }, [{ key: "p", end: end(), stale: false }], { sentBack: false, passed: new Map() })).toBeUndefined();
  });
});

describe("what Claude is told to ask or explain", () => {
  const skill = readdirSync("plugin/skills/firmware", { recursive: true }).map(String).filter((f) => f.endsWith(".md")).map((f) => [f, readFileSync(path.join("plugin/skills/firmware", f), "utf8")] as const);
  const code = readdirSync("server/src").filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => [f, readFileSync(path.join("server/src", f), "utf8")] as const);
  it("never asks which computer, and has no settings line for every chat", () => {
    for (const [f, t] of [...skill, ...code]) {
      expect(t, f).not.toMatch(/ask (?:them |which )?in one line as you send|do not know (?:which|whether it is a Windows)/i);
      expect(t, f).not.toMatch(/Building freely\. I'll/);
      expect(t, f).not.toMatch(/may go before it|just before the END BLOCK/i);
    }
  });
  it("keeps loading steps out of the skill", () => {
    for (const [f, t] of skill) expect(t, f).not.toMatch(/Device Manager|Double-tap|Chrome or Edge/i);
  });
  it("explains the settings in the README and in the start command", () => {
    for (const f of ["README.md", "plugin/README.md", "plugin/commands/start.md"]) expect(readFileSync(f, "utf8"), f).toMatch(/change settings/);
  });
  it("does not have the board or its port asked about", () => {
    for (const p of ["cloud", "remote", "wsl", "mac", "windows", "linux"] as const) for (const t of [placeLine(p), boardLine(p, []), boardLine(p, ["/dev/ttyACM0"])]) expect(t, p).not.toMatch(/\bask\b(?! them)/);
  });
});

describe("large downloads", () => {
  const with_ = (env: Record<string, string>) => downloadsAgreed({ HOME: mkdtempSync(path.join(tmpdir(), "home-")), ...env }, "linux");
  it("are not asked about on Claude's own temporary machine, and are everywhere else, or where it is unsure", () => {
    expect(with_(CLOUD)).toBe(true);
    expect(with_({})).toBe(false);
    expect(with_({ CLAUDE_CODE_REMOTE: "true" })).toBe(false);
    expect(with_({ CLAUDE_CODE_REMOTE: "true", CLAUDE_CODE_REMOTE_ENVIRONMENT_TYPE: "bridge" })).toBe(false);
    for (const k of Object.keys(CLOUD)) expect(with_({ ...CLOUD, [k]: "" }), k).toBe(false);
    expect(with_({ ...CLOUD, SSH_CONNECTION: "1.2.3.4 5 6.7.8.9 22" })).toBe(false);
    expect(with_({ ...CLOUD, WSL_DISTRO_NAME: "Ubuntu" })).toBe(false);
    expect(downloadsAgreed({ HOME: tmpdir(), ...CLOUD }, "darwin")).toBe(false);
  });
});
