import { describe, expect, it } from "vitest";
import { checkRequirements, figureNotes, parseStated } from "./reqengine.js";

/** One statement with the given figure, one requirement and one value from it: the findings the rules give. */
const kinds = (request: string, quote: string, figure: string, value = "500", unit = "ms") => {
  const stated = parseStated(`STATED: S1 | "${quote}" | ${figure}`);
  return checkRequirements({ request, stated, requirements: [{ title: "Blink", statement: "led0 completes a full on-off cycle every BLINK_PERIOD_MS.", from: "S1" }], values: [{ name: "BLINK_PERIOD_MS", value, unit, from: "S1" }] }).map((f) => f.kind);
};

describe("figures written in words, in the languages the rules read", () => {
  const twice: [string, string][] = [
    ["en", "Blink the LED twice a second"],
    ["es", "Parpadea el LED dos veces por segundo"],
    ["es", "Parpadea el LED 2 veces por segundo"],
    ["fr", "Fais clignoter la LED deux fois par seconde"],
    ["de", "Lass die LED zweimal pro Sekunde blinken"],
    ["de", "Lass die LED 2-mal pro Sekunde blinken"],
    ["de", "Lass die LED zwei Mal pro Sekunde blinken"],
    ["it", "Fai lampeggiare il LED due volte al secondo"],
    ["pt", "Pisque o LED duas vezes por segundo"],
    ["nl", "Laat de LED twee keer per seconde knipperen"],
    ["ru", "Мигай светодиодом два раза в секунду"],
    ["hi", "LED को हर सेकंड दो बार ब्लिंक करो"],
    ["hi", "LED को एक सेकंड में दो बार ब्लिंक करो"],
    ["hi", "LED को दो बार प्रति सेकंड ब्लिंक करो"],
    ["zh", "让LED每秒闪烁两次"],
    ["ja", "LEDを1秒に2回点滅させて"],
    ["ko", "LED를 1초에 두 번 깜박이고"],
    ["ko", "LED를 초당 2번 깜박이고"],
  ];
  it("read twice a second as 2 Hz, and as its period of 500 ms", () => {
    for (const [lang, q] of twice) {
      expect(kinds(q, q, "2 Hz"), `${lang}: ${q}`).toEqual([]);
      expect(kinds(q, q, "500 ms"), `${lang}: ${q}`).toEqual([]);
    }
  });
  it("hold the model to the figure the words give", () => {
    for (const [lang, q] of twice) expect(kinds(q, q, "3 Hz", "333", "ms"), `${lang}: ${q}`).toContain("figure-not-quoted");
  });
  it("ask for the figure when the statement gives none", () => {
    for (const [lang, q] of twice) expect(kinds(q, q, "-"), `${lang}: ${q}`).toContain("figure-unstated");
  });
  it("read periods: every second, every 500 ms, every half second", () => {
    const every: [string, string, string, string][] = [
      ["es", "imprime un contador cada segundo", "1 s", "1000"],
      ["es", "cambia el LED cada medio segundo", "500 ms", "500"],
      ["fr", "affiche un compteur toutes les secondes", "1 s", "1000"],
      ["fr", "change la LED toutes les 500 ms", "500 ms", "500"],
      ["de", "gib jede Sekunde einen Zähler aus", "1 s", "1000"],
      ["de", "schalte die LED jede halbe Sekunde um", "500 ms", "500"],
      ["it", "stampa un contatore ogni secondo", "1 s", "1000"],
      ["pt", "imprima um contador a cada segundo", "1 s", "1000"],
      ["nl", "print elke seconde een teller", "1 s", "1000"],
      ["ru", "печатай счётчик каждую секунду", "1 s", "1000"],
      ["ru", "печатай счётчик раз в секунду", "1 Hz", "1000"],
      ["hi", "हर सेकंड एक काउंटर प्रिंट करो", "1 s", "1000"],
      ["ko", "매초 카운터를 출력해 줘", "1 s", "1000"],
    ];
    for (const [lang, q, figure, ms] of every) {
      expect(kinds(q, q, figure, ms), `${lang}: ${q}`).toEqual([]);
      expect(kinds(q, q, "-", ms), `${lang}: ${q}`).toContain("figure-unstated");
    }
  });
  it("do not read an English word as a number of another language", () => {
    expect(kinds("Blink the LED due to the second button", "Blink the LED due to the second button", "-")).toEqual([]);
    expect(kinds("Print the cent value every second", "Print the cent value every second", "1 s", "1000")).toEqual([]);
  });
});

describe("words that join statements, in the languages the rules read", () => {
  it("need no statement of their own", () => {
    for (const [request, a, b] of [
      ["Parpadea el LED y imprime un contador.", "Parpadea el LED", "imprime un contador"],
      ["Fais clignoter la LED et affiche un compteur.", "Fais clignoter la LED", "affiche un compteur"],
      ["Lass die LED blinken und gib einen Zähler aus.", "Lass die LED blinken", "gib einen Zähler aus"],
      ["Мигай светодиодом и печатай счётчик.", "Мигай светодиодом", "печатай счётчик"],
      ["LED ब्लिंक करो और काउंटर प्रिंट करो", "LED ब्लिंक करो", "काउंटर प्रिंट करो"],
    ]) {
      const stated = parseStated(`STATED: S1 | "${a}" | -\nSTATED: S2 | "${b}" | -`);
      const f = checkRequirements({ request: request!, stated, requirements: [{ title: "A", statement: "led0 blinks", from: "S1" }, { title: "B", statement: "The count is printed", from: "S2" }] });
      expect(f.map((x) => x.kind), request).toEqual([]);
    }
  });
});

describe("figures in a language the rules do not read", () => {
  it("are taken as stated, and said so plainly instead of being refused", () => {
    const q = "Blinka lysdioden två gånger varje sekund";
    expect(kinds(q, q, "2 Hz")).toEqual([]);
    const notes = figureNotes({ request: q, stated: parseStated(`STATED: S1 | "${q}" | 2 Hz`), requirements: [] });
    expect(notes.join("\n")).toMatch(/S1.*taken as stated/);
  });
  it("are still checked when they are written in digits with a unit", () => {
    const q = "Blinka lysdioden var 500 ms";
    expect(kinds(q, q, "300 ms", "300")).toContain("figure-not-quoted");
  });
});
