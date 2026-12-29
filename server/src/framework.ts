import { readdir } from "node:fs/promises";
import path from "node:path";
import { BOARD_PACKS } from "./packs.js";
import { readRegular } from "./safefs.js";

/**
 * Which framework a request is written for, read from the person's own words by a fixed word table (no model).
 * Deployable simulates Zephyr applications and Arduino sketches only. A request in another framework is still planned and held to the
 * person's words; what Deployable cannot do for it (the simulated run) is said once, with what it still does.
 */
export interface Framework {
  /** The short name kept in the project's target record: "arduino", "espidf", "baremetal"… */
  id: string;
  /** As a person writes it: "Arduino", "ESP-IDF", "bare metal". */
  name: string;
  /** The words of the request it was read from, or the file of the folder that shows it. */
  words: string;
  /** Set when it was read from the folder's files, not from the person's words. */
  fromFiles?: boolean;
  /** Set when the file that shows it could as well be something else (a main.py, an included header): enough to not ask for Zephyr files, not enough to plan by. */
  weak?: boolean;
  /** What Deployable's build tool does for a project in it, in a clause that follows "builds the project". */
  builds: string;
}

const TABLE: { id: string; name: string; builds: string; words: RegExp }[] = [
  { id: "espidf", name: "ESP-IDF", builds: "with idf.py when ESP-IDF is installed (build, system espidf)", words: /\besp-?idf\b|\bidf\.py\b/i },
  { id: "platformio", name: "PlatformIO", builds: "with pio when PlatformIO is installed (build, system platformio)", words: /\bplatformio\b|\bplatformio\.ini\b/i },
  { id: "arduino", name: "Arduino", builds: "with arduino-cli when it and the board's core are installed (build, system arduino-cli, board by a common name such as uno or esp32), or with pio where the project has a platformio.ini (build, system platformio)", words: /\barduino(?![_a-z0-9])|\.ino\b/i },
  { id: "stm32cube", name: "STM32Cube HAL", builds: "with make or cmake where STM32CubeMX generated one (build)", words: /\bstm32cube\w*|\bcubemx\b|\bcubeide\b|\bHAL_\w+\(/i },
  { id: "freertos", name: "FreeRTOS", builds: "with the project's own make or cmake files (build)", words: /\bfreertos\b/i },
  { id: "mbed", name: "Mbed", builds: "with cmake where the project has a CMakeLists.txt (build); Mbed's own tools are not run by Deployable", words: /\bmbed\b/i },
  { id: "rust", name: "Rust", builds: "with cargo when it is installed (build, system cargo)", words: /\brust\b|\bembassy\b|\bcortex-m-rt\b|\bprobe-rs\b/i },
  { id: "micropython", name: "MicroPython", builds: "", words: /\bmicropython\b/i },
  { id: "circuitpython", name: "CircuitPython", builds: "", words: /\bcircuitpython\b/i },
  { id: "picosdk", name: "Pico SDK", builds: "with cmake when the Pico SDK is installed (build, system cmake)", words: /\bpico[- ]sdk\b/i },
  { id: "linux", name: "Linux", builds: "with the project's own make or cmake files on this computer (build), which is not the board unless this computer is it", words: /\braspberry pi(?! pico)\b|\blibgpiod\b|\/sys\/class\/gpio|\bbeaglebone\b|\bjetson\b|\blinux user ?space\b/i },
  // Logic for an FPGA is no program for a microcontroller at all. "FPGA" alone can be a part beside one, so it counts only as what the work is for.
  { id: "hdl", name: "Verilog or VHDL (FPGA)", builds: "with the project's own Makefile where it has one (build, system make); Deployable does not run the FPGA tools (yosys, nextpnr, Vivado, Quartus) itself", words: /\b(?:system)?verilog\b|\bvhdl\b|\bice40\w*|\bicestick\b|\bicebreaker\b|\byosys\b|\bnextpnr\b|\bfpga (?:board|design|project|bitstream)\b|\b(?:for|on) (?:my|an?|the|this) (?:[\w-]+ )?fpga\b/i },
  { id: "baremetal", name: "bare metal", builds: "with make (build, system make)", words: /\bbare[- ]?metal\b|\bno (?:rtos|operating system|os)\b|\bwithout (?:an? |any )?(?:rtos|operating system|os|zephyr)\b|\bavr-gcc\b|\batmega\d*\w*|\battiny\d*\w*|\bpic(?:1[0268]|24|32)\w*|\bmsp430\w*|\b8051\b|\besp8266\b/i },
];

/** Zephyr named as what the person wants: not "without Zephyr", "no Zephyr", "not Zephyr". */
const WANTS_ZEPHYR = /(?<!\b(?:without|no|not|non|instead of|rather than)[ -])\bzephyr\b|\bnrf connect sdk\b/i;

/**
 * The framework the person's words ask for, or undefined when they say Zephyr or name none (Zephyr is then used).
 * `texts` are the request and the person's answers, never anything the agent wrote.
 */
/** Whether the person's words ask for Zephyr by name: then nothing else is read into them or into the folder. */
export const wantsZephyr = (texts: string[]): boolean => WANTS_ZEPHYR.test(texts.join("\n"));

export function frameworkOf(texts: string[]): Framework | undefined {
  const all = texts.join("\n");
  if (WANTS_ZEPHYR.test(all)) return undefined;
  for (const row of TABLE) {
    const m = row.words.exec(all);
    // "Arduino in PlatformIO" is an Arduino program, whichever tool builds it.
    if (m && row.id === "platformio" && /\barduino\b/i.test(all)) continue;
    if (m) return { id: row.id, name: row.name, builds: row.builds, words: m[0].trim().slice(0, 60) };
  }
  return undefined;
}

/** The framework by the name kept in a project's record. */
export function frameworkNamed(id: string | undefined): Framework | undefined {
  const row = id ? TABLE.find((r) => r.id === id) : undefined;
  return row ? { id: row.id, name: row.name, builds: row.builds, words: "" } : undefined;
}

/** Headers that only one framework's code includes, as the first lines of a source file name them. */
const HEADERS: [id: string, include: RegExp][] = [
  ["arduino", /#\s*include\s*[<"]Arduino\.h[>"]/],
  ["stm32cube", /#\s*include\s*[<"]stm32\w*_hal\.h[>"]/],
  ["mbed", /#\s*include\s*[<"]mbed\.h[>"]/],
  ["picosdk", /#\s*include\s*[<"]pico\/stdlib\.h[>"]/],
  // ESP-IDF keeps FreeRTOS's headers under freertos/; plain FreeRTOS code names them bare.
  ["espidf", /#\s*include\s*[<"](?:esp_(?:log|system|err)\.h|freertos\/FreeRTOS\.h)[>"]/],
  ["freertos", /#\s*include\s*[<"]FreeRTOS\.h[>"]/],
];
/** A source file of a hardware description (Verilog, SystemVerilog, VHDL). */
export const HDL_FILE = /\.(?:v|sv|vhdl?)$/i;
/** How much of a folder is read to tell its framework: a few files, their first part only. */
const SCAN_FILES = 24;
const SCAN_BYTES = 64 * 1024;

/** Whether the files of a folder are a Zephyr application's. One whose prj.conf is not written yet still is one. */
export async function isZephyrFolder(dir: string): Promise<boolean> {
  const cmake = await readRegular(path.join(dir, "CMakeLists.txt"), 1024 * 1024).catch(() => undefined);
  if (cmake === undefined) return false;
  return (await readRegular(path.join(dir, "prj.conf"), 1024 * 1024).catch(() => undefined)) !== undefined || /find_package\s*\(\s*Zephyr\b/i.test(cmake.slice(0, SCAN_BYTES));
}

/**
 * Whether "Arduino" in the person's words can be the maker of their board (Zephyr runs on many of those), not the way
 * the code is to be written: "an Arduino sketch", "the Arduino IDE" and "move it to Arduino" ask for the latter.
 */
export const arduinoIsABoard = (texts: string[]): boolean =>
  !/\.ino\b|\barduino[- ](?:sketch(?:es)?|ide|cli|code|core|framework|librar(?:y|ies)|program|project|language)\b|\b(?:in|into|to|as|using) (?:an? )?arduino(?=\s*(?:[.,;:!?)]|instead\b|$))/im.test(texts.join("\n"));

/**
 * What the files of a folder say it is, where it is not a Zephyr project: one of Deployable's own bare-metal
 * starters ("starter"), or a project of another framework. Read from file names, the project's build file and the
 * first part of a few sources; nothing is run. Used when a project is built or verified, so a project the plan took
 * for Zephyr (the person named no framework) is still seen for what its files are.
 */
export async function frameworkOfFolder(dir: string): Promise<{ starter?: string; framework?: Framework } | undefined> {
  const names = async (d: string) => (await readdir(d, { withFileTypes: true }).catch(() => [])).filter((e) => e.isFile()).map((e) => e.name);
  const top = await names(dir);
  const has = (n: string) => top.includes(n);
  if (has("Makefile") && !has("prj.conf")) {
    const board = await readRegular(path.join(dir, "bsp", "board.h"), 1024 * 1024);
    if (board !== undefined) {
      const pack = BOARD_PACKS.find((p) => p.buildSystem === "make" && p.files["bsp/board.h"] === board);
      return { starter: pack?.id ?? "a bare-metal starter" };
    }
  }
  if (await isZephyrFolder(dir)) return undefined;
  const cmake = has("CMakeLists.txt") ? ((await readRegular(path.join(dir, "CMakeLists.txt"), 1024 * 1024)) ?? "").slice(0, SCAN_BYTES) : "";
  const folders = ["src", "main", "Core/Src", "Src"];
  const inFolders = await Promise.all(folders.map(async (f) => (await names(path.join(dir, f))).map((n) => `${f}/${n}`)));
  const src = [...top, ...inFolders.flat()];
  const by = (id: string, words: string): { framework: Framework } => ({ framework: { ...frameworkNamed(id)!, words, fromFiles: true } });
  if (has("platformio.ini")) {
    const ini = (await readRegular(path.join(dir, "platformio.ini"), 256 * 1024).catch(() => undefined)) ?? "";
    return /^\s*framework\s*=.*\barduino\b/m.test(ini) ? by("arduino", "platformio.ini, framework arduino") : by("platformio", "platformio.ini");
  }
  const ino = src.find((n) => /\.ino$/i.test(n));
  if (ino) return by("arduino", ino);
  const mainCmake = src.includes("main/CMakeLists.txt") ? ((await readRegular(path.join(dir, "main", "CMakeLists.txt"), 1024 * 1024)) ?? "").slice(0, SCAN_BYTES) : "";
  if (has("sdkconfig") || has("sdkconfig.defaults")) return by("espidf", has("sdkconfig") ? "sdkconfig" : "sdkconfig.defaults");
  if (/idf_component_register\s*\(/.test(mainCmake)) return by("espidf", "idf_component_register in main/CMakeLists.txt");
  if (/idf_component_register\s*\(|\$ENV\{IDF_PATH\}|tools\/cmake\/project\.cmake/.test(cmake)) return by("espidf", "ESP-IDF's project lines in CMakeLists.txt");
  if (/pico_sdk_import|pico_sdk_init\s*\(/.test(cmake) || has("pico_sdk_import.cmake")) return by("picosdk", "pico_sdk_import in CMakeLists.txt");
  const ioc = top.find((n) => /\.ioc$/i.test(n));
  if (ioc) return by("stm32cube", ioc);
  if (has("mbed_app.json") || has("mbed-os.lib")) return by("mbed", has("mbed_app.json") ? "mbed_app.json" : "mbed-os.lib");
  if (has("Cargo.toml")) return by("rust", "Cargo.toml");
  // A hardware description: Verilog, SystemVerilog or VHDL sources, or a pin constraints file beside them.
  const hdlNames = [...src, ...(await Promise.all(["rtl", "hdl"].map(async (f) => (await names(path.join(dir, f))).map((n) => `${f}/${n}`)))).flat()];
  const hdl = hdlNames.find((n) => HDL_FILE.test(n)) ?? hdlNames.find((n) => /\.(?:pcf|xdc|lpf|ucf|qsf)$/i.test(n));
  if (hdl) return by("hdl", hdl);
  const maybe = (id: string, words: string) => { const f = by(id, words); f.framework.weak = true; return f; };
  if (has("code.py")) return maybe("circuitpython", "code.py");
  if (has("main.py") || has("boot.py")) return maybe("micropython", has("main.py") ? "main.py" : "boot.py");
  // What the sources include, in a few files' first part: a header only one framework's code names.
  for (const rel of src.filter((n) => /\.(?:c|cc|cpp|cxx|h|hpp)$/i.test(n)).slice(0, SCAN_FILES)) {
    const text = await readRegular(path.join(dir, rel), 2 * 1024 * 1024).catch(() => undefined);
    if (text === undefined) continue;
    const head = text.slice(0, SCAN_BYTES);
    const hit = HEADERS.find(([, include]) => include.test(head));
    if (hit) return maybe(hit[0], `${rel} includes ${/#\s*include\s*[<"]([^>"]+)[>"]/.exec(hit[1].exec(head)![0])?.[1] ?? "its header"}`);
  }
  return undefined;
}

/**
 * The one block a reply carries for a request in a framework Deployable does not simulate: what is not supported,
 * what Deployable still does, and how to carry on. For bare metal it points to the starter code Deployable has, which
 * an emulator can run.
 */
/** What the build tool does for a project in the framework, as a clause: "builds the project with cargo…", or that there is nothing to build. */
export function buildClause(f: Framework, verb: "builds" | "build" = "builds"): string {
  if (!f.builds) return `${verb === "builds" ? "has" : "there is"} nothing to build (a ${f.name} program is copied to the board as it is)`;
  return `${verb} the project ${f.builds}`;
}
/** Whether the simulated run can run code of the framework: Zephyr (none given) and Arduino sketches. */
export const runsHere = (f: Framework | undefined): boolean => !f || f.id === "arduino";
/** The framework as the code is written in it: "in Arduino", "as a Linux program". */
export const written = (f: Framework) => (f.id === "linux" ? "as a Linux program" : f.id === "hdl" ? "in Verilog or VHDL" : `in ${f.name}`);
/** The framework's code, as a simulated run would be of it: "Arduino code", "a Linux program". */
export const codeOf = (f: Framework) => (f.id === "linux" ? "a Linux program" : f.id === "hdl" ? "an FPGA design (Verilog or VHDL)" : `${f.name} code`);

export function carryOnLines(f: Framework): string {
  const said = !f.words ? "" : f.fromFiles ? ` (this folder holds ${f.words})` : ` (the request says "${f.words}")`;
  if (f.id === "baremetal") {
    return [
      `NOT SUPPORTED BY DEPLOYABLE: a simulated run on pretend pins for bare-metal code${said}. verify runs Zephyr applications only.`,
      "WHAT DEPLOYABLE STILL DOES HERE: holds the requirements to the person's words (the list is on the page); has checked bare-metal starter code for some Arm chips (starter lists it); builds the project with make (build); runs it on an emulated chip where one exists and returns what it printed (simulate), which decides a requirement that has an expect pattern; programs the board when it is plugged into this computer and the person allows it (flash); reads the board's serial port (serial_capture); decides pin timing from a logic-analyser capture (recording); records what the person sees at the board (requirement_witness).",
      `CARRY ON: write the code bare metal, ${f.fromFiles ? "as this project already is" : "as the person asked"}; do not convert it to Zephyr unless they ask. Call starter without a board for the list, then starter with the id that fits their chip; if none fits, write the start-up files yourself and say Deployable had no checked starter. Give each requirement the method simulate with an expect pattern (decided by what the program prints in the emulator), serial (by what the board prints), measure (by a capture) or manual (the person at the board). Pin timing is not decided by an emulated run: record no result for it from build or simulate, and tell the person Deployable did not check it.`,
    ].join("\n");
  }
  if (f.id === "hdl") {
    return [
      `NOT SUPPORTED BY DEPLOYABLE: simulating or synthesising ${codeOf(f)}${said}. Deployable simulates Zephyr applications, which are programs for a microcontroller; logic for an FPGA is not one.`,
      "WHAT DEPLOYABLE STILL DOES HERE: holds the requirements to the person's words (the list is on the page); runs the project's own Makefile where it has one (build, system make), and does not run yosys, nextpnr, Vivado or Quartus itself; judges pin timing from a VCD file by the same checks as a simulated run (recording: source simulator for a VCD written by the person's HDL simulator, real board for a logic-analyser capture); records what the person sees at the board (requirement_witness).",
      `CARRY ON: write the design in Verilog or VHDL, ${f.fromFiles ? "as this project already is" : "as the person asked"}; do not turn it into a microcontroller program. Give each requirement the method measure (decided by a VCD file or a capture, read with recording) or manual (the person at the board). Simulate and synthesise with the person's own tools, and say Deployable ran neither. Nothing is decided until a recording or the person shows it.`,
    ].join("\n");
  }
  return [
    `NOT SUPPORTED BY DEPLOYABLE: a simulated run of ${codeOf(f)}${said}. Deployable simulates Zephyr applications and Arduino sketches only.`,
    `WHAT DEPLOYABLE STILL DOES HERE: holds the requirements to the person's words (the list is on the page); ${buildClause(f)}; programs the board when it is plugged into this computer and the person allows it (flash); reads the board's serial port and decides printed-line requirements from what the board really printed (serial_capture); decides pin timing from a logic-analyser capture (recording); records what the person sees at the board (requirement_witness).`,
    `CARRY ON: write the code ${written(f)}, ${f.fromFiles ? "as this project already is" : "as the person asked"}; do not convert it to Zephyr unless they ask. Give each requirement the method serial (decided by what the board prints), measure (by a capture) or manual (the person at the board). Nothing is decided until the code has run on their board.`,
  ].join("\n");
}
