// Writes plugin/boards.json, the boards Deployable knows before Zephyr is installed, from an installed Zephyr.
//   npm run boards            from Deployable's own (~/.deployable/zephyr), or the tree ZEPHYR_BASE names
import { build } from "esbuild";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const base = process.env.ZEPHYR_BASE ?? path.join(process.env.DEPLOYABLE_ZEPHYR_DIR ?? path.join(os.homedir(), ".deployable", "zephyr"), "ws", "zephyr");
const lib = path.resolve("node_modules/.boards-index.cjs");
await build({ entryPoints: ["server/src/boards-index.ts"], bundle: true, platform: "node", format: "cjs", outfile: lib, external: ["serialport"], logLevel: "error" });
const { boardsJson, boardsText } = createRequire(import.meta.url)(lib);
const json = boardsJson(base);
if (!json.boards.length) { console.error(`No Zephyr in ${base}: install it first (bash plugin/install-zephyr.sh), or set ZEPHYR_BASE.`); process.exit(1); }
writeFileSync("plugin/boards.json", boardsText(json));
console.log(`plugin/boards.json: ${json.boards.length} boards of Zephyr ${json.zephyr}`);
