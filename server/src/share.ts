import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { STEP_NAME, canvasState, type CanvasState, type EvidenceLevel } from "./canvas.js";
import { cleanOutput } from "./clean.js";
import { tidyPaths } from "./page.js";
import { readRegular, writeWhole } from "./safefs.js";

/**
 * Shared result pages. A share is a snapshot: a self-contained HTML page of a project's
 * requirements and evidence as they stood when it was made, written by the bench that
 * ran the checks and served from it at /r/<id>. It never changes afterwards.
 */

const SHARE_DIR = "_shared";
const ID = /^[A-Za-z0-9_-]{22}$/;

// What a run printed and what a repository's files say end up on this page, and it is made to be passed on: escape
// sequences and characters that hide or reorder text are taken out before the text is escaped for HTML.
const esc = (s: unknown) => cleanOutput(String(s ?? "")).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const WHERE: Record<EvidenceLevel, string> = { host: "on the build machine", simulated: "on an emulated chip", traced: "on a traced run of the image", hardware: "on hardware" };
const STATUS: Record<string, { word: string; tone: string }> = {
  verified: { word: "passed", tone: "ok" },
  failing: { word: "failed", tone: "bad" },
  inconclusive: { word: "inconclusive", tone: "warn" },
  stale: { word: "out of date", tone: "warn" },
  open: { word: "not checked", tone: "idle" },
};

/** `dir`, where given, is the project's folder: it and the home folder are written "." and "~", so the page names no account. */
export function renderSharePage(title: string, state: CanvasState, madeAt: Date, dir = ""): string {
  const show = (s: unknown) => esc(tidyPaths(String(s ?? ""), dir));
  // Only a record made on this computer stands behind a result; the others are listed and marked.
  const ledger = new Map(state.evidence.filter((e) => !e.foreign).map((e) => [e.id, e]));
  const apart = state.evidence.filter((e) => e.foreign).length;
  const total = state.requirements.length;
  const cards = state.requirements
    .map((r) => {
      const st = STATUS[r.status] ?? STATUS.open!;
      const last = r.decided ?? r.links.at(-1);
      const ev = last ? ledger.get(last.evidence) : undefined;
      const where = r.status === "verified" && r.level ? ` ${WHERE[r.level]}` : "";
      const how = last
        ? `${last.verdict === "pass" ? "Passed" : last.verdict === "inconclusive" ? "Could not be decided" : "Failed"} on ${esc(last.evidence)}${ev ? ` (${STEP_NAME[ev.kind]}, ${WHERE[ev.level]})` : ""}, decided by ${last.by === "check" ? "an automatic check of the output" : last.by === "agent" ? "the AI's judgement" : "a person's judgement"}.`
        : "No evidence linked.";
      return `<article class="card ${st.tone}"><header><span class="id">${esc(r.id)}</span><h3>${show(r.title)}</h3><span class="chip ${st.tone}">${st.word}${where}</span></header>${r.statement ? `<p>${show(r.statement)}</p>` : ""}<p class="meta">${r.expect ? `Output must match <code>${show(r.expect)}</code>. ` : ""}${how}</p></article>`;
    })
    .join("\n");
  const rows = state.evidence
    .map((e) => `<tr><td>${esc(e.id)}</td><td>${esc(STEP_NAME[e.kind] ?? e.kind)}</td><td>${esc(WHERE[e.level] ?? "")}</td>${e.foreign ? `<td>from another computer, not counted</td>` : `<td class="${e.ok ? "ok" : "bad"}">${e.ok ? "passed" : "failed"}</td>`}<td>${e.fingerprint === state.fingerprint ? "yes" : "no"}</td><td>${show(e.summary)}</td><td>${show(e.detail?.tools ?? "")}</td></tr>`)
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)} · test results · Deployable</title>
<style>
:root{--bg:#fff;--surface:#f6f8fb;--line:#e2e7ee;--fg:#0f1a2b;--muted:#55627a;--ok:#0b7a55;--bad:#c5303f;--warn:#c8470e;--accent:#1d4ed8}
@media (prefers-color-scheme:dark){:root{--bg:#0d1117;--surface:#141a22;--line:#232b37;--fg:#e7ebf1;--muted:#9aa5b5;--ok:#34d399;--bad:#f57c88;--warn:#ff8a4c;--accent:#7aa5ff;color-scheme:dark}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:860px;margin:0 auto;padding:40px 20px 64px}
.brand{font-weight:600;color:var(--muted);font-size:13px;letter-spacing:.02em}
h1{font-size:28px;line-height:1.15;margin:10px 0 6px;letter-spacing:-.02em;overflow-wrap:anywhere}
h2{font-size:13px;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);margin:36px 0 12px}
.sub{color:var(--muted);margin:0}
.score{margin:22px 0 0;padding:16px 18px;border:1px solid var(--line);border-radius:14px;background:var(--surface)}
.score strong{font-size:22px}
.card{border:1px solid var(--line);border-left-width:4px;border-radius:12px;padding:12px 16px;margin-bottom:10px;background:var(--surface)}
.card.ok{border-left-color:var(--ok)}.card.bad{border-left-color:var(--bad)}.card.warn{border-left-color:var(--warn)}
.card header{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 10px}.card h3{flex:1;min-width:0;margin:0;font-size:16px;overflow-wrap:anywhere}
.id{font:12px ui-monospace,Menlo,Consolas,monospace;color:var(--muted)}
.chip{font-size:12px;border:1px solid var(--line);border-radius:999px;padding:1px 9px;white-space:nowrap;color:var(--muted)}
.chip.ok,td.ok{color:var(--ok)}.chip.ok{border-color:var(--ok)}.chip.bad,td.bad{color:var(--bad)}.chip.bad{border-color:var(--bad)}.chip.warn{color:var(--warn);border-color:var(--warn)}
.card p{margin:6px 0 0;overflow-wrap:anywhere}h1,.card h3,.card p,td,code{unicode-bidi:isolate}.meta{color:var(--muted);font-size:13px}
code{font:12.5px ui-monospace,Menlo,Consolas,monospace;background:var(--bg);border:1px solid var(--line);border-radius:4px;padding:0 4px}
.wrap{overflow-x:auto;border:1px solid var(--line);border-radius:12px}table{border-collapse:collapse;width:100%;font-size:13px}
th,td{text-align:left;padding:8px 12px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--muted);font-weight:600;white-space:nowrap}tr:last-child td{border-bottom:0}
.limits{color:var(--muted);font-size:13.5px}.limits li{margin:4px 0}
footer{margin-top:40px;padding-top:16px;border-top:1px solid var(--line);color:var(--muted);font-size:13px}a{color:var(--accent)}
</style>
</head>
<body>
<main>
<div class="brand">Deployable · test results</div>
<h1>${esc(title)}</h1>
<p class="sub">Snapshot taken ${esc(madeAt.toISOString().replace("T", " ").slice(0, 16))} UTC · source fingerprint <code>${esc(state.fingerprint)}</code></p>
<div class="score"><strong>${state.counts.verified} of ${total}</strong> requirement${total === 1 ? "" : "s"} passed${state.counts.failing ? ` · ${state.counts.failing} failed` : ""}${state.counts.inconclusive ? ` · ${state.counts.inconclusive} inconclusive` : ""}${state.counts.stale ? ` · ${state.counts.stale} out of date` : ""}${state.counts.open ? ` · ${state.counts.open} not checked` : ""}</div>
<h2>Requirements</h2>
${cards || '<p class="sub">No requirements were recorded.</p>'}
<h2>What was run</h2>
${apart ? `<p class="sub">${apart} record${apart === 1 ? "" : "s"} in this folder ${apart === 1 ? "was" : "were"} not made on this computer and ${apart === 1 ? "is" : "are"} not counted.</p>` : ""}
${rows ? `<div class="wrap"><table><thead><tr><th>ID</th><th>Step</th><th>Where</th><th>Result</th><th>Current code</th><th>Summary</th><th>Tools</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="sub">Nothing was run.</p>'}
<h2>How to read this</h2>
<ul class="limits">
<li><b>Passed</b> means the stated check passed on exactly the code identified by the fingerprint above. It is not a claim that the firmware is correct in general.</li>
<li><b>On the build machine</b>: compiled or analysed. This says nothing about how the device behaves.</li>
<li><b>On an emulated chip</b>: the firmware was executed on software that imitates the microcontroller, and its output was read. Real hardware, electrical behaviour and exact timing were not tested.</li>
<li><b>On hardware</b>: flashed to, or read from, a real board.</li>
<li>This page is a snapshot written by the machine that ran the checks. It does not change if the project changes later.</li>
</ul>
<footer>Made with <a href="https://deployable.tech">Deployable</a>.</footer>
</main>
</body>
</html>
`;
}

export async function createShare(workspaceRoot: string, projectDir: string, title: string): Promise<string> {
  const id = randomBytes(16).toString("base64url");
  const dir = path.join(workspaceRoot, SHARE_DIR);
  await mkdir(dir, { recursive: true });
  await writeWhole(path.join(dir, `${id}.html`), renderSharePage(title.trim().slice(0, 120) || "Untitled project", await canvasState(projectDir), new Date(), projectDir));
  return id;
}

export async function readShare(workspaceRoot: string, id: string): Promise<string | undefined> {
  if (!ID.test(id)) return undefined;
  // A regular file only: a link left where a share would be is never read through.
  return readRegular(path.join(workspaceRoot, SHARE_DIR, `${id}.html`)).catch(() => undefined);
}
