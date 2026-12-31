// Builds one small program for many boards through the plugin's own build tool, the way Claude does, and says which
// work. With no board named: one board for every family of chips the installed Zephyr supports, by its plain name.
// Each maker's chip support and compiler is installed on the way, so a full run downloads about 15 GB and takes hours.
//   node tests/boards.mjs [--plugin <folder>] [--out <file.json>] [--jobs <n>] [--maker <name>] [--list] [board ...]
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(name); return i < 0 ? fallback : args.splice(i, 2)[1]; };
const plugin = path.resolve(option("--plugin", "plugin"));
const out = path.resolve(option("--out", path.join(os.tmpdir(), "deployable-boards.json")));
const jobs = Number(option("--jobs", "2"));
const only = option("--maker");
const listing = args.includes("--list") && args.splice(args.indexOf("--list"), 1).length > 0;
const tree = process.env.ZEPHYR_BASE ?? path.join(process.env.DEPLOYABLE_ZEPHYR_DIR ?? path.join(os.homedir(), ".deployable", "zephyr"), "ws", "zephyr");
const lib = path.resolve("node_modules/.boards-index.cjs");
await build({ entryPoints: ["server/src/boards-index.ts"], bundle: true, platform: "node", format: "cjs", outfile: lib, external: ["serialport"], logLevel: "error" });
const families = createRequire(import.meta.url)(lib).oneBoardPerFamily(tree).filter((f) => !only || f.maker === only);
const about = new Map(families.map((f) => [f.board, f]));
const asked = args.length ? args : families.map((f) => f.board);
if (listing) { for (const f of families) console.log(`${f.maker.padEnd(14)} ${f.board.padEnd(44)} ${f.family}`); process.exit(0); }
if (!asked.length) { console.error(`No Zephyr in ${tree}: run a request once, or bash plugin/install-zephyr.sh.`); process.exit(1); }
const root = mkdtempSync(path.join(os.tmpdir(), "deployable-boards-"));

// Blinks led0 where the board has one, and prints either way: one program for every board.
const MAIN = `#include <zephyr/kernel.h>
#include <zephyr/drivers/gpio.h>
#define HAS_LED DT_NODE_HAS_PROP(DT_ALIAS(led0), gpios)
#if HAS_LED
static const struct gpio_dt_spec led = GPIO_DT_SPEC_GET(DT_ALIAS(led0), gpios);
#endif
int main(void)
{
#if HAS_LED
	gpio_pin_configure_dt(&led, GPIO_OUTPUT_ACTIVE);
#endif
	for (unsigned int n = 0;; n++) {
		printk("count %u\\n", n);
#if HAS_LED
		gpio_pin_toggle_dt(&led);
#endif
		k_msleep(500);
	}
}
`;

const env = { ...process.env, DEPLOYABLE_DOWNLOADS: "yes" };
async function buildFor(board) {
  const dir = path.join(root, board.replace(/[^A-Za-z0-9]+/g, "_"));
  mkdirSync(path.join(dir, "src"), { recursive: true });
  writeFileSync(path.join(dir, "CMakeLists.txt"), "cmake_minimum_required(VERSION 3.20.0)\nfind_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})\nproject(app)\ntarget_sources(app PRIVATE src/main.c)\n");
  writeFileSync(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\nCONFIG_PRINTK=y\n");
  writeFileSync(path.join(dir, "src/main.c"), MAIN);
  const client = new Client({ name: "boards", version: "1" });
  const started = Date.now();
  const row = { maker: about.get(board)?.maker ?? "", board, family: about.get(board)?.family ?? "" };
  try {
    const mcp = JSON.parse(readFileSync(path.join(plugin, ".mcp.json"), "utf8")).mcpServers.deployable;
    await client.connect(new StdioClientTransport({ command: mcp.command, args: mcp.args.map((a) => a.replace("${CLAUDE_PLUGIN_ROOT}", plugin)), cwd: dir, env, stderr: "ignore" }));
    let r, text;
    for (let i = 0; i < 40; i++) {
      r = await client.callTool({ name: "build", arguments: { board } }, undefined, { timeout: 30 * 60_000 });
      text = r.content.map((c) => c.text).join("\n");
      if (!/is still being installed|still running/.test(text)) break;
      await new Promise((done) => setTimeout(done, 5000));
    }
    const made = path.join(dir, "build", "zephyr");
    const files = existsSync(made) ? readdirSync(made).filter((f) => /^zephyr\.(elf|hex|bin|uf2|signed\.\w+)$/.test(f)) : [];
    row.ok = !r.isError && files.includes("zephyr.elf");
    row.seconds = Math.round((Date.now() - started) / 1000);
    row.files = files;
    const dts = path.join(made, "zephyr.dts");
    row.led0 = existsSync(dts) && /\bled0 = /.test(readFileSync(dts, "utf8"));
    const image = files.map((f) => path.join(made, f)).find((f) => /\.(bin|uf2)$/.test(f));
    if (image) row.imageBytes = statSync(image).size;
    const cache = path.join(dir, "build", "CMakeCache.txt");
    if (existsSync(cache)) {
      row.compiler = /^CMAKE_C_COMPILER:\w+=(.*)$/m.exec(readFileSync(cache, "utf8"))?.[1]?.split("/").pop();
      const runners = path.join(made, "runners.yaml");
      if (existsSync(runners)) row.runner = /^flash-runner:\s*(\S+)/m.exec(readFileSync(runners, "utf8"))?.[1];
    }
    if (!row.ok) row.said = text;
  } catch (e) { row.ok = false; row.said = String(e); }
  await client.close().catch(() => undefined);
  console.log(`${row.ok ? "PASS" : "FAIL"}  ${row.maker.padEnd(14)} ${board.padEnd(44)} ${String(row.seconds ?? "").padStart(4)} s  ${row.ok ? `${row.compiler ?? ""} led0:${row.led0 ? "yes" : "no"} ${row.runner ?? ""}` : ""}`);
  appendFileSync(`${out}l`, `${JSON.stringify(row)}\n`);
  if (row.ok) rmSync(dir, { recursive: true, force: true });
  return row;
}

const queue = [...asked];
const rows = [];
await Promise.all(Array.from({ length: jobs }, async () => { while (queue.length) rows.push(await buildFor(queue.shift())); }));
writeFileSync(out, `${JSON.stringify(rows, null, 1)}\n`);
const failed = rows.filter((r) => !r.ok);
console.log(`\n${rows.length - failed.length} of ${rows.length} boards built. Details: ${out}`);
if (failed.length) console.log(`Failed: ${failed.map((r) => r.board).join(", ")}\nTheir projects are kept in ${root}`); else rmSync(root, { recursive: true, force: true });
process.exit(failed.length ? 1 : 0);
