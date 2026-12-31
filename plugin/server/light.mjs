/**
 * The two ways of working, and what light mode keeps.
 *
 * Light, the default: the model builds as it sees fit, and what the person stated is checked once the code works. No
 * request is recorded and no requirement list is drawn up. Strict, only when the person or the project asks for it:
 * the person's words are quoted, listed as requirements, and each is held to evidence (canvas.ts, reqengine.ts).
 *
 * The rules about what counts as a pass are the same in both: a check is decided by arithmetic on the run's own
 * figures, a simulated run is never one on hardware, and what was not checked is said.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { readCanvasText, writeCanvasText } from "./canvas.mjs";
import { cleanOutput } from "./clean.mjs";
import { readRegular, sign, signedHere, within } from "./safefs.mjs";
/** The file a project or a team commits to ask for a mode: { "mode": "strict" }, in the project's folder or one above it. */
export const SETTING_FILE = "deployable.json";
const isMode = (v) => v === "light" || v === "strict" || v === "decide";
const asMode = (v, why) => (v === "decide" ? { mode: "light", why, decide: true } : { mode: v, why });
const parse = (text) => {
    try {
        const v = JSON.parse(text ?? "");
        return v && typeof v === "object" ? v : {};
    }
    catch {
        return {};
    }
};
/**
 * The mode a project is worked in, and why. The person's last word on this project comes first, then the project's
 * own setting (the nearest one, no further up than `top`), then a requirement list drawn up earlier. Else light.
 */
export async function modeOf(dir, top, planned) {
    const chosen = parse(await readCanvasText(dir, "mode.json").catch(() => undefined)).mode;
    if (isMode(chosen))
        return asMode(chosen, "chosen");
    for (let d = path.resolve(dir);; d = path.dirname(d)) {
        const set = parse(await readRegular(path.join(d, SETTING_FILE), 64 * 1024).catch(() => undefined)).mode;
        if (isMode(set))
            return asMode(set, "setting");
        if (d === path.resolve(top) || d === path.dirname(d) || !within(path.resolve(top), d))
            break;
    }
    return planned ? { mode: "strict", why: "planned" } : { mode: "light", why: "default" };
}
export const setMode = (dir, mode) => writeCanvasText(dir, ["mode.json"], `${JSON.stringify({ mode })}\n`);
/** The mode a folder's own setting asks for, read once as the server starts: strict is said before anything is written. */
export function settingAt(dir) {
    try {
        const set = parse(readFileSync(path.join(dir, SETTING_FILE), "utf8").slice(0, 64 * 1024)).mode;
        return isMode(set) ? set : undefined;
    }
    catch {
        return undefined;
    }
}
/** One line that says which mode is on, for a reply. */
export const modeLine = (mode, why, decide = false) => mode === "light"
    ? decide ? "MODE: light, decide for me. Ask nothing about design or trade-offs; name the most important choices just before the END BLOCK. Still stop before anything unsafe, permanent, public or costly, or to drop something asked for." : "MODE: light."
    : `MODE: strict${why === "setting" ? ` (the project's ${SETTING_FILE} asks for it)` : ""}. The person can ask for light at any time; nothing done so far is lost.`;
const line = (s, max) => cleanOutput(s).replace(/\s+/g, " ").trim().slice(0, max);
/** The caller's words, as one line each. */
export const plainNotChecked = (list) => (list ?? []).map((n) => ({ says: line(n.says, 200), why: line(n.why, 300) })).filter((n) => n.says);
export const plainSays = (says) => (says ? line(says, 200) || undefined : undefined);
/** Kept signed, as evidence is: a file that came with someone else's repository shows no result here. */
export async function writeLight(dir, record) {
    const body = JSON.stringify(record);
    await writeCanvasText(dir, ["light.json"], `${JSON.stringify({ record: body, mac: await sign(body) })}\n`);
}
export async function readLight(dir) {
    const { record, mac } = parse(await readCanvasText(dir, "light.json").catch(() => undefined));
    if (typeof record !== "string" || !(await signedHere(record, mac)))
        return undefined;
    return parse(record);
}
/** Passed, failed, not checked: the three lists a light verify reports, in the person's words where they were given. */
export function lightReport(r) {
    const row = (c) => `- ${c.says ? `${c.says}: ` : ""}${c.text.replace(/^(?:PASS|FAIL|NOT JUDGED) /, "")}`;
    const of = (result) => r.checks.filter((c) => c.result === result);
    const open = [...of("not-judged").map(row), ...r.notChecked.map((n) => `- ${n.says}: ${n.why || "no reason was given"}`)];
    return [
        `PASSED (${of("pass").length})${of("pass").length ? `\n${of("pass").map(row).join("\n")}` : ""}`,
        `FAILED (${of("fail").length})${of("fail").length ? `\n${of("fail").map(row).join("\n")}` : ""}`,
        `NOT CHECKED (${open.length})${open.length ? `\n${open.join("\n")}` : `\nNothing was named. If the person asked for something no check above covers, say so in your report.`}`,
    ].join("\n");
}
const BOARD_FILE = "atboard.json";
export async function readAtBoard(dir) {
    const { record, mac } = parse(await readCanvasText(dir, BOARD_FILE).catch(() => undefined));
    if (typeof record !== "string" || !(await signedHere(record, mac)))
        return [];
    const list = parse(record).results;
    return Array.isArray(list) ? list : [];
}
/** Adds results; a later one about the same statement on the same program takes the earlier one's place. */
export async function noteAtBoard(dir, results) {
    const next = results.map((r) => ({ ...r, says: line(r.says, 200) })).filter((r) => r.says);
    const kept = (await readAtBoard(dir)).filter((o) => !next.some((n) => sameWords(n.says, o.says) && n.fingerprint === o.fingerprint));
    const body = JSON.stringify({ results: [...kept, ...next].slice(-200) });
    await writeCanvasText(dir, [BOARD_FILE], `${JSON.stringify({ record: body, mac: await sign(body) })}\n`);
}
const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}.]+/gu, " ").replace(/\.+(?= |$)/g, "").trim();
export const sameWords = (a, b) => plain(a) === plain(b) && plain(a) !== "";
