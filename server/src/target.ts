/**
 * The real board a project is for, and what Deployable knows about it before any code is written.
 *
 *   - what the board's own file in the Zephyr tree declares, against the names the simulated board has: a program
 *     that uses a name the real board lacks runs simulated and then fails to build for the board;
 *   - the fixes that worked on this board before, kept by this computer: a build that failed and then succeeded
 *     after lines were added to the project's settings is remembered with those lines;
 *   - a short account of a register trace of the board's image.
 *
 * Nothing here names a board, a chip or a vendor: the facts come from files and from runs.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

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

/** The board's own file, with the files beside it that it includes. Undefined where the tree has no such board. */
export function boardFileText(zephyrBase: string, board: string): string | undefined {
  const name = board.split("/")[0]!.split("@")[0]!;
  let dir: string | undefined;
  try { dir = readdirSync(path.join(zephyrBase, "boards")).map((m) => path.join(zephyrBase, "boards", m, name)).find((d) => existsSync(d)); } catch { return undefined; }
  if (!dir) return undefined;
  let main = path.join(dir, `${name}.dts`);
  if (!existsSync(main)) {
    const other = readdirSync(dir).filter((f) => f.endsWith(".dts")).sort()[0];
    if (!other) return undefined;
    main = path.join(dir, other);
  }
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
  return `BOARD ${board}: its own file declares ${has.length ? has.join(", ") : "none of the simulated board's names"}. It does not declare ${lacks.join(", ")}. The simulated board has them all, so code that uses a missing one runs simulated and then fails to build for the board. For each one the request needs, write boards/${board.split("/")[0]}.overlay declaring it, and tell the person which pin you put it on: a pin is theirs to choose. The simulated run does not read that file.`;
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

interface Pending { board: string; signature: string; settings: Record<string, string> }

/** A failed build for the board is kept until a build succeeds: the first failure, since that is what the fix answered. */
export async function noteBuildFailure(dir: string, board: string, report: string): Promise<void> {
  if (existsSync(file(dir, "build-failure.json"))) return;
  const signature = buildSignature(report);
  const settings = await settingsOf(dir);
  // A folder with no project in it yet failed for want of one: there is nothing to learn from that.
  if (!signature || !("CMakeLists.txt" in settings) || !("prj.conf" in settings)) return;
  await mkdir(path.join(dir, ".deployable"), { recursive: true });
  await writeFile(file(dir, "build-failure.json"), JSON.stringify({ board, signature, settings } satisfies Pending));
}

/** After a build that succeeded: the lesson of the failure before it, where the settings changed in between. */
export async function lessonOfBuild(dir: string, board: string): Promise<{ signature: string; text: string } | undefined> {
  let pending: Pending;
  try { pending = JSON.parse(await readFile(file(dir, "build-failure.json"), "utf8")) as Pending; } catch { return undefined; }
  await rm(file(dir, "build-failure.json"), { force: true });
  if (pending.board !== board) return undefined;
  const added = settingsAdded(pending.settings, await settingsOf(dir));
  if (!added) return undefined;
  return { signature: pending.signature, text: `After "${pending.signature.slice(0, 110)}", the build for ${board} succeeded once these lines were added (pins in them were that project's choice): ${added.slice(0, 700)}` };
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
