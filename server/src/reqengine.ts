/**
 * The requirements engine: what is decided about a set of requirements without a model, before a person sees them.
 *
 * The model reads; the rules check what it stated. With its requirements a model states, as data, what the request
 * says: each statement quoted exactly (STATED lines), any figure in it as a number and a unit, and which statement
 * each requirement and each named value comes from. Nothing here reads meaning out of a sentence. The rules check
 * links and numbers only, so they give the same answer for every model and request, in any language:
 *   1. every quote is in the request, and the quotes together cover it;
 *   2. every statement that asks for something, and every answer that does, has a requirement;
 *   3. every figure of a statement is a figure its words give, and reaches a named value unchanged (or as its
 *      reciprocal: a rate as its period); a figure a requirement writes out is one a named value carries;
 *   4. every value name a requirement uses is declared.
 * Whether a requirement says what its source says is a question of meaning, and stays with the model's second look.
 * A finding marked `rewrite` sends the list back to the model once; what is left is shown to the person.
 */
import { partsReadable } from "./parts.js";

/** A named value of the project, as far as these rules read it. */
export interface RuleValue { name: string; value: string; unit?: string; from?: string }
type NamedValue = RuleValue;
type Figure = { value: number; unit: string };

/** One thing the request states, as the model listed it. */
export interface Stated {
  /** 1 for S1. */
  n: number;
  /** The words of the request, copied. */
  quote: string;
  /** A figure the words give, as data. */
  figure?: Figure;
  /** Not something to build: which board, a greeting. Needs no requirement. */
  context?: boolean;
  /** The figure field as written, when it is neither a figure, a dash nor context. */
  unread?: string;
}

export interface EngineFinding {
  /** What it is about: R3, S1, A2, a value name. Empty when it is about the whole list. */
  refs: string[];
  problem: string;
  fix?: string;
  kind: "not-listed" | "not-in-request" | "not-covered" | "no-requirement" | "figure-lost" | "figure-changed" | "unknown-name"
    | "figure-unread" | "figure-not-quoted" | "figure-unstated" | "context-figure" | "figure-literal";
  /** Wrong enough that the requirements are written again before a person reads them. */
  rewrite: boolean;
}

// ── The request as words, so that "is in the request" and "covers the request" are comparisons, not reading ─────

/** Scripts written without spaces between words: each character is a word of its own, so a quote may start anywhere. */
const UNSPACED = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}";
const WORD = new RegExp(`[${UNSPACED}]\\p{M}*|(?:(?![${UNSPACED}])[\\p{L}\\p{N}%]\\p{M}*)+`, "gu");
/** A text as the rules compare it: one width and one form of each character ("ＬＥＤ" is "LED", "µ" is "μ"). */
const plain = (text: string) => text.normalize("NFKC");
const spansOf = (text: string) => [...plain(text).matchAll(WORD)].map((m) => ({ w: m[0].toLowerCase(), at: m.index!, end: m.index! + m[0].length }));
/** The words of a text, without case, in order. */
export function tokensOf(text: string): string[] {
  return spansOf(text).map((s) => s.w);
}

/** Every place the quote's words stand in the request's words, in order and together. */
function placesOf(quote: string[], request: string[]): number[] {
  const out: number[] = [];
  if (!quote.length) return out;
  for (let i = 0; i + quote.length <= request.length; i++) if (quote.every((w, j) => request[i + j] === w)) out.push(i);
  return out;
}

// ── Reading the model's data lines ──────────────────────────────────────────────────────────────────────────────

/** A figure field that says the words give no figure. */
const NO_FIGURE = /^(?:[-–—]+(?!\s*\d)|(?:none|n\/?a|no figure|no|nothing|null)\b)/i;

/** `STATED: S1 | "words of the request" | 2 per second` (or `-`, or `context`). */
export function parseStated(text: string): Stated[] {
  const out: Stated[] = [];
  for (const line of text.split("\n")) {
    const m = /^\s*(?:[-*]\s*)?STATED:\s*S\s?(\d{1,3})\s*\|\s*(.+)$/i.exec(line);
    if (!m) continue;
    const [rawQuote, rawFigure = ""] = m[2]!.split("|").map((p) => p.trim());
    const quote = (rawQuote ?? "").replace(/^["“«']+|["”»']+$/g, "").trim();
    const n = Number(m[1]);
    if (!quote || out.some((s) => s.n === n)) continue;
    // The quote is kept whole: one cut short ends mid-word, and is then not in the request.
    const context = /^context\b/i.test(rawFigure);
    const none = !rawFigure || NO_FIGURE.test(rawFigure);
    const figure = context || none ? undefined : readFigure(rawFigure);
    out.push({ n, quote, ...(figure ? { figure } : {}), ...(context ? { context: true } : {}), ...(!context && !none && !figure ? { unread: rawFigure.slice(0, 80) } : {}) });
  }
  return out;
}

/**
 * Every way a written number can be read, the reading of a figure field first. "1,000" is a thousand in English and
 * one in German: a comma before exactly three digits is read as a thousands mark first, a point as a decimal point.
 */
function readingsOf(raw: string): number[] {
  const s = raw.replace(/[   ']/g, "");
  const out: number[] = [];
  const add = (x: string) => { const v = Number(x); if (Number.isFinite(v) && !out.includes(v)) out.push(v); };
  if (/^\d+$/.test(s)) add(s);
  else if (/^\d+(?:,\d+)+$/.test(s)) {
    if (/^\d{1,3}(?:,\d{3})+$/.test(s)) add(s.replace(/,/g, ""));
    if (/^\d+,\d+$/.test(s)) add(s.replace(",", "."));
  } else if (/^\d+(?:\.\d+)+$/.test(s)) {
    if (/^\d+\.\d+$/.test(s)) add(s);
    if (/^\d{1,3}(?:\.\d{3})+$/.test(s)) add(s.replace(/\./g, ""));
  } else if (/^\d{1,3}(?:,\d{3})+\.\d+$/.test(s)) add(s.replace(/,/g, ""));
  else if (/^\d{1,3}(?:\.\d{3})+,\d+$/.test(s)) add(s.replace(/\./g, "").replace(",", "."));
  return out;
}

/** A figure field: a number, then its unit; or a figure in words ("twice a second"). Data the model wrote for this purpose. */
export function readFigure(field: string): Figure | undefined {
  const f = plain(field).trim().slice(0, 200);
  // A note the model adds after the figure ("1 per second (period 1000 ms)", "10 Hz, the toggle rate") is not its unit.
  const m = /^(-?)(\d+(?:[.,   ']\d+)*)\s*(.{0,40}?)\s*$/u.exec(f.replace(/\s*(?:[(;]|,\s).*$/, ""));
  const value = m ? readingsOf(m[2]!)[0] : undefined;
  if (m && value !== undefined) return { value: m[1] ? -value : value, unit: unitPart(m[3]!) };
  const said = wordFigures(f).groups[0]?.[0];
  return said ? { value: said.value, unit: said.unit } : undefined;
}

/** The unit of a figure field, without a word the model wrote after it ("ms on", "Hz toggle"). */
function unitPart(text: string): string {
  const words = text.trim().split(/\s+/);
  for (let k = words.length; k > 0; k--) if (scaleOf(words.slice(0, k).join(" "))) return words.slice(0, k).join(" ");
  return text.trim();
}

// ── Units: a table, so that a rate and its period are known to be one figure ─────────────────────────────────────

/** Units of time by a canonical name, with the seconds in one and the ways people write them, in a few languages. */
const TIME_UNITS: [name: string, seconds: number, aliases: string[]][] = [
  ["ns", 1e-9, ["ns", "nsec", "nsecs", "nanosecond", "nanoseconds"]],
  ["us", 1e-6, ["us", "μs", "usec", "usecs", "μsec", "μsecs", "microsecond", "microseconds", "微秒", "マイクロ秒", "mikrosekunde", "mikrosekunden", "microseconde", "microsecondes", "microsegundo", "microsegundos"]],
  ["ms", 1e-3, ["मिलीसेकंड", "मिलीसेकेंड", "ms", "msec", "msecs", "millisec", "millisecs", "millisecond", "milliseconds", "毫秒", "ミリ秒", "밀리초", "millisekunde", "millisekunden", "milliseconde", "millisecondes", "milliseconden", "milisegundo", "milisegundos", "milissegundo", "milissegundos", "millisecondo", "millisecondi", "milisekunda", "milisekundy", "milisekund", "milisaniye", "мс", "миллисекунда", "миллисекунды", "миллисекунд"]],
  ["s", 1, ["s", "sec", "secs", "second", "seconds", "秒", "초", "सेकंड", "सेकेंड", "सेकण्ड", "sekunde", "sekunden", "seconde", "secondes", "seconden", "segundo", "segundos", "secondo", "secondi", "sekunda", "sekundy", "sekund", "sekunder", "saniye", "сек", "секунда", "секунды", "секунд", "секунду"]],
  ["min", 60, ["min", "mins", "minute", "minutes", "分钟", "分鐘", "分", "분", "minuten", "minuto", "minutos", "minuti", "minuta", "minuty", "minut", "minuter", "minuut", "dakika", "мин", "минута", "минуты", "минут", "минуту", "मिनट"]],
  ["h", 3600, ["h", "hr", "hrs", "hour", "hours", "小时", "小時", "時間", "시간", "stunde", "stunden", "heure", "heures", "hora", "horas", "uur", "godzina", "godziny", "godzin", "timme", "timmar", "saat", "час", "часа", "часов", "घंटा", "घंटे"]],
  ["day", 86400, ["day", "days"]],
];
const RATE_UNITS: [name: string, hertz: number, aliases: string[]][] = [
  ["Hz", 1, ["hz", "hertz", "赫兹"]],
  ["kHz", 1e3, ["khz", "kilohertz"]],
  ["MHz", 1e6, ["mhz", "megahertz"]],
  ["GHz", 1e9, ["ghz", "gigahertz"]],
];
/** Other units a figure is given in, by the same scale on both sides: 2 V is 2000 mV. */
const OTHER_UNITS: [dim: string, name: string, k: number, aliases: string[]][] = [
  ["voltage", "V", 1, ["v", "volt", "volts"]],
  ["voltage", "mV", 1e-3, ["mv", "millivolt", "millivolts"]],
  ["voltage", "uV", 1e-6, ["uv", "μv", "microvolt", "microvolts"]],
  ["current", "A", 1, ["amp", "amps", "ampere", "amperes"]],
  ["current", "mA", 1e-3, ["ma", "milliamp", "milliamps", "milliampere", "milliamperes"]],
  ["current", "uA", 1e-6, ["ua", "μa", "microamp", "microamps", "microampere", "microamperes"]],
];
const OTHER = new Map(OTHER_UNITS.flatMap(([dim, , k, aliases]) => aliases.map((a) => [a, { dim, k }] as const)));
const TIME = new Map(TIME_UNITS.flatMap(([name, k, aliases]) => aliases.map((a) => [a, { name, k }] as const)));
const RATE = new Map(RATE_UNITS.flatMap(([name, k, aliases]) => aliases.map((a) => [a, { name, k }] as const)));
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
/** Alternatives for a regular expression, longest first; a unit in a spaced script must end where its word ends. */
const alternatives = (keys: string[]) => [...keys].sort((a, b) => b.length - a.length).map((k) => (/^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]/u.test(k) ? `${escape(k)}(?![\\p{L}\\p{N}])` : escape(k))).join("|");
const TU = `(?:${alternatives([...TIME.keys()])})`;
const RU = `(?:${alternatives([...RATE.keys()])})`;
/** "per second", "times a minute", "blinks per 2 s", "/sec": a count per span of time. */
const PER = new RegExp(`^(?:(?!${TU}|${RU})[\\p{L}×-]+(?:\\s+|(?=/))){0,3}?(?:(?:per|a|an|each|every)\\s+|/\\s*)(?:(\\d+(?:\\.\\d+)?)\\s*)?(${TU})$`, "iu");
const norm = (unit: string) => plain(unit).trim().toLowerCase().replace(/\s+/g, " ").replace(/\.$/, "");

const units = new Map<string, { dim: "time" | "rate"; k: number } | undefined>();
/** A unit of time (seconds in one) or of rate (events per second in one); undefined for any other unit. */
function unitOf(unit: string): { dim: "time" | "rate"; k: number } | undefined {
  if (!units.has(unit)) { if (units.size > 5000) units.clear(); units.set(unit, readUnit(unit)); }
  return units.get(unit);
}
function readUnit(unit: string): { dim: "time" | "rate"; k: number } | undefined {
  const raw = plain(unit).trim();
  // Case matters here alone: mHz is a thousandth of a hertz, MHz a million.
  if (raw === "mHz" || /^millihertz$/i.test(raw)) return { dim: "rate", k: 1e-3 };
  const u = norm(unit);
  if (!u) return undefined;
  const t = TIME.get(u);
  if (t) return { dim: "time", k: t.k };
  const r = RATE.get(u);
  if (r) return { dim: "rate", k: r.k };
  const per = PER.exec(u);
  return per ? { dim: "rate", k: 1 / (Number(per[1] ?? 1) * TIME.get(per[2]!)!.k) } : undefined;
}
/** Any unit these tables scale: a time or a rate, or a voltage or a current. */
function scaleOf(unit: string): { dim: string; k: number } | undefined {
  return unitOf(unit) ?? (plain(unit).trim() === "A" ? { dim: "current", k: 1 } : OTHER.get(norm(unit)));
}

// An endless number (the period of 0 Hz) is near nothing but itself.
const near = (a: number, b: number) => (Number.isFinite(a) && Number.isFinite(b) ? Math.abs(a - b) <= 1e-6 * Math.max(Math.abs(a), Math.abs(b), 1e-12) : a === b);
/**
 * Whether a written number is a figure. A figure with no end in decimals (a third of a second, in ms) can only be
 * written rounded: then within one unit of the last digit written, and within 1 %.
 */
function close(v: number, exact: number): boolean {
  if (near(v, exact)) return true;
  const off = Math.abs(v - exact);
  if (!Number.isFinite(exact) || off > 0.01 * Math.abs(exact) || Number(exact.toPrecision(9)) === Number(exact.toPrecision(12))) return false;
  return off < 10 ** -(String(v).split(".")[1] ?? "").length;
}

/** Whether a named value carries a stated figure: the same quantity, or its reciprocal (a rate as its period). */
export function carries(value: Figure, figure: Figure): boolean {
  const a = scaleOf(value.unit);
  const b = scaleOf(figure.unit);
  if (a && b) {
    if (a.dim === b.dim) return close(value.value, (figure.value * b.k) / a.k);
    const timed = (d: string) => d === "time" || d === "rate";
    return timed(a.dim) && timed(b.dim) && close(value.value, 1 / (figure.value * b.k) / a.k);
  }
  // A figure with a unit is carried only by a value with its unit: PERIOD = 2 says nothing of 2 Hz.
  if (b) return false;
  return near(value.value, figure.value) && (norm(value.unit).replace(/s$/, "") === norm(figure.unit).replace(/s$/, "") || !norm(value.unit) || !norm(figure.unit));
}

/** A unit a value's name gives where its value has none: BLINK_PERIOD_MS = 500 is 500 ms. */
function unitOfName(name: string): string {
  const per = /_PER_(S|SEC|SECOND|MIN|MINUTE|H|HOUR)$/.exec(name);
  if (per) return `per ${per[1]!.toLowerCase()}`;
  const m = /_(NS|US|MS|MSEC|S|SEC|SECS|MIN|MINS|H|HZ|KHZ|MHZ|MV|V|UV|MA|UA)$/.exec(name);
  return m ? ({ HZ: "Hz", KHZ: "kHz", MHZ: "MHz", MSEC: "ms", SEC: "s", SECS: "s", MINS: "min", MV: "mV", V: "V", UV: "uV", MA: "mA", UA: "uA" } as Record<string, string>)[m[1]!] ?? m[1]!.toLowerCase() : "";
}

/**
 * A named value as a figure: its number, with the unit written in the value ("500 ms"), in its unit field, or in its
 * name (BLINK_PERIOD_MS). Undefined when its value is no number (an expression). With `carries`, this says whether a
 * figure given later (a check's expected number) is one a value holds.
 */
export function figureOfValue(v: NamedValue): Figure | undefined {
  const text = String(v.value).trim();
  const c = /^(?:0x[0-9a-f]+|\d+)(?=[ul]{0,3}$)/i.exec(text);
  const own = c ? { value: Number(c[0]), unit: "" } : readFigure(text);
  if (!own) return undefined;
  return { value: own.value, unit: own.unit || v.unit?.trim() || unitOfName(v.name) };
}

const said = (f: Figure) => `${+f.value.toPrecision(6)}${f.unit ? ` ${f.unit}` : ""}`;

// ── Figures in words: "every 500 ms", "twice a second", "3 times every 2 s" ─────────────────────────────────────

/**
 * Numbers in words, in the languages these rules read. The words for one ("un", "eine", "een", "uma") are also "a",
 * so they are loose (see LOOSE), as "a second" is; "due" is an English word, so it counts only before "volte".
 */
const WORD_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, hundred: 100,
  dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, doce: 12, quince: 15, veinte: 20, treinta: 30, sesenta: 60, cien: 100,
  deux: 2, trois: 3, quatre: 4, cinq: 5, sept: 7, huit: 8, neuf: 9, dix: 10, douze: 12, quinze: 15, vingt: 20, trente: 30, soixante: 60, cent: 100,
  zwei: 2, drei: 3, vier: 4, "fünf": 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, "zwölf": 12, "fünfzehn": 15, zwanzig: 20, "dreißig": 30, sechzig: 60, hundert: 100,
  tre: 3, quattro: 4, cinque: 5, sei: 6, sette: 7, otto: 8, nove: 9, dieci: 10, dodici: 12, quindici: 15, venti: 20, trenta: 30, sessanta: 60, cento: 100,
  dois: 2, duas: 2, "três": 3, sete: 7, oito: 8, dez: 10, doze: 12, vinte: 20, cem: 100,
  twee: 2, drie: 3, vijf: 5, zes: 6, zeven: 7, negen: 9, tien: 10, twaalf: 12, vijftien: 15, twintig: 20, dertig: 30, zestig: 60, honderd: 100,
  "два": 2, "две": 2, "три": 3, "четыре": 4, "пять": 5, "шесть": 6, "семь": 7, "восемь": 8, "девять": 9, "десять": 10, "двенадцать": 12, "пятнадцать": 15, "двадцать": 20, "тридцать": 30, "шестьдесят": 60, "сто": 100,
  "दो": 2, "तीन": 3, "चार": 4, "पाँच": 5, "पांच": 5, "छह": 6, "सात": 7, "आठ": 8, "नौ": 9, "दस": 10, "बीस": 20, "सौ": 100,
};
/** Counts written as one word or a fixed phrase: "twice", "zweimal", "une fois". */
const TIMES_WORDS: Record<string, number> = {
  once: 1, twice: 2, thrice: 3, einmal: 1, zweimal: 2, dreimal: 3, viermal: 4, "fünfmal": 5, zehnmal: 10, eenmaal: 1, tweemaal: 2, driemaal: 3,
  "una vez": 1, "une fois": 1, "uma vez": 1, "una volta": 1, "een keer": 1, "één keer": 1, "один раз": 1, "एक बार": 1,
};
/** Numbers that count only before a word for times: Korean native numerals before 번, Italian "due" before "volte". */
const COUNT_ONLY: Record<string, number> = { "한": 1, "두": 2, "세": 3, "네": 4, "다섯": 5, "여섯": 6, "일곱": 7, "여덟": 8, "아홉": 9, "열": 10, due: 2 };
const KO_NUM = "(?:다섯|여섯|일곱|여덟|아홉|한|두|세|네|열)";
/** Half, in the languages read: "every half second", "cada medio segundo", "toutes les demi-secondes", "jede halbe Sekunde". */
const HALF_WORD = "(?:half(?:\\s+an?)?|medio|media|demi|demie|halbe[nr]?|mezzo|meio|meia|halve)";
/** Digits standing as a number of their own: not the 0 of led0, the 32 of STM32 or the 1 of v4.1. */
const DIGITS = "(?<![\\p{Script=Latin}\\p{Script=Greek}\\p{Script=Cyrillic}\\p{N}_.,'])\\d+(?:[.,\\u00a0\\u202f\\u2009']\\d+)*";
const WORDNUM = `(?<![\\p{L}\\p{M}])(?:${Object.keys(WORD_NUMBERS).sort((a, b) => b.length - a.length).join("|")})(?![\\p{L}\\p{M}])`;
const NUM = `(?:${DIGITS}|${WORDNUM})`;
const TIMES = `(?<![\\p{L}\\p{M}])(?:${Object.keys(TIMES_WORDS).sort((a, b) => b.length - a.length).map((w) => w.replace(/ /g, "\\s+")).join("|")})(?![\\p{L}\\p{M}])`;
/** The word that joins a count to its span: "per", "a", "por", "par", "pro", "al", "в", "प्रति". */
const CONN = "(?:per|a|an|each|every|por|par|pro|al|alla|à|a\\s+cada|cada|chaque|jede[nrs]?|ogni|elke|в|за|प्रति|में)";
/** "en un segundo", "in einer Sekunde": one of a span, said with the word for "a". */
const ONE_OF = "(?:un|una|uno|une|ein|eine|einer|een|um|uma|одну|एक)";
/** "one and a half", "2 and a half". */
const HALF_MORE = "(?:\\s+and\\s+a\\s+half)?";
/** A word that ends a count before its span: "3 LEDs for a second" is no rate, nor is "2 LEDs toggle once a second" two a second. */
const NOT_BETWEEN = `(?:${TU}|${TIMES}|${WORDNUM}|(?:for|after|before|until|till|than|during|lasting)(?![\\p{L}]))`;
/** "Every second press" counts presses: it is no period. */
const ORDINAL = "(?!(?<=(?<![\\p{L}])(?:every|each)\\s+second)\\s+(?:press|click|tap|time|blink|pulse|one|led|button|reading|sample|line|cycle|edge|step|flash|beep|toggle|value|character|byte|item|row|digit|frame|packet|message|event|interrupt|tick|loop|iteration|round|period|count)(?:e?s)?(?![\\p{L}]))";
/** Numerals of scripts written without spaces: 两 in 每秒闪烁两次. */
const HAN_NUMERALS: Record<string, number> = { 一: 1, 二: 2, 两: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const HAN_NUM = `[${Object.keys(HAN_NUMERALS).join("")}]+`;
const FIGURE_IN_WORDS = new RegExp([
  // A count in a span, written without spaces: "每秒闪烁两次", "毎秒2回", "1秒に2回", "초당 2번".
  `(?:[每毎매]\\s*|(?<qn>${NUM}|${HAN_NUM})\\s*|(?<![\\p{L}\\p{N}_]))(?<qu>${TU})\\s*[にでの内에당]?\\s*[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}]{0,4}?\\s*(?<qc>\\d+|${HAN_NUM}|${KO_NUM})\\s*[次回번회]`,
  // The span first, then the count, in Hindi: "हर सेकंड दो बार", "एक सेकंड में दो बार". And Russian "раз в секунду", once a second.
  `(?:(?<![\\p{L}\\p{M}])(?:हर|प्रति)\\s+|(?<in>${NUM}|एक)\\s+)(?<iu>${TU})\\s+(?:में\\s+)?(?<ic>${NUM}|एक)\\s+बार(?![\\p{L}\\p{M}])`,
  `(?<!(?:${NUM})\\s+)(?<![\\p{L}])(?<oc>раз)\\s+в\\s+(?<ou>${TU})`,
  // A count in a span of time: "twice a second", "3 times per second", "two full cycles every 2 s".
  `(?<c>${TIMES}|${NUM}|(?<![\\p{L}])due(?=\\s+volt[ae](?![\\p{L}])))(?!\\s*(?:-\\s*)?(?:${TU}|${RU}))(?:\\s*[x×](?![\\p{L}])|\\s*-?\\s*(?:mal|maal)(?![\\p{L}]))?(?:\\s+(?!${NOT_BETWEEN})[\\p{L}][\\p{L}\\p{M}-]*){0,3}?(?<conn>\\s+${CONN}\\s+|\\s*/\\s*)(?:(?<cn>${NUM}|other)\\s*(?:-\\s*)?|${ONE_OF}\\s+)?(?<cu>${TU})`,
  // A period: "every 500 ms", "each second", "every half second", "every second and a half", "每500毫秒".
  `(?:(?<![\\p{L}\\p{M}])(?:every|each|alle|jede[nrs]?|toutes les|tous les|chaque|cada|ogni|elke|iedere|co|каждую|каждые|каждый|каждое|каждой|हर)\\s+|[每毎매]\\s*)(?:(?<pn>${NUM}${HALF_MORE}|${HALF_WORD}|other)\\s*(?:-\\s*)?)?(?<pu>${TU})(?<ph>\\s+and\\s+a\\s+half(?![\\p{L}]))?${ORDINAL}`,
  // Half a span: "half a second", "half-second".
  `(?<![\\p{L}])half(?:\\s+an?\\s+|\\s*-\\s*|\\s+)(?<hu>${TU})`,
  // A number and a unit of time or of rate: "500 ms", "2-second", "10 Hz", "one and a half seconds".
  `(?<tn>${NUM}${HALF_MORE})\\s*(?:-\\s*)?(?<tu>${TU})`,
  `(?<rn>${NUM})\\s*(?:-\\s*)?(?<ru>${RU})`,
].join("|"), "giu");
/** Words that may be a figure but are not exact ("for a second", "every couple of seconds"): they excuse a stated figure, and ask for none. */
const LOOSE = new RegExp(`(?<![\\p{L}])(?:(?<one>an?|one|${ONE_OF}|один)|(?:a\\s+)?couple(?:\\s+of)?)\\s+(?<lu>${TU})`, "giu");
const ANY_NUMBER = new RegExp(`${DIGITS}|${WORDNUM}|${TIMES}`, "giu");
/** A number followed by one of these counts things: it is not a figure in a unit of time these tables do not know. */
const COUNTED = /^\s*(?:times|x|×|blinks?|flash(?:es)?|pulses?|cycles?|press(?:es)?|beeps?|lines?|leds?|buttons?|pins?|toggles?|steps?|levels?|counts?|items?|characters?|chars?|bytes?|bits?|%|percent|v|mv|ma|volts?|degrees?|°|baud|bps)(?![\p{L}])/iu;
const numberIn = (text: string | undefined): number[] => {
  if (!text) return [];
  const t = text.toLowerCase();
  const more = /^(.+?)\s+and\s+a\s+half$/.exec(t);
  if (more) return numberIn(more[1]).map((n) => n + 0.5);
  if (t in WORD_NUMBERS) return [WORD_NUMBERS[t]!];
  const said = t.replace(/\s+/g, " ");
  if (said in TIMES_WORDS) return [TIMES_WORDS[said]!];
  if (t in COUNT_ONLY) return [COUNT_ONLY[t]!];
  if (t === "раз" || t === "एक") return [1];
  if (/^[一二两兩三四五六七八九十]+$/.test(t)) {
    // 两 is 2, 十二 is 12, 二十 is 20.
    const [a, b] = t.split("十").map((d) => (d ? HAN_NUMERALS[d] : undefined));
    return [t.includes("十") ? (a ?? 1) * 10 + (b ?? 0) : HAN_NUMERALS[t] ?? NaN].filter((n) => Number.isFinite(n));
  }
  if (new RegExp(`^${HALF_WORD}$`, "u").test(t)) return [0.5];
  if (t === "other") return [2];
  return readingsOf(t);
};
const timeName = (unit: string) => TIME.get(unit.toLowerCase())!;

interface WordFigures {
  /** Each figure the words give, with every way it can be read (a count in a span is also read as the span). */
  groups: Figure[][];
  /** For each group, whether it is something done again and again (a rate, "every 500 ms") rather than one span. */
  periodic: boolean[];
  /** Figures the words may give, not exactly ("for a second"): they excuse a stated figure, and ask for none. */
  loose: Figure[];
  /** Numbers in digits that no known unit follows: a figure, perhaps, in a unit these tables do not know. */
  bare: number[];
  /** Every number the words give, in digits or in words. */
  numbers: number[];
}

/** The figures written in a text, as data: times in their own unit, rates in Hz. */
function wordFigures(text: string): WordFigures {
  const t = plain(text);
  const groups: Figure[][] = [];
  const periodic: boolean[] = [];
  const used: [number, number][] = [];
  for (const m of t.matchAll(FIGURE_IN_WORDS)) {
    const g = m.groups!;
    const readings: Figure[] = [];
    if (g.qu) {
      const unit = timeName(g.qu);
      const spans = g.qn ? numberIn(g.qn) : [1];
      for (const c of numberIn(g.qc)) for (const n of spans) readings.push({ value: c / (n * unit.k), unit: "Hz" });
      for (const n of spans) readings.push({ value: n, unit: unit.name });
    } else if (g.iu) {
      const unit = timeName(g.iu);
      const spans = g.in ? numberIn(g.in) : [1];
      for (const c of numberIn(g.ic)) for (const n of spans) readings.push({ value: c / (n * unit.k), unit: "Hz" });
      for (const n of spans) readings.push({ value: n, unit: unit.name });
    } else if (g.ou) {
      readings.push({ value: 1 / timeName(g.ou).k, unit: "Hz" }, { value: 1, unit: timeName(g.ou).name });
    } else if (g.cu) {
      const unit = timeName(g.cu);
      const spans = g.cn ? numberIn(g.cn) : [1];
      for (const c of numberIn(g.c)) for (const n of spans) readings.push({ value: c / (n * unit.k), unit: "Hz" });
      // "3 times every 2 s" also names the span itself; "1/2 second" may be half of one.
      if (!/\/|per|por|par|pro|al|à|в|за|प्रति|(?<![\p{L}])an?(?![\p{L}])/iu.test(g.conn!)) for (const n of spans) readings.push({ value: n, unit: unit.name });
      else if (g.conn!.includes("/") && g.cn) for (const c of numberIn(g.c)) for (const n of spans) readings.push({ value: c / n, unit: unit.name });
    } else if (g.pu) for (const n of g.pn ? numberIn(g.pn) : [1]) readings.push({ value: n + (g.ph ? 0.5 : 0), unit: timeName(g.pu).name });
    else if (g.hu) readings.push({ value: 0.5, unit: timeName(g.hu).name });
    else if (g.tu) for (const n of numberIn(g.tn)) readings.push({ value: n, unit: timeName(g.tu).name });
    else if (g.ru) { const k = g.ru === "mHz" ? 1e-3 : RATE.get(g.ru.toLowerCase())!.k; for (const n of numberIn(g.rn)) readings.push({ value: n * k, unit: "Hz" }); }
    if (!readings.length) continue;
    groups.push(readings);
    periodic.push(Boolean(g.qu || g.iu || g.ou || g.cu || g.pu || g.ru));
    used.push([m.index!, m.index! + m[0].length]);
  }
  const loose = [...t.matchAll(LOOSE)].map((m) => ({ value: m.groups!.one ? 1 : 2, unit: timeName(m.groups!.lu!).name }));
  const bare: number[] = [];
  const numbers: number[] = [];
  for (const m of t.matchAll(ANY_NUMBER)) {
    const readings = numberIn(m[0]);
    numbers.push(...readings);
    const inside = used.some(([a, b]) => m.index! >= a && m.index! < b);
    if (/^\d/.test(m[0]) && !inside && !COUNTED.test(t.slice(m.index! + m[0].length))) bare.push(...readings);
  }
  return { groups, periodic, loose, bare, numbers };
}

/** Words that give a figure on their face: digits, or once, twice, N times, every, per, Hz. */
const GIVES_FIGURE = new RegExp(`${DIGITS}|${TIMES}|${WORDNUM}|(?<![\\p{L}\\p{M}])(?:times|every|each|per|half|hz|veces|vez|fois|mal|volte|vezes|keer|раза?|बार|cada|chaque|jede[nrs]?|ogni|elke|toutes|каждую|каждые|каждый|हर|प्रति)(?![\\p{L}\\p{M}])|[每毎매次回번]`, "iu");

/** Whether a stated figure is one the quoted words give: the same number with its unit, or a rate as its period. */
function inWords(figure: Figure, words: WordFigures): boolean {
  // A count, or a unit these tables do not know: the number itself.
  if (!unitOf(figure.unit)) return words.numbers.some((n) => near(n, figure.value));
  return [...words.groups.flat(), ...words.loose].some((r) => carries(figure, r)) || words.bare.some((n) => near(n, figure.value));
}
/** The times and rates words give, one reading of each; with `periodic`, only those done again and again. */
const timedIn = (words: WordFigures, periodic = false) => words.groups.flatMap((g, i) => (periodic && !words.periodic[i] ? [] : [g[0]!])).filter((r) => unitOf(r.unit));

// ── The sources a field names ────────────────────────────────────────────────────────────────────────────────────

const RANGE = /^\s*(?:-|–|—|\.\.\.?|to|through)\s*$/u;
const BARE_END = new RegExp(`^\\s*(?:-|–|—|\\.\\.\\.?)\\s*(\\d{1,3})(?![\\p{L}\\p{N}]|[.,]\\d)(?!\\s*(?:${TU}|${RU}|%))`, "iu");
/**
 * The statement, answer and detail numbers a text names, with where each name stands: `S1, A2`, `s1`, and ranges
 * such as `S1-S3`, `S1–3` or `S1..S3`. A lower-case letter counts only with the digit right after it ("a 2 Hz
 * blink" names no answer).
 */
export function refsIn(text: string): { letter: "S" | "A" | "D"; ns: number[]; index: number; length: number }[] {
  const single = [...text.matchAll(/(?<![\p{L}\p{N}])(?:([SAD])\s?|([sad]))(\d{1,3})(?![\p{L}\p{N}])/gu)].map((m) => ({ letter: (m[1] ?? m[2]!).toUpperCase() as "S" | "A" | "D", n: Number(m[3]), index: m.index!, end: m.index! + m[0].length }));
  const out: { letter: "S" | "A" | "D"; ns: number[]; index: number; length: number }[] = [];
  for (let i = 0; i < single.length; i++) {
    const r = single[i]!;
    const next = single[i + 1];
    let to: number | undefined;
    let end = r.end;
    if (next && next.letter === r.letter && RANGE.test(text.slice(r.end, next.index))) { to = next.n; end = next.end; i++; }
    else {
      // "S1-3" is S1 to S3; "S1-2 Hz" is S1 and a figure.
      const bare = BARE_END.exec(text.slice(r.end));
      if (bare) { to = Number(bare[1]); end = r.end + bare[0].length; }
    }
    const ns = to === undefined ? [r.n] : to > r.n && to - r.n <= 100 ? Array.from({ length: to - r.n + 1 }, (_, k) => r.n + k) : [r.n, to];
    out.push({ letter: r.letter, ns, index: r.index, length: end - r.index });
  }
  return out;
}

const QUOTED = /["“«]([^"“”«»]*)["”»]/g;
/** The S-numbers and A-numbers a source field names: `S1, A2`, `s1`, `S1-S3`. Words in quotation marks name none. */
export function refsOf(from: string | undefined): { s: number[]; a: number[] } {
  const s: number[] = [];
  const a: number[] = [];
  for (const r of refsIn((from ?? "").replace(QUOTED, " "))) for (const n of r.ns) if (r.letter !== "D") (r.letter === "S" ? s : a).push(n);
  return { s, a };
}

// ── The checks ──────────────────────────────────────────────────────────────────────────────────────────────────

export interface EngineInput {
  request: string;
  /** How many answers the person gave (A1…). */
  answers?: number;
  /** The answers, by number (1 for A1), that ask for nothing to be built: "No", "no preference", which board. */
  contextAnswers?: number[];
  stated: Stated[];
  requirements: { title: string; statement: string; from?: string }[];
  /** Named values, each with the statement or answer it comes from where the model named one. */
  values?: (NamedValue & { from?: string })[];
}

const VALUE_NAME = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g;
/** Words that join statements and change nothing they ask: left out between two quotes, the request is still covered. */
const FILLER = new Set(["and", "then", "also", "please", "the", "a", "an", "so", "too", "plus", "but", "hi", "hello", "hey", "thanks", "thank", "you", "ok", "okay", "和", "并", "且", "与", "及", "让", "请", "也",
  "y", "e", "et", "und", "en", "и", "а", "और", "그리고", "そして", "また", "然后", "再", "puis", "ensuite", "dann", "luego", "después", "poi", "depois", "daarna", "потом", "затем", "फिर", "también", "aussi", "auch", "anche", "também", "ook", "тоже", "также", "भी",
  "favor", "bitte", "s", "il", "vous", "plaît", "svp", "grazie", "gracias", "merci", "danke", "obrigado", "obrigada", "bedankt", "спасибо", "धन्यवाद", "谢谢", "謝謝", "hola", "bonjour", "hallo", "ciao", "olá", "привет", "नमस्ते", "你好"]);
/** Words of a source field that are no words of the request. */
const SOURCE_WORDS = /(?<![\p{L}\p{N}])(?:[SAD]\s?\d{1,3}|request|answer|detail|own|none|and|from)(?![\p{L}\p{N}])/giu;
const cut = (text: string, n = 120) => (text.length <= n ? text : `${text.slice(0, n).replace(/\s+\S*$/, "")}…`);

/**
 * Where each statement's quote stands in the request, as a span of its words. Longer quotes are placed first, and a
 * quote of words the request says twice is placed where they are not yet quoted, so that the same words listed twice
 * cover both places. A quote that is not in the request has no place.
 */
function placeStatements(stated: Stated[], words: string[]): Map<number, [number, number]> {
  const placed = new Map<number, [number, number]>();
  const covered = new Array<boolean>(words.length).fill(false);
  for (const { s, q } of stated.map((s) => ({ s, q: tokensOf(s.quote) })).sort((x, y) => y.q.length - x.q.length)) {
    const places = placesOf(q, words);
    if (!places.length) continue;
    const at = places.find((p) => q.some((_, j) => !covered[p + j])) ?? places[0]!;
    placed.set(s.n, [at, at + q.length]);
    for (let i = 0; i < q.length; i++) covered[at + i] = true;
  }
  return placed;
}

/** The statements and answers a source field names; words of the request quoted in place of a number name the statements they share words with. */
function namedBy(from: string | undefined, placed: Map<number, [number, number]>, words: string[]): { s: number[]; a: number[] } {
  const refs = refsOf(from);
  const quoted = [...(from ?? "").matchAll(QUOTED)].map((m) => m[1]!);
  // Words of the request given without quotation marks, and nothing else.
  if (!quoted.length && !refs.s.length && !refs.a.length && tokensOf((from ?? "").replace(SOURCE_WORDS, " ")).length >= 2) quoted.push(from!);
  for (const q of quoted) {
    const qw = tokensOf(q);
    for (const at of placesOf(qw, words)) for (const [n, [a, b]] of placed) if (at < b && at + qw.length > a && !refs.s.includes(n)) refs.s.push(n);
  }
  return refs;
}

/**
 * The statements (S) and answers (A) a requirement's source names, as the rules read it: `S1, A2`, ranges, and words
 * of the request quoted instead of a number (`"twice a second"` names the statement that quotes them).
 */
export function sourceRefs(from: string | undefined, stated: Stated[], request: string): { s: number[]; a: number[] } {
  const words = tokensOf(request);
  return namedBy(from, placeStatements(stated, words), words);
}

export function checkRequirements(input: EngineInput): EngineFinding[] {
  const findings: EngineFinding[] = [];
  const values = input.values ?? [];
  const usesSources = input.requirements.some((r) => r.from?.trim());
  const text = plain(input.request);
  const request = spansOf(input.request);
  const words = request.map((t) => t.w);
  // 1. Every quote is in the request (placed where its words stand)…
  const placed = placeStatements(input.stated, words);
  const sourcesOf = (from: string | undefined) => namedBy(from, placed, words);
  // A list that names no sources and states nothing is one a person wrote, or an older one: it stands as written.
  if (!input.stated.length) {
    if (usesSources && input.requirements.length) findings.push({ refs: [], kind: "not-listed", rewrite: true, problem: "What the request states was not listed (no STATED lines), so the requirements cannot be held to it.", fix: "List every statement of the request as a STATED line, and name them as the sources." });
  } else {
    const covered = new Array<boolean>(words.length).fill(false);
    for (const [a, b] of placed.values()) for (let i = a; i < b; i++) covered[i] = true;
    for (const s of input.stated) if (!placed.has(s.n)) findings.push({ refs: [`S${s.n}`], kind: "not-in-request", rewrite: true, problem: `S${s.n} quotes “${cut(s.quote)}”, and those words are not in the request.`, fix: "Copy the words of the request exactly, or take the line out." });
    // …and together they cover it: words of the request that no statement quotes. One word ("never", "not", "only",
    // a number) changes what is asked; only words that join statements ("and", "then") and list numbers may be left out.
    const listNumber = (i: number) => /^\d+$/.test(words[i]!) && /(?:^|[.!?:;\n(])\s*$/.test(text.slice(0, request[i]!.at)) && /^[.)]/.test(text.slice(request[i]!.end));
    for (let i = 0; i < words.length; ) {
      if (covered[i]) { i++; continue; }
      let j = i;
      while (j < words.length && !covered[j]) j++;
      const gap = request.slice(i, j);
      if (gap.some((t, k) => !FILLER.has(t.w) && !listNumber(i + k))) findings.push({ refs: [], kind: "not-covered", rewrite: true, problem: `No STATED line quotes this part of the request: “${cut(text.slice(gap[0]!.at, gap.at(-1)!.end), 160)}”.`, fix: "List it as a statement (or as context, if it asks for nothing to be built)." });
      i = j;
    }
  }
  const reqs = input.requirements.map((r, i) => ({ id: `R${i + 1}`, ...r, refs: sourcesOf(r.from) }));
  if (input.stated.length) {
    const valueSources = values.map((v) => sourcesOf(v.from).s);
    const real = input.stated.filter((s) => placed.has(s.n));
    // 2. Every statement that asks for something has a requirement.
    for (const s of real) {
      if (s.context) continue;
      if (reqs.length && !reqs.some((r) => r.refs.s.includes(s.n))) findings.push({ refs: [`S${s.n}`], kind: "no-requirement", rewrite: true, problem: `No requirement comes from S${s.n}, “${cut(s.quote)}”.`, fix: `Write the requirement that states it, with from: S${s.n}.` });
    }
    // 3. Every figure of a statement is one its words give, and reaches a named value.
    for (const s of real) {
      const inQuote = wordFigures(s.quote);
      const timed = timedIn(inQuote);
      if (s.context) {
        // Words that give a rate or a period ("every 500 ms") ask for something to be built; a rate of 1 kHz and more
        // is a board's clock, and one span of time is as often the person's own ("stuck on this for 2 hours").
        const asks = timedIn(inQuote, true).filter((r) => unitOf(r.unit)!.dim === "time" || r.value < 1000);
        if (asks.length) findings.push({ refs: [`S${s.n}`], kind: "context-figure", rewrite: true, problem: `S${s.n} is listed as context, and its words “${cut(s.quote)}” give the figure ${said(asks[0]!)}, which is something the device does.`, fix: `List S${s.n} with that figure (S${s.n} | "…" | ${said(asks[0]!)}), and write the requirement that states it.` });
        continue;
      }
      if (s.unread) { findings.push({ refs: [`S${s.n}`], kind: "figure-unread", rewrite: true, problem: `S${s.n} gives its figure as “${cut(s.unread, 60)}”, which is not a number with a unit.`, fix: "Write the figure the words give as a number and its unit (500 ms, 2 Hz), a dash (-) when they give none, or context when they ask for nothing to be built." }); continue; }
      if (!s.figure) {
        if (timed.length) findings.push({ refs: [`S${s.n}`], kind: "figure-unstated", rewrite: true, problem: `S${s.n} quotes “${cut(s.quote)}”, which gives the figure ${said(timed[0]!)}, and S${s.n} states no figure.`, fix: `Give it as the figure (S${s.n} | "…" | ${said(timed[0]!)}), and declare a named value that carries it, with from: S${s.n}; or mark the line context if its words ask for nothing to be built (the board's clock, the person's own time).` });
        continue;
      }
      const stated = said(s.figure);
      if (GIVES_FIGURE.test(plain(s.quote)) && !inWords(s.figure, inQuote)) {
        const give = timed.length ? `give ${[...new Set(timed.map(said))].join(", ")}` : inQuote.numbers.length ? `give the number${inQuote.numbers.length === 1 ? "" : "s"} ${[...new Set(inQuote.numbers)].join(", ")}` : "give no figure";
        findings.push({ refs: [`S${s.n}`], kind: "figure-not-quoted", rewrite: true, problem: `S${s.n} gives the figure ${stated}, and its words “${cut(s.quote)}” ${give}: the figure is not in the quoted words.`, fix: "Give the figure the words give (the same number in its unit, or a rate as its period). A figure the person did not give is a question for them." });
      }
      const from = values.filter((_, i) => valueSources[i]!.includes(s.n));
      if (!from.length) { findings.push({ refs: [`S${s.n}`], kind: "figure-lost", rewrite: true, problem: `S${s.n} gives the figure ${stated}, and no named value carries it.`, fix: `Declare it as a VALUE line ending with from: S${s.n}, and use that name in the requirement.` }); continue; }
      const read = from.map(figureOfValue);
      if (!read.some((f) => f && carries(f, s.figure!))) {
        const unitless = Boolean(scaleOf(s.figure.unit)) && read.some((f) => f && !f.unit);
        findings.push({ refs: [`S${s.n}`, ...from.map((v) => v.name)], kind: "figure-changed", rewrite: true, problem: `S${s.n} gives the figure ${stated}, and the value that names it as its source is ${from.map((v) => `${v.name} = ${v.value}${v.unit ? ` ${v.unit}` : ""}`).join(", ")}, which is not that figure${unitless ? " (a value with no unit carries no figure with a unit)" : ""}.`, fix: `Give the value the figure of the request (or its exact reciprocal, a rate as its period)${unitless ? " with its unit" : ""}, and derive any other figure from it in a requirement.` });
      }
    }
    // …and a time or rate a requirement writes out is one a named value carries, so that it too is held to the
    // request: "led0 toggles every 300 ms" from "twice a second" adds a figure nobody gave.
    const carried = [...values.map(figureOfValue), ...real.map((s) => s.figure)].filter((f): f is Figure => Boolean(f));
    for (const r of reqs) {
      // A time of 0 ("off at 0 ms") is where time starts, not a figure anybody gives.
      const loose = wordFigures(`${r.title}. ${r.statement}`).groups.filter((g) => g.some((f) => unitOf(f.unit) && f.value !== 0) && !g.some((f) => carried.some((c) => carries(c, f))));
      if (loose.length) findings.push({ refs: [r.id], kind: "figure-literal", rewrite: true, problem: `${r.id} gives ${loose.map((g) => said(g[0]!)).join(", ")}, which no named value carries, so the request does not hold ${loose.length === 1 ? "it" : "them"}.`, fix: "Use the named value for it, or declare it as a VALUE line with the statement or answer it comes from." });
    }
  }
  // Every answer that asks for something has a requirement.
  const context = new Set(input.contextAnswers ?? []);
  for (let a = 1; a <= (input.answers ?? 0); a++) {
    if (context.has(a)) continue;
    if (usesSources && reqs.length && !reqs.some((r) => r.refs.a.includes(a))) findings.push({ refs: [`A${a}`], kind: "no-requirement", rewrite: true, problem: `No requirement comes from the answer A${a}.`, fix: `Write the requirement that states what was answered, with from: A${a}; or mark the answer as context if it asks for nothing to be built.` });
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

/** The languages whose words for figures these rules read, for a person reading a note. */
export const FIGURE_LANGUAGES = "English, Spanish, French, German, Italian, Portuguese, Dutch, Russian, Hindi, Chinese, Japanese and Korean";

/**
 * What the rules could not decide, said plainly so the agent checks it itself: a statement in a language whose words
 * these rules do not read, which states a figure they cannot find in its words. The figure is taken as stated (a
 * finding would send back a list that is right); figures written in digits with a unit are checked in any language.
 */
export function figureNotes(input: EngineInput): string[] {
  const words = tokensOf(input.request);
  const placed = placeStatements(input.stated, words);
  const notes: string[] = [];
  for (const s of input.stated) {
    if (!placed.has(s.n) || s.context || !s.figure || partsReadable(s.quote)) continue;
    if (inWords(s.figure, wordFigures(s.quote))) continue;
    notes.push(`S${s.n}'s figure ${said(s.figure)} is taken as stated: Deployable reads figures written in digits with a unit, and in words of ${FIGURE_LANGUAGES}, and could not read one in “${cut(s.quote)}”. Check that it is the figure the person gave.`);
  }
  return notes;
}

/** The findings as lines for the model that wrote the requirements. */
export function findingsForModel(findings: EngineFinding[]): string {
  return findings.map((f) => `- ${f.problem}${f.fix ? ` ${f.fix}` : ""}`).join("\n");
}

/** A source field with each statement followed by the words it quotes (S1 "…"), for provenance.ts and for a person. */
export function withQuotes(from: string, stated: Stated[], request: string): string {
  const req = tokensOf(request);
  let out = "";
  let last = 0;
  for (const r of refsIn(from)) {
    if (r.letter !== "S") continue;
    const named = r.ns.map((n) => {
      const s = stated.find((x) => x.n === n);
      return s && placesOf(tokensOf(s.quote), req).length ? `S${s.n} "${s.quote.replace(/["“”«»]/g, "'")}"` : `S${n}`;
    });
    out += from.slice(last, r.index) + named.join(", ");
    last = r.index + r.length;
  }
  return out + from.slice(last);
}
