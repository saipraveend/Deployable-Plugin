/**
 * Facts about a board, as distinct from its chip: which pin each on-board LED and button is on, and which way
 * round it works. No chip description holds these (the SVD and the pin data describe the microcontroller), and a
 * model that guesses them writes a button that reads the wrong level.
 *
 * They are read from the vendor's own board support code, where the vendor publishes it. Where to find a board's
 * support code, and how to read it, is one entry per vendor in `boardSupportLocators` below; today there are two:
 * ST's Nucleo boards (the per-family repositories on GitHub, stm32g4xx-nucleo-bsp and its siblings) and NXP's
 * boards in its MCUXpresso SDK (github.com/nxp-mcuxpresso/mcux-sdk, one folder per board). Nothing here is typed
 * in for a board; a board no entry knows has no facts, and that is said.
 *
 * A second source is the file a vendor publishes per board for its configuration tool (`boardFileSources`; today
 * ST's STM32CubeMX .ioc files, beside its open pin data). It names each pin the board uses and the signal on it,
 * but not which level lights an LED, so the support code stays the authority where both speak of a pin
 * (`combineBoardFacts`), and the file adds the pins the code does not name and the boards it does not cover.
 */
import { preprocess } from "./vendor.js";
import { cleanOutput } from "./clean.js";

/**
 * A word taken from a vendor's file to be shown: a label or a signal name. The file is fetched, so the word is cut
 * to the length such names have and cleaned of anything that draws nothing or moves the cursor; it stays one line.
 */
const shown = (s: string, max = 60): string => cleanOutput(s).replace(/\s+/g, " ").trim().slice(0, max);
/** The most lines taken from one board file or header: a real board names a few dozen pins. */
const MAX_BOARD_LINES = 400;

export interface BoardSupport {
  /** The vendor's repository on GitHub that holds the code (with the folder in it, where the vendor keeps one per board); also where Deployable caches it. */
  repo: string;
  /** Base name of its header and source file. */
  file: string;
  /** Macros the vendor's code expects for this board's size. */
  defines: string[];
}

/**
 * Where ST publishes the support code of a Nucleo board, from the board's name: the family is the two characters
 * after NUCLEO-, the size is the pin-count letter of the part (K 32 pins, R 64, Z 144), the last but one character.
 */
export function stBoardSupport(board: string): BoardSupport | undefined {
  const m = /^NUCLEO-([A-Z]{1,2}\d)[A-Z0-9]*?([A-Z])[A-Z0-9]\d?(?:-[A-Z])?$/i.exec(board.trim().replace(/\s+/g, ""));
  if (!m) return undefined;
  const family = m[1]!.toLowerCase();
  const size = { K: "32", R: "64", Z: "144" }[m[2]!.toUpperCase()];
  if (!size) return undefined;
  const suffix = size === "64" ? "" : `-${size}`;
  return { repo: `stm32${family}xx-nucleo${suffix}-bsp`, file: `stm32${family}xx_nucleo${suffix.replace("-", "_")}`, defines: [`USE_NUCLEO_${size}`] };
}

/**
 * Where one vendor publishes the support code of its boards, and how to read it. Adding a vendor is adding an
 * entry to `boardSupportLocators`: nothing else in Deployable names a vendor's boards.
 */
export interface BoardSupportLocator {
  /** Who publishes the code, for the wording of sources: "ST". */
  vendor: string;
  /** The board's support code, from the board's name; undefined when this vendor's code does not cover the board. */
  locate(board: string): BoardSupport | undefined;
  /** Where the header (ext "h") and the source (ext "c") can be fetched from, in the order to try. */
  urls(where: BoardSupport, ext: "h" | "c"): string[];
  /** Where the code came from, in words a person can follow. */
  source(where: BoardSupport): string;
  /** The on-board parts the code names, one line each. */
  parse(header: string, source: string, where: BoardSupport): string[];
}

export const boardSupportLocators: BoardSupportLocator[] = [
  {
    vendor: "ST",
    locate: (board) => stBoardSupport(board),
    urls: (where, ext) => ["main", "master"].map((branch) => `https://raw.githubusercontent.com/STMicroelectronics/${where.repo}/${branch}/${where.file}.${ext}`),
    source: (where) => `ST's board support code (github.com/STMicroelectronics/${where.repo})`,
    parse: (header, source, where) => parseBoardSupport(header, source, where.defines),
  },
  {
    vendor: "NXP",
    locate: (board) => nxpBoardSupport(board),
    urls: (where, ext) => ["main"].map((branch) => `https://raw.githubusercontent.com/nxp-mcuxpresso/${where.repo.replace(/^mcux-sdk\//, `mcux-sdk/${branch}/`)}/${where.file}.${ext}`),
    source: (where) => `NXP's board support code (github.com/nxp-mcuxpresso/${where.repo})`,
    parse: (header) => parseNxpBoardSupport(header),
  },
];

/**
 * Where NXP publishes the support code of a board, from the board's name: a folder of its MCUXpresso SDK named
 * after the board in small letters without punctuation (FRDM-K64F: frdmk64f, LPCXpresso55S69: lpcxpresso55s69),
 * with EVK put first for the i.MX RT kits (MIMXRT1060-EVK: evkmimxrt1060). Each folder holds board.h and board.c.
 */
export function nxpBoardSupport(board: string): BoardSupport | undefined {
  const name = board.trim().replace(/^NXP\s+/i, "").replace(/\s+/g, "");
  const evk = /^(MIMXRT\d{3,4})-?(EVKB?)$/i.exec(name) ?? /^(EVKB?)-?(MIMXRT\d{3,4})$/i.exec(name);
  const folder = evk
    ? (/^EVK/i.test(evk[1]!) ? `${evk[1]}${evk[2]}` : `${evk[2]}${evk[1]}`).toLowerCase()
    : /^(?:FRDM|TWR|LPCXpresso)-?[A-Z0-9]{3,16}$/i.test(name) ? name.replace(/[^A-Za-z0-9]/g, "").toLowerCase() : undefined;
  return folder ? { repo: `mcux-sdk/boards/${folder}`, file: "board", defines: [] } : undefined;
}

/**
 * The on-board parts NXP's board header names, one line each, in NXP's own terms. A part is three defines,
 * BOARD_<NAME>_GPIO, BOARD_<NAME>_GPIO_PIN and, on the LPC parts, BOARD_<NAME>_GPIO_PORT as a number; the pin is
 * written the way NXP writes that family's pins (PTB22, PIO1_6, GPIO1_IO09). Which level lights an LED is read
 * from the header's own <NAME>_ON() macro (it clears the pin or sets it). The header does not say what a button
 * reads while pressed, so that is not given. The debug console is the UART the header names, with its baud rate.
 */
export function parseNxpBoardSupport(header: string): string[] {
  const text = header.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\\\r?\n/g, " ");
  const raw = new Map<string, string>();
  for (const m of text.matchAll(/^[ \t]*#[ \t]*define[ \t]+(\w+)[ \t]+(.+?)[ \t]*$/gm)) if (!raw.has(m[1]!)) raw.set(m[1]!, m[2]!.trim());
  const plain = (v?: string) => v?.replace(/^\(\s*\w+\s*\)\s*(?=\S)/, "").replace(/^\(\s*|\s*\)$/g, "").trim();
  const resolve = (name: string, seen = 0): string | undefined => { const v = plain(raw.get(name)); return v !== undefined && raw.has(v) && seen < 4 ? resolve(v, seen + 1) : v; };
  const number = (v?: string) => (v !== undefined && /^\d{1,3}[uUlL]*$/.test(v) ? Number.parseInt(v, 10) : undefined);
  const macros = [...text.matchAll(/^[ \t]*#[ \t]*define[ \t]+(\w+)\(\w*\)[ \t]+(.+)$/gm)].map((m) => ({ name: m[1]!, body: m[2]! }));
  const out: string[] = [];
  for (const name of raw.keys()) {
    const stem = /^BOARD_(\w{1,40}?)_GPIO_PIN$/.exec(name)?.[1];
    if (!stem || out.length >= MAX_BOARD_LINES) continue;
    const pin = number(resolve(name));
    const gpio = resolve(`BOARD_${stem}_GPIO`);
    const port = number(resolve(`BOARD_${stem}_GPIO_PORT`));
    if (pin === undefined || !gpio) continue;
    const where = /^GPIO([A-Z])$/.exec(gpio) ? `PT${gpio.slice(4)}${pin}` : gpio === "GPIO" && port !== undefined ? `PIO${port}_${pin}` : /^GPIO\d{1,2}$/.test(gpio) ? `${gpio}_IO${String(pin).padStart(2, "0")}` : undefined;
    if (!where) continue;
    if (/LED/i.test(stem)) {
      const on = macros.find((m) => m.name === `${stem}_ON`)?.body;
      const level = on && /GPIO_PortClear\b/.test(on) ? "low" : on && /GPIO_PortSet\b/.test(on) ? "high" : undefined;
      out.push(`${where}: ${stem}${level ? `: lit when the pin is ${level} (the vendor's ${stem}_ON() ${level === "low" ? "clears" : "sets"} it)` : ""}`);
    } else if (/^SW\d*$|BUTTON|KEY/i.test(stem)) {
      out.push(`${where}: ${stem}: a button (the vendor's board header does not say which level it reads while pressed)`);
    }
  }
  const uart = /\b((?:LP)?U?S?ART\d+|FLEXCOMM\d+|LPSCI\d+)\b/.exec(resolve("BOARD_DEBUG_UART_BASEADDR") ?? "")?.[1];
  const baudText = resolve("BOARD_DEBUG_UART_BAUDRATE")?.replace(/[uUlL]+$/, "") ?? "";
  const baud = /^\d{3,7}$/.test(baudText) ? Number(baudText) : undefined;
  if (uart) out.push(`${uart}: the vendor's debug console${baud ? `, ${baud} baud` : ""} (the header names the UART, not its pins)`);
  return out.sort();
}

/** The first locator that knows the board, with where it says the board's support code is. */
export function locateBoardSupport(board: string): { locator: BoardSupportLocator; where: BoardSupport } | undefined {
  for (const locator of boardSupportLocators) {
    const where = locator.locate(board);
    if (where) return { locator, where };
  }
  return undefined;
}

/** Said when no locator knows a board: its LEDs and buttons are then not facts Deployable has. */
export const NO_BOARD_SUPPORT = "no board support code source known for this board";

/** The body of a C function, by name. */
function body(source: string, name: string): string {
  const at = new RegExp(`\\b${name}\\s*\\([^;{)]*\\)\\s*\\{`).exec(source);
  if (!at) return "";
  let depth = 0;
  for (let i = at.index + at[0].length - 1; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}" && --depth === 0) return source.slice(at.index, i + 1);
  }
  return "";
}

/**
 * The on-board parts the vendor's support code names, one line each, in the vendor's own terms: the pin from the
 * header's defines, and how the code drives or reads it (the level that lights an LED; the pull and the edge a
 * button is set up with, from which the level while pressed follows).
 */
export function parseBoardSupport(header: string, source: string, defines: string[] = []): string[] {
  const text = preprocess(header, new Set(defines)).replace(/\/\*[\s\S]*?\*\//g, " ");
  const raw = new Map<string, string>();
  for (const m of text.matchAll(/^\s*#\s*define\s+(\w+)\s+\(?\s*([\w]+)\s*\)?\s*$/gm)) if (!raw.has(m[1]!)) raw.set(m[1]!, m[2]!);
  const resolve = (name: string, seen = 0): string | undefined => { const v = raw.get(name); return v === undefined ? undefined : raw.has(v) && seen < 4 ? resolve(v, seen + 1) : v; };
  const parts = new Map<string, { pin: string; names: string[] }>();
  for (const name of raw.keys()) {
    const stem = /^(\w{1,40}?)_PIN$/.exec(name)?.[1];
    if (!stem || parts.size >= MAX_BOARD_LINES) continue;
    const pin = /^GPIO_PIN_(\d{1,2})$/.exec(resolve(name) ?? "")?.[1];
    const port = /^GPIO([A-K])$/.exec(resolve(`${stem}_GPIO_PORT`) ?? "")?.[1];
    if (pin === undefined || !port) continue;
    const key = `P${port}${Number(pin)}`;
    const e = parts.get(key) ?? { pin: key, names: [] };
    e.names.push(stem);
    parts.set(key, e);
  }
  const code = source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/.*$/gm, " ");
  const ledOn = /GPIO_PIN_(SET|RESET)/.exec(body(code, "BSP_LED_On"))?.[1];
  const button = body(code, "BSP_PB_Init");
  const pulls = [...new Set([...button.matchAll(/Pull\s*=\s*GPIO_(PULLUP|PULLDOWN|NOPULL)/g)].map((m) => m[1]!))];
  const edge = /GPIO_MODE_IT_(RISING|FALLING)\b/.exec(button)?.[1];
  const out: string[] = [];
  for (const { pin, names } of parts.values()) {
    const label = names.filter((n) => /LED|BUTTON|KEY|\bPB\b/i.test(n)).join(" / ");
    if (names.some((n) => /LED/i.test(n))) {
      out.push(`${pin}: ${label}${ledOn ? `: lit when the pin is ${ledOn === "SET" ? "high" : "low"} (the vendor's code turns it on by writing ${ledOn === "SET" ? "1" : "0"})` : ""}`);
    } else if (names.some((n) => /BUTTON|KEY|\bPB\b/i.test(n))) {
      const how = [pulls.length ? `pull: ${pulls.map((p) => ({ PULLUP: "pull-up", PULLDOWN: "pull-down", NOPULL: "none" })[p]).join(" or ")}` : "", edge ? `a press is the ${edge.toLowerCase()} edge` : ""].filter(Boolean).join("; ");
      const level = edge ? `: reads ${edge === "RISING" ? "high" : "low"} while pressed` : "";
      out.push(`${pin}: ${label}${level}${how ? ` (the vendor's code sets it up with ${how})` : ""}`);
    }
  }
  return out.sort();
}

/* ───── board files: the vendor's own description of a board for its configuration tool ───── */

/** One board file in a vendor's list, as its name describes it. */
export interface BoardFile {
  /** The file's name in the vendor's folder. */
  file: string;
  /** The board as the vendor names it: NUCLEO-G431RB, STM32F407G-DISC1. */
  board: string;
  /** The part on it as the file name gives it: STM32G431RB, STM32H743ZIT. */
  part: string;
  /** The vendor's word for the kind of board: Nucleo, Discovery, Evaluation Board. */
  kind: string;
  /** A second configuration of the same board (TrustZoneEnabled), where the name carries one. */
  variant?: string;
}

/**
 * Where one vendor publishes a file per board, and how to read one. Adding a vendor is adding an entry to
 * `boardFileSources`: nothing else in Deployable names a vendor's board files.
 */
export interface BoardFileSource {
  /** Who publishes the files, for the wording of sources: "ST". */
  vendor: string;
  /** Whether these files can describe a board carrying this part (true when the part is not given). */
  covers(part?: string): boolean;
  /** The git repository the files are in. */
  repo: string;
  /** The folder in it that holds one file per board. */
  folder: string;
  /** The folder under Deployable's cache that holds what is fetched. */
  cache: string;
  /** What a file name in the folder says; undefined for a file that is not a board file. */
  entry(file: string): BoardFile | undefined;
  /** Where the file can be fetched from. */
  url(file: string): string;
  /** Where the files are, in words a person can follow. */
  where: string;
  /** Where one board's facts came from. */
  source(found: BoardFile): string;
  /** The pins the file names, one line each. */
  parse(text: string): string[];
}

/**
 * What the name of one of ST's STM32CubeMX board files (.ioc) says. A name is
 * code_Kind_BOARD_PART[_variant]_Board_AllConfig.ioc: A42_Nucleo_NUCLEO-F446RE_STM32F446RE_Board_AllConfig.ioc.
 */
export function stBoardFile(file: string): BoardFile | undefined {
  if (!/^[\w.()+-]+\.ioc$/.test(file)) return undefined;
  const segs = file.replace(/\.ioc$/, "").replace(/_Board_AllConfig$/, "").split("_");
  let i = 1;
  while (i < segs.length && /^[A-Za-z]+$/.test(segs[i]!)) i++;
  const [board, part, ...rest] = segs.slice(i);
  if (i < 2 || !board || !part || !/^STM32/i.test(part)) return undefined;
  return { file, board, part: part.toUpperCase(), kind: segs.slice(1, i).join(" "), ...(rest.length ? { variant: rest.join("_") } : {}) };
}

export const boardFileSources: BoardFileSource[] = [
  {
    vendor: "ST",
    covers: (part) => !part || /^STM32/i.test(part.trim()),
    repo: "https://github.com/STMicroelectronics/STM32_open_pin_data",
    folder: "boards",
    cache: "st-pins",
    entry: stBoardFile,
    url: (file) => `https://raw.githubusercontent.com/STMicroelectronics/STM32_open_pin_data/master/boards/${encodeURIComponent(file)}`,
    where: "ST's STM32CubeMX board files (github.com/STMicroelectronics/STM32_open_pin_data, boards/)",
    source: (found) => `ST's STM32CubeMX board file for the ${found.board} (github.com/STMicroelectronics/STM32_open_pin_data, boards/${found.file})`,
    parse: (text) => parseIoc(text),
  },
];

const words = (s: string): string[] => s.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
/** One word begins the other, and the shorter is long enough to mean something (DISCO and DISCOVERY, STM32F4 and STM32F407G). */
const begins = (a: string, b: string): boolean => Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a));

/**
 * The board file for a board, from the board's name and, where given, its part. A file whose own board name is
 * in the name asked for is the board (NUCLEO-G431RB in "Zephyr · NUCLEO-G431RB"). Failing that, a file matches
 * when every word of the name asked for begins, or is begun by, a word of the file's board name or kind, one
 * that tells boards apart among them ("STM32F4 Discovery" and STM32F407G-DISC1, a Discovery); of several, the one whose part is the part asked for
 * is taken, and files for another part are not. When that does not settle it, no file is taken: the reason says so.
 */
export function matchBoardFile(files: BoardFile[], board: string, part?: string): { use: BoardFile; others: BoardFile[] } | { missing: string } {
  const asked = words(board);
  const want = part?.trim().toUpperCase();
  const partScore = (f: BoardFile) => (!want ? 0 : f.part === want ? 2 : f.part.startsWith(want) || want.startsWith(f.part) ? 1 : 0);
  // Of two names both in the name asked for (NUCLEO-L452RE and NUCLEO-L452RE-P), the fuller one is the board.
  const inName = files.filter((f) => { const w = words(f.board); return w.length > 0 && w.every((x) => asked.includes(x)); });
  const fullest = Math.max(0, ...inName.map((f) => words(f.board).length));
  const named = inName.filter((f) => words(f.board).length === fullest);
  // A word that tells boards apart: it has a digit, and it does not begin the names of a tenth of the vendor's boards (as STM32 does).
  const telling = named.length ? [] : asked.filter((a) => /\d/.test(a) && files.filter((f) => words(f.board).some((o) => begins(a, o))).length * 10 <= files.length);
  const loose = named.length ? [] : files.filter((f) => {
    const own = words(f.board);
    const all = [...own, ...words(f.kind)];
    return asked.every((a) => all.some((o) => begins(a, o))) && own.some((o) => telling.some((a) => begins(a, o)));
  });
  if (!named.length && !loose.length) return { missing: `no board file matches "${board}"` };
  const list = (fs: BoardFile[]) => { const names = [...new Set(fs.map((f) => f.board))]; return `${names.slice(0, 6).join(", ")}${names.length > 6 ? ` and ${names.length - 6} more` : ""}`; };
  const pool = named.length ? named : want ? loose.filter((f) => partScore(f) > 0) : loose;
  if (!pool.length) return { missing: `no board file matches "${board}" with the part ${want}: the files that match the name are for other parts (${list(loose)})` };
  const rank = (f: BoardFile) => partScore(f) * 2 + (f.variant ? 0 : 1);
  const best = Math.max(...pool.map(rank));
  const top = pool.filter((f) => rank(f) === best);
  if (top.length > 1) return { missing: `several board files match "${board}"${want ? ` and the part ${want}` : ""}, and nothing tells them apart (${list(top)})` };
  return { use: top[0]!, others: pool.filter((f) => f !== top[0]) };
}

/**
 * The pins a CubeMX board file (.ioc) names, one line each, in the file's own terms: the label ST gave the pin and
 * the signal it is set to. A pull, an edge, an output type or a start level is written only where the file has
 * the key for it; nothing is worked out (a board file does not say which level lights an LED or what a pressed
 * button reads, so neither is given). Pins with neither a label nor a peripheral signal are left out.
 */
export function parseIoc(text: string): string[] {
  const pins = new Map<string, Record<string, string>>();
  for (const raw of text.split(/\r?\n/)) {
    const m = /^(P[A-Z]\d{1,2}(?:_C)?)(?![A-Za-z0-9])[^.=]*\.(\w+)=(.*)$/.exec(raw);
    if (!m) continue;
    if (!pins.has(m[1]!) && pins.size >= MAX_BOARD_LINES) continue;
    const e = pins.get(m[1]!) ?? {};
    e[m[2]!] ??= shown(m[3]!.replace(/\\(.)/g, "$1"));
    pins.set(m[1]!, e);
  }
  const pulls: Record<string, string> = { GPIO_PULLUP: "pull-up", GPIO_PULLDOWN: "pull-down", GPIO_NOPULL: "none" };
  const out: string[] = [];
  for (const [pin, e] of pins) {
    const signal = e.Signal ?? "";
    // A label that only repeats the pin's own name (PC14-OSC32_IN) names nothing.
    const label = e.GPIO_Label && !e.GPIO_Label.toUpperCase().startsWith(pin) ? e.GPIO_Label : "";
    const pull = pulls[e.GPIO_PuPd ?? e.GPIO_PuPdOD ?? e.GPIO_Pu ?? ""];
    const line = /^(?:GPXTI|GPIO_EXTI)(\d+)/.exec(signal)?.[1];
    if (line !== undefined || /^GPIO_/.test(signal) || !signal) {
      if (!label) continue;
      const how: string[] = pull ? [`pull: ${pull}`] : [];
      let role = signal;
      if (line !== undefined) {
        role = `external interrupt line ${line}`;
        const edge = /^GPIO_MODE_(IT|EVT)_(RISING_FALLING|RISING|FALLING)$/.exec(e.GPIO_ModeDefaultEXTI ?? "");
        if (edge) how.push(`${edge[1] === "IT" ? "an interrupt" : "an event"} on ${edge[2] === "RISING_FALLING" ? "both edges" : `the ${edge[2]!.toLowerCase()} edge`}`);
      } else if (signal === "GPIO_Output") {
        role = "GPIO output";
        const type = /^GPIO_MODE_OUTPUT_(PP|OD)$/.exec(e.GPIO_ModeDefaultOutputPP ?? e.GPIO_ModeDefaultOD ?? e.GPIO_ModeDefaultPP ?? "")?.[1];
        if (type) how.push(type === "OD" ? "open-drain" : "push-pull");
        const level = /^GPIO_PIN_(SET|RESET)$/.exec(e.PinState ?? "")?.[1];
        if (level) how.push(`${level === "SET" ? "high" : "low"} at start`);
      } else if (signal === "GPIO_Input") role = "GPIO input";
      else if (signal === "GPIO_Analog") role = "analog";
      out.push(`${pin}: ${label}${role ? `: ${role}` : ""}${how.length ? ` (the vendor's board file sets it up with ${how.join("; ")})` : ""}`);
    } else {
      const name = !label ? signal : label.toUpperCase().includes(signal.toUpperCase()) ? label : `${signal} (${label})`;
      out.push(`${pin}: ${name}${pull && pull !== "none" ? ` (the vendor's board file sets it up with pull: ${pull})` : ""}`);
    }
  }
  return out.sort();
}

/** The pin a fact line is about: the text before its first colon. */
const pinOf = (line: string): string => /^([^:\s]+):/.exec(line)?.[1] ?? "";

/**
 * The two sources' lines as one list, per pin. The board support code is the authority (it is code the vendor
 * ships and runs, and it shows the level and the pull): its lines are kept as they are. The board file adds the
 * pins the support code says nothing of. For a pin both describe, the support code's line stands alone, whether
 * the file agrees with it or not, so no pin is given two accounts.
 */
export function combineBoardFacts(support: string[], file: string[]): string[] {
  const taken = new Set(support.map(pinOf));
  return [...support, ...file.filter((l) => !taken.has(pinOf(l)))].sort();
}
