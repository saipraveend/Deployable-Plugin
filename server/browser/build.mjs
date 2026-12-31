// Writes the script an ESP32's page loads the board with, from server/browser/esp.js and Espressif's esptool-js, into
// server/src/esp/ as readable files: `npm run load-esp`. Three files, in the order the page runs them: pako (which
// unpacks and packs), the helper programs esptool-js sends to the chip (Espressif's, compiled for the chip, as data),
// and esptool-js itself with esp.js.
import { build } from "esbuild";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const root = at("../..");
const out = at("../src/esp");
const packages = new Set();
const bundle = async (options) => {
  const r = await build({ absWorkingDir: root, bundle: true, platform: "browser", format: "iife", minify: false, legalComments: "none", write: false, metafile: true, logLevel: "error", ...options });
  for (const f of Object.keys(r.metafile.inputs)) { const name = /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(f)?.[1]; if (name) packages.add(name); }
  return r.outputFiles[0].text;
};
const stubs = new Set();
/** Puts what is in a file of its own out of the main one: it is found on globalThis instead. */
const apart = {
  name: "apart",
  setup(b) {
    b.onResolve({ filter: /^pako$/ }, () => ({ path: "pako", namespace: "apart" }));
    b.onResolve({ filter: /\.json$/ }, async (a) => {
      if (a.pluginData === "inner") return undefined;
      const found = await b.resolve(a.path, { resolveDir: a.resolveDir, kind: a.kind, pluginData: "inner" });
      const name = /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(found.path)?.[1];
      if (name) packages.add(name);
      stubs.add(found.path);
      return { path: path.basename(found.path, ".json"), namespace: "stub" };
    });
    b.onLoad({ filter: /.*/, namespace: "apart" }, () => ({ contents: "module.exports = globalThis.espPako;", loader: "js" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, (a) => ({ contents: `module.exports = globalThis.espStubs[${JSON.stringify(a.path)}];`, loader: "js" }));
  },
};
const main = await bundle({ entryPoints: [at("esp.js")], plugins: [apart] });
const pako = await bundle({ stdin: { contents: 'globalThis.espPako = require("pako");', resolveDir: root } });
const data = [...stubs].sort().map((f) => `  ${JSON.stringify(path.basename(f, ".json"))}: ${JSON.stringify(JSON.parse(readFileSync(f, "utf8")), null, 1)},`);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const written = "// Written by `npm run load-esp` (server/browser/build.mjs). Do not edit.\n";
writeFileSync(path.join(out, "1-pako.js"), written + pako);
writeFileSync(path.join(out, "2-stubs.js"), `${written}// Espressif's helper programs (esp-flasher-stub), compiled for each chip: esptool-js sends one to the chip to load it faster.\nglobalThis.espStubs = {\n${data.join("\n")}\n};\n`);
writeFileSync(path.join(out, "3-esptool.js"), written + main);
writeFileSync(at("packages.json"), `${JSON.stringify([...packages].sort())}\n`);
console.log(`server/src/esp: ${[pako, data.join(""), main].map((x) => x.length).join(" + ")} characters`);
