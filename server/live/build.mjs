// Builds the live board's processor (cpu.c) to WebAssembly and writes it into server/src/livecpu.ts, with the hash of the
// source it was made of: a test holds the two together. Needs clang and wasm-ld.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
const at = (p) => fileURLToPath(new URL(p, import.meta.url));
execFileSync("clang", ["--target=wasm32", "-O3", "-mbulk-memory", "-mnontrapping-fptoint", "-nostdlib", "-Wall", "-Wno-parentheses", "-Wno-main", "-Wl,--no-entry", "-Wl,-z,stack-size=65536", "-Wl,--strip-all", "-o", at("cpu.wasm"), at("cpu.c")], { stdio: "inherit" });
const wasm = readFileSync(at("cpu.wasm"));
rmSync(at("cpu.wasm"));
const hash = createHash("sha256").update(readFileSync(at("cpu.c"))).digest("hex");
writeFileSync(at("../src/livecpu.ts"), `// Written by \`npm run live-cpu\` from server/live/cpu.c. Do not edit.
/** The SHA-256 of the source this was built from. */
export const LIVE_CPU_SOURCE = "${hash}";
/** The live board's processor: WebAssembly, deflated, in base64. */
export const LIVE_CPU = "${deflateSync(wasm, { level: 9 }).toString("base64")}";
`);
console.log(`server/src/livecpu.ts: ${wasm.length} bytes of WebAssembly`);
