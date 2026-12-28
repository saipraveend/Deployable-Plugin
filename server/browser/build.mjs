// Bundles server/browser/esp.js, with Espressif's esptool-js in it, into server/src/espjs.ts.
import { build } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const r = await build({ entryPoints: [at("esp.js")], bundle: true, platform: "browser", format: "iife", minify: true, legalComments: "none", write: false, metafile: true });
// The packages in it, for the licence notices (scripts/notices.mjs).
const packages = [...new Set(Object.keys(r.metafile.inputs).flatMap((f) => /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(f)?.[1] ?? []))].sort();
writeFileSync(at("packages.json"), `${JSON.stringify(packages)}\n`);
const js = r.outputFiles[0].contents;
const version = JSON.parse(readFileSync(at("../../node_modules/esptool-js/package.json"), "utf8")).version;
writeFileSync(at("../src/espjs.ts"), `// Written by \`npm run load-esp\` from server/browser/esp.js. Do not edit.
/** The version of esptool-js in it (Apache-2.0, https://github.com/espressif/esptool-js). */
export const ESPTOOL_JS = "${version}";
/** The script an ESP32's page loads the board with, deflated, in base64. */
export const ESP_JS = "${deflateSync(js, { level: 9 }).toString("base64")}";
`);
console.log(`server/src/espjs.ts: ${js.length} bytes of script, esptool-js ${version}`);
