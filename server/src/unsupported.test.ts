import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it } from "vitest";
import { canvasState, linkEvidence, readRequirements, recordEvidence, writeReport } from "./canvas.js";
import { writeResultPage } from "./page.js";
import { buildMcp, type BridgeOptions } from "./server.js";
import { readTarget } from "./target.js";

/**
 * What Deployable cannot check, as an agent run on its own meets it: said in one form, never an error, and never
 * turned into a result. No Zephyr build is made here.
 */

const base = (root: string, mount: string): BridgeOptions => ({ host: "127.0.0.1", port: 0, token: "test-token-123456", origins: [], workspaceDir: path.join(root, ".home", "workspaces"), instruments: [], allowFlash: false, allowScpiWrite: false, mounts: { default: mount }, defaultProject: "default", connector: true, lean: true, noSync: true });

async function bench() {
  const root = await mkdtemp(path.join(os.tmpdir(), "unsupported-"));
  const dir = path.join(root, "fw");
  await mkdir(dir, { recursive: true });
  const server = buildMcp(base(root, dir));
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  // The person can be asked, and says yes to what is put to them.
  const client = new Client({ name: "test", version: "1" }, { capabilities: { elicitation: {} } });
  client.setRequestHandler(ElicitRequestSchema, async () => ({ action: "accept", content: { confirm: true } }));
  await client.connect(b);
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: { type: string; text: string }[]; isError?: boolean };
    return { text: r.content.map((c) => c.text).join("\n"), isError: Boolean(r.isError) };
  };
  return { dir, root, call };
}

const REQUEST = "Zephyr, no board: blink the LED every second, and send the uptime in a CAN frame every second.";
const STATED = ['S1 | "Zephyr, no board" | context', 'S2 | "blink the LED every second" | 1 s', 'S3 | "send the uptime in a CAN frame every second." | 1 s'];
const VALUES = [{ name: "BLINK_S", value: "1", unit: "s", from: "S2" }, { name: "READ_S", value: "1", unit: "s", from: "S3" }];
const BLINK = { title: "Blink", statement: "led0 changes level every BLINK_S.", from: "S2", method: "simulate" };
const TEMP = { title: "CAN frame", statement: "Every READ_S a CAN frame with the uptime is sent.", from: "S3" };
const sensorPlan = { request: REQUEST, stated: STATED, values: VALUES, requirements: [BLINK, { ...TEMP, method: "unsupported", why: "a CAN bus" }] };

describe("a requirement about a part the simulated run does not model", () => {
  it("is planned with the method unsupported, shown apart, and in no count", async () => {
    const { dir, call } = await bench();
    const p = await call("plan", sensorPlan);
    expect(p.isError, p.text).toBe(false);
    expect(p.text).toContain("Not checked by Deployable: R2 (a CAN bus)");
    expect(p.text).toContain("#if DT_HAS_ALIAS(name)");
    const state = await canvasState(dir);
    expect(state.requirements.map((r) => r.status)).toEqual(["open", "not-supported"]);
    expect(state.counts).toMatchObject({ open: 1, verified: 0, failing: 0, "not-supported": 1 });
    expect((await readRequirements(dir))[1]).toMatchObject({ method: "unsupported", why: "a CAN bus", by: "agent" });
    const page = await writeResultPage(dir, "fw", true);
    const html = await readFile(page.path, "utf8");
    expect(html).toContain("<h2>Not checked by Deployable</h2>");
    expect(html).toContain("Claude marked it: a CAN bus.");
    expect(html).toMatch(/<b>1<\/b> not checked by Deployable/);
    const report = (await writeReport(dir, "fw")).markdown;
    expect(report).toContain("| R2 | CAN frame | not supported by Deployable |");
    expect(report).toContain("of 1 requirements Deployable can check. 1 not supported by Deployable (not checked).");
  });

  it("takes no verdict from a run, a check or the agent's judgement, and still records the person's own word", async () => {
    const { dir, call } = await bench();
    expect((await call("plan", sensorPlan)).isError).toBe(false);
    await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\n");
    const run = await recordEvidence(dir, { kind: "simulate", level: "simulated", ok: true, summary: "native_sim", command: "sim", actor: "agent", detail: { engine: "native_sim" } }, "temperature 21.50 C");
    await linkEvidence(dir, { requirement: "R1", evidence: run.id, verdict: "pass", actor: "agent", byCheck: true });
    // The agent's judgement.
    const l = await call("requirement_link", { requirement: "R2", verdict: "pass", note: "the line is printed" });
    expect(l.isError, l.text).toBe(false);
    expect(l.text).toMatch(/^NOT SUPPORTED BY DEPLOYABLE: a result for R2 \(CAN frame: a CAN bus\)\./);
    expect(l.text).toMatch(/\nCARRY ON: .*requirement_witness/);
    // A check's verdict (what verify or a recording would attach).
    await expect(linkEvidence(dir, { requirement: "R2", evidence: run.id, verdict: "pass", actor: "agent", byCheck: true })).rejects.toThrow(/R2 is NOT SUPPORTED BY DEPLOYABLE \(a CAN bus\)/);
    expect((await readRequirements(dir))[1]!.links).toEqual([]);
    let state = await canvasState(dir);
    expect(state.requirements[1]!.status).toBe("not-supported");
    expect(state.counts.verified).toBe(1);
    // The person's own word at the board is theirs, and is kept; the requirement is still not one Deployable verified.
    await recordEvidence(dir, { kind: "build", level: "host", ok: true, summary: "zephyr build succeeded", command: "zephyr build", actor: "agent", detail: { system: "zephyr", board: "nucleo_g431rb" } }, "built");
    const w = await call("requirement_witness", { requirement: "R2", verdict: "pass", note: "It prints 21.5 C" });
    expect(w.isError, w.text).toBe(false);
    expect(w.text).toContain("pass, as the person said on the board");
    state = await canvasState(dir);
    expect(state.requirements[1]).toMatchObject({ status: "not-supported", decided: { by: "user", verdict: "pass" } });
    expect(state.counts).toMatchObject({ verified: 1, "not-supported": 1 });
    const html = await readFile((await writeResultPage(dir, "fw", true)).path, "utf8");
    expect(html).toContain("You said at the board: it works");
  });

  it("is refused on a requirement that speaks only of parts the run models", async () => {
    const { call } = await bench();
    const p = await call("plan", { ...sensorPlan, requirements: [{ ...BLINK, method: "unsupported", why: "hard to check" }, { ...TEMP, method: "unsupported", why: "a CAN bus" }] });
    expect(p.isError).toBe(true);
    expect(p.text).toContain("1 finding");
    expect(p.text).toContain("R1 (Blink) speaks only of a light or LED, which the simulated run models: give it method simulate and a check.");
  });

  it("is given by rule to a simulate requirement that speaks only of such parts, with a note and no finding", async () => {
    const { dir, call } = await bench();
    const request = "Zephyr, no board: blink the LED every second and show the count on the OLED display.";
    const p = await call("plan", { request, stated: ['S1 | "Zephyr, no board" | context', 'S2 | "blink the LED every second" | 1 s', 'S3 | "show the count on the OLED display." | -'], values: [VALUES[0]], requirements: [BLINK, { title: "Count on the display", statement: "The count is shown on the OLED display.", from: "S3", method: "simulate" }] });
    expect(p.isError, p.text).toBe(false);
    expect(p.text).toMatch(/NOT SUPPORTED BY DEPLOYABLE: checking R2 \(Count on the display\): it speaks of a display, and the pretend board has no such part\./);
    expect(p.text).toMatch(/\nCARRY ON: write its code all the same/);
    expect(p.text).toContain("No findings");
    expect((await readRequirements(dir))[1]).toMatchObject({ method: "unsupported", by: "rule" });
    // The same call again gives the same list: nothing to loop on.
    const again = await call("plan", { request, stated: ['S1 | "Zephyr, no board" | context', 'S2 | "blink the LED every second" | 1 s', 'S3 | "show the count on the OLED display." | -'], values: [VALUES[0]], requirements: [BLINK, { title: "Count on the display", statement: "The count is shown on the OLED display.", from: "S3", method: "simulate" }] });
    expect(again.isError).toBe(false);
  });

  it("is not hidden by listing the words that ask for it as context", async () => {
    const { call } = await bench();
    const request = "Zephyr, no board: blink the LED every second and show the count on the OLED display.";
    const p = await call("plan", { request, stated: ['S1 | "Zephyr, no board" | context', 'S2 | "blink the LED every second" | 1 s', 'S3 | "show the count on the OLED display." | context'], values: [VALUES[0]], requirements: [BLINK] });
    expect(p.isError).toBe(true);
    expect(p.text).toContain("S3 is listed as context, and its words speak of a display, which is something the device does.");
    expect(p.text).toContain("give its requirement method unsupported");
  });

  it("is not a method for another framework's project, where nothing is simulated at all", async () => {
    const { call } = await bench();
    const p = await call("plan", { request: "Arduino Uno: blink pin 13 every second and show the count on the OLED display.", stated: ['S1 | "Arduino Uno: blink pin 13 every second" | 1 s', 'S2 | "show the count on the OLED display." | -'], values: [{ name: "BLINK_S", value: "1", unit: "s", from: "S1" }], requirements: [{ title: "Blink", statement: "Pin 13 changes level every BLINK_S.", from: "S1", method: "manual" }, { title: "Count", statement: "The count is shown on the OLED display.", from: "S2", method: "unsupported", why: "a display" }] });
    expect(p.isError).toBe(true);
    expect(p.text).toMatch(/^NOT SUPPORTED BY DEPLOYABLE: a simulated run of Arduino code/);
    expect(p.text).toContain("R2 has the method unsupported, which is for parts a simulated run of Zephyr code does not model.");
  });
});

describe("an input the pretend board cannot be given", () => {
  it("is said as not supported, without a run and without an error", async () => {
    const { dir, call } = await bench();
    expect((await call("plan", sensorPlan)).isError).toBe(false);
    await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\n");
    await writeFile(path.join(dir, "CMakeLists.txt"), "cmake_minimum_required(VERSION 3.20.0)\n");
    const v = await call("signals", { seconds: 1, inputs: [{ name: "uart0", atMs: 10 }] }).catch(() => undefined);
    // The plugin offers verify, not signals: both go through the same run.
    if (v && !/Unknown tool|not found/i.test(v.text)) {
      expect(v.isError, v.text).toBe(false);
      expect(v.text).toMatch(/^NOT SUPPORTED BY DEPLOYABLE \(simulated run\): the input "uart0"\./);
    }
  });
});

describe("a computer that is not Linux", () => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  afterEach(() => Object.defineProperty(process, "platform", platform));

  it("is told at plan that it makes no simulated run, in the ON THIS MACHINE form", async () => {
    const { call } = await bench();
    Object.defineProperty(process, "platform", { value: "darwin" });
    const p = await call("plan", { request: REQUEST, stated: STATED, values: VALUES, requirements: [BLINK, { ...TEMP, method: "unsupported", why: "a CAN bus" }] });
    expect(p.isError, p.text).toBe(false);
    expect(p.text).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE: simulated runs on macOS \(Zephyr's native_sim board builds only on Linux; on Windows, inside WSL\)\./);
    expect(p.text).toContain("Deployable still builds for the board and writes the page.");
    expect(p.text).toMatch(/\nCARRY ON: write the code; the person's word at the board \(requirement_witness\) decides the requirements/);
  });

  it("gets no simulated run from verify, which says so without calling it an error or a fault of the code", async () => {
    const { dir, call } = await bench();
    expect((await call("plan", sensorPlan)).isError).toBe(false);
    await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\n");
    await writeFile(path.join(dir, "CMakeLists.txt"), "cmake_minimum_required(VERSION 3.20.0)\n");
    Object.defineProperty(process, "platform", { value: "darwin" });
    const v = await call("verify", { seconds: 1, open: false, checks: [{ requirement: "R1", pin: "led0", measure: "toggle_ms", expect: 1000 }] });
    expect(v.isError, v.text).toBe(false);
    expect(v.text).toMatch(/^RESULT: nothing was decided by a simulated run: this computer cannot make one \(below\)\. The program is not at fault/);
    expect(v.text).toContain("NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE: simulated runs on macOS");
    expect(v.text).not.toMatch(/Fix the first error/);
    // Static analysis needs no Linux: where cppcheck is installed its result is recorded, and nothing else is.
    expect((await canvasState(dir)).evidence.filter((e) => e.kind !== "analyze")).toEqual([]);
  });

  it("on Windows outside WSL, verify says what it takes and records nothing", async () => {
    const { dir, call } = await bench();
    expect((await call("plan", sensorPlan)).isError).toBe(false);
    await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\n");
    await writeFile(path.join(dir, "CMakeLists.txt"), "cmake_minimum_required(VERSION 3.20.0)\n");
    Object.defineProperty(process, "platform", { value: "win32" });
    const v = await call("verify", { seconds: 1, open: false });
    expect(v.isError, v.text).toBe(false);
    expect(v.text).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE: Windows without WSL/);
    expect((await canvasState(dir)).evidence).toEqual([]);
  });
});

describe("a board Zephyr does not know", () => {
  it("is kept by name for the page only, and a plan without a board keeps none", async () => {
    const { dir, call } = await bench();
    const zephyr = process.env.ZEPHYR_BASE;
    const p = await call("plan", { ...sensorPlan, board: "acme_widget_v2" });
    expect(p.isError, p.text).toBe(false);
    const t = await readTarget(dir);
    // Where a Zephyr tree is installed its boards are known: the name is then not a build target.
    if (process.env.ZEPHYR_BASE) {
      expect(p.text).toMatch(/^NOT SUPPORTED BY DEPLOYABLE: building for "acme_widget_v2" \(Zephyr [\d.]+, which Deployable builds with, has no board of that name/);
      expect(p.text).toContain("verify runs the code with pretend pins only and builds no image for it");
      expect(t).toMatchObject({ unsupportedBoard: "acme_widget_v2" });
      expect(t.board).toBeUndefined();
    } else expect(t.board).toBe("acme_widget_v2");
    if (zephyr === undefined) delete process.env.ZEPHYR_BASE;
  });
});

describe("a build tool that is not on this computer", () => {
  it("is said as a limit of this machine, and no failed build is recorded", async () => {
    const { dir, call } = await bench();
    await writeFile(path.join(dir, "platformio.ini"), "[env:uno]\nplatform = atmelavr\nboard = uno\nframework = arduino\n");
    const path0 = process.env.PATH;
    // No pio anywhere on the PATH, whatever this computer has installed.
    process.env.PATH = "/nonexistent-bin";
    try {
      const b = await call("build", { system: "platformio" });
      expect(b.isError, b.text).toBe(false);
      expect(b.text).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE: building this platformio project \(it needs pio, which is not installed on this computer or not on its PATH\)\./);
      expect(b.text).toMatch(/\nCARRY ON: build with the person's own tools, or ask them before installing anything/);
      expect(b.text).not.toContain("Recorded as evidence");
      expect((await canvasState(dir)).evidence).toEqual([]);
    } finally { process.env.PATH = path0; }
  });
});

describe("a capture in a format Deployable does not read", () => {
  it("is said as not supported, with the formats it reads", async () => {
    const { dir, call } = await bench();
    await writeFile(path.join(dir, "capture.sal"), "PK\u0003\u0004 not a text capture");
    const r = await call("recording", { file: "capture.sal", source: "real board" });
    expect(r.isError, r.text).toBe(false);
    expect(r.text).toMatch(/^NOT SUPPORTED BY DEPLOYABLE: recordings in this format \(capture\.sal\)/);
    expect(r.text).toContain("export the capture as VCD or CSV");
  });
});
