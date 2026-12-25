/**
 * The list of boards that ships with Deployable (plugin/boards.json), made from a Zephyr tree. `npm run boards` writes
 * it from the installed one; a test holds the committed list to the release the installer installs.
 */
import { renamedBoards, socIndex, zephyrBoardRows, zephyrVersion } from "./build.js";
import { CHIP_MAKERS, mainTarget, type ShippedBoards } from "./boards.js";
import { boardDeclares, boardFileText, packDeclares } from "./target.js";

export function boardsJson(base: string): ShippedBoards {
  const boards: ShippedBoards["boards"] = zephyrBoardRows(base).filter((r) => r.targets.length).sort((a, b) => (a.name < b.name ? -1 : 1)).map((r) => {
    const targets = Object.fromEntries(r.targets.map((t) => [t.slice(r.name.length + 1), packDeclares(boardDeclares(boardFileText(base, t) ?? ""))]));
    return r.revisions.length ? [r.name, r.full, r.maker, targets, r.revisions] : [r.name, r.full, r.maker, targets];
  });
  return { zephyr: zephyrVersion(base) ?? "", boards, renamed: Object.fromEntries(renamedBoards(base)) };
}

/**
 * One real board for each family of chips the tree supports, as far as it has one: what tests/boards.mjs builds for.
 * The chip maker's own board comes first, then one with an LED; emulated boards are left out.
 */
export function oneBoardPerFamily(base: string): { family: string; maker: string; board: string }[] {
  const socs = socIndex(base);
  const best = new Map<string, { family: string; maker: string; board: string; worth: number }>();
  for (const [name, , maker, targets] of boardsJson(base).boards) {
    if (/^(?:native_|qemu_|unit_testing|nsim|fvp_|nrf\w*_bsim|xt-sim|qmtech|litex)/.test(name)) continue;
    const names = Object.keys(targets).map((t) => `${name}/${t}`);
    const main = mainTarget(name, names);
    for (const t of names) {
      const chip = t.split("/")[1]!;
      const soc = socs.get(chip);
      const family = soc ? `${soc.dir}${soc.series ? ` ${soc.series}` : ` ${chip}`}` : chip;
      const worth = (CHIP_MAKERS.has(maker) ? 4 : 0) + (t === main ? 2 : 0) + (targets[t.slice(name.length + 1)]!.includes("0") ? 1 : 0);
      if (worth > (best.get(family)?.worth ?? -1)) best.set(family, { family, maker, board: t === main ? name : t, worth });
    }
  }
  return [...best.values()].map(({ family, maker, board }) => ({ family, maker, board }));
}

/** One board a line, so that a change of release reads as the boards it changes. */
export const boardsText = (json: ShippedBoards): string => `{"zephyr":${JSON.stringify(json.zephyr)},\n"renamed":${JSON.stringify(json.renamed)},\n"boards":[\n${json.boards.map((b) => JSON.stringify(b)).join(",\n")}\n]}\n`;
