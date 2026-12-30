/**
 * What the person has at the end of a step: each file, what it is, and what to do with it. The same list is in the
 * reply (for the agent to pass on) and at the top of the page, so that a person who has never seen a firmware
 * project knows what was made, what comes next, and what is still missing.
 */
export type StepState = "done" | "now" | "bad" | "wait" | "skip";
export interface MadeStep {
  id: "write" | "run" | "build" | "board";
  title: string;
  state: StepState;
  /** What it left behind, or what it will: a file, a result. */
  what: string;
  /** What the person can do with it. */
  how: string;
  /** What happens next, while this is the first step not done: a sentence for the person. */
  next: string;
  /** The page's tab that shows it. */
  tab?: { id: string; label: string };
}
export interface MadeFacts {
  /** The project's own source files, the main one first. */
  sources: string[];
  /** How the run went. */
  run: { state: StepState; what: string; /** Whether the program can be played with on the page. */ playable?: boolean };
  /** The board by its everyday name; absent where none is named. */
  board?: string;
  build: { state: StepState; what?: string; /** Why it cannot be made on this computer, and the way round it. */ why?: string };
  /** The file for the board, once there is one. */
  firmware?: { name: string; bytes?: number; loads: boolean };
  onBoard: { state: StepState; what: string };
  /** The program is for an emulated chip: the person is not asked for a board. */
  noBoard?: boolean;
}

export const sizeWords = (bytes: number): string => (bytes < 1024 ? `${bytes} bytes` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** The four steps of a firmware project, each with what it leaves. */
export function madeSteps(f: MadeFacts): MadeStep[] {
  const [main, ...rest] = f.sources;
  const board = f.board ? `your ${f.board}` : "your board";
  return [
    { id: "write", title: main ? "Written" : "Write", state: main ? "done" : "now",
      what: main ? `${main}${rest.length ? ` and ${rest.length} more file${rest.length === 1 ? "" : "s"}` : ""}` : "The program's files",
      how: main ? "Your program. Read it, or ask for a change." : "They appear here as they are written.", next: "the program is being written.",
      ...(main ? { tab: { id: "code", label: "See the code" } } : {}) },
    { id: "run", title: f.run.state === "skip" ? "Not run on this computer" : "Run on this computer", state: f.run.state, what: f.run.what,
      how: f.run.playable ? "Try it yourself: press its buttons, move its sensors." : f.run.state === "skip" ? "Only your board can run this program." : f.run.state === "wait" ? "Comes once the code is written." : "Not on your board yet.",
      next: f.run.state === "bad" ? "fix what the run showed, and run it again." : f.run.state === "now" ? "run it again: the code has changed." : `${f.run.what[0]!.toLowerCase()}${f.run.what.slice(1)}. The board itself will show it.`,
      ...(f.run.state === "wait" || f.run.state === "skip" ? {} : { tab: f.run.playable ? { id: "try", label: "Try it" } : { id: "reqs", label: "See the results" } }) },
    { id: "build", title: `${f.build.state === "done" ? "Built" : "Build"} for ${board}`, state: f.build.state,
      what: f.firmware ? `${f.firmware.name}${f.firmware.bytes ? `, ${sizeWords(f.firmware.bytes)}` : ""}` : f.build.what ?? (f.board ? "The file for your board" : "No board named"),
      how: f.firmware ? "The file that goes onto the board." : f.build.why ? "Your own editor can do it." : f.build.state === "bad" ? "It is being fixed." : f.build.state === "done" ? "" : f.board ? "It makes the file that goes onto your board." : f.noBoard ? "" : "Name your board to get a file for it.",
      next: !f.board && f.noBoard ? "ask for the next change." : !f.board ? "tell me which board you have, to get a file for it." : f.build.state === "bad" ? `fix the build for ${board}.` : f.build.why ? `${f.build.why[0]!.toLowerCase()}${f.build.why.slice(1)}` : `build the file for ${board}.`,
      ...(f.firmware?.loads ? { tab: { id: "load", label: "Put it on your board" } } : {}) },
    { id: "board", title: `${f.onBoard.state === "done" ? "Tried" : "Try it"} on ${board}`, state: f.onBoard.state, what: f.onBoard.what,
      how: f.onBoard.state === "done" ? "" : f.firmware ? "Load it, then say what you see." : "Only the real board shows this.",
      next: f.firmware ? `put it on ${board}, then tell me what you see.` : `try it on ${board}, then tell me what you see.` },
  ];
}

/** The files as a table for the reply. Paths are given as the caller's machine has them: the agent sends the files. */
export function madeText(files: { name: string; is: string; use: string }[], steps: MadeStep[]): string {
  if (!files.length) return "";
  const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
  const next = steps.find((s) => s.state !== "done" && s.state !== "skip");
  return `WHAT YOU HAVE (end your report with this table and the line under it, as they are; send the files the person cannot reach):\n| File | What it is | What to do with it |\n|---|---|---|\n${files.map((f) => `| \`${cell(f.name).replace(/`/g, "")}\` | ${cell(f.is)} | ${cell(f.use)} |`).join("\n")}\n\n${steps.map((s) => `${s.state === "done" ? "✓" : s.state === "bad" ? "✗" : s.state === "skip" ? "–" : "○"} ${s.title}`).join("  ·  ")}${next ? `\nNext: ${next.next}` : ""}`;
}
