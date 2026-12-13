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
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildFailureKind, findZephyr, parseYaml, zephyrBoard, type Yaml } from "./build.js";

export interface Target { board?: string; part?: string }

const file = (dir: string, name: string) => path.join(dir, ".deployable", name);

export async function readTarget(dir: string): Promise<Target> {
  try {
    const t = JSON.parse(await readFile(file(dir, "target.json"), "utf8")) as Target;
    return { ...(typeof t.board === "string" ? { board: t.board } : {}), ...(typeof t.part === "string" ? { part: t.part } : {}) };
  } catch { return {}; }
}

export async function writeTarget(dir: string, t: Target): Promise<void> {
  await mkdir(path.join(dir, ".deployable"), { recursive: true });
  await writeFile(file(dir, "target.json"), JSON.stringify(t));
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
export function boardAbout(zephyrBase: string, board: string): string {
  const b = zephyrBoard(zephyrBase, board);
  if (!b) return `BOARD ${board}: the installed Zephyr has no board of that name, so the build for it will fail. Check the name with the person; Zephyr's names are listed at docs.zephyrproject.org under Supported Boards.`;
  if (b.problem) return `BOARD ${board}: ${b.problem}. Ask the person which one, and give plan the full name.`;
  const dts = boardFileText(zephyrBase, board);
  if (!dts) return `BOARD ${board}: its devicetree file was not found in the installed Zephyr, so what it declares is not known here.`;
  return boardText(board, boardDeclares(dts));
}

/** Which of the simulated board's names a board file declares, and whether it gives the program an analogue input. */
export function boardDeclares(dts: string): { has: string[]; lacks: string[]; analogue: boolean } {
  const plain = dts.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const names = new Set<string>();
  for (const block of plain.matchAll(/\baliases\s*\{([^}]*)\}/g)) for (const a of block[1]!.matchAll(/([a-z0-9][a-z0-9-]*)\s*=/g)) names.add(a[1]!);
  const analogue = /zephyr,user\s*\{[^}]*io-channels\s*=/.test(plain);
  return { has: SIMULATED_NAMES.filter((n) => names.has(n)), lacks: SIMULATED_NAMES.filter((n) => !names.has(n)), analogue };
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

/** The project's settings files (not its program): what a build fix that is no change of behaviour changes. */
export async function settingsOf(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const names = ["prj.conf", "app.overlay", "CMakeLists.txt", "Kconfig"];
  try { for (const f of await readdir(path.join(dir, "boards"))) names.push(`boards/${f}`); } catch { /* no boards folder */ }
  for (const rel of names) {
    if (!SETTINGS.test(rel)) continue;
    try { out[rel] = (await readFile(path.join(dir, rel), "utf8")).slice(0, 8000); } catch { /* not in this project */ }
  }
  return out;
}

/** The lines the settings gained between a failed build and the one that succeeded, file by file. */
export function settingsAdded(before: Record<string, string>, after: Record<string, string>): string {
  const parts: string[] = [];
  for (const [rel, text] of Object.entries(after)) {
    const had = new Set((before[rel] ?? "").split("\n").map((l) => l.trim()));
    const added = text.split("\n").filter((l) => l.trim() && !had.has(l.trim()));
    if (added.length) parts.push(`${rel}${rel in before ? "" : " (new file)"}:\n${added.join("\n")}`);
  }
  return parts.join("\n").slice(0, 900);
}

interface Pending { board: string; signature: string; settings: Record<string, string>; program?: string }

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

/**
 * A failed build for the board is kept until a build succeeds: the first failure, since that is what the fix answered.
 * Only a failure in the board's settings (its devicetree or Kconfig) is kept: a missing compiler or module, or a
 * fault in the program, is not something lines in the settings fixed.
 */
export async function noteBuildFailure(dir: string, board: string, report: string): Promise<void> {
  if (existsSync(file(dir, "build-failure.json"))) return;
  const kind = buildFailureKind(report);
  if (kind !== "devicetree" && kind !== "kconfig") return;
  const signature = buildSignature(report);
  const settings = await settingsOf(dir);
  // A folder with no project in it yet failed for want of one: there is nothing to learn from that.
  if (!signature || !("CMakeLists.txt" in settings) || !("prj.conf" in settings)) return;
  await mkdir(path.join(dir, ".deployable"), { recursive: true });
  await writeFile(file(dir, "build-failure.json"), JSON.stringify({ board, signature, settings, program: await programOf(dir) } satisfies Pending));
}

/**
 * After a build that succeeded: the lesson of the failure before it, where the settings changed in between and the
 * program did not (a fix that also changed the program cannot be put down to the settings lines alone).
 */
export async function lessonOfBuild(dir: string, board: string): Promise<{ signature: string; text: string } | undefined> {
  let pending: Pending;
  try { pending = JSON.parse(await readFile(file(dir, "build-failure.json"), "utf8")) as Pending; } catch { return undefined; }
  await rm(file(dir, "build-failure.json"), { force: true });
  if (pending.board !== board) return undefined;
  if (pending.program && pending.program !== (await programOf(dir))) return undefined;
  const added = settingsAdded(pending.settings, await settingsOf(dir));
  if (!added) return undefined;
  return { signature: pending.signature, text: `After "${pending.signature.slice(0, 110)}", the build for ${board} succeeded once these lines were added (pins in them were that project's choice): ${added.slice(0, 700)}` };
}

/* ───── the firmware file for the person ───── */

/** Flash runners that program the board through its own USB bootloader, with no drive to copy a file onto. */
const BOOTLOADER: Record<string, { ext: string[]; how: string }> = {
  esp32: { ext: ["bin"], how: "This board has no USB drive to copy firmware onto. Program it over its USB serial port with Deployable's flash tool, or west flash, on a computer it is plugged into: they run esptool with the flash address this chip's image goes at. esptool by hand (pip install esptool) needs that address too; it differs between ESP32 chips, and a wrong one leaves the board not starting." },
  bossac: { ext: ["bin"], how: "This board has no USB drive to copy firmware onto. Double-tap its reset button so it waits in its bootloader, then program it with bossac, or with Deployable's flash tool on a computer it is plugged into." },
  teensy: { ext: ["hex"], how: "Open this file in the Teensy Loader app and press the board's program button; or use Deployable's flash tool on a computer it is plugged into." },
  "dfu-util": { ext: ["bin"], how: "This board has no USB drive to copy firmware onto. Put it in its USB bootloader (on most boards: hold BOOT0 or BOOT while pressing reset), then program it with dfu-util, or with Deployable's flash tool on a computer it is plugged into." },
};

/** The runners a build of the board can use, the default one, and the name of its UF2 drive: from the build's runners.yaml, else the board's board.cmake. */
async function runnersOf(dir: string, board: string): Promise<{ runners: string[]; flash?: string; drive?: string }> {
  const yaml = await readFile(path.join(dir, "build", "zephyr", "runners.yaml"), "utf8").catch(() => "");
  if (yaml) {
    const y = parseYaml(yaml) as Record<string, Yaml>;
    const runners = (Array.isArray(y.runners) ? y.runners : []).filter((r): r is string => typeof r === "string");
    const uf2 = (y.args as Record<string, Yaml> | undefined)?.uf2;
    const drive = (Array.isArray(uf2) ? uf2 : []).map((a) => /--board-id=(\S+)/.exec(String(a))?.[1]).find(Boolean);
    return { runners, ...(typeof y["flash-runner"] === "string" ? { flash: y["flash-runner"] } : {}), ...(drive ? { drive } : {}) };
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
export async function firmwareFor(dir: string, board: string): Promise<{ file: string; how: string } | undefined> {
  const out = path.join(dir, "build", "zephyr");
  const exists = async (name: string) => (await stat(path.join(out, name)).catch(() => undefined))?.isFile() ?? false;
  const { runners, flash, drive } = await runnersOf(dir, board);
  if ((await exists("zephyr.uf2")) && (runners.includes("uf2") || !runners.length)) {
    return { file: path.join(out, "zephyr.uf2"), how: `Put the board in its USB bootloader: unplug it, then hold its BOOT (or BOOTSEL) button while plugging it back in; a board with no such button takes a quick double press of its reset button. A USB drive${drive ? ` named ${drive}` : ""} appears: copy this .uf2 file onto it. The board restarts with the new firmware by itself.` };
  }
  const own = flash ? BOOTLOADER[flash] : undefined;
  for (const ext of own?.ext ?? ["hex", "bin"]) {
    if (!(await exists(`zephyr.${ext}`))) continue;
    if (own) return { file: path.join(out, `zephyr.${ext}`), how: own.how };
    return { file: path.join(out, `zephyr.${ext}`), how: `If the board shows up as a USB drive when it is plugged in (a debugger built into the board, such as ST-LINK, DAPLink or J-Link OB, does), copy this file onto that drive; the board restarts with it. Otherwise program it with a debug probe${flash ? ` (Zephyr uses ${flash} for this board)` : ""}, or with Deployable's flash tool on a computer it is plugged into.` };
  }
  return undefined;
}

/* ───── the register trace, in a few lines ───── */

export interface TraceBrief { ran: boolean; reason?: string; seconds?: number; written?: Record<string, unknown>; irqNamesEnabled?: string[]; console?: string; stuck?: { name: string }; assumedWaits?: { name: string }[] }

export function traceText(board: string, r: TraceBrief): string {
  const head = `ON THE CHIP (register trace: the image built for ${board}, run on a bare processor core${r.seconds ? ` for ${r.seconds} s` : ""}; no pin, peripheral or clock is modelled, and this is not a run on the board):`;
  if (!r.ran) return `${head}\nNot traced: ${r.reason ?? "no reason given"}.`;
  const peripherals = [...new Set(Object.keys(r.written ?? {}).map((k) => k.split(".")[0]!))];
  const waits = [...new Set((r.assumedWaits ?? []).map((w) => w.name))];
  return [
    head,
    peripherals.length ? `The image wrote registers of: ${peripherals.join(", ")}. A peripheral the request needs that is missing here was never set up by this image.` : "The image wrote no register the chip's description names.",
    r.irqNamesEnabled?.length ? `Interrupts it enabled: ${r.irqNamesEnabled.slice(0, 20).join(", ")}.` : "",
    r.console ? `Bytes it wrote to the console's data register: ${JSON.stringify(r.console.slice(0, 300))}` : "",
    r.stuck ? `It stopped in a wait on ${r.stuck.name}, which only hardware would end.` : "",
    waits.length ? `Waits on ${waits.slice(0, 8).join(", ")} were taken to end, as hardware would end them: an assumption of the trace.` : "",
  ].filter(Boolean).join("\n");
}
