import { askFirst, beforeInstalling, downloadsAgreed } from "./agree.js";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DATA_NOTE, cleanOutput, shownData } from "./clean.js";
import { askText, closedFiles, fetchedText, isThere, needNoYes } from "./closed.js";
import { run, tail, type RunResult } from "./exec.js";
import { movedIn, movedText, settingsNear } from "./moved.js";

export const BUILD_SYSTEMS = ["platformio", "zephyr", "espidf", "cmake", "make", "cargo", "arduino-cli"] as const;
export type BuildSystem = (typeof BUILD_SYSTEMS)[number];
export type BuildAction = "build" | "test" | "clean";

export interface BuildParams {
  system: BuildSystem;
  board?: string;
  environment?: string;
  port?: string;
  /** Zephyr: which of the board's flash runners to use (west flash -r), and which probe (--dev-id), where there is a choice. */
  runner?: string;
  probeId?: string;
  /** Zephyr: set the build folder up afresh (west build -p always), as it must be once boardFilesChanged says so. */
  pristine?: boolean;
}

/**
 * A command to run; an optional one (a clean before a build) may fail without failing the steps. `cwd` is where it
 * runs when that is not the project folder: west looks for its workspace upward from where it is started, so it is
 * started in the Zephyr tree that was chosen, never in a project folder that could bring a workspace of its own.
 */
export type Step = { cmd: string; args: string[]; optional?: boolean; env?: Record<string, string>; cwd?: string } | { removeDir: string };

/** Recognises the build system from the files a project of that kind always has. */
export function detectBuildSystem(dir: string): BuildSystem | undefined {
  const has = (...names: string[]) => names.some((n) => existsSync(path.join(dir, n)));
  if (has("platformio.ini")) return "platformio";
  if (has("Cargo.toml")) return "cargo";
  if (has("prj.conf", "west.yml")) return "zephyr";
  if (has("sdkconfig", "sdkconfig.defaults", "main/CMakeLists.txt")) return "espidf";
  // An Arduino sketch: a folder with its .ino file in it (one with a platformio.ini is PlatformIO's, above).
  if (sketchFile(dir)) return "arduino-cli";
  if (has("CMakeLists.txt")) return "cmake";
  if (has("Makefile", "makefile", "GNUmakefile")) return "make";
  return undefined;
}

/** The sketch file of a folder that is an Arduino sketch: the one named after the folder where there is one, else its first .ino. */
export function sketchFile(dir: string): string | undefined {
  let names: string[];
  try { names = readdirSync(dir).filter((n) => /\.ino$/i.test(n)).sort(); } catch { return undefined; }
  return names.find((n) => n.toLowerCase() === `${path.basename(path.resolve(dir)).toLowerCase()}.ino`) ?? names[0];
}

/* ───── Arduino: boards by the names people use ───── */

export interface ArduinoBoard {
  /** What arduino-cli calls the board: maker:family:board (arduino:avr:uno). */
  fqbn: string;
  /** The core that holds it, which must be installed once: maker:family. */
  core: string;
  /** For a core that Arduino's own index does not list: the index that does. */
  url?: string;
}

const ESP32_URL = "https://espressif.github.io/arduino-esp32/package_esp32_index.json";
const ESP8266_URL = "https://arduino.esp8266.com/stable/package_esp8266com_index.json";
const PICO_URL = "https://github.com/earlephilhower/arduino-pico/releases/download/global/package_rp2040_index.json";
const TEENSY_URL = "https://www.pjrc.com/teensy/package_teensy_index.json";
const STM32_URL = "https://github.com/stm32duino/BoardManagerFiles/raw/main/package_stmicroelectronics_index.json";
const CORE_URLS: Record<string, string> = { "esp32:esp32": ESP32_URL, "esp8266:esp8266": ESP8266_URL, "rp2040:rp2040": PICO_URL, "teensy:avr": TEENSY_URL, "STMicroelectronics:stm32": STM32_URL };

/**
 * Common boards by name, each name with its spaces, dashes and underscores taken out and in lower case ("Arduino
 * Uno R3" is looked up as "unor3"). The longer names come first where one begins like another.
 */
const ARDUINO_BOARDS: [name: RegExp, fqbn: string][] = [
  [/^unor4wifi$/, "arduino:renesas_uno:unor4wifi"], [/^unor4(?:minima)?$/, "arduino:renesas_uno:minima"], [/^unowifi(?:rev2)?$/, "arduino:megaavr:uno2018"],
  [/^uno(?:r3|rev3|smd)?$/, "arduino:avr:uno"], [/^nanoevery$/, "arduino:megaavr:nona4809"], [/^nano33ble(?:sense)?(?:rev2)?$/, "arduino:mbed_nano:nano33ble"],
  [/^nano33iot$/, "arduino:samd:nano_33_iot"], [/^nanorp2040(?:connect)?$/, "arduino:mbed_nano:nanorp2040connect"], [/^nanoesp32$/, "arduino:esp32:nano_nora"],
  [/^nano$/, "arduino:avr:nano"], [/^mega(?:2560)?(?:r3|rev3)?$/, "arduino:avr:mega"], [/^leonardo$/, "arduino:avr:leonardo"], [/^micro$/, "arduino:avr:micro"],
  [/^promini$/, "arduino:avr:pro"], [/^due$/, "arduino:sam:arduino_due_x_dbg"], [/^zero$/, "arduino:samd:arduino_zero_edbg"], [/^mkr1000$/, "arduino:samd:mkr1000"],
  [/^mkrwifi1010$/, "arduino:samd:mkrwifi1010"], [/^mkrzero$/, "arduino:samd:mkrzero"], [/^gigar1(?:wifi)?$|^giga$/, "arduino:mbed_giga:giga"], [/^portentah7$/, "arduino:mbed_portenta:envie_m7"],
  [/^esp32s3(?:devkit\w*|dev|devmodule)?$/, "esp32:esp32:esp32s3"], [/^esp32c3(?:devkit\w*|dev|devmodule)?$/, "esp32:esp32:esp32c3"], [/^esp32s2(?:devkit\w*|dev|devmodule)?$/, "esp32:esp32:esp32s2"],
  [/^esp32c6(?:devkit\w*|dev|devmodule)?$/, "esp32:esp32:esp32c6"], [/^esp32(?:devkit\w*|dev|devmodule|wroom\w*|doit\w*)?$/, "esp32:esp32:esp32"],
  [/^(?:esp8266|nodemcu(?:v2|v3|1\.0)?)$/, "esp8266:esp8266:nodemcuv2"], [/^(?:wemos)?d1mini$/, "esp8266:esp8266:d1_mini"],
  [/^(?:raspberrypi|rpi)?pico2w$/, "rp2040:rp2040:rpipico2w"], [/^(?:raspberrypi|rpi)?pico2$/, "rp2040:rp2040:rpipico2"], [/^(?:raspberrypi|rpi)?picow$/, "rp2040:rp2040:rpipicow"], [/^(?:raspberrypi|rpi)?pico$/, "rp2040:rp2040:rpipico"],
  [/^teensy4\.?1$/, "teensy:avr:teensy41"], [/^teensy4(?:\.?0)?$/, "teensy:avr:teensy40"], [/^bluepill(?:f103c8)?$/, "STMicroelectronics:stm32:GenF1"],
];

/** A board as arduino-cli names it, from the name a person gave, or from an FQBN given as it is. Undefined when the name is not known. */
export function arduinoBoard(name: string | undefined): ArduinoBoard | undefined {
  const given = (name ?? "").trim();
  if (!given) return undefined;
  const board = (fqbn: string): ArduinoBoard => {
    const core = fqbn.split(":").slice(0, 2).join(":");
    return { fqbn, core, ...(CORE_URLS[core] ? { url: CORE_URLS[core] } : {}) };
  };
  if (/^[A-Za-z0-9_.-]+(?::[A-Za-z0-9_.-]+){2}(?::[A-Za-z0-9_.=,-]+)?$/.test(given)) return board(given);
  const key = given.toLowerCase().replace(/^arduino[\s_-]*/, "").replace(/[\s_-]+/g, "");
  const hit = ARDUINO_BOARDS.find(([re]) => re.test(key));
  return hit ? board(hit[1]) : undefined;
}

/** Said when an Arduino build or upload has no board it can name to arduino-cli. */
export const arduinoNeedsBoard = (given?: string): string =>
  `${given ? `"${given}" is not a board name Deployable can turn into arduino-cli's name for it` : "An Arduino sketch is built for one board, and none was named"}. Pass board: a common name (uno, nano, mega, leonardo, nano every, uno r4 wifi, nano 33 ble, esp32, esp32s3, esp32c3, esp8266, pico, pico w, teensy 4.1, bluepill) or the board's full name as arduino-cli lists it (arduino-cli board listall), such as arduino:avr:uno.`;

/** The commands that install arduino-cli and a board's core, as a person would type them. */
export function arduinoInstallCommands(b: ArduinoBoard | undefined, tool: boolean): string[] {
  const url = b?.url ? ` --additional-urls ${b.url}` : "";
  return [
    ...(tool ? ["curl -fsSL https://raw.githubusercontent.com/arduino/arduino-cli/master/install.sh | BINDIR=$HOME/.local/bin sh", 'export PATH="$HOME/.local/bin:$PATH"'] : []),
    `arduino-cli core update-index${url}`,
    `arduino-cli core install ${b?.core ?? "arduino:avr"}${url}`,
  ];
}

/**
 * What is said when arduino-cli, or the core of the board, is not on this computer: nothing was built, nothing is
 * recorded, and these are the commands that put it right. Deployable does not run them: they download programs.
 */
export function arduinoMissing(missing: "tool" | "core", b: ArduinoBoard | undefined, doing: "building" | "uploading" = "building", zephyr = false): string {
  const commands = arduinoInstallCommands(b, missing === "tool").map((c) => `  ${c}`).join("\n");
  const why = missing === "tool" ? "it needs arduino-cli, which is not installed on this computer or not on its PATH" : `the core ${b?.core} for ${b?.fqbn} is not installed in arduino-cli here`;
  return `NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE YET: ${doing} this Arduino sketch with arduino-cli (${why}).\nNothing was ${doing === "building" ? "built" : "uploaded"} or recorded, and the sketch is not at fault. Deployable does not install it for you. These commands do (${missing === "tool" ? "the first downloads arduino-cli's installer from raw.githubusercontent.com; the others download" : "they download"} from downloads.arduino.cc${b?.url ? " and the core's own site" : ""}):\n${commands}\nCARRY ON: ${zephyr ? "unless the person asked for a sketch, the same program written for Zephyr builds here for this board, and gets a page that loads it. Or keep" : "write"} the sketch as planned. To run those commands: ${beforeInstalling()}. Once they have run, call ${doing === "building" ? "build" : "flash"} again. Or the person builds and uploads it with their own Arduino IDE. Until it has run on their board nothing is decided: record no result for it, and tell the person Deployable did not ${doing === "building" ? "build" : "upload"} it.`;
}

/** Whether arduino-cli's own output says the board's core is not installed. */
export const saysCoreMissing = (output: string): boolean => /platform not installed|Platform '[^'\n]+' not found|Error resolving FQBN|platform [\w:.-]+ is not installed|Unknown FQBN/i.test(output);

/** Whether a core is among the ones `arduino-cli core list` printed. */
export const coreListed = (list: string, core: string): boolean => list.split("\n").some((l) => l.trim().split(/\s+/)[0] === core);

/** Values end up as argv entries; refuse anything that could be read as an option or a path trick. */
export function safeArg(name: string, value: string | undefined): string | undefined {
  if (value === undefined || value === "") return undefined;
  if (!/^[A-Za-z0-9_][A-Za-z0-9_./:@+-]{0,127}$/.test(value)) throw new Error(`Invalid ${name}: ${value}`);
  return value;
}

/**
 * A serial or upload port as an argv entry: a device file (/dev/ttyUSB0, /dev/cu.usbserial-1410,
 * /dev/serial/by-id/…), a Windows port (COM5), or a plain name such as an address. Nothing that could be read as an
 * option, and no path that climbs out of /dev.
 */
export function safePort(value: string | undefined): string | undefined {
  if (value === undefined || value === "") return undefined;
  const device = /^\/dev\/[A-Za-z0-9_][A-Za-z0-9_.:@+/-]{0,119}$/.test(value) && !value.split("/").includes("..");
  if (device) return value;
  return safeArg("port", value);
}

/* ───── where things are installed ───── */

const home = () => os.homedir();
/** Deployable's own Zephyr: where its installer puts it (DEPLOYABLE_ZEPHYR_DIR, else ~/.deployable/zephyr). */
export const zephyrRoot = (): string => path.resolve(process.env.DEPLOYABLE_ZEPHYR_DIR || path.join(home(), ".deployable", "zephyr"));
/** Deployable's own Renode: where its installer puts it (DEPLOYABLE_RENODE_DIR, else ~/.deployable/renode). */
export const renodeRoot = (): string => path.resolve(process.env.DEPLOYABLE_RENODE_DIR || path.join(home(), ".deployable", "renode"));
/** The Zephyr release the installer installs; the file it writes as its last step says that release is complete. */
const zephyrRelease = () => process.env.ZEPHYR_VERSION || "v4.5.1";
const zephyrDone = (root: string) => existsSync(path.join(root, `.installed-${zephyrRelease()}`));
/** A complete install of another release, by an earlier Deployable: it is replaced, and still works until it is. */
const olderZephyr = (root: string): string | undefined => list(root).map((f) => /^\.installed-(v\d[\w.]*)$/.exec(f)?.[1]).find((v) => v && v !== zephyrRelease());
/** A workspace that is usable: complete by the installer's own mark, or (set up before the mark existed, or by hand) initialised by west. */
const zephyrUsable = (root: string) => zephyrDone(root) || (existsSync(path.join(root, "ws", "zephyr", "west.yml")) && existsSync(path.join(root, "ws", ".west", "config")));
const list = (dir: string): string[] => { try { return readdirSync(dir); } catch { return []; } };
const readText = (file: string): string => { try { return readFileSync(file, "utf8"); } catch { return ""; } };
const onPath = (dir: string) => {
  if (existsSync(dir) && !(process.env.PATH ?? "").split(path.delimiter).includes(dir)) process.env.PATH = `${dir}${path.delimiter}${process.env.PATH ?? ""}`;
};
/** A program on the PATH; on Windows a program is a .exe. */
export const which = (cmd: string): string | undefined =>
  (process.env.PATH ?? process.env.Path ?? "").split(path.delimiter).filter(Boolean).flatMap((d) => (process.platform === "win32" ? [`${path.join(d, cmd)}.exe`, path.join(d, cmd)] : [path.join(d, cmd)])).find((f) => existsSync(f));

/**
 * Where Zephyr is, found when it is first needed, so that installing it during a session needs no restart.
 * ZEPHYR_BASE wins; otherwise the place Deployable's installer uses, then the hosted bench's. Which compiler a
 * board is built with is chosen per build (toolchainEnv).
 */
export function findZephyr(): string | undefined {
  if (!process.env.ZEPHYR_BASE) {
    const root = [zephyrRoot(), "/opt/zephyr"].find(zephyrUsable);
    if (!root) return undefined;
    process.env.ZEPHYR_BASE = path.join(root, "ws", "zephyr");
    onPath(path.join(root, "venv", "bin"));
  } else if (!which("west")) {
    // ZEPHYR_BASE set by the person (often to the tree Deployable's installer made, <root>/ws/zephyr), and west not
    // on the PATH: the west that tree was set up with is in the installer's environment beside it. Without it every
    // build fails to start, with nothing in its output to say why.
    onPath(path.join(path.dirname(path.dirname(path.resolve(process.env.ZEPHYR_BASE))), "venv", "bin"));
  }
  return process.env.ZEPHYR_BASE;
}

/** A file that ships beside the connector. */
export const beside = (name: string): string | undefined => {
  const file = path.join(path.dirname(process.argv[1] ?? ""), name);
  return existsSync(file) ? file : undefined;
};
const installer = () => beside("install-zephyr.sh");

/* ───── installs, one at a time ───── */

interface Job { promise: Promise<RunResult>; listeners: Set<(chunk: string) => void>; started: number }
/** An install that was run, or one that failed a short while ago and was not run again (`earlier`: when it failed). */
type Installed = RunResult & { earlier?: number };
const jobs = new Map<string, Job>();
/**
 * Installs that failed, by what was asked for. Most fail for a reason that lasts (no network, a download that is
 * refused), and every later call would otherwise wait through the same minutes of trying to print the same failure.
 */
const failures = new Map<string, { at: number; result: RunResult }>();
const RETRY_AFTER_MS = 10 * 60_000;
/** Forgets the installs that failed, so the next call tries again at once. */
export const forgetInstallFailures = (): void => failures.clear();
const lanes = new Map<string, Promise<unknown>>();
let finished = 0;
/** How many installs have finished in this process: what is installed may have changed since a count read earlier. */
export const installsFinished = (): number => finished;

/**
 * Runs an installer, one run of each installer at a time: two runs would remove each other's files. A caller asking
 * for the same install as one already running waits for that one. The run is not tied to the caller's
 * cancellation: a tool call that gives up (or `waitMs` that runs out) stops waiting, and the install carries on, so
 * the next call finds it done or still going rather than half done.
 */
function installOnce(script: string, args: string[], timeoutMs: number, onOutput?: (chunk: string) => void, signal?: AbortSignal, waitMs?: number): Promise<Installed | { waiting: number }> {
  // The last word on it: whoever calls this, no installer starts without the person's yes.
  if (!downloadsAgreed()) return Promise.reject(new Error(askFirst("what this needs")!));
  const key = [script, ...args].join(" ");
  let job = jobs.get(key);
  const failed = job ? undefined : failures.get(key);
  if (failed && Date.now() - failed.at < RETRY_AFTER_MS) return Promise.resolve({ ...failed.result, earlier: failed.at });
  if (!job) {
    const listeners = new Set<(chunk: string) => void>();
    const before = lanes.get(script) ?? Promise.resolve();
    // Started in the installer's own folder, never in the folder this process was started in: that one is a
    // project, and tools an installer runs (python -m, git) read files from where they are started.
    const promise = before.then(() => run("bash", [script, ...args], { cwd: path.dirname(script), timeoutMs, onOutput: (c) => listeners.forEach((l) => l(c)) }));
    const started = Date.now();
    job = { promise, listeners, started };
    jobs.set(key, job);
    lanes.set(script, promise);
    void promise.then((r) => {
      finished++;
      // What was read of the tree may be of the one this install replaced.
      for (const index of [boardIndexes, socIndexes, kconfigs, renames]) index.clear();
      jobs.delete(key);
      if (lanes.get(script) === promise) lanes.delete(script);
      if (r.exitCode === 0) failures.delete(key); else failures.set(key, { at: Date.now(), result: r });
    });
  }
  const { promise, listeners, started } = job;
  if (onOutput) listeners.add(onOutput);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop: (() => void) | undefined;
  const given = new Promise<{ waiting: number }>((resolve) => {
    stop = () => resolve({ waiting: started });
    if (signal?.aborted) stop();
    signal?.addEventListener("abort", stop, { once: true });
    if (waitMs !== undefined) timer = setTimeout(stop, Math.max(0, waitMs));
  });
  return Promise.race([promise, given]).finally(() => {
    if (onOutput) listeners.delete(onOutput);
    if (timer) clearTimeout(timer);
    if (stop) signal?.removeEventListener("abort", stop);
  });
}

/** What is being installed right now, for a status line. */
export function installsRunning(): string[] {
  return [...jobs.keys()].map((k) => k.split(" ").slice(1).join(" ") || path.basename(k.split(" ")[0]!));
}

/** The hosts Deployable's installers download from: Zephyr and its SDK, Python packages, Renode. */
const INSTALL_HOSTS = /^(?:(?:[a-z0-9-]+\.)*github\.com|(?:[a-z0-9-]+\.)*githubusercontent\.com|(?:[a-z0-9-]+\.)*pypi\.org|files\.pythonhosted\.org|(?:[a-z0-9-]+\.)*renode\.io|(?:[a-z0-9-]+\.)*antmicro\.com|(?:[a-z0-9-]+\.)*zephyrproject\.org)$/;

/**
 * Why an install failed, in one line. `requested` is the host the install was downloading from, where that is known:
 * it is named when the output names none of the installers' own hosts. An installer's output ends in whatever its last tool printed: a Python
 * traceback, or the body of a web reply, which on a managed network is a proxy's own page and may hold words
 * addressed to whoever reads it. Neither is passed on: only the refusal and the host, or the installer's own last
 * message, cut before any reply body.
 */
export function installFailure(output: string, requested?: string): string {
  const lines = cleanOutput(output).split("\n").map((l) => l.trimEnd()).filter((l) => l.trim());
  if (!lines.length) return "the installer stopped without saying why";
  const text = lines.join("\n");
  // Only a host the installers really download from is named. Any other address in the output is from the body
  // of a reply (a proxy's own page links to its maker's site), and naming it would blame a host nothing was asked of.
  const host = (near: string) => [...near.matchAll(/https?:\/\/([A-Za-z0-9.-]+)/g)].map((m) => m[1]!.toLowerCase()).filter((h) => INSTALL_HOSTS.test(h)).at(-1) ?? requested;
  // A download that was answered with a refusal: the status and the host say all there is to say.
  const status = /(?:Failed to fetch:?|The requested URL returned error:?|HTTP Error|HTTP error|HTTP status(?: code)?|status code|returned HTTP)\s*:?\s*(\d{3})\b/i.exec(text) ?? /\bcurl: \(\d+\)[^\n]*?\b(\d{3})\b/.exec(text);
  if (status) {
    const from = host(text.slice(0, status.index + status[0].length)) ?? host(text) ?? (/sdk/i.test(text) ? "github.com (the Zephyr SDK's releases)" : undefined);
    const code = Number(status[1]);
    const how = code === 401 || code === 403 || code === 407 ? "was refused" : code === 404 ? "was not found" : "failed";
    return `the download${from ? ` from ${from}` : ""} ${how}: HTTP ${code}${code === 403 || code === 407 ? " (this machine's network does not allow it)" : ""}`;
  }
  const name = /Could not resolve host:? ?([A-Za-z0-9.-]+)?|Temporary failure in name resolution|Name or service not known|getaddrinfo/i.exec(text);
  if (name) return `${name[1] ?? host(text) ?? "the download's host"} could not be reached: its name was not resolved (no network, or a DNS or proxy problem)`;
  const space = /No space left on device/i.exec(text);
  if (space) return "the disk is full (no space left on device)";
  // Else the installer's own last message. Lines of a traceback (the stack, and the code it quotes) are not one.
  const own = lines.filter((l) => !/^Traceback \(most recent call last\)|^\s+File "|^\s{2,}\S|^\s*\^+\s*$|^During handling of|^The above exception/.test(l));
  let last = (own.at(-1) ?? lines.at(-1)!).trim();
  // "SomeError: message" is Python naming its exception; a reply body ({…} or <html…) is not the installer's words.
  last = last.replace(/^(?:[A-Za-z_][\w.]*\.)?[A-Z]\w*(?:Error|Exception):\s*/, "").replace(/\s*[{<][\s\S]*$/, "").replace(/[,:;\s]+$/, "").trim();
  if (!last) return "the installer stopped with an error it did not put into words";
  return last.length > 200 ? `${last.slice(0, 200)}…` : last;
}

/** Said after a failure that was not tried again: when it failed, and when the next try is. */
const notRetried = (r: Installed): string => {
  if (r.earlier === undefined) return "";
  const ago = Math.max(1, Math.round((Date.now() - r.earlier) / 60_000));
  const left = Math.max(1, Math.ceil((RETRY_AFTER_MS - (Date.now() - r.earlier)) / 60_000));
  return ` (It failed ${ago} minute${ago === 1 ? "" : "s"} ago and was not tried again now; the next try is in ${left} minute${left === 1 ? "" : "s"}.)`;
};

const stillInstalling = (what: string, since: number) =>
  `${what} is still being installed (started ${Math.round((Date.now() - since) / 1000)} s ago). It carries on by itself: call this again in a minute, and it continues where it is.`;

/** Puts Deployable's own Renode on the PATH where it is installed, without installing anything. True when a renode is then on the PATH. */
export function renodeOnPath(): boolean {
  const own = renodeRoot();
  if (existsSync(path.join(own, "renode"))) onPath(own);
  return Boolean(which("renode"));
}

/**
 * Makes the Renode emulator ready (the register trace runs on it): one the person put on the PATH is used as it is;
 * else Deployable's own copy, installed on first use with the installer that ships beside the connector (which also
 * finishes or checks a copy without its mark of a complete install). Returns what went wrong, or nothing.
 */
export async function ensureRenode(signal?: AbortSignal, waitMs?: number): Promise<string | undefined> {
  const own = renodeRoot();
  const found = which("renode");
  if (found && path.resolve(path.dirname(found)) !== own) return undefined;
  const script = beside("install-renode.sh");
  if (existsSync(path.join(own, ".installed")) || (!script && existsSync(path.join(own, "renode")))) { onPath(own); return undefined; }
  if (!script) return "the emulator (Renode) is not installed on this machine";
  const ask = askFirst("the emulator Renode (about 85 MB)");
  if (ask) return ask;
  const r = await installOnce(script, [], 10 * 60_000, undefined, signal, waitMs);
  if ("waiting" in r) return stillInstalling("The emulator (Renode)", r.waiting);
  if (r.exitCode !== 0 || !existsSync(path.join(own, ".installed"))) return `the emulator (Renode) could not be installed: ${installFailure(r.output, "builds.renode.io or github.com (Renode's releases)")}.${notRetried(r)}`;
  onPath(own);
  return undefined;
}

/** What to do when Zephyr is not installed and could not be installed here. */
export const ZEPHYR_MISSING = (): string => {
  const script = installer();
  return `Zephyr is not installed on this machine. Run: ${script ? `bash ${script}` : "bash plugin/install-zephyr.sh from the Deployable repository"}  (no administrator rights, a few minutes), or set ZEPHYR_BASE to an existing Zephyr workspace's zephyr directory. Then try again; no restart is needed.`;
};

/** Simulated runs use Zephyr's native_sim board, a program for this computer, which Zephyr builds only on Linux. */
export function simulatedRunProblem(platform: NodeJS.Platform = process.platform): string | undefined {
  if (platform === "linux") return undefined;
  return `Simulated runs need Linux: they build the program as a Linux program (Zephyr's native_sim board), which Zephyr does not support on ${platform === "darwin" ? "macOS" : platform === "win32" ? "Windows" : platform}. Use WSL on Windows, or a Linux machine or container (a cloud session is one). Nothing was installed. Building for a real board does not need Linux.`;
}

/* ───── boards, as the Zephyr tree describes them ───── */

export type Yaml = string | Yaml[] | { [key: string]: Yaml };

/** The part of YAML that Zephyr's board.yml, soc.yml and west.yml use: nested mappings and lists of plain or quoted values. */
export function parseYaml(text: string): Yaml {
  const lines = text.split("\n").map((l) => l.replace(/(^|\s)#.*$/, "").replace(/\s+$/, "")).filter((l) => l.trim()).map((l) => ({ indent: l.search(/\S/), text: l.trim() }));
  let i = 0;
  const value = (v: string) => v.replace(/^(['"])(.*)\1$/, "$2");
  const item = (t: string) => t === "-" || t.startsWith("- ");
  const block = (indent: number): Yaml => {
    if (item(lines[i]!.text)) {
      const out: Yaml[] = [];
      while (i < lines.length && lines[i]!.indent === indent && item(lines[i]!.text)) {
        const rest = lines[i]!.text.slice(1).trim();
        if (!rest) { i++; out.push(i < lines.length && lines[i]!.indent > indent ? block(lines[i]!.indent) : ""); }
        else if (/^[^'"\s][^:]*:(\s|$)/.test(rest)) { lines[i] = { indent: indent + lines[i]!.text.indexOf(rest), text: rest }; out.push(block(lines[i]!.indent)); }
        else { out.push(value(rest)); i++; }
      }
      return out;
    }
    const out: Record<string, Yaml> = {};
    while (i < lines.length && lines[i]!.indent === indent && !item(lines[i]!.text)) {
      const m = /^([^:]+?):(?:\s+(.*))?$/.exec(lines[i]!.text);
      i++;
      if (!m) continue;
      // A text over several lines (full_name: >-), set in below its key.
      if (/^[|>][+-]?\d?$/.test(m[2] ?? "")) {
        const said: string[] = [];
        while (i < lines.length && lines[i]!.indent > indent) said.push(lines[i++]!.text);
        out[m[1]!] = said.join(m[2]!.startsWith("|") ? "\n" : " ");
        continue;
      }
      const next = lines[i];
      out[m[1]!] = m[2] ? value(m[2]) : next && (next.indent > indent || (next.indent === indent && item(next.text))) ? block(next.indent) : "";
    }
    return out;
  };
  return lines.length ? block(lines[0]!.indent) : {};
}

export const field = (y: Yaml | undefined, key: string): Yaml | undefined => (y && typeof y === "object" && !Array.isArray(y) ? y[key] : undefined);
export const items = (y: Yaml | undefined): Yaml[] => (Array.isArray(y) ? y : []);
export const text = (y: Yaml | undefined): string => (typeof y === "string" ? y : "");

/** A variant's name is its path below the SoC or processor: a variant of a variant is "sense/uf2". */
interface BoardEntry { dir: string; full: string; maker: string; revisions: string[]; socs: { name: string; variants: { name: string; cluster?: string }[] }[] }
interface SocEntry { dir: string; series?: string; clusters: string[] }
const boardIndexes = new Map<string, Map<string, BoardEntry>>();
const socIndexes = new Map<string, Map<string, SocEntry>>();

/** A variant and the variants nested in it, each named by its path from the top one (as Zephyr names them). */
const variantPaths = (vs: Yaml | undefined, above = ""): string[] =>
  items(vs).flatMap((v) => {
    const name = text(field(v, "name"));
    if (!name) return [];
    const at = above ? `${above}/${name}` : name;
    return [at, ...variantPaths(field(v, "variants"), at)];
  });

/** Every board the tree has, by name, from its board.yml files (a folder's name need not be its board's). Read once per tree. */
function boardIndex(base: string): Map<string, BoardEntry> {
  let index = boardIndexes.get(base);
  if (index) return index;
  index = new Map();
  const walk = (dir: string, depth: number) => {
    for (const f of list(dir)) {
      const full = path.join(dir, f);
      if (f === "board.yml") {
        const y = parseYaml(readText(full));
        const entries = field(y, "board") ? [field(y, "board")] : items(field(y, "boards"));
        for (const b of entries) {
          const name = text(field(b, "name"));
          // A variant names the processor it is for (cpucluster) at the top; the variants nested in it are for the same one.
          const variants = (s: Yaml) => items(field(s, "variants")).flatMap((v) => {
            const cluster = text(field(v, "cpucluster"));
            return variantPaths([v]).map((p) => ({ name: p, ...(cluster ? { cluster } : {}) }));
          });
          const revisions = items(field(field(b, "revision"), "revisions")).map((r) => text(field(r, "name"))).filter(Boolean);
          if (name) index!.set(name, { dir, full: text(field(b, "full_name")) || name, maker: text(field(b, "vendor")), revisions, socs: items(field(b, "socs")).map((s) => ({ name: text(field(s, "name")), variants: variants(s) })) });
        }
      } else if (depth < 4 && !f.includes(".")) walk(full, depth + 1);
    }
  };
  walk(path.join(base, "boards"), 0);
  boardIndexes.set(base, index);
  return index;
}

/** The names of every board the tree has. */
export function zephyrBoardNames(base: string): string[] {
  return [...boardIndex(base).keys()];
}

/** The board's name as its maker writes it ("Arduino Giga R1"), where the tree has it. */
export function boardFullName(board: string, base = findZephyr()): string | undefined {
  return base ? boardIndex(base).get(board.split(/[/@]/)[0]!)?.full : undefined;
}

/** A board of the tree: Zephyr's name and its maker's, its versions, and the names a build can be made as. */
export interface BoardRow { name: string; full: string; maker: string; revisions: string[]; targets: string[] }

/** Every board the tree has. */
export function zephyrBoardRows(base: string): BoardRow[] {
  return [...boardIndex(base)].map(([name, e]) => ({ name, full: e.full, maker: e.maker, revisions: e.revisions, targets: buildable(e, name, targetsOf(base, name, e)) }));
}

const renames = new Map<string, Map<string, string>>();

/** The names the tree still takes for boards that were given another name, with that name (boards/deprecated.cmake). */
export function renamedBoards(base: string): Map<string, string> {
  const known = renames.get(base);
  if (known) return known;
  const read = new Map([...readText(path.join(base, "boards", "deprecated.cmake")).matchAll(/^\s*set\(\s*([\w/@.-]+)_DEPRECATED\s+([\w/@.-]+)\s*\)/gm)].map((m) => [m[1]!, m[2]!]));
  renames.set(base, read);
  return read;
}

/** The tree's version ("4.1.0"), from its VERSION file; undefined where there is none. */
export function zephyrVersion(base: string): string | undefined {
  const v = readText(path.join(base, "VERSION"));
  const n = (k: string) => new RegExp(`^${k}\\s*=\\s*(\\d+)`, "m").exec(v)?.[1];
  return n("VERSION_MAJOR") && n("VERSION_MINOR") ? `${n("VERSION_MAJOR")}.${n("VERSION_MINOR")}.${n("PATCHLEVEL") ?? "0"}` : undefined;
}

/** Every SoC the tree has, by name, with the folder of the soc.yml that lists it (soc/<maker>/...). Read once per tree. */
export function socIndex(base: string): Map<string, SocEntry> {
  let index = socIndexes.get(base);
  if (index) return index;
  index = new Map();
  const root = path.join(base, "soc");
  const walk = (dir: string, depth: number) => {
    for (const f of list(dir)) {
      const full = path.join(dir, f);
      if (f === "soc.yml") {
        const y = parseYaml(readText(full));
        const rel = path.relative(root, dir).split(path.sep).join("/");
        const add = (socs: Yaml | undefined, series?: string) => {
          for (const s of items(socs)) index!.set(text(field(s, "name")), { dir: rel, ...(series ? { series } : {}), clusters: items(field(s, "cpuclusters")).map((c) => text(field(c, "name"))).filter(Boolean) });
        };
        const seriesOf = (list: Yaml | undefined) => { for (const s of items(list)) add(field(s, "socs"), text(field(s, "name"))); };
        // A family lists its SoCs by series, or (soc/adi/max32) directly.
        for (const fam of items(field(y, "family"))) { seriesOf(field(fam, "series")); add(field(fam, "socs")); }
        seriesOf(field(y, "series"));
        add(field(y, "socs"));
      } else if (depth < 4 && !f.includes(".")) walk(full, depth + 1);
    }
  };
  walk(root, 0);
  socIndexes.set(base, index);
  return index;
}

/**
 * The Zephyr module that holds the drivers of each maker's chips, by the folder of soc/ their SoC is described in.
 * Zephyr's own names; an empty name is a chip Zephyr's own drivers cover (the emulated Stellaris of qemu_cortex_m3).
 */
const SOC_MODULE: Record<string, string> = { st: "hal_stm32", oct: "hal_stm32", nordic: "hal_nordic", nxp: "hal_nxp", espressif: "hal_espressif", raspberrypi: "hal_rpi_pico", ti: "hal_ti", "ti/lm3s6965": "", silabs: "hal_silabs", infineon: "hal_infineon", renesas: "hal_renesas", microchip: "hal_microchip", "microchip/miv": "", atmel: "hal_atmel", gd: "hal_gigadevice", adi: "hal_adi", ambiq: "hal_ambiq", nuvoton: "hal_nuvoton", wch: "hal_wch", telink: "hal_telink", openisa: "hal_openisa", quicklogic: "hal_quicklogic", bflb: "hal_bouffalolab", realtek: "hal_realtek", "realtek/ec": "", sifli: "hal_sifli", "intel/intel_ish": "hal_intel" };

/** One "config" of a Kconfig file: what it selects, and the text defaults it gives, each with the condition it holds under. */
interface KconfigSymbol { selects: { name: string; when?: string }[]; defaults: { value: string; when?: string }[] }
const kconfigs = new Map<string, Map<string, KconfigSymbol>>();

/** The configs in Kconfig files, those of one name put together (a chip is described in Kconfig.soc and again in Kconfig). */
export function parseKconfig(files: string[], into: Map<string, KconfigSymbol> = new Map()): Map<string, KconfigSymbol> {
  for (const f of files) {
    let cur: KconfigSymbol | undefined;
    for (const line of readText(f).replace(/\\\r?\n/g, " ").split(/\r?\n/)) {
      const config = /^\s*(?:menu)?config\s+(\w+)/.exec(line);
      if (config) { cur = into.get(config[1]!) ?? { selects: [], defaults: [] }; into.set(config[1]!, cur); continue; }
      const select = /^\s*select\s+(\w+)(?:\s+if\s+(.+))?$/.exec(line.replace(/\s+#.*$/, "").trimEnd());
      if (select) { cur?.selects.push({ name: select[1]!, ...(select[2] ? { when: select[2] } : {}) }); continue; }
      const def = /^\s*default\s+"([^"]*)"(?:\s+if\s+(.+))?$/.exec(line.trimEnd());
      if (def) cur?.defaults.push({ value: def[1]!, ...(def[2] ? { when: def[2] } : {}) });
    }
  }
  return into;
}

/** Whether a Kconfig condition (names, !, &&, ||, brackets) holds where the names in `on` are set. One that compares values is not decided here and does not hold. */
export function kconfigHolds(when: string | undefined, on: Set<string>): boolean {
  if (!when) return true;
  const tokens = when.match(/&&|\|\||[!()]|\w+|\S/g) ?? [];
  let i = 0;
  let known = true;
  const one = (): boolean => {
    const t = tokens[i++];
    if (t === "!") return !one();
    if (t === "(") { const v = any(); if (tokens[i++] !== ")") known = false; return v; }
    if (!t || !/^\w+$/.test(t)) { known = false; return false; }
    return on.has(t);
  };
  const all = (): boolean => { let v = one(); while (tokens[i] === "&&") { i++; v = one() && v; } return v; };
  const any = (): boolean => { let v = all(); while (tokens[i] === "||") { i++; v = all() || v; } return v; };
  const value = any();
  return known && i === tokens.length && value;
}

/** Zephyr's names for the processor architectures, as a chip selects them, and as its board files (arch:) write them. */
const ARCH_SYMBOL: Record<string, string> = { ARM: "arm", ARM64: "arm64", RISCV: "riscv", XTENSA: "xtensa", X86: "x86", ARC: "arc", SPARC: "sparc", MIPS: "mips", RX: "rx", OPENRISC: "openrisc", MICROBLAZE: "microblaze", NIOS2: "nios2", HEXAGON: "hexagon", TRICORE: "tricore" };

/**
 * The processor architecture a board's build is for, and its toolchain name where Zephyr names one per chip (Xtensa).
 * Found as Zephyr finds it: the board selects its chip, the chip its series, and one of them its architecture. The
 * makers write that in different places, and a chip can have processors of two kinds, so the selections are followed
 * from the board's own name instead of being looked for in a file. Where they lead nowhere, the board's own .yaml
 * file says it.
 */
function boardArch(base: string, dir: string, name: string, quals: string[], socDir: string | undefined): { arch?: string; toolchainName?: string; core?: string } {
  const symbol = (parts: string[]) => parts.join("_").toUpperCase().replace(/[^A-Z0-9_]/g, "_");
  const on = new Set<string>([`BOARD_${symbol([name])}`, `BOARD_${symbol([name, ...quals])}`]);
  const board = parseKconfig(list(dir).filter((f) => /^Kconfig(\.|$)/.test(f) && !/defconfig/.test(f)).map((f) => path.join(dir, f)));
  const maker = path.join(base, "soc", (socDir ?? "").split("/")[0]!);
  let chips = kconfigs.get(maker);
  if (!chips) {
    const files: string[] = [];
    const walk = (d: string, depth: number) => { for (const f of list(d)) { if (/^Kconfig(\.|$)/.test(f)) files.push(path.join(d, f)); else if (depth < 6 && !f.includes(".")) walk(path.join(d, f), depth + 1); } };
    if (socDir) walk(maker, 0);
    chips = parseKconfig(files);
    kconfigs.set(maker, chips);
  }
  const todo = [...on];
  for (let next = todo.pop(); next !== undefined; next = todo.pop()) {
    for (const sel of [...(board.get(next)?.selects ?? []), ...(chips.get(next)?.selects ?? [])]) if (!on.has(sel.name) && kconfigHolds(sel.when, on)) { on.add(sel.name); todo.push(sel.name); }
  }
  let arch = Object.keys(ARCH_SYMBOL).filter((a) => on.has(a)).map((a) => ARCH_SYMBOL[a]!)[0];
  if (!arch) {
    const said = list(dir).filter((f) => f.endsWith(".yaml")).map((f) => readText(path.join(dir, f))).map((t) => ({ id: /^identifier:\s*(\S+)/m.exec(t)?.[1]?.replace(/@[^/]*/, ""), arch: /^arch:\s*(\w+)/m.exec(t)?.[1] })).filter((y) => y.id && y.arch);
    const target = [name, ...quals].join("/");
    const kinds = new Set(said.filter((y) => y.id!.split("/")[0] === name).map((y) => y.arch));
    arch = said.find((y) => y.id === target)?.arch ?? (kinds.size === 1 ? [...kinds][0] : undefined);
  }
  const toolchainName = chips.get("SOC_TOOLCHAIN_NAME")?.defaults.find((d) => kconfigHolds(d.when, on))?.value;
  const core = [...on].map((x) => /^CPU_(CORTEX_[AMR]\w*)$/.exec(x)?.[1]).find(Boolean);
  return { ...(arch ? { arch } : {}), ...(toolchainName ? { toolchainName } : {}), ...(core ? { core } : {}) };
}

/** The names a board has as Zephyr lists them: each processor of its chip (or the chip, where it has one), then the variants of each. */
function targetsOf(base: string, name: string, entry: BoardEntry): string[] {
  const socs = socIndex(base);
  return entry.socs.flatMap((s) => {
    const clusters = socs.get(s.name)?.clusters ?? [];
    if (!clusters.length) return [`${name}/${s.name}`, ...s.variants.map((v) => `${name}/${s.name}/${v.name}`)];
    return [...clusters.map((c) => `${name}/${s.name}/${c}`), ...clusters.flatMap((c) => s.variants.filter((v) => v.cluster === c).map((v) => `${name}/${s.name}/${c}/${v.name}`))];
  });
}

/** The devicetree file of a full name, as Zephyr picks it: <board>_<qualifiers>.dts, else the short form without the SoC. */
function dtsOf(dir: string, target: string): string | undefined {
  const [name, ...quals] = target.split("/");
  const names = new Set([[name, ...quals].join("_"), [name, ...quals.slice(1)].join("_")]);
  return [...names].map((f) => path.join(dir, `${f}.dts`)).find((f) => existsSync(f));
}

/** Of a board's names, the ones it has a devicetree file for: the others Zephyr lists, and cannot build. */
const buildable = (entry: BoardEntry, name: string, targets: string[]): string[] => targets.filter((t) => dtsOf(entry.dir, t));

export interface ZephyrBoard {
  /** The board's name and the folder that describes it. */
  name: string;
  dir: string;
  /** The SoC the name picks, and the folder of soc/ that describes it (st/stm32, nordic, ...). */
  soc?: string;
  socDir?: string;
  /** The Zephyr module the chip's drivers are in, where they are not Zephyr's own. */
  module?: string;
  /** Every module a build for the board reads: the one above, and the one that describes its processor's core. */
  modules?: string[];
  /** The processor architecture (arm, riscv, xtensa, ...) and the Zephyr SDK compiler for it. */
  arch?: string;
  toolchain?: string;
  /** The board's devicetree file, as Zephyr picks it for this name. */
  dts?: string;
  /** The full names this board can be built as. */
  targets: string[];
  /** Set when the name does not pick one of them: what is wrong with it. */
  problem?: string;
}

/** The compiler in the Zephyr SDK for each architecture. */
const SDK_TOOLCHAIN: Record<string, string> = { arm: "arm-zephyr-eabi", arm64: "aarch64-zephyr-elf", riscv: "riscv64-zephyr-elf", x86: "x86_64-zephyr-elf", arc: "arc-zephyr-elf", sparc: "sparc-zephyr-elf", mips: "mips-zephyr-elf", rx: "rx-zephyr-elf", openrisc: "or1k-zephyr-elf", microblaze: "microblazeel-zephyr-elf", nios2: "nios2-zephyr-elf" };

/**
 * A board name (name[@revision][/soc[/cpucluster][/variant]]) resolved the way Zephyr resolves it, through the
 * tree's board.yml and soc.yml files. Undefined where the tree has no board of that name.
 */
export function zephyrBoard(base: string, board: string): ZephyrBoard | undefined {
  // A name from before a board or its processor was renamed (rpi_pico2/rp2350a/m33) builds as the name it has now.
  const m = /^([^@/]+)(?:@[^/]*)?(?:\/(.*))?$/.exec(renamedBoards(base).get(board.trim().replace(/@[^/]*/, "")) ?? board.trim());
  if (!m) return undefined;
  const name = m[1]!;
  const entry = boardIndex(base).get(name);
  if (!entry) return undefined;
  // A board with one chip may leave the chip out: name//cpuapp is name/<its chip>/cpuapp.
  const rest = m[2] ?? "";
  const given = (rest.startsWith("/") && entry.socs.length === 1 ? `${entry.socs[0]!.name}${rest}` : rest).split("/").filter(Boolean);
  const socs = socIndex(base);
  const targets = targetsOf(base, name, entry);
  const out: ZephyrBoard = { name, dir: entry.dir, targets };
  const soc = given[0] ? entry.socs.find((x) => x.name === given[0]) : entry.socs[0];
  const s = soc ? socs.get(soc.name) : undefined;
  const quals = given.length ? given : soc ? [soc.name] : [];
  // A board with more than one chip, or a chip with processors, must be named down to one processor.
  if (!soc || !targets.includes([name, ...quals].join("/")) || (entry.socs.length > 1 && !given.length)) {
    const kind = s?.clusters.length ? "processor" : "chip";
    const can = buildable(entry, name, targets);
    const names = (can.length ? can : targets).join(", ");
    const count = s?.clusters.length ? new Set((can.length ? can : targets).map((t) => t.split("/").slice(0, 3).join("/"))).size : entry.socs.length;
    out.problem = soc && given.length <= 1 && (s?.clusters.length || entry.socs.length > 1)
      ? `${board} ${count > 1 ? `has more than one ${kind}; name the one to build for` : `must be named with its ${kind}`}: ${names}`
      : `${board} is not one of the names ${name} can be built as: ${names}`;
  }
  if (!soc) return out;
  out.soc = soc.name;
  if (s) {
    out.socDir = s.dir;
    const module = SOC_MODULE[s.dir] ?? SOC_MODULE[s.dir.split("/")[0]!];
    if (module) out.module = module;
    const { arch, toolchainName, core } = boardArch(base, entry.dir, name, quals, s.dir);
    if (arch) out.arch = arch;
    // Arm's description of its cores: version 6 for the Cortex-M ones where the tree uses it (Zephyr 4.2 and newer),
    // version 5 for the others and in older trees. An Xtensa core's is Espressif's own, else a module by itself.
    const cores = arch === "arm" ? [!/^CORTEX_[AR]/.test(core ?? "") && existsSync(path.join(base, "modules", "cmsis_6")) ? "cmsis_6" : "cmsis"] : arch === "xtensa" && module !== "hal_espressif" ? ["hal_xtensa"] : [];
    out.modules = [...cores, ...(module ? [module] : [])];
    const toolchain = arch === "xtensa" ? (toolchainName ? `xtensa-${toolchainName}_zephyr-elf` : undefined) : arch ? SDK_TOOLCHAIN[arch] : undefined;
    if (toolchain) out.toolchain = toolchain;
  }
  const dts = dtsOf(entry.dir, [name, ...quals].join("/"));
  if (dts && !out.problem) out.dts = dts;
  return out;
}

/* ───── the compiler for a real board ───── */

/**
 * The Zephyr SDKs on this machine: the one named, the ones registered with CMake (as the SDK's setup does), and
 * zephyr-sdk* folders where Zephyr itself looks for them. The one named comes first; the rest newest first, the
 * order Zephyr picks them in, so a build here uses the SDK a build by hand would.
 */
function sdkDirs(): string[] {
  const h = home();
  const named = process.env.ZEPHYR_SDK_INSTALL_DIR ? [path.resolve(process.env.ZEPHYR_SDK_INSTALL_DIR)] : [];
  const dirs: string[] = [];
  const registry = path.join(h, ".cmake", "packages", "Zephyr-sdk");
  for (const f of list(registry)) { const cmake = readText(path.join(registry, f)).trim(); if (cmake) dirs.push(path.dirname(cmake)); }
  // As CMake matches <place>/Zephyr-sdk*: any letter case, with or without a version after it.
  for (const place of [zephyrRoot(), path.join(h, ".deployable"), h, path.join(h, ".local"), path.join(h, ".local", "opt"), path.join(h, "bin"), "/opt", "/usr/local", "/usr"]) {
    for (const f of list(place)) if (f.toLowerCase().startsWith("zephyr-sdk")) dirs.push(path.join(place, f));
  }
  const version = (d: string) => readText(path.join(d, "sdk_version")).trim().split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  const newer = (a: string, b: string) => { const x = version(a), y = version(b); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0); return 0; };
  const found = [...new Set(dirs.map((d) => path.resolve(d)))].filter((d) => !named.includes(d) && existsSync(path.join(d, "sdk_version"))).sort(newer);
  return [...named.filter((d) => existsSync(path.join(d, "sdk_version"))), ...found];
}

/** Whether a tree takes an SDK of that version: it names the oldest it takes, and SDK 1.0 is not for a tree that takes older ones. */
function sdkFits(base: string | undefined, sdk: string): boolean {
  const least = base ? /find_package\(Zephyr-sdk\s+(\d+)\.(\d+)/.exec(readText(path.join(base, "cmake", "modules", "FindHostTools.cmake"))) : null;
  const [major = 0, minor = 0] = readText(path.join(sdk, "sdk_version")).trim().split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  if (!least) return true;
  const [needMajor, needMinor] = [Number(least[1]), Number(least[2])];
  return major === needMajor ? minor >= needMinor : major > needMajor && needMajor >= 1;
}

/**
 * An SDK with that compiler in it that the tree takes. From SDK 1.0 on the GNU compilers are in a folder of their own
 * (gnu/). One Deployable's installer put in its own folder counts only once the installer marked it complete.
 */
function sdkWith(toolchain: string, base = process.env.ZEPHYR_BASE): string | undefined {
  const root = zephyrRoot();
  const gcc = path.join(toolchain, "bin", `${toolchain}-gcc${process.platform === "win32" ? ".exe" : ""}`);
  return sdkDirs().find((d) => (existsSync(path.join(d, "gnu", gcc)) || existsSync(path.join(d, gcc))) && sdkFits(base, d)
    && (!d.startsWith(root + path.sep) || existsSync(path.join(d, `.installed-${toolchain}`)) || existsSync(path.join(root, `.installed-sdk-${toolchain}`))));
}

const NO_COMPILER_NEEDED = /^(native_|unit_testing)/;

/**
 * The settings that make a build for this board use a compiler that can build for it: a Zephyr SDK that has the
 * board's compiler, else, for an Arm board, the Arm GNU toolchain (arm-none-eabi-gcc) on the PATH. A toolchain the
 * person chose (ZEPHYR_TOOLCHAIN_VARIANT) is left as it is. Empty where nothing is to be set or nothing was found.
 */
export function toolchainEnv(board: string): Record<string, string> {
  if (NO_COMPILER_NEEDED.test(board) || process.env.ZEPHYR_TOOLCHAIN_VARIANT) return {};
  const base = findZephyr();
  const b = base ? zephyrBoard(base, board) : undefined;
  const sdk = b?.toolchain ? sdkWith(b.toolchain) : undefined;
  if (sdk) return { ZEPHYR_TOOLCHAIN_VARIANT: "zephyr", ZEPHYR_SDK_INSTALL_DIR: sdk };
  const gcc = process.env.GNUARMEMB_TOOLCHAIN_PATH ? [path.join(process.env.GNUARMEMB_TOOLCHAIN_PATH, "bin", "arm-none-eabi-gcc")].find((f) => existsSync(f) || existsSync(`${f}.exe`)) : which("arm-none-eabi-gcc");
  if (gcc && (!b || b.arch === "arm")) return { ZEPHYR_TOOLCHAIN_VARIANT: "gnuarmemb", GNUARMEMB_TOOLCHAIN_PATH: process.env.GNUARMEMB_TOOLCHAIN_PATH ?? path.dirname(path.dirname(gcc)) };
  return {};
}

/**
 * One of the Arm GNU toolchain's programs (arm-none-eabi-readelf…) as this computer has it: by that name on the PATH
 * or in the person's own toolchain, else the same program of the Zephyr SDK, which calls it arm-zephyr-eabi-readelf.
 * Any other command, and one that is nowhere, is given back as it is.
 */
export function armTool(command: string): string {
  const tool = /^arm-none-eabi-([\w+-]+)$/.exec(command)?.[1];
  if (!tool || which(command)) return command;
  const exe = process.platform === "win32" ? ".exe" : "", base = findZephyr(), sdk = sdkWith("arm-zephyr-eabi", base), own = process.env.GNUARMEMB_TOOLCHAIN_PATH;
  const zephyrs = path.join("arm-zephyr-eabi", "bin", `arm-zephyr-eabi-${tool}${exe}`);
  return [...(own ? [path.join(own, "bin", `${command}${exe}`)] : []), ...(sdk ? [path.join(sdk, "gnu", zephyrs), path.join(sdk, zephyrs)] : [])].find((f) => existsSync(f)) ?? command;
}

const ARCH_NAME: Record<string, string> = { arm: "Arm", arm64: "64-bit Arm", riscv: "RISC-V", xtensa: "Xtensa", x86: "x86", arc: "ARC" };

/**
 * Why no compiler on this machine can build for this (real) board, with how to get one; undefined where one can,
 * where none is needed (the simulated board), where the person chose their own toolchain, or where the tree does not
 * know the board (the build then says so itself).
 */
export function toolchainProblem(board: string): string | undefined {
  if (NO_COMPILER_NEEDED.test(board) || process.env.ZEPHYR_TOOLCHAIN_VARIANT) return undefined;
  const base = findZephyr();
  const b = base ? zephyrBoard(base, board) : undefined;
  if (!b?.arch || Object.keys(toolchainEnv(board)).length) return undefined;
  const kind = ARCH_NAME[b.arch] ?? b.arch;
  const script = installer();
  const own = base && path.resolve(base) === path.join(zephyrRoot(), "ws", "zephyr");
  const sdk = b.toolchain
    ? script && own
      ? `Deployable installs it by itself when it builds for the board; to do it now run: bash ${script} --sdk ${b.toolchain}  (Zephyr's own compiler for ${kind} chips: about 100 to 200 MB to download, a few minutes, no administrator rights).`
      : `Install the Zephyr SDK with just that compiler: west sdk install --no-hosttools --gnu-toolchains ${b.toolchain}, run in the Zephyr workspace (--toolchains in place of --gnu-toolchains before Zephyr 4.4; about 100 to 200 MB, a few minutes).`
    : `Install the Zephyr SDK with the compiler for this chip (west sdk install, run in the Zephyr workspace).`;
  const gnu = b.arch === "arm" ? " Or put the Arm GNU toolchain (arm-none-eabi-gcc) on the PATH, or name its folder in GNUARMEMB_TOOLCHAIN_PATH." : "";
  return `No compiler for ${kind} chips is installed on this machine, so the program cannot be built for ${board} yet. This is not a fault in the program, and changing its code or settings will not fix it; the simulated run does not need this compiler. ${sdk}${gnu}`;
}

/**
 * Makes a compiler for the board ready, installing the Zephyr SDK's compiler for its architecture with the installer
 * when Deployable's own Zephyr is in use. Returns what is still wrong, or nothing.
 */
export async function ensureToolchain(board: string, onOutput?: (chunk: string) => void, signal?: AbortSignal, waitMs?: number): Promise<string | undefined> {
  const problem = toolchainProblem(board);
  if (!problem) return undefined;
  const script = installer();
  const base = findZephyr();
  const b = base ? zephyrBoard(base, board) : undefined;
  if (!script || !b?.toolchain || !base || path.resolve(base) !== path.join(zephyrRoot(), "ws", "zephyr")) return problem;
  const ask = askFirst(`the compiler for ${board} (100 to 200 MB)`);
  if (ask) return ask;
  onOutput?.(`No compiler for ${board} here yet: installing ${b.toolchain} (first time only)…\n`);
  const r = await installOnce(script, ["--sdk", b.toolchain], 30 * 60_000, onOutput, signal, waitMs);
  if ("waiting" in r) return stillInstalling(`The compiler for ${board} (${b.toolchain})`, r.waiting);
  const left = toolchainProblem(board);
  return left ? `${left}\n\nInstalling it now did not work: ${installFailure(r.output, "github.com (the Zephyr SDK's releases)")}.${notRetried(r)}` : undefined;
}

/** The live board's processor is RISC-V; its compiler is the SDK's, or the part of it that one processor needs. */
const LIVE_COMPILER = "riscv64-zephyr-elf";
/** The environment the live board's program is built with, installing its compiler first where it can be. A string is why there is none. */
export async function liveToolchain(onOutput?: (chunk: string) => void, signal?: AbortSignal): Promise<Record<string, string> | string> {
  const root = zephyrRoot();
  const own = () => list(root).filter((d) => /^zephyr-sdk-[\d.]+$/.test(d)).map((d) => path.join(root, d)).find((d) => existsSync(path.join(d, `.live-${LIVE_COMPILER}`)));
  const have = () => { const sdk = sdkWith(LIVE_COMPILER) ?? own(); return sdk ? { ZEPHYR_TOOLCHAIN_VARIANT: "zephyr", ZEPHYR_SDK_INSTALL_DIR: sdk } : undefined; };
  const there = have();
  if (there) return there;
  const script = installer(), base = findZephyr();
  if (!script || !base || path.resolve(base) !== path.join(root, "ws", "zephyr")) return `the compiler for its processor (${LIVE_COMPILER} of the Zephyr SDK) is not on this computer`;
  if (!downloadsAgreed()) return "the compiler for its processor (150 MB) is downloaded only after the person has agreed (setup)";
  const r = await installOnce(script, ["--live"], 30 * 60_000, onOutput, signal);
  if ("waiting" in r) return "the compiler for its processor is still being installed";
  return have() ?? `the compiler for its processor could not be installed: ${installFailure(r.output, "github.com (the Zephyr SDK's releases)")}`;
}

/* ───── Zephyr itself, and the modules a board needs ───── */

/** Where west.yml puts each module, by name. */
function modulePaths(base: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of items(field(field(parseYaml(readText(path.join(base, "west.yml"))), "manifest"), "projects"))) {
    const name = text(field(p, "name"));
    if (name) out.set(name, text(field(p, "path")) || name);
  }
  return out;
}

/** The modules the tree lists that are on this computer: the name each gives itself, its folder, and its files on the web at the release the tree takes. */
export function modulePlaces(base: string): { name: string; dir: string; web?: string }[] {
  const manifest = field(parseYaml(readText(path.join(base, "west.yml"))), "manifest");
  const remotes = new Map(items(field(manifest, "remotes")).map((r) => [text(field(r, "name")), text(field(r, "url-base"))]));
  const usual = text(field(field(manifest, "defaults"), "remote"));
  return items(field(manifest, "projects")).flatMap((p) => {
    const listed = text(field(p, "name"));
    const dir = path.join(path.dirname(base), text(field(p, "path")) || listed);
    const own = readText(path.join(dir, "zephyr", "module.yml"));
    if (!listed || !own) return [];
    const from = remotes.get(text(field(p, "remote")) || usual);
    const web = from && /^https:\/\/github\.com\//.test(from) ? `${from}/${text(field(p, "repo-path")) || listed}/blob/${text(field(p, "revision"))}` : undefined;
    return [{ name: /^name:\s*['"]?([\w-]+)/m.exec(own)?.[1] ?? listed, dir, ...(web ? { web } : {}) }];
  });
}

/** A module is there once its files are: a fetch that failed leaves its folder with nothing in it but .git. */
function moduleFetched(base: string, name: string, paths: Map<string, string>): boolean {
  const ws = path.dirname(base);
  const where = paths.get(name) ?? path.join("modules", name.startsWith("hal_") ? "hal" : "lib", name.replace(/^hal_/, ""));
  return list(path.join(ws, where)).some((f) => f !== ".git");
}

/**
 * Makes Zephyr ready for a build, installing what is missing with the installer that ships beside the connector:
 * Zephyr itself on first use (and the rest of an install that was cut short), and for a real board the module its
 * chip's drivers are in. A Zephyr the person set up themselves (ZEPHYR_BASE, or one outside Deployable's own
 * folder) is used as it is and never changed. A simulated run (no board, or native_*) needs Linux, and that is said
 * before anything is downloaded. An install keeps going when the caller stops waiting (its signal, or `waitMs`), and
 * the reply then says it is still going. Returns what went wrong, or nothing.
 */
export async function ensureZephyr(board?: string, onOutput?: (chunk: string) => void, signal?: AbortSignal, waitMs?: number): Promise<string | undefined> {
  if (!board || /^native_/.test(board)) {
    const problem = simulatedRunProblem();
    if (problem) return problem;
  }
  const script = installer();
  const root = zephyrRoot();
  const ownBase = path.join(root, "ws", "zephyr");
  let base = findZephyr();
  if (script && (!base || path.resolve(base) === ownBase) && !zephyrDone(root)) {
    const older = olderZephyr(root);
    const ask = askFirst(`Zephyr ${zephyrRelease().replace(/^v/, "")} (about 750 MB on the disk, from github.com and pypi.org)`);
    // An older one that is whole still builds: it is used until the person has agreed.
    if (ask && !(older && base)) return ask;
    if (!ask) {
      if (older) onOutput?.(`This Deployable builds with Zephyr ${zephyrRelease()}; the ${older} an earlier one installed is replaced now (once)…\n`);
      const r = await installOnce(script, [], 30 * 60_000, onOutput, signal, waitMs);
      if ("waiting" in r) return stillInstalling(`Zephyr ${zephyrRelease()} (about 750 MB, once)`, r.waiting);
      base = findZephyr();
      // An update that could not be fetched (no network just now) leaves the older release whole, and it still builds.
      if (r.exitCode !== 0 && base && olderZephyr(root)) onOutput?.(`Zephyr ${zephyrRelease()} could not be fetched (${installFailure(r.output)}), so ${olderZephyr(root)} is used for now.\n`);
      else if (r.exitCode !== 0 || !base) return `Zephyr could not be installed: ${installFailure(r.output)}.${notRetried(r)}\n\n${ZEPHYR_MISSING()}`;
    }
  }
  if (!base) return ZEPHYR_MISSING();
  if (!board || /^(native_|qemu_x86|unit_testing)/.test(board) || !script || path.resolve(base) !== ownBase) return undefined;
  // The C library comes with the Zephyr SDK's compilers; a build with another compiler takes it from a module.
  const other = process.env.ZEPHYR_TOOLCHAIN_VARIANT ? process.env.ZEPHYR_TOOLCHAIN_VARIANT !== "zephyr" : toolchainEnv(board).ZEPHYR_TOOLCHAIN_VARIANT === "gnuarmemb";
  const paths = modulePaths(base);
  const missing = [...(zephyrBoard(base, board)?.modules ?? []), ...(other ? ["picolibc"] : [])].filter((m) => paths.has(m) && !moduleFetched(base!, m, paths));
  if (!missing.length) return undefined;
  const ask = askFirst(`the chip support for ${board} (${missing.join(", ")}: up to 1.5 GB for the makers with most chips)`);
  if (ask) return ask;
  // Said before it starts: a chip maker's module is some hundred MB, and the wait is otherwise unexplained.
  onOutput?.(`Fetching the Zephyr modules ${board} needs (${missing.join(", ")}) from github.com: first time only, and a chip maker's module can be several hundred MB…\n`);
  const r = await installOnce(script, missing, 30 * 60_000, onOutput, signal, waitMs);
  if ("waiting" in r) return stillInstalling(`The Zephyr modules ${board} needs (${missing.join(", ")})`, r.waiting);
  // Most often the network: the modules come from github.com. The next build tries again (west carries on from what
  // a failed fetch left).
  return r.exitCode === 0 && missing.every((m) => moduleFetched(base!, m, paths)) ? undefined : `The Zephyr modules this board needs (${missing.join(", ")}) could not be fetched. They come from github.com, so this machine must be able to reach it; a build for the board tries again${r.earlier === undefined ? " (not within the next 10 minutes)" : ""}.\nWhy: ${installFailure(r.output)}.${notRetried(r)}`;
}

/** When a library being fetched came to be there (performance.now), by its folder; 0 while it is still on its way. */
const arrivals = new Map<string, number>();

/**
 * Fetches libraries Zephyr keeps outside its own tree (LVGL, a file system, the sensor code of a chip maker), each
 * under the name Zephyr's settings know it by (HAL_ST). Only those its own list has, into Deployable's own Zephyr:
 * a tree the person set up is never changed, and the command is given instead. Nothing is fetched that is there.
 * `since`: when the build that went without them began. One that another build (the simulated run's, made beside the
 * board's) fetched after that is there now and was not then: it is counted as fetched, so that the build is made again.
 */
export async function ensureLibraries(symbols: string[], onOutput?: (chunk: string) => void, signal?: AbortSignal, waitMs?: number, since = Infinity): Promise<{ fetched: string[]; problem?: string }> {
  const base = findZephyr();
  if (!base || !symbols.length) return { fetched: [] };
  const paths = modulePaths(base);
  const asked = [...paths.keys()].filter((n) => symbols.includes(n.toUpperCase().replace(/[^A-Z0-9]+/g, "_")));
  const arrival = (n: string) => arrivals.get(path.join(base, "..", paths.get(n)!));
  // The folder of one still being fetched is there before its files are.
  const names = asked.filter((n) => !moduleFetched(base, n, paths) || arrival(n) === 0);
  const arrived = asked.filter((n) => !names.includes(n) && (arrival(n) ?? -1) >= since);
  if (!names.length) return { fetched: arrived };
  const script = installer();
  if (!script || path.resolve(base) !== path.join(zephyrRoot(), "ws", "zephyr")) return { fetched: [], problem: `The code needs ${names.join(", ")}, which the Zephyr in ${base} does not have yet. It is the person's own Zephyr, so nothing was changed in it: \`west update ${names.join(" ")}\`, run there, fetches ${names.length === 1 ? "it" : "them"}.` };
  const ask = askFirst(names.join(", "));
  if (ask) return { fetched: [], problem: ask };
  onOutput?.(`The code uses ${names.join(", ")}: fetching ${names.length === 1 ? "it" : "them"} from github.com (once)…\n`);
  const at = (n: string) => path.join(base, "..", paths.get(n)!);
  for (const n of names) arrivals.set(at(n), 0);
  const r = await installOnce(script, names, 30 * 60_000, onOutput, signal, waitMs);
  if ("waiting" in r) return { fetched: [], problem: stillInstalling(names.join(", "), r.waiting) };
  for (const n of names) if (r.exitCode === 0 && moduleFetched(base, n, paths)) arrivals.set(at(n), performance.now()); else arrivals.delete(at(n));
  if (r.exitCode === 0 && names.every((n) => moduleFetched(base, n, paths))) return { fetched: [...arrived, ...names] };
  return { fetched: [], problem: `The code needs ${names.join(", ")}, which could not be fetched from github.com: ${installFailure(r.output)}.${notRetried(r)}` };
}

/** Whether a tree is the person's own, which is never changed, and not the one Deployable installed. */
const theirOwn = (base: string): boolean => !installer() || path.resolve(base) !== path.join(zephyrRoot(), "ws", "zephyr");

/**
 * Fetches the files a chip maker gives only compiled that a failed build stopped for (closed.ts): by itself where they
 * are under an open licence, and where they are under the maker's own once the person has agreed, which `agreed` says
 * by the module's name. Fetches nothing otherwise, and never into the person's own Zephyr: explainBuildFailure then
 * says what to ask, or gives the command.
 */
export async function ensureClosedFiles(base: string, output: string, agreed?: string, onOutput?: (chunk: string) => void, signal?: AbortSignal, waitMs?: number): Promise<{ fetched?: string; problem?: string }> {
  const c = closedFiles(base, output);
  const script = installer();
  if (!c || !script || theirOwn(base) || isThere(c)) return {};
  const free = needNoYes(c);
  if (!free && agreed !== c.module) return {};
  const ask = askFirst(`what ${c.maker} gives only compiled (${c.module})`);
  if (ask) return { problem: ask };
  onOutput?.(`The program uses files ${c.maker} gives only compiled: fetching ${c.count === 1 ? "one" : c.count} (once)…\n`);
  const r = await installOnce(script, ["--maker-files", c.module, ...(c.only ? ["--only", c.only] : [])], 30 * 60_000, onOutput, signal, waitMs);
  if ("waiting" in r) return { problem: stillInstalling(`What ${c.maker} gives only compiled (${c.module})`, r.waiting) };
  if (isThere(c)) return { fetched: fetchedText(c, !free) };
  return { problem: `The program uses files ${c.maker} gives only compiled (${c.module}), which could not be fetched: ${installFailure(r.output)}.${notRetried(r)}` };
}

/** The times a build is made again with what was fetched for it: a library can need another, which only the build with the first one says. */
const LIBRARY_ROUNDS = 4;

/**
 * Makes a failed build again with the libraries it went without, as often as it names others. `build` is the build,
 * always from a fresh folder; `lacking` reads what one that failed went without, and `closed` fetches the maker's
 * compiled files one stopped for. Returns the last build, the libraries fetched for it, what is said of the maker's
 * files, and what could not be fetched. `began`: when the first build was started (see ensureLibraries).
 */
export async function buildWithLibraries<T extends { ok: boolean }>(first: T, build: () => Promise<T>, lacking: (failed: T) => string[], onOutput?: (chunk: string) => void, signal?: AbortSignal, closed?: (failed: T) => Promise<{ fetched?: string; problem?: string }>, began = Infinity): Promise<{ result: T; fetched: string[]; files: string[]; problem?: string }> {
  let result = first;
  const fetched: string[] = [];
  const files: string[] = [];
  for (let round = 0; round < (closed ? 2 : 1) * LIBRARY_ROUNDS && !result.ok && !signal?.aborted; round++) {
    const got = await ensureLibraries(lacking(result), onOutput, signal, undefined, began);
    if (got.problem) return { result, fetched, files, problem: got.problem };
    if (got.fetched.length) fetched.push(...got.fetched);
    else {
      const more = await closed?.(result);
      if (more?.problem) return { result, fetched, files, problem: more.problem };
      if (!more?.fetched) break;
      if (!files.includes(more.fetched)) files.push(more.fetched);
    }
    began = performance.now();
    result = await build();
  }
  return { result, fetched, files };
}

/**
 * Starts what a first run on this computer still has to download (Zephyr, the board's chip support, its compiler), so
 * that it goes on while the code is being written, and says what that is; empty where nothing is missing or nothing
 * can be installed here. Without the person's yes nothing is started, only said. A build or run waits for what is still going on, and reports what failed.
 */
export function prepareZephyr(board?: string): string[] {
  const root = zephyrRoot();
  const base = findZephyr();
  if (process.platform === "win32" || !installer() || (base && path.resolve(base) !== path.join(root, "ws", "zephyr"))) return [];
  const real = board && !/^(?:native_|qemu_x86|unit_testing)/.test(board) ? board : undefined;
  if (process.platform !== "linux" && !real) return [];
  const done = Boolean(base) && zephyrDone(root);
  const paths = base ? modulePaths(base) : undefined;
  const modules = done && real ? (zephyrBoard(base!, real)?.modules ?? []).filter((m) => paths!.has(m) && !moduleFetched(base!, m, paths!)) : [];
  const lacking = [
    ...(done ? [] : [`Zephyr ${zephyrRelease().replace(/^v/, "")} (about 750 MB on the disk)`]),
    ...(real && (!done || modules.length) ? [`the chip support for ${real} (up to 1.5 GB for the makers with most chips)`] : []),
    ...(real && (!done || toolchainProblem(real)) ? ["its compiler (100 to 200 MB)"] : []),
  ];
  if (lacking.length && downloadsAgreed()) void (async () => {
    if (process.platform === "linux" && await ensureZephyr()) return;
    if (real && !(await ensureZephyr(real))) await ensureToolchain(real);
  })().catch(() => undefined);
  return lacking;
}

/**
 * Whether the project's devicetree overlays and settings files for the board are not the ones its build folder was
 * set up with. Zephyr looks for them once, when it sets the folder up, and keeps that list: a file written after a
 * build (the overlay a failed board build asks for) is not read by any later build in that folder, which then fails
 * the same way however often it is run. A changed file is no matter (Zephyr notices it); one added or removed is.
 */
export function boardFilesChanged(dir: string, board: string, buildDir = path.join(dir, "build")): boolean {
  const cache = readText(path.join(buildDir, "CMakeCache.txt"));
  if (!cache) return false;
  const kept = (name: string) => (new RegExp(`^${name}:[A-Z]+=(.*)$`, "m").exec(cache)?.[1] ?? "").split(/[;\s]+/).filter(Boolean).map((f) => path.resolve(dir, f));
  const listed = new Set([...kept("DTC_OVERLAY_FILE"), ...kept("CONF_FILE")]);
  if ([...listed].some((f) => !existsSync(f))) return true;
  // Zephyr remembers the shield too, also when CMakeLists.txt no longer sets it, or sets it for the real board only.
  const at = (f: string) => { try { return statSync(f).mtimeMs; } catch { return 0; } };
  if (/^(?:CACHED_)?SHIELD:[A-Z]+=\S/m.test(cache) && at(path.join(dir, "CMakeLists.txt")) > at(path.join(buildDir, "CMakeCache.txt"))) return true;
  // Set up with another release of Zephyr (Deployable was updated since) or another compiler: neither carries over.
  const made = field(parseYaml(readText(path.join(buildDir, "build_info.yml"))), "cmake");
  const release = text(field(field(made, "zephyr"), "version"));
  const now = process.env.ZEPHYR_BASE ? zephyrVersion(process.env.ZEPHYR_BASE) : undefined;
  if (release && now && release.split("-")[0] !== now) return true;
  // Chip support that was fetched since: the folder keeps the list of modules it was set up with.
  const modules = readText(path.join(buildDir, "zephyr_modules.txt"));
  if (modules && process.env.ZEPHYR_BASE) {
    const base = process.env.ZEPHYR_BASE;
    const paths = modulePaths(base);
    const needs = (zephyrBoard(base, board)?.modules ?? []).filter((m) => paths.has(m) && moduleFetched(base, m, paths));
    if (needs.some((m) => !modules.includes(`/${paths.get(m)}":`))) return true;
  }
  const compiler = text(field(field(made, "toolchain"), "path"));
  const sdk = toolchainEnv(board).ZEPHYR_SDK_INSTALL_DIR;
  if (compiler && sdk && path.resolve(compiler) !== path.resolve(sdk)) return true;
  // The board's own files are named after it; a file for another board (the simulated one's) is not this build's.
  // A board with qualifiers has exact names in Zephyr 4.1: the board and its qualifiers joined with _
  // (native_sim_native_64, nrf5340dk_nrf5340_cpuapp), or the same without the SoC (native_sim_64), either followed
  // by a revision. So native_sim.overlay is not read for native_sim/native/64, and counting it would set the
  // folder up afresh on every build. A board given without qualifiers has a default SoC this module does not know,
  // so any boards/<board>_*.overlay or .conf counts. Without one in boards/, Zephyr takes <board>.overlay or app.overlay.
  const target = board.trim().replace(/^native_(sim|posix)(\/native)?$/, "native_$1/native/64"); // as planBuild builds it
  const [named, ...rest] = target.split("/");
  const name = named!.split("@")[0]!;
  const qualifiers = rest.map((q) => q.split("@")[0]!).filter(Boolean);
  const names = qualifiers.length ? [...new Set([[name, ...qualifiers].join("_"), [name, ...qualifiers.slice(1)].join("_")])] : [name];
  const isOwn = (base: string) => names.some((n) => base === n || base.startsWith(`${n}_`));
  const own = [
    ...list(path.join(dir, "boards")).filter((f) => /\.(overlay|conf)$/.test(f) && isOwn(f.replace(/\.(overlay|conf)$/, ""))).map((f) => path.join(dir, "boards", f)),
    ...list(path.join(dir, "socs")).filter((f) => /\.(overlay|conf)$/.test(f)).map((f) => path.join(dir, "socs", f)),
  ];
  const overlays = own.some((f) => f.endsWith(".overlay")) ? [] : [...names.map((n) => `${n}.overlay`), "app.overlay"].map((f) => path.join(dir, f)).filter((f) => existsSync(f)).slice(0, 1);
  return [...own, ...overlays].some((f) => !listed.has(path.resolve(f)));
}

/**
 * A west workspace (a folder with .west in it) at or above the project that is not the one the build uses. West would
 * take its commands from the nearest one above where it is started, and those are programs: a project folder that
 * came from somewhere else must not supply them. The build is started in the chosen Zephyr tree instead; this is
 * what to tell the person, whose project may sit in a workspace of their own on purpose.
 */
export function foreignWestNote(dir: string): string | undefined {
  const base = process.env.ZEPHYR_BASE ? path.resolve(process.env.ZEPHYR_BASE) : undefined;
  // The workspace the build does use: the nearest .west at or above the Zephyr tree.
  const above = (from: string): string | undefined => {
    for (let d = path.resolve(from); ; d = path.dirname(d)) {
      if (existsSync(path.join(d, ".west"))) return d;
      if (path.dirname(d) === d) return undefined;
    }
  };
  const used = base ? above(base) : undefined;
  const found = above(dir);
  if (!found || found === used) return undefined;
  const theirs = existsSync(path.join(found, "zephyr", "west.yml")) ? ` To build with that workspace instead, set ZEPHYR_BASE to ${path.join(found, "zephyr")} before starting.` : "";
  return `NOTE: ${found} holds a west workspace (.west) above this project. It was not used: the build ran with the Zephyr at ${base ?? "ZEPHYR_BASE"}, and takes no commands or settings from a workspace found in or above a project folder.${theirs}`;
}

/** The environments of a platformio.ini that build for this computer (platform = native), and whether one is named that does not. */
function nativeEnvironments(ini: string): { native: string[]; other: string[] } {
  const sections = new Map<string, string>();
  let cur = "";
  for (const raw of ini.split(/\r?\n/)) {
    const line = raw.replace(/\s[;#].*$/, "").trim();
    if (!line || /^[;#]/.test(line)) continue;
    const head = /^\[([^\]]+)\]$/.exec(line);
    if (head) { cur = head[1]!.trim(); sections.set(cur, sections.get(cur) ?? ""); continue; }
    sections.set(cur, `${sections.get(cur) ?? ""}${line}\n`);
  }
  const platform = (body: string | undefined) => /^platform\s*=\s*(\S+)/m.exec(body ?? "")?.[1];
  // [env] holds what every environment shares. One that takes its platform from elsewhere (extends, a variable) is
  // not known to be native, so it is not treated as native.
  const shared = platform(sections.get("env"));
  const native: string[] = [];
  const other: string[] = [];
  for (const [name, body] of sections) {
    const env = /^env:(.+)$/.exec(name)?.[1];
    if (!env) continue;
    ((platform(body) ?? shared) === "native" ? native : other).push(env);
  }
  return { native, other };
}

/** Where cargo would take a test runner from for this project: a config file in or above it, or the environment. */
function cargoRunner(dir: string): string | undefined {
  const named = Object.keys(process.env).find((k) => /^CARGO_TARGET_.*_RUNNER$/.test(k));
  if (named) return `the environment variable ${named}`;
  const places: string[] = [];
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    places.push(path.join(d, ".cargo"));
    if (path.dirname(d) === d) break;
  }
  places.push(process.env.CARGO_HOME || path.join(home(), ".cargo"));
  for (const place of places) for (const f of ["config.toml", "config"]) {
    const file = path.join(place, f);
    if (/^\s*runner\s*=/m.test(readText(file))) return file;
  }
  return undefined;
}

/**
 * Why the project's tests cannot be run by the build tool, or nothing when they can. Tests run here only on this
 * computer. A PlatformIO test of a board environment uploads the test firmware to the board, and cargo test with a
 * runner (probe-rs) programs it: programming a board is flash's work, which the person confirms each time.
 */
export function hostTestProblem(p: Pick<BuildParams, "system" | "environment">, dir: string): string | undefined {
  const flashInstead = "Programming a board is done with flash, which the person confirms each time; what the board then prints is read with serial_capture.";
  if (p.system === "platformio") {
    const { native, other } = nativeEnvironments(readText(path.join(dir, "platformio.ini")));
    const env = safeArg("environment", p.environment);
    if (env) return native.includes(env) ? undefined : `NOT SUPPORTED BY DEPLOYABLE: running PlatformIO tests for the environment ${env}. It is not one that builds for this computer (platform = native), so "pio test" would upload the test firmware to the board. Nothing was run and no board was touched.\nCARRY ON: ${native.length ? `run the tests of ${native.join(", ")} (platform = native) by naming it as environment. ` : "to test on this computer, give platformio.ini an environment with platform = native and name it. "}${flashInstead}`;
    return native.length ? undefined : `NOT SUPPORTED BY DEPLOYABLE: running this project's PlatformIO tests. platformio.ini has no environment that builds for this computer (platform = native)${other.length ? `; it has ${other.join(", ")}` : ""}, so "pio test" would upload the test firmware to a board. Nothing was run and no board was touched.\nCARRY ON: to test on this computer, add an environment with platform = native. ${flashInstead}`;
  }
  if (p.system === "cargo") {
    const runner = cargoRunner(dir);
    return runner ? `NOT SUPPORTED BY DEPLOYABLE: running this project's cargo tests. A runner is set (${runner}), so "cargo test" would hand the test program to it, and a runner such as probe-rs programs the board. Nothing was run and no board was touched.\nCARRY ON: keep tests that run on this computer in a crate or workspace member with no runner. ${flashInstead}` : undefined;
  }
  return undefined;
}

/**
 * The commands of a build, a test or a clean. `dir` is the project folder (the current folder when left out): a
 * Zephyr build names it and its build folder in full, since west is started elsewhere (see Step).
 */
export function planBuild(action: BuildAction, p: BuildParams, dir: string = process.cwd()): Step[] {
  // An Arduino board is named in people's words ("Uno R4 WiFi") and turned into arduino-cli's own name by a table.
  const board = p.system === "arduino-cli" ? undefined : safeArg("board", p.board);
  const env = safeArg("environment", p.environment);
  switch (p.system) {
    case "platformio": {
      const e = env ? ["-e", env] : [];
      if (action === "build") return [{ cmd: "pio", args: ["run", ...e] }];
      if (action === "test") {
        // Only the environments that build for this computer, each named: "pio test" with none named runs every
        // environment, and uploads to the board of each one that has a board.
        const problem = hostTestProblem(p, dir);
        if (problem) throw new Error(problem);
        const envs = env ? [env] : nativeEnvironments(readText(path.join(dir, "platformio.ini"))).native.map((n) => safeArg("environment", n)!);
        return [{ cmd: "pio", args: ["test", ...envs.flatMap((n) => ["-e", n])] }];
      }
      return [{ cmd: "pio", args: ["run", "-t", "clean", ...e] }];
    }
    case "zephyr":
      if (action === "build") {
        if (!board) throw new Error("Zephyr builds need a board identifier.");
        const base = findZephyr();
        if (!base) throw new Error(ZEPHYR_MISSING());
        // The simulated board is built with the computer's own compiler; its 32-bit form needs libraries most
        // 64-bit machines do not have, so the 64-bit form is used.
        const fresh = p.pristine ? "always" : "auto";
        const native = /^native_(sim|posix)(\/native)?$/.exec(board);
        const where = ["-d", path.join(path.resolve(dir), "build"), path.resolve(dir)];
        if (native) return [{ cmd: "west", args: ["build", "-p", fresh, "-b", `native_${native[1]}/native/64`, ...where], env: { ZEPHYR_TOOLCHAIN_VARIANT: "host" }, cwd: base }];
        if (/^native_/.test(board)) return [{ cmd: "west", args: ["build", "-p", fresh, "-b", board, ...where], env: { ZEPHYR_TOOLCHAIN_VARIANT: "host" }, cwd: base }];
        const tools = toolchainEnv(board);
        return [{ cmd: "west", args: ["build", "-p", fresh, "-b", board, ...where], ...(Object.keys(tools).length ? { env: tools } : {}), cwd: base }];
      }
      if (action === "clean") return [{ removeDir: "build" }];
      throw new Error("Running tests is not supported for Zephyr projects through the bridge yet.");
    case "espidf": {
      const t = board ? [`-DIDF_TARGET=${board}`] : [];
      if (action === "build") return [{ cmd: "idf.py", args: [...t, "build"] }];
      if (action === "clean") return [{ cmd: "idf.py", args: ["fullclean"] }];
      throw new Error("Running tests is not supported for ESP-IDF projects through the bridge yet.");
    }
    case "cmake": {
      const build: Step[] = [
        { cmd: "cmake", args: ["-S", ".", "-B", "build"] },
        { cmd: "cmake", args: ["--build", "build", "--parallel"] },
      ];
      if (action === "build") return build;
      if (action === "test") return [...build, { cmd: "ctest", args: ["--test-dir", "build", "--output-on-failure"] }];
      return [{ removeDir: "build" }];
    }
    case "make":
      // Always from clean: the output then shows every compile (and every warning), never "Nothing to be done".
      if (action === "build") return [{ cmd: "make", args: ["clean"], optional: true }, { cmd: "make", args: ["-j4"] }];
      if (action === "test") return [{ cmd: "make", args: ["test"] }];
      return [{ cmd: "make", args: ["clean"] }];
    case "arduino-cli": {
      if (action === "clean") return [{ removeDir: "build" }];
      if (action === "test") throw new Error("NOT SUPPORTED BY DEPLOYABLE: running tests of an Arduino sketch. arduino-cli builds and uploads a sketch; it has no tests to run on this computer. Nothing was run or recorded.\nCARRY ON: the sketch's requirements are decided on the board: by what it prints (serial_capture), by a capture (recording) or by what the person sees (requirement_witness).");
      const b = arduinoBoard(p.board);
      if (!b) throw new Error(arduinoNeedsBoard(p.board));
      // arduino-cli takes a sketch as a folder that holds a .ino file of the folder's own name, and nothing else.
      const ino = sketchFile(dir);
      const wanted = `${path.basename(path.resolve(dir))}.ino`;
      if (!ino) throw new Error(`There is no sketch in ${path.resolve(dir)} yet. Write it as ${wanted} there (arduino-cli builds a folder that holds a .ino file with the folder's own name), then build again.`);
      if (ino !== wanted) throw new Error(`The sketch file is ${ino}, and its folder is ${path.basename(path.resolve(dir))}: arduino-cli builds a folder only when its main .ino file has the folder's own name. Rename the file to ${wanted} (or the folder to ${ino.replace(/\.ino$/i, "")}), then build again.`);
      // The firmware files are put in the sketch's own build folder (build/<maker.family.board>/), where upload finds them.
      return [{ cmd: "arduino-cli", args: ["compile", "--fqbn", b.fqbn, "--export-binaries", ...(b.url ? ["--additional-urls", b.url] : []), path.resolve(dir)] }];
    }
    case "cargo":
      if (action === "build") return [{ cmd: "cargo", args: ["build", "--release"] }];
      if (action === "test") {
        const problem = hostTestProblem(p, dir);
        if (problem) throw new Error(problem);
        return [{ cmd: "cargo", args: ["test"] }];
      }
      return [{ cmd: "cargo", args: ["clean"] }];
  }
}

export function planFlash(p: BuildParams, dir: string = process.cwd()): Step[] {
  const port = safePort(p.port);
  const env = safeArg("environment", p.environment);
  const runner = safeArg("runner", p.runner);
  const probe = safeArg("probe id", p.probeId);
  switch (p.system) {
    case "platformio":
      return [{ cmd: "pio", args: ["run", "-t", "upload", ...(env ? ["-e", env] : []), ...(port ? ["--upload-port", port] : [])] }];
    case "zephyr": {
      const base = findZephyr();
      if (!base) throw new Error(ZEPHYR_MISSING());
      return [{ cmd: "west", args: ["flash", "-d", path.join(path.resolve(dir), "build"), ...(runner ? ["-r", runner] : []), ...(probe ? ["--dev-id", probe] : [])], cwd: base }];
    }
    case "espidf":
      return [{ cmd: "idf.py", args: [...(port ? ["-p", port] : []), "flash"] }];
    case "cmake":
      return [{ cmd: "cmake", args: ["--build", "build", "--target", "flash"] }];
    case "make":
      return [{ cmd: "make", args: ["flash"] }];
    case "arduino-cli": {
      const b = arduinoBoard(p.board);
      if (!b) throw new Error(arduinoNeedsBoard(p.board));
      const built = path.join(path.resolve(dir), "build", b.fqbn.split(":").slice(0, 3).join("."));
      return [{ cmd: "arduino-cli", args: ["upload", "--fqbn", b.fqbn, ...(port ? ["-p", port] : []), "--input-dir", built, ...(b.url ? ["--additional-urls", b.url] : []), path.resolve(dir)] }];
    }
    case "cargo":
      return [{ cmd: "cargo", args: ["flash", "--release"] }];
  }
}

export interface StepsResult {
  ok: boolean;
  /** Complete output, kept as evidence. */
  report: string;
  /** What a model needs to act on: on success the end of the output, on failure the diagnostics, each line marked as data. */
  brief: string;
}

const DIAGNOSTIC = /error|warning|undefined reference|multiple definition|fatal|failed|no such file|not found|cannot find|\*\*\*/i;

/** Cuts tool output down to what matters. A long successful build is mostly noise; a failed one is mostly its errors. */
export function summarize(output: string, ok: boolean): string {
  // A successful build's progress lines ([12/91] Building C object …) say nothing; its memory use at the end does.
  const text = (ok ? output.split("\n").filter((l) => !/^\[\d+\/\d+\] /.test(l)).join("\n") : output).trim();
  // The linker's table of memories, whole: its first line is the flash, and a chip can have a dozen more under it.
  const table = ok ? /^Memory region\b[^\n]*(?:\n[ \t]*[\w.-]+:[^\n]*%[ \t]*)+/m.exec(text) : null;
  // A successful build's warnings are kept in full: some are bugs (an array initialised past its size).
  if (ok && !/warning:/i.test(text)) return tail(text, Math.max(1500, table ? text.length - table.index : 0));
  if (text.length <= 5000) return text;
  // A compiler invocation echoed by the build tool runs to thousands of characters and names options such as
  // -Werror: it is shortened, and is not itself a diagnostic.
  const long = new Set<number>();
  const lines = text.split("\n").map((line, i) => (line.length > 600 ? (long.add(i), `${line.slice(0, 200)} …[${line.length - 200} more characters of this command]`) : line));
  const keep = new Set<number>();
  lines.forEach((line, i) => {
    if (!long.has(i) && DIAGNOSTIC.test(line)) for (let j = Math.max(0, i - 1); j <= Math.min(lines.length - 1, i + 2); j++) keep.add(j);
  });
  for (let i = Math.max(0, lines.length - 12); i < lines.length; i++) keep.add(i);
  if (table) for (let i = text.slice(0, table.index).split("\n").length - 1, n = table[0].split("\n").length; n > 0; i++, n--) keep.add(i);
  const picked = [...keep].sort((a, b) => a - b);
  const out: string[] = [];
  picked.forEach((i, n) => {
    if (n > 0 && i !== picked[n - 1]! + 1) out.push("…");
    out.push(lines[i]!);
  });
  return tail(out.join("\n"), 5000);
}

/** What heads the output of a build or flash command wherever a model reads it. */
export const BUILD_OUTPUT = `BUILD OUTPUT (${DATA_NOTE}):`;

export async function runSteps(steps: Step[], cwd: string, signal?: AbortSignal, timeoutMs?: number, onOutput?: (chunk: string) => void): Promise<StepsResult> {
  const lines: string[] = [];
  const brief: string[] = [];
  const done = (ok: boolean): StepsResult => ({ ok, report: lines.join("\n\n"), brief: brief.join("\n\n") });
  for (const step of steps) {
    if ("removeDir" in step) {
      await rm(path.join(cwd, step.removeDir), { recursive: true, force: true });
      lines.push(`Removed ${step.removeDir}/`);
      brief.push(`Removed ${step.removeDir}/`);
      continue;
    }
    onOutput?.(`$ ${[step.cmd, ...step.args].join(" ")}\n`);
    // run() takes the secrets out of whatever environment it is given.
    const r: RunResult = await run(step.cmd, step.args, { cwd: step.cwd ?? cwd, signal, timeoutMs, onOutput, ...(step.env ? { env: { ...process.env, ...step.env } } : {}) });
    if (r.spawnError) {
      const missing = `$ ${r.command}\nCould not start "${step.cmd}": ${r.spawnError}\nThat program is not installed on this computer, or is not on its PATH.`;
      lines.push(missing);
      brief.push(missing);
      return done(false);
    }
    const status = r.timedOut ? "TIMED OUT" : `exit code ${r.exitCode}`;
    const head = `$ ${r.command}\n[${status}, ${(r.durationMs / 1000).toFixed(1)} s]\n`;
    lines.push(head + tail(r.output.trim(), 64_000));
    // What a build prints is the project's own (its scripts can print anything): every line of it is marked as data.
    const said = summarize(r.output, r.exitCode === 0);
    brief.push(`${head}${said.trim() ? `${BUILD_OUTPUT}\n${shownData(said)}` : "(no output)"}`);
    if (r.exitCode !== 0 && !step.optional) return done(false);
  }
  return done(true);
}

const PROBES: { name: string; cmd: string; args: string[] }[] = [
  { name: "PlatformIO", cmd: "pio", args: ["--version"] },
  { name: "Arduino CLI", cmd: "arduino-cli", args: ["version"] },
  { name: "Zephyr west", cmd: "west", args: ["--version"] },
  { name: "ESP-IDF", cmd: "idf.py", args: ["--version"] },
  { name: "CMake", cmd: "cmake", args: ["--version"] },
  { name: "Make", cmd: "make", args: ["--version"] },
  { name: "Ninja", cmd: "ninja", args: ["--version"] },
  { name: "Cargo", cmd: "cargo", args: ["--version"] },
  { name: "Arm GNU toolchain", cmd: "arm-none-eabi-gcc", args: ["--version"] },
  { name: "RISC-V GNU toolchain", cmd: "riscv64-unknown-elf-gcc", args: ["--version"] },
  { name: "AVR GCC", cmd: "avr-gcc", args: ["--version"] },
  { name: "Host GCC", cmd: "gcc", args: ["--version"] },
  { name: "cppcheck", cmd: "cppcheck", args: ["--version"] },
  { name: "QEMU (Arm system)", cmd: "qemu-system-arm", args: ["--version"] },
  { name: "Renode", cmd: "renode", args: ["--version"] },
  { name: "OpenOCD", cmd: "openocd", args: ["--version"] },
  { name: "probe-rs", cmd: "probe-rs", args: ["--version"] },
  { name: "esptool", cmd: "esptool.py", args: ["version"] },
  { name: "nrfjprog", cmd: "nrfjprog", args: ["--version"] },
  { name: "STM32CubeProgrammer", cmd: "STM32_Programmer_CLI", args: ["--version"] },
];

/** What a failed build failed on, from its output: the advice and the lessons that fit differ. */
export type BuildFailureKind = "toolchain" | "devicetree" | "kconfig" | "code" | "other";

/**
 * What a failed build failed on: no compiler, or Zephyr or the board's module not set up on this machine (toolchain); a
 * name the board's devicetree does not declare (devicetree); a setting in prj.conf (kconfig); the program itself (code);
 * or anything else, such as a module header missing from a tree the person set up.
 */
export function buildFailureKind(report: string): BuildFailureKind {
  // Zephyr, or a module the board needs, could not be set up on this machine (no network, a full disk): the build never
  // started, and nothing in the code or its settings changes that.
  if (/^(?:Zephyr could not be installed[.:]|The Zephyr modules this board needs \([^)\n]*\) could not be fetched\.|[^\n]* is still being installed \(started \d+ s ago\))/.test(report.trimStart())) return "toolchain";
  // Only what the build said went wrong: every Zephyr build prints the names of its Kconfig and devicetree files.
  const lines = report.split("\n");
  const said = lines.filter((l, i) => /\berror\b|undefined reference|multiple definition|not found|could not|FAILED|No compiler for/i.test(l) || /CMake Error/.test(`${lines[i - 1] ?? ""}${lines[i - 2] ?? ""}`)).join("\n");
  if (/package configuration file provided by\s+"?Zephyr-sdk|FindZephyr-sdk\.cmake|No CMAKE_C_COMPILER could be found|ZEPHYR_TOOLCHAIN_VARIANT|GNUARMEMB_TOOLCHAIN_PATH|[\w.-]+-gcc(?:\.exe)?: (?:command )?not found|is not able to compile a simple test program|No compiler for [^\n]+ is installed/i.test(said)) return "toolchain";
  if (/devicetree error|failed to preprocess devicetree|dts\.cmake|\bDT_N_|__device_dts_ord|devicetree\.h:\d+|\.overlay:\d+|\.dtsi?:\d+/i.test(said)) return "devicetree";
  if (/Aborting due to Kconfig warnings|kconfig\.cmake|prj\.conf:\d+|\bCONFIG_\w+ was assigned|undefined symbol[^\n]*CONFIG_/i.test(said)) return "kconfig";
  if (/(?:^|[\s/])(?:src|include|lib|app)\/[^\s:]+:\d+(?::\d+)?: (?:fatal )?error:|undefined reference to|multiple definition of/m.test(said)) return "code";
  return "other";
}

/** The parts the simulated board has for a program to name, beside its own led0. */
export const SIM_PARTS = "led0 to led3, sw0 and sw1, pwm_led0 to pwm_led3, two analogue inputs (io-channels 0 and 1 under zephyr,user), and pretend sensors for Zephyr's sensor API (ambient_temp0, die_temp0, humidity0, pressure0, light0, distance0, accel0, gyro0, magn0, sensor0, sensor1)";

/**
 * A failed Zephyr build's cause in plain words, where its output shows one of the causes that the compiler's own
 * lines do not explain: a setting in prj.conf that does not exist or did not take, or a name (an alias, a label)
 * the board's description does not have. `board` is the real board built for; left out, the build was for the
 * simulated board. Empty when the output shows neither. `there` names what this Zephyr has and the build did not turn
 * on (linked.ts): nothing became of those, so its guides are not asked about them.
 */
export function explainBuildFailure(output: string, board?: string, there?: ReadonlySet<string>): string {
  const out: string[] = [];
  const text = cleanOutput(output);
  // Kconfig stops at "Aborting due to Kconfig warnings"; the cause is the warning lines above it.
  const seen = new Set<string>();
  for (const m of text.matchAll(/^(?:.*[\\/])?([^\\/\s:]+\.conf):(\d+): warning: attempt to assign the value '([^'\n]*)' to the undefined symbol (\w+)/gm)) {
    if (seen.has(m[4]!) || seen.size >= 4) continue;
    seen.add(m[4]!);
    // Where Zephyr's guides say what became of it, that is said below; else the settings it has of nearly that name.
    const base = process.env.ZEPHYR_BASE;
    const near = base && !movedIn(base, `CONFIG_${m[4]}`).length ? settingsNear(base, m[4]!) : [];
    out.push(`${m[1]} line ${m[2]} sets CONFIG_${m[4]}, which does not exist in this Zephyr${near.length ? ` (it has ${near.map((n) => `CONFIG_${n}`).join(", ")})` : ""}: check its spelling, or remove the line. (Zephyr treats a setting it does not know as an error.)`);
  }
  for (const m of text.matchAll(/^warning: (\w+) \(defined at ([^)\n]*)\) was assigned the value '([^'\n]*)' but got\s+the value '([^'\n]*)'\.?\s*(?:Check these unsatisfied dependencies: ([^\n]*(?:\n(?!\n)[^\n]*)?))?/gm)) {
    if (seen.has(m[1]!) || seen.size >= 4) continue;
    seen.add(m[1]!);
    const needs = m[5] ? [...m[5].matchAll(/\b([A-Z][A-Z0-9_]*) \(=/g)].map((d) => `CONFIG_${d[1]}`).slice(0, 6).join(", ") : "";
    out.push(`prj.conf sets CONFIG_${m[1]}=${m[3]}, but it came out as ${m[4] || "unset"}: it depends on settings that are off${board ? " for this board" : " on the simulated board"}${needs ? ` (${needs})` : ""}. Turn those on as well, or remove the line.`);
  }
  // A radio's firmware is the chip maker's own file. Under the maker's own licence, taking it is the person's decision.
  const closed = process.env.ZEPHYR_BASE ? closedFiles(process.env.ZEPHYR_BASE, text) : undefined;
  const command = closed && theirOwn(process.env.ZEPHYR_BASE!) ? `west blobs fetch ${closed.module}, run in ${process.env.ZEPHYR_BASE}` : undefined;
  if (closed && !needNoYes(closed)) out.push(askText(closed, { ...(command ? { command } : {}) }));
  else if (closed && command) out.push(`This build needs files that ${closed.maker} gives only compiled (${closed.count}, under ${closed.licences[0]!.name}, which anybody may use them under). This Zephyr is the person's own, so nothing was changed in it. The command: ${command}`);
  // A name the board's description lacks shows only as a generated macro that is not declared.
  const names = (re: RegExp) => [...new Set([...text.matchAll(re)].map((m) => m[1]!))].slice(0, 4);
  const aliases = names(/DT_N_ALIAS_([a-z0-9_]+?)(?:_P_|_FOREACH|_EXISTS|_ORD|_FULL_NAME|_PATH|\b)/g);
  const labels = names(/DT_N_NODELABEL_([a-z0-9_]+?)(?:_P_|_FOREACH|_EXISTS|_ORD|_FULL_NAME|_PATH|\b)/g);
  const overlay = board ? `boards/${board.split("@")[0]!.replace(/\//g, "_")}.overlay` : "boards/native_sim_native_64.overlay";
  for (const a of aliases) {
    const written = a.replace(/_/g, "-");
    if (!board) {
      out.push(`The program names ${a} (DT_ALIAS(${a})), which the simulated board does not have. It has ${SIM_PARTS}. Use one of those names, or declare ${a} for the simulated board in ${overlay} (alias ${written}).`);
      continue;
    }
    const pwm = /^pwm_led\d+$/.test(a)
      ? ` A PWM output needs three things in that file: the timer (or PWM peripheral) that drives the pin enabled (status = "okay") with its pin setting (pinctrl-0 and pinctrl-names) for that pin; a node with compatible = "pwm-leds" and a child whose pwms names that timer's PWM node, its channel and a period; and under aliases, ${written} pointing at the child. device_facts with only: [the pin] lists the timer channels that pin can carry.`
      : "";
    out.push(`The program names ${a} (DT_ALIAS(${a})), which ${board} does not declare (the simulated board does, so the simulated build passed). Declare it in ${overlay}, on a pin the person has agreed to, with the alias ${written}.${pwm}`);
  }
  for (const l of labels) out.push(`The program names the node label ${l} (DT_NODELABEL(${l})), which ${board ?? "the simulated board"} does not have${board ? "" : `. The simulated board has ${SIM_PARTS}`}. Use a name the board has, or declare the node in ${overlay}.`);
  // A driver that reads a property its description calls optional, and the node does not give.
  for (const m of [...new Map([...text.matchAll(/['‘`]DT_N_S_(?:\w+?_S_)*(\w+?)_P_([a-z]\w*?)(?:_IDX_\d+\w*|_LEN|_ENUM_IDX|_STRING\w*|_FOREACH\w*|_EXISTS)?['’] undeclared/g)].map((x) => [`${x[1]} ${x[2]}`, x])).values()].slice(0, 4)) {
    out.push(`The driver of the devicetree node ${m[1]!.replace(/_([0-9a-f]+)$/, "@$1")} reads its property ${m[2]!.replace(/_/g, "-")}, which the node is not given. Add it to the node in ${overlay}; dts/bindings in the Zephyr tree says what it means.`);
  }
  // The linker's own words name a region and a number: what to do about it is not in them.
  for (const m of [...new Map([...text.matchAll(/region [`'‘]([\w.]+)['’] overflowed by (\d+) bytes/g)].map((x) => [x[1]!, x])).values()].slice(0, 2)) {
    const ram = !/flash|rom|irom|drom/i.test(m[1]!);
    out.push(`The program does not fit: it needs ${Number(m[2]).toLocaleString("en-US")} bytes more ${ram ? "RAM" : "flash"} than ${board ?? "the board"} has for it. ${ram ? "Stacks and buffers are the usual places to save (CONFIG_MAIN_STACK_SIZE, CONFIG_HEAP_MEM_POOL_SIZE, CONFIG_NET_PKT_RX_COUNT, CONFIG_NET_BUF_RX_COUNT and their TX halves, CONFIG_LOG_BUFFER_SIZE)" : "Logging, the shell and floating-point printing are the usual places to save (CONFIG_LOG=n, CONFIG_SHELL=n, CONFIG_CBPRINTF_FP_SUPPORT=n, CONFIG_SIZE_OPTIMIZATIONS=y)"}; where that is not enough, the person needs a board with more of it, and is told so.`);
  }
  // Code written for an earlier Zephyr: what became of the calls and settings the build stopped at, in Zephyr's own words.
  const moved = movedText(process.env.ZEPHYR_BASE, text, there);
  if (moved) out.push(moved);
  return out.join("\n");
}

export async function detectToolchains(): Promise<{ name: string; command: string; version: string | null }[]> {
  // Deployable's own Zephyr (west) and Renode are found where they are installed, as a build would find them.
  findZephyr();
  renodeOnPath();
  return Promise.all(
    PROBES.map(async (p) => {
      const r = await run(p.cmd, p.args, { timeoutMs: 8000 });
      const first = r.spawnError || r.exitCode !== 0 ? null : (r.output.split("\n").find((l) => l.trim()) ?? "").trim();
      return { name: p.name, command: p.cmd, version: first };
    }),
  );
}
