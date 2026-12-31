/**
 * Kinds of part a device can have, by the words people use for them. A requirement that speaks of a kind of part
 * which neither the request nor any answer mentions has added something the person did not ask for: a button to a
 * request that has none, a printed line to a request that prints nothing. The words are kinds of thing, never a
 * board, a chip or a vendor. The check is by kind on both sides, so "lamp" in the request covers "LED" in the
 * requirement. A few words only a person uses for a part ("the relay", "a GPIO pin") count as their asking for the
 * kind a requirement then names by the board's name (led0); a verb that only looks like a part ("displays",
 * "persists", "switches on") is no part.
 */
const KINDS = [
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
 * person's side only. `names` are the part itself (a noun: "Taster", "灯"), `words` what a person says of it (a verb:
 * "drücken", "闪烁"). Each is a pair: words of spaced scripts, which must stand as whole words, then words of scripts
 * written without spaces, found anywhere. A spaced word that takes endings (Russian, Hindi) ends in [\p{L}\p{M}]*:
 * \w is ASCII only.
 */
const E = "[\\p{L}\\p{M}]*";
const ABROAD_WORDS = {
    "a button": {
        names: [`taster|knopf|knöpfe|schalter|bouton|boutons|poussoir|botón|botones|pulsador|pulsante|bottone|botão|botões|knop|knoppen|кнопк${E}|бутон${E}|बटन|स्विच`, "按钮|按鈕|按键|按鍵|开关|開關|ボタン|スイッチ|버튼|스위치"],
        words: [`drück${E}|appuy${E}|presion${E}|pulsa${E}|premi${E}|pression${E}|aperta${E}|aperte|indrukk${E}|druk${E}|нажм${E}|нажат${E}|нажим${E}|दबा${E}`, "按下|按一下|押す|押し|押さ|누르|눌러|눌리"],
    },
    "a light or LED": {
        names: [`lampe|leuchte|licht|lumière|voyant|luz|luces|luce|lamp|lâmpada|lampje|светодиод${E}|лампочк${E}|лампа|лампу|एलईडी|लाइट|बत्ती`, "灯|燈|ランプ|ライト|램프|불빛|발광"],
        words: [`blink${E}|clignot${E}|parpade${E}|lampeggi${E}|pisca${E}|knipper${E}|миг${E}|ब्लिंक|झपक${E}|टिमटिम${E}`, "闪烁|閃爍|闪|亮|点滅|点灯|光|깜박|깜빡|점멸"],
    },
    "printed output": {
        names: [`konsole|console|consola|consolle|seriell${E}|série|serie|seriale|консол${E}|терминал${E}|сери${E}|कंसोल|टर्मिनल|सीरियल`, "串口|控制台|终端|終端|シリアル|コンソール|ターミナル|시리얼|콘솔|터미널"],
        words: [`ausgeb${E}|ausgabe|gib(?:\\s+[\\p{L}\\p{N}]+){0,6}\\s+aus|druck${E}|anzeig${E}|zeig${E}|affich${E}|imprim${E}|montr${E}|mostr${E}|muestr${E}|stamp${E}|печат${E}|выв[ео]д${E}|вывест${E}|выведи|покаж${E}|показ${E}|प्रिंट|छाप${E}|दिखा${E}|लॉग`, "打印|输出|輸出|显示|顯示|日志|日誌|プリント|出力|表示|ログ|출력|표시|로그|인쇄"],
    },
    "an analogue input or sensor": {
        names: [`spannung|temperatur|poti|capteur|tension|température|potentiomètre|tensión|temperatura|potenciómetro|sensore|tensione|tensão|potenciômetro|spanning|temperatuur|датчик${E}|сенсор${E}|напряжени${E}|температур${E}|потенциометр${E}|सेंसर|वोल्टेज|तापमान`, "传感器|傳感器|电位器|電位器|电压|電壓|温度|光照|センサー|センサ|電圧|ボリューム|可変抵抗|센서|전압|온도|가변저항"],
    },
    "a PWM output": {
        names: [`helligkeit|luminosité|brillo|luminosità|brilho|helderheid|яркост${E}|चमक`, "亮度|明るさ|밝기"],
        words: [`dimm${E}|плавн${E}`, "呼吸|渐变|漸變|调光|調光|フェード|페이드"],
    },
    "a display": { names: [`anzeige|bildschirm|écran|afficheur|pantalla|schermo|tela|ecrã|scherm|дисплей${E}|экран${E}|डिस्प्ले|स्क्रीन`, "屏幕|显示屏|顯示屏|ディスプレイ|画面|液晶|디스플레이|화면"] },
    "sound": {
        names: [`summer|piezo|zumbador|buzina|campainha|cicalino|zoemer|зуммер${E}|пищалк${E}|звук${E}|बजर|आवाज़|आवाज`, "蜂鸣器|蜂鳴器|声音|聲音|ブザー|부저|소리"],
        words: [`piep${E}|bip${E}|sonner|pitido|sonido|suono|som|apito|geluid|пищ${E}`, ""],
    },
    "a radio or network link": { names: [`wlan|funk${E}|sans fil|inalámbric${E}|senza fili|sem fio|draadloos|беспроводн${E}|блютуз|вай-?фай|वाईफाई|ब्लूटूथ`, "无线|無線|蓝牙|藍牙|ブルートゥース|무선|블루투스|와이파이"] },
    "stored settings": { names: [`speicher${E}|mémoire|memoria|memória|geheugen|памят${E}|मेमोरी`, "存储|存儲|保存|记住|記住|メモリ|記憶|저장|기억"] },
    "a motor": { names: [`moteur|motore|lüfter|ventilat${E}|двигател${E}|мотор${E}|मोटर`, "电机|電機|马达|馬達|モーター|모터"] },
    "a watchdog": { names: [`chien de garde|perro guardi[aá]n|cane da guardia|c[aã]o de guarda|сторожев${E}|वॉचडॉग`, "看门狗|看門狗|ウォッチドッグ|ウォッチドック|워치독"] },
    "a low-power mode": { names: [`veille|bajo consumo|basso consumo|baixo consumo|stromspar${E}|energiespar${E}|schlafmodus|спящ${E}|энергосбереж${E}|स्लीप`, "低功耗|休眠|睡眠|省電力|スリープ|절전|슬립"] },
};
const abroad = ([spaced, unspaced]) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${spaced})(?![\\p{L}\\p{N}])${unspaced ? `|${unspaced}` : ""}`, "iu");
/** Every word of other languages for each kind of part. */
const ABROAD = Object.fromEntries(Object.entries(ABROAD_WORDS).map(([kind, { names, words }]) => [kind, abroad(words ? [`${names[0]}|${words[0]}`, [names[1], words[1]].filter(Boolean).join("|")] : names)]));
/** The words of other languages that name a part outright: "No, nur die Lampe" narrows the offer to the light. */
const ABROAD_NAMES = Object.fromEntries(Object.entries(ABROAD_WORDS).map(([kind, { names }]) => [kind, abroad(names)]));
/** Boards with a radio in their name: "Arduino GIGA R1 WiFi" names the board, and asks nothing of its radio. */
const BOARD_WITH_RADIO = /\b(giga(?: r1)?|uno(?: r4| rev ?2)?|mkr|portenta \w+)[ -]wi-?fi(?: ?(?:rev ?2|1010))?\b|\b(nano 33) ble(?: sense)?\b|\b(heltec) wi-?fi (?:lora|kit) ?32\b/gi;
const withoutBoards = (text) => text.replace(BOARD_WITH_RADIO, (_, a, b, c) => a ?? b ?? c ?? "");
/** The kinds of part the text speaks of. */
export function kindsIn(said) {
    const text = withoutBoards(said);
    return KINDS.filter(([, w]) => w.test(text)).map(([n]) => n);
}
/** The kinds of part a text names outright, in English or in the person's own language. */
const namedIn = (said, text = withoutBoards(said)) => KINDS.filter(([n, w]) => w.test(text) || ABROAD_NAMES[n].test(text)).map(([n]) => n);
/** The kinds of part a person's words ask for: the words a requirement uses, and the person's own names for them. */
function kindsSaid(said) {
    const text = withoutBoards(said);
    return KINDS.filter(([n, w, also]) => w.test(text) || also?.test(text) || ABROAD[n]?.test(text)).map(([n]) => n);
}
/** The kinds of part a requirement speaks of that the person's words (request and answers) never do. */
export function unaskedKinds(requirement, personsWords) {
    const said = new Set(kindsSaid(personsWords));
    return kindsIn(requirement).filter((k) => !said.has(k));
}
// ── Turning an offer down, in the languages people write in ─────────────────────────────────────────────────────
/**
 * Words people turn an offer down with, by language. `neg` turns something down ("no", "pas", "nicht", "不用");
 * `fill` stands beside such a word and asks for nothing ("needed", "I", "the", "besoin", "nötig", "需要"); `polite`
 * asks for nothing on its own ("thanks", "merci", "谢谢"); `only` narrows an offer to one part ("just", "nur", "只").
 * Latin letters are compared without accents ("não" is "nao", "nötig" is "notig"), and "n't" is read as "not".
 * Words of scripts written without spaces (Chinese, Japanese), and Korean words with their endings, are read by
 * splitting them into these words: "不用了" is "不用" and "了", "필요없어요" is "필요" and "없어요".
 * Words that are a decline in one setting and a yes in another ("大丈夫", "괜찮아요", "No problem") are polite at
 * most: they never turn anything down by themselves.
 */
const LEXICON = {
    en: {
        neg: "no nope nah none nothing not never neither nor without skip",
        fill: "n a an the any need needs needed necessary required want wanted i we you it s that this is are was be should to do does did don doesn didn isn aren wasn wo ca t for at all of them one ones thing there now really else extra more time fine have has",
        polite: "thanks thank you please ok okay that s is it fine good all for now keep simple as the way really cheers",
        only: "just only",
    },
    es: {
        neg: "no nada ninguno ninguna ningun nunca sin tampoco ni omitir omitelo quitalo quitar",
        fill: "hace hacen falta necesario necesaria necesarios necesito necesitamos necesita quiero queremos quiere hay que es son el la los las un una uno lo le eso esto de del por para ahora me nos se momento ya",
        polite: "gracias muchas favor vale esta bien asi de acuerdo ok perfecto todo",
        only: "solo solamente unicamente",
    },
    fr: {
        neg: "non nan pas aucun aucune jamais sans rien ni ne n",
        fill: "besoin necessaire necessaires utile faut veux voulons veut voudrais je j on nous il ils en y a ai avons est c ce ca cela le la les l un une de du des d pour instant maintenant moment me m",
        polite: "merci beaucoup s il vous plait svp ok d accord ca va c est bon bien comme parfait tout",
        only: "seulement juste uniquement",
    },
    de: {
        neg: "nein nee no kein keine keinen keiner keinem keines nicht nie niemals ohne nichts weder weglassen uberspringen",
        fill: "brauche brauchen braucht brauchts gebraucht notig notwendig erforderlich will wollen mochte mochten ich wir es das ist der die den dem ein eine einen so jetzt im moment zu haben habe hab sein mal weg lass lassen dafur dazu davon auch",
        polite: "danke vielen dank bitte passt gut schon okay ok alles in ordnung",
        only: "nur bloss bloß lediglich",
    },
    it: {
        neg: "no non niente nulla nessun nessuno nessuna mai senza ne salta saltalo togli toglilo",
        fill: "serve servono bisogno necessario necessaria necessari voglio vogliamo vuole c e ho abbiamo il lo la i gli le l un uno una di del della per ora adesso me mi ci",
        polite: "grazie mille va bene cosi ok perfetto tutto a posto",
        only: "solo soltanto solamente",
    },
    pt: {
        neg: "nao nada nenhum nenhuma nunca sem nem tira tirar pula pular",
        fill: "precisa preciso precisamos precisam necessario necessaria quero queremos e o a os as um uma de do da por agora isso disso eu tem ter esta",
        polite: "obrigado obrigada valeu ta bom beleza tudo bem assim ok perfeito",
        only: "somente apenas",
    },
    nl: {
        neg: "nee neen niet geen nooit zonder niets niks overslaan",
        fill: "nodig hoeft hoef hoeven wil willen ik we wij is het de een dat voor nu hebben heb te die dit er",
        polite: "dank je u bedankt wel prima goed zo oke ok dankjewel dankuwel hoor",
        only: "alleen enkel slechts",
    },
    ru: {
        neg: "нет не ни ничего никакой никакого никакая никакие никаких никогда без пропусти пропустить убери уберите",
        fill: "нужно нужен нужна нужны надо требуется обязательно хочу хотим мне нам это его ее её сейчас пока этого такого в этом",
        polite: "спасибо пожалуйста хорошо нормально так сойдет сойдёт всё все ок ладно",
        only: "только лишь",
    },
    hi: {
        neg: "नहीं नही ना न मत बिना छोड़ो छोड़ रहने nahi nahin nai mat",
        fill: "ज़रूरत जरूरत आवश्यकता आवश्यक ज़रूरी जरूरी चाहिए चाहते चाहता चाहती है हैं की के का इसकी इसके मुझे हमें अभी यह ये वो कोई भी दो दें zarurat jarurat zaroorat chahiye hai mujhe abhi koi",
        polite: "धन्यवाद शुक्रिया ठीक बस जी ओके thik theek bas ji dhanyavaad dhanyavad shukriya",
        only: "सिर्फ़ सिर्फ केवल sirf keval",
    },
    zh: {
        neg: "不 不用 不要 不需要 不必 没有 沒有 没 沒 无 無 无需 無需 别 別 免了 算了 跳过 跳過 去掉 省略 不加 不想",
        fill: "了 吧 啦 呢 的 这个 這個 那个 那個 它 我 我们 我們 暂时 暫時 现在 現在 先 用 需要 要 加 必要 也 就 是 个 個 想 装 裝 这 這 那 都 还 還 啊 呀 哦 嗯 一个 一個",
        polite: "谢谢 謝謝 谢了 謝了 多谢 多謝 好的 好 可以 行 没关系 沒關係",
        only: "只 仅 僅 只要 只有 就要",
    },
    ja: {
        neg: "いいえ いえ いや ううん いらない いりません 要らない 要りません 要らん 不要 なし 無し ない ありません しない しません スキップ 省略 結構です けっこうです",
        fill: "です ます 必要 は が を も の で いい よい 今 今は 今回 今回は 特に 別に それ これ そう よ ね 使わ 使い 付け つけ 入れ いれ 追加 追加し 欲しく ほしく ござい",
        polite: "ありがとう ありがとうございます ございます どうも 結構 けっこう 大丈夫 だいじょうぶ",
        only: "だけ のみ",
    },
    ko: {
        neg: "아니요 아니오 아뇨 아니 아니에요 아닙니다 없어요 없습니다 없음 없이 없어도 없고 없다 안 않아요 않습니다 않음 싫어요 싫습니다 됐어요 됐습니다 빼 빼고 생략 말고 마세요",
        fill: "필요 필요는 은 는 이 가 을 를 도 요 해도 돼요 됩니다 그건 그거 그것은 지금은 지금 주세요 해 하지 원하지 그냥 저는 전",
        polite: "감사합니다 고맙습니다 고마워요 괜찮아요 괜찮습니다 괜찮아",
        only: "만 오직",
    },
};
/** Lower case, one form of each character, Latin letters without accents, "n't" as "not". */
const fold = (text) => text.normalize("NFKD").replace(/(?<=\p{Script=Latin})\p{M}+/gu, "").normalize("NFKC").toLowerCase().replace(/[’‘`´]/g, "'").replace(/n't(?![\p{L}])/gu, " not");
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const setOf = (field) => new Set(Object.values(LEXICON).flatMap((l) => fold(l[field] ?? "").split(/\s+/).filter(Boolean)));
const NEG = setOf("neg");
const FILL = setOf("fill");
const POLITE_WORDS = setOf("polite");
const ONLY = setOf("only");
/** Words of a clause that turns parts down and asks for nothing: "No buzzer", "I don't need a buzzer", "不需要". */
const DECLINING = new Set([...NEG, ...FILL]);
/** Words of a clause beside a refusal that ask for nothing: "No, thanks", "Non, merci", "いいえ、結構です". */
const POLITE = new Set([...DECLINING, ...POLITE_WORDS]);
const LONGEST = Math.max(...[...POLITE, ...ONLY].map((w) => w.length));
/** The words of a text, folded: runs of letters, marks (Devanagari vowel signs) and digits. */
const wordsIn = (text) => fold(text).match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
/**
 * Whether every word of a text is one of `known`, and whether one of them turns something down. A word of a script
 * written without spaces is split into known words, every way it can be (so "不用了" is read as "不用" and "了").
 */
function readWords(text, known) {
    let all = true;
    let neg = false;
    for (const w of wordsIn(text)) {
        if (!UNSPACED.test(w)) {
            if (!known.has(w))
                all = false;
            if (NEG.has(w))
                neg = true;
            continue;
        }
        // reach[i]: the first i characters split into known words; withNeg[i]: in a split with a refusing word.
        const reach = new Array(w.length + 1).fill(false);
        const withNeg = new Array(w.length + 1).fill(false);
        reach[0] = true;
        for (let i = 0; i < w.length; i++) {
            if (!reach[i])
                continue;
            for (let k = 1; k <= LONGEST && i + k <= w.length; k++) {
                const part = w.slice(i, i + k);
                if (!known.has(part))
                    continue;
                reach[i + k] = true;
                if (withNeg[i] || NEG.has(part))
                    withNeg[i + k] = true;
            }
        }
        if (!reach[w.length])
            all = false;
        if (withNeg[w.length] || [...NEG].some((n) => UNSPACED.test(n) && w.includes(n) && !POLITE_WORDS.has(w)))
            neg = true;
    }
    return { all, neg };
}
/** Whether an answer starts by refusing or narrowing the offer: "No, …", "Only …", "Nein, nur …", "LEDだけ", "LED만". */
function turnsOrNarrows(answer) {
    const words = wordsIn(answer);
    const first = words[0];
    if (!first)
        return false;
    if (!UNSPACED.test(first))
        return NEG.has(first) || ONLY.has(first);
    const unspacedStart = [...NEG, ...ONLY].filter((w) => UNSPACED.test(w));
    return unspacedStart.some((w) => first.startsWith(w)) || words.some((w) => /(?:だけ|のみ)|^[只仅僅]|만(?:요)?$/u.test(w));
}
/** Clauses of an answer: "No buzzer, but blink faster" is "No buzzer" and "blink faster"; "不要蜂鸣器，只要灯" is two. */
const clausesOf = (answer) => answer.normalize("NFKC")
    .split(/[,.;:!?()\n、。]+|\s[-–—]\s|(?<![\p{L}\p{M}])(?:and|but|instead|though|however|mais|et|plutôt|pero|sino|y|aber|sondern|und|ma|invece|e|mas|maar|en|но|а|и|लेकिन|बल्कि|और)(?![\p{L}\p{M}])|但是|但|而是|不过|不過|けど|하지만|그리고|대신/iu)
    .filter((c) => c?.trim());
/** A text without the words of the given kinds of part (all of them when none are given). */
function withoutParts(text, kinds = KINDS) {
    let rest = text;
    for (const [n, w, also] of kinds)
        for (const re of [w, also, ABROAD[n]])
            if (re)
                rest = rest.replace(new RegExp(re.source, `${re.flags}g`), " ");
    return rest;
}
/** A clause that turns parts down and asks for nothing: "No buzzer", "the buzzer isn't needed", "Kein Summer", "不要蜂鸣器". */
const turnsDown = (clause) => { const r = readWords(withoutParts(clause), DECLINING); return r.neg && r.all; };
/** A clause that asks for nothing: "thanks", "merci", "No", "Nein danke". */
const politeOnly = (clause) => !kindsSaid(clause).length && readWords(clause, POLITE).all;
/**
 * Whether an answer declines what was offered and asks for nothing: "No", "No buzzer, thanks", "None", "Non, merci",
 * "Nein danke", "不用了，谢谢", "いいえ、結構です", "필요 없어요". A clause that names a part without turning it down asks
 * for it ("No, the buzzer"), and one with other words says something ("No preference", "No, either is fine"). The
 * agent may also mark an answer as `declined` (for a language these words do not cover): that only ever leaves the
 * question's parts out, so it cannot make a part count as asked for.
 */
export function declines(answer, declined) {
    if (declined)
        return true;
    const clauses = clausesOf(answer);
    return clauses.some((c) => readWords(withoutParts(c), POLITE).neg) && clauses.every((c) => turnsDown(c) || politeOnly(c));
}
/**
 * The person's own words: the request, and each answer with the question it answers. An answer takes up the question's
 * subject without naming it ("the red one" to "Which LED, the green or the red one?"), so the question's parts count as
 * asked for, except where the answer turns them down: an answer that declines ("No", "No buzzer") counts for nothing,
 * a part an answer turns down ("No buzzer, but blink faster") is not asked for, and an answer that refuses the offer for
 * a part of its own ("No, just the LED") asks for that part alone.
 */
export function personsWords(record) {
    const said = [record.request];
    for (const { question, answer, declined } of record.answers) {
        if (declines(answer, declined))
            continue;
        const clauses = clausesOf(answer);
        const own = clauses.filter((c) => !turnsDown(c)).join(", ");
        // Only a part named outright narrows the offer: "No, show it on the red one" still means one of the LEDs.
        const named = new Set(namedIn(own));
        const narrowed = turnsOrNarrows(answer) && named.size > 0;
        const dropped = new Set([...clauses.filter(turnsDown).flatMap(kindsSaid), ...(narrowed ? kindsSaid(question).filter((k) => !named.has(k)) : [])]);
        said.push(withoutParts(question, KINDS.filter(([n]) => dropped.has(n))), own);
    }
    return said.join("\n");
}
// ── Which languages these words read ────────────────────────────────────────────────────────────────────────────
/** Common words of the languages read here, beside the words for parts and the units of time: enough to tell them. */
const COMMON = new Set(fold([
    "the a an and to of every each when while is it on in with per then once twice times second seconds",
    "no not for my at from this that these want need please make should must be have has own into after before if or but so by up off out",
    "board project code print prints blink blinks toggle toggles turn turns repeating repeat press pressed button light",
    "el la los las y de cada por con cuando un una veces segundo segundos",
    "le les et chaque par avec quand une fois seconde secondes toutes",
    "der die das und jede jeden jedes mit wenn ein eine pro mal sekunde sekunden",
    "il lo e di ogni con quando uno volte secondo secondi al",
    "o os as um uma vezes cada",
    "het een en elke met als keer seconde",
    "и в на каждую каждые каждый раз раза секунду секунды секунд когда при",
    "और हर को की के का में से एक दो बार सेकंड करो",
].join(" ")).split(/\s+/));
/**
 * Whether a person's words are in a language these tables read: Chinese, Japanese, Korean and Hindi by their script;
 * Russian by its script and words; English, Spanish, French, German, Italian, Portuguese and Dutch by their common
 * words. A request in another language (Polish, Turkish, Arabic, Thai, …) is not, and then nothing is concluded from
 * which parts it names: the reply says so, and the agent checks that itself.
 */
/** Units and the names of frameworks, tools and chip families: written the same in every language, so they say nothing about which one a request is in. */
const NEUTRAL = new Set(("ms us ns s hz khz mhz v mv ma ua mm cm kb mb baud rpm " +
    "zephyr arduino qemu cortex makefile cmake kconfig devicetree platformio espidf esp idf freertos rtos hal mbed rust embassy micropython circuitpython pico sdk linux " +
    "stm nucleo discovery bluepill nrf nordic rpi raspberry pi uno nano mega teensy feather avr atmega attiny msp pic risc riscv arm thumb " +
    "verilog systemverilog vhdl fpga ice icestick lattice xilinx yosys nextpnr " +
    "gpio pwm adc dac uart usart spi can usb i2c i2s ble wifi led leds rgb oled lcd mcu cpu ram rom irq isr dma rtc nvs ota sos ok morse c cpp ino ioc elf hex bin uf").split(/\s+/));
export function partsReadable(text) {
    const letters = [...text.normalize("NFKC").matchAll(/\p{L}/gu)].map((m) => m[0]);
    if (!letters.length)
        return true;
    const share = (re) => letters.filter((c) => re.test(c)).length / letters.length;
    // Letters of scripts these words are not in (Arabic, Thai, Greek, …) beside a few Latin ones ("LED"): not read.
    if (share(/[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Devanagari}]/u) < 0.7)
        return false;
    if (share(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Devanagari}]/u) >= 0.3)
        return true;
    // What says nothing about the language is left out of the count: text the person quotes for the device to print,
    // identifiers and anything with a digit (qemu_cortex_m3, PC13, 500), acronyms (LED, HAL), units, and the names
    // of boards, chips and frameworks. A short technical request in English is mostly such words.
    const spoken = text.normalize("NFKC").replace(/"[^"\n]{0,80}"|(?<![\p{L}\p{N}])'[^'\n]{1,80}'(?![\p{L}\p{N}])/gu, " ");
    const tokens = spoken.match(/[\p{L}\p{M}\p{N}_]+(?:-[\p{L}\p{N}_]+)*/gu) ?? [];
    const neutral = (t) => /[\p{N}_]/u.test(t) || (t.length >= 2 && t === t.toUpperCase() && /^[A-Z-]+$/.test(t)) || fold(t).split("-").every((w) => NEUTRAL.has(w));
    const words = tokens.filter((t) => !neutral(t)).flatMap((t) => wordsIn(t)).filter((w) => /\p{L}/u.test(w) && !UNSPACED.test(w));
    if (words.length < 4)
        return true;
    const known = words.filter((w) => COMMON.has(w) || kindsSaid(w).length > 0).length;
    return known / words.length >= 0.25;
}
