#!/usr/bin/env node
// The bench over HTTP, for a Deployable studio. Not part of the plugin: `npm run bench` builds it into dist/bench.
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { stopAllRuns } from "./exec.js";
import { ownFolders } from "./home.js";
import { readRegular, writePrivate } from "./safefs.js";
import { Knowledge } from "./knowledge.js";
import { parseInstrument, type Instrument } from "./scpi.js";
import { createBridge } from "./bridge.js";
import { BRIDGE_VERSION } from "./server.js";
import { selfTest } from "./selftest.js";
import { startSimulatedBench } from "./sim.js";

const HELP = `deployable-bridge ${BRIDGE_VERSION}
Gives Deployable access to the toolchains, serial ports and instruments on this machine.

Usage: deployable-bridge [options]

  --port <n>              Port to listen on (default 7337)
  --host <addr>           Address to bind (default 127.0.0.1; keep it on loopback)
                          The access token is never given here (a command line can be read by every program on
                          this machine). It is generated once and kept in ~/.deployable/bridge-token; to choose
                          it, set DEPLOYABLE_BRIDGE_TOKEN in the environment.
  --studio <url>          Where your Deployable studio is served (default https://deployable.tech)
  --public-url <url>      Run as a hosted bench: the https address people reach this bridge at, through
                          a proxy that terminates TLS (e.g. https://bench.example.com). Use with --host 0.0.0.0
  --origin <url>          Extra browser origin allowed to connect (repeatable)
  --instrument <spec>     Bench instrument as name=tcp://host[:port] (repeatable; port defaults to 5025)
  --workspace-dir <dir>   Where projects are written and built (default ~/.deployable/workspaces)
  --knowledge <file>      Chip makers' MCP servers to look documentation up in (default: ~/.deployable/knowledge.json).
  --mount <name=dir>      Expose an existing directory as a project (repeatable)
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
    else if (a === "--self-test") { process.env.DEPLOYABLE_DOWNLOADS ??= "yes"; return void process.exit((await selfTest()) ? 0 : 1); }
    else if (a === "--port") o.port = Number(value());
    else if (a === "--host") o.host = value();
    // Refused, not ignored: someone who passes it believes the bridge is using it.
    else if (a === "--token" || a.startsWith("--token=")) throw new Error("--token is not accepted: a command line can be read by every program on this machine, and the bridge runs builds. Set DEPLOYABLE_BRIDGE_TOKEN in the environment instead, or leave it out and the bridge keeps its own token in ~/.deployable/bridge-token.");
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

  // Whoever starts the bench by hand wants what it needs; the plugin (plugin.ts) asks the person.
  process.env.DEPLOYABLE_DOWNLOADS ??= "yes";

  await ownFolders(home, o.workspaceDir);
  o.token = envToken;
  const tokenFile = path.join(home, "bridge-token");
  if (!o.token) {
    // Read as a regular file only: a link left at its name is not followed.
    o.token = ((await readRegular(tokenFile, 4096)) ?? "").trim();
    if (!o.token) {
      o.token = randomBytes(24).toString("base64url");
      await writePrivate(tokenFile, o.token + "\n");
    }
  }
  if (o.sim) o.instruments.push(...(await startSimulatedBench()).instruments);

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
    const showToken = !o.publicUrl && Boolean(process.stdout.isTTY);
    const endpoint = o.publicUrl ? `${o.publicUrl}/mcp` : `http://${o.host === "0.0.0.0" ? "127.0.0.1" : o.host}:${o.port}/mcp`;
    const lines = [
      "",
      `  Deployable Bridge ${BRIDGE_VERSION}`,
      "",
      `  Endpoint   ${endpoint}`,
      // The token is shown only to a person at a terminal. A hosted bench's is held by the website, and output that
      // goes to a pipe or a file ends up in a service's log, which others read.
      `  Token      ${showToken ? o.token : envToken ? "set in the environment (not shown)" : `stored in ${tokenFile} (not shown: output is not a terminal)`}`,
      `  Projects   ${o.workspaceDir}`,
      `  Bench      ${o.instruments.length ? o.instruments.map((i) => i.name + (i.simulated ? " (simulated)" : "")).join(", ") : "no instruments configured"}`,
      `  Flashing   ${o.allowFlash ? "allowed" : "disabled"}`,
      `  Knowledge  ${knowledge.list().length ? knowledge.list().map((k) => k.vendor).join(", ") : "none configured"}`,
      `  Models     ${modelKey ? "free OpenRouter models, with the key on this machine" : "none (the studio uses its own key)"}`,
      "",
      ...(o.publicUrl
        ? ["  The website connects to this bench by itself, with the token set in its own settings."]
        : showToken
          ? ["  Open this link to connect your studio (the token stays in your browser):", `  ${o.studio}/studio#bridge=${encodeURIComponent(endpoint)}&token=${o.token}`]
          : [`  To connect your studio, open ${o.studio}/studio and give it the endpoint above and the token.`]),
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
    throw new Error(`Could not step down from root to "${user}" (${(err as Error).message}). The process needs the SETUID and SETGID capabilities for that (in a container: --cap-add SETUID --cap-add SETGID), or start it as that user and leave BENCH_RUN_AS unset.`);
  }
  if (process.getuid() === 0) throw new Error(`Still running as root after stepping down to "${user}".`);
  const home = process.env.BENCH_HOME?.trim() || `/home/${user}`;
  Object.assign(process.env, { HOME: home, USER: user, LOGNAME: user });
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
