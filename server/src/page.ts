/**
 * The workbench: one self-contained page per project, laid out like a small IDE. Across the top, the stages of the
 * work with what each produced; below, four views: the bench (the run played back on drawn parts, with the
 * timeline), the requirements (each with the person's words it comes from and what showed it), the code, and the
 * log of every build and run. It is written from the record alone, after `plan` and after every `verify`, so
 * whoever has it open sees the same page fill in. Nothing on it is a model's judgement unless it says so.
 * An agent shows it to the person: in Claude as an artifact beside the chat, anywhere else as a file in a browser.
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { CANVAS_DIR, STEP_NAME, canvasState, readEvidenceOutput, readRequest, type EvidenceLevel, type RequirementStatus } from "./canvas.js";
import { withQuotes, parseStated } from "./rules.js";
import { timelineSvg, type BoardPins, type CheckResult, type SignalRun } from "./signals.js";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const WHERE: Record<EvidenceLevel, string> = { host: "on the build computer", simulated: "simulated, not on hardware", traced: "a traced run of the image, not on hardware", hardware: "on real hardware" };
const STATUS: Record<RequirementStatus, [string, string]> = { verified: ["Passed", "ok"], failing: ["Failed", "bad"], inconclusive: ["Not decided", "todo"], stale: ["Out of date", "todo"], open: ["Not shown", "todo"] };

export interface SavedSignals { evidence: string; run: SignalRun; board?: BoardPins; checks: CheckResult[] }

export async function readSignals(dir: string): Promise<SavedSignals | undefined> {
  try { return JSON.parse(await readFile(path.join(dir, CANVAS_DIR, "signals.json"), "utf8")) as SavedSignals; } catch { return undefined; }
}
export async function writeSignals(dir: string, s: SavedSignals): Promise<void> {
  await mkdir(path.join(dir, CANVAS_DIR), { recursive: true });
  await writeFile(path.join(dir, CANVAS_DIR, "signals.json"), JSON.stringify(s) + "\n");
}

/**
 * A run thinned for showing: a PWM output set a hundred times a second gives thousands of points that no drawing
 * needs, and the page is read by an agent before it is published, so its size is the person's cost. Settings that
 * repeat the one before are dropped, and what is left is thinned evenly to a few hundred. The record keeps it all.
 */
function slim(s: SavedSignals | undefined): SavedSignals | undefined {
  if (!s) return s;
  const thin = <T>(list: T[], max: number): T[] => (list.length <= max ? list : list.filter((_, i) => i % Math.ceil(list.length / max) === 0 || i === list.length - 1));
  const names = [...new Set((s.run.pwm ?? []).map((e) => e.name))];
  const pwm = names.flatMap((n) => thin((s.run.pwm ?? []).filter((e) => e.name === n).filter((e, i, all) => i === 0 || e.pulseUs !== all[i - 1]!.pulseUs || e.periodUs !== all[i - 1]!.periodUs), 160));
  const pinNames = [...new Set(s.run.pins.map((e) => e.name))];
  const pins = pinNames.flatMap((n) => { const own = s.run.pins.filter((e) => e.name === n); return own.length > 400 ? own.slice(0, 400) : own; });
  return { ...s, run: { ...s.run, pwm, pins: pins.sort((a, b) => a.ms - b.ms), lines: s.run.lines.slice(0, 300) } };
}

const SOURCES = ["src/main.c", "src/main.cpp", "prj.conf", "CMakeLists.txt", "app.overlay", "platformio.ini"];
/** Source text with line numbers; comments are dimmed, which is all the colouring a reader needs to find the code. */
function listing(text: string): string {
  const lines = (text.length > 16000 ? `${text.slice(0, 16000)}\n/* … the file goes on … */` : text).replace(/\s+$/, "").split("\n");
  let inBlock = false;
  return lines.map((raw, i) => {
    const line = esc(raw);
    let out = line;
    if (inBlock) { out = `<i>${line}</i>`; if (raw.includes("*/")) inBlock = false; }
    else if (/^\s*(\/\/|#\s|#$)/.test(raw)) out = `<i>${line}</i>`;
    else if (raw.includes("/*")) { const at = line.indexOf("/*"); out = `${line.slice(0, at)}<i>${line.slice(at)}</i>`; if (!raw.includes("*/")) inBlock = true; }
    else if (raw.includes("//")) { const at = line.indexOf("//"); out = `${line.slice(0, at)}<i>${line.slice(at)}</i>`; }
    return `<span class="ln">${i + 1}</span>${out}`;
  }).join("\n");
}

export async function writeResultPage(dir: string, projectName: string, checked: boolean): Promise<{ path: string; summary: string }> {
  const state = await canvasState(dir);
  const request = await readRequest(dir);
  const signals = slim(await readSignals(dir));
  const ledger = new Map(state.evidence.map((e) => [e.id, e]));
  const onHardware = state.requirements.filter((r) => r.status === "verified" && r.level === "hardware").length;
  const passed = state.counts.verified;
  const failed = state.counts.failing;
  const total = state.requirements.length;
  const stated = request ? parseStated(request.stated.map((x) => (/^STATED\s*:/i.test(x) ? x : `STATED: ${x}`)).join("\n")) : [];
  /** A source as the person reads it: their own words, and their answers. */
  const source = (from: string): string => {
    if (!request) return from;
    return withQuotes(from, stated, request.request).split(",").map((x) => x.trim()).filter(Boolean).map((part) => {
      const q = /^S\d+ "(.*)"$/.exec(part);
      if (q) return `your words "${q[1]}"`;
      const a = /^A(\d+)$/i.exec(part);
      const ans = a ? request.answers[Number(a[1]) - 1] : undefined;
      return ans ? `your answer "${ans.answer}"` : part;
    }).join("; ");
  };

  // ── The code ──
  const files: { rel: string; text: string }[] = [];
  for (const rel of SOURCES) { try { files.push({ rel, text: await readFile(path.join(dir, rel), "utf8") }); } catch { /* not in this project */ } }
  const mainFile = files.find((f) => /main\.c(pp)?$/.test(f.rel));

  // ── The stages ──
  const builds = state.evidence.filter((e) => e.kind === "build");
  const lastBuild = builds.at(-1);
  const boardBuild = builds.filter((e) => e.ok && typeof e.detail.board === "string" && !/^native_/.test(String(e.detail.board))).at(-1);
  const simulated = signals ? ledger.get(signals.evidence) : undefined;
  type Stage = { name: string; state: "done" | "now" | "bad" | "wait"; note: string };
  const stages: Stage[] = [
    { name: "Request", state: request ? "done" : "now", note: request ? `${request.answers.length ? `${request.answers.length} answer${request.answers.length === 1 ? "" : "s"}` : "recorded"}` : "not recorded" },
    { name: "Requirements", state: !total ? "wait" : checked ? "done" : "now", note: !total ? "none yet" : `${total}, ${checked ? "held to your words" : "not yet checked"}` },
    { name: "Code", state: mainFile ? "done" : total && checked ? "now" : "wait", note: mainFile ? `${mainFile.text.split("\n").length} lines` : "not written" },
    { name: "Run", state: signals ? (failed ? "bad" : "done") : mainFile ? "now" : "wait", note: signals ? `${signals.run.seconds} s ${simulated?.level === "hardware" ? "recorded on the board" : "on pretend pins"}` : "not run" },
  ];
  // The last two belong to a real board: they are shown once one has been built for. A cloud session cannot reach
  // a board, so the last stage is the person's: they copy the file on and say what they see.
  const seen = state.requirements.filter((r) => r.links.some((l) => l.by === "user" && l.verdict === "pass")).length;
  if (lastBuild && typeof lastBuild.detail.board === "string" && !/^native_/.test(String(lastBuild.detail.board))) {
    stages.push({ name: "Board build", state: boardBuild ? "done" : "bad", note: boardBuild ? `${String(boardBuild.detail.board)}, file ready` : "failed" });
    stages.push({ name: "On your board", state: onHardware || seen ? "done" : boardBuild ? "now" : "wait", note: onHardware ? `${onHardware} shown by a recording` : seen ? `${seen} seen by you` : boardBuild ? "copy the file on, then say what you see" : "after the build" });
  }
  const rail = `<ol class="rail">${stages.map((s) => `<li class="${s.state}"><span class="dot">${s.state === "done" ? "✓" : s.state === "bad" ? "!" : ""}</span><b>${s.name}</b><small>${esc(s.note)}</small></li>`).join("")}</ol>`;
  const headline = !request ? "Waiting for a request" : !total ? "Request recorded" : !signals ? (checked ? `${total} requirement${total === 1 ? "" : "s"} ready for your approval` : `${total} requirement${total === 1 ? "" : "s"} not yet checked`) : failed ? `${failed} of ${total} requirement${total === 1 ? "" : "s"} failing` : `${passed} of ${total} requirement${total === 1 ? "" : "s"} passed`;
  const sub = signals ? (onHardware ? `${onHardware} shown on real hardware by a recording.` : seen ? `Shown in a simulated run. ${seen} seen by you on the board.` : "Shown in a simulated run, not on real hardware.") : request ? "No code has been run yet." : "";
  const summary = `${passed} of ${total} requirements passed${total ? `; ${onHardware} shown on real hardware` : ""}.`;

  // ── The requirements view ──
  const cards = state.requirements.map((r) => {
    const last = r.links.at(-1);
    const ev = last ? ledger.get(last.evidence) : undefined;
    const [word, cls] = STATUS[r.status];
    const how = !last || !ev ? "No run has shown this yet." : `Shown by ${ev.id} (${STEP_NAME[ev.kind]}), ${WHERE[ev.level]}. Decided by ${last.by === "check" ? "a rule" : last.by === "user" ? "a person" : "the agent's judgement"}.`;
    const byPerson = r.links.findLast((l) => l.by === "user");
    const notes0 = byPerson ? `<p class="from">On the board, you said: ${esc(byPerson.verdict === "pass" ? "it works" : "it does not work")}${byPerson.note ? ` (${esc(byPerson.note)})` : ""}</p>` : "";
    const notes = last?.note && last.by !== "user" ? last.note.split("; ").map((n) => `<li class="${/^FAIL/.test(n) ? "bad" : /^PASS/.test(n) ? "ok" : ""}">${esc(n.replace(/^(PASS|FAIL) /, ""))}</li>`).join("") : "";
    return `<article class="req"><header><span class="id">${esc(r.id)}</span><h3>${esc(r.title)}</h3><span class="pill ${cls}">${word}</span></header><p>${esc(r.statement)}</p>${r.from ? `<p class="from">From ${esc(source(r.from))}</p>` : `<p class="from">No source in the request was given for this requirement.</p>`}<p class="muted">${esc(how)}</p>${notes ? `<ul class="notes">${notes}</ul>` : ""}${notes0}</article>`;
  }).join("\n");
  const asked = request ? `<blockquote>${esc(request.request)}</blockquote>${request.answers.length ? `<dl class="answers">${request.answers.map((a) => `<dt>${esc(a.question)}</dt><dd>${esc(a.answer)}</dd>`).join("")}</dl>` : ""}` : `<p class="muted">No request has been recorded.</p>`;
  const reqView = `<h2>What you asked</h2>${asked}<h2>Requirements</h2>${checked || !total ? "" : `<p class="pill bad">Not yet checked against your request</p>`}${cards || `<p class="muted">No requirements yet.</p>`}`;

  // ── The bench view: the run played back on drawn parts. The data is the recorded run and nothing else. Where
  // the page can load Wokwi's open-source drawings of parts (@wokwi/elements), they are used; where it cannot,
  // plain lamps are. Wokwi's simulator takes no part: the run is Deployable's own. ──
  const play = signals ? {
    seconds: signals.run.seconds,
    pins: signals.run.pins.map((e) => [e.name, e.ms, e.level]),
    pwm: (signals.run.pwm ?? []).map((e) => [e.name, e.ms, e.periodUs ? Math.round((1000 * e.pulseUs) / e.periodUs) / 1000 : 0]),
    inputs: signals.run.inputs.map((e) => [e.name, e.ms, e.level]),
    analog: (signals.run.analog ?? []).map((e) => [e.name, e.ms, e.mv]),
    lines: signals.run.lines.filter((l) => l.ms !== undefined).slice(0, 300).map((l) => [l.ms, l.text]),
  } : undefined;
  const words = `${request?.request ?? ""} ${state.requirements.map((r) => `${r.title} ${r.statement}`).join(" ")}`.toLowerCase();
  const COLOURS = ["red", "green", "yellow", "blue", "orange", "white"];
  const colourOf = (name: string, i: number): string => {
    const label = signals?.board?.pins.find((x) => x.name === name)?.label?.toLowerCase() ?? "";
    const near = new RegExp(`(${COLOURS.join("|")})[^.;]{0,30}\\b${name}\\b|\\b${name}\\b[^.;]{0,30}?(${COLOURS.join("|")})`).exec(words);
    return near?.[1] ?? near?.[2] ?? COLOURS.find((c) => label.includes(c)) ?? ["red", "green", "yellow", "blue"][i % 4]!;
  };
  const outputs = play ? [...new Set([...play.pins.map((e) => e[0] as string), ...play.pwm.map((e) => e[0] as string)])].slice(0, 8) : [];
  const buttons = play ? [...new Set(play.inputs.filter((e) => (e[1] as number) > 0).map((e) => e[0] as string))].slice(0, 4) : [];
  const dials = play ? [...new Set(play.analog.map((e) => e[0] as string))].slice(0, 2) : [];
  // The bench is drawn as a wiring diagram: what the program reads on the left, the chip in the middle, what it
  // drives on the right, each joined to the chip by a line that lights while its signal is active.
  const part = (kind: string, n: string, extra = "") => `<div class="part" data-kind="${kind}" data-name="${esc(n)}"${extra}><span class="bulb"></span><small class="nm">${esc(n)}</small><small class="val"></small></div>`;
  const lane = (n: string, inner: string, input: boolean) => `<div class="lane">${input ? inner : ""}${input ? "" : `<code>${esc(n)}</code>`}<span class="wire" data-wire="${esc(n)}"></span>${input ? `<code>${esc(n)}</code>` : ""}${input ? "" : inner}</div>`;
  const ins = [...buttons.map((n) => lane(n, part("button", n), true)), ...dials.map((n) => lane(n, part("dial", n), true))];
  const outs = outputs.map((n, i) => lane(n, part("led", n, ` data-colour="${colourOf(n, i)}"`), false));
  const chipName = boardBuild ? String(boardBuild.detail.board) : "The chip";
  const checks = signals?.checks.length ? `<ul class="notes checks">${signals.checks.map((c) => `<li class="${c.pass ? "ok" : "bad"}">${esc(c.text.replace(/^(PASS|FAIL) /, ""))}</li>`).join("")}</ul>` : "";
  const benchView = play ? `<div class="board"><div class="wiring${ins.length ? "" : " noin"}">${ins.length ? `<div class="side">${ins.join("")}</div>` : ""}<div class="chip"><b>${esc(chipName)}</b><small>your program, simulated</small></div><div class="side">${outs.join("") || `<p class="muted">This run changed no pin.</p>`}</div></div>${play.lines.length ? `<pre class="console" id="console" aria-live="off"></pre>` : ""}<div class="bar"><button type="button" id="playpause">Pause</button><input type="range" id="seek" min="0" max="1000" value="0" aria-label="Position in the run"><span class="muted" id="clock"></span></div></div>
<div class="scope"><div id="playhead"></div>${timelineSvg(signals!.run)}</div>
<p class="muted">${simulated?.kind === "measure" ? esc(simulated.summary) : `${signals!.run.seconds} s of simulated time on pretend pins. Times are exact to 1 ms. Nothing electrical is modelled.`}</p>${checks}` : `<div class="empty"><b>Nothing has run yet</b><p>The bench appears here after the first run: a lamp for each output, the buttons and sensors, what the program prints, and the timeline.</p></div>`;

  // ── The code and log views ──
  const codeView = files.length ? `<div class="files">${files.map((f, i) => `<button type="button" class="file${i === 0 ? " on" : ""}" data-file="${i}">${esc(f.rel)}</button>`).join("")}</div>${files.map((f, i) => `<pre class="code" data-file="${i}"${i === 0 ? "" : " hidden"}>${listing(f.text)}</pre>`).join("")}` : `<div class="empty"><b>No code yet</b><p>The firmware's files appear here once they are written.</p></div>`;
  const tail = lastBuild ? ((await readEvidenceOutput(dir, lastBuild.id)) ?? "").trim().split("\n").filter((l) => l.length < 400).slice(-14).join("\n") : "";
  const logView = state.evidence.length ? `<ol class="log">${state.evidence.slice(-30).reverse().map((e) => `<li class="${e.ok ? "ok" : "bad"}"><span class="id">${esc(e.id)}</span><b>${esc(STEP_NAME[e.kind])}</b><span>${esc(e.summary)}</span><time>${esc(e.at.slice(11, 19))} UTC</time></li>`).join("")}</ol>${tail ? `<h2>Last build, final lines</h2><pre class="console out">${esc(tail)}</pre>` : ""}` : `<div class="empty"><b>No builds or runs yet</b><p>Every build and run is listed here with its time and result.</p></div>`;

  const first = signals ? "bench" : "reqs";
  const tab = (id: string, label: string, count = "") => `<button type="button" role="tab" class="tab${id === first ? " on" : ""}" data-view="${id}">${label}${count ? `<span>${count}</span>` : ""}</button>`;
  const html = `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="claude:viewport-fit-sides" content="cover">
<title>${esc(projectName)} workbench</title>
<style>
:root { --bg:#f3f6f7; --surface:#fff; --sunk:#eaf0f2; --fg:#14212a; --muted:#52636e; --line:#d3dce1; --accent:#0a6c86; --ok:#17693f; --ok-soft:#dff2e7; --bad:#9b2f25; --bad-soft:#f9e2df; --todo:#8a5000; --todo-soft:#fbecd0; --mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { --bg:#0e161b; --surface:#172229; --sunk:#111b21; --fg:#e8eef2; --muted:#a3b3bd; --line:#2c3a43; --accent:#62c6df; --ok:#74d6a4; --ok-soft:#153a29; --bad:#f2a096; --bad-soft:#44201c; --todo:#f2bb66; --todo-soft:#40300f; color-scheme: dark } }
:root[data-theme="dark"] { --bg:#0e161b; --surface:#172229; --sunk:#111b21; --fg:#e8eef2; --muted:#a3b3bd; --line:#2c3a43; --accent:#62c6df; --ok:#74d6a4; --ok-soft:#153a29; --bad:#f2a096; --bad-soft:#44201c; --todo:#f2bb66; --todo-soft:#40300f; color-scheme: dark }
* { box-sizing:border-box; }
[hidden] { display:none !important; }
body { margin:0; background:var(--bg); color:var(--fg); font:16px/1.55 system-ui,"Segoe UI",sans-serif; }
.wrap { max-width:860px; margin:0 auto; padding-block:20px 56px; padding-left:max(16px, env(safe-area-inset-left, 0px)); padding-right:max(16px, env(safe-area-inset-right, 0px)); display:flex; flex-direction:column; gap:16px; }
h1 { font-size:15px; font-weight:600; margin:0; color:var(--muted); letter-spacing:.02em; }
h2 { font-size:13px; font-weight:600; letter-spacing:.07em; text-transform:uppercase; color:var(--muted); margin:18px 0 8px; }
h3 { font-size:16px; margin:0; flex:1; min-width:0; }
p { margin:0; } small { font-size:13px; }
.muted { color:var(--muted); font-size:14px; }
.head { display:flex; flex-direction:column; gap:2px; }
.headline { font-size:24px; line-height:1.25; font-weight:650; text-wrap:balance; }
.rail { list-style:none; margin:0; padding:0; display:grid; grid-template-columns:repeat(auto-fit, minmax(104px, 1fr)); gap:6px; }
.rail li { background:var(--surface); border:1px solid var(--line); border-top:3px solid var(--line); border-radius:8px; padding:8px 10px 9px; display:flex; flex-direction:column; gap:1px; min-width:0; }
.rail b { font-size:14px; } .rail small { color:var(--muted); overflow-wrap:anywhere; line-height:1.3; }
.rail .dot { font-size:12px; font-weight:700; height:16px; color:var(--muted); }
.rail .done { border-top-color:var(--ok); } .rail .done .dot { color:var(--ok); }
.rail .bad { border-top-color:var(--bad); } .rail .bad .dot { color:var(--bad); }
.rail .now { border-top-color:var(--accent); } .rail .now .dot::before { content:""; display:inline-block; width:9px; height:9px; border-radius:50%; background:var(--accent); animation:pulse 1.4s ease-in-out infinite; }
.rail .wait b, .rail .wait small { color:var(--muted); font-weight:500; }
@keyframes pulse { 50% { opacity:.25; } }
@media (prefers-reduced-motion: reduce) { .rail .now .dot::before { animation:none; } }
.tabs { display:flex; gap:4px; border-bottom:1px solid var(--line); overflow-x:auto; }
.tab { font:inherit; font-weight:600; font-size:15px; color:var(--muted); background:none; border:0; border-bottom:3px solid transparent; padding:9px 14px; cursor:pointer; white-space:nowrap; min-height:44px; }
.tab.on { color:var(--fg); border-bottom-color:var(--accent); }
.tab span { margin-left:6px; font-size:12px; background:var(--sunk); border-radius:999px; padding:1px 7px; }
button:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
.view { display:flex; flex-direction:column; gap:12px; min-width:0; } .view > h2:first-child { margin-top:4px; }
.board { background:var(--surface); border:1px solid var(--line); border-radius:10px; padding:16px; display:flex; flex-direction:column; gap:14px; }
.wiring { display:grid; grid-template-columns:minmax(0,1fr) auto minmax(0,1fr); align-items:stretch; column-gap:6px; }
.wiring.noin { grid-template-columns:auto minmax(0,1fr); }
.side { display:flex; flex-direction:column; justify-content:center; gap:10px; min-width:0; }
.lane { display:flex; align-items:center; gap:6px; min-height:64px; }
.lane code { font:600 12px var(--mono); color:var(--muted); white-space:nowrap; }
.wire { flex:1; min-width:14px; height:3px; border-radius:2px; background:var(--line); transition:background .08s; }
.wire.hot { background:var(--accent); box-shadow:0 0 6px var(--accent); }
.chip { align-self:stretch; min-width:92px; max-width:150px; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:2px; text-align:center; padding:14px 10px; background:var(--fg); color:var(--bg); border-radius:8px; }
.chip b { font:600 13px var(--mono); overflow-wrap:anywhere; } .chip small { font-size:11px; opacity:.75; }
.part { display:flex; flex-direction:column; align-items:center; gap:2px; min-width:54px; }
.part small { color:var(--muted); font-size:12px; white-space:nowrap; }
#seek { flex:1; min-width:60px; accent-color:var(--accent); }
.bulb { width:34px; height:34px; border-radius:50%; background:var(--accent); opacity:.12; }
.console { margin:0; min-height:7.2em; padding:10px 12px; background:var(--sunk); border:1px solid var(--line); border-radius:8px; font:13px/1.25 var(--mono); overflow-x:auto; white-space:pre; }
.console.out { min-height:0; }
.bar { display:flex; align-items:center; justify-content:space-between; gap:12px; }
#playpause { font:inherit; font-size:14px; font-weight:600; color:var(--fg); background:var(--sunk); border:1px solid var(--line); border-radius:8px; padding:6px 14px; cursor:pointer; min-height:40px; }
.scope { cursor:pointer; position:relative; background:var(--surface); border:1px solid var(--line); border-radius:10px; padding:12px 14px; }
.scope svg { display:block; width:100%; max-width:600px; height:auto; }
#playhead { position:absolute; top:12px; bottom:40px; width:2px; background:var(--bad); left:0; pointer-events:none; }
.req { background:var(--surface); border:1px solid var(--line); border-radius:10px; padding:12px 14px; display:flex; flex-direction:column; gap:6px; }
.req header { display:flex; align-items:baseline; gap:10px; }
.id { font:600 12px var(--mono); color:var(--muted); }
.from { font-size:14px; border-left:3px solid var(--accent); padding-left:10px; }
.pill { font-size:12px; font-weight:650; padding:2px 10px; border-radius:999px; white-space:nowrap; align-self:flex-start; }
.pill.ok { background:var(--ok-soft); color:var(--ok); } .pill.bad { background:var(--bad-soft); color:var(--bad); } .pill.todo { background:var(--todo-soft); color:var(--todo); }
.notes { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:3px; font:13px/1.4 var(--mono); }
.notes li::before { content:"·"; display:inline-block; width:1.3em; font-weight:700; }
.notes .ok::before { content:"✓"; color:var(--ok); } .notes .bad::before { content:"✗"; color:var(--bad); } .notes .bad { color:var(--bad); }
.checks { background:var(--surface); border:1px solid var(--line); border-radius:10px; padding:12px 14px; }
blockquote { margin:0; padding:10px 14px; border-left:4px solid var(--accent); background:var(--surface); border-radius:0 8px 8px 0; }
.answers { margin:8px 0 0; display:grid; grid-template-columns:minmax(0,1fr); gap:2px; font-size:14px; } .answers dt { color:var(--muted); } .answers dd { margin:0 0 6px; font-weight:600; }
.files { display:flex; gap:4px; overflow-x:auto; }
.file { font:600 13px var(--mono); color:var(--muted); background:var(--sunk); border:1px solid var(--line); border-bottom:0; border-radius:8px 8px 0 0; padding:7px 12px; cursor:pointer; white-space:nowrap; min-height:36px; }
.file.on { color:var(--fg); background:var(--surface); }
.code { margin:0; padding:12px 14px 14px 0; background:var(--surface); border:1px solid var(--line); border-radius:0 10px 10px 10px; font:13px/1.5 var(--mono); overflow-x:auto; tab-size:4; }
.code .ln { display:inline-block; width:3.4em; padding-right:1em; text-align:right; color:var(--muted); opacity:.6; user-select:none; }
.code i { font-style:normal; color:var(--muted); }
.log { list-style:none; margin:0; padding:0; background:var(--surface); border:1px solid var(--line); border-radius:10px; }
.log li { display:grid; grid-template-columns:3em 8.5em minmax(0,1fr) auto; gap:10px; align-items:baseline; padding:8px 14px; border-top:1px solid var(--line); font-size:14px; }
.log li:first-child { border-top:0; } .log li.bad b { color:var(--bad); } .log time { color:var(--muted); font-size:12px; white-space:nowrap; }
.empty { background:var(--surface); border:1px dashed var(--line); border-radius:10px; padding:26px 18px; text-align:center; display:flex; flex-direction:column; gap:4px; color:var(--muted); } .empty b { color:var(--fg); }
footer { color:var(--muted); font-size:13px; }
.part .nm { display:none; font:600 12px var(--mono); color:var(--fg); }
@media (max-width:560px) { .lane code { display:none; } .part .nm { display:block; } .chip { min-width:64px; max-width:104px; padding:10px 4px; } .chip b { font-size:11px; } .chip small { display:none; } .part { min-width:44px; } .side wokwi-potentiometer { zoom:.62; } .board { padding:12px; } }
@media (max-width:640px) { .log li { grid-template-columns:3em minmax(0,1fr); } .log li span:not(.id), .log time { grid-column:2; } .headline { font-size:21px; } }
</style>
<div class="wrap">
<div class="head"><h1>${esc(projectName)}</h1><div class="headline">${esc(headline)}</div><p class="muted">${esc(sub)}</p></div>
${rail}
<div class="tabs" role="tablist">${tab("bench", "Bench")}${tab("reqs", "Requirements", total ? String(total) : "")}${tab("code", "Code", files.length ? String(files.length) : "")}${tab("log", "Log", state.evidence.length ? String(state.evidence.length) : "")}</div>
<section class="view" data-view="bench"${first === "bench" ? "" : " hidden"}>${benchView}</section>
<section class="view" data-view="reqs"${first === "reqs" ? "" : " hidden"}>${reqView}</section>
<section class="view" data-view="code" hidden>${codeView}</section>
<section class="view" data-view="log" hidden>${logView}</section>
<footer>Written by Deployable from its record of builds and runs, ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC. "Passed" means the named run showed it, not that the firmware is proved correct.</footer>
</div>
${play ? `<script type="application/json" id="rundata">${JSON.stringify(play).replace(/</g, "\\u003c")}</script>
<script src="https://cdn.jsdelivr.net/npm/@wokwi/elements@1.9.2/dist/wokwi-elements.bundle.min.js"></script>` : ""}
<script>
(function () {
  function all(q) { return [].slice.call(document.querySelectorAll(q)); }
  all(".tab").forEach(function (t) { t.addEventListener("click", function () {
    all(".tab").forEach(function (x) { x.classList.toggle("on", x === t); });
    all(".view").forEach(function (v) { v.hidden = v.dataset.view !== t.dataset.view; });
  }); });
  all(".file").forEach(function (f) { f.addEventListener("click", function () {
    all(".file").forEach(function (x) { x.classList.toggle("on", x === f); });
    all(".code").forEach(function (c) { c.hidden = c.dataset.file !== f.dataset.file; });
  }); });
  var data = document.getElementById("rundata"); if (!data) return;
  var run = JSON.parse(data.textContent), total = run.seconds * 1000;
  var wires = {}; all(".wire").forEach(function (w) { wires[w.dataset.wire] = w; });
  var seek = document.getElementById("seek");
  var parts = all(".part"), con = document.getElementById("console"), clock = document.getElementById("clock"), btn = document.getElementById("playpause"), head = document.getElementById("playhead");
  var drawn = !!(window.customElements && customElements.get("wokwi-led"));
  parts.forEach(function (p) {
    if (!drawn) return;
    var kind = p.dataset.kind, el = document.createElement(kind === "led" ? "wokwi-led" : kind === "button" ? "wokwi-pushbutton" : "wokwi-potentiometer");
    if (kind === "led") el.setAttribute("color", p.dataset.colour);
    if (kind === "button") el.setAttribute("color", "green");
    if (kind === "dial") { el.setAttribute("min", "0"); el.setAttribute("max", "3300"); }
    if (kind !== "led") el.style.pointerEvents = "none";
    p.replaceChild(el, p.querySelector(".bulb")); p.el = el;
  });
  // Short runs play at their real speed; long ones are speeded up to last about 20 seconds.
  var speed = Math.max(1, total / 20000), t = 0, last = null, playing = !(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  function at(list, name, ms, start) { var v = start, i, e; for (i = 0; i < list.length; i++) { e = list[i]; if (e[0] === name && e[1] <= ms) v = e[2]; } return v; }
  function draw() {
    parts.forEach(function (p) {
      var n = p.dataset.name, kind = p.dataset.kind, v, val = p.querySelector(".val");
      if (kind === "led") {
        v = at(run.pins, n, t, at(run.pwm, n, t, 0));
        if (wires[n]) { wires[n].classList.toggle("hot", v > 0.02); wires[n].style.opacity = v > 0.02 ? String(0.35 + 0.65 * v) : "1"; }
        if (p.el) { p.el.value = v > 0.02; p.el.brightness = Math.max(0.05, v); }
        else { var b = p.querySelector(".bulb"); b.style.opacity = String(0.12 + 0.88 * v); b.style.boxShadow = v > 0.05 ? "0 0 " + Math.round(14 * v) + "px var(--accent)" : "none"; }
        val.textContent = v > 0 && v < 1 ? Math.round(100 * v) + " %" : v ? "on" : "off";
      } else if (kind === "button") {
        v = at(run.inputs, n, t, 0);
        if (wires[n]) wires[n].classList.toggle("hot", !!v);
        if (p.el) p.el.pressed = !!v; else p.querySelector(".bulb").style.opacity = v ? "1" : "0.12";
        val.textContent = v ? "pressed" : "released";
      } else {
        v = at(run.analog, n, t, 0);
        if (wires[n]) { wires[n].classList.toggle("hot", v > 0); wires[n].style.opacity = String(0.3 + 0.7 * v / 3300); }
        if (p.el) p.el.value = v; else p.querySelector(".bulb").style.opacity = String(0.12 + 0.88 * v / 3300);
        val.textContent = v + " mV";
      }
    });
    if (con) con.textContent = run.lines.filter(function (l) { return l[0] <= t; }).slice(-6).map(function (l) { return l[1]; }).join("\\n");
    // The timeline's plot starts 70 and ends 12 units from the edges of a drawing 420 wide.
    var svg = head && head.parentNode.querySelector("svg");
    if (svg) { var box = svg.getBoundingClientRect(), frame = head.parentNode.getBoundingClientRect(); head.style.left = (box.left - frame.left + box.width * (70 + 338 * (t / total)) / 420) + "px"; }
    if (seek && document.activeElement !== seek) seek.value = String(Math.round(1000 * t / total));
    clock.textContent = (t / 1000).toFixed(1) + " s of " + run.seconds + " s" + (speed > 1 ? ", played " + Math.round(speed) + "× faster" : "");
  }
  function frame(now) {
    if (playing) { if (last !== null) t = (t + (now - last) * speed) % total; last = now; draw(); } else last = null;
    requestAnimationFrame(frame);
  }
  // Dragging the bar, or clicking the timeline, moves to that moment and holds there.
  function hold(frac) { t = Math.max(0, Math.min(0.9999, frac)) * total; playing = false; btn.textContent = "Play"; draw(); }
  if (seek) seek.addEventListener("input", function () { hold(Number(seek.value) / 1000); });
  var scope = head && head.parentNode;
  if (scope) scope.addEventListener("click", function (e) { var svg = scope.querySelector("svg"), box = svg.getBoundingClientRect(); hold(((e.clientX - box.left) / box.width * 420 - 70) / 338); });
  btn.textContent = playing ? "Pause" : "Play";
  btn.addEventListener("click", function () { playing = !playing; btn.textContent = playing ? "Pause" : "Play"; });
  draw(); requestAnimationFrame(frame);
})();
</script>
`;
  const out = path.join(dir, CANVAS_DIR, "result.html");
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, html);
  return { path: out, summary };
}
