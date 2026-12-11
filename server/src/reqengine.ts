/**
 * The requirements engine: what is decided about a set of requirements without a model, before a person sees them.
 *
 * The model reads; the rules check what it stated. With its requirements a model states, as data, what the request
 * says: each statement quoted exactly (STATED lines), any figure in it as a number and a unit, and which statement
 * each requirement and each named value comes from. Nothing here reads meaning out of a sentence. The rules check
 * links and numbers only, so they give the same answer for every model, request and language:
 *   1. every quote is in the request, and the quotes together cover it;
 *   2. every statement that asks for something, and every answer, has a requirement;
 *   3. every figure of a statement reaches a named value unchanged (or as its reciprocal: a rate as its period);
 *   4. every value name a requirement uses is declared.
 * Whether a requirement says what its source says is a question of meaning, and stays with the model's second look.
 * A finding marked `rewrite` sends the list back to the model once; what is left is shown to the person.
 */
/** A named value of the project, as far as these rules read it. */
export interface RuleValue { name: string; value: string; unit?: string; from?: string }
type NamedValue = RuleValue;

/** One thing the request states, as the model listed it. */
export interface Stated {
  /** 1 for S1. */
  n: number;
  /** The words of the request, copied. */
  quote: string;
  /** A figure the words give, as data. */
  figure?: { value: number; unit: string };
  /** Not something to build: which board, a greeting. Needs no requirement. */
  context?: boolean;
}

export interface EngineFinding {
  /** What it is about: R3, S1, A2, a value name. Empty when it is about the whole list. */
  refs: string[];
  problem: string;
  fix?: string;
  kind: "not-listed" | "not-in-request" | "not-covered" | "no-requirement" | "figure-lost" | "figure-changed" | "unknown-name";
  /** Wrong enough that the requirements are written again before a person reads them. */
  rewrite: boolean;
}

// ── Reading the model's data lines ──────────────────────────────────────────────────────────────────────────────

/** `STATED: S1 | "words of the request" | 2 per second` (or `-`, or `context`). */
export function parseStated(text: string): Stated[] {
  const out: Stated[] = [];
  for (const line of text.split("\n")) {
    const m = /^\s*(?:[-*]\s*)?STATED:\s*S\s?(\d{1,2})\s*\|\s*(.+)$/i.exec(line);
    if (!m) continue;
    const [rawQuote, rawFigure = ""] = m[2]!.split("|").map((p) => p.trim());
    const quote = (rawQuote ?? "").replace(/^["“«']+|["”»']+$/g, "").trim();
    const n = Number(m[1]);
    if (!quote || out.some((s) => s.n === n)) continue;
    const figure = readFigure(rawFigure);
    out.push({ n, quote: quote.slice(0, 400), ...(figure ? { figure } : {}), ...(/^context\b/i.test(rawFigure) ? { context: true } : {}) });
  }
  return out.slice(0, 30);
}

/** A figure field: a number, then its unit. Data the model wrote for this purpose, not a sentence. */
export function readFigure(field: string): { value: number; unit: string } | undefined {
  // A note the model adds after the figure ("1 per second (period 1000 ms)", "10 Hz, the toggle rate") is not its unit.
  const m = /^\s*(-?\d+(?:[.,]\d+)?)\s*(.{0,40}?)\s*$/.exec(field.replace(/\s*(?:[(;]|,\s).*$/, ""));
  if (!m) return undefined;
  return { value: Number(m[1]!.replace(",", ".")), unit: m[2]!.trim() };
}

/** The S-numbers and A-numbers a source field names: `S1, A2`. */
export function refsOf(from: string | undefined): { s: number[]; a: number[] } {
  const s: number[] = [];
  const a: number[] = [];
  for (const m of (from ?? "").replace(/["“«][^"“”«»]*["”»]/g, " ").matchAll(/\b([SA])\s?(\d{1,2})\b/g)) (m[1] === "S" ? s : a).push(Number(m[2]));
  return { s, a };
}

// ── Units: a table, so that a rate and its period are known to be one figure ─────────────────────────────────────

const TIME: Record<string, number> = { ns: 1e-9, us: 1e-6, "µs": 1e-6, ms: 1e-3, s: 1, sec: 1, second: 1, seconds: 1, min: 60, minute: 60, minutes: 60, h: 3600, hour: 3600, hours: 3600, millisecond: 1e-3, milliseconds: 1e-3, microsecond: 1e-6, microseconds: 1e-6 };
const RATE: Record<string, number> = { hz: 1, khz: 1e3, mhz: 1e6, "per second": 1, "/s": 1, "a second": 1, "per minute": 1 / 60, "/min": 1 / 60, "a minute": 1 / 60, "per hour": 1 / 3600, "an hour": 1 / 3600 };
const norm = (unit: string) => unit.trim().toLowerCase().replace(/\s+/g, " ");
/** A figure in seconds or in events per second, where its unit is one of time or rate. */
function physical(f: { value: number; unit: string }): { dim: "time" | "rate"; value: number } | undefined {
  const u = norm(f.unit);
  if (u in TIME) return { dim: "time", value: f.value * TIME[u]! };
  if (u in RATE) return { dim: "rate", value: f.value * RATE[u]! };
  // "times per second", "blinks per second": a count per unit of time.
  const per = /(?:^|\s)(per second|per minute|per hour|a second|a minute|an hour|\/s|\/min)$/.exec(u);
  return per ? { dim: "rate", value: f.value * RATE[per[1]!]! } : undefined;
}
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(Math.abs(a), Math.abs(b), 1e-12);

/** Whether a named value carries a stated figure: the same quantity, or its reciprocal (a rate as its period). */
export function carries(value: { value: number; unit: string }, figure: { value: number; unit: string }): boolean {
  const a = physical(value);
  const b = physical(figure);
  if (a && b) return a.dim === b.dim ? near(a.value, b.value) : near(a.value * b.value, 1);
  return near(value.value, figure.value) && (norm(value.unit).replace(/s$/, "") === norm(figure.unit).replace(/s$/, "") || !norm(value.unit) || !norm(figure.unit));
}

// ── The request as tokens, so that "is in the request" and "covers the request" are comparisons, not reading ─────

const tokens = (text: string) => [...text.toLowerCase().matchAll(/[\p{L}\p{N}%]+/gu)].map((m) => m[0]);

/** Where the quote's words stand in the request's words, in order and together; -1 when they do not. */
function placeOf(quote: string[], request: string[]): number {
  if (!quote.length) return -1;
  for (let i = 0; i + quote.length <= request.length; i++) if (quote.every((w, j) => request[i + j] === w)) return i;
  return -1;
}

// ── The checks ──────────────────────────────────────────────────────────────────────────────────────────────────

export interface EngineInput {
  request: string;
  /** How many answers the person gave (A1…). */
  answers?: number;
  stated: Stated[];
  requirements: { title: string; statement: string; from?: string }[];
  /** Named values, each with the statement or answer it comes from where the model named one. */
  values?: (NamedValue & { from?: string })[];
}

const VALUE_NAME = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g;

export function checkRequirements(input: EngineInput): EngineFinding[] {
  const findings: EngineFinding[] = [];
  const values = input.values ?? [];
  const reqs = input.requirements.map((r, i) => ({ id: `R${i + 1}`, ...r, refs: refsOf(r.from) }));
  const usesSources = reqs.some((r) => r.from?.trim());
  // A list that names no sources and states nothing is one a person wrote, or an older one: it stands as written.
  if (!input.stated.length) {
    if (usesSources && reqs.length) findings.push({ refs: [], kind: "not-listed", rewrite: true, problem: "What the request states was not listed (no STATED lines), so the requirements cannot be held to it.", fix: "List every statement of the request as a STATED line, and name them as the sources." });
  } else {
    const request = tokens(input.request);
    const covered = new Array<boolean>(request.length).fill(false);
    const real = new Set<number>();
    // 1. Every quote is in the request.
    for (const s of input.stated) {
      const q = tokens(s.quote);
      const at = placeOf(q, request);
      if (at < 0) { findings.push({ refs: [`S${s.n}`], kind: "not-in-request", rewrite: true, problem: `S${s.n} quotes “${s.quote.slice(0, 120)}”, and those words are not in the request.`, fix: "Copy the words of the request exactly, or take the line out." }); continue; }
      real.add(s.n);
      for (let i = 0; i < q.length; i++) covered[at + i] = true;
    }
    // …and together they cover it: two or more words of the request in a row that no statement quotes.
    for (let i = 0; i < request.length; ) {
      if (covered[i]) { i++; continue; }
      let j = i;
      while (j < request.length && !covered[j]) j++;
      if (j - i >= 2) findings.push({ refs: [], kind: "not-covered", rewrite: true, problem: `No STATED line quotes this part of the request: “${request.slice(i, j).join(" ").slice(0, 160)}”.`, fix: "List it as a statement (or as context, if it asks for nothing to be built)." });
      i = j;
    }
    // 2. Every statement that asks for something has a requirement.
    for (const s of input.stated) {
      if (!real.has(s.n) || s.context) continue;
      if (reqs.length && !reqs.some((r) => r.refs.s.includes(s.n))) findings.push({ refs: [`S${s.n}`], kind: "no-requirement", rewrite: true, problem: `No requirement comes from S${s.n}, “${s.quote.slice(0, 120)}”.`, fix: `Write the requirement that states it, with from: S${s.n}.` });
    }
    // 3. Every figure of a statement reaches a named value.
    for (const s of input.stated) {
      if (!real.has(s.n) || !s.figure) continue;
      const from = values.filter((v) => refsOf(v.from).s.includes(s.n));
      const said = `${s.figure.value}${s.figure.unit ? ` ${s.figure.unit}` : ""}`;
      if (!from.length) { findings.push({ refs: [`S${s.n}`], kind: "figure-lost", rewrite: true, problem: `S${s.n} gives the figure ${said}, and no named value carries it.`, fix: `Declare it as a VALUE line ending with from: S${s.n}, and use that name in the requirement.` }); continue; }
      if (!from.some((v) => carries({ value: Number(v.value), unit: v.unit ?? "" }, s.figure!))) findings.push({ refs: [`S${s.n}`, ...from.map((v) => v.name)], kind: "figure-changed", rewrite: true, problem: `S${s.n} gives the figure ${said}, and the value that names it as its source is ${from.map((v) => `${v.name} = ${v.value}${v.unit ? ` ${v.unit}` : ""}`).join(", ")}, which is not that figure.`, fix: "Give the value the figure of the request (or its exact reciprocal, a rate as its period), and derive any other figure from it in a requirement." });
    }
  }
  // Every answer has a requirement.
  for (let a = 1; a <= (input.answers ?? 0); a++) {
    if (usesSources && reqs.length && !reqs.some((r) => r.refs.a.includes(a))) findings.push({ refs: [`A${a}`], kind: "no-requirement", rewrite: true, problem: `No requirement comes from the answer A${a}.`, fix: `Write the requirement that states what was answered, with from: A${a}.` });
  }
  // 4. Every value name a requirement uses is declared.
  const known = new Set(values.map((v) => v.name));
  const requestNames = new Set(input.request.match(VALUE_NAME) ?? []);
  if (values.length) for (const r of reqs) {
    const unknown = [...new Set((`${r.title} ${r.statement}`.match(VALUE_NAME) ?? []).filter((n) => !known.has(n) && !requestNames.has(n) && /_(?:MS|US|NS|S|HZ|KHZ|MHZ|MV|V|MA|PCT|PERCENT|PERMILLE|BAUD|BYTES|COUNT|LEVELS|STEPS)$/.test(n)))];
    if (unknown.length) findings.push({ refs: [r.id], kind: "unknown-name", rewrite: false, problem: `${r.id} uses ${unknown.join(", ")}, which ${unknown.length === 1 ? "is not a named value" : "are not named values"} of this project, so its figure is stated nowhere.`, fix: "Declare the value with its number and unit." });
  }
  return findings;
}

/** The findings as lines for the model that wrote the requirements. */
export function findingsForModel(findings: EngineFinding[]): string {
  return findings.map((f) => `- ${f.problem}${f.fix ? ` ${f.fix}` : ""}`).join("\n");
}

/** A source field with each statement followed by the words it quotes (S1 "…"), for provenance.ts and for a person. */
export function withQuotes(from: string, stated: Stated[], request: string): string {
  const req = tokens(request);
  return from.replace(/\bS\s?(\d{1,2})\b/g, (whole, n) => {
    const s = stated.find((x) => x.n === Number(n));
    return s && placeOf(tokens(s.quote), req) >= 0 ? `S${s.n} "${s.quote.replace(/["“”«»]/g, "'")}"` : `S${Number(n)}`;
  });
}
