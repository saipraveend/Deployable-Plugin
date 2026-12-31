/**
 * The block a piece of work ends with: which version there is, how far it was shown to work, the files, the checks and
 * the one next step. It is made from what was recorded and the files that exist, never from the agent's account, and
 * the agent passes it on unchanged. `judgeEnd` is what the hook asks before a turn ends.
 */
import { cleanOutput } from "./clean.js";
import type { Place } from "./place.js";

export type EndStatus = "question" | "broken" | "known" | "confirmed" | "ready" | "try";
export const STATUS_WORDS: Record<EndStatus, string> = {
  question: "needs your answer",
  broken: "not working yet",
  known: "works, with known problems",
  confirmed: "confirmed on your board",
  ready: "ready to try on your board",
  try: "ready to try",
};

export interface EndFile { name: string; use: string; start?: boolean }
/** How the board is loaded: from the page by its button, by saving a file to its drive, or with the maker's tool. */
export type LoadKind = "button" | "drive" | "tool";
export interface EndFacts {
  title: string;
  version: string;
  place: Place;
  /** What it does, in the agent's words: one line, shown as given. */
  about?: string;
  /** The open question for the person. */
  question?: string;
  /** The code changed after the last result. */
  stale: boolean;
  /** Why it does not run or build, in a few words. */
  stopped?: string;
  /** Whether a simulated run of this code was made; whether the image for the board was built from it. */
  ran: boolean;
  built: boolean;
  /** The board by its everyday name. */
  board?: string;
  passed: string[];
  /** What failed. `stated`: the person asked for it; the others are the agent's own extra checks. */
  failed: { what: string; stated: boolean }[];
  undecided: string[];
  /** Extra checks of the agent's own that could not be decided: named, and no bar to a confirmation. */
  undecidedOwn?: string[];
  /** What only the board, or the person at it, can show. */
  needBoard: string[];
  /** What the board itself showed of this very version: what it printed, or what the person confirmed they saw. */
  onBoard: string[];
  /** What the board showed that is none of the things asked for: it is said, and confirms nothing. */
  boardExtra?: string[];
  /** What was asked for was never listed, so nobody can say that all of it was shown. */
  unlisted?: boolean;
  /** The project's own tests passed; they are among `passed`, and measure nothing of the program as it runs. */
  ownTests?: boolean;
  /** A simulated run of this project can be made here. */
  canTest?: boolean;
  files: EndFile[];
  /** The page to open, as the person reaches it, and how it loads the board. */
  page?: string;
  load?: LoadKind;
  /** The way onto the board where the page has no file for it. */
  otherWay?: string;
  /** A board is named, and there is no file for it and no other way onto it yet. */
  noFile?: boolean;
  /** This follows a version the person already has. `reload`: whether the board needs loading again. */
  since?: { version: string; change?: string; reload: boolean };
}

const one = (s: string, max: number): string => { const t = cleanOutput(s).replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t; };
/** Text of the project's or the agent's inside the block: one line, and nothing a client reads as mark-up. It is replaced, not escaped, so that the block is copied as it looks. */
const LOOKALIKE: Record<string, string> = { "`": "'", "|": "/", "*": "", "<": "‹", ">": "›" };
const words = (s: string, max = 160): string => one(s.replace(/[`|*<>]/g, (c) => LOOKALIKE[c]!), max);
const sentence = (s: string): string => (/[.!?…]$/.test(s) ? s : `${s}.`);

const fromBoard = (f: EndFacts): number => f.onBoard.length + (f.boardExtra?.length ?? 0);
/** Whether any figure or behaviour of the running program was measured in simulation. */
const measured = (f: EndFacts): boolean => f.ran && f.passed.length - (f.ownTests ? 1 : 0) + f.failed.length > 0;

/** What the heading adds, so that nobody takes "ready to try" for more than it is. */
function howFar(f: EndFacts, status: EndStatus): string {
  if (status !== "ready" && status !== "try") return "";
  const n = fromBoard(f);
  if (n) return f.unlisted ? ` · ${n} result${n === 1 ? "" : "s"} from your board` : ` · ${f.onBoard.length} of ${f.onBoard.length + f.needBoard.length + f.undecided.length} confirmed on your board`;
  return measured(f) ? "" : f.ran ? " · nothing measured" : " · only built, not tested";
}

/** The first that fits. A result of older code decides nothing. */
export function statusOf(f: EndFacts): EndStatus {
  if (f.question) return "question";
  if (f.stale || f.stopped || f.failed.some((x) => x.stated) || (!f.ran && !f.built && !fromBoard(f))) return "broken";
  if (f.failed.length) return "known";
  // Everything asked for that needs the board was shown there, and nothing asked for is open.
  if (f.onBoard.length && !f.unlisted && !f.needBoard.length && !f.undecided.length) return "confirmed";
  return f.board && !f.noFile ? "ready" : "try";
}

/** How it was shown, in the tool's own words: this is where a simulated run is never called more than that. */
export function shownHow(f: EndFacts): string {
  if (f.stale) return "The code changed after the last check, so nothing is shown about it yet.";
  if (f.stopped) return sentence(f.stopped);
  const shown = [...f.onBoard, ...(f.boardExtra ?? [])];
  if (shown.length) return `Shown on the real board: ${shown.slice(0, 3).map((x) => words(x, 80)).join("; ")}${shown.length > 3 ? `; and ${shown.length - 3} more` : ""}.${f.unlisted ? " What else you asked for is not recorded, so this does not confirm the whole program." : measured(f) ? ` ${f.passed.length} more ${f.passed.length === 1 ? "check" : "checks"} passed in simulation only.` : ""}`;
  if (f.ran) return measured(f) ? "Tested in simulation, not on a real board." : "It ran in simulation, and nothing was measured.";
  if (f.built && f.ownTests) return "Only built. The project's own tests passed; the program itself was not run.";
  if (f.built) return f.place === "mac" ? "Only built, not tested: a Mac cannot make a simulated run." : "Only built, not tested.";
  return "Written, but not built or tested here.";
}

/** One step, right for the place the person is in. */
export function nextStep(f: EndFacts, status: EndStatus = statusOf(f)): string {
  const board = f.board ? words(f.board, 60) : "board";
  if (status === "question") return `answer this: ${words(f.question!, 300)}`;
  if (status === "broken") return f.stale ? "say \"check it\" and I test this version." : "say \"carry on\" and I keep working on it.";
  if (status === "confirmed") return "use it, or ask for the next change.";
  if (fromBoard(f)) return f.unlisted ? "tell me what else it has to do, and I list what is still to be checked on the board." : f.needBoard.length ? `check on the board: ${sentence(words(f.needBoard[0]!, 100))} Then tell me what you see.` : "say \"carry on\" and I check what could not be decided.";
  if (f.canTest && !measured(f)) return `say "test it" and I test it in simulation first${f.load ? ", before you load it" : ""}.`;
  if (!f.board) return "tell me which board you have, to get a file for it.";
  if (f.noFile) return `say "carry on" and I make the file for your ${board}.`;
  if (f.since && !f.since.reload) return `nothing to load if v${f.since.version} is on your board: the program is the same.`;
  if (!f.load || !f.page) return f.otherWay ? sentence(words(f.otherWay, 300)) : `load it onto the ${board}, then tell me what you see.`;
  const act = f.load === "button" ? "press Load the board" : f.load === "drive" ? "follow its steps to save the program onto the board" : "follow its steps for your board";
  const browser = f.load === "button" ? " in Chrome or Edge" : "";
  if (f.place === "cloud" || f.place === "remote") return `download the page, open it${browser} on the computer your ${board} is plugged into, and ${act}.${f.load === "button" ? " It cannot reach USB from inside Claude." : ""}`;
  return `open the page${browser}${f.place === "wsl" ? " on Windows" : ""}, with your ${board} plugged in, and ${act}.`;
}

const listed = (label: string, items: string[]): string => `${items.length} ${label}${items.length ? ` (${items.map((x) => words(x, 120)).join("; ")})` : ""}`;
function checksLine(f: EndFacts): string {
  // Results of older code are no results: they are not counted.
  if (f.stale) return "none on this version yet";
  return [`${f.passed.length + fromBoard(f)} passed`, listed("failed", f.failed.map((x) => x.what)), ...(f.undecided.length + (f.undecidedOwn?.length ?? 0) ? [listed("could not be decided", [...f.undecided, ...(f.undecidedOwn ?? [])])] : []), listed(f.board ? `need${f.needBoard.length === 1 ? "s" : ""} your board` : `need${f.needBoard.length === 1 ? "s" : ""} a real board`, f.needBoard)].join(" · ");
}

export interface EndBlock { status: EndStatus; /** With a table. */ block: string; /** Without one, for a client that shows plain text. */ plain: string; /** For a small change to a version the person has. */ short?: string }

export function endBlock(f: EndFacts): EndBlock {
  const status = statusOf(f), next = nextStep(f, status), title = `${words(f.title, 60)} v${f.version}: ${STATUS_WORDS[status]}${howFar(f, status)}`;
  // What it does is the agent's own sentence: while that is not shown, it is what it is meant to do.
  const meant = f.stale || (!measured(f) && !fromBoard(f)) || status === "broken";
  const said = `${f.about ? `${meant ? "Meant to do this: " : ""}${sentence(words(f.about, 200))} ` : ""}${shownHow(f)}`;
  const checks = checksLine(f);
  // Exactly one file is where to start, and it stands first: the one marked, else the first.
  const at = Math.max(0, f.files.findIndex((x) => x.start)), start = 0, files = f.files.length ? [f.files[at]!, ...f.files.filter((_, i) => i !== at)] : [];
  const code = (s: string) => `\`${one(s, 400).replace(/[`|]/g, "")}\``;
  const block = [
    `## ${title}`, said, "",
    ...(f.files.length ? ["| File | What to do with it |", "|---|---|", ...files.map((x, i) => `| ${i === start ? `**${code(x.name)}** (start here)` : code(x.name)} | ${words(x.use, 200)} |`), ""] : []),
    `**Checks:** ${checks}  `, `**Next:** ${next}`,
  ].join("\n");
  const plain = [
    title.toUpperCase(), said, "",
    ...files.flatMap((x, i) => [`${i === start ? "START HERE: " : "FILE: "}${one(x.name, 400)}`, `  ${words(x.use, 200)}`]), ...(f.files.length ? [""] : []),
    `CHECKS: ${checks}`, `NEXT: ${next}`,
  ].join("\n");
  // The short form leaves out the files, so only where the person has them, and where nothing is wrong or open.
  const short = f.since && (status === "ready" || status === "try" || status === "confirmed")
    ? [`**${title}**  `, `**Changed since v${f.since.version}:** ${f.since.change ? sentence(words(f.since.change, 300)) : "see above."} ${shownHow(f)}  `, `**Checks:** ${checks}  `,
      `**Load the board again:** ${!f.board ? "no board is named yet" : f.since.reload ? `yes, with ${f.page && f.load ? code(f.page) : "this version"}; v${f.since.version} has the old program` : `no, if v${f.since.version} is on it: the program is the same`}.  `, `**Next:** ${next}`].join("\n")
    : undefined;
  return { status, block, plain, ...(short ? { short } : {}) };
}

/** The block as part of a tool's reply. */
export const endText = (e: EndBlock, plain = false): string => `${e.short && !plain ? `END BLOCK for a small change (end your report with it, unchanged):\n${e.short}\n\nFULL ` : ""}END BLOCK (${e.short && !plain ? "instead of the short one, where more than a detail changed" : "end your report with it, unchanged; a short explanation may go before it"}):\n${plain ? `\`\`\`\n${e.plain}\n\`\`\`` : e.block}`;

const even = (s: string): string => s.replace(/\r\n?/g, "\n").split("\n").map((l) => l.trimEnd()).filter(Boolean).join("\n");
export const holdsBlock = (said: string, e: EndBlock): boolean => [e.block, e.plain, e.short].some((b) => b !== undefined && even(said).includes(even(b)));

/** The last thing a message asks, and what else it says. A list of choices may follow the question; code is no question. */
function asked(said: string): { question: string; rest: string[] } | undefined {
  const lines = said.replace(/```[\s\S]*?(?:```|$)/g, "").split("\n").map((l) => l.replace(/[*_\s]+$/, "").trim()).filter(Boolean);
  let i = lines.length - 1;
  while (i > 0 && /^(?:[-*•]|\d+[.)])\s/.test(lines[i]!)) i--;
  if (!/[?？؟]["”’')\]]*$/.test(lines[i] ?? "")) return undefined;
  const parts = lines[i]!.split(/(?<=[.!?？؟。！])\s+/);
  return { question: parts.pop()!, rest: [...lines.slice(0, i), ...parts] };
}
const OFFER = /\b(?:want me to|would you like|shall i|should i also|do you want|anything else|need anything|interested in|how about|like me to|what do you think|what(?:'s| is) next)\b/i;
const FINISHED = /\b(?:all done|done|finished|complete[d]?|all set|everything works|works now|is ready)\b/i;
const tokens = (s: string): Set<string> => new Set(s.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []);

/** Whether the message tells of a failed check: by the figure that was measured, or by saying that it fails. */
function tellsOf(said: string, failure: string): boolean {
  const figure = /measured ([^,]+)/.exec(failure)?.[1]?.match(/\d+(?:\.\d+)?/)?.[0];
  if (figure && (said.match(/\d+(?:\.\d+)?/g) as string[] | null)?.includes(figure)) return true;
  return said.split(/(?<=[.!?。！？])\s+|\n/).some((s) => /\b(?:fail(?:s|ed|ing|ure)?|not working|does(?:n['’]t| not) work|broken)\b/i.test(s) && !/\b(?:no longer|nothing|none|never|no)\b/i.test(s));
}

/**
 * Whether the message stops for an answer the work needs. The record decides first: a question kept with the project,
 * when it is the one asked, passes; and with a result of this very version the work is a report, whatever it ends in,
 * unless the message is nothing but the question. Only where the work is open do the words decide, and there a claim of
 * having finished, or an offer of more, is no such question. A check that failed is never left behind a question: unless
 * the message tells of it, only the recorded question by itself passes. The words are English; the record is any language's.
 */
export function waitsForPerson(said: string, e: { end: EndBlock; question?: string; failed?: string[] }): boolean {
  const q = asked(said);
  if (!q) return false;
  const hidden = (e.failed ?? []).some((f) => !tellsOf(said, f));
  if (hidden && !(e.question && !q.rest.length)) return false;
  if (e.question) { const want = tokens(e.question), has = tokens(said); if (want.size && [...want].filter((w) => has.has(w)).length / want.size >= 0.6) return true; }
  if (hidden || OFFER.test(q.question)) return false;
  if (!q.rest.length) return true;
  return e.end.status === "broken" && !FINISHED.test(q.rest.join("\n"));
}

/* ───── versions ───── */

/** What is kept with the project from one chat to the next. Plain text, and no proof of anything: results are signed elsewhere. */
export interface Kept {
  version: string;
  /** The sources and the board's image this version is of. */
  fingerprint: string;
  image?: string;
  /** The person was given this version, so that the next change is a new one. */
  given?: boolean;
  /** The version they had before it, and the image in that. */
  before?: { version: string; image?: string };
  about?: string;
  change?: string;
  question?: string;
  choices?: string[];
  status?: string;
  open?: string[];
}

/** The version the sources are: the same while they do not change or were never given out, else the next. */
export function versionFor(kept: Kept | undefined, fingerprint: string): Kept {
  if (!kept) return { version: "1.0", fingerprint };
  if (kept.fingerprint === fingerprint) return kept;
  if (!kept.given) { const { image: _old, ...rest } = kept; return { ...rest, fingerprint }; }
  const [major, minor] = kept.version.split(".").map(Number) as [number, number];
  const { given: _g, change: _c, question: _q, image, ...rest } = kept;
  return { ...rest, version: `${major}.${minor + 1}`, fingerprint, before: { version: kept.version, ...(image ? { image } : {}) } };
}

/** Read as it may have been edited by hand or come with a repository: what does not fit is dropped. */
export function keptOf(text: string | undefined): Kept | undefined {
  let v: Record<string, unknown>;
  try { v = JSON.parse(text ?? "") as Record<string, unknown>; } catch { return undefined; }
  if (!v || typeof v !== "object" || !/^\d{1,4}\.\d{1,5}$/.test(String(v.version)) || typeof v.fingerprint !== "string") return undefined;
  const str = (x: unknown, max = 300) => (typeof x === "string" && x.trim() ? one(x, max) : undefined);
  const list = (x: unknown) => (Array.isArray(x) ? x.map((s) => str(s)).filter((s): s is string => Boolean(s)).slice(0, 30) : []);
  const b = v.before as Record<string, unknown> | undefined;
  const out: Kept = { version: String(v.version), fingerprint: v.fingerprint.slice(0, 64), ...(v.given === true ? { given: true } : {}) };
  for (const k of ["image", "about", "change", "question", "status"] as const) { const s = str(v[k]); if (s) out[k] = s; }
  if (list(v.choices).length) out.choices = list(v.choices);
  if (list(v.open).length) out.open = list(v.open);
  if (b && /^\d{1,4}\.\d{1,5}$/.test(String(b.version))) out.before = { version: String(b.version), ...(str(b.image) ? { image: str(b.image)! } : {}) };
  return out;
}

/** Where the project stood when it was last worked on, for a chat that goes on with it. */
export function keptText(k: Kept): string {
  return [`WHERE THIS PROJECT STOOD (kept with it; check again before relying on it): v${k.version}${k.status ? `, ${k.status}` : ""}.`,
    k.about && `What it does: ${k.about}`, k.question && `Open question to the person: ${k.question}`, k.choices?.length && `Choices made: ${k.choices.join("; ")}`, k.open?.length && `Open: ${k.open.join("; ")}`].filter(Boolean).join("\n");
}

/* ───── before a turn ends ───── */

export interface TurnEnd { said: string; /** The client is already going on because of a hook. */ again: boolean; /** Work is still running in the background. */ busy: boolean }
/** What this process remembers between two ends of a turn. */
export interface TurnMemory { /** This turn has been sent back once. */ sentBack: boolean; /** The block last passed on, by project. */ passed: Map<string, string> }

/**
 * Whether the turn may end, and if not, what is said to the agent. At most once per turn: a turn that already goes on
 * because of a hook always ends, so nothing here can hold the person up. Never for a question the work waits for, nor
 * for a block they already have.
 */
export function judgeEnd(t: TurnEnd, ends: { key: string; end: EndBlock; stale: boolean; question?: string; failed?: string[] }[], m: TurnMemory): string | undefined {
  if (!t.again) m.sentBack = false;
  for (const e of ends) if (holdsBlock(t.said, e.end)) m.passed.set(e.key, e.end.block);
  const missing = ends.filter((e) => m.passed.get(e.key) !== e.end.block && !waitsForPerson(t.said, e));
  if (!missing.length || m.sentBack || t.again || t.busy) return undefined;
  m.sentBack = true;
  const stale = missing.some((e) => e.stale);
  return `${stale ? "The firmware changed after it was last checked. If you can, call verify (build, for a framework that is not simulated) and end with the block in its reply. If not, reply" : "Your report lacks the current END BLOCK, or changed it. The person still sees what you wrote, so do not repeat it. Reply"} with only this, exactly as it is:\n\n${missing.map((e) => e.end.block).join("\n\n")}${asked(t.said) ? "\n\nOnly if the work cannot go on without the person's answer: call result_page with it as question instead, and end with the block that gives." : ""}`;
}
