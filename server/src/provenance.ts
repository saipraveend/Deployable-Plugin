/**
 * Where a requirement comes from. The request is the only source of what the device does; an answer the person gave
 * to a question is part of it. A requirement therefore names its source: words of the request, or an answer. One
 * that names only a detail somebody settled, or nothing, is not a requirement: it is set aside, shown to the person,
 * and built only if they make it one. This is decided here, from data, not left to the wording of a prompt.
 */
import { refsIn, tokensOf } from "./reqengine.js";

/** Words that say nothing about what a sentence is about. A quote made only of these points at nothing. */
const SMALL = new Set(["a", "an", "the", "to", "of", "and", "or", "on", "in", "at", "it", "is", "be", "my", "me", "i", "with", "for", "by", "as", "that", "this", "then"]);

/** The words of a text as the statement rules read them, so that a quote they place is one read here as words of the request. */
const wordsOf = tokensOf;

/**
 * Whether quoted words are words of the request. Copied exactly they always are; a quote that changes a small
 * word ("twice per second" for "twice a second") still is, while one that shares nothing with the request but an
 * article is not.
 */
export function saysWordsOf(quote: string, request: string): boolean {
  const q = wordsOf(quote);
  const telling = q.filter((w) => !SMALL.has(w));
  if (!telling.length) return false;
  const req = wordsOf(request);
  if (` ${req.join(" ")} `.includes(` ${q.join(" ")} `)) return true;
  const have = new Set(req);
  return telling.filter((w) => have.has(w)).length / telling.length >= 0.6;
}

/** What a requirement's source field names. */
export interface Source {
  /** Words quoted from the request that are in it. */
  quotes: string[];
  /** Answers named (A2 -> 2) that exist. */
  answers: number[];
  /** Details named (D1 -> 1). */
  details: number[];
}

/** Reads a source field: `"words of the request", A2` or `D1` or `own`. */
export function readSource(from: string, request: string, answers: number): Source {
  const out: Source = { quotes: [], answers: [], details: [] };
  // A statement quoted whole is as long as the request makes it: no length is cut off here.
  const quoted = /["“”«»]([^"“”«»]+)["“”«»]/g;
  for (const m of from.matchAll(quoted)) if (saysWordsOf(m[1]!, request)) out.quotes.push(m[1]!.trim());
  const rest = from.replace(quoted, " ");
  // A2, a2, A1-A3; a lower-case letter only with its digit right after it ("a 2 Hz blink" names no answer).
  for (const r of refsIn(rest)) for (const n of r.ns) {
    if (r.letter === "A") { if (n >= 1 && n <= answers) out.answers.push(n); } else if (r.letter === "D") out.details.push(n);
  }
  // Words of the request given without quotation marks.
  if (!out.quotes.length && !/["“”«»]/.test(from)) {
    const plain = rest.replace(/(?<![\p{L}\p{N}])(?:[AD]\s?\d{1,3}|[ad]\d{1,3}|request|answer|detail|own|none|and)(?![\p{L}\p{N}])/giu, " ").replace(/[,;:]/g, " ").trim();
    if (plain && saysWordsOf(plain, request)) out.quotes.push(plain);
  }
  return out;
}

/** Whether a source is something the person asked for: words of the request, or an answer. */
export const asked = (s: Source) => s.quotes.length > 0 || s.answers.length > 0;

/**
 * The requirements that come from the request or an answer, in their order, and the ones set aside. Where no line
 * names a source at all (a reply in the older form, a plan a person wrote), or none would be left, nothing is set
 * aside: the list stands as written.
 */
export function keepAsked<T extends { from?: string }>(requirements: T[], request: string, answers: number): { kept: T[]; leftOut: T[] } {
  if (!requirements.some((r) => r.from?.trim())) return { kept: requirements, leftOut: [] };
  const kept: T[] = [];
  const leftOut: T[] = [];
  for (const r of requirements) (r.from?.trim() && asked(readSource(r.from, request, answers)) ? kept : leftOut).push(r);
  return kept.length ? { kept, leftOut } : { kept: requirements, leftOut: [] };
}

/** A source as a person reads it: “twice a second” in your request; your answer to Q2. */
export function sourceForPerson(from: string | undefined, request: string, answers: number): string {
  if (!from?.trim()) return "";
  const s = readSource(from, request, answers);
  const parts = [...(s.quotes.length ? [`your request: ${s.quotes.map((q) => `“${q}”`).join(", ")}`] : []), ...[...new Set(s.answers)].map((n) => `your answer to Q${n}`)];
  return parts.join("; ");
}
