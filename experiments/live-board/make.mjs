import { readFileSync, writeFileSync } from "node:fs"; const b = (f) => readFileSync(f).toString("base64"); const d = new URL("./", import.meta.url).pathname;
writeFileSync(d + "index.html", readFileSync(d + "page.html", "utf8").replace("@FW@", () => b(process.argv[2])).replace("@WASM@", () => b(d + "cpu.wasm")));
