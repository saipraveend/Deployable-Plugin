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
    /\b(?:switch(?:es)?\s+(?:is|are|was|closes?|closed|opens?|opened|input)|(?:digital|gpio)\s+inputs?|input\s+pins?|(?:a|the|any|each|one|two)\s+keys?|push(?:es|ed|ing)?|click\w*|taps?|tapp\w*|touch\w*)\b/i],
  ["a light or LED", /\b(?:leds?|led\d+|lamps?|lights?|bulbs?|relays?|blink\w*|(?<!\b(?:in|into|from|internal|external|on-chip|q?spi|nor|nand)\s+|\b(?:saved?|stored?|writes?|written|wrote|kept|keeps?)\s+(?:\w+\s+){0,2}to\s+)flash(?:es|ing)?(?!\s+(?:memory|storage|partition|sector|page|chip|writes?|erase|(?:the\s+)?(?:board|firmware|image|device|binary|program)))|breath\w*|glow\w*|lit)\b/i,
    /\b(?:gpios?|pins?|(?:digital|gpio)\s+outputs?|outputs?\s+pins?|indicat\w*|backlight|beacon)\b/i],
  // Where a board has no screen, "show me the count" is a printed line.
  ["printed output", /\b(?:print\w*|console|serial|uart|log(?:s|ged|ging)?|report(?:s|ed|ing)?|shows? on the terminal|terminal)\b/i,
    /\b(?:show\w*|display\w*|output\w*|send\w*|sent|tell\w*|messages?|text|monitor\w*|pc|computer|laptop|host|stdout)\b/i],
  ["an analogue input or sensor", /\b(?:adc|analog(?:ue)?|sensors?|ain\d+|millivolts?|potentiometer|pot|thermistor|voltages?|battery|batteries|temperatures?|knobs?|dials?|ldr|photo-?(?:resistor|diode|cell)s?)\b/i,
    /\b(?:measur\w*|levels?|readings?|humidity|pressure|currents?|sens(?:e|es|ed|ing))\b/i],
  ["a PWM output", /\b(?:pwm\w*|duty cycle|fad(?:e|es|ed|ing)|dim(?:s|med|ming|mer)?|brightness)\b/i,
    /\b(?:breath\w*|glow\w*|brighter|dimmer|intensity|smooth\w*|gradual\w*|pulsat\w*|speed)\b/i],
  ["a display", /\b(?:lcd|oled|tft|e-?ink|e-?paper|screens?|7-segment|seven-segment|(?:the|a|an|its|lcd|oled|tft|segment|small)\s+displays?)\b/i, /\bdisplay\w*/i],
  ["sound", /\b(?:buzzers?|beep\w*|tones?|speakers?|piezo|sounds?)\b/i, /\b(?:alarms?|chimes?|bells?|rings?|melod\w*|music|noise|audibl\w*)\b/i],
  ["a radio or network link", /\b(?:wi-?fi|bluetooth|ble|mqtt|lora\w*|zigbee|network|wireless|http|tcp|udp)\b/i, /\b(?:internet|cloud|online|server|phone|app|remote\w*|wirelessly)\b/i],
  ["stored settings", /\b(?:eeprom|nvs|non-?volatile|across (?:a )?(?:resets?|reboots?|power\w*)|(?:survives?|persists?|kept|remembered|retained|restored)\s+(?:after|across|through|over)\s+(?:a\s+)?(?:resets?|reboots?|power\w*)|flash (?:memory|storage)|(?:in|into) (?:internal |external )?flash|(?:saved?|stored?|writes?|written|wrote|kept|keeps?)\s+(?:\w+\s+){0,2}to\s+flash|settings? storage)\b/i,
    /\b(?:remember\w*|sav(?:e|es|ed|ing)|retain\w*|power[- ]?(?:cycles?|loss|off|outage)|reboots?|restarts?)\b/i],
  ["a motor", /\b(?:motors?|servos?|steppers?)\b/i, /\b(?:fans?|pumps?|actuators?|wheels?|spin\w*|rotat\w*)\b/i],
  ["a watchdog", /\b(?:watchdog|wdt)\b/i, /\b(?:hangs?|hung|freez\w*|froze|lock(?:s|ed)?\s+up)\b/i],
  ["a low-power mode", /\b(?:deep sleep|sleep mode|low[- ]power)\b/i, /\b(?:sleep\w*|asleep|idle|power[- ]sav\w*|battery life|save power)\b/i],
];

/**
 * A person's words for a part in other languages, so that a request written in them is not taken to have asked for no
 * part at all. A requirement names its parts by the board's names (led0, sw0) or in English, so these are read on the
 * person's side only.
 */
const ABROAD: Record<string, RegExp> = Object.fromEntries(Object.entries({
  "a button": ["taster|knopf|knöpfe|schalter|bouton|boutons|poussoir|botón|botones|pulsador|pulsante|bottone|botão|knop", "按钮|按鈕|按键|按鍵|按下|开关|開關|ボタン|スイッチ|押す|押し|押さ|버튼|스위치|누르"],
  "a light or LED": ["lampe|leuchte|licht|blink\\w*|lumière|voyant|clignot\\w*|luz|luces|parpade\\w*|luce|lampeggi\\w*|pisca\\w*|lamp|knipper\\w*", "灯|燈|闪烁|閃爍|闪|亮|ランプ|ライト|点滅|点灯|光|램프|불빛|깜박|깜빡|점멸"],
  "printed output": ["ausgeb\\w*|ausgabe|drucken|anzeigen|zeigen|affich\\w*|imprim\\w*|montrer|mostrar|muestra\\w*|stampa\\w*|mostra\\w*", "打印|输出|輸出|串口|显示|顯示|日志|日誌|プリント|出力|表示|シリアル|ログ|출력|표시|시리얼|로그|인쇄"],
  "an analogue input or sensor": ["spannung|temperatur|poti|capteur|tension|température|potentiomètre|tensión|temperatura|potenciómetro|sensore|tensione", "传感器|傳感器|电位器|電位器|电压|電壓|温度|光照|センサー|センサ|電圧|ボリューム|可変抵抗|센서|전압|온도|가변저항"],
  "a PWM output": ["dimm\\w*|helligkeit|luminosité|brillo|luminosità", "呼吸|渐变|漸變|亮度|调光|調光|フェード|明るさ|밝기|페이드"],
  "a display": ["anzeige|bildschirm|écran|afficheur|pantalla|schermo", "屏幕|显示屏|顯示屏|ディスプレイ|画面|液晶|디스플레이|화면"],
  "sound": ["summer|piep\\w*|bip\\w*|sonner|zumbador|pitido|sonido|cicalino|suono", "蜂鸣器|蜂鳴器|声音|聲音|ブザー|부저|소리"],
}).map(([kind, [spaced, unspaced]]) => [kind, new RegExp(`(?<![\\p{L}\\p{N}])(?:${spaced})(?![\\p{L}\\p{N}])|${unspaced}`, "iu")]));

/** The kinds of part the text speaks of. */
export function kindsIn(text: string): string[] {
  return KINDS.filter(([, w]) => w.test(text)).map(([n]) => n);
}

/** The kinds of part a person's words ask for: the words a requirement uses, and the person's own names for them. */
function kindsSaid(text: string): string[] {
  return KINDS.filter(([n, w, also]) => w.test(text) || also?.test(text) || ABROAD[n]?.test(text)).map(([n]) => n);
}

/** The kinds of part a requirement speaks of that the person's words (request and answers) never do. */
export function unaskedKinds(requirement: string, personsWords: string): string[] {
  const said = new Set(kindsSaid(personsWords));
  return kindsIn(requirement).filter((k) => !said.has(k));
}

const NO = /^(?:no|nope|nah|none|nothing|not|never|neither|nor|without|n\/a|don'?t|do not)\b/i;
/** An answer that turns down what was offered, or narrows it: "No, just the LED", "Only the LED". */
const TURNS = /^(?:no|nope|nah|not|none|never|neither|just|only)(?![\p{L}])/iu;
/** A negation in a clause: "no buzzer", "the buzzer isn't needed", "skip the buzzer". */
const NEGATION = /(?<![\p{L}])(?:no|not|none|nothing|never|neither|nor|without|nope|nah|skip)(?![\p{L}])|n['’]t(?![\p{L}])/iu;
/** Words of a clause that turns parts down and asks for nothing else: "No buzzer", "I don't need a buzzer". */
const DECLINING = new Set(["no", "nope", "nah", "none", "nothing", "not", "never", "neither", "nor", "without", "skip", "n", "a", "an", "the", "any", "need", "needed", "necessary", "required", "want", "wanted", "please", "thanks", "thank", "you", "i", "we", "don", "doesn", "t", "do", "it", "s", "that", "is", "isn", "for", "at", "all", "of", "them", "one", "ones", "thing", "there", "be", "should", "to", "now", "really", "else", "extra", "more", "this", "time", "fine"]);
/** Words of a clause beside a refusal that ask for nothing: "No, thanks", "No, that's fine", "No, keep it simple". */
const POLITE = new Set(["thanks", "thank", "you", "please", "ok", "okay", "that", "s", "is", "it", "fine", "good", "all", "for", "now", "keep", "simple", "as", "the", "way", "really", "cheers"]);
const wordsIn = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** Clauses of an answer: "No buzzer, but blink faster" is "No buzzer" and "blink faster". */
const clausesOf = (answer: string) => answer.split(/[,.;:!?()\n]+|\s[-–—]\s|\s(?:and|but|instead|though|however)(?![\p{L}])/iu).filter((c) => c.trim());
/** A text without the words of the given kinds of part (all of them when none are given). */
function withoutParts(text: string, kinds = KINDS): string {
  let rest = text;
  for (const [n, w, also] of kinds) for (const re of [w, also, ABROAD[n]]) if (re) rest = rest.replace(new RegExp(re.source, `${re.flags}g`), " ");
  return rest;
}
/** A clause that turns parts down and asks for nothing: "No buzzer", "the buzzer isn't needed", "none". */
const turnsDown = (clause: string) => NEGATION.test(clause) && wordsIn(withoutParts(clause)).every((w) => DECLINING.has(w));

/**
 * Whether an answer declines what was offered and asks for nothing: "No", "No buzzer, thanks", "None", "No, it's not
 * needed". A clause that names a part without turning it down asks for it ("No, the buzzer"), and one with other words
 * says something ("No preference", "No, either is fine").
 */
function declines(answer: string): boolean {
  if (!NO.test(answer.trim())) return false;
  return clausesOf(answer).every((c) => turnsDown(c) || (!kindsSaid(c).length && wordsIn(c).every((w) => DECLINING.has(w) || POLITE.has(w))));
}

/**
 * The person's own words: the request, and each answer with the question it answers. An answer takes up the question's
 * subject without naming it ("the red one" to "Which LED, the green or the red one?"), so the question's parts count as
 * asked for, except where the answer turns them down: an answer that declines ("No", "No buzzer") counts for nothing,
 * a part an answer turns down ("No buzzer, but blink faster") is not asked for, and an answer that refuses the offer for
 * a part of its own ("No, just the LED") asks for that part alone.
 */
export function personsWords(record: { request: string; answers: { question: string; answer: string }[] }): string {
  const said = [record.request];
  for (const { question, answer } of record.answers) {
    if (declines(answer)) continue;
    const clauses = clausesOf(answer);
    const own = clauses.filter((c) => !turnsDown(c)).join(", ");
    // Only a part named outright narrows the offer: "No, show it on the red one" still means one of the LEDs.
    const named = new Set(kindsIn(own));
    const narrowed = TURNS.test(answer.trim()) && named.size > 0;
    const dropped = new Set([...clauses.filter(turnsDown).flatMap(kindsSaid), ...(narrowed ? kindsSaid(question).filter((k) => !named.has(k)) : [])]);
    said.push(withoutParts(question, KINDS.filter(([n]) => dropped.has(n))), own);
  }
  return said.join("\n");
}
