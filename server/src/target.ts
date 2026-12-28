/**
 * The real board a project is for, and what Deployable knows about it before any code is written.
 *
 *   - what the board's own file in the Zephyr tree declares, against the names the simulated board has: a program
 *     that uses a name the real board lacks runs simulated and then fails to build for the board;
 *   - the fixes that worked on this board before, kept by this computer: a build that failed and then succeeded
 *     after lines were added to the project's settings is remembered with those lines;
 *   - a short account of a register trace of the board's image;
 *   - the firmware file a person puts on the board, and how, by the way Zephyr says the board is programmed.
 *
 * Nothing here names a board, a chip or a vendor: the facts come from files and from runs (the wording for putting
 * firmware on a board goes by Zephyr's flash runner).
 *
 * The project folder can be someone else's repository. What is read from its `.deployable` is read without following
 * a link and only in the shape Deployable writes; and what a build fix teaches is worked out from a record this
 * computer keeps in the person's home, never from a file the folder brought with it.
 */
import { dfuTarget, espChip, espTarget, type LoadWay } from "./loader.js";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { lstat, readFile, readdir, realpath, rm, stat } from "node:fs/promises";
import path from "node:path";
import { catalogue, shippedDeclares } from "./boards.js";
import { buildFailureKind, findZephyr, parseYaml, zephyrBoard, type Yaml } from "./build.js";
import { readCanvasText, removeCanvasFile, writeCanvasText } from "./canvas.js";
import { NOT_KEPT, redactLessonText, secretName, stateRoot } from "./experience.js";
import { privateDir, readRegular, writePrivate } from "./safefs.js";
import { traceLimitText } from "./support.js";

/** What the project is for. `framework` is the one plan found in the request's words ("zephyr", "arduino", "espidf"…). */
/** `unsupportedBoard`: a board the person named that Zephyr has no definition for. It is shown, and never built for. */
export interface Target { board?: string; part?: string; framework?: string; unsupportedBoard?: string }

/** A board's name as Zephyr spells one (with its qualifiers and revision). A name of another shape is not read back as a board. */
const BOARD_NAME = /^[A-Za-z0-9_][A-Za-z0-9_./:@+-]{0,127}$/;
/** A chip's name: one line of ordinary characters. */
const PART_NAME = /^[^\x00-\x1f\x7f]{1,128}$/;
/** A framework's name as plan records one: a short lower-case word. */
const FRAMEWORK_NAME = /^[a-z][a-z0-9_-]{0,31}$/;

export async function readTarget(dir: string): Promise<Target> {
  try {
    const t = JSON.parse((await readCanvasText(dir, "target.json")) ?? "") as { board?: unknown; part?: unknown; framework?: unknown; unsupportedBoard?: unknown } | null;
    if (!t || typeof t !== "object") return {};
    return {
      ...(typeof t.board === "string" && BOARD_NAME.test(t.board) ? { board: t.board } : {}),
      ...(typeof t.part === "string" && PART_NAME.test(t.part) ? { part: t.part } : {}),
      ...(typeof t.framework === "string" && FRAMEWORK_NAME.test(t.framework) ? { framework: t.framework } : {}),
      ...(typeof t.unsupportedBoard === "string" && BOARD_NAME.test(t.unsupportedBoard) ? { unsupportedBoard: t.unsupportedBoard } : {}),
    };
  } catch { return {}; }
}

/**
 * Sets the board and chip the project is for. When the board changes or is dropped, the failed build kept for the
 * old one (see noteBuildFailure) is forgotten: it has nothing left to teach. `root` is where the bench keeps its state.
 */
export async function writeTarget(dir: string, t: Target, root: string = stateRoot()): Promise<void> {
  const before = await readTarget(dir);
  await writeCanvasText(dir, ["target.json"], JSON.stringify(t));
  if (before.board && before.board !== t.board) await forgetBuildFailure(dir, root).catch(() => undefined);
}

/** The names the simulated board gives its pretend parts, as a board file's aliases spell them. */
export const SIMULATED_NAMES = ["led0", "led1", "led2", "led3", "sw0", "sw1", "pwm-led0", "pwm-led1", "pwm-led2", "pwm-led3"];

/**
 * The board's own devicetree file, as Zephyr picks it for this name (through the tree's board.yml, so a board whose
 * folder is named differently, a second processor or a variant each get their own file), with the files beside it
 * that it includes. Undefined where the tree has no such board or the name does not pick one file.
 */
export function boardFileText(zephyrBase: string, board: string): string | undefined {
  const main = zephyrBoard(zephyrBase, board)?.dts;
  if (!main) return undefined;
  const seen = new Set<string>();
  const read = (f: string, depth: number): string => {
    if (seen.has(f) || depth > 3) return "";
    seen.add(f);
    let text: string;
    try { text = readFileSync(f, "utf8"); } catch { return ""; }
    const beside = [...text.matchAll(/#include\s+"([^"]+\.dtsi?)"/g)].map((m) => path.join(path.dirname(f), m[1]!)).filter((x) => existsSync(x));
    return `${beside.map((x) => read(x, depth + 1)).join("\n")}\n${text}`;
  };
  return read(main, 0);
}

/**
 * Where the project's devicetree overlay for the board goes, relative to the project folder, named as Zephyr looks
 * for it: the board and its qualifiers joined with _, without the revision (boards/nrf5340dk_nrf5340_cpuapp.overlay).
 * A file named after the board alone is read only for a board with one chip and no variant.
 */
export function overlayFile(board: string): string {
  // name//cpuapp leaves the chip out: name_cpuapp is the short form Zephyr also reads.
  return `boards/${board.trim().replace(/@[^/]*/, "").replace(/\/+/g, "_")}.overlay`;
}

/** What the agent is told about the board before it writes code: what its own file declares, or why that is not known. */
/**
 * Boards whose only on-board light is one addressable RGB LED (a WS2812 or SK68xx, driven by a timed data signal on
 * one pin) and whose Zephyr board file does not say so. Read from the makers' own board descriptions.
 */
const ADDRESSABLE_ONLY = /^(?:esp32s3_devkitc|esp32s3_devkitm|esp32c3_devkitm|esp32c3_devkitc|esp32c6_devkitc|esp32h2_devkitm|esp32s2_devkitc|esp32s2_saola)(?:[/@]|$)/;

/** Said of a board whose LED cannot be driven as a plain pin, where the request may be counting on one. */
const ADDRESSABLE_NOTE = (board: string) => `The LED on ${board} is an addressable RGB LED (a WS2812 or one like it): it is driven by a timed data signal (Zephyr's led_strip driver), not by setting a pin, so a gpio-leds led0 on its pin does not light it. Before writing an overlay, ask the person which light they mean: that RGB LED (a strip of one LED, drawn with led_strip_update_rgb on DT_ALIAS(led_strip), which the simulated run shows), or a plain LED they will wire to a pin they name.`;

export function boardAbout(zephyrBase: string | undefined, board: string): string {
  if (!zephyrBase) {
    // Zephyr is not installed yet: the list that ships with Deployable says what the board's own file declares.
    const packed = shippedDeclares(board);
    return packed === undefined ? "" : boardSaid(board, unpackDeclares(packed));
  }
  const b = zephyrBoard(zephyrBase, board);
  if (!b) return `BOARD ${board}: the installed Zephyr has no board of that name, so the build for it will fail. Check the name with the person; Zephyr's names are listed at docs.zephyrproject.org under Supported Boards.`;
  if (b.problem) return `BOARD ${board}: ${b.problem}. Ask the person which one, and give plan the full name.`;
  const dts = boardFileText(zephyrBase, board);
  if (!dts) return `BOARD ${board}: its devicetree file was not found in the installed Zephyr, so what it declares is not known here.`;
  return boardSaid(board, boardDeclares(dts));
}

function boardSaid(board: string, d: Declares): string {
  const text = boardText(board, d);
  // A board with no plain LED of its own and an addressable one: said, so that led0 is not declared on the strip's pin.
  return !d.has.includes("led0") && (d.strip || ADDRESSABLE_ONLY.test(board)) ? `${text}\n${ADDRESSABLE_NOTE(board)}` : text;
}

export interface Declares { has: string[]; lacks: string[]; analogue: boolean; strip?: boolean }

/** The same in a few characters, for the list that ships with Deployable: a digit for each name of SIMULATED_NAMES, a for an analogue input, s for an addressable LED. */
export const packDeclares = (d: Declares): string => `${d.has.map((n) => SIMULATED_NAMES.indexOf(n)).join("")}${d.analogue ? "a" : ""}${d.strip ? "s" : ""}`;
export const unpackDeclares = (packed: string): Declares => ({
  has: SIMULATED_NAMES.filter((_, i) => packed.includes(String(i))), lacks: SIMULATED_NAMES.filter((_, i) => !packed.includes(String(i))),
  analogue: packed.includes("a"), ...(packed.includes("s") ? { strip: true } : {}),
});

/** Which of the simulated board's names a board file declares, and whether it gives the program an analogue input. */
export function boardDeclares(dts: string): Declares {
  const plain = dts.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const names = new Set<string>();
  for (const block of plain.matchAll(/\baliases\s*\{([^}]*)\}/g)) for (const a of block[1]!.matchAll(/([a-z0-9][a-z0-9-]*)\s*=/g)) names.add(a[1]!);
  const analogue = /zephyr,user\s*\{[^}]*io-channels\s*=/.test(plain);
  // An addressable LED: by the alias Zephyr's samples use for one, or by the driver its node names.
  const strip = names.has("led-strip") || /compatible\s*=\s*"(?:worldsemi,ws2812[\w-]*|apa,apa102|greeled,lpd880\d|ti,tlc5971)"/.test(plain);
  return { has: SIMULATED_NAMES.filter((n) => names.has(n)), lacks: SIMULATED_NAMES.filter((n) => !names.has(n)), analogue, ...(strip ? { strip } : {}) };
}

/** What the agent is told about the board before it writes code. */
export function boardText(board: string, d: { has: string[]; lacks: string[]; analogue: boolean }): string {
  const spell = (n: string) => n.replace(/-/g, "_");
  const lacks = [...d.lacks.map(spell), ...(d.analogue ? [] : ["an analogue input (io-channels under zephyr,user)"])];
  const has = [...d.has.map(spell), ...(d.analogue ? ["an analogue input under zephyr,user"] : [])];
  if (!lacks.length) return `BOARD ${board}: its own file declares every name the simulated board has.`;
  return `BOARD ${board}: its own file declares ${has.length ? has.join(", ") : "none of the simulated board's names"}. It does not declare ${lacks.join(", ")}. The simulated board has them all, so code that uses a missing one runs simulated and then fails to build for the board. For each one the request needs, write ${overlayFile(board)} declaring it (the name Zephyr looks for with this board), and tell the person which pin you put it on: a pin is theirs to choose. The simulated run does not read that file.`;
}

/* ───── fixes that worked ───── */

/** The first error of a failed build, with what differs from one machine or run to the next taken out. */
export function buildSignature(report: string): string | undefined {
  const lines = report.split("\n").map((l) => l.trim());
  const line = lines.find((l) => /\berror\b[: ]/i.test(l) && !/^\$|exit code/.test(l)) ?? lines.find((l) => /FAILED|undefined reference/.test(l));
  if (!line) return undefined;
  return line.replace(/(?:[A-Za-z]:)?[/\\][^\s:]*[/\\]/g, "").replace(/:\d+(?::\d+)?:/g, ":").replace(/\s+/g, " ").slice(0, 180);
}

const SETTINGS = /^(prj\.conf|app\.overlay|CMakeLists\.txt|Kconfig|boards\/[^/]+\.(overlay|conf))$/;
const MAX_SETTINGS_FILE_BYTES = 1024 * 1024;

/**
 * The project's settings files (not its program): what a build fix that is no change of behaviour changes. Only
 * regular files of the project are read. A link at one of these names is skipped: it can lead to any file on this
 * computer, and what it leads to would end up in a lesson.
 */
export async function settingsOf(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const names = ["prj.conf", "app.overlay", "CMakeLists.txt", "Kconfig"];
  const boards = path.join(dir, "boards");
  if ((await lstat(boards).catch(() => undefined))?.isDirectory()) {
    try { for (const f of (await readdir(boards)).sort().slice(0, 200)) names.push(`boards/${f}`); } catch { /* not readable */ }
  }
  for (const rel of names) {
    if (!SETTINGS.test(rel)) continue;
    const text = await readRegular(path.join(dir, rel), MAX_SETTINGS_FILE_BYTES);
    if (text !== undefined) out[rel] = text.slice(0, 8000);
  }
  return out;
}

/** The part of a line before a # that is outside a quoted string. */
function beforeHash(line: string): string {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\") i++;
    else if (c === '"') quoted = !quoted;
    else if (c === "#" && !quoted) return line.slice(0, i);
  }
  return line;
}

/**
 * The lines of a settings file that set something: comments are taken out first (they are a person's notes, and
 * nothing a build reads), each kind of file by its own rule, then each line is trimmed and the empty ones dropped.
 */
function settingLines(rel: string, text: string): string[] {
  let lines: string[];
  if (rel.endsWith(".overlay")) lines = text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/.*$/gm, "").split("\n");
  // In a Kconfig fragment a # starts a comment only at the start of a line, and "# CONFIG_X is not set" is a setting.
  else if (rel.endsWith(".conf")) lines = text.split("\n").filter((l) => !/^\s*#/.test(l) || /^\s*# CONFIG_\w+ is not set\s*$/.test(l));
  else lines = text.replace(/#\[(=*)\[[\s\S]*?\]\1\]/g, " ").split("\n").map(beforeHash);
  return lines.map((l) => l.trim()).filter(Boolean);
}

const MAX_LESSON_LINE = 160;
/** A quoted string longer than a name or a path is not kept: it is words, not a setting. */
const longStrings = (s: string, most: number) => s.replace(/"(?:[^"\\]|\\.)*"?/g, (q) => (q.length > most + 2 ? `"${NOT_KEPT}"` : q));

/**
 * One added settings line as it may be kept in a lesson, or "" when it is not kept at all. A lesson is shown later
 * to a model working on another project, so what is the project's own is taken out: the name of a setting is the
 * lesson, its value is not. By kind of file:
 *
 * - Kconfig fragment (prj.conf, boards/NAME.conf): only CONFIG_NAME=value lines are kept. A string value is always
 *   taken out; y, n and m are kept; a number is taken out when the name says it is a secret.
 * - devicetree overlay: the value of a property whose name says it is a secret is taken out, and any long string.
 * - CMakeLists.txt: a line that reads the environment or names a secret is dropped.
 * - Kconfig: a default string is taken out.
 */
export function redactSettingLine(rel: string, line: string): string {
  const text = line.trim();
  // A line this long is not a setting anyone would copy.
  if (text.length > 400) return "";
  let kept: string;
  if (rel.endsWith(".conf")) {
    if (/^# CONFIG_\w+ is not set$/.test(text)) return text;
    const m = /^(CONFIG_\w+)\s*=\s*(.*)$/.exec(text);
    if (!m) return "";
    const [, name, value] = m as unknown as [string, string, string];
    if (/^[ynm]$/.test(value)) kept = `${name}=${value}`;
    else if (value.startsWith('"')) kept = `${name}="${NOT_KEPT}"`;
    else kept = `${name}=${secretName(name) || !/^[\w.+-]{1,40}$/.test(value) ? NOT_KEPT : value}`;
  } else if (rel.endsWith(".overlay")) {
    kept = longStrings(text, 48).replace(/([A-Za-z0-9,#._+-]+)(\s*=\s*)([^;]*)/g, (all: string, name: string, eq: string) => (secretName(name) ? `${name}${eq}${NOT_KEPT}` : all));
  } else if (rel === "CMakeLists.txt") {
    // PRIVATE, PUBLIC and INTERFACE are CMake's own words for who sees a setting.
    if (/\$ENV\{/.test(text) || secretName(text.replace(/\b(?:PRIVATE|PUBLIC|INTERFACE)\b/g, " "))) return "";
    kept = longStrings(text, 80);
  } else {
    kept = longStrings(text.replace(/\b(default\s+)"(?:[^"\\]|\\.)*"?/g, `$1"${NOT_KEPT}"`), 48);
  }
  return redactLessonText(kept).slice(0, MAX_LESSON_LINE).trim();
}

const lineHash = (line: string) => createHash("sha256").update(line).digest("hex");
/** A settings file as the marks of its lines: enough to tell later which lines are new, and nothing that can be read. */
const linesOf = (settings: Record<string, string>): Record<string, string[]> => Object.fromEntries(Object.entries(settings).map(([rel, text]) => [rel, settingLines(rel, text).map(lineHash)]));

function addedSince(had: Record<string, string[]>, after: Record<string, string>): string {
  const parts: string[] = [];
  for (const [rel, text] of Object.entries(after)) {
    const before = new Set(Object.hasOwn(had, rel) ? had[rel] : []);
    const added = settingLines(rel, text).filter((l) => !before.has(lineHash(l))).map((l) => redactSettingLine(rel, l)).filter(Boolean);
    if (added.length) parts.push(`${rel}${Object.hasOwn(had, rel) ? "" : " (new file)"}:\n${added.join("\n")}`);
  }
  return parts.join("\n").slice(0, 900);
}

/**
 * The lines the settings gained between a failed build and the one that succeeded, file by file, as they may be kept
 * in a lesson: without comments, and with the values that are a project's own taken out (see redactSettingLine).
 */
export function settingsAdded(before: Record<string, string>, after: Record<string, string>): string {
  return addedSince(linesOf(before), after);
}

/**
 * A failed build waiting for the build that fixes it. Kept in the person's home, never in the project: a file in the
 * project could have come with someone else's repository. It holds no line of the settings, only a mark of each.
 */
interface Pending { board: string; signature: string; settings: Record<string, string[]>; program: string; at: string }

/** A fingerprint of the project's program (its sources, not its settings), to tell whether a fix changed it. */
export async function programOf(dir: string): Promise<string> {
  const hash = createHash("sha256");
  const walk = async (rel: string, depth: number) => {
    let entries;
    try { entries = await readdir(path.join(dir, rel), { withFileTypes: true }); } catch { return; }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const sub = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory() && depth < 6 && (rel || ["src", "include", "lib"].includes(e.name))) await walk(sub, depth + 1);
      else if (e.isFile() && /\.(c|h|cc|cpp|hpp|S|s)$/.test(e.name)) hash.update(`${sub}\0`).update(await readFile(path.join(dir, sub)).catch(() => Buffer.alloc(0)));
    }
  };
  await walk("", 0);
  return hash.digest("hex");
}

const MAX_PENDING_BYTES = 1024 * 1024;
/** Where a project's pending record is: named by a hash of where the project really is, in a folder for the person alone. */
async function pendingFile(root: string, dir: string): Promise<string> {
  const real = await realpath(dir).catch(() => path.resolve(dir));
  return path.join(root, ".experience", "pending", `${createHash("sha256").update(real).digest("hex")}.json`);
}

async function readPending(file: string): Promise<Pending | undefined> {
  try {
    const p = JSON.parse((await readRegular(file, MAX_PENDING_BYTES)) ?? "") as Partial<Pending> | null;
    if (!p || typeof p !== "object" || typeof p.board !== "string" || typeof p.signature !== "string" || typeof p.program !== "string" || !/^[0-9a-f]{64}$/.test(p.program)) return undefined;
    const settings = p.settings as unknown;
    if (!settings || typeof settings !== "object" || Array.isArray(settings) || !Object.values(settings).every((v) => Array.isArray(v) && v.every((h) => typeof h === "string"))) return undefined;
    return { board: p.board, signature: p.signature, settings: settings as Record<string, string[]>, program: p.program, at: typeof p.at === "string" ? p.at : "" };
  } catch { return undefined; }
}

/** A build-failure file an earlier Deployable left in the project held the settings files whole. It is never read, and is removed. */
const dropOldRecord = (dir: string) => removeCanvasFile(dir, "build-failure.json").catch(() => undefined);

/**
 * A failed build for the board is kept until a build succeeds: the first failure, since that is what the fix answered.
 * Only a failure in the board's settings (its devicetree or Kconfig) is kept: a missing compiler or module, or a
 * fault in the program, is not something lines in the settings fixed. `root` is where the bench keeps its state
 * (its workspace folder); the record goes under it, never into the project.
 */
export async function noteBuildFailure(dir: string, board: string, report: string, root: string = stateRoot()): Promise<void> {
  await dropOldRecord(dir);
  const file = await pendingFile(root, dir);
  if ((await readPending(file))?.board === board) return;
  const kind = buildFailureKind(report);
  if (kind !== "devicetree" && kind !== "kconfig") return;
  const signature = buildSignature(report);
  const settings = await settingsOf(dir);
  // A folder with no project in it yet failed for want of one: there is nothing to learn from that.
  if (!signature || !("CMakeLists.txt" in settings) || !("prj.conf" in settings)) return;
  await privateDir(path.dirname(path.dirname(file)));
  await privateDir(path.dirname(file));
  await writePrivate(file, JSON.stringify({ board, signature, settings: linesOf(settings), program: await programOf(dir), at: new Date().toISOString() } satisfies Pending));
}

/** Forgets the failed build kept for a project: its board changed, or is no longer built for. */
export async function forgetBuildFailure(dir: string, root: string = stateRoot()): Promise<void> {
  await dropOldRecord(dir);
  await rm(await pendingFile(root, dir), { force: true });
}

/**
 * After a build that succeeded: the lesson of the failure before it, where the settings changed in between and the
 * program did not (a fix that also changed the program cannot be put down to the settings lines alone). The failure
 * is the one this computer noted (see noteBuildFailure), read from the bench's own folder under `root`.
 */
export async function lessonOfBuild(dir: string, board: string, root: string = stateRoot()): Promise<{ signature: string; text: string } | undefined> {
  await dropOldRecord(dir);
  const file = await pendingFile(root, dir);
  const pending = await readPending(file);
  await rm(file, { force: true }).catch(() => undefined);
  if (!pending || pending.board !== board) return undefined;
  if (pending.program !== (await programOf(dir))) return undefined;
  const added = addedSince(pending.settings, await settingsOf(dir));
  if (!added) return undefined;
  return {
    signature: pending.signature,
    text: `After "${redactLessonText(pending.signature).slice(0, 110)}", the build for ${board} succeeded once these lines were added to that project's settings. They are an example from another project: its pins, names and values were its own and are never to be copied. ${added.slice(0, 700)}`,
  };
}

/* ───── the firmware file for the person ───── */

/** `how`: the way onto the board, in a paragraph. `way`: the same as the page that loads the board takes it (loader.ts). `command`: what does it by hand. */
export interface Firmware { file: string; how: string; way: LoadWay; command?: string }

/** Flash runners that program the board through its own USB bootloader, with no drive to copy a file onto. */
const BOOTLOADER: Record<string, { ext: string[]; how: string }> = {
  esp32: { ext: ["bin"], how: "This board has no USB drive to copy firmware onto. Program it over its USB serial port with Deployable's flash tool, or west flash, on a computer it is plugged into: they run esptool with the flash address this chip's image goes at. esptool by hand (pip install esptool) needs that address too; it differs between ESP32 chips, and a wrong one leaves the board not starting." },
  bossac: { ext: ["bin"], how: "This board has no USB drive to copy firmware onto. Double-tap its reset button so it waits in its bootloader, then program it with bossac, or with Deployable's flash tool on a computer it is plugged into." },
  teensy: { ext: ["hex"], how: "Open this file in the Teensy Loader app and press the board's program button; or use Deployable's flash tool on a computer it is plugged into." },
  "dfu-util": { ext: ["bin"], how: "This board has no USB drive to copy firmware onto. Put it in its USB bootloader (on most boards: hold BOOT0 or BOOT while pressing reset), then program it with dfu-util, or with Deployable's flash tool on a computer it is plugged into." },
};

/** Where a build's program starts in the chip's memory: the first address its .hex file writes. */
export function startOfHex(hex: string): number | undefined {
  let base = 0;
  for (const line of hex.split(/\r?\n/, 20)) {
    const m = /^:([0-9A-F]{2})([0-9A-F]{4})([0-9A-F]{2})([0-9A-F]*)$/i.exec(line);
    if (!m) return undefined;
    if (m[3] === "04") base = parseInt(m[4]!.slice(0, 4), 16) * 0x10000;
    else if (m[3] === "02") base = parseInt(m[4]!.slice(0, 4), 16) * 16;
    else if (m[3] === "00") return base + parseInt(m[2]!, 16);
  }
  return undefined;
}

/**
 * How to load a board through its USB DFU bootloader, with the board's own USB id and the address this build is for:
 * a wrong address writes over the bootloader. Arduino's boards enter theirs by a double tap of reset; holding BOOT0
 * starts the chip maker's own instead, which can erase Arduino's.
 */
export function dfuHow(args: string[], start: number | undefined): { how: string; enter: string; command: string } | undefined {
  const arg = (name: string) => args.map((a) => new RegExp(`^--${name}=([\\w:,]+)$`).exec(a)?.[1]).find(Boolean);
  const id = /^[0-9a-f]{4}:[0-9a-f]{4}$/i.exec(arg("pid") ?? "")?.[0], alt = arg("alt");
  const dfuse = args.includes("--dfuse");
  if (!id || !/^\d+$/.test(alt ?? "") || (dfuse && start === undefined)) return undefined;
  const enter = id.startsWith("2341:")
    ? "Double-tap the board's RST button, so that it waits in Arduino's bootloader (its LED fades in and out). Do not hold BOOT0: that starts the chip's own bootloader, which can overwrite Arduino's."
    : "Put it in its USB bootloader (on most boards: hold BOOT0 or BOOT while pressing reset).";
  const command = `dfu-util -d ${id} -a ${alt}${dfuse ? ` -s 0x${start!.toString(16).padStart(8, "0")}:leave` : ""} -D zephyr.bin`;
  return { enter, command, how: `This board has no USB drive to copy firmware onto. ${enter} Then, in the folder with this file, run: ${command} (install dfu-util with brew install dfu-util or apt install dfu-util). Or use Deployable's flash tool on a computer it is plugged into.` };
}

/** The runners a build of the board can use, the default one, and the name of its UF2 drive: from the build's runners.yaml, else the board's board.cmake. */
export async function runnersOf(dir: string, board: string): Promise<{ runners: string[]; flash?: string; drive?: string; dfu?: string[]; esp?: string[] }> {
  const yaml = await readFile(path.join(dir, "build", "zephyr", "runners.yaml"), "utf8").catch(() => "");
  if (yaml) {
    const y = parseYaml(yaml) as Record<string, Yaml>;
    const runners = (Array.isArray(y.runners) ? y.runners : []).filter((r): r is string => typeof r === "string");
    const uf2 = (y.args as Record<string, Yaml> | undefined)?.uf2;
    const drive = (Array.isArray(uf2) ? uf2 : []).map((a) => /--board-id=(\S+)/.exec(String(a))?.[1]).find(Boolean);
    const [dfu, esp] = ["dfu-util", "esp32"].map((k) => (y.args as Record<string, Yaml> | undefined)?.[k]);
    return { runners, ...(Array.isArray(dfu) ? { dfu: dfu.map(String) } : {}), ...(Array.isArray(esp) ? { esp: esp.map(String) } : {}), ...(typeof y["flash-runner"] === "string" ? { flash: y["flash-runner"] } : {}), ...(drive ? { drive } : {}) };
  }
  const base = findZephyr();
  const where = base ? zephyrBoard(base, board)?.dir : undefined;
  const cmake = where ? await readFile(path.join(where, "board.cmake"), "utf8").catch(() => "") : "";
  const runners = [...cmake.matchAll(/boards\/common\/([\w-]+)\.board\.cmake/g)].map((m) => m[1]!);
  const drive = /board_runner_args\(uf2\s+"--board-id=([^"]+)"/.exec(cmake)?.[1];
  const flash = /board_set_flasher_ifnset\(([\w-]+)\)/.exec(cmake)?.[1] ?? runners[0];
  return { runners, ...(flash ? { flash } : {}), ...(drive ? { drive } : {}) };
}

/**
 * The firmware file a person puts on the board themselves, and how, chosen by how the board is programmed: a UF2
 * file for a board with a UF2 bootloader drive; the board's own bootloader tool where it has no drive; otherwise
 * the .hex (else .bin) that a debugger on the board that shows up as a USB drive takes. Undefined before a build
 * for the board has produced one.
 */
/** The file an Arduino build left (arduino-cli's build/<board>, PlatformIO's .pio/build), the newest first, and how it gets onto the board. */
async function sketchFirmware(dir: string): Promise<Firmware | undefined> {
  const files: { file: string; at: number }[] = [];
  for (const root of [path.join(dir, "build"), path.join(dir, ".pio", "build")]) {
    for (const d of await readdir(root).catch(() => [])) for (const n of await readdir(path.join(root, d)).catch(() => [])) {
      if (!/^(?:.+\.ino(?:\.merged)?|firmware)\.(?:uf2|hex|bin)$/.test(n)) continue;
      const st = await stat(path.join(root, d, n)).catch(() => undefined);
      if (st?.isFile()) files.push({ file: path.join(root, d, n), at: st.mtimeMs });
    }
  }
  const newest = Math.max(...files.map((f) => f.at));
  const rank = (f: string) => (/\.uf2$/.test(f) ? 0 : /\.merged\.bin$/.test(f) ? 1 : /\.hex$/.test(f) ? 2 : 3);
  const best = files.filter((f) => newest - f.at < 60_000).sort((a, b) => rank(a.file) - rank(b.file))[0]?.file;
  if (!best) return undefined;
  if (/\.uf2$/.test(best)) return { file: best, way: { kind: "drive" }, how: "Hold the board's BOOT (or BOOTSEL) button while plugging it in; a USB drive appears. Copy this file onto it, and the board restarts with it." };
  const how = "The simplest way: open the sketch in the Arduino IDE (or the project in VS Code with PlatformIO), choose the board and its port, and press Upload. With this file alone: arduino-cli upload with --input-file, the board's name and its port.";
  // arduino-cli names the folder for the board: the GIGA is loaded where Arduino's boards.txt puts a sketch.
  if (/^arduino\.mbed_giga\.giga(?:$|[.\b])/.test(path.basename(path.dirname(best))) && /\.bin$/.test(best)) return { file: best, how, way: { kind: "usb", vendor: 0x2341, product: 0x0366, start: 0x08040000 }, command: `dfu-util -d 2341:0366 -a 0 -s 0x08040000:leave -D ${path.basename(best)}` };
  // The whole flash of an ESP32 in one file. Its parts alone need addresses the file does not give.
  const chip = /\.merged\.bin$/.test(best) ? espChip(await readFile(best).catch(() => Buffer.alloc(0))) : undefined;
  if (chip) return { file: best, how, way: { kind: "esp", chip, at: 0, baud: 460800, mode: "keep", freq: "keep", size: "keep" }, command: `esptool write-flash 0x0 ${path.basename(best)}` };
  return { file: best, how, way: { kind: "tool", steps: ["Open the sketch in the Arduino IDE (or the project in VS Code with PlatformIO), choose the board and its port, and press Upload."] } };
}

export async function firmwareFor(dir: string, board: string): Promise<Firmware | undefined> {
  const sketch = await sketchFirmware(dir);
  if (sketch) return sketch;
  const out = path.join(dir, "build", "zephyr");
  const exists = async (name: string) => (await stat(path.join(out, name)).catch(() => undefined))?.isFile() ?? false;
  const { runners, flash, drive, dfu, esp } = await runnersOf(dir, board);
  if ((await exists("zephyr.uf2")) && (runners.includes("uf2") || !runners.length)) {
    return { file: path.join(out, "zephyr.uf2"), way: { kind: "drive", ...(drive ? { name: drive } : {}) }, how: `Put the board in its USB bootloader: unplug it, then hold its BOOT (or BOOTSEL) button while plugging it back in; a board with no such button takes a quick double press of its reset button. A USB drive${drive ? ` named ${drive}` : ""} appears: copy this .uf2 file onto it. The board restarts with the new firmware by itself.` };
  }
  const own = flash ? BOOTLOADER[flash] : undefined;
  for (const ext of own?.ext ?? ["hex", "bin"]) {
    if (!(await exists(`zephyr.${ext}`))) continue;
    const file = path.join(out, `zephyr.${ext}`);
    if (flash === "esp32") {
      const target = espTarget(esp, await readFile(file));
      if (target) return { file, how: own!.how, way: { kind: "esp", ...target }, command: `esptool --chip ${target.chip.toLowerCase().replace("-", "")} write-flash 0x${target.at.toString(16)} zephyr.bin` };
    }
    const start = startOfHex(await readFile(path.join(out, "zephyr.hex"), "utf8").catch(() => ""));
    const exact = flash === "dfu-util" && dfu ? dfuHow(dfu, start) : undefined;
    const target = exact ? dfuTarget(dfu, start) : undefined;
    if (exact) return { file, how: exact.how, command: exact.command, way: target ? { kind: "usb", ...target } : { kind: "tool", steps: [`${exact.enter} Then, in the folder with the file, run: ${exact.command}`] } };
    if (own) return { file, how: own.how, way: { kind: "tool", steps: [own.how.replace(/^This board has no USB drive to copy firmware onto\. /, "")] } };
    return { file, way: { kind: "drive", probe: true }, command: `No drive: a debug probe is needed. In the project's folder: west flash${flash ? ` (with ${flash})` : ""}`, how: `If the board shows up as a USB drive when it is plugged in (a debugger built into the board, such as ST-LINK, DAPLink or J-Link OB, does), copy this file onto that drive; the board restarts with it. Otherwise program it with a debug probe${flash ? ` (Zephyr uses ${flash} for this board)` : ""}, or with Deployable's flash tool on a computer it is plugged into.` };
  }
  return undefined;
}

/* ───── the register trace, in a few lines ───── */

export interface TraceBrief { ran: boolean; reason?: string; seconds?: number; written?: Record<string, unknown>; irqNamesEnabled?: string[]; console?: string; stuck?: { name: string }; assumedWaits?: { name: string }[] }

export function traceText(board: string, r: TraceBrief): string {
  const head = `ON THE CHIP (register trace: the image built for ${board}, run on a bare processor core${r.seconds ? ` for ${r.seconds} s` : ""}; no pin, peripheral or clock is modelled, and this is not a run on the board):`;
  if (!r.ran) {
    // A trace Deployable cannot make for this chip, or on this computer, is said as that, after the reason.
    const limit = traceLimitText(r.reason ?? "");
    return `${head}\nNot traced: ${r.reason ?? "no reason given"}.${limit ? `\n${limit}` : ""}`;
  }
  const peripherals = [...new Set(Object.keys(r.written ?? {}).map((k) => k.split(".")[0]!))];
  const waits = [...new Set((r.assumedWaits ?? []).map((w) => w.name))];
  return [
    head,
    peripherals.length ? `The image wrote registers of: ${peripherals.join(", ")}. Any peripheral the request needs that is not in this list was never set up by this image.` : "The image wrote no register the chip's description names.",
    r.irqNamesEnabled?.length ? `Interrupts it enabled: ${r.irqNamesEnabled.slice(0, 20).join(", ")}.` : "",
    r.console ? `Bytes it wrote to the console's data register: ${JSON.stringify(r.console.slice(0, 300))}` : "",
    r.stuck ? `It stopped in a wait on ${r.stuck.name}, which only hardware would end.` : "",
    waits.length ? `Waits on ${waits.slice(0, 8).join(", ")} were taken to end, as hardware would end them: an assumption of the trace.` : "",
  ].filter(Boolean).join("\n");
}
