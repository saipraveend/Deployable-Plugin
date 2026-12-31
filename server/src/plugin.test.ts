import { spawn, spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The command line is tried as Claude Code starts it: the program is built once into a folder of this run and started
// with a home of its own, so nothing of this machine's ~/.deployable is read or written.
let dir = "";
let plugin = "";
const home = () => mkdtemp(path.join(dir, "home-"));
const env = (h: string): NodeJS.ProcessEnv => ({ ...process.env, HOME: h, USERPROFILE: h });

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "deployable-plugin-"));
  plugin = path.join(dir, "plugin.cjs");
  await build({ entryPoints: [path.resolve("server/src/plugin.ts")], bundle: true, platform: "node", format: "cjs", target: "node20", external: ["serialport"], outfile: plugin, logLevel: "silent" });
}, 120_000);
afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

describe("the plugin's command line", () => {
  it("looks makers' servers up in the person's ~/.deployable/knowledge.json, and in no ~/data folder", async () => {
    const h = await home();
    await mkdir(path.join(h, "data"));
    await writeFile(path.join(h, "data", "knowledge.json"), JSON.stringify({ sources: [{ id: "other", vendor: "FromDataFolder", appliesTo: "^stm32", url: "https://127.0.0.1:9/mcp" }] }));
    const r = spawnSync(process.execPath, [plugin, "--knowledge-check", "STM32G431RB"], { env: env(h), encoding: "utf8", timeout: 60_000 });
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/No source covers "STM32G431RB"\. Configured: none/);
    expect(r.stdout + r.stderr).not.toMatch(/FromDataFolder/);
  });

  it("does not start without --stdio, and refuses an option it does not know", async () => {
    const h = await home();
    for (const [args, why] of [[[], /Start it with --stdio/], [["--port", "80"], /Unknown option --port/]] as const) {
      const r = spawnSync(process.execPath, [plugin, ...args], { env: env(h), encoding: "utf8", timeout: 30_000 });
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(why);
    }
  });

  it.skipIf(process.platform === "win32")("closes ~/.deployable to other accounts, also one that was open to them", async () => {
    const h = await home();
    const own = path.join(h, ".deployable");
    await mkdir(own);
    await chmod(own, 0o755);
    const child = spawn(process.execPath, [plugin, "--stdio", "--lean"], { env: env(h), cwd: h, stdio: ["pipe", "ignore", "pipe"] });
    try {
      await new Promise<void>((ok, no) => {
        let said = "";
        child.stderr.on("data", (d: Buffer) => { said += d.toString(); if (/on stdio/.test(said)) ok(); });
        child.once("exit", () => no(new Error(said)));
      });
      expect((await stat(own)).mode & 0o777).toBe(0o700);
      expect((await stat(path.join(own, "workspaces"))).mode & 0o777).toBe(0o700);
    } finally {
      child.removeAllListeners("exit");
      child.kill("SIGKILL");
    }
  });
});
