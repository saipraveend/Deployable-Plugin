/**
 * Which of Zephyr's boards a person means, and the one name a build for it takes.
 *
 * A build takes an exact name: esp32_devkitc/esp32/procpu, not "ESP32 DevKitC" and not esp32_devkitc either, because
 * that chip has two processors and Zephyr has no default. More than a quarter of its boards are like that, and some
 * names change from one release to the next. So a name is settled here before anything is built: a former name, the
 * maker's own name for the board, or a name without its processor is taken as the one it can only mean, and what was
 * chosen is said. Where more than one board fits, nothing is chosen.
 *
 * The boards come from the installed Zephyr. On a computer where it is not installed yet (the first request), they
 * come from boards.json beside the connector: the same facts, read by `npm run boards` from the release the installer
 * installs, with the names each board's own file declares, so that a plan knows its board before anything is downloaded.
 */
import { readFileSync } from "node:fs";
import { beside, findZephyr, renamedBoards, zephyrBoardRows, zephyrVersion, type BoardRow } from "./build.js";
import { nicknamed } from "./support.js";

export interface Catalogue {
  /** The Zephyr release the boards are of. */
  version?: string;
  boards: Map<string, BoardRow>;
  /** Names a board was called by before, with the name it has now. */
  renamed: Map<string, string>;
  /** From the shipped list only: which of the simulated board's names each target's own file declares. */
  declares?: Map<string, string>;
}

/** boards.json as `npm run boards` writes it: for each board its name, its maker's name for it, the maker, its targets (without the name) with what they declare, and its versions. */
export interface ShippedBoards { zephyr: string; boards: [name: string, full: string, maker: string, targets: Record<string, string>, revisions?: string[]][]; renamed: Record<string, string> }

let shipped: { file: string; catalogue: Catalogue } | undefined;
const trees = new Map<string, Catalogue>();

export function readShipped(json: ShippedBoards): Catalogue {
  const declares = new Map<string, string>();
  const boards = new Map<string, BoardRow>();
  for (const [name, full, maker, targets, revisions] of json.boards) {
    boards.set(name, { name, full, maker, revisions: revisions ?? [], targets: Object.keys(targets).map((t) => `${name}/${t}`) });
    for (const [t, d] of Object.entries(targets)) declares.set(`${name}/${t}`, d);
  }
  return { version: json.zephyr, boards, renamed: new Map(Object.entries(json.renamed)), declares };
}

/** The boards that can be built for here: the installed Zephyr's, else those of the release that will be installed. */
export function catalogue(base = findZephyr()): Catalogue | undefined {
  if (base) {
    // Read again once the tree is another release: an update replaces it in the same place.
    const version = zephyrVersion(base);
    const kept = trees.get(base);
    if (kept && kept.version === version && kept.boards.size) return kept;
    const made: Catalogue = { ...(version ? { version } : {}), boards: new Map(zephyrBoardRows(base).map((r) => [r.name, r])), renamed: renamedBoards(base) };
    trees.set(base, made);
    return made;
  }
  const file = beside("boards.json");
  if (!file) return undefined;
  if (shipped?.file !== file) shipped = { file, catalogue: readShipped(JSON.parse(readFileSync(file, "utf8")) as ShippedBoards) };
  return shipped.catalogue;
}

/**
 * Names of releases before the one in use, by boards Zephyr has since dropped or merged into another, where its own
 * list of renamed boards does not have them.
 */
const FORMER: Record<string, string> = {
  arduino_uno_r4_minima: "arduino_uno_r4@minima", arduino_uno_r4_wifi: "arduino_uno_r4@wifi",
  esp32_devkitc_wroom: "esp32_devkitc", esp32_devkitc_wrover: "esp32_devkitc", esp32s3_devkitm: "esp32s3_devkitc",
  esp32: "esp32_devkitc", nrf54l20pdk: "nrf54lm20dk", native_posix: "native_sim",
};

/**
 * The processor a board's own program runs on, where its chip has several: the one the chip starts, most usual names
 * first. A chip that also runs Linux, or whose processors need each other's firmware to start, has no such default.
 */
const MAIN = ["cpuapp", "procpu", "hpcore", "m33_0", "cpu0", "cm33_cpu0", "cm85", "cm33", "cm7", "m7", "m33", "cm4", "m4"];
const NO_DEFAULT = /^(?:a\d+|apss|[eusv]\d+\w*|r\d+|rtu\d|c?r\d+\w*|\w*r5f\w*|rtss_\w+|adsp|c?m0p?|m7_\d|zero_riscy|ri5cy|cm33_\d|whisper)$/;
/** The chip, and its variant, that a board is sold with, where Zephyr lists several and the board's own page in its documentation says which. */
const FITTED: Record<string, string> = { nrf52dk: "nrf52832", beagleconnect_freedom: "cc1352p7", cyw920829m2evk_02: "cyw20829b0lkml", mimxrt1050_evk: "mimxrt1052/hyperflash", mimxrt1060_evk: "mimxrt1062/qspi" };

/**
 * Of the names a board can be built as, the one meant when no processor is named: its only one; the chip itself,
 * without the variants beside it; or its chip's main processor. Undefined where that is a choice for the person.
 */
export function mainTarget(name: string, targets: string[]): string | undefined {
  if (targets.length <= 1) return targets[0];
  if (FITTED[name] && targets.includes(`${name}/${FITTED[name]}`)) return `${name}/${FITTED[name]}`;
  const quals = targets.map((t) => t.split("/").slice(1));
  const chips = [...new Set(quals.map((q) => q[0]!))];
  // A development kit named after a chip has that chip; Zephyr lists others it can stand in for.
  const named = chips.filter((c) => name.includes(c));
  const chip = chips.length === 1 ? chips[0]! : named.length === 1 ? named[0]! : undefined;
  if (!chip) return undefined;
  const own = quals.filter((q) => q[0] === chip);
  if (own.some((q) => q.length === 1)) return `${name}/${chip}`;
  const processors = [...new Set(own.filter((q) => q.length === 2).map((q) => q[1]!))];
  if (processors.length === 1) return `${name}/${chip}/${processors[0]}`;
  if (processors.some((p) => NO_DEFAULT.test(p))) return undefined;
  const main = MAIN.find((p) => processors.includes(p));
  return main ? `${name}/${chip}/${main}` : undefined;
}

export interface Settled {
  /** The name a build takes. Undefined where more than one board or processor fits, or none does. */
  board?: string;
  /** What was taken for what was asked, where they differ: said to the person. */
  note?: string;
  /** Names that come near, or the ones to choose from. */
  near: string[];
  /** Set where the board is known and the name does not say which of its processors or chips is meant. */
  problem?: string;
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
/** Words in a maker's name for a board that people leave out, or add. */
const FILLER = /\b(?:board|development|evaluation|kit|module|express|the)\b/gi;

/**
 * Settles what a person called a board into the name Zephyr builds it by. Exact names come first, then names the
 * board had before, then the names people use: the maker's own, with or without the maker, a version or a variant.
 */
export function settleBoard(asked: string, c: Catalogue | undefined = catalogue(), near: (name: string, known: Iterable<string>) => string[] = () => []): Settled {
  const given = asked.trim();
  if (!c) return { board: given, near: [] };
  const [head = "", ...quals] = given.split("/");
  const [name = "", revision] = head.split("@");
  const row = c.boards.get(name);
  const target = [name, ...quals].join("/");
  if (row && !(quals.length && c.renamed.has(target))) return named(row, revision, quals.join("/"));

  // A name it had before: whole, or its first part (esp32s3_devkitm/esp32s3/procpu).
  const now = c.renamed.get(target) ?? c.renamed.get(name) ?? [...c.renamed].find(([old]) => old.split("/")[0] === name)?.[1] ?? FORMER[target] ?? FORMER[name];
  if (now) {
    const next = settleBoard(now, c, near);
    if (next.board) return { board: next.board, near: [], note: `Zephyr ${c.version ?? ""} builds "${given}" as ${next.board}`.replace("  ", " ") };
  }
  // Names from before Zephyr 3.7, and the names of its overlay files, join the parts with _ (nrf5340dk_nrf5340_cpuapp, rpi_pico_w).
  const flat = given.replace(/\//g, "_").toLowerCase();
  for (const b of c.boards.values()) {
    if (!flat.startsWith(b.name.toLowerCase())) continue;
    for (const t of b.targets) {
      const [n, ...q] = t.split("/");
      if ([[n, ...q].join("_"), [n, ...q.slice(1)].join("_")].some((x) => x.toLowerCase() === flat)) return { board: t, near: [], note: `Zephyr builds "${given}" as ${t}` };
    }
    for (const r of b.revisions) if (`${b.name}_${r}`.toLowerCase() === flat) { const s = named(b, r, ""); if (s.board) return { ...s, note: `Zephyr builds "${given}" as ${s.board}` }; }
  }
  // The names people use.
  const nick = nicknamed(given).filter((b) => c.boards.has(b.split(/[@/]/)[0]!));
  if (nick.length === 1) { const s = settleBoard(nick[0]!, c, near); if (s.board) return { board: s.board, near: [], note: `"${given}" is taken as ${s.board}` }; }
  const wants = new Set([given, given.replace(/\([^)]*\)/g, " "), given.replace(FILLER, " ")].map(squash).filter((x) => x.length >= 5));
  const fits = new Map<string, { row: BoardRow; revision?: string; quals?: string; whole: boolean }>();
  for (const b of c.boards.values()) {
    const maker = squash(b.maker);
    const bare = (x: string) => (maker.length >= 2 && x.startsWith(maker) ? [x, x.slice(maker.length)] : [x, maker + x]);
    const calls = new Set([b.name, b.full, b.full.replace(/\([^)]*\)/g, " "), b.full.replace(FILLER, " ")].map(squash).flatMap(bare).filter((x) => x.length >= 5));
    for (const w of wants) {
      if (calls.has(w)) { fits.set(b.name, { row: b, whole: true }); break; }
      const rev = b.revisions.find((r) => [...calls].some((x) => w === x + squash(r)));
      if (rev) { fits.set(b.name, { row: b, revision: rev, whole: false }); break; }
      // A variant is the end of a target after the chip: rp2040/w, nrf52840/sense, esp32s3/procpu/sense.
      const main = mainTarget(b.name, b.targets);
      const variant = b.targets.find((t) => main && t.startsWith(`${main}/`) && [...calls].some((x) => w === x + squash(t.slice(main.length))));
      if (variant) { fits.set(b.name, { row: b, quals: variant.split("/").slice(1).join("/"), whole: false }); break; }
    }
  }
  const best = [...fits.values()].some((f) => f.whole) ? [...fits.values()].filter((f) => f.whole) : [...fits.values()];
  if (best.length === 1) {
    const s = named(best[0]!.row, best[0]!.revision, best[0]!.quals ?? "");
    if (s.board) return { board: s.board, near: [], note: `"${given}" is taken as ${s.board}${best[0]!.row.full !== best[0]!.row.name ? ` (${best[0]!.row.full})` : ""}` };
    return s;
  }
  if (best.length) return { near: best.map((f) => f.row.name).slice(0, 8), problem: `"${given}" can be more than one board: ${best.slice(0, 8).map((f) => `${f.row.name} (${f.row.full})`).join(", ")}` };
  // A chip in place of a board ("an ESP32-C3", "STM32G431RB"): the boards that carry it.
  const carry = boardsWithChip(given, c);
  if (carry.length) return { near: carry.slice(0, 8), problem: `"${given}" is a chip, not a board. Zephyr has ${carry.length} board${carry.length === 1 ? "" : "s"} with it: ${carry.slice(0, 8).join(", ")}${carry.length > 8 ? ", …" : ""}` };
  return { near: near(given, c.boards.keys()).slice(0, 5) };
}

/**
 * The boards that carry a chip, by its name or a full part number (STM32G431CBU6, nRF52840-QIAA, ATSAMD21G18A), the
 * chip makers' own first: what to start from for a board of one's own with that chip.
 */
export function boardsWithChip(part: string, c: Catalogue | undefined = catalogue()): string[] {
  const chip = squash(part.replace(FILLER, " ")).replace(/^at(?=sam|mega)/, "");
  if (!c || chip.length < 5 || !/\d/.test(chip)) return [];
  let best = 0;
  const hits: { board: BoardRow; said: number }[] = [];
  for (const board of c.boards.values()) {
    if (/^(?:native_|qemu_)/.test(board.name)) continue;
    // Zephyr names a chip by its line (stm32g431xx): a part number goes on from there, a shorter name stops before it.
    // The chip of exactly that name counts for more than a longer one that starts the same (ESP32, and not ESP32-S3).
    const said = Math.max(0, ...board.targets.map((t) => squash(t.split("/")[1] ?? "").replace(/x+$/, "")).filter((soc) => soc.length >= 5 && (soc.startsWith(chip) || chip.startsWith(soc))).map((soc) => Math.min(soc.length, chip.length) + (soc === chip ? 0.5 : 0)));
    if (!said) continue;
    best = Math.max(best, said);
    hits.push({ board, said });
  }
  return hits.filter((h) => h.said === best).map((h) => h.board).sort((a, b) => Number(CHIP_MAKERS.has(b.maker)) - Number(CHIP_MAKERS.has(a.maker))).map((b) => b.name);
}

/** Makers of chips, whose own boards for a chip are its usual ones. */
export const CHIP_MAKERS = new Set(["st", "nordic", "nxp", "espressif", "raspberrypi", "ti", "silabs", "infineon", "cypress", "renesas", "microchip", "atmel", "gd", "adi", "ambiq", "nuvoton", "wch", "bflb", "realtek", "sifli", "telink", "alif", "ite", "ene"]);

/** A board the tree has, down to the name a build takes. */
function named(row: BoardRow, revision: string | undefined, quals: string): Settled {
  const at = revision ? `@${revision}` : "";
  const given = `${row.name}${at}${quals ? `/${quals}` : ""}`;
  const full = (t: string) => `${row.name}${at}${t.slice(row.name.length)}`;
  // name//cpuapp leaves the chip out, as Zephyr allows for a board with one chip.
  if (quals.startsWith("/") || row.targets.includes(`${row.name}/${quals}`)) return { board: given, near: [] };
  const within = quals ? row.targets.filter((t) => t.startsWith(`${row.name}/${quals}/`)) : row.targets;
  // A plain name is a whole one for a board with one chip that has one processor: it stays as the person wrote it.
  if (!quals && row.targets.some((t) => t.split("/").length === 2) && new Set(row.targets.map((t) => t.split("/")[1])).size === 1) return { board: given, near: [] };
  const main = mainTarget(row.name, within);
  if (main) {
    const others = new Set(within.map((t) => t.split("/").slice(0, 3).join("/"))).size - 1;
    return { board: full(main), near: [], note: `${given} is built as ${full(main)}${others > 0 ? ", its chip's main processor (the full name of another processor builds for that one)" : ""}` };
  }
  const names = (within.length ? within : row.targets).map(full);
  return { near: names, problem: within.length ? `${given} has more than one ${new Set(within.map((t) => t.split("/")[1])).size > 1 ? "chip" : "processor"} to build for; name one: ${names.join(", ")}` : `${given} is not one of the names ${row.name} can be built as: ${names.join(", ")}` };
}

/** What the shipped list says a target's own file declares (packed as target.ts packs it), for a computer where Zephyr is not installed yet. */
export function shippedDeclares(board: string, c: Catalogue | undefined = catalogue(undefined)): string | undefined {
  const plain = board.replace(/@[^/]*/, "");
  const row = c?.boards.get(plain.split("/")[0]!);
  const target = plain.includes("/") ? plain : row ? mainTarget(row.name, row.targets) : undefined;
  return target ? c?.declares?.get(target) : undefined;
}
