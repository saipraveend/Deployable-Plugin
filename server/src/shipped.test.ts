import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BRIDGE_VERSION } from "./server.js";

const read = (f: string) => readFileSync(f, "utf8");
const json = (f: string) => JSON.parse(read(f)) as Record<string, never> & { version: string; plugins: { name: string; version: string }[]; packages: Record<string, { version: string }> };
const shipped = () => readdirSync("plugin", { recursive: true }).map(String).filter((f) => statSync(path.join("plugin", f)).isFile());

describe("what is in the plugin folder", () => {
  it("has one version everywhere", () => {
    const lock = json("package-lock.json");
    const all = { source: BRIDGE_VERSION, package: json("package.json").version, lock: lock.version, lockRoot: lock.packages[""]!.version, plugin: json("plugin/.claude-plugin/plugin.json").version, marketplace: json(".claude-plugin/marketplace.json").plugins.find((p) => p.name === "deployable")!.version, readme: /Beta (\d+\.\d+\.\d+)/.exec(read("README.md"))?.[1], changelog: /^## (\d+\.\d+\.\d+) \(\d{4}-\d\d-\d\d\)$/m.exec(read("CHANGELOG.md"))?.[1], server: /BRIDGE_VERSION = "([^"]+)"/.exec(read("plugin/server/server.mjs"))?.[1] };
    expect(new Set(Object.values(all)), JSON.stringify(all)).toEqual(new Set(["0.11.1"]));
  });
  it("has no bench over HTTP, no model relay and no pages shared from it", () => {
    for (const f of ["bridge", "llm", "session", "share"]) expect(existsSync(`plugin/server/${f}.mjs`), f).toBe(false);
    const code = shipped().filter((f) => /\.(?:mjs|cjs|js|sh)$/.test(f) && !/^server\/(?:vendor|esp)\//.test(f.split(path.sep).join("/")));
    expect(code.length).toBeGreaterThan(50);
    for (const f of code) {
      const text = read(path.join("plugin", f));
      expect(text, f).not.toMatch(/openrouter/i);
      expect(text, f).not.toMatch(/BENCH_TOKEN|DEPLOYABLE_BRIDGE_TOKEN|bridge-token/);
    }
    expect(shipped().some((f) => /mcp-server-streamableHttp/.test(f))).toBe(false);
  });
  it("starts over stdin and stdout only", () => {
    for (const args of [[], ["--port", "7339"], ["--host", "0.0.0.0"]]) {
      const r = spawnSync("node", ["plugin/deployable-connector.cjs", ...args], { encoding: "utf8", timeout: 8000, input: "" });
      expect(r.status, args.join(" ")).toBe(1);
      expect(r.stderr).toMatch(/--stdio|Unknown option/);
    }
  });
  it("still reaches a person's bench instruments over stdin and stdout", async () => {
    const p = spawn("node", ["plugin/deployable-connector.cjs", "--stdio", "--sim", "--instrument", "psu=tcp://127.0.0.1:5025"], { stdio: ["pipe", "pipe", "pipe"] });
    let said = "";
    p.stderr.on("data", (d) => { said += d; });
    const reply = await new Promise<string>((done) => {
      let out = "";
      p.stdout.on("data", (d) => { out += d; if (out.includes('"id":2') && out.endsWith("\n")) done(out); });
      p.on("exit", () => done(out));
      const send = (m: object) => p.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
      send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
      send({ method: "notifications/initialized" });
      send({ id: 2, method: "tools/list", params: {} });
    });
    p.kill();
    expect(reply, said).toContain('"scpi_query"');
  });
});
