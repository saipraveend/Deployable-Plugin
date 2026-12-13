/**
 * Kinds of part a device can have, by the words people use for them. A requirement that speaks of a kind of part
 * which neither the request nor any answer mentions has added something the person did not ask for: a button to a
 * request that has none, a printed line to a request that prints nothing. The words are kinds of thing, never a
 * board, a chip or a vendor. The check is by kind on both sides, so "lamp" in the request covers "LED" in the
 * requirement. A few words only a person uses for a part ("the relay", "a GPIO pin") count as their asking for the
 * kind a requirement then names by the board's name (led0); a verb that only looks like a part ("displays",
 * "persists", "switches on") is no part.
 */
const KINDS: [name: string, words: RegExp, alsoSaid?: RegExp][] = [
  ["a button", /\b(?:buttons?|push[- ]?buttons?|sw\d+|press(?:ed|es|ing)?|long-?press|short-?press|keypads?|(?:the|a|an|my|this|that|each|every|any|one|two|first|second|other|limit|reed|dip|tactile|slide|toggle|rocker|foot|momentary|push|user)\s+switch(?:es)?(?!\s+(?:between|from|to|over|back|on|off)\b))\b/i,
    /\b(?:switch(?:es)?\s+(?:is|are|was|closes?|closed|opens?|opened|input)|(?:digital|gpio)\s+inputs?|input\s+pins?|(?:a|the|any|each|one|two)\s+keys?)\b/i],
  ["a light or LED", /\b(?:leds?|led\d+|lamps?|lights?|bulbs?|relays?|blink\w*|(?<!\b(?:in|into|from|internal|external|on-chip|q?spi|nor|nand)\s+|\b(?:saved?|stored?|writes?|written|wrote|kept|keeps?)\s+(?:\w+\s+){0,2}to\s+)flash(?:es|ing)?(?!\s+(?:memory|storage|partition|sector|page|chip|writes?|erase|(?:the\s+)?(?:board|firmware|image|device|binary|program)))|breath\w*|glow\w*|lit)\b/i,
    /\b(?:gpios?|pins?|(?:digital|gpio)\s+outputs?|outputs?\s+pins?)\b/i],
  ["printed output", /\b(?:print\w*|console|serial|uart|log(?:s|ged|ging)?|report(?:s|ed|ing)?|shows? on the terminal|terminal)\b/i],
  ["an analogue input or sensor", /\b(?:adc|analog(?:ue)?|sensors?|ain\d+|millivolts?|potentiometer|pot|thermistor|voltages?|battery|batteries|temperatures?|knobs?|dials?|ldr|photo-?(?:resistor|diode|cell)s?)\b/i],
  ["a PWM output", /\b(?:pwm\w*|duty cycle|fad(?:e|es|ed|ing)|dim(?:s|med|ming|mer)?|brightness)\b/i],
  ["a display", /\b(?:lcd|oled|tft|e-?ink|e-?paper|screens?|7-segment|seven-segment|(?:the|a|an|its|lcd|oled|tft|segment|small)\s+displays?)\b/i, /\bdisplay\w*/i],
  ["sound", /\b(?:buzzers?|beep\w*|tones?|speakers?|piezo|sounds?)\b/i],
  ["a radio or network link", /\b(?:wi-?fi|bluetooth|ble|mqtt|lora\w*|zigbee|network|wireless|http|tcp|udp)\b/i],
  ["stored settings", /\b(?:eeprom|nvs|non-?volatile|across (?:a )?(?:resets?|reboots?|power\w*)|(?:survives?|persists?|kept|remembered|retained|restored)\s+(?:after|across|through|over)\s+(?:a\s+)?(?:resets?|reboots?|power\w*)|flash (?:memory|storage)|(?:in|into) (?:internal |external )?flash|(?:saved?|stored?|writes?|written|wrote|kept|keeps?)\s+(?:\w+\s+){0,2}to\s+flash|settings? storage)\b/i],
  ["a motor", /\b(?:motors?|servos?|steppers?)\b/i],
  ["a watchdog", /\b(?:watchdog|wdt)\b/i],
  ["a low-power mode", /\b(?:deep sleep|sleep mode|low[- ]power)\b/i],
];

/** The kinds of part the text speaks of. */
export function kindsIn(text: string): string[] {
  return KINDS.filter(([, w]) => w.test(text)).map(([n]) => n);
}

/** The kinds of part a person's words ask for: the words a requirement uses, and the person's own names for them. */
function kindsSaid(text: string): string[] {
  return KINDS.filter(([, w, also]) => w.test(text) || also?.test(text)).map(([n]) => n);
}

/** The kinds of part a requirement speaks of that the person's words (request and answers) never do. */
export function unaskedKinds(requirement: string, personsWords: string): string[] {
  const said = new Set(kindsSaid(personsWords));
  return kindsIn(requirement).filter((k) => !said.has(k));
}

const NO = /^(?:no|nope|nah|none|nothing|not|never|neither|nor|without|n\/a|don'?t|do not)\b/i;
const YES = /^(?:yes|yeah|yep|yup|sure|ok|okay|please|correct|right|indeed|definitely|absolutely|of course|do it|y|ja|oui|si|sí|da|sim|hai|はい|是|是的|好|对|네|예)(?![\p{L}])/iu;
/** Words of a short answer that ask for nothing: a "no" with them still declines. */
const DECLINING = new Set(["no", "nope", "nah", "none", "nothing", "not", "never", "neither", "nor", "without", "n", "a", "an", "the", "any", "need", "needed", "necessary", "required", "want", "wanted", "please", "thanks", "thank", "you", "i", "we", "don", "t", "do", "it", "that", "is", "isn", "for", "at", "all", "of", "them", "one", "ones", "thing", "there", "be", "should", "either"]);
const wordsIn = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * Whether an answer declines a part: "No", "No buzzer", "None, thanks". What is left once its negation, small words
 * and part words are taken out is nothing. "No, the button pauses it" asks for something, and does not decline.
 */
function declines(answer: string): boolean {
  if (!NO.test(answer.trim())) return false;
  let rest = answer;
  for (const [, w, also] of KINDS) for (const re of [w, also]) if (re) rest = rest.replace(new RegExp(re.source, "gi"), " ");
  return wordsIn(rest).every((w) => DECLINING.has(w));
}

/** Whether an answer is a short yes: it takes up what the question offered. */
const agrees = (answer: string) => YES.test(answer.trim()) && wordsIn(answer).length <= 5 && !/\b(?:no|not|never|without|don'?t|nothing|none)\b/i.test(answer);

/**
 * The person's own words: the request, and each answer they gave. A question is the agent's words, not theirs, so a
 * part it names counts only where the person said a plain yes to it; an answer that declines ("No", "No buzzer")
 * mentions no part.
 */
export function personsWords(record: { request: string; answers: { question: string; answer: string }[] }): string {
  const answers = record.answers.filter((a) => !declines(a.answer)).map((a) => (agrees(a.answer) ? `${a.question} ${a.answer}` : a.answer));
  return [record.request, ...answers].join("\n");
}
