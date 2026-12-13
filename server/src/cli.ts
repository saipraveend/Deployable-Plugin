#!/usr/bin/env node
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { stopAllRuns } from "./exec.js";
import { Knowledge } from "./knowledge.js";
import { parseInstrument, type Instrument } from "./scpi.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { BRIDGE_VERSION, buildMcp, createBridge } from "./server.js";
import { selfTest } from "./selftest.js";
import { startSimulatedBench } from "./sim.js";

const HELP = `deployable-bridge ${BRIDGE_VERSION}
Gives Deployable access to the toolchains, serial ports and instruments on this machine.

Usage: deployable-bridge [options]

  --port <n>              Port to listen on (default 7337)
  --host <addr>           Address to bind (default 127.0.0.1; keep it on loopback)
  --token <secret>        Access token (default: generated once, stored in ~/.deployable/bridge-token)
  --studio <url>          Where your Deployable studio is served (default https://deployable.tech)
  --public-url <url>      Run as a hosted bench: the https address people reach this bridge at, through
                          a proxy that terminates TLS (e.g. https://bench.example.com). Use with --host 0.0.0.0
  --origin <url>          Extra browser origin allowed to connect (repeatable)
  --instrument <spec>     Bench instrument as name=tcp://host[:port] (repeatable; port defaults to 5025)
  --workspace-dir <dir>   Where projects are written and built (default ~/.deployable/workspaces)
  --knowledge <file>      Chip makers' MCP servers to look documentation up in (default: knowledge.json beside the projects folder)
  --knowledge-check [board] [question]  Connect to the configured vendor servers, show their tools, and run one search
  --knowledge-probe [board]  Try every vendor tool with the questions a run asks and their argument variants; writes knowledge-probe.txt
  --stdio                 Speak MCP over stdin/stdout instead of HTTP, for use inside Claude Code,
                          Claude Desktop, Cursor and other agents. Builds the current directory.
  --lean                  With --stdio: offer only the tools a firmware request needs, to keep the
                          model's cost per step low. The Claude Code plugin starts the bridge this way.
  --mount <name=dir>      Expose an existing directory as a project (repeatable). With --stdio the
                          current directory is mounted as "default" unless you mount something else.
  --self-test             Check that this machine can build, analyse and emulate real firmware, then exit
  --sim                   Add a simulated oscilloscope and power supply for trying things out
  --no-flash              Refuse to program devices
  --no-scpi-write         Refuse instrument commands that change state
  --no-trace              Do not offer the register trace (it starts the emulator for each call)
  -h, --help              Show this help

The bridge runs build files (Makefiles, CMake, build scripts) written by an AI model.
Run it as an unprivileged user, or inside a container or VM, if that concerns you.
`;

async function main() {
  const argv = process.argv.slice(2);
  // Secrets come from the environment, never the command line: a command line can be read by every process on the
  // machine, and builds run code an AI model wrote. They are read first, then the process steps down from root
  // (on a hosted bench) and forgets them, before anything else happens, in every mode including --self-test.
  const envToken = (process.env.BENCH_TOKEN ?? process.env.DEPLOYABLE_BRIDGE_TOKEN ?? "").trim();
  const modelKey = process.env.OPENROUTER_API_KEY?.trim() || undefined;
  dropPrivileges();
  for (const k of ["BENCH_TOKEN", "DEPLOYABLE_BRIDGE_TOKEN", "OPENROUTER_API_KEY"]) delete process.env[k];
  const home = path.join(os.homedir(), ".deployable");
  const o = {
    port: 7337,
    host: "127.0.0.1",
    token: "",
    studio: "https://deployable.tech",
    publicUrl: undefined as string | undefined,
    origins: ["https://deployable.tech", "https://www.deployable.tech", "http://localhost:3000", "http://127.0.0.1:3000"],
    instruments: [] as Instrument[],
    workspaceDir: path.join(home, "workspaces"),
    sim: false,
    stdio: false,
    lean: false,
    mounts: {} as Record<string, string>,
    allowFlash: true,
    allowScpiWrite: true,
    trace: true,
    knowledgeFile: undefined as string | undefined,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const value = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === "-h" || a === "--help") return void process.stdout.write(HELP);
    else if (a === "--self-test") return void process.exit((await selfTest()) ? 0 : 1);
    else if (a === "--knowledge-probe") {
      const target = argv[i + 1] ?? "STM32G431RB stm32g4-nucleo-g431rb";
      const data = path.join(os.homedir(), "data");
      const file = o.knowledgeFile ?? path.join(existsSync(data) ? data : path.join(os.homedir(), ".deployable"), "knowledge.json");
      const k = await Knowledge.load(existsSync(file) ? file : undefined, path.join(path.dirname(file), "knowledge-cache"));
      const report = (await k.probe(target)).join("\n");
      await k.close();
      const out = path.join(path.dirname(file), "knowledge-probe.txt");
      await writeFile(out, report + "\n");
      console.log(report);
      console.error(`\nSaved to ${out}`);
      return void process.exit(0);
    }
    else if (a === "--knowledge-check") {
      // deployable-bridge --knowledge-check "<board MCU or id>" "<question>"
      const target = argv[i + 1] ?? "STM32G431RB stm32g4-nucleo-g431rb";
      const query = argv[i + 2] ?? "STM32G431RB USART transmit configuration";
      const data = path.join(os.homedir(), "data");
      const file = o.knowledgeFile ?? path.join(existsSync(data) ? data : path.join(os.homedir(), ".deployable"), "knowledge.json");
      const k = await Knowledge.load(existsSync(file) ? file : undefined, path.join(path.dirname(file), "knowledge-cache"));
      console.log((await k.check(target, query)).join("\n"));
      await k.close();
      return void process.exit(0);
    }
    else if (a === "--port") o.port = Number(value());
    else if (a === "--host") o.host = value();
    else if (a === "--token") o.token = value();
    else if (a === "--studio") {
      o.studio = value().replace(/\/+$/, "");
      o.origins.push(new URL(o.studio).origin);
    } else if (a === "--public-url") {
      const u = new URL(value());
      if (u.protocol !== "https:") throw new Error("--public-url must be an https:// address");
      o.publicUrl = u.origin;
    } else if (a === "--origin") o.origins.push(value().replace(/\/+$/, ""));
    else if (a === "--instrument") o.instruments.push(parseInstrument(value()));
    else if (a === "--workspace-dir") o.workspaceDir = path.resolve(value());
    else if (a === "--knowledge") o.knowledgeFile = path.resolve(value());
    else if (a === "--sim") o.sim = true;
    else if (a === "--stdio") o.stdio = true;
    else if (a === "--lean") o.lean = true;
    else if (a === "--mount") {
      const m = /^([A-Za-z0-9][A-Za-z0-9_-]{0,63})=(.+)$/.exec(value());
      if (!m) throw new Error("--mount expects name=directory");
      o.mounts[m[1]!] = path.resolve(m[2]!);
    }
    else if (a === "--no-flash") o.allowFlash = false;
    else if (a === "--no-scpi-write") o.allowScpiWrite = false;
    else if (a === "--no-trace") o.trace = false;
    else throw new Error(`Unknown option ${a}. Try --help.`);
  }
  if (!Number.isInteger(o.port) || o.port < 1 || o.port > 65535) throw new Error("Invalid --port");

  if (o.stdio) {
    // stdout carries the protocol, so nothing else may be written to it.
    if (Object.keys(o.mounts).length === 0) o.mounts.default = process.cwd();
    const names = Object.keys(o.mounts);
    if (o.sim) o.instruments.push(...(await startSimulatedBench()).instruments);
    await mkdir(o.workspaceDir, { recursive: true });
    // Chip makers' knowledge sources, as for a bench: --knowledge <file>, or knowledge.json beside the projects
    // folder (~/.deployable/knowledge.json). A file that cannot be read is reported and the server starts without it.
    const knowledgeFile = o.knowledgeFile ?? (existsSync(path.join(path.dirname(o.workspaceDir), "knowledge.json")) ? path.join(path.dirname(o.workspaceDir), "knowledge.json") : undefined);
    const knowledge = await Knowledge.load(knowledgeFile, path.join(path.dirname(o.workspaceDir), "knowledge-cache")).catch((e: Error) => {
      console.error(`Knowledge sources not loaded from ${knowledgeFile}: ${e.message}`);
      return undefined;
    });
    const server = buildMcp({ ...o, defaultProject: names.length === 1 ? names[0] : undefined, noSync: true, connector: true, knowledge });
    await server.connect(new StdioServerTransport());
    console.error(`deployable-bridge ${BRIDGE_VERSION} on stdio; projects: ${names.map((n) => `${n}=${o.mounts[n]}`).join(", ")}${knowledge?.list().length ? `; knowledge: ${knowledge.list().map((k) => k.vendor).join(", ")}` : ""}`);
    // When the session that started this process ends, the builds, simulations and emulators it started end with
    // it: a background build or a native_sim run left behind would keep a core busy for nothing. Vendor servers the
    // knowledge look-ups started are closed too. The wait is a few seconds: the SDK closes a vendor server's input,
    // waits 2 s, sends SIGTERM, waits 2 s more, then SIGKILL, so a stuck one is ended and cannot hold the exit.
    let quitting = false;
    const quit = () => {
      if (quitting) return;
      quitting = true;
      stopAllRuns();
      void Promise.race([knowledge?.close(), new Promise((r) => setTimeout(r, 5000).unref())]).finally(() => process.exit(0));
    };
    process.stdin.on("end", quit);
    process.stdin.on("close", quit);
    process.on("SIGINT", quit);
    process.on("SIGTERM", quit);
    return;
  }

  if (!o.token) o.token = envToken;
  if (!o.token) {
    const file = path.join(home, "bridge-token");
    try {
      o.token = (await readFile(file, "utf8")).trim();
    } catch { /* first run */ }
    if (!o.token) {
      o.token = randomBytes(24).toString("base64url");
      await mkdir(home, { recursive: true });
      await writeFile(file, o.token + "\n", { mode: 0o600 });
    }
  }
  if (o.sim) o.instruments.push(...(await startSimulatedBench()).instruments);
  await mkdir(o.workspaceDir, { recursive: true });

  // A hosted bench has no board and usually no instruments; it offers only what it can do.
  // A model key in the environment turns on the free-model relay; it is never printed or passed on.
  // Chip makers' knowledge sources: --knowledge <file>, or knowledge.json next to the projects when it exists.
  const knowledgeFile = o.knowledgeFile ?? (existsSync(path.join(path.dirname(o.workspaceDir), "knowledge.json")) ? path.join(path.dirname(o.workspaceDir), "knowledge.json") : undefined);
  const knowledge = await Knowledge.load(knowledgeFile, path.join(path.dirname(o.workspaceDir), "knowledge-cache"));
  const server = createBridge({ ...o, benchOnly: Boolean(o.publicUrl), modelKey, knowledge });
  server.on("error", (err) => {
    console.error(`Could not start: ${err.message}`);
    process.exit(1);
  });
  server.listen(o.port, o.host, () => {
    const endpoint = o.publicUrl ? `${o.publicUrl}/mcp` : `http://${o.host === "0.0.0.0" ? "127.0.0.1" : o.host}:${o.port}/mcp`;
    const lines = [
      "",
      `  Deployable Bridge ${BRIDGE_VERSION}`,
      "",
      `  Endpoint   ${endpoint}`,
      // A hosted bench's token is a long-lived secret held by the website: it is not written to the log.
      `  Token      ${o.publicUrl ? "set in the environment (not shown)" : o.token}`,
      `  Projects   ${o.workspaceDir}`,
      `  Bench      ${o.instruments.length ? o.instruments.map((i) => i.name + (i.simulated ? " (simulated)" : "")).join(", ") : "no instruments configured"}`,
      `  Flashing   ${o.allowFlash ? "allowed" : "disabled"}`,
      `  Knowledge  ${knowledge.list().length ? knowledge.list().map((k) => k.vendor).join(", ") : "none configured"}`,
      `  Models     ${modelKey ? "free OpenRouter models, with the key on this machine" : "none (the studio uses its own key)"}`,
      "",
      ...(o.publicUrl
        ? ["  The website connects to this bench by itself, with the token set in its own settings."]
        : ["  Open this link to connect your studio (the token stays in your browser):", `  ${o.studio}/studio#bridge=${encodeURIComponent(endpoint)}&token=${o.token}`]),
      "",
    ];
    if (o.publicUrl) lines.push("  Hosted bench: anyone the website lets in can run builds on this server.", "");
    else if (o.host !== "127.0.0.1" && o.host !== "localhost") lines.push("  Warning: listening beyond loopback. Anyone who can reach this port and has the token can run builds here.", "");
    console.log(lines.join("\n"));
  });
  const stop = () => { stopAllRuns(); server.close(() => process.exit(0)); };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

/**
 * A hosted bench starts as root and steps down to an ordinary user (BENCH_RUN_AS) once it has read its secrets.
 * A process that has changed user cannot be inspected by other processes of that user, so the builds it starts,
 * which run as the same user, cannot read the bench's token or model key out of its memory or environment.
 */
function dropPrivileges(): void {
  const user = process.env.BENCH_RUN_AS?.trim();
  if (!user || typeof process.getuid !== "function" || process.getuid() !== 0) return;
  try {
    (process as unknown as { initgroups?: (u: string, g: string) => void }).initgroups?.(user, user);
    process.setgid?.(user);
    process.setuid?.(user);
  } catch (err) {
    throw new Error(`Could not step down from root to "${user}" (${(err as Error).message}). The container needs the SETUID and SETGID capabilities (see deploy/bench/docker-compose.yml).`);
  }
  if (process.getuid() === 0) throw new Error(`Still running as root after stepping down to "${user}".`);
  const home = process.env.BENCH_HOME?.trim() || `/home/${user}`;
  Object.assign(process.env, { HOME: home, USER: user, LOGNAME: user });
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
