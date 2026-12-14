import { readdir } from "node:fs/promises";
import path from "node:path";
import { BOARD_PACKS } from "./packs.js";
import { readRegular } from "./safefs.js";

/**
 * Which framework a request is written for, read from the person's own words by a fixed word table (no model).
 * Deployable simulates Zephyr applications only. A request in another framework is still planned and held to the
 * person's words; what Deployable cannot do for it (the simulated run) is said once, with what it still does.
 */
export interface Framework {
  /** The short name kept in the project's target record: "arduino", "espidf", "baremetal"… */
  id: string;
  /** As a person writes it: "Arduino", "ESP-IDF", "bare metal". */
  name: string;
  /** The words of the request it was read from. */
  words: string;
  /** What Deployable's build tool does for a project in it, in a clause that follows "builds the project". */
  builds: string;
}

const TABLE: { id: string; name: string; builds: string; words: RegExp }[] = [
  { id: "espidf", name: "ESP-IDF", builds: "with idf.py when ESP-IDF is installed (build, system espidf)", words: /\besp-?idf\b|\bidf\.py\b/i },
  { id: "platformio", name: "PlatformIO", builds: "with pio when PlatformIO is installed (build, system platformio)", words: /\bplatformio\b|\bplatformio\.ini\b/i },
  { id: "arduino", name: "Arduino", builds: "with pio where the project has a platformio.ini (build, system platformio); Deployable's build tool does not run arduino-cli or the Arduino IDE, so a plain sketch is built by you", words: /\barduino(?![_a-z0-9])|\.ino\b/i },
  { id: "stm32cube", name: "STM32Cube HAL", builds: "with make or cmake where STM32CubeMX generated one (build)", words: /\bstm32cube\w*|\bcubemx\b|\bcubeide\b|\bHAL_\w+\(/i },
  { id: "freertos", name: "FreeRTOS", builds: "with the project's own make or cmake files (build)", words: /\bfreertos\b/i },
  { id: "mbed", name: "Mbed", builds: "with cmake where the project has a CMakeLists.txt (build); Mbed's own tools are not run by Deployable", words: /\bmbed\b/i },
  { id: "rust", name: "Rust", builds: "with cargo when it is installed (build, system cargo)", words: /\brust\b|\bembassy\b|\bcortex-m-rt\b|\bprobe-rs\b/i },
  { id: "micropython", name: "MicroPython", builds: "", words: /\bmicropython\b/i },
  { id: "circuitpython", name: "CircuitPython", builds: "", words: /\bcircuitpython\b/i },
  { id: "picosdk", name: "Pico SDK", builds: "with cmake when the Pico SDK is installed (build, system cmake)", words: /\bpico[- ]sdk\b/i },
  { id: "linux", name: "Linux", builds: "with the project's own make or cmake files on this computer (build), which is not the board unless this computer is it", words: /\braspberry pi(?! pico)\b|\blibgpiod\b|\/sys\/class\/gpio|\bbeaglebone\b|\bjetson\b|\blinux user ?space\b/i },
  { id: "baremetal", name: "bare metal", builds: "with make (build, system make)", words: /\bbare[- ]?metal\b|\bno (?:rtos|operating system|os)\b|\bwithout (?:an? |any )?(?:rtos|operating system|os|zephyr)\b|\bavr-gcc\b|\batmega\d*\w*|\battiny\d*\w*|\bpic(?:1[0268]|24|32)\w*|\bmsp430\w*|\b8051\b|\besp8266\b/i },
];

/** Zephyr named as what the person wants: not "without Zephyr", "no Zephyr", "not Zephyr". */
const WANTS_ZEPHYR = /(?<!\b(?:without|no|not|non|instead of|rather than)[ -])\bzephyr\b|\bnrf connect sdk\b/i;

/**
 * The framework the person's words ask for, or undefined when they say Zephyr or name none (Zephyr is then used).
 * `texts` are the request and the person's answers, never anything the agent wrote.
 */
export function frameworkOf(texts: string[]): Framework | undefined {
  const all = texts.join("\n");
  if (WANTS_ZEPHYR.test(all)) return undefined;
  for (const row of TABLE) {
    const m = row.words.exec(all);
    if (m) return { id: row.id, name: row.name, builds: row.builds, words: m[0].trim().slice(0, 60) };
  }
  return undefined;
}

/** The framework by the name kept in a project's record. */
export function frameworkNamed(id: string | undefined): Framework | undefined {
  const row = id ? TABLE.find((r) => r.id === id) : undefined;
  return row ? { id: row.id, name: row.name, builds: row.builds, words: "" } : undefined;
}

/**
 * What the files of a folder say it is, where it is not a Zephyr project: one of Deployable's own bare-metal
 * starters ("starter"), or a project of another framework. Read from file names and the first lines of the sources;
 * nothing is run.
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
  if (has("CMakeLists.txt") && has("prj.conf")) return undefined;
  const src = [...top, ...(await names(path.join(dir, "src"))), ...(await names(path.join(dir, "main")))];
  const by = (id: string, words: string): { framework: Framework } => ({ framework: { ...frameworkNamed(id)!, words } });
  if (has("platformio.ini")) return by("platformio", "platformio.ini");
  if (src.some((n) => /\.ino$/i.test(n))) return by("arduino", src.find((n) => /\.ino$/i.test(n))!);
  if (has("sdkconfig") || has("sdkconfig.defaults")) return by("espidf", "sdkconfig");
  if (has("Cargo.toml")) return by("rust", "Cargo.toml");
  if (has("code.py")) return by("circuitpython", "code.py");
  if (has("main.py") || has("boot.py")) return by("micropython", has("main.py") ? "main.py" : "boot.py");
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
/** The framework as the code is written in it: "in Arduino", "as a Linux program". */
const written = (f: Framework) => (f.id === "linux" ? "as a Linux program" : `in ${f.name}`);
/** The framework's code, as a simulated run would be of it: "Arduino code", "a Linux program". */
export const codeOf = (f: Framework) => (f.id === "linux" ? "a Linux program" : `${f.name} code`);

export function carryOnLines(f: Framework): string {
  const said = f.words ? ` (the request says "${f.words}")` : "";
  if (f.id === "baremetal") {
    return [
      `NOT SUPPORTED BY DEPLOYABLE: a simulated run on pretend pins for bare-metal code${said}. verify runs Zephyr applications only.`,
      "WHAT DEPLOYABLE STILL DOES HERE: holds the requirements to the person's words (the list is on the page); has checked bare-metal starter code for some Arm chips (starter lists it); builds the project with make (build); runs it on an emulated chip where one exists and returns what it printed (simulate), which decides a requirement that has an expect pattern; programs the board when it is plugged into this computer and the person allows it (flash); reads the board's serial port (serial_capture); decides pin timing from a logic-analyser capture (recording); records what the person sees at the board (requirement_witness).",
      "CARRY ON: write the code bare metal, as the person asked; do not convert it to Zephyr unless they ask. Call starter without a board for the list, then starter with the id that fits their chip; if none fits, write the start-up files yourself and say Deployable had no checked starter. Give each requirement the method simulate with an expect pattern (decided by what the program prints in the emulator), serial (by what the board prints), measure (by a capture) or manual (the person at the board). Pin timing is not decided by an emulated run: record no result for it from build or simulate, and tell the person Deployable did not check it.",
    ].join("\n");
  }
  return [
    `NOT SUPPORTED BY DEPLOYABLE: a simulated run of ${codeOf(f)}${said}. Deployable simulates Zephyr applications only.`,
    `WHAT DEPLOYABLE STILL DOES HERE: holds the requirements to the person's words (the list is on the page); ${buildClause(f)}; programs the board when it is plugged into this computer and the person allows it (flash); reads the board's serial port and decides printed-line requirements from what the board really printed (serial_capture); decides pin timing from a logic-analyser capture (recording); records what the person sees at the board (requirement_witness).`,
    `CARRY ON: write the code ${written(f)}, as the person asked; do not convert it to Zephyr unless they ask. Give each requirement the method serial (decided by what the board prints), measure (by a capture) or manual (the person at the board). Nothing is decided until the code has run on their board.`,
  ].join("\n");
}
