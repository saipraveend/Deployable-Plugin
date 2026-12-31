// Writes plugin/THIRD_PARTY_NOTICES.md: the licence of every npm package in plugin/server/vendor and plugin/server/esp.
// The packages are put together without their legal comments, so the notices travel beside them.
// Usage: node scripts/notices.mjs <esbuild metafile>
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const meta = JSON.parse(readFileSync(process.argv[2], "utf8"));
const root = process.cwd();
const packages = new Map();
for (const input of Object.keys(meta.inputs)) {
  const at = input.lastIndexOf("node_modules/");
  if (at < 0) continue;
  const parts = input.slice(at + "node_modules/".length).split("/");
  const name = parts[0].startsWith("@") ? `${parts[0]}/${parts[1]}` : parts[0];
  packages.set(name, path.join(input.slice(0, at), "node_modules", name));
}

// The page that loads an ESP32 carries these, written into server/src/esp by `npm run load-esp`.
for (const name of JSON.parse(readFileSync(path.join(root, "server", "browser", "packages.json"), "utf8"))) packages.set(name, path.join("node_modules", name));

const out = [
  "# Third-party notices",
  "",
  "`server/vendor/` and `server/esp/` are put together with esbuild, not minified, and hold the packages below, each under its own licence.",
  "This file is written by `npm run bundle`; do not edit it by hand.",
  "",
];
for (const name of [...packages.keys()].sort()) {
  const dir = path.resolve(root, packages.get(name));
  const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
  const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(-MIT)?(\.(md|txt))?$/i.test(f));
  if (!file) throw new Error(`${name} has no licence file: add its notice by hand before shipping`);
  const text = readFileSync(path.join(dir, file), "utf8").trim();
  out.push(`## ${name} ${pkg.version} (${pkg.license})`, "", "```", text, "```", "");
}
writeFileSync(path.join(root, "plugin", "THIRD_PARTY_NOTICES.md"), out.join("\n"));
console.log(`plugin/THIRD_PARTY_NOTICES.md: ${packages.size} packages`);
