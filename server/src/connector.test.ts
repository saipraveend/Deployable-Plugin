import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { canvasState, fingerprint, linkEvidence, readEvidence, readRequirements, recordEvidence, writeRequest } from "./canvas.js";
import { Knowledge } from "./knowledge.js";
import { buildMcp, clientAddress, narrowFacts, type BridgeOptions } from "./server.js";
import { artifactsIn, WorkspaceStore } from "./workspace.js";

/**
 * The tools as an agent run on its own meets them (the plugin: stdio, lean): what it may and may not record, and
 * what it is told. No Zephyr build is made here; runs are recorded as the bench records them.
 */

const REQUEST = "Blink the green LED twice a second and print the count on the serial port every 500 ms.";
const STATED = ['S1 | "Blink the green LED twice a second" | 2 Hz', 'S2 | "print the count on the serial port every 500 ms" | 500 ms'];
const REQS = [
  { title: "Blink", statement: "The green LED (led0) changes every BLINK_HALF_MS, a full cycle every BLINK_PERIOD_MS.", from: "S1", method: "simulate" as const },
  { title: "Count", statement: "The count is printed every PRINT_MS.", from: "S2", method: "simulate" as const },
];
const VALUES = [
  { name: "BLINK_PERIOD_MS", value: "500", unit: "ms", from: "S1" },
  { name: "BLINK_HALF_MS", value: "250", unit: "ms", from: "S1" },
  { name: "PRINT_MS", value: "500", unit: "ms", from: "S2" },
];

const base = (root: string, mount: string): BridgeOptions => ({ host: "127.0.0.1", port: 0, token: "test-token-123456", origins: [], workspaceDir: path.join(root, ".home", "workspaces"), instruments: [], allowFlash: false, allowScpiWrite: false, mounts: { default: mount }, defaultProject: "default", connector: true, lean: true, noSync: true });

async function bench(extra: Partial<BridgeOptions> = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "connector-"));
  const dir = path.join(root, "fw");
  await mkdir(dir, { recursive: true });
  return { dir, root, ...(await connect({ ...base(root, dir), ...extra })) };
}

async function connect(opts: BridgeOptions) {
  const server = buildMcp(opts);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(b);
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: { type: string; text: string }[]; isError?: boolean };
    return { text: r.content.map((c) => c.text).join("\n"), isError: Boolean(r.isError) };
  };
  return { call, client };
}

async function planned(extra: Partial<BridgeOptions> = {}) {
  const b = await bench(extra);
  const p = await b.call("plan", { request: REQUEST, stated: STATED, requirements: REQS, values: VALUES });
  expect(p.isError, p.text).toBe(false);
  await writeFile(path.join(b.dir, "prj.conf"), "CONFIG_GPIO=y\n");
  return b;
}

/** A run of the code as verify records one, with its checks decided by rule. */
async function ruledRun(dir: string, verdicts: Record<string, boolean>) {
  const ev = await recordEvidence(dir, { kind: "simulate", level: "simulated", ok: true, summary: "native_sim", command: "sim", actor: "agent", detail: { engine: "native_sim" } }, "count 1\ncount 2");
  for (const [id, pass] of Object.entries(verdicts)) await linkEvidence(dir, { requirement: id, evidence: ev.id, verdict: pass ? "pass" : "fail", note: `${pass ? "PASS" : "FAIL"} pin led0 period_ms: measured ${pass ? 500 : 1000}, required 500`, checks: [{ text: `${pass ? "PASS" : "FAIL"} pin led0 period_ms`, pass }], actor: "agent", byCheck: true });
  return ev;
}

describe("results an agent may record", () => {
  it("does not offer the agent a flag that makes its word a rule's", async () => {
    const { client } = await bench();
    const tools = (await client.listTools()).tools;
    const link = tools.find((t) => t.name === "requirement_link")!;
    expect(Object.keys((link.inputSchema as { properties: object }).properties)).not.toContain("computed");
    // Tools that write evidence or download are not marked read-only.
    for (const name of ["verify", "build", "simulate"]) expect(tools.find((t) => t.name === name)?.annotations?.readOnlyHint, name).toBe(false);
    expect(tools.find((t) => t.name === "share")).toBeUndefined();
    // The flow's own tools come first.
    expect(tools.slice(0, 2).map((t) => t.name)).toEqual(["plan", "verify"]);
    // Programming a board is asked of the person every time.
    expect(tools.find((t) => t.name === "flash")?._meta).toEqual({ "anthropic/requiresUserInteraction": true });
  });

  it("matches an output pattern against what the program printed, not the bench's report quoting the checks", async () => {
    const { dir, call } = await planned();
    const reqs = await readRequirements(dir);
    reqs[1]!.expect = "hello";
    await writeFile(path.join(dir, ".deployable", "requirements.json"), JSON.stringify({ version: 1, requirements: reqs }));
    await recordEvidence(dir, { kind: "simulate", level: "simulated", ok: true, summary: "run", command: "sim", actor: "agent", detail: {} }, "PRINTED (0 lines)\n\nCHECKS:\nFAIL lines matching /hello/ count: measured 0, required 1", "");
    const r = await call("requirement_link", { requirement: "R2" });
    expect(r.text).toContain("R2 ← E1 (emulated run): fail, decided by an automatic check");
  });

  it("refuses to turn a run that merely ran into a pass, and a judgement over a rule's failure", async () => {
    const { dir, call } = await planned();
    const ev = await ruledRun(dir, { R1: false });
    // No verdict: that the run ran says nothing about R1.
    const bare = await call("requirement_link", { requirement: "R1" });
    expect(bare.isError).toBe(true);
    expect(bare.text).toMatch(/says nothing about whether R1 holds/);
    // A pass of the agent's own over the rule's failure on the same code.
    const over = await call("requirement_link", { requirement: "R1", evidence: ev.id, verdict: "pass", note: "looks fine", computed: true });
    expect(over.isError).toBe(true);
    expect(over.text).toMatch(/failed its check in E1 on this same code/);
    const state = await canvasState(dir);
    expect(state.requirements[0]!.status).toBe("failing");
    // A judgement where no rule spoke is recorded, as a judgement.
    const judged = await call("requirement_link", { requirement: "R2", evidence: ev.id, verdict: "pass", note: "count printed" });
    expect(judged.isError).toBe(false);
    expect(judged.text).toContain("your judgement (not a rule)");
    expect((await readRequirements(dir))[1]!.links.at(-1)!.by).toBe("agent");
  });

  it("records the person's verdict as they gave it, against the image built for the board, whatever a pattern says", async () => {
    const { dir, call } = await planned();
    // R2 has an output pattern the run's output matches; the person says it does not work on the board.
    const reqs = await readRequirements(dir);
    reqs[1]!.expect = "count \\d+";
    await writeFile(path.join(dir, ".deployable", "requirements.json"), JSON.stringify({ version: 1, requirements: reqs }));
    await ruledRun(dir, { R1: true });
    const board = await recordEvidence(dir, { kind: "build", level: "host", ok: true, summary: "zephyr build succeeded", command: "zephyr build", actor: "agent", detail: { system: "zephyr", board: "nucleo_g431rb" } }, "built");
    // A trace that did not run comes later; the person's word is not about it.
    await recordEvidence(dir, { kind: "trace", level: "traced", ok: false, summary: "not traced", command: "trace", actor: "agent", detail: {} }, "Renode missing");
    const w = await call("requirement_witness", { requirement: "R2", verdict: "fail", note: "Nothing on my terminal" });
    expect(w.isError, w.text).toBe(false);
    expect(w.text).toContain(`R2 ← ${board.id} (build): fail, as the person said on the board (“Nothing on my terminal”)`);
    const link = (await readRequirements(dir))[1]!.links.at(-1)!;
    expect(link).toMatchObject({ verdict: "fail", by: "user", evidence: board.id });
    // A later simulated pass of the same code does not hide what the person saw.
    const ok = await call("requirement_witness", { requirement: "R1", verdict: "fail", note: "LED never lights" });
    expect(ok.isError).toBe(false);
    await ruledRun(dir, { R1: true });
    const view = (await canvasState(dir)).requirements[0]!;
    expect(view.status).toBe("failing");
    expect(view.level).toBe("hardware");
    expect(view.decided?.by).toBe("user");
  });

  it("tells an agent in lean mode to call plan again, not a tool it does not have", async () => {
    const b = await bench();
    const p = await b.call("plan", { request: REQUEST, stated: STATED, requirements: [REQS[0]!], values: VALUES });
    expect(p.isError).toBe(true);
    expect(p.text).toContain("Call plan again");
    const rec = await recordEvidence(b.dir, { kind: "simulate", level: "simulated", ok: true, summary: "run", command: "sim", actor: "agent", detail: {} }, "");
    const l = await b.call("requirement_link", { requirement: "R1", evidence: rec.id, verdict: "fail" });
    expect(l.isError).toBe(true);
    expect(l.text).toContain("Call plan again with a corrected list");
    expect(l.text).not.toContain("requirements_check");
  });
});

describe("the tools lean mode offers", () => {
  it("offers the chip makers' errata and search only where a knowledge source is configured", async () => {
    const names = async (extra: Partial<BridgeOptions>) => (await (await bench(extra)).client.listTools()).tools.map((t) => t.name);
    const without = await names({});
    expect(without).toContain("device_facts");
    expect(without).not.toContain("device_errata");
    expect(without).not.toContain("knowledge_search");
    const root = await mkdtemp(path.join(os.tmpdir(), "knowledge-"));
    const file = path.join(root, "knowledge.json");
    await writeFile(file, JSON.stringify({ sources: [{ id: "st", vendor: "STMicroelectronics", appliesTo: "^stm32", command: "true" }] }));
    const knowledge = await Knowledge.load(file, path.join(root, "cache"));
    const withSource = await names({ knowledge });
    expect(withSource).toEqual(expect.arrayContaining(["device_errata", "knowledge_search"]));
    // The flow's own tools still come first: a model reads the list in order.
    expect(withSource.slice(0, 3)).toEqual(["plan", "verify", "result_page"]);
    expect(withSource).not.toContain("knowledge_sources");
    await knowledge.close();
  });
});

describe("starter code", () => {
  it("lists both kinds, writes a pack with a short reply, names files of the other kind and refuses to replace the person's files", async () => {
    const b = await bench();
    const list = await b.call("starter", {});
    expect(list.text).toMatch(/Bare-metal starter code/);
    expect(list.text).toMatch(/Zephyr project files/);
    expect(list.text).toMatch(/stm32f405-baremetal/);
    await writeFile(path.join(b.dir, "prj.conf"), "CONFIG_GPIO=y\n");
    const wrote = await b.call("starter", { board: "stm32f405-baremetal" });
    expect(wrote.isError, wrote.text).toBe(false);
    expect(wrote.text).toMatch(/^Wrote .*Makefile/);
    expect(wrote.text).toMatch(/Write the application in src\/main\.c/);
    expect(wrote.text).toMatch(/also holds prj\.conf/);
    expect(wrote.text.length).toBeLessThan(2500);
    const long = await b.call("starter", { board: "stm32f405-baremetal", full: true });
    expect(long.text.length).toBeGreaterThan(wrote.text.length);
    await writeFile(path.join(b.dir, "Makefile"), "all:\n\techo mine\n");
    const refused = await b.call("starter", { board: "stm32f405-baremetal" });
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/Makefile with other content\. Nothing was written/);
    expect(await readFile(path.join(b.dir, "Makefile"), "utf8")).toMatch(/echo mine/);
  });
});

describe("plan", () => {
  it("keeps results for a list re-planned on the same request, and drops them when the request changes", async () => {
    const { dir, call } = await planned();
    await ruledRun(dir, { R1: true, R2: true });
    const again = await call("plan", { request: REQUEST, stated: STATED, requirements: REQS, values: VALUES });
    expect(again.isError).toBe(false);
    expect((await readRequirements(dir))[0]!.links).toHaveLength(1);
    const faster = REQUEST.replace("twice", "four times");
    const changed = await call("plan", { request: faster, stated: [STATED[0]!.replace("twice", "four times").replace("2 Hz", "4 Hz"), STATED[1]!], requirements: REQS, values: [{ ...VALUES[0]!, value: "250" }, { ...VALUES[1]!, value: "125" }, VALUES[2]!] });
    expect(changed.isError, changed.text).toBe(false);
    expect((await readRequirements(dir)).every((r) => r.links.length === 0)).toBe(true);
    expect((await canvasState(dir)).counts.verified).toBe(0);
  });

  it("builds for the board this plan names, and no longer for one it leaves out", async () => {
    const { dir, call } = await bench();
    const first = await call("plan", { request: REQUEST, stated: STATED, requirements: REQS, values: VALUES, board: "nucleo_g431rb", part: "STM32G431RB" });
    expect(first.text).toContain("Board: nucleo_g431rb (STM32G431RB)");
    const second = await call("plan", { request: REQUEST, stated: STATED, requirements: REQS, values: VALUES });
    expect(second.text).toContain("The board nucleo_g431rb given before is not in this plan");
    expect(second.text).toContain("No board named");
    expect(JSON.parse(await readFile(path.join(dir, ".deployable", "target.json"), "utf8"))).toEqual({});
  });

  it("finds a project by its folder, and reopens the folder a plan opened after the bench restarts", async () => {
    const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "connector-")));
    const was = process.cwd();
    process.chdir(root);
    try {
      const first = await connect(base(root, root));
      const p = await first.call("plan", { folder: "fw/blink", request: REQUEST, stated: STATED, requirements: REQS, values: VALUES });
      expect(p.isError, p.text).toBe(false);
      const page = path.join(root, "fw", "blink", ".deployable", "result.html");
      // A resumed session: a new bench, with no project named.
      const second = await connect(base(root, root));
      expect((await second.call("result_page", {})).text).toContain(page);
      // An agent that names the folder reaches it too.
      const third = await connect({ ...base(root, root), workspaceDir: path.join(root, ".other", "workspaces") });
      const named = await third.call("result_page", { project: "fw/blink" });
      expect(named.isError, named.text).toBe(false);
      expect(named.text).toContain(page);
      const unknown = await third.call("result_page", { project: "no-such-project" });
      expect(unknown.isError).toBe(true);
      expect(unknown.text).toContain('No project "no-such-project"');
      expect(unknown.text).not.toContain("synced");
    } finally {
      process.chdir(was);
    }
  });
});

describe("the canvas", () => {
  it("gives every evidence entry its own number when steps finish together", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "canvas-"));
    const made = await Promise.all(Array.from({ length: 12 }, (_, i) => recordEvidence(dir, { kind: "analyze", level: "host", ok: true, summary: `step ${i}`, command: "x", actor: "agent", detail: {} }, `output ${i}`)));
    expect(new Set(made.map((e) => e.id)).size).toBe(12);
    for (const e of made) expect(await readFile(path.join(dir, ".deployable", "evidence", `${e.id}.log`), "utf8")).toBe(`output ${e.summary.slice(5)}`);
  });

  it("keeps both of two verdicts given at once", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "canvas-"));
    await writeRequest(dir, { request: REQUEST, stated: STATED });
    await writeFile(path.join(dir, ".deployable", "requirements.json"), JSON.stringify({ version: 1, requirements: [1, 2, 3].map((n) => ({ id: `R${n}`, title: `T${n}`, statement: "s", method: "manual", links: [], createdAt: "" })) }));
    await recordEvidence(dir, { kind: "simulate", level: "simulated", ok: true, summary: "run", command: "sim", actor: "agent", detail: {} }, "");
    await Promise.all(["R1", "R2", "R3"].map((id) => linkEvidence(dir, { requirement: id, verdict: "pass", actor: "user" })));
    expect((await readRequirements(dir)).map((r) => r.links.length)).toEqual([1, 1, 1]);
  });

  it("is not put out of date by a README, and refuses an empty answer rather than renumbering the rest", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "canvas-"));
    await writeFile(path.join(dir, "main.c"), "int main(void) { return 0; }\n");
    const before = await fingerprint(dir);
    await writeFile(path.join(dir, "README.md"), "# Blinky\n");
    await writeFile(path.join(dir, "notes.txt"), "notes\n");
    expect(await fingerprint(dir)).toBe(before);
    await writeFile(path.join(dir, "main.c"), "int main(void) { return 1; }\n");
    expect(await fingerprint(dir)).not.toBe(before);
    await expect(writeRequest(dir, { request: REQUEST, answers: [{ question: "Which LED?", answer: " " }, { question: "Colour?", answer: "green" }] })).rejects.toThrow(/Answer A1 is empty/);
  });
});

describe("a build's files", () => {
  it("lists the images that go on a board, newest first, without Zephyr's intermediate ones", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "artifacts-"));
    await mkdir(path.join(dir, "build", "zephyr"), { recursive: true });
    for (const f of ["zephyr_pre0.elf", "zephyr_pre1.elf", "zephyr.elf", "zephyr.hex", "zephyr.bin"]) await writeFile(path.join(dir, "build", "zephyr", f), f);
    const listed = (await artifactsIn(dir)).map((a) => a.path).sort();
    expect(listed).toEqual(["build/zephyr/zephyr.bin", "build/zephyr/zephyr.elf", "build/zephyr/zephyr.hex"].map((p) => p.split("/").join(path.sep)));
  });
});

describe("a synced workspace", () => {
  it("does not prune the person's files through a folder that became a link leading out", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "prune-"));
    const outside = path.join(root, "mine");
    await mkdir(outside, { recursive: true });
    await writeFile(path.join(outside, "main.c"), "the person's own file\n");
    const store = new WorkspaceStore(path.join(root, "ws"));
    await store.sync("p", [{ path: "src/main.c", content: "x" }], false);
    const dir = store.projectDir("p");
    // A build replaces src with a link to the person's folder; the next sync no longer has src/main.c.
    await rm(path.join(dir, "src"), { recursive: true });
    await symlink(outside, path.join(dir, "src"));
    await store.sync("p", [{ path: "other.c", content: "y" }], true);
    expect(await readFile(path.join(outside, "main.c"), "utf8")).toBe("the person's own file\n");
  });
});

describe("the bench's guard on guessed tokens", () => {
  it("believes a forwarded address only behind the bench's own proxy", () => {
    const req = { headers: { "x-forwarded-for": "203.0.113.9" }, socket: { remoteAddress: "127.0.0.1" } } as unknown as Parameters<typeof clientAddress>[0];
    expect(clientAddress(req)).toBe("127.0.0.1");
    expect(clientAddress(req, true)).toBe("203.0.113.9");
  });
});

describe("the facts of a chip, cut down to what the code uses", () => {
  const facts = {
    part: "STM32G431RB", device: "STM32G431RBTx", peripherals: ["TIM2", "TIM3", "USART2", "ADC1"],
    pins: { PA2: ["TIM2_CH3", "USART2_TX"], PA5: ["TIM2_CH1", "SPI1_SCK"], PB4: ["TIM3_CH1"], PC13: ["RTC_TAMP1"] },
    af: { PA2: { TIM2_CH3: 1, USART2_TX: 7 }, PB4: { TIM3_CH1: 2 } },
    widths: { "TIM2.ARR": 32, "TIM3.ARR": 16 }, enables: { TIM2: "APB1ENR1.TIM2EN", ADC1: "AHB2ENR.ADC12EN" },
    missing: [], sources: [],
  } as unknown as Parameters<typeof narrowFacts>[0];

  it("keeps the peripherals named, the pins that carry their signals, and the pins named", () => {
    const n = narrowFacts(facts, ["tim2", "PC13"]);
    expect(n.peripherals).toEqual(["TIM2"]);
    expect(n.pins).toEqual({ PA2: ["TIM2_CH3"], PA5: ["TIM2_CH1"], PC13: ["RTC_TAMP1"] });
    expect(n.widths).toEqual({ "TIM2.ARR": 32 });
    expect(n.enables).toEqual({ TIM2: "APB1ENR1.TIM2EN" });
    expect(Object.keys(n.af ?? {})).toEqual(["PA2"]);
    expect(n.missing).toEqual([]);
  });

  it("says which names the chip does not have, and leaves the facts whole when nothing is asked", () => {
    expect(narrowFacts(facts, ["TIM17"]).missing.join(" ")).toMatch(/TIM17: no such peripheral or pin on STM32G431RBTx/);
    expect(narrowFacts(facts, undefined)).toBe(facts);
  });
});

describe("an emulator run that never started", () => {
  it("is not recorded as evidence, so it cannot be linked as a failed run", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "dp-sim-"));
    await mkdir(path.join(dir, "build"), { recursive: true });
    await writeFile(path.join(dir, "build", "firmware.elf"), "\x7fELF");
    const { Engine } = await import("./engine.js");
    const engine = new Engine({ allowFlash: false } as ConstructorParameters<typeof Engine>[0]);
    const refused = await engine.simulate(dir, { engine: "qemu", machine: "Not A Machine!" });
    expect(refused.ok).toBe(false);
    expect(refused.report).toMatch(/Invalid QEMU machine name/);
    expect(refused.evidence).toBeUndefined();
    expect(await readEvidence(dir)).toEqual([]);
    await rm(dir, { recursive: true, force: true });
  });
});
