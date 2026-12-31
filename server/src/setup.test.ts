import { mkdirSync, mkdtempSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DOWNLOAD_QUESTION } from "./agree.js";
import { ensureRenode, ensureZephyr, prepareZephyr } from "./build.js";
import { buildMcp, type BridgeOptions } from "./server.js";

/** Nothing large is downloaded before the person said yes: the installer here is a stand-in that logs each run. */
describe.skipIf(process.platform !== "linux")("a download the person has not agreed to", () => {
  const before = { ...process.env }, argv = process.argv[1]!;
  let dir: string, log: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "setup-"));
    log = path.join(dir, "runs.log");
    for (const n of ["zephyr", "renode"]) writeFileSync(path.join(dir, `install-${n}.sh`), `echo "${n} $*" >> "${log}"\nexit 1\n`);
    process.argv[1] = path.join(dir, "deployable-connector.cjs");
    for (const k of ["ZEPHYR_BASE", "DEPLOYABLE_DOWNLOADS"]) delete process.env[k];
    Object.assign(process.env, { HOME: dir, DEPLOYABLE_ZEPHYR_DIR: path.join(dir, "none"), DEPLOYABLE_RENODE_DIR: path.join(dir, "norenode"), PATH: "/usr/bin:/bin" });
  });
  afterEach(() => { process.argv[1] = argv; for (const k of Object.keys(process.env)) if (!(k in before)) delete process.env[k]; Object.assign(process.env, before); });
  const ran = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => l.trim()) : []);
  const connect = async () => {
    const work = path.join(dir, "work", "fw");
    mkdirSync(work, { recursive: true });
    writeFileSync(path.join(work, "fw.ino"), "void setup() {}\nvoid loop() {}\n");
    const server = buildMcp({ workspaceDir: path.join(dir, "ws"), mounts: { fw: work }, instruments: [], allowFlash: true, allowScpiWrite: false, token: "", origins: [], connector: true, lean: true, noSync: true } as unknown as BridgeOptions);
    const client = new Client({ name: "t", version: "1" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    return { client, call: async (name: string, args: object) => ((await client.callTool({ name, arguments: args as Record<string, unknown> })).content as { text: string }[]).map((c) => c.text).join("\n") };
  };

  it("does not start, and says what it is and how the person is asked", async () => {
    for (const said of [await ensureZephyr(), await ensureRenode()]) expect(said).toMatch(/SETUP NEEDED.*Nothing was downloaded.*call download_tools/is);
    expect(prepareZephyr("rpi_pico2/rp2350a/m33").join()).toContain("Zephyr");
    await new Promise((r) => setTimeout(r, 300));
    expect(ran()).toEqual([]);
  });
  it("is asked about by a tool of its own, which Claude Code puts to the person every time, and only then starts", async () => {
    const { client, call } = await connect();
    const tool = (await client.listTools()).tools.find((t) => t.name === "download_tools");
    expect(tool?._meta).toMatchObject({ "anthropic/requiresUserInteraction": true });
    expect(tool?.description).toMatch(/750 MB/);
    // The card itself says what is agreed to: the words are fixed, and shown with the call.
    expect(JSON.stringify(tool?.inputSchema)).toContain(DOWNLOAD_QUESTION);
    expect(await call("download_tools", {})).toMatch(/download/);
    expect(ran()).toEqual([]);
    const refused = await call("verify", { project: "fw" });
    expect(refused).toMatch(/SETUP NEEDED/);
    expect(refused).not.toMatch(/NOT SUPPORTED|could not be installed/);
    expect(ran()).toEqual([]);
    expect(await call("download_tools", { download: DOWNLOAD_QUESTION })).toMatch(/being downloaded now/);
    await expect.poll(ran).toEqual(["zephyr"]);
    // Said once for this computer.
    expect(await ensureRenode()).not.toMatch(/SETUP NEEDED/);
    expect(ran()).toContain("renode");
  });
  it("is not asked about on a temporary machine of Claude's own, where no tool that asks is offered", async () => {
    Object.assign(process.env, { CLAUDE_CODE_REMOTE: "true", CLAUDE_CODE_REMOTE_ENVIRONMENT_TYPE: "cloud_default", CLAUDE_CODE_CONTAINER_ID: "container_x" });
    const { client } = await connect();
    expect((await client.listTools()).tools.map((t) => t.name)).not.toContain("download_tools");
    expect(client.getInstructions()).toMatch(/say so in one short line.*do not ask/i);
    expect(await ensureRenode()).not.toMatch(/SETUP NEEDED/);
    expect(ran()).toEqual(["renode"]);
  });
  it("is not asked about where the computer's owner set it beforehand", async () => {
    process.env.DEPLOYABLE_DOWNLOADS = "yes";
    expect(await ensureRenode()).not.toMatch(/SETUP NEEDED/);
    expect(ran()).toEqual(["renode"]);
  });
});

describe("what each tool says of itself", () => {
  it("has a title for people, and says whether it only reads", async () => {
    for (const lean of [true, false]) {
      const server = buildMcp({ workspaceDir: mkdtempSync(path.join(tmpdir(), "titles-")), mounts: {}, instruments: [], allowFlash: true, allowScpiWrite: true, trace: true, token: "", origins: [], connector: lean, lean } as unknown as BridgeOptions);
      const client = new Client({ name: "t", version: "1" });
      const [a, b] = InMemoryTransport.createLinkedPair();
      await Promise.all([server.connect(a), client.connect(b)]);
      const tools = (await client.listTools()).tools;
      expect(tools.length).toBeGreaterThan(15);
      for (const t of tools) {
        expect(t.annotations?.title, t.name).toMatch(/^[A-Z][A-Za-z' ]{3,60}$/);
        expect([typeof t.annotations?.readOnlyHint, t.annotations?.readOnlyHint || typeof t.annotations?.destructiveHint], t.name).toEqual(["boolean", expect.anything()]);
        expect(t.name.length).toBeLessThanOrEqual(64);
      }
    }
  });
});
