import { spawn, spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The command line is tried as a person starts it: the program is built once into a folder of this run and started
// with a home of its own, so nothing of this machine's ~/.deployable is read or written.
let dir = "";
let cli = "";
let plugin = "";
const homes: string[] = [];
const home = async () => { const h = await mkdtemp(path.join(dir, "home-")); homes.push(h); return h; };
const env = (h: string, extra: Record<string, string> = {}) => {
  const e: Record<string, string | undefined> = { ...process.env, HOME: h, USERPROFILE: h, ...extra };
  for (const k of ["BENCH_TOKEN", "DEPLOYABLE_BRIDGE_TOKEN", "OPENROUTER_API_KEY", "BENCH_RUN_AS"]) if (!(k in extra)) delete e[k];
  return e as NodeJS.ProcessEnv;
};
const freePort = () => new Promise<number>((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => ok(p)); }); });

/** Starts the bridge with its output going to a pipe (as under a service manager), and gives what it printed once it listens. */
async function banner(h: string, extra: Record<string, string> = {}): Promise<string> {
  const port = await freePort();
  const child = spawn(process.execPath, [cli, "--port", String(port)], { env: env(h, extra), stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (d: Buffer) => { out += d.toString(); });
  child.stderr.on("data", (d: Buffer) => { out += d.toString(); });
  try {
    for (let i = 0; i < 200 && !/Models {5}/.test(out) && child.exitCode === null; i++) await new Promise((r) => setTimeout(r, 50));
    return out;
  } finally {
    child.kill("SIGKILL");
    await new Promise((r) => child.once("exit", r));
  }
}

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "deployable-cli-"));
  cli = path.join(dir, "cli.cjs");
  plugin = path.join(dir, "plugin.cjs");
  await build({ entryPoints: [path.resolve("server/src/cli.ts")], bundle: true, platform: "node", format: "cjs", target: "node20", external: ["serialport"], outfile: cli, logLevel: "silent" });
  await build({ entryPoints: [path.resolve("server/src/plugin.ts")], bundle: true, platform: "node", format: "cjs", target: "node20", external: ["serialport"], outfile: plugin, logLevel: "silent" });
}, 120_000);
afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

describe("the bridge's token", () => {
  it("is not taken from the command line, and the refusal names the way to set it", async () => {
    for (const args of [["--token", "x"], ["--token=x"], ["--host", "0.0.0.0", "--public-url", "https://bench.example", "--token", "s3cret"]]) {
      const r = spawnSync(process.execPath, [cli, ...args], { env: env(await home()), encoding: "utf8", timeout: 30_000 });
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(/--token is not accepted/);
      expect(r.stderr).toMatch(/DEPLOYABLE_BRIDGE_TOKEN/);
      expect(r.stdout + r.stderr).not.toMatch(/s3cret/);
    }
    const help = spawnSync(process.execPath, [cli, "--help"], { env: env(await home()), encoding: "utf8", timeout: 30_000 });
    expect(help.stdout).not.toMatch(/--token <secret>/);
    expect(help.stdout).toMatch(/DEPLOYABLE_BRIDGE_TOKEN/);
  });

  it("is not printed when the output is not a terminal, and is kept for the person alone", async () => {
    const h = await home();
    // A folder left by an earlier version, open to other accounts.
    await mkdir(path.join(h, ".deployable"), { mode: 0o755 });
    await chmod(path.join(h, ".deployable"), 0o755);
    const out = await banner(h);
    expect(out).toMatch(/Deployable Bridge/);
    const token = (await readFile(path.join(h, ".deployable", "bridge-token"), "utf8")).trim();
    expect(token.length).toBeGreaterThanOrEqual(24);
    expect(out).not.toContain(token);
    expect(out).toMatch(/Token {6}stored in .*bridge-token \(not shown: output is not a terminal\)/);
    expect(out).not.toMatch(/token=/);
    if (process.platform === "win32") return;
    expect((await stat(path.join(h, ".deployable"))).mode & 0o777).toBe(0o700);
    expect((await stat(path.join(h, ".deployable", "bridge-token"))).mode & 0o777).toBe(0o600);
    expect((await stat(path.join(h, ".deployable", "workspaces"))).mode & 0o777).toBe(0o700);
  });

  it("set in the environment is used and never printed", async () => {
    const h = await home();
    const out = await banner(h, { DEPLOYABLE_BRIDGE_TOKEN: "env-token-5d2c9b7e41aa" });
    expect(out).toMatch(/Token {6}set in the environment \(not shown\)/);
    expect(out).not.toContain("env-token-5d2c9b7e41aa");
    expect(await readFile(path.join(h, ".deployable", "bridge-token"), "utf8").catch(() => "none")).toBe("none");
  });
});

describe("the knowledge check", () => {
  it("reads the person's ~/.deployable/knowledge.json, and nothing from a ~/data folder", async () => {
    const h = await home();
    await mkdir(path.join(h, "data"));
    await writeFile(path.join(h, "data", "knowledge.json"), JSON.stringify({ sources: [{ id: "other", vendor: "FromDataFolder", appliesTo: "^stm32", url: "https://127.0.0.1:9/mcp" }] }));
    const r = spawnSync(process.execPath, [plugin, "--knowledge-check", "STM32G431RB"], { env: env(h), encoding: "utf8", timeout: 60_000 });
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/No source covers "STM32G431RB"\. Configured: none/);
    expect(r.stdout + r.stderr).not.toMatch(/FromDataFolder/);
    expect(await readFile(path.join(h, "data", "knowledge-probe.txt"), "utf8").catch(() => "none")).toBe("none");
  });
});

describe("what the command line says", () => {
  it("points at nothing outside this repository", async () => {
    const source = await readFile(path.resolve("server/src/cli.ts"), "utf8");
    expect(source).not.toMatch(/deploy\/bench|ToolRouter|deployable-eval|homedir\(\), "data"/);
  });
});
