/**
 * What register values mean, from the vendor's own driver headers (ST's LL headers, BSD-3-Clause), evaluated with
 * the chip's CMSIS device header:
 * - the values of selection fields: DMAMUX DMAREQ_ID 5 is LL_DMAMUX_REQ_ADC1 ("DMAMUX ADC1 request"), DAC TSEL1 0 is
 *   LL_DAC_TRIG_SOFTWARE. Taken from the setter functions (MODIFY_REG of a field, with the values it accepts listed as
 *   "@arg @ref LL_..."), so no table is typed by hand;
 * - what setting or clearing a bit does: clearing PWR_CR5_R1MODE is LL_PWR_EnableRange1BoostMode, "Enable main
 *   regulator voltage range 1 boost mode".
 * Nothing here is specific to a chip or family: any LL header set and CMSIS header that follow ST's conventions work.
 */

import { cleanOutput } from "./clean.js";

/** A vendor's words from a header's comment, as they are shown: one line, of a bounded length, with nothing that draws nothing or moves the cursor. */
const words = (s: string, max: number): string => cleanOutput(s).replace(/\s+/g, " ").trim().slice(0, max);

export interface FieldValue {
  value: number; name: string; text: string;
  /** The instances the driver header's own notes say this value is available on, where it says "only" (DAC3; ADC1, ADC2). */
  only?: string[];
}
export interface VendorMeanings {
  /** By CMSIS field name (DAC_CR_TSEL1, DMAMUX_CxCR_DMAREQ_ID): the field's values (unshifted) and their names. */
  values: Map<string, FieldValue[]>;
  /** By CMSIS bit name (PWR_CR5_R1MODE): what setting it and clearing it do. */
  bits: Map<string, { set?: string; clear?: string }>;
  /** Every name the chip's own device header defines for this chip: what the compiler will accept. */
  names: Set<string>;
  /** Evaluates a CMSIS or LL name to its number. */
  evaluate(name: string): number | undefined;
  /** The field (its CMSIS mask name) a name belongs to, with its position and mask: RCC_CFGR_SW_PLL → RCC_CFGR_SW. */
  fieldOf(name: string): { base: string; pos: number; mask: number } | undefined;
  /** Waits the vendor's driver says the hardware needs, by the driver's own constants and words. */
  delays: VendorDelay[];
}

export interface VendorDelay {
  /** The driver's constant: LL_ADC_DELAY_CALIB_ENABLE_ADC_CYCLES. */
  name: string;
  /** The peripheral kind it belongs to, from the constant's name: ADC. */
  peripheral: string;
  value: number;
  /** From the constant's name: "us", "ms", or what it counts ("ADC cycles"). */
  unit: string;
  /** The driver's own description. */
  text: string;
}

/**
 * Waits a vendor's driver headers say the hardware needs: constants named <DRIVER>_<PERIPHERAL>_DELAY_<WHAT>_<UNIT>
 * with a plain number and a description. Code that skips one compiles and then hangs or reads garbage on the chip
 * (an analogue block enabled before its regulator settles, an enable written too soon after calibration), and no
 * register description says so.
 */
export function vendorDelays(headers: string[]): VendorDelay[] {
  const out: VendorDelay[] = [];
  for (const h of headers) {
    for (const m of h.matchAll(/^[ \t]*#[ \t]*define[ \t]+((?:LL|HAL)_([A-Z0-9]+)_DELAY_([A-Z0-9_]+))[ \t]+\(?[ \t]*(\d+)[uUlL]*[ \t]*\)?[ \t]*\/\*!?<?([\s\S]*?)\*\//gm)) {
      const unit = /_US$/.test(m[3]!) ? "us" : /_MS$/.test(m[3]!) ? "ms" : (/_([A-Z0-9]+_CYCLES)$/.exec(m[3]!)?.[1] ?? "").replace(/_/g, " ").replace(/CYCLES/, "cycles") || "";
      if (!unit) continue;
      const text = words(m[5]!.replace(/@ref\s+/g, ""), 160);
      if (!text || out.some((d) => d.name === m[1])) continue;
      out.push({ name: m[1]!, peripheral: m[2]!, value: Number(m[4]), unit, text: text.slice(0, 160) });
    }
  }
  return out;
}

/**
 * The waits the vendor's driver requires for the peripherals named (instances as the code or the SVD writes them:
 * ADC1, ADC12_COMMON), as data: the driver's constant, the peripheral kind, the number, its unit and the driver's
 * own description. The kind is the instance's name without its number and suffix, compared with the kind in the
 * constant's name. Empty where Deployable has no driver headers for the chip.
 */
export function waitsFor(vendor: Pick<VendorMeanings, "delays"> | undefined, instances: string[]): VendorDelay[] {
  const kinds = new Set(instances.map((p) => p.replace(/_.*$/, "").replace(/\d+$/, "").toUpperCase()));
  return (vendor?.delays ?? []).filter((d) => kinds.has(d.peripheral));
}

const IF_LEVELS = [["||"], ["&&"], ["|"], ["^"], ["&"], ["==", "!="], ["<", "<=", ">", ">="], ["<<", ">>"], ["+", "-"], ["*", "/", "%"]];

/**
 * The value of a #if condition, or undefined where it cannot be worked out: a name whose value is not known, or a
 * form not read here. Read as C reads it, with what is known deciding what is not: "0 && (X > 1)" is 0, and
 * "1 || X" is 1, whatever X is. No code is run: the condition is parsed, not evaluated as JavaScript.
 */
function ifValue(expr: string, value: (name: string) => number | undefined): number | undefined {
  const tokens: string[] = [];
  const lexer = /\s*(?:(0[xX][0-9A-Fa-f]+|\d+)[uUlL]*|([A-Za-z_]\w*|&&|\|\||==|!=|<=|>=|<<|>>|[-+*/%<>&|^!~()]))/y;
  let at = 0;
  for (let m: RegExpExecArray | null; (lexer.lastIndex = at, m = lexer.exec(expr)); at = lexer.lastIndex) {
    tokens.push(m[1] === undefined ? m[2]! : String(/^0[0-7]+$/.test(m[1]) ? parseInt(m[1], 8) : Number(m[1])));
  }
  if (expr.slice(at).trim() || !tokens.length) return undefined;
  let i = 0;
  const both = (a: number | undefined, b: number | undefined) => a !== undefined && b !== undefined;
  const unary = (): number | undefined => {
    const t = tokens[i++];
    if (t === undefined) throw new Error("ends early");
    if (t === "(") { const v = binary(0); if (tokens[i++] !== ")") throw new Error("no )"); return v; }
    if (t === "!" || t === "~" || t === "-" || t === "+") {
      const v = unary();
      return v === undefined ? undefined : t === "!" ? Number(!v) : t === "~" ? ~v >>> 0 : t === "-" ? -v : v;
    }
    if (/^\d/.test(t)) return Number(t);
    if (/^[A-Za-z_]/.test(t)) return value(t);
    throw new Error(`unexpected ${t}`);
  };
  const apply = (op: string, a: number | undefined, b: number | undefined): number | undefined => {
    if (op === "&&") return a === 0 || b === 0 ? 0 : both(a, b) ? 1 : undefined;
    if (op === "||") return (a !== undefined && a !== 0) || (b !== undefined && b !== 0) ? 1 : both(a, b) ? 0 : undefined;
    if (a === undefined || b === undefined) return undefined;
    switch (op) {
      case "|": return (a | b) >>> 0;
      case "^": return (a ^ b) >>> 0;
      case "&": return (a & b) >>> 0;
      case "==": return Number(a === b);
      case "!=": return Number(a !== b);
      case "<": return Number(a < b);
      case "<=": return Number(a <= b);
      case ">": return Number(a > b);
      case ">=": return Number(a >= b);
      case "<<": return (a << b) >>> 0;
      case ">>": return a >>> b;
      case "+": return a + b;
      case "-": return a - b;
      case "*": return a * b;
      case "/": return b ? Math.trunc(a / b) : undefined;
      default: return b ? a % b : undefined;
    }
  };
  const binary = (level: number): number | undefined => {
    if (level === IF_LEVELS.length) return unary();
    let a = binary(level + 1);
    while (i < tokens.length && IF_LEVELS[level]!.includes(tokens[i]!)) { const op = tokens[i++]!; a = apply(op, a, binary(level + 1)); }
    return a;
  };
  try {
    const v = binary(0);
    return i === tokens.length ? v : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The lines of a header that are compiled for this chip: #if, #ifdef, #ifndef, #elif, #else and #endif are followed,
 * with "defined" answered from the names known so far (the chip's own header first, then each #define met on the
 * way), and other names given the values those #defines give them (RTC_TAMP_NB 3U). ST's driver headers choose
 * between variants of a peripheral this way (a DAC whose trigger field has three bits or four), so reading every
 * branch would give one chip another chip's values. A condition that cannot be worked out (a name whose value is not
 * known here) keeps the lines of every branch it could choose: taking its first branch would drop the right one as
 * often as not. `values` collects the #defines met (name to expression), and may be shared from header to header.
 */
export function preprocess(text: string, known: Set<string>, values: Map<string, string> = new Map()): string {
  const out: string[] = [];
  // Per open #if: is this branch live, is a branch of it certainly the one compiled, was the enclosing code live.
  const stack: { live: boolean; taken: boolean; outer: boolean }[] = [];
  const live = () => stack.every((f) => f.live);
  // 1, 0, or undefined where it cannot be worked out.
  const truth = (expr: string): number | undefined => {
    const e = expr.replace(/\/\*.*?(?:\*\/|$)/g, " ").replace(/\/\/.*$/, "")
      .replace(/\bdefined\s*\(\s*(\w+)\s*\)|\bdefined\s+(\w+)/g, (_m, a: string, b: string) => (known.has(a ?? b) ? "1" : "0"));
    const evaluate = evaluator(values);
    const v = ifValue(e, (name) => (known.has(name) ? evaluate(name) : undefined));
    return v === undefined ? undefined : v ? 1 : 0;
  };
  for (const line of text.replace(/\\\r?\n/g, " ").split(/\r?\n/)) {
    const d = /^\s*#\s*(ifdef|ifndef|if|elif|else|endif)\b(.*)$/.exec(line);
    if (!d) {
      if (live()) {
        out.push(line);
        const def = /^\s*#\s*define\s+([A-Za-z_]\w*)(?![\w(])[ \t]*(.*)$/.exec(line) ?? /^\s*#\s*define\s+([A-Za-z_]\w*)/.exec(line);
        if (def) {
          known.add(def[1]!);
          // Object-like only; a function-like macro has no value of its own.
          if (def[2] !== undefined) values.set(def[1]!, def[2].replace(/\/\*.*?(?:\*\/|$)/g, " ").replace(/\/\/.*$/, "").trim());
          else values.delete(def[1]!);
        }
        const undef = /^\s*#\s*undef\s+([A-Za-z_]\w*)/.exec(line);
        if (undef) { known.delete(undef[1]!); values.delete(undef[1]!); }
      }
      continue;
    }
    const [, kind, rest] = d as unknown as [string, string, string];
    if (kind === "if" || kind === "ifdef" || kind === "ifndef") {
      const outer = live();
      const name = /^\s*(\w+)/.exec(rest)?.[1] ?? "";
      const v = kind === "if" ? truth(rest) : Number(kind === "ifdef" ? known.has(name) : !known.has(name));
      stack.push({ live: outer && v !== 0, taken: v === 1, outer });
    } else if (kind === "elif") {
      const f = stack[stack.length - 1];
      if (f) { const v = f.taken ? 0 : truth(rest); f.live = f.outer && v !== 0; f.taken ||= v === 1; }
    } else if (kind === "else") {
      const f = stack[stack.length - 1];
      if (f) { f.live = f.outer && !f.taken; f.taken = true; }
    } else stack.pop();
  }
  return out.join("\n");
}

/** Object-like #defines of a C header: name → expression, comments removed, continued lines joined. */
export function parseDefines(text: string): Map<string, string> {
  const out = new Map<string, string>();
  // Comments may run over several lines (the description after a value often does): they go first.
  const joined = text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\\\r?\n/g, " ");
  for (const m of joined.matchAll(/^[ \t]*#[ \t]*define[ \t]+([A-Za-z_]\w*)(?![\w(])[ \t]*(.*)$/gm)) {
    const expr = m[2]!.replace(/\/\/.*$/, "").trim();
    if (!out.has(m[1]!)) out.set(m[1]!, expr);
  }
  return out;
}

/** An evaluator for integer #define expressions (numbers, names, | & ^ ~ << >> + - * and parentheses), 32-bit unsigned. */
export function evaluator(defines: Map<string, string>): (name: string) => number | undefined {
  const memo = new Map<string, number | undefined>();
  const evalName = (name: string, depth: number): number | undefined => {
    if (memo.has(name)) return memo.get(name);
    const expr = defines.get(name);
    if (expr === undefined || depth > 12) return undefined;
    memo.set(name, undefined);
    const v = evalExpr(expr, depth + 1);
    memo.set(name, v);
    return v;
  };
  const evalExpr = (expr: string, depth: number): number | undefined => {
    // A header is a file fetched from someone else: its expressions are parsed and worked out here (ifValue), never
    // handed to the JavaScript engine to run. A name without a value makes the whole expression unknown. Only the
    // operators a register value is written with are read: | & ^ ~ << >> + - * and parentheses.
    const body = expr.replace(/\(\s*u?int\d+_t\s*\)/g, "");
    if (!body.trim() || body.length > 2000 || /&&|\|\||[=!/%<>]/.test(body.replace(/<<|>>/g, " "))) return undefined;
    let bad = false;
    try {
      const v = ifValue(body, (name) => { const n = evalName(name, depth); if (n === undefined) bad = true; return n; });
      return bad || v === undefined || !Number.isFinite(v) ? undefined : v >>> 0;
    } catch {
      return undefined;
    }
  };
  return (name) => evalName(name, 0);
}

interface LlFunction { name: string; brief: string; /** The values each parameter accepts ("@arg @ref" under its @param). */ params: Map<string, string[]>; body: string; doc: string }

/**
 * The instances a note of a driver header limits a value to, where the note says so in so many words:
 * "parameter only available on DAC1/2/4", "parameter available only on ADC instances: ADC1, ADC3", "Available only
 * on COMP instance: COMP2", "Parameter specific to OPAMP instances: OPAMP1, OPAMP3". Every name in the list must be
 * an instance of the peripheral the header is for (`kind`), so a note about devices, channels or anything else
 * limits nothing; so does a note that says "not available on all instances" without saying which.
 */
export function noteInstances(note: string, kind: string): string[] | undefined {
  const m = /\b(?:only\s+available|available\s+only|specific)\s+(?:on|to)\s+(?:the\s+)?(?:[A-Za-z]+\s+instances?\s*:?\s*)?([^.()\n\\]+)/i.exec(note);
  if (!m) return undefined;
  const out: string[] = [];
  for (const raw of m[1]!.split(/[,&/]|\band\b|\bor\b/)) {
    const t = raw.trim();
    if (!t) return undefined;
    const full = new RegExp(`^${kind}(\\d+)$`, "i").exec(t);
    // "DAC1/2/4": a bare number after a full name is another instance of the same peripheral.
    const n = full?.[1] ?? (out.length && /^\d+$/.test(t) ? t : undefined);
    if (!n) return undefined;
    out.push(`${kind.toUpperCase()}${n}`);
  }
  return out.length ? [...new Set(out)] : undefined;
}

/**
 * Which instances each value of a driver header is limited to, by the header's own notes. ST's headers mark a value
 * in the list of a function's accepted values ("@arg @ref LL_DAC_TRIG_EXT_TIM1_TRGO (1)") and explain the mark
 * below the list ("(1) On this STM32 series, parameter only available on DAC3."). Two values with the same number
 * are told apart this way and no other. A value the functions of the header limit differently is left out.
 */
export function valueInstances(headerText: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const disagree = new Set<string>();
  for (const f of llFunctions(headerText)) {
    const kind = /^LL_([A-Z]+)\d*_/.exec(f.name)?.[1];
    if (!kind) continue;
    for (const part of f.doc.split(/@param\s+/).slice(1)) {
      const body = part.split(/@retval|@note|@rmtoll/)[0]!.replace(/^[ \t]*\*/gm, "");
      // The notes: "(1) text", continued on the lines below it up to the next mark or an empty line.
      const notes = new Map<string, string>();
      for (const n of body.matchAll(/^[ \t]*\((\w{1,2}|\*{1,3})\)[ \t]+(\S[^\n]*(?:\n(?![ \t]*\(|[ \t]*$|[ \t]*@)[^\n]*)*)/gm)) if (!notes.has(n[1]!)) notes.set(n[1]!, n[2]!.replace(/\s+/g, " "));
      if (!notes.size) continue;
      for (const r of body.matchAll(/@arg\s+@ref\s+(LL_\w+)((?:[ \t]*\((?:\w{1,2}|\*{1,3})\))+)/g)) {
        let only: string[] | undefined;
        for (const mark of r[2]!.matchAll(/\((\w{1,2}|\*{1,3})\)/g)) {
          const here = noteInstances(notes.get(mark[1]!) ?? "", kind);
          if (here) only = only ? only.filter((x) => here.includes(x)) : here;
        }
        if (!only?.length) continue;
        const before = out.get(r[1]!);
        if (before && before.join() !== only.join()) disagree.add(r[1]!);
        else out.set(r[1]!, only);
      }
    }
  }
  for (const n of disagree) out.delete(n);
  return out;
}

/** The inline functions of an LL header, each with its doc comment's @brief and "@arg @ref" values. */
function llFunctions(text: string): LlFunction[] {
  const out: LlFunction[] = [];
  for (const m of text.matchAll(/\/\*\*((?:(?!\*\/)[\s\S])*?)\*\/\s*__STATIC_INLINE\s+[\w\s*]+?\b(LL_\w+)\s*\([^)]*\)\s*\{([\s\S]*?)\n\}/g)) {
    const doc = m[1]!;
    const brief = (/@brief\s+([\s\S]*?)(?=\n\s*\*\s*@|\n\s*\*\s*\n|$)/.exec(doc)?.[1] ?? "").replace(/\s*\n\s*\*\s*/g, " ").replace(/\s+/g, " ").trim();
    const briefShown = words(brief, 200);
    const params = new Map<string, string[]>();
    for (const part of doc.split(/@param\s+/).slice(1)) {
      const name = /^(\w+)/.exec(part)?.[1];
      const refs = [...part.split(/@retval/)[0]!.matchAll(/@arg\s+@ref\s+(LL_\w+)/g)].map((r) => r[1]!);
      if (name && refs.length) params.set(name, refs);
    }
    out.push({ name: m[2]!, brief: briefShown, params, body: m[3]!, doc });
  }
  return out;
}

/** Meanings from a chip's CMSIS device header and its family's LL headers. */
export function vendorMeanings(cmsisHeaderText: string, llHeaderTexts: string[], predefined: string[] = []): VendorMeanings {
  // Only what is compiled for this chip: the device header first, then each driver header with the names, and the
  // numbers, known by then.
  const known = new Set<string>(predefined);
  const numbers = new Map<string, string>();
  const cmsisHeader = preprocess(cmsisHeaderText, known, numbers);
  const llHeaders = llHeaderTexts.map((h) => preprocess(h, known, numbers));
  const defines = parseDefines(cmsisHeader);
  const names = new Set(defines.keys());
  for (const h of llHeaders) for (const [k, v] of parseDefines(h)) if (!defines.has(k)) defines.set(k, v);
  const evaluate = evaluator(defines);
  // The comment after each LL value: "DMAMUX ADC1 request".
  const texts = new Map<string, string>();
  for (const h of llHeaders) {
    for (const m of h.replace(/\\\r?\n/g, " ").matchAll(/^[ \t]*#[ \t]*define[ \t]+(LL_\w+)[^\n]*?\/\*!<\s*([\s\S]*?)\s*\*\//gm)) texts.set(m[1]!, words(m[2]!, 120));
  }
  const fieldOf = (name: string) => {
    for (let base = name; base.includes("_"); base = base.replace(/_[^_]*$/, "")) {
      if (/_(?:Pos|Msk)$/.test(base) && base !== name) continue;
      const b = base.replace(/_Msk$/, "");
      const pos = evaluate(`${b}_Pos`);
      const mask = evaluate(`${b}_Msk`) ?? evaluate(b);
      if (pos !== undefined && mask !== undefined && defines.has(`${b}_Pos`)) return { base: b, pos, mask };
    }
    return undefined;
  };
  // Which instances a value is limited to, by the notes in the header that defines it.
  const limited = new Map<string, string[]>();
  for (const h of llHeaders) for (const [k, v] of valueInstances(h)) if (!limited.has(k)) limited.set(k, v);
  const values = new Map<string, FieldValue[]>();
  const setters = new Map<string, Set<string>>();
  const bits = new Map<string, { set?: string; clear?: string }>();
  for (const h of llHeaders) {
    for (const f of llFunctions(h)) {
      const statements = (body: string) => body.split(";").map((s) => s.trim()).filter((s) => s && !/^\(void\)/.test(s));
      // A note inside a function that does one thing ("on this series the edge is set by another function") is not
      // a statement: without it the function is the one write it makes. A longer function is read as it stands.
      const bare = statements(f.body.replace(/\/\*[\s\S]*?\*\//g, " "));
      const lines = bare.length === 1 ? bare : statements(f.body);
      // A setter: MODIFY_REG(reg, FIELD..., value), with the values it accepts listed in its documentation.
      const modify = /MODIFY_REG\s*\(([\s\S]*)\)\s*$/.exec(lines.find((l) => /^MODIFY_REG\b/.test(l)) ?? "");
      if (modify) {
        const args = modify[1]!.split(",");
        // The values of the parameter that is written (the last argument): TriggerSource, Request.
        // Not a parameter that also shifts the mask (the channel in DAC_CR_TSEL1 << channel).
        const has = (n: string, t: string) => new RegExp(`\\b${n}\\b`).test(t);
        const param = [...f.params.keys()].find((n) => has(n, args.slice(2).join(",")) && !has(n, args[1] ?? ""));
        // Only where the parameter is written as it is (or shifted to a channel's place): a setter that converts its
        // argument first would give the values another meaning.
        const written = args.slice(2).join(",").trim();
        // Masked with the very field it is written to ("value & FIELD") it is still written as it is: the mask only
        // drops bits that belong to another setter (the trigger's edge, set by a second function).
        const mask = (args[1] ?? "").trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s*");
        const plain = param ? new RegExp(`^\\(*\\s*${param}\\s*(?:&\\s*\\(?\\s*${mask}\\s*\\)?\\s*)?\\)*\\s*(?:<<[^>]*)?$`).test(written) : false;
        const refs = param && plain ? f.params.get(param)! : [];
        const fields = [...new Set([...(args[1] ?? "").matchAll(/\b([A-Z][A-Z0-9]*_[A-Za-z0-9]+_[A-Z0-9_]+)\b/g)].map((x) => x[1]!))].map(fieldOf).filter((x): x is NonNullable<typeof x> => Boolean(x));
        for (const field of fields) {
          const list = values.get(field.base) ?? [];
          for (const ref of refs) {
            const v = evaluate(ref);
            if (v === undefined || list.some((x) => x.name === ref)) continue;
            // A value set over several fields (EXTEN and EXTSEL) belongs to the fields it sets bits in, or to all when it is 0.
            if (fields.length > 1 && v !== 0 && (v & field.mask) === 0) continue;
            list.push({ value: ((v & field.mask) >>> 0) >>> field.pos, name: ref, text: texts.get(ref) ?? "", ...(limited.has(ref) ? { only: limited.get(ref)! } : {}) });
          }
          if (list.length) {
            values.set(field.base, list);
            // Two setters that take the same values are one setting written from two places.
            setters.set(field.base, (setters.get(field.base) ?? new Set()).add(refs.join(",")));
          }
        }
        continue;
      }
      // A one-bit switch: SET_BIT(reg, BIT) or CLEAR_BIT(reg, BIT), alone.
      if (lines.length !== 1 || !f.brief) continue;
      const sw = /^(SET_BIT|CLEAR_BIT)\s*\([^,]+,\s*\(?\s*([A-Z][A-Z0-9]*_[A-Za-z0-9]+_[A-Z0-9_]+)\b[^,]*\)$/.exec(lines[0]!);
      if (!sw) continue;
      const entry = bits.get(sw[2]!) ?? {};
      const what = `${f.brief.replace(/\.$/, "")} (${f.name})`;
      if (sw[1] === "SET_BIT") entry.set ??= what;
      else entry.clear ??= what;
      bits.set(sw[2]!, entry);
    }
  }
  // Lists that say nothing are dropped: every value the same (the setter encodes its argument some other way), or
  // values of several settings sharing one field (mode, buffer and connection bits of one field).
  for (const [base, list] of [...values]) {
    const distinct = new Set(list.map((v) => v.value)).size;
    // Setters whose value lists mostly overlap write the same setting from two places; lists apart are different settings.
    const lists = [...(setters.get(base) ?? [])].map((x) => x.split(","));
    const apart = lists.some((a, i) => lists.slice(i + 1).some((b) => a.filter((n) => b.includes(n)).length < Math.min(a.length, b.length) / 2));
    // Lists apart that differ only by an instance number in their names (LL_DMAMUX1_REQ_…, LL_DMAMUX2_REQ_…) are the
    // same setting on two instances: kept, and told apart by the instance when read.
    const numbered = lists.flat().map((n) => /^(LL_[A-Z]+)\d+_/.exec(n)?.[1]);
    const instances = apart && numbered.every(Boolean) && new Set(numbered).size === 1;
    if ((list.length > 1 && distinct === 1) || (apart && !instances)) values.delete(base);
  }
  return { values, bits, names, evaluate, fieldOf, delays: vendorDelays(llHeaders) };
}
