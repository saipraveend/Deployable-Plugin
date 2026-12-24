import { describe, expect, it } from "vitest";
import { asked, carries, checkRequirements, figureOfValue, parseStated, readFigure, readSource, refsOf, sourceRefs, withQuotes, type EngineInput } from "./rules.js";

const st = (...lines: string[]) => parseStated(lines.map((l) => `STATED: ${l}`).join("\n"));
const kinds = (input: EngineInput) => checkRequirements(input).map((f) => f.kind).sort();
const problems = (input: EngineInput) => checkRequirements(input).map((f) => f.problem);
const req = (from: string, statement = "led0 completes a cycle every BLINK_PERIOD_MS") => ({ title: "R", statement, from });

describe("the words of the request a list leaves out (REQ-9)", () => {
  it("reports one word that changes what is asked: a negation, a condition, a number", () => {
    const never = { request: "Blink the LED twice a second. Never print anything.", stated: st('S1 | "Blink the LED twice a second" | 2 Hz', 'S2 | "print anything" | -'), requirements: [req("S1"), req("S2", "The LED state is printed")], values: [{ name: "BLINK_PERIOD_MS", value: "500", unit: "ms", from: "S1" }] };
    expect(problems(never)).toContainEqual(expect.stringContaining("“Never”"));
    const whileHeld = { request: "Blink the LED twice a second while the button is held", stated: st('S1 | "Blink the LED twice a second" | 2 Hz', 'S2 | "the button is held" | -'), requirements: [req("S1, S2")], values: [{ name: "BLINK_PERIOD_MS", value: "500", unit: "ms", from: "S1" }] };
    expect(problems(whileHeld)).toContainEqual(expect.stringContaining("“while”"));
  });
  it("lets joining words, greetings and list numbers go unquoted", () => {
    const values = [{ name: "BLINK_PERIOD_MS", value: "500", unit: "ms", from: "S1" }];
    expect(kinds({ request: "Hi! Blink the LED twice a second, and then print hi.", stated: st('S1 | "Blink the LED twice a second" | 2 Hz', 'S2 | "print hi" | -'), requirements: [req("S1"), req("S2", "hi is printed")], values })).toEqual([]);
    expect(kinds({ request: "1. Blink the LED twice a second.\n2) Print hi.", stated: st('S1 | "Blink the LED twice a second" | 2 Hz', 'S2 | "Print hi" | -'), requirements: [req("S1"), req("S2", "hi is printed")], values })).toEqual([]);
  });
});

describe("words listed as context (REQ-10)", () => {
  it("may not hide a figure the device is to keep", () => {
    const input = { request: "Blink the LED twice a second and print the count every 500 ms", stated: st('S1 | "Blink the LED twice a second" | 2 Hz', 'S2 | "and print the count every 500 ms" | context'), requirements: [req("S1")], values: [{ name: "BLINK_PERIOD_MS", value: "500", unit: "ms", from: "S1" }] };
    expect(kinds(input)).toEqual(["context-figure"]);
  });
  it("still sets aside the board, the platform and its clock", () => {
    const input = { request: "Zephyr 4.1 on my 170 MHz board, no board yet. Blink the LED twice a second.", stated: st('S1 | "Zephyr 4.1 on my 170 MHz board, no board yet." | context', 'S2 | "Blink the LED twice a second" | 2 Hz'), requirements: [req("S2")], values: [{ name: "BLINK_PERIOD_MS", value: "500", unit: "ms", from: "S2" }] };
    expect(kinds(input)).toEqual([]);
  });
});

describe("words the request says twice (REQ-11)", () => {
  const request = "Blink the LED. Wait 2 s. Blink the LED.";
  const values = [{ name: "WAIT_MS", value: "2000", unit: "ms", from: "S2" }];
  it("are covered by two statements that quote them", () => {
    expect(kinds({ request, stated: st('S1 | "Blink the LED" | -', 'S2 | "Wait 2 s" | 2 s', 'S3 | "Blink the LED" | -'), requirements: [req("S1, S2, S3", "led0 blinks, waits WAIT_MS, blinks")], values })).toEqual([]);
  });
  it("are not covered by one", () => {
    expect(kinds({ request, stated: st('S1 | "Blink the LED" | -', 'S2 | "Wait 2 s" | 2 s'), requirements: [req("S1, S2", "led0 blinks, waits WAIT_MS")], values })).toEqual(["not-covered"]);
  });
});

describe("a request in a language written without spaces (REQ-12)", () => {
  const request = "让LED每秒闪烁两次，并且每500毫秒打印计数。";
  const values = [{ name: "BLINK_PERIOD_MS", value: "500", unit: "ms", from: "S1" }, { name: "PRINT_MS", value: "500", unit: "ms", from: "S2" }];
  it("is quoted by parts of a clause", () => {
    const stated = st('S1 | "LED每秒闪烁两次" | 2 Hz', 'S2 | "每500毫秒打印计数" | 500 ms');
    expect(kinds({ request, stated, requirements: [req("S1"), req("S2", "计数每 PRINT_MS 打印")], values })).toEqual([]);
    expect(asked(readSource(withQuotes("S1", stated, request), request, 0))).toBe(true);
  });
  it("still holds the quotes to its characters", () => {
    expect(kinds({ request, stated: st('S1 | "LED每秒闪烁三次" | 3 Hz', 'S2 | "每500毫秒打印计数" | 500 ms'), requirements: [req("S1"), req("S2", "x")], values })).toContain("not-in-request");
    expect(kinds({ request, stated: st('S1 | "LED每秒闪烁两次" | 2 Hz', 'S2 | "每500毫秒" | 500 ms'), requirements: [req("S1"), req("S2", "x")], values })).toEqual(["not-covered"]);
  });
});

describe("long statements and long lists (REQ-13)", () => {
  it("are read whole: a statement of 450 characters, and 32 statements", () => {
    const long = `Blink the LED ${Array.from({ length: 70 }, (_, i) => `step${i}`).join(" ")} end`;
    expect(long.length).toBeGreaterThan(400);
    const stated = st(`S1 | "${long}" | -`);
    expect(kinds({ request: long, stated, requirements: [req("S1", "led0 does the steps")] })).toEqual([]);
    expect(asked(readSource(withQuotes("S1", stated, long), long, 0))).toBe(true);
    const many = Array.from({ length: 32 }, (_, i) => `word${i} thing${i}`);
    const input = { request: many.join(". "), stated: st(...many.map((w, i) => `S${i + 1} | "${w}" | -`)), requirements: [req(`S1-S32`, "all of it")] };
    expect(kinds(input)).toEqual([]);
    expect(kinds({ ...input, requirements: [req("S1-S31", "all but one")] })).toEqual(["no-requirement"]);
  });
});

describe("figures as people and models write them (REQ-14)", () => {
  it("reads thousands marks, unit spellings, and figures in words", () => {
    expect(readFigure("1,000 ms")).toEqual({ value: 1000, unit: "ms" });
    expect(readFigure("115,200 baud")).toEqual({ value: 115200, unit: "baud" });
    expect(readFigure("1,5 s")).toEqual({ value: 1.5, unit: "s" });
    expect(readFigure("every 500 ms")).toEqual({ value: 500, unit: "ms" });
    expect(readFigure("twice a second")).toEqual({ value: 2, unit: "Hz" });
    for (const [a, b] of [["500 msec", "0.5 s"], ["2 secs", "2000 ms"], ["10 μs", "10 µs"], ["3 /sec", "3 Hz"], ["2 mins", "120 s"], ["4 times per second", "250 ms"]]) expect(carries(readFigure(a!)!, readFigure(b!)!), `${a} = ${b}`).toBe(true);
  });
  it("keeps mHz and MHz apart", () => {
    expect(carries({ value: 1000, unit: "s" }, { value: 1, unit: "mHz" })).toBe(true);
    expect(carries({ value: 1, unit: "us" }, { value: 1, unit: "MHz" })).toBe(true);
    expect(carries({ value: 1000, unit: "s" }, { value: 1, unit: "MHz" })).toBe(false);
  });
  it("takes a period rounded to the unit it is written in, and nothing further off", () => {
    expect(carries({ value: 333, unit: "ms" }, { value: 3, unit: "Hz" })).toBe(true);
    expect(carries({ value: 334, unit: "ms" }, { value: 3, unit: "Hz" })).toBe(true);
    expect(carries({ value: 333.3, unit: "ms" }, { value: 3, unit: "Hz" })).toBe(true);
    expect(carries({ value: 300, unit: "ms" }, { value: 3, unit: "Hz" })).toBe(false);
    expect(carries({ value: 499, unit: "ms" }, { value: 2, unit: "Hz" })).toBe(false);
    expect(carries({ value: 1, unit: "s" }, { value: 1001, unit: "ms" })).toBe(false);
  });
  it("does not take a value with no unit for a time or a rate, unless its name gives one", () => {
    expect(carries({ value: 2, unit: "" }, { value: 2, unit: "Hz" })).toBe(false);
    const input = (value: string, name = "BLINK_PERIOD", unit?: string) => ({ request: "Blink the LED twice a second", stated: st('S1 | "Blink the LED twice a second" | 2 Hz'), requirements: [req("S1", `led0 toggles every ${name}`)], values: [{ name, value, ...(unit ? { unit } : {}), from: "S1" }] });
    expect(kinds(input("2"))).toEqual(["figure-changed"]);
    expect(problems(input("2"))[0]).toContain("no unit");
    expect(kinds(input("2", "BLINK_PERIOD_MS"))).toEqual(["figure-changed"]);
    expect(kinds(input("500", "BLINK_PERIOD_MS"))).toEqual([]);
    expect(kinds(input("500 ms"))).toEqual([]);
    expect(kinds(input("500", "BLINK_PERIOD", "msec"))).toEqual([]);
  });
  it("reads a value's unit from the value, its unit field or its name, for a figure given later", () => {
    expect(figureOfValue({ name: "BLINK_PERIOD_MS", value: "500" })).toEqual({ value: 500, unit: "ms" });
    expect(figureOfValue({ name: "BLINK", value: "0.5 s" })).toEqual({ value: 0.5, unit: "s" });
    expect(figureOfValue({ name: "RATE", value: "0x1F4", unit: "ms" })).toEqual({ value: 500, unit: "ms" });
    expect(figureOfValue({ name: "BLINK_PERIOD_MS", value: "BLINK_HALF_MS * 2" })).toBeUndefined();
    // A check expecting a 333 ms period is not held to BLINK_PERIOD_MS = 500.
    expect(carries({ value: 333, unit: "ms" }, figureOfValue({ name: "BLINK_PERIOD_MS", value: "500" })!)).toBe(false);
  });
  it("lets a list that writes 1,000 ms pass", () => {
    expect(kinds({ request: "Print the count every 1,000 ms", stated: st('S1 | "Print the count every 1,000 ms" | 1,000 ms'), requirements: [req("S1", "The count is printed every PRINT_MS")], values: [{ name: "PRINT_MS", value: "1000", unit: "ms", from: "S1" }] })).toEqual([]);
  });
});

describe("an answer that asks for nothing to be built (REQ-15)", () => {
  const input = { request: "Blink the LED twice a second", answers: 2, stated: st('S1 | "Blink the LED twice a second" | 2 Hz'), requirements: [req("S1"), req("A2", "led0 starts on")], values: [{ name: "BLINK_PERIOD_MS", value: "500", unit: "ms", from: "S1" }] };
  it("needs no requirement when it is marked as context", () => {
    expect(kinds({ ...input, contextAnswers: [1] })).toEqual([]);
  });
  it("still needs one when it is not", () => {
    expect(problems(input)).toEqual(["No requirement comes from the answer A1."]);
    expect(problems({ ...input, contextAnswers: [2] })).toEqual(["No requirement comes from the answer A1."]);
  });
});

describe("source references (REQ-26)", () => {
  it("are read in either case, and as ranges", () => {
    expect(refsOf("s1")).toEqual({ s: [1], a: [] });
    for (const range of ["S1-S3", "S1–S3", "S1..S3", "S1 to S3", "S1-3"]) expect(refsOf(range), range).toEqual({ s: [1, 2, 3], a: [] });
    expect(refsOf("S1 - A2")).toEqual({ s: [1], a: [2] });
    expect(refsOf("A1, a2")).toEqual({ s: [], a: [1, 2] });
  });
  it("are not read out of ordinary words", () => {
    expect(refsOf("S1 (a 2 Hz blink)")).toEqual({ s: [1], a: [] });
    expect(refsOf("led0 at 3 Hz")).toEqual({ s: [], a: [] });
  });
  it("cover every statement of a range", () => {
    const request = "Blink the LED. Print hi. Beep once.";
    const stated = st('S1 | "Blink the LED" | -', 'S2 | "Print hi" | -', 'S3 | "Beep once" | -');
    expect(kinds({ request, stated, requirements: [req("S1-S3", "all three")] })).toEqual([]);
    expect(withQuotes("S1–S2", stated, request)).toBe(`S1 "Blink the LED", S2 "Print hi"`);
  });
});

describe("a requirement whose source quotes the request (REQ-27)", () => {
  const base = { request: "Blink the LED twice a second", stated: st('S1 | "Blink the LED twice a second" | 2 Hz') };
  it("counts for the statement whose words it quotes", () => {
    expect(kinds({ ...base, requirements: [req('"Blink the LED twice a second"')], values: [{ name: "BLINK_PERIOD_MS", value: "500", unit: "ms", from: '"twice a second"' }] })).toEqual([]);
  });
  it("names the statements it quotes, for the rule that sets aside a requirement drawn only from context", () => {
    const request = "Zephyr, no board yet. Blink the LED twice a second.";
    const stated = st('S1 | "Zephyr, no board yet." | context', 'S2 | "Blink the LED twice a second" | 2 Hz');
    expect(sourceRefs('"no board yet"', stated, request)).toEqual({ s: [1], a: [] });
    expect(sourceRefs("S2, A1", stated, request)).toEqual({ s: [2], a: [1] });
    expect(sourceRefs('"three times a second"', stated, request)).toEqual({ s: [], a: [] });
  });
  it("counts for nothing when the words are not in the request", () => {
    expect(kinds({ ...base, requirements: [req('"Blink the LED three times a second"')], values: [{ name: "BLINK_PERIOD_MS", value: "500", unit: "ms", from: "S1" }] })).toEqual(["no-requirement"]);
  });
});

describe("a stated figure and the words it is said to come from (SIG-11)", () => {
  const check = (quote: string, figure: string, value?: { value: string; unit: string }) => kinds({ request: `${quote}.`, stated: st(`S1 | "${quote}" | ${figure}`), requirements: [req("S1", "as stated")], values: [{ name: "FIGURE", ...(value ?? { value: "1", unit: "s" }), from: "S1" }] });
  it("must be a figure the words give", () => {
    expect(check("print a counter once a second", "5 s", { value: "5000", unit: "ms" })).toEqual(["figure-not-quoted"]);
    expect(check("blink every 500 ms", "5 s", { value: "5", unit: "s" })).toEqual(["figure-not-quoted"]);
    expect(check("Blink the LED twice a second", "250 ms", { value: "250", unit: "ms" })).toEqual(["figure-not-quoted"]);
    expect(check("blink 3 times every 2 seconds", "3 Hz", { value: "3", unit: "Hz" })).toEqual(["figure-not-quoted"]);
    expect(check("press the button twice", "2 s", { value: "2", unit: "s" })).toEqual(["figure-not-quoted"]);
  });
  it("may be that figure in another unit, or a rate as its period", () => {
    expect(check("print a counter once a second", "1 s")).toEqual([]);
    expect(check("print a counter once a second", "1 Hz", { value: "1000", unit: "ms" })).toEqual([]);
    expect(check("Blink the LED twice a second", "2 Hz", { value: "500", unit: "ms" })).toEqual([]);
    expect(check("Blink the LED twice a second", "500 ms", { value: "500", unit: "ms" })).toEqual([]);
    expect(check("Blink the LED three full cycles a second", "3 Hz", { value: "333", unit: "ms" })).toEqual([]);
    expect(check("Blink the LED four times a second", "4 Hz", { value: "250", unit: "ms" })).toEqual([]);
    expect(check("blink 3 times every 2 seconds", "2 s", { value: "2000", unit: "ms" })).toEqual([]);
    expect(check("blink 3 times every 2 seconds", "3 times", { value: "3", unit: "times" })).toEqual([]);
    expect(check("blink every half second", "500 ms", { value: "500", unit: "ms" })).toEqual([]);
    expect(check("blinke alle 500 Millisekunden", "0.5 s", { value: "500", unit: "ms" })).toEqual([]);
    expect(check("每500毫秒打印计数", "500 ms", { value: "500", unit: "ms" })).toEqual([]);
  });
  it("is not checked where the words give no figure to compare it with", () => {
    expect(check("blink LED2 quickly", "5 Hz", { value: "200", unit: "ms" })).toEqual([]);
  });
  it("is asked for where the words give one and the line states none", () => {
    expect(kinds({ request: "blink every 500 ms", stated: st('S1 | "blink every 500 ms" | -'), requirements: [req("S1")] })).toEqual(["figure-unstated"]);
    expect(kinds({ request: "blink 3 times when pressed", stated: st('S1 | "blink 3 times when pressed" | -'), requirements: [req("S1", "led0 blinks 3 times on each press of sw0")] })).toEqual([]);
  });
  it("is written as a number and a unit", () => {
    expect(kinds({ request: "blink fast", stated: st('S1 | "blink fast" | fast'), requirements: [req("S1")] })).toEqual(["figure-unread"]);
    for (const none of ["-", "—", "none", "n/a", ""]) expect(kinds({ request: "blink fast", stated: st(`S1 | "blink fast" | ${none}`), requirements: [req("S1")] }), none).toEqual([]);
  });
});

describe("a figure a requirement writes out (REQ-6)", () => {
  const base = { request: "Blink the LED twice a second", stated: st('S1 | "Blink the LED twice a second" | 2 Hz'), values: [{ name: "BLINK_PERIOD_MS", value: "500", unit: "ms", from: "S1" }, { name: "BLINK_HALF_MS", value: "250", unit: "ms", from: "S1" }] };
  it("is one a named value carries", () => {
    expect(kinds({ ...base, requirements: [req("S1", "led0 toggles every 300 ms")] })).toEqual(["figure-literal"]);
    expect(kinds({ ...base, requirements: [req("S1", "led0 blinks once per second")] })).toEqual(["figure-literal"]);
  });
  it("passes when a value or the statement's own figure carries it", () => {
    expect(kinds({ ...base, requirements: [req("S1", "led0 toggles every 250 ms (BLINK_HALF_MS), a full cycle every 500 ms")] })).toEqual([]);
    expect(kinds({ ...base, requirements: [req("S1", "led0 completes two on-off cycles every second, at 2 Hz")] })).toEqual([]);
    expect(kinds({ ...base, requirements: [req("S1", "led0 changes on every BLINK_HALF_MS; led0 is on for the first half of each period")] })).toEqual([]);
  });
});

describe("the figure rules on plans people and models write", () => {
  const plan = (request: string, stated: string[], statements: string[], values: { name: string; value: string; unit?: string; from: string }[] = []) => kinds({ request, stated: st(...stated), requirements: statements.map((s, i) => req(`S${i + 1}`, s)), values });
  it("pass the firmware skill's example", () => {
    const request = "Zephyr, no board yet. Blink the LED twice a second and print a counter once a second.";
    const stated = st('S1 | "Zephyr, no board yet." | context', 'S2 | "Blink the LED twice a second" | 2 Hz', 'S3 | "print a counter once a second" | 1 Hz');
    const requirements = [{ title: "Blink", statement: "led0 completes a full on-off cycle every BLINK_PERIOD_MS.", from: "S2, A1" }, { title: "Counter", statement: "A line with the counter is printed every PRINT_PERIOD_MS.", from: "S3" }];
    expect(kinds({ request, answers: 1, stated, requirements, values: [{ name: "BLINK_PERIOD_MS", value: "500", unit: "ms", from: "S2" }, { name: "PRINT_PERIOD_MS", value: "1000", unit: "ms", from: "S3" }] })).toEqual([]);
  });
  it("pass a debounce, a threshold, a fade and a heartbeat", () => {
    expect(plan("Toggle the LED on every button press, debounced at 50ms.", ['S1 | "Toggle the LED on every button press, debounced at 50ms" | 50 ms'], ["Each press of sw0 toggles led0 once; bounces within DEBOUNCE_MS (50 ms) of an edge are ignored."], [{ name: "DEBOUNCE_MS", value: "50", unit: "ms", from: "S1" }])).toEqual([]);
    expect(plan("Turn on the LED when the sensor reads more than 1.5 volts.", ['S1 | "Turn on the LED when the sensor reads more than 1.5 volts" | 1.5 V'], ["led0 is on while ain0 reads more than THRESHOLD_MV (1500 mV)."], [{ name: "THRESHOLD_MV", value: "1500", unit: "mV", from: "S1" }])).toEqual([]);
    expect(plan("Fade the LED in and out over 2 seconds.", ['S1 | "Fade the LED in and out over 2 seconds" | 2 s'], ["pwm_led0's duty goes from 0 % to 100 % and back over FADE_PERIOD_MS, with a PWM period of PWM_PERIOD_US."], [{ name: "FADE_PERIOD_MS", value: "2000", unit: "ms", from: "S1" }, { name: "PWM_PERIOD_US", value: "1000", unit: "us", from: "own" }])).toEqual([]);
    expect(plan("Add a heartbeat: a short 100 ms blink every 2 seconds.", ['S1 | "Add a heartbeat: a short 100 ms blink every 2 seconds" | 2 s'], ["led0 is on for HEARTBEAT_ON_MS once every HEARTBEAT_PERIOD_MS."], [{ name: "HEARTBEAT_PERIOD_MS", value: "2000", unit: "ms", from: "S1" }, { name: "HEARTBEAT_ON_MS", value: "100", unit: "ms", from: "S1" }])).toEqual([]);
  });
  it("do not take 0 ms, where time starts, for a figure nobody gave", () => {
    const values = [{ name: "TOGGLE_MS", value: "500", unit: "ms", from: "S1" }];
    expect(plan("Toggle the LED every 500 ms.", ['S1 | "Toggle the LED every 500 ms" | 500 ms'], ["led0 is off at 0 ms and toggles every TOGGLE_MS."], values)).toEqual([]);
    expect(plan("Toggle the LED every 500 ms.", ['S1 | "Toggle the LED every 500 ms" | 500 ms'], ["led0 is off at 0 ms and toggles every 300 ms."], values)).toEqual(["figure-literal"]);
    // A rate of 0 has no period: 1 / 0 is no figure that a value can carry.
    expect(carries({ value: 5, unit: "ms" }, { value: 0, unit: "Hz" })).toBe(false);
  });
  it("do not read a count of parts as a count in a span", () => {
    expect(plan("Toggle both LEDs once a second.", ['S1 | "Toggle both LEDs once a second" | 1 Hz'], ["Each of the 2 LEDs toggles once a second: led0 and led1 change every TOGGLE_MS."], [{ name: "TOGGLE_MS", value: "1000", unit: "ms", from: "S1" }])).toEqual([]);
    const lampTest = (figure: string) => plan("At start-up, light the 3 LEDs for a second.", [`S1 | "At start-up, light the 3 LEDs for a second" | ${figure}`], ["led0, led1 and led2 are on for LAMP_TEST_MS after start-up."], [{ name: "LAMP_TEST_MS", value: "1000", unit: "ms", from: "S1" }]);
    expect(lampTest("1 s")).toEqual([]);
    expect(lampTest("3 Hz")).toContain("figure-not-quoted");
  });
  it("read halves, fractions and a couple of seconds as people write them", () => {
    const one = (quote: string, figure: string, ms: string) => plan(`${quote}.`, [`S1 | "${quote}" | ${figure}`], ["led0 toggles every TOGGLE_MS."], [{ name: "TOGGLE_MS", value: ms, unit: "ms", from: "S1" }]);
    expect(one("Toggle the LED every second and a half", "1.5 s", "1500")).toEqual([]);
    expect(one("Blink every one and a half seconds", "1.5 s", "1500")).toEqual([]);
    expect(one("Blink every 1/2 second", "500 ms", "500")).toEqual([]);
    expect(one("Print hello every couple of seconds", "2 s", "2000")).toEqual([]);
    // Still held to the words: a second and a half is not a second, and a couple of seconds asks for no figure.
    expect(one("Toggle the LED every second and a half", "1 s", "1000")).toEqual(["figure-not-quoted"]);
    expect(plan("Print hello every couple of seconds.", ['S1 | "Print hello every couple of seconds" | -'], ["hello is printed now and then."])).toEqual([]);
  });
  it("say a board's line marked with a dash may be context", () => {
    const f = checkRequirements({ request: "My board runs at 170 MHz. Blink the LED.", stated: st('S1 | "My board runs at 170 MHz." | -', 'S2 | "Blink the LED" | -'), requirements: [req("S1, S2", "led0 blinks")] });
    expect(f.map((x) => x.kind)).toEqual(["figure-unstated"]);
    expect(f[0]!.fix).toContain("mark the line context");
  });
  it("do not read every second press as a period", () => {
    expect(plan("Toggle the LED on every second press of the button.", ['S1 | "Toggle the LED on every second press of the button" | -'], ["led0 changes state on every second press of sw0."])).toEqual([]);
    expect(plan("Toggle the LED every second.", ['S1 | "Toggle the LED every second" | -'], ["led0 changes state every TOGGLE_MS."])).toEqual(["figure-unstated"]);
  });
  it("read a count in a span written without spaces", () => {
    const request = "让LED每秒闪烁两次，并且每500毫秒打印一次计数。";
    const stated = st('S1 | "LED每秒闪烁两次" | 2 Hz', 'S2 | "每500毫秒打印一次计数" | 500 ms');
    const values = [{ name: "BLINK_PERIOD_MS", value: "500", unit: "ms", from: "S1" }, { name: "PRINT_MS", value: "500", unit: "ms", from: "S2" }];
    const titled = (title: string) => kinds({ request, stated, requirements: [{ title, statement: "led0 每 BLINK_PERIOD_MS 完成一次亮灭。", from: "S1" }, { title: "打印计数", statement: "每 PRINT_MS 打印一次计数。", from: "S2" }], values });
    expect(titled("每秒闪烁两次")).toEqual([]);
    expect(titled("每秒闪烁三次")).toEqual(["figure-literal"]);
    const japanese = (title: string) => kinds({ request: "LEDを1秒に2回点滅させて", stated: st('S1 | "LEDを1秒に2回点滅させて" | 2 Hz'), requirements: [{ title, statement: "led0 は BLINK_PERIOD_MS ごとに点滅する", from: "S1" }], values: values.slice(0, 1) });
    expect(japanese("1秒に2回点滅")).toEqual([]);
    expect(japanese("毎秒2回点滅")).toEqual([]);
    expect(japanese("毎秒5回点滅")).toEqual(["figure-literal"]);
  });
  it("leave a span of the person's own in context, and still catch what the device does again and again", () => {
    const blink = (first: string) => kinds({ request: `${first} Blink the LED once a second.`, stated: st(`S1 | "${first}" | context`, 'S2 | "Blink the LED once a second" | 1 Hz'), requirements: [req("S2")], values: [{ name: "BLINK_PERIOD_MS", value: "1000", unit: "ms", from: "S2" }] });
    expect(blink("I've been stuck on this for 2 hours.")).toEqual([]);
    expect(blink("Need this in 3 days for a demo.")).toEqual([]);
    expect(blink("Also print the count every 2 seconds.")).toEqual(["context-figure"]);
    expect(blink("Also beep twice a minute.")).toEqual(["context-figure"]);
  });
});
