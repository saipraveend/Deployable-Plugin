// Asks the plugin's part_driver tool for the overlay of a part on a board, builds a program that uses the part with
// it, and says which build: what Claude does when a person wires a sensor to their board.
//   node tests/parts.mjs [--plugin <folder>] [--out <file.json>] [--jobs <n>] [<part>=<board> ...]     (default: PAIRS below)
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// The parts hobby and product kits use most, spread over the boards people have most: each board gets parts of every kind.
const BOARDS = ["nucleo_g431rb", "nrf52840dk", "ESP32 DevKitC", "Raspberry Pi Pico", "frdm_k64f"];
const PARTS = ["BME280", "BMP280", "BME680", "BMP388", "SHT31", "SHT40", "AHT20", "DHT22", "DS18B20", "MCP9808", "TMP117", "LM75", "MPU6050", "MPU9250", "ICM42688", "BMI270", "LSM6DSO", "LSM6DS3", "LIS3DH", "ADXL345", "LIS2MDL", "HMC5883L", "BH1750", "TSL2561", "VEML7700", "APDS9960", "VL53L0X", "VL53L1X", "HC-SR04", "CCS811", "SCD40", "SGP40", "INA219", "INA226", "MAX30102", "MAX6675", "HX711", "ADS1115", "MCP4725", "SSD1306", "SH1106", "ILI9341", "ST7789", "ST7735", "GC9A01", "HD44780", "TM1637", "WS2812B", "DS3231", "PCF8523", "AT24C256", "W25Q128", "SD card", "MCP23017", "PCF8574", "PCA9685", "DRV2605L", "SX1276", "SX1262", "NEO-6M", "W5500", "ENC28J60"];
const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(name); return i < 0 ? fallback : args.splice(i, 2)[1]; };
const plugin = path.resolve(option("--plugin", "plugin"));
const out = path.resolve(option("--out", path.join(os.tmpdir(), "deployable-parts.json")));
const jobs = Number(option("--jobs", "2"));
const pairs = args.length ? args.map((a) => a.split("=")) : PARTS.map((p, i) => [p, BOARDS[i % BOARDS.length]]);
const root = mkdtempSync(path.join(os.tmpdir(), "deployable-parts-"));
const wantsCard = (text) => /sdhc-spi-slot/.test(text);

async function one([part, board]) {
  const dir = path.join(root, `${part}-${board}`.replace(/[^A-Za-z0-9]+/g, "_"));
  mkdirSync(path.join(dir, "src"), { recursive: true });
  mkdirSync(path.join(dir, "boards"), { recursive: true });
  const client = new Client({ name: "parts", version: "1" });
  const row = { part, board };
  const started = Date.now();
  try {
    const mcp = JSON.parse(readFileSync(path.join(plugin, ".mcp.json"), "utf8")).mcpServers.deployable;
    await client.connect(new StdioClientTransport({ command: mcp.command, args: mcp.args.map((a) => a.replace("${CLAUDE_PLUGIN_ROOT}", plugin)), cwd: dir, env: { ...process.env, DEPLOYABLE_DOWNLOADS: "yes" }, stderr: "ignore" }));
    const call = async (name, a) => { for (let i = 0; ; i++) { const r = await client.callTool({ name, arguments: a }, undefined, { timeout: 30 * 60_000 }); const text = r.content.map((c) => c.text).join("\n"); if (i > 40 || !/is still being installed|still running/.test(text)) return { ok: !r.isError, text }; await new Promise((done) => setTimeout(done, 5000)); } };
    const said = await call("part_driver", { part, board });
    row.driver = /^DRIVER for [^:]+: (\S+)/m.exec(said.text)?.[1];
    const overlay = /^OVERLAY (\S+?):?(?:, for the names the code uses)?:?\n([\s\S]*?)\n(?=[A-Za-z])/m.exec(said.text);
    row.said = said.text;
    if (!row.driver || !overlay) throw new Error("no overlay in the answer");
    // The person's pins, which the tool leaves for them to name: any the port has, each one once.
    let pin = 1;
    const dts = overlay[2].replace(/\bPIN\b/g, () => String(++pin));
    row.pins = pin - 1;
    writeFileSync(path.join(dir, overlay[1]), `${dts}\n`);
    const label = /(\w+):\s*[\w-]+(?:@\w+)?\s*\{\s*(?:\n\s*)?compatible = "/.exec(dts)?.[1] ?? /&(\w+);\s*\n\s*\};\s*\n\s*(?:chosen|\};)/.exec(dts)?.[1];
    const names = [...dts.matchAll(/^\s*([\w-]+) = &(\w+);$/gm)].map((m) => m[2]);
    // The device the program would use: the one its alias names (a clock's own node inside the chip's), else the part's.
    const used = names.find((n) => n !== label) ?? label;
    const conf = [...new Set(/^prj\.conf: ([^.]*)\./m.exec(said.text)[1].split(", ").filter((l) => /^CONFIG_/.test(l)))];
    writeFileSync(path.join(dir, "prj.conf"), `${conf.join("\n")}\nCONFIG_PRINTK=y\n`);
    writeFileSync(path.join(dir, "CMakeLists.txt"), "cmake_minimum_required(VERSION 3.20.0)\nfind_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})\nproject(app)\ntarget_sources(app PRIVATE src/main.c)\n");
    writeFileSync(path.join(dir, "src/main.c"), `#include <zephyr/kernel.h>\n#include <zephyr/device.h>\nstatic const struct device *const part = DEVICE_DT_GET(DT_NODELABEL(${used}));\nint main(void)\n{\n\tprintk("%s %s\\n", part->name, device_is_ready(part) ? "ready" : "not ready");\n\treturn 0;\n}\n`);
    const r = await call("build", { board });
    row.ok = r.ok && /build succeeded|\.elf/.test(r.text);
    row.library = /LIBRARY: the code uses ([^,]+(?:, [^,]+)*), which/.exec(r.text)?.[1];
    if (!row.ok) row.failed = r.text;
  } catch (e) { row.ok = false; row.failed = String(e); }
  row.seconds = Math.round((Date.now() - started) / 1000);
  await client.close().catch(() => undefined);
  console.log(`${row.ok ? "PASS" : "FAIL"}  ${part.padEnd(12)} ${board.padEnd(18)} ${String(row.seconds).padStart(4)} s  ${row.driver ?? "no driver"}${row.library ? `  (fetched ${row.library})` : ""}`);
  appendFileSync(`${out}l`, `${JSON.stringify(row)}\n`);
  if (row.ok) rmSync(dir, { recursive: true, force: true });
  return row;
}

const rows = [];
const queue = [...pairs];
await Promise.all(Array.from({ length: jobs }, async () => { while (queue.length) rows.push(await one(queue.shift())); }));
writeFileSync(out, `${JSON.stringify(rows, null, 1)}\n`);
const failed = rows.filter((r) => !r.ok);
console.log(`\n${rows.length - failed.length} of ${rows.length} parts build. Details: ${out}`);
if (failed.length) console.log(`Failed: ${failed.map((r) => `${r.part}=${r.board}`).join(", ")}\nTheir projects are kept in ${root}`); else rmSync(root, { recursive: true, force: true });
process.exit(failed.length ? 1 : 0);
