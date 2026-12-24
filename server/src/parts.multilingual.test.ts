import { describe, expect, it } from "vitest";
import { declines, partsReadable, personsWords, unaskedKinds } from "./parts.js";

const request = "Blink the LED while the button is held.";
const added = (requirement: string, question: string, answer: string, declined?: boolean) =>
  unaskedKinds(requirement, personsWords({ request, answers: [{ question, answer, ...(declined ? { declined } : {}) }] }));
const WATCHDOG = "A watchdog resets the board if the loop stops feeding it";
const OFFER = "Should a watchdog reset the board if it hangs?";

describe("an answer that turns an offer down, in the languages people write in", () => {
  const no: Record<string, string[]> = {
    en: ["No", "No, thanks", "Nope", "No need", "Not needed, thanks", "I don't want it", "Thanks, no", "OK, no"],
    es: ["No", "No, gracias", "No hace falta", "No es necesario", "No lo necesito", "Nada, gracias", "No, por ahora no"],
    fr: ["Non", "Non, merci", "Pas besoin", "Non, pas nécessaire", "Non merci, ce n'est pas utile", "Je n'en ai pas besoin", "Nan"],
    de: ["Nein", "Nein danke", "Nicht nötig", "Brauche ich nicht", "Nö", "Nein, das ist nicht nötig", "Nein, brauchen wir nicht"],
    it: ["No", "No, grazie", "Non serve", "Non è necessario", "Non ne ho bisogno", "No grazie, va bene così"],
    pt: ["Não", "Não, obrigado", "Não precisa", "Não é necessário", "Nao, valeu"],
    nl: ["Nee", "Nee, dank je", "Niet nodig", "Nee hoor, niet nodig", "Hoeft niet"],
    ru: ["Нет", "Нет, спасибо", "Не нужно", "Не надо", "Нет, это не нужно"],
    hi: ["नहीं", "नहीं, धन्यवाद", "ज़रूरत नहीं", "इसकी ज़रूरत नहीं है", "नहीं चाहिए", "nahi, dhanyavaad"],
    zh: ["不用", "不需要", "不要", "不用了，谢谢", "不用了谢谢", "没有必要", "不必了"],
    ja: ["いいえ", "いらない", "不要です", "結構です", "いいえ、結構です", "必要ありません", "いりません"],
    ko: ["아니요", "필요 없어요", "아니요, 감사합니다", "필요없어요", "안 해도 돼요", "됐어요"],
  };
  for (const [lang, answers] of Object.entries(no)) {
    it(`reads ${lang}`, () => {
      for (const a of answers) {
        expect(declines(a), `${lang}: ${a}`).toBe(true);
        // The part the question offered does not count as asked for.
        expect(added(WATCHDOG, OFFER, a), `${lang}: ${a}`).toEqual(["a watchdog"]);
      }
    });
  }

  it("turns down a part named in the person's own language, and keeps the rest of the answer", () => {
    expect(added(WATCHDOG, OFFER, "Kein Watchdog, aber schneller blinken")).toEqual(["a watchdog"]);
    expect(added(WATCHDOG, OFFER, "Pas de watchdog, merci")).toEqual(["a watchdog"]);
    expect(added(WATCHDOG, "要加看门狗吗？", "不要看门狗")).toEqual(["a watchdog"]);
    expect(added(WATCHDOG, "ウォッチドッグを付けますか？", "ウォッチドッグは不要です")).toEqual(["a watchdog"]);
    expect(added(WATCHDOG, "워치독을 추가할까요?", "워치독은 필요 없어요")).toEqual(["a watchdog"]);
    expect(added("A buzzer beeps when held", "¿Quieres un zumbador?", "No, sin zumbador")).toEqual(["sound"]);
    expect(added("A buzzer beeps when held", "Soll ein Summer piepen?", "Nein, nur die Lampe")).toEqual(["sound"]);
    expect(added("A buzzer beeps when held", "需要蜂鸣器吗？", "不要蜂鸣器，只要灯")).toEqual(["sound"]);
  });
});

describe("an answer that does not turn the offer down", () => {
  it("is a yes, in any of these languages", () => {
    for (const yes of ["Yes please", "Sí, por favor", "Oui, merci", "Ja, bitte", "Sì, grazie", "Sim, obrigado", "Ja, graag", "Да, пожалуйста", "हाँ, ज़रूर", "好的，谢谢", "はい、お願いします", "네, 좋아요", "Yes, no problem", "Ja, kein Problem", "没问题", "Claro, sin problema"]) {
      expect(declines(yes), yes).toBe(false);
      expect(added(WATCHDOG, OFFER, yes), yes).toEqual([]);
    }
  });
  it("leaves the choice open", () => {
    for (const open of ["No preference", "Not sure, you decide", "No importa", "Peu importe", "Egal", "Non importa", "Tanto faz", "Maakt niet uit", "Неважно", "कोई फर्क नहीं पड़ता", "无所谓", "どちらでもいい", "상관없어요"]) {
      expect(declines(open), open).toBe(false);
    }
  });
  it("starts with no and still asks for a part", () => {
    for (const a of ["No, the buzzer", "Non, le buzzer", "Nein, der Summer", "No, el zumbador", "不，用蜂鸣器", "Нет, зуммер"]) expect(added("A buzzer beeps when held", "Should the LED stay on while held?", a), a).toEqual([]);
  });
  it("is ambiguous, and so is not taken as a refusal by these words alone", () => {
    // "It's fine": a yes to "Is 500 ms OK?", a no thanks to "Do you want a watchdog?". The agent marks it.
    expect(declines("괜찮아요")).toBe(false);
    expect(declines("大丈夫です")).toBe(false);
    expect(added(WATCHDOG, OFFER, "괜찮아요", true)).toEqual(["a watchdog"]);
  });
});

describe("an answer the agent marks as declined", () => {
  it("leaves the question's parts out, in a language these words do not read", () => {
    expect(added(WATCHDOG, OFFER, "Hapana, asante")).toEqual([]);
    expect(added(WATCHDOG, OFFER, "Hapana, asante", true)).toEqual(["a watchdog"]);
  });
  it("can only leave parts out: a part the request names is still asked for", () => {
    expect(added("led0 blinks while sw0 is held", OFFER, "Yes", true)).toEqual([]);
  });
});

describe("parts named in Russian and Hindi requests (REQ-8)", () => {
  it("cover the board's names for them", () => {
    expect(unaskedKinds("led0 completes a full on-off cycle every BLINK_PERIOD_MS", "Мигай светодиодом два раза в секунду")).toEqual([]);
    expect(unaskedKinds("A line with the counter is printed every PRINT_PERIOD_MS", "печатай счётчик каждую секунду")).toEqual([]);
    expect(unaskedKinds("Each press of sw0 toggles led0", "При нажатии кнопки переключай светодиод")).toEqual([]);
    expect(unaskedKinds("A line with the counter is printed every PRINT_PERIOD_MS", "हर सेकंड एक काउंटर प्रिंट करो")).toEqual([]);
    expect(unaskedKinds("Each press of sw0 toggles led0", "बटन दबाने पर LED बदलो")).toEqual([]);
    expect(unaskedKinds("A line with the counter is printed every PRINT_PERIOD_MS", "Lass die LED blinken und gib jede Sekunde einen Zähler aus")).toEqual([]);
  });
  it("still find a part the request never names", () => {
    expect(unaskedKinds("The buzzer beeps when sw0 is pressed", "При нажатии кнопки переключай светодиод")).toEqual(["sound"]);
    expect(unaskedKinds("A watchdog resets the board", "हर सेकंड एक काउंटर प्रिंट करो")).toEqual(["a watchdog"]);
  });
});

describe("which languages the parts are read in", () => {
  it("reads the languages it has words for", () => {
    for (const r of ["Blink the LED twice a second.", "Parpadea el LED dos veces por segundo y imprime un contador cada segundo.", "Fais clignoter la LED deux fois par seconde.", "Lass die LED zweimal pro Sekunde blinken.", "Fai lampeggiare il LED due volte al secondo.", "Pisque o LED duas vezes por segundo.", "Laat de LED twee keer per seconde knipperen.", "Мигай светодиодом два раза в секунду.", "LED को हर सेकंड दो बार ब्लिंक करो", "让LED每秒闪烁两次", "LEDを1秒に2回点滅させて", "LED를 1초에 두 번 깜박이고", "Zephyr, nucleo_g431rb, LED"]) expect(partsReadable(r), r).toBe(true);
  });
  it("says it cannot read another", () => {
    for (const r of ["Migaj diodą dwa razy na sekundę i wypisuj licznik co sekundę.", "LED'i saniyede iki kez yakıp söndür ve her saniye bir sayaç yazdır.", "Blinka lysdioden två gånger per sekund och skriv ut en räknare varje sekund.", "اجعل الضوء يومض مرتين في الثانية", "ทำให้ไฟกะพริบสองครั้งต่อวินาที"]) expect(partsReadable(r), r).toBe(false);
  });
});
