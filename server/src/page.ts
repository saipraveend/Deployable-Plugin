/**
 * The result page: one self-contained page for a project used through the connector. What was asked, each
 * requirement with where it comes from and what showed it, the pins of the board, and the timeline of the last
 * simulated run. It is written from the record alone; nothing on it is a model's judgement unless it says so.
 * An agent shows it to the person (in Claude as an artifact; anywhere else as a file opened in a browser).
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { CANVAS_DIR, STEP_NAME, canvasState, readRequest, type EvidenceLevel, type RequirementStatus } from "./canvas.js";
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

export async function writeResultPage(dir: string, projectName: string, checked: boolean): Promise<{ path: string; summary: string }> {
  const state = await canvasState(dir);
  const request = await readRequest(dir);
  const signals = await readSignals(dir);
  const ledger = new Map(state.evidence.map((e) => [e.id, e]));
  const onHardware = state.requirements.filter((r) => r.status === "verified" && r.level === "hardware").length;
  const passed = state.counts.verified;
  const total = state.requirements.length;
  const stated = request ? parseStated(request.stated.map((x) => (/^STATED\s*:/i.test(x) ? x : `STATED: ${x}`)).join("\n")) : [];
  /** A source as the person reads it: their own words, and their answers. */
  const source = (from: string): string => {
    if (!request) return from;
    const parts = withQuotes(from, stated, request.request).split(",").map((x) => x.trim()).filter(Boolean).map((part) => {
      const q = /^S\d+ "(.*)"$/.exec(part);
      if (q) return `your words "${q[1]}"`;
      const a = /^A(\d+)$/i.exec(part);
      const ans = a ? request.answers[Number(a[1]) - 1] : undefined;
      return ans ? `your answer "${ans.answer}"` : part;
    });
    return parts.join("; ");
  };
  const cards = state.requirements.map((r) => {
    const last = r.links.at(-1);
    const ev = last ? ledger.get(last.evidence) : undefined;
    const [word, cls] = STATUS[r.status];
    const how = !last || !ev ? "No run has shown this yet." : `Shown by ${ev.id} (${STEP_NAME[ev.kind]}), ${WHERE[ev.level]}. Decided by ${last.by === "check" ? "a rule" : last.by === "user" ? "a person" : "the agent's judgement"}.${last.note ? ` ${last.note}` : ""}`;
    return `<div class="card"><div class="row"><h3>${esc(r.id)} · ${esc(r.title)}</h3><span class="pill ${cls}">${word}</span></div><p>${esc(r.statement)}</p>${r.from ? `<p class="muted">From ${esc(source(r.from))}</p>` : `<p class="muted">No source in the request was given for this requirement.</p>`}<p class="muted">${esc(how)}</p></div>`;
  }).join("\n");
  const used = new Set([...(signals?.run.pins ?? []).map((x) => x.name), ...(signals?.run.inputs ?? []).filter((x) => x.ms > 0).map((x) => x.name)]);
  const shownPins = signals?.board?.pins.filter((x) => used.has(x.name)) ?? [];
  const pins = shownPins.length ? `<section><h2>Pins used</h2><div class="card">${shownPins.map((p) => `<div class="row"><span><b>${esc(p.name)}</b>${p.label ? ` · ${esc(p.label)}` : ""}</span><span class="muted">${esc(p.port)} pin ${p.pin}${p.activeLow ? ", active low" : ""}</span></div>`).join("")}</div><p class="muted">These are the pins of the simulated board. A real board has its own.</p></section>` : "";
  // The bench: the run played back on drawn parts. A lamp per output follows its level (or its PWM duty), a
  // button shows when it was pressed, a dial shows an analogue input's voltage, a line moves along the timeline
  // and the printed lines appear at their times. The data is the recorded run and nothing else. Where the page
  // can load Wokwi's open-source drawings of parts (the @wokwi/elements library), they are used; where it
  // cannot, plain lamps are. Wokwi's simulator takes no part: the run is Deployable's.
  const play = signals ? {
    seconds: signals.run.seconds,
    pins: signals.run.pins.map((e) => [e.name, e.ms, e.level]),
    pwm: (signals.run.pwm ?? []).map((e) => [e.name, e.ms, e.periodUs ? e.pulseUs / e.periodUs : 0]),
    inputs: signals.run.inputs.map((e) => [e.name, e.ms, e.level]),
    analog: (signals.run.analog ?? []).map((e) => [e.name, e.ms, e.mv]),
    lines: signals.run.lines.filter((l) => l.ms !== undefined).slice(0, 400).map((l) => [l.ms, l.text]),
  } : undefined;
  // A lamp's colour: the colour its board or the requirements name for it, else one of four in turn.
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
  const part = (kind: string, n: string, extra = "") => `<div class="part" data-kind="${kind}" data-name="${esc(n)}"${extra}><span class="bulb"></span><span class="name">${esc(n)}</span><span class="val"></span></div>`;
  const live = play && (outputs.length || play.lines.length) ? `<div class="card" id="live"><div class="bench">${outputs.map((n, i) => part("led", n, ` data-colour="${colourOf(n, i)}"`)).join("")}${buttons.map((n) => part("button", n)).join("")}${dials.map((n) => part("dial", n)).join("")}</div>${play.lines.length ? `<pre class="console" id="console" aria-live="off"></pre>` : ""}<div class="row"><button type="button" id="playpause">Pause</button><span class="muted" id="clock"></span></div></div>
<script type="application/json" id="rundata">${JSON.stringify(play).replace(/</g, "\\u003c")}</script>
<script src="https://cdn.jsdelivr.net/npm/@wokwi/elements@1.9.2/dist/wokwi-elements.bundle.min.js"></script>
<script>
(function () {
  var run = JSON.parse(document.getElementById("rundata").textContent), total = run.seconds * 1000;
  var parts = [].slice.call(document.querySelectorAll(".part")), con = document.getElementById("console"), clock = document.getElementById("clock"), btn = document.getElementById("playpause"), head = null;
  // Drawn parts where the library loaded; plain lamps where it did not.
  var drawn = !!(window.customElements && customElements.get("wokwi-led"));
  parts.forEach(function (p) {
    if (!drawn) return;
    var kind = p.dataset.kind, el = document.createElement(kind === "led" ? "wokwi-led" : kind === "button" ? "wokwi-pushbutton" : "wokwi-potentiometer");
    if (kind === "led") el.setAttribute("color", p.dataset.colour);
    if (kind === "button") el.setAttribute("color", "green");
    if (kind === "dial") { el.setAttribute("min", "0"); el.setAttribute("max", "3300"); el.style.pointerEvents = "none"; }
    if (kind === "button") el.style.pointerEvents = "none";
    p.replaceChild(el, p.querySelector(".bulb")); p.el = el;
  });
  // Short runs play at their real speed; long ones are speeded up to last about 20 seconds.
  var speed = Math.max(1, total / 20000), t = 0, last = null, playing = !(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  function at(list, name, ms, start) { var v = start, i, e; for (i = 0; i < list.length; i++) { e = list[i]; if (e[0] === name && e[1] <= ms) v = e[2]; } return v; }
  function draw() {
    parts.forEach(function (p) {
      var n = p.dataset.name, kind = p.dataset.kind, v;
      if (kind === "led") {
        v = at(run.pins, n, t, at(run.pwm, n, t, 0));
        if (p.el) { p.el.value = v > 0.02; p.el.brightness = Math.max(0.05, v); }
        else { var b = p.querySelector(".bulb"); b.style.opacity = String(0.12 + 0.88 * v); b.style.boxShadow = v > 0.05 ? "0 0 " + Math.round(14 * v) + "px var(--accent)" : "none"; }
        p.querySelector(".val").textContent = v > 0 && v < 1 ? Math.round(100 * v) + " %" : v ? "on" : "off";
      } else if (kind === "button") {
        v = at(run.inputs, n, t, 0);
        if (p.el) p.el.pressed = !!v; else p.querySelector(".bulb").style.opacity = v ? "1" : "0.12";
        p.querySelector(".val").textContent = v ? "pressed" : "released";
      } else {
        v = at(run.analog, n, t, 0);
        if (p.el) p.el.value = v; else p.querySelector(".bulb").style.opacity = String(0.12 + 0.88 * v / 3300);
        p.querySelector(".val").textContent = v + " mV";
      }
    });
    if (con) con.textContent = run.lines.filter(function (l) { return l[0] <= t; }).slice(-6).map(function (l) { return l[1]; }).join("\\n");
    head = head || document.getElementById("playhead");
    if (head) head.style.left = (100 * (70 + 338 * (t / total)) / 420) + "%";
    clock.textContent = (t / 1000).toFixed(1) + " s of " + run.seconds + " s" + (speed > 1 ? ", played " + Math.round(speed) + " times faster" : "");
  }
  function frame(now) {
    if (playing) { if (last !== null) t = (t + (now - last) * speed) % total; last = now; draw(); } else last = null;
    requestAnimationFrame(frame);
  }
  btn.textContent = playing ? "Pause" : "Play";
  btn.addEventListener("click", function () { playing = !playing; btn.textContent = playing ? "Pause" : "Play"; });
  draw(); requestAnimationFrame(frame);
})();
</script>` : "";
  // Where the work stands, in five steps.
  const builtFor = state.evidence.filter((e) => e.kind === "build" && e.ok && typeof e.detail.board === "string" && !/^native_/.test(String(e.detail.board))).at(-1);
  const steps: [string, boolean][] = [["Request recorded", Boolean(request)], ["Requirements checked", checked && total > 0], ["Run on pretend pins", Boolean(signals && ledger.get(signals.evidence)?.level === "simulated")], [builtFor ? `Built for ${String(builtFor.detail.board)}` : "Built for a real board", Boolean(builtFor)], ["Shown on real hardware", onHardware > 0]];
  const strip = `<div class="steps">${steps.map(([label, done]) => `<span class="step ${done ? "done" : ""}">${done ? "✓" : "○"} ${esc(label)}</span>`).join("")}</div>`;
  // The project's own files, as they were when the page was written.
  const sources: string[] = [];
  for (const rel of ["src/main.c", "prj.conf", "CMakeLists.txt", "app.overlay", "platformio.ini", "src/main.cpp"]) {
    try { const text = await readFile(path.join(dir, rel), "utf8"); sources.push(`<details${rel === "src/main.c" ? "" : ""}><summary>${esc(rel)}</summary><pre class="code">${esc(text.length > 20000 ? `${text.slice(0, 20000)}\n…` : text)}</pre></details>`); } catch { /* not in this project */ }
  }
  const code = sources.length ? `<section><h2>Code</h2>${sources.join("\n")}</section>` : "";
  const timeline = signals ? `<section><h2>The bench</h2>${live}<div class="card"><div style="position:relative">${live ? `<div id="playhead"></div>` : ""}${timelineSvg(signals.run)}</div></div>${signals.checks.length ? `<div class="card">${signals.checks.map((c) => `<div class="row"><span>${esc(c.text.replace(/^(PASS|FAIL) /, ""))}</span><span class="pill ${c.pass ? "ok" : "bad"}">${c.pass ? "Passed" : "Failed"}</span></div>`).join("")}</div>` : ""}<p class="muted">${ledger.get(signals.evidence)?.kind === "measure" ? `Run ${esc(signals.evidence)}: ${esc(ledger.get(signals.evidence)!.summary)}.` : `Run ${esc(signals.evidence)}: ${signals.run.seconds} s of simulated time with pretend pins. Times are exact to 1 ms. Nothing electrical is modelled.`}</p></section>` : "";
  const summary = `${passed} of ${total} requirements passed${total ? `; ${onHardware} shown on real hardware` : ""}.`;
  const html = `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="claude:viewport-fit-sides" content="cover">
<title>${esc(projectName)} workbench</title>
<style>
:root { --bg:#f4f7f8; --surface:#fff; --fg:#14212a; --muted:#4d5e69; --line:#d3dce1; --accent:#0a6c86; --ok:#17693f; --ok-soft:#dff2e7; --bad:#9b2f25; --bad-soft:#f9e2df; --todo:#8a5000; --todo-soft:#fbecd0; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { --bg:#0f171c; --surface:#18232a; --fg:#e8eef2; --muted:#a6b6c0; --line:#2d3b44; --accent:#62c6df; --ok:#74d6a4; --ok-soft:#153a29; --bad:#f2a096; --bad-soft:#44201c; --todo:#f2bb66; --todo-soft:#40300f; color-scheme: dark } }
:root[data-theme="dark"] { --bg:#0f171c; --surface:#18232a; --fg:#e8eef2; --muted:#a6b6c0; --line:#2d3b44; --accent:#62c6df; --ok:#74d6a4; --ok-soft:#153a29; --bad:#f2a096; --bad-soft:#44201c; --todo:#f2bb66; --todo-soft:#40300f; color-scheme: dark }
body { margin:0; background:var(--bg); color:var(--fg); font:18px/1.6 system-ui, "Segoe UI", sans-serif; }
.wrap { max-width:720px; margin:0 auto; padding:28px max(18px, env(safe-area-inset-right, 0px)) 64px max(18px, env(safe-area-inset-left, 0px)); display:flex; flex-direction:column; gap:36px; }
section { display:flex; flex-direction:column; gap:12px; }
h1 { font-size:28px; line-height:1.2; margin:0; } h2 { font-size:22px; margin:0; } h3 { font-size:18px; margin:0; } p { margin:0; }
.muted { color:var(--muted); font-size:16px; }
.card { background:var(--surface); border:1px solid var(--line); border-radius:10px; padding:14px 16px; display:flex; flex-direction:column; gap:8px; min-width:0; }
.row { display:flex; justify-content:space-between; align-items:baseline; gap:12px; }
.pill { font-size:13px; font-weight:600; padding:1px 10px; border-radius:999px; white-space:nowrap; }
.pill.ok { background:var(--ok-soft); color:var(--ok); } .pill.bad { background:var(--bad-soft); color:var(--bad); } .pill.todo { background:var(--todo-soft); color:var(--todo); }
.big { font-size:22px; font-weight:600; }
.bench { display:flex; flex-wrap:wrap; gap:22px; align-items:flex-end; }
.part { display:flex; flex-direction:column; align-items:center; gap:4px; font-size:14px; color:var(--muted); min-width:56px; }
.part .name { color:var(--fg); font-weight:600; }
.bulb { width:34px; height:34px; border-radius:50%; background:var(--accent); opacity:.12; }
.steps { display:flex; flex-wrap:wrap; gap:8px; }
.step { font-size:14px; padding:3px 10px; border-radius:999px; border:1px solid var(--line); color:var(--muted); }
.step.done { background:var(--ok-soft); color:var(--ok); border-color:transparent; font-weight:600; }
details { background:var(--surface); border:1px solid var(--line); border-radius:10px; }
summary { cursor:pointer; padding:10px 14px; font-weight:600; }
.code { margin:0; padding:0 14px 14px; font:13px/1.45 ui-monospace, Menlo, monospace; overflow-x:auto; }
.console { margin:0; min-height:7.5em; padding:10px 12px; background:var(--bg); border:1px solid var(--line); border-radius:8px; font:14px/1.25 ui-monospace, Menlo, monospace; overflow-x:auto; }
#playhead { position:absolute; top:2%; bottom:14%; width:2px; background:var(--bad); left:0; pointer-events:none; }
button { font:inherit; font-size:15px; font-weight:600; color:var(--fg); background:var(--bg); border:1px solid var(--line); border-radius:8px; padding:6px 14px; cursor:pointer; min-height:40px; }
blockquote { margin:0; padding:10px 14px; border-left:4px solid var(--accent); background:var(--surface); border-radius:0 8px 8px 0; }
</style>
<div class="wrap">
<section><h1>${esc(projectName)}</h1><p class="big">${esc(summary)}</p>${strip}</section>
${timeline}
<section><h2>What was asked</h2>${request ? `<blockquote>${esc(request.request)}</blockquote>${request.answers.map((a, i) => `<p class="muted">A${i + 1}. ${esc(a.question)} <b>${esc(a.answer)}</b></p>`).join("")}` : `<p class="muted">No request was recorded for this project.</p>`}</section>
<section><h2>Requirements</h2>${cards || `<p class="muted">No requirements were recorded.</p>`}</section>
${pins}
${code}
<section><p class="muted">Written by Deployable from its record of builds and runs, ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC. "Passed" means the named run showed it; it does not mean the firmware is proved correct.</p></section>
</div>
`;
  const out = path.join(dir, CANVAS_DIR, "result.html");
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, html);
  return { path: out, summary };
}
