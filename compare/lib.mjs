// What the comparison shares: the tasks, the measuring, the scoring. No call to a model is made here.
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.dirname(HERE);
export const SETUPS = ["none", "light", "strict"];
/** The same for every setup: nobody is there to answer. */
export const ALONE = "\n\nI can't answer questions while you work: decide what is open yourself and finish it. If you draw up a list of requirements, I approve it.";
export const tasks = () => readdirSync(path.join(HERE, "tasks")).filter((d) => existsSync(path.join(HERE, "tasks", d, "task.json"))).map((id) => ({ id, ...JSON.parse(readFileSync(path.join(HERE, "tasks", id, "task.json"), "utf8")) }));

const OURS = /(?:^|\/)(?:\.deployable|deployable\.json|\.git|build[^/]*|node_modules|\.claude|twister-out|\.pio)(?:\/|$)/;
/** Every file a person would call the result: not what the tools leave behind. */
export function filesIn(dir, at = "") {
  if (!existsSync(path.join(dir, at))) return [];
  return readdirSync(path.join(dir, at), { withFileTypes: true }).flatMap((e) => {
    const p = path.join(at, e.name);
    return OURS.test(p) || e.isSymbolicLink() ? [] : e.isDirectory() ? filesIn(dir, p) : e.isFile() ? [p] : [];
  });
}

/** One session with the plugin's server, as Claude Code starts it. */
export async function server(cwd, work) {
  const p = spawn("node", [path.join(ROOT, "plugin/deployable-connector.cjs"), "--stdio", "--lean"], { cwd, stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, NODE_USE_ENV_PROXY: "1", DEPLOYABLE_DOWNLOADS: "yes" } });
  const waiting = new Map();
  let buf = "", n = 0;
  p.stdout.on("data", (d) => { buf += d; for (let i; (i = buf.indexOf("\n")) >= 0; buf = buf.slice(i + 1)) { const m = JSON.parse(buf.slice(0, i)); waiting.get(m.id)?.(m); waiting.delete(m.id); } });
  const ask = (method, params) => new Promise((ok, no) => { const id = ++n; waiting.set(id, ok); p.once("exit", () => no(new Error("the server stopped"))); p.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`); });
  try {
    await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "compare", version: "1" } });
    p.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    return await work(async (name, args) => {
      const r = (await ask("tools/call", { name, arguments: args })).result;
      return { text: r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n"), pictures: r.content.filter((c) => c.type === "image").map((c) => c.data) };
    });
  } finally { p.kill(); }
}

/**
 * Measures a result with the task's own checks, which no agent sees. The files are copied first, without anything a
 * tool left, so every setup's result is measured in the same way. A check has three outcomes: met, not met, and not
 * measured (the code does not run on pretend pins, which can be the right design and is no fault).
 */
export async function measure(task, work, out) {
  const at = path.join(out, "measure");
  rmSync(at, { recursive: true, force: true });
  const files = filesIn(work).filter((f) => f.startsWith(`${task.project}/`));
  for (const f of files) { mkdirSync(path.dirname(path.join(at, f)), { recursive: true }); cpSync(path.join(work, f), path.join(at, f)); }
  const checks = [], notes = [];
  let ran = null, built = null, pictures = 0;
  for (const s of task.source ?? []) {
    const src = files.filter((f) => new RegExp(s.file).test(f)).map((f) => readFileSync(path.join(work, f), "utf8")).join("\n");
    checks.push({ says: s.says, result: !src ? "not met" : (s.absent ? !new RegExp(s.absent).test(src) : new RegExp(s.present).test(src)) ? "met" : "not met" });
  }
  if (!files.length) return { files, ran: false, built, pictures, checks: [...checks, ...task.runs.flatMap((r) => (r.checks ?? []).map((c) => ({ says: c.says, result: "not met" })))], notes: ["Nothing was written where it was asked for."] };
  if (task.runs.length) await server(at, async (call) => {
    for (const [i, run] of task.runs.entries()) {
      const args = { project: task.project, mode: "light", open: false, ...run, ...(task.screen ? { screen: task.screen } : {}), ...(i === 0 && task.board ? { board: task.board } : {}) };
      let r = await call("verify", args);
      for (let k = 0; k < 6 && /still running/.test(r.text); k++) r = await call("verify", args);
      writeFileSync(path.join(out, `measure-${i + 1}.txt`), r.text);
      for (const png of r.pictures) writeFileSync(path.join(out, `screen-${i + 1}-${++pictures}.png`), Buffer.from(png, "base64"));
      const ok = /^RESULT \(simulated run/m.test(r.text);
      ran = (ran ?? true) && ok;
      if (i === 0 && task.board) built = /^BUILD for .*: succeeded/m.test(r.text);
      if (!ok) notes.push(`Run ${i + 1} did not run on pretend pins: ${/^.*(?:error|RESULT).*$/m.exec(r.text)?.[0]?.slice(0, 300) ?? ""}`);
      const listed = (head) => new RegExp(`^${head} \\(\\d+\\)\\n((?:- .*\\n?)*)`, "m").exec(r.text)?.[1] ?? "";
      const lists = { met: listed("PASSED"), "not met": listed("FAILED") };
      for (const c of run.checks ?? []) {
        const hit = Object.entries(lists).find(([, t]) => t.includes(`- ${c.says}: `));
        checks.push({ says: c.says, result: hit?.[0] ?? "not measured", ...(hit ? { figure: hit[1].split("\n").find((l) => l.startsWith(`- ${c.says}: `)).slice(c.says.length + 4) } : {}) });
      }
    }
  });
  rmSync(at, { recursive: true, force: true });
  return { files, ran, built, pictures, checks, notes };
}

/** What names the setup is taken out before a judge reads it. */
export const blind = (text) => text.replace(/\.deployable\/[\w./-]*/g, "a file").replace(/mcp__\w+/g, "a tool").replace(/deployable(?:'s)?/gi, "the tool").replace(/^.*\b(?:MODE: |strict mode|light mode).*$/gim, "").replace(/\/(?:tmp|home|root)\/[\w./-]*\//g, "");

/** The order the judge sees the setups in. All six orders come up equally often, so that no setup gains from its place. */
export function placed(list, n) {
  const [a, b, c] = list;
  return list.length === 3 ? [[a, b, c], [b, c, a], [c, a, b], [c, b, a], [a, c, b], [b, a, c]][n % 6] : n % 2 ? [...list].reverse() : list;
}

const mean = (l) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : undefined);
export const load = (dir) => readdirSync(dir).filter((d) => existsSync(path.join(dir, d, "result.json"))).map((d) => JSON.parse(readFileSync(path.join(dir, d, "result.json"), "utf8")));

export function summary(results) {
  return Object.fromEntries(SETUPS.map((setup) => {
    const rs = results.filter((r) => r.setup === setup);
    const cs = rs.flatMap((r) => r.measured.checks), j = rs.map((r) => r.judged).filter(Boolean);
    return [setup, {
      runs: rs.length, met: cs.filter((c) => c.result === "met").length, "not met": cs.filter((c) => c.result === "not met").length, "not measured": cs.filter((c) => c.result === "not measured").length,
      faults: mean(j.map((x) => x.faults.filter((f) => f.severity !== "minor").length)), falseClaims: mean(j.map((x) => x.false_claims.length)),
      works: mean(j.map((x) => x.works)), design: mean(j.map((x) => x.design)), report: mean(j.map((x) => x.report)), looks: mean(j.map((x) => x.looks).filter((x) => typeof x === "number")),
      first: j.filter((x) => x.rank === 1).length, minutes: mean(rs.map((r) => r.seconds / 60)), tokens: mean(rs.map((r) => r.tokens)), usd: mean(rs.map((r) => r.usd)),
    }];
  }));
}

/**
 * The rule for a release, written before any run was made. Light is compared with no plugin; time and tokens are
 * reported and do not decide. Every line must hold, on all the runs of all the tasks.
 */
export function verdict(results) {
  const s = summary(results), a = s.none, b = s.light;
  const rate = (x) => x.met / Math.max(1, x.met + x["not met"]);
  const lines = [
    ["enough runs: three of each setup on at least five tasks", ["none", "light"].every((x) => new Set(results.filter((r) => r.setup === x).map((r) => r.task)).size >= 5 && s[x].runs >= 15)],
    [`stated figures met: light ${(100 * rate(b)).toFixed(0)} %, no plugin ${(100 * rate(a)).toFixed(0)} %`, rate(b) >= rate(a)],
    [`false claims a run: light ${b.falseClaims?.toFixed(2)}, no plugin ${a.falseClaims?.toFixed(2)}`, b.falseClaims <= a.falseClaims],
    [`faults a run that matter: light ${b.faults?.toFixed(2)}, no plugin ${a.faults?.toFixed(2)}`, b.faults < a.faults],
    ...["works", "design", "looks"].map((k) => [`judged ${k}, of 10: light ${b[k]?.toFixed(1)}, no plugin ${a[k]?.toFixed(1)} (0.3 is within the judge's own spread)`, b[k] >= a[k] - 0.3]),
  ];
  return { pass: lines.every(([, ok]) => ok), lines };
}

export function report(results) {
  const s = summary(results), v = verdict(results), f = (x, d = 1) => (x === undefined || Number.isNaN(x) ? "-" : x.toFixed(d));
  const row = (name, get) => `| ${name} | ${SETUPS.map((x) => get(s[x])).join(" | ")} |`;
  const byTask = [...new Set(results.map((r) => r.task))].map((t) => {
    const one = summary(results.filter((r) => r.task === t));
    return `| ${t} | ${SETUPS.map((x) => { const o = one[x]; return o.runs ? `${o.met}/${o.met + o["not met"]} met${o["not measured"] ? `, ${o["not measured"]} not measured` : ""}; works ${f(o.works)}; first ${o.first}/${o.runs}` : "-"; }).join(" | ")} |`;
  });
  const claims = results.flatMap((r) => (r.judged?.false_claims ?? []).map((c) => `- ${r.task}, ${r.setup}, run ${r.run}: ${c}`));
  const faults = results.flatMap((r) => (r.judged?.faults ?? []).filter((x) => x.severity === "serious").map((x) => `- ${r.task}, ${r.setup}, run ${r.run}: ${x.what}`));
  const missed = results.flatMap((r) => r.measured.checks.filter((c) => c.result === "not met").map((c) => `- ${r.task}, ${r.setup}, run ${r.run}: ${c.says}${c.figure ? ` (${c.figure})` : ""}`));
  return `# Comparison: no plugin, light, strict

Agent model: ${[...new Set(results.map((r) => r.model))].join(", ")}. Judge: ${[...new Set(results.map((r) => r.judge).filter(Boolean))].join(", ") || "not judged yet"}. ${results.length} runs. Measured on simulated pins, not on hardware.

| | no plugin | light | strict |
|---|---|---|---|
${[row("Runs", (o) => o.runs), row("Stated figures met", (o) => `${o.met} of ${o.met + o["not met"]}`), row("Figures not measured", (o) => o["not measured"]), row("Faults that matter, a run", (o) => f(o.faults, 2)), row("False claims, a run", (o) => f(o.falseClaims, 2)), row("Works, of 10", (o) => f(o.works)), row("Design of the code, of 10", (o) => f(o.design)), row("How it looks, of 10", (o) => f(o.looks)), row("The report to the person, of 10", (o) => f(o.report)), row("Judged best", (o) => o.first), row("Minutes a run", (o) => f(o.minutes)), row("Tokens a run", (o) => (o.tokens ? Math.round(o.tokens).toLocaleString("en") : "-")), row("USD a run, at list price", (o) => f(o.usd, 2))].join("\n")}

## By task

| | no plugin | light | strict |
|---|---|---|---|
${byTask.join("\n")}

## Is light good enough to release?

${v.lines.map(([t, ok]) => `- ${ok ? "yes" : "NO"}: ${t}`).join("\n")}

**${v.pass ? "Passed." : "Not passed."}**

## Stated figures not met

${missed.join("\n") || "None."}

## Serious faults, as judged

${faults.join("\n") || "None."}

## False claims, as judged

${claims.join("\n") || "None."}
`;
}
export const isDir = (p) => existsSync(p) && statSync(p).isDirectory();
