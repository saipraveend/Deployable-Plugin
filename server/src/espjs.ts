import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The version of esptool-js the page of an ESP32 carries (Apache-2.0, https://github.com/espressif/esptool-js). */
export const ESPTOOL_JS = "0.8.1";

let script: string | undefined;
/** The script an ESP32's page loads the board with: the files `npm run load-esp` writes into esp/, in their order. */
export const espScript = (): string => (script ??= ["1-pako.js", "2-stubs.js", "3-esptool.js"].map((f) => readFileSync(fileURLToPath(new URL(`./esp/${f}`, import.meta.url)), "utf8")).join("\n"));
