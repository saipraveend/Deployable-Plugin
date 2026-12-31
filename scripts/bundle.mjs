// Writes the server the plugin runs, as code a person can read: `npm run bundle`.
//   plugin/server/*.mjs          one file for each file of server/src, its types taken out, its comments kept
//   plugin/server/vendor/*.mjs   the npm packages it uses, put together by esbuild and not minified
//   plugin/server/esp/           the script of an ESP32's loading page, as `npm run load-esp` wrote it
//   plugin/server/live/cpu.c     the source of the WebAssembly in livecpu.mjs
// plugin/deployable-connector.cjs, which starts it, is written by hand.
import { build } from "esbuild";
import { copyFileSync, cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

// `node scripts/bundle.mjs bench` writes the bench over HTTP (server/src/cli.ts) into dist/bench instead: not part of the plugin.
const BENCH = process.argv[2] === "bench";
const ROOT = BENCH ? "dist/bench" : "plugin", ENTRY = BENCH ? "cli" : "plugin";
const SRC = "server/src", OUT = `${ROOT}/server`, LIMIT = 256 * 1024;
const vendorName = (spec) => spec.replace(/^@modelcontextprotocol\/sdk/, "mcp").replace(/\.js$/, "").replace(/[^\w.-]+/g, "-");
rmSync(OUT, { recursive: true, force: true });
mkdirSync(`${OUT}/vendor`, { recursive: true });

// Its own files, from the entry on.
const packages = new Set();
const seen = new Set();
const todo = [`${ENTRY}.ts`];
while (todo.length) {
  const file = todo.pop();
  if (seen.has(file)) continue;
  seen.add(file);
  const source = readFileSync(`${SRC}/${file}`, "utf8");
  // The types are taken out first, so that an import of types alone is neither followed nor shipped.
  const js = ts.transpileModule(source, { fileName: file, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true, removeComments: false } }).outputText;
  const tree = ts.createSourceFile(file, js, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
  const edits = [];
  const visit = (n) => {
    const spec = (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) ? n.moduleSpecifier : ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword ? n.arguments[0] : undefined;
    if (spec && !ts.isStringLiteral(spec)) throw new Error(`${file}: an import whose name is worked out cannot be shipped`);
    if (spec && spec.text.startsWith("./")) {
      todo.push(spec.text.slice(2).replace(/\.js$/, ".ts"));
      edits.push([spec, spec.text.replace(/\.js$/, ".mjs")]);
    // serialport is not shipped: it has a part compiled for each computer, and the program does without it.
    } else if (spec && !spec.text.startsWith("node:") && spec.text !== "serialport") {
      packages.add(spec.text);
      edits.push([spec, `./vendor/${vendorName(spec.text)}.mjs`]);
    }
    ts.forEachChild(n, visit);
  };
  visit(tree);
  let out = js;
  for (const [spec, to] of edits.sort((a, b) => b[0].getStart() - a[0].getStart())) out = out.slice(0, spec.getStart()) + JSON.stringify(to) + out.slice(spec.getEnd());
  writeFileSync(`${OUT}/${file.replace(/\.ts$/, ".mjs")}`, out);
}

// The packages. What several of them share goes into files of its own; the entries that start with "apart-" are there
// only to keep the largest of those under the size a directory reviewer's tools read.
const locales = readdirSync("node_modules/zod/v4/locales").filter((f) => /^[\w-]+\.js$/.test(f) && f !== "index.js" && f !== "en.js").sort();
const thirds = [0, 1, 2].map((n) => locales.filter((_, i) => Math.floor((i * 3) / locales.length) === n));
const apart = {
  "apart-ajv": 'import "ajv";', "apart-fast-uri": 'import "fast-uri";', "apart-zod-core": 'import "zod/v4/core";', "apart-zod-schemas": 'import "./node_modules/zod/v4/core/schemas.js";',
  ...Object.fromEntries(thirds.map((names, i) => [`apart-zod-languages-${i + 1}`, names.map((f) => `import "./node_modules/zod/v4/locales/${f}";`).join("\n")])),
};
const result = await build({
  entryPoints: { ...Object.fromEntries([...packages].sort().map((s) => [vendorName(s), s])), ...Object.fromEntries(Object.keys(apart).map((k) => [k, `apart:${k}`])) },
  bundle: true, platform: "node", format: "esm", target: "node20", splitting: true, minify: false, legalComments: "none", metafile: true, logLevel: "error",
  outdir: `${OUT}/vendor`, outExtension: { ".js": ".mjs" }, chunkNames: "shared-[hash]",
  // Some of the packages are CommonJS and ask for Node's own modules by require.
  banner: { js: 'import { createRequire as createRequire_ } from "node:module";\nconst require = createRequire_(import.meta.url);' },
  plugins: [{ name: "apart", setup(b) {
    b.onResolve({ filter: /^apart:/ }, (a) => ({ path: a.path.slice(6), namespace: "apart" }));
    b.onLoad({ filter: /.*/, namespace: "apart" }, (a) => ({ contents: apart[a.path], resolveDir: process.cwd() }));
  } }],
});
for (const k of Object.keys(apart)) rmSync(`${OUT}/vendor/${k}.mjs`);
writeFileSync(BENCH ? `${ROOT}/meta.json` : "node_modules/.bundle-meta.json", JSON.stringify(result.metafile));

cpSync(`${SRC}/esp`, `${OUT}/esp`, { recursive: true });
mkdirSync(`${OUT}/live`);
copyFileSync("server/live/cpu.c", `${OUT}/live/cpu.c`);

if (BENCH) {
  for (const f of ["install-zephyr.sh", "install-renode.sh", "zephyr-python.txt", "zephyr-tools.txt", "boards.json", "LICENSE", "NOTICE"]) copyFileSync(`plugin/${f}`, `${ROOT}/${f}`);
  writeFileSync(`${ROOT}/deployable-bench.cjs`, 'import("./server/cli.mjs").catch((err) => { console.error(err); process.exit(1); });\n');
  console.log(`${ROOT}: start it with node ${ROOT}/deployable-bench.cjs`);
  process.exit(0);
}
const files = readdirSync("plugin", { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath ?? f.path, f.name));
const large = files.filter((f) => statSync(f).size >= LIMIT);
if (large.length) throw new Error(`Over ${LIMIT / 1024} KB, which the plugin directory holds for a reviewer: ${large.map((f) => `${f} (${statSync(f).size})`).join(", ")}`);
if (files.length > 512) throw new Error(`${files.length} files in the plugin: the plugin directory holds more than 512 for a reviewer`);
console.log(`plugin/server: ${seen.size} files of its own, ${packages.size} package entries; the plugin has ${files.length} files, the largest ${Math.max(...files.map((f) => statSync(f).size))} bytes`);
