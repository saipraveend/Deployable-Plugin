export const sizeWords = (bytes) => (bytes < 1024 ? `${bytes} bytes` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
/** The four steps of a firmware project, each with what it leaves. */
export function madeSteps(f) {
    const [main, ...rest] = f.sources;
    const board = f.board ? `your ${f.board}` : "your board";
    return [
        { id: "write", title: main ? "Written" : "Write", state: main ? "done" : "now",
            what: main ? `${main}${rest.length ? ` and ${rest.length} more file${rest.length === 1 ? "" : "s"}` : ""}` : "The program's files",
            how: main ? "Your program. Read it, or ask for a change." : "They appear here as they are written.", next: "the program is being written.",
            ...(main ? { tab: { id: "code", label: "See the code" } } : {}) },
        { id: "run", title: f.run.state === "skip" ? "Not run on this computer" : "Run on this computer", state: f.run.state, what: f.run.what,
            how: f.run.playable ? "Try it yourself: press its buttons, move its sensors." : f.run.state === "skip" ? "Only your board can run this program." : f.run.state === "wait" ? "Comes once the code is written." : "Not on your board yet.",
            next: f.run.state === "bad" ? "fix what the run showed, and run it again." : f.run.state === "now" ? "run it again: the code has changed." : `${f.run.what[0].toLowerCase()}${f.run.what.slice(1)}. The board itself will show it.`,
            ...(f.run.state === "wait" || f.run.state === "skip" ? {} : { tab: f.run.playable ? { id: "try", label: "Try it" } : { id: "reqs", label: "See the results" } }) },
        { id: "build", title: `${f.build.state === "done" ? "Built" : "Build"} for ${board}`, state: f.build.state,
            what: f.firmware ? `${f.firmware.name}${f.firmware.bytes ? `, ${sizeWords(f.firmware.bytes)}` : ""}` : f.build.what ?? (f.board ? "The file for your board" : "No board named"),
            how: f.firmware ? "The file that goes onto the board." : f.build.why ? "Your own editor can do it." : f.build.state === "bad" ? "It is being fixed." : f.build.state === "done" ? "" : f.board ? "It makes the file that goes onto your board." : f.noBoard ? "" : "Name your board to get a file for it.",
            next: !f.board && f.noBoard ? "ask for the next change." : !f.board ? "tell me which board you have, to get a file for it." : f.build.state === "bad" ? `fix the build for ${board}.` : f.build.why ? `${f.build.why[0].toLowerCase()}${f.build.why.slice(1)}` : `build the file for ${board}.`,
            ...(f.firmware?.loads ? { tab: { id: "load", label: "Put it on your board" } } : {}) },
        { id: "board", title: `${f.onBoard.state === "done" ? "Tried" : "Try it"} on ${board}`, state: f.onBoard.state, what: f.onBoard.what,
            how: f.onBoard.state === "done" ? "" : f.firmware ? "Load it, then say what you see." : "Only the real board shows this.",
            next: f.firmware ? `put it on ${board}, then tell me what you see.` : `try it on ${board}, then tell me what you see.` },
    ];
}
