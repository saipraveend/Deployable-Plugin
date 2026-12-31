#!/usr/bin/env node
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { stopAllRuns } from "./exec.mjs";
import { Knowledge } from "./knowledge.mjs";
import { ownFolders } from "./home.mjs";
import { privateDir, writePrivate } from "./safefs.mjs";
import { StdioServerTransport } from "./vendor/mcp-server-stdio.mjs";
import { BRIDGE_VERSION, buildMcp } from "./server.mjs";
import { parseInstrument } from "./scpi.mjs";
import { startSimulatedBench } from "./sim.mjs";
import { selfTest } from "./selftest.mjs";
/**
 * What the plugin starts: Deployable's tools over stdin and stdout, for the agent that started it. It listens on no
 * port (only --sim, which the plugin does not use, answers on this computer as a pretend instrument). The bench over HTTP is started by cli.ts, which is not part of the plugin.
 */
const HELP = `deployable-connector ${BRIDGE_VERSION}
Deployable's tools for a coding agent, over stdin and stdout. It offers no address for others to connect to.

Usage: deployable-connector --stdio [options]

  --stdio                 Speak MCP over stdin/stdout. Builds the current directory.
  --lean                  Offer only the tools a firmware request needs, to keep the model's cost per step low.
                          The Claude Code plugin starts it this way.
  --mount <name=dir>      Expose an existing directory as a project (repeatable). The current directory is mounted
                          as "default" unless you mount something else.
  --instrument <spec>     Bench instrument as name=tcp://host[:port] (repeatable; port defaults to 5025)
  --workspace-dir <dir>   Where Deployable keeps its state (default ~/.deployable/workspaces)
  --knowledge <file>      Chip makers' MCP servers to look documentation up in (default: ~/.deployable/knowledge.json).
                          Give it before --knowledge-check or --knowledge-probe to check another file
  --knowledge-check [board] [question]  Connect to the configured vendor servers, show their tools, and run one search
  --knowledge-probe [board]  Try every vendor tool with the questions a run asks and their argument variants; writes
                          knowledge-probe.txt beside the knowledge file
  --self-test             Check that this machine can build, analyse and emulate real firmware, then exit
  --sim                   Add a simulated oscilloscope and power supply for trying things out
  --no-flash              Refuse to program devices
  --no-scpi-write         Refuse instrument commands that change state
  --no-trace              Do not offer the register trace (it starts the emulator for each call)
  -h, --help              Show this help

It runs build files (Makefiles, CMake, build scripts) written by an AI model.
Run it as an unprivileged user, or inside a container or VM, if that concerns you.
`;
async function main() {
    const argv = process.argv.slice(2);
    const home = path.join(os.homedir(), ".deployable");
    const o = {
        port: 0, host: "127.0.0.1", token: "", origins: [], instruments: [],
        sim: false,
        workspaceDir: path.join(home, "workspaces"),
        stdio: false,
        lean: false,
        mounts: {},
        allowFlash: true,
        allowScpiWrite: true,
        trace: true,
        knowledgeFile: undefined,
    };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        const value = () => {
            const v = argv[++i];
            if (v === undefined)
                throw new Error(`${a} needs a value`);
            return v;
        };
        if (a === "-h" || a === "--help")
            return void process.stdout.write(HELP);
        else if (a === "--self-test") {
            process.env.DEPLOYABLE_DOWNLOADS ??= "yes";
            return void process.exit((await selfTest()) ? 0 : 1);
        }
        else if (a === "--knowledge-probe") {
            const target = argv[i + 1] ?? "STM32G431RB stm32g4-nucleo-g431rb";
            const file = o.knowledgeFile ?? path.join(home, "knowledge.json");
            const k = await Knowledge.load(existsSync(file) ? file : undefined, path.join(path.dirname(file), "knowledge-cache"));
            const report = (await k.probe(target)).join("\n");
            await k.close();
            // The report holds the makers' answers to this person's questions: kept for them alone.
            const out = path.join(path.dirname(file), "knowledge-probe.txt");
            if (path.dirname(file) === home)
                await privateDir(home);
            await writePrivate(out, report + "\n");
            console.log(report);
            console.error(`\nSaved to ${out}`);
            return void process.exit(0);
        }
        else if (a === "--knowledge-check") {
            // deployable-connector --knowledge-check "<board MCU or id>" "<question>"
            const target = argv[i + 1] ?? "STM32G431RB stm32g4-nucleo-g431rb";
            const query = argv[i + 2] ?? "STM32G431RB USART transmit configuration";
            const file = o.knowledgeFile ?? path.join(home, "knowledge.json");
            const k = await Knowledge.load(existsSync(file) ? file : undefined, path.join(path.dirname(file), "knowledge-cache"));
            console.log((await k.check(target, query)).join("\n"));
            await k.close();
            return void process.exit(0);
        }
        else if (a === "--workspace-dir")
            o.workspaceDir = path.resolve(value());
        else if (a === "--knowledge")
            o.knowledgeFile = path.resolve(value());
        else if (a === "--instrument")
            o.instruments.push(parseInstrument(value()));
        else if (a === "--sim")
            o.sim = true;
        else if (a === "--stdio")
            o.stdio = true;
        else if (a === "--lean")
            o.lean = true;
        else if (a === "--mount") {
            const m = /^([A-Za-z0-9][A-Za-z0-9_-]{0,63})=(.+)$/.exec(value());
            if (!m)
                throw new Error("--mount expects name=directory");
            o.mounts[m[1]] = path.resolve(m[2]);
        }
        else if (a === "--no-flash")
            o.allowFlash = false;
        else if (a === "--no-scpi-write")
            o.allowScpiWrite = false;
        else if (a === "--no-trace")
            o.trace = false;
        else
            throw new Error(`Unknown option ${a}. Try --help.`);
    }
    if (!o.stdio)
        throw new Error("Start it with --stdio: it speaks to the agent that started it, over stdin and stdout. Try --help.");
    // stdout carries the protocol, so nothing else may be written to it.
    if (Object.keys(o.mounts).length === 0)
        o.mounts.default = process.cwd();
    const names = Object.keys(o.mounts);
    if (o.sim)
        o.instruments.push(...(await startSimulatedBench()).instruments);
    await ownFolders(home, o.workspaceDir);
    // Chip makers' knowledge sources, as for a bench: --knowledge <file>, or knowledge.json beside the projects
    // folder (~/.deployable/knowledge.json). A file that cannot be read is reported and the server starts without it.
    const knowledgeFile = o.knowledgeFile ?? (existsSync(path.join(path.dirname(o.workspaceDir), "knowledge.json")) ? path.join(path.dirname(o.workspaceDir), "knowledge.json") : undefined);
    const cache = path.join(path.dirname(o.workspaceDir), "knowledge-cache");
    const knowledge = await Knowledge.load(knowledgeFile, cache).catch((e) => {
        console.error(`Knowledge sources not loaded from ${knowledgeFile}: ${e.message.slice(0, 300)}`);
        return new Knowledge([], cache);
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
        if (quitting)
            return;
        quitting = true;
        stopAllRuns();
        void Promise.race([knowledge?.close(), new Promise((r) => setTimeout(r, 5000).unref())]).finally(() => process.exit(0));
    };
    process.stdin.on("end", quit);
    process.stdin.on("close", quit);
    process.on("SIGINT", quit);
    process.on("SIGTERM", quit);
}
main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
});
