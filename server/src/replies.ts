/** Small parts of the tools' replies that need no server: which lines of a log matter, what a reply leaves out, how a file is opened. */
import path from "node:path";
import { type DeviceFacts } from "./device.js";
import { type CheckResult } from "./signals.js";
import { type ActionResult } from "./engine.js";
import { open as openAt } from "node:fs/promises";
import { placeOf,windowsPath } from "./place.js";
import { DATA_MARK,DATA_NOTE,plainLine,unmarked } from "./clean.js";

/**
 * Work that outlives the tool call that started it, and what this process told the agent about the page, by project
 * folder. Module-wide, so a computer that builds a server per request (HTTP) still finds them.
 */
export const building = new Map<string, { job: Promise<ActionResult>; board: string; fingerprint: string; since?: number; result?: ActionResult }>();
/** How long one call of result_page waits for a board's file, and after how long it is told to the person that it is still being built. */
export const BUILD_WAIT = { call: 45_000, whole: 10 * 60_000 };
/** The live board being made for each project's page, for one version of its code and one run. */
export const living = new Map<string, { job: Promise<string>; key: string; stop: AbortController }>();
export const tracing = new Map<string, { job: Promise<string>; image: string }>();
export const pageOpened = new Set<string>();
export const pageShown = new Set<string>();
/** Where the open project of each starting directory is remembered, so a resumed session finds it. */
export const openFile = (workspaceDir: string) => path.join(path.dirname(workspaceDir), "open-projects.json");
/** The first compiler and linker errors of a build log, for the top of a reply: the cause is rarely at the end. */
export function errorLines(log: string): string[] {
  const lines = unmarked(log).split("\n").filter((l) => /(?:\berror\b:|fatal error|undefined reference|No such file|Error \d+$|CMake Error|\.conf:\d+: warning|was assigned the value)/.test(l)).map((l) => l.trim().slice(0, 300));
  return [...new Set(lines)].slice(0, 8);
}
/** The same, as a block of a reply. The lines are the build's own, which a project's scripts can make say anything: each is marked as data. */
export function firstErrors(log: string): string {
  const unique = errorLines(log);
  return unique.length ? `\nFIRST ERRORS (${DATA_NOTE}):\n${unique.map((l) => `${DATA_MARK}${l}`).join("\n")}` : "";
}
/** The board and chip a Zephyr build was made for, from the settings it ended up with (build/zephyr/.config). */
export function builtFor(config: string): { board?: string; soc?: string } {
  const value = (name: string) => new RegExp(`^${name}="([^"\\n]{1,80})"`, "m").exec(config)?.[1];
  const board = value("CONFIG_BOARD");
  const soc = value("CONFIG_SOC");
  return { ...(board ? { board } : {}), ...(soc ? { soc } : {}) };
}

/**
 * Whether a part number is the chip a build names (Zephyr's CONFIG_SOC, where x stands for any character:
 * stm32g431xx). True where one is the start of the other; "other" where both are STM32 names and they differ, which
 * is certain; "unsure" for any other pair that does not fit, since makers' part numbers and Zephyr's chip names
 * are not always spelled alike.
 */
export function chipFits(part: string, soc: string): true | "other" | "unsure" {
  const norm = (s: string) => s.trim().toLowerCase().replace(/^at(?=sam)/, "").replace(/[^a-z0-9]/g, "");
  const a = norm(part), b = norm(soc);
  const n = Math.min(a.length, b.length);
  if (n >= 4 && [...a.slice(0, n)].every((ch, i) => ch === b[i] || b[i] === "x" || ch === "x")) return true;
  return a.startsWith("stm32") && b.startsWith("stm32") ? "other" : "unsure";
}

/**
 * Why there is no compiler for a board, in a few words, from the long account of it (which the reply prints once,
 * after the block): which compiler is missing, and why installing it did not work.
 */
export function compilerReason(account: string): string {
  const plain = unmarked(account);
  const none = /No compiler for ([^,.\n]{1,40}?) chips is installed/.exec(plain)?.[1];
  const failed = /Installing it now did not work: ([^\n]{1,220}?)\.?(?:\n|$)/.exec(plain)?.[1];
  const still = /is still being installed[^\n.]*/.exec(plain)?.[0];
  if (none) return `no compiler for ${none} chips is installed on this computer${failed ? `, and installing it did not work: ${failed.replace(/\.$/, "")}` : ""}`;
  if (still) return `the compiler ${still}`;
  return "no compiler for this board's chip is installed on this computer";
}

/**
 * Where a requirement's checks could not all be judged and none of the judged ones failed: what is said in place of
 * a verdict. A check that names a part of the run that is not there says nothing about the code, so the requirement
 * stays undecided; a judged check that fails still fails it.
 */
export function leftUndecided(id: string, own: CheckResult[]): string | undefined {
  const skipped = own.filter((c) => c.notJudged);
  if (!skipped.length || own.some((c) => !c.pass && !c.notJudged)) return undefined;
  return `${id}: not decided: ${skipped.length === 1 ? "its check was" : `${skipped.length} of its checks were`} NOT JUDGED (a fault of the check, not of the code). Fix the check as its line says and run again; do not change the code for it.`;
}

/**
 * The question put to the person before their word on a requirement is recorded. The title and the note come from a
 * model, so each goes in as one cleaned line of limited length; the sentence that says what will be recorded is
 * Deployable's own and comes last.
 */
export function witnessQuestion(id: string, title: string, verdict: "pass" | "fail", note?: string): string {
  const said = note ? plainLine(note, 200) : "";
  const name = plainLine(title, 60);
  return `Deployable is about to record what you saw on your real board for ${plainLine(id, 8)}${name ? ` (${name})` : ""}.${said ? ` Your note: "${said}".` : ""} Record ${plainLine(id, 8)} as ${verdict === "pass" ? "PASS (it works)" : "FAIL (it does not work)"}, seen by you on the real board?`;
}

/**
 * The facts of a chip cut down to the peripherals and pins asked about: a whole chip is some 15 KB of text, most of
 * it pins and peripherals the code never touches. What was asked for and is not there is said in `missing`.
 */
export function narrowFacts(facts: DeviceFacts, only?: string[]): DeviceFacts {
  if (!only?.length) return facts;
  const asked = only.map((n) => n.trim().toUpperCase());
  const periph = new Set(facts.peripherals.filter((p) => asked.includes(p.toUpperCase())).map((p) => p.toUpperCase()));
  const pinNames = new Set(Object.keys(facts.pins ?? {}).filter((p) => asked.includes(p.toUpperCase())));
  const carries = (signals: string[]) => signals.some((sig) => periph.has(sig.toUpperCase().split("_")[0]!));
  const pins = facts.pins ? Object.fromEntries(Object.entries(facts.pins).filter(([p, sigs]) => pinNames.has(p) || carries(sigs)).map(([p, sigs]) => [p, pinNames.has(p) ? sigs : sigs.filter((sig) => periph.has(sig.toUpperCase().split("_")[0]!))])) : undefined;
  const ofPeriph = <T,>(rec?: Record<string, T>) => rec ? Object.fromEntries(Object.entries(rec).filter(([k]) => periph.has(k.split(".")[0]!.toUpperCase()))) : undefined;
  const unknown = asked.filter((n) => !periph.has(n) && ![...pinNames].some((p) => p.toUpperCase() === n));
  return {
    ...facts,
    peripherals: facts.peripherals.filter((p) => periph.has(p.toUpperCase())),
    ...(pins ? { pins } : {}),
    ...(facts.af ? { af: Object.fromEntries(Object.entries(facts.af).filter(([p]) => pins && p in pins)) } : {}),
    ...(facts.widths ? { widths: ofPeriph(facts.widths) } : {}),
    ...(facts.enables ? { enables: ofPeriph(facts.enables) } : {}),
    ...(facts.clockSelects ? { clockSelects: ofPeriph(facts.clockSelects) } : {}),
    ...(facts.bases ? { bases: ofPeriph(facts.bases) } : {}),
    ...(facts.clockLimits ? { clockLimits: facts.clockLimits.filter((l) => l.instances.some((i) => periph.has(i.toUpperCase()))) } : {}),
    ...(facts.accelerators ? { accelerators: facts.accelerators.filter((a) => periph.has(a.split(":")[0]!.trim().toUpperCase())) } : {}),
    missing: [...facts.missing, ...(unknown.length ? [`${unknown.join(", ")}: no such peripheral or pin on ${facts.device ?? facts.part} (it has ${facts.peripherals.length} peripherals${facts.pins ? ` and ${Object.keys(facts.pins).length} pins` : ""}; call without only for the whole list)`] : [])],
  };
}

/**
 * How the page is opened in the person's browser, or undefined where this machine has none to open it in. The path
 * is always one argument of a program that takes it as a file name: on Windows never through cmd, whose own reading of
 * the line would run what a folder name such as a&b says.
 */
export function openerFor(platform: NodeJS.Platform, file: string, env: NodeJS.ProcessEnv = process.env): { cmd: string; args: string[] } | undefined {
  if (platform === "darwin") return { cmd: "open", args: [file] };
  if (platform === "win32") return { cmd: "rundll32.exe", args: ["url.dll,FileProtocolHandler", file] };
  // In WSL the browser that can reach a board is the one on Windows, even where WSL can show Linux windows.
  if (placeOf(env, platform) === "wsl") { const there = windowsPath(file, env.WSL_DISTRO_NAME); return there ? { cmd: "/mnt/c/Windows/System32/rundll32.exe", args: ["url.dll,FileProtocolHandler", there] } : undefined; }
  return env.DISPLAY || env.WAYLAND_DISPLAY ? { cmd: "xdg-open", args: [file] } : undefined;
}

/** The end of a file, where the latest of a growing record stands. */
export async function readRegularTail(file: string, bytes = 4 * 1024 * 1024): Promise<string> {
  const h = await openAt(file, "r");
  try {
    const s = await h.stat(), n = Math.min(s.size, bytes);
    if (!s.isFile()) throw new Error("not a file");
    const b = Buffer.alloc(n);
    await h.read(b, 0, n, s.size - n);
    return b.toString("utf8");
  } finally { await h.close(); }
}

/**
 * A run's account for a reply in light mode: its figures, and only as much of the printed lines and pin changes as
 * helps. What is left out is counted, and where the whole of it stands is said.
 */
export function briefRun(message: string, failed: boolean, log: string | undefined): string {
  let left = false;
  const cut = (m: string, head: RegExp, most: number): string => {
    const at = head.exec(m);
    if (!at) return m;
    const from = at.index + at[0].length, end = m.indexOf("\n\n", from), body = m.slice(from, end < 0 ? undefined : end).split("\n").filter(Boolean);
    if (body.length <= most) return m;
    left = true;
    return `${m.slice(0, most ? from : at.index)}${body.slice(0, most).map((l) => `${l}\n`).join("")}${most ? `… ${body.length - most} more\n` : `(${body.length} pin change${body.length === 1 ? "" : "s"}, in the log)\n`}${end < 0 ? "" : m.slice(end)}`;
  };
  const out = cut(cut(message, /^PRINTED \(.*\n/m, failed ? 40 : 12), /^EVENTS:\n/m, failed ? 40 : 0);
  return `${out.replace("TIMELINE:", "TIMELINE (for you; the person has it on the page):").trimEnd()}${left && log ? `\nFULL LOG: ${log}` : ""}`;
}

/**
 * A failed build's account for a reply: its first errors are quoted and explained already, so of a long log only the
 * start and the end are left, with where the whole of it stands.
 */
export function briefLog(message: string, evidence: string): string {
  if (!message.includes("FIRST ERRORS")) return message;
  return message.replace(/(?:^  \|.*\n){25,}/gm, (run) => {
    const l = run.split("\n").slice(0, -1);
    return `${l.slice(0, 3).join("\n")}\n  … ${l.length - 15} lines left out; all of it: the .log files in ${evidence}\n${l.slice(-12).join("\n")}\n`;
  });
}
