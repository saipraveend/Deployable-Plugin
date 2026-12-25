import vm from "node:vm";

/**
 * Tests a regular expression against texts within a time limit. The pattern comes from a caller (a check's `line`, a
 * requirement's `expect`) and the texts from a program's output, so neither is trusted: a pattern such as (a+)+$ on a
 * long line of a's would otherwise hold the whole server for minutes. The match runs in its own context, which the
 * runtime stops when the time is up.
 *
 * Returns one result per text, "timeout" when the time ran out (never to be read as a match), or "invalid" when the
 * pattern is not a regular expression.
 */
export function boundedTest(source: string, flags: string, texts: string[], budgetMs = 2000): boolean[] | "timeout" | "invalid" {
  try {
    const out = vm.runInNewContext("const re = new RegExp(p, f); t.map((s) => { re.lastIndex = 0; return re.test(s); })", { p: source, f: flags, t: texts }, { timeout: budgetMs }) as unknown[];
    return Array.from(out, Boolean);
  } catch (e) {
    const err = e as { code?: string; name?: string };
    if (err.code === "ERR_SCRIPT_EXECUTION_TIMEOUT") return "timeout";
    if (err.name === "SyntaxError") return "invalid";
    throw e;
  }
}

/** Whether a pattern can be used at all: a regular expression of a sensible length. */
export const usablePattern = (source: unknown, maxLength = 300): source is string =>
  typeof source === "string" && source.length > 0 && source.length <= maxLength && boundedTest(source, "", [""], 200) !== "invalid";
