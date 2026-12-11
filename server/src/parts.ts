/**
 * Kinds of part a device can have, by the words people use for them. A requirement that speaks of a kind of part
 * which neither the request nor any answer mentions has added something the person did not ask for: a button to a
 * request that has none, a printed line to a request that prints nothing. The words are kinds of thing, never a
 * board, a chip or a vendor. The check is by kind on both sides, so "lamp" in the request covers "LED" in the
 * requirement.
 */
const KINDS: [name: string, words: RegExp][] = [
  ["a button", /\b(?:buttons?|push-?buttons?|sw\d+|press(?:ed|es|ing)?|long-?press|short-?press)\b/i],
  ["a light or LED", /\b(?:leds?|led\d+|lamps?|lights?|blink\w*|flash(?:es|ing)?|breath\w*|glow\w*|lit)\b/i],
  ["printed output", /\b(?:print\w*|console|serial|uart|log(?:s|ged|ging)?|report(?:s|ed|ing)?|shows? on the terminal|terminal)\b/i],
  ["an analogue input or sensor", /\b(?:adc|analog(?:ue)?|sensors?|ain\d+|millivolts?|potentiometer|thermistor)\b/i],
  ["a PWM output", /\b(?:pwm\w*|duty cycle|fad(?:e|es|ed|ing)|dim(?:s|med|ming|mer)?|brightness)\b/i],
  ["a display", /\b(?:lcd|oled|displays?|screens?|7-segment|seven-segment)\b/i],
  ["sound", /\b(?:buzzers?|beep\w*|tones?|speakers?|piezo|sounds?)\b/i],
  ["a radio or network link", /\b(?:wi-?fi|bluetooth|ble|mqtt|lora\w*|zigbee|network|wireless|http|tcp|udp)\b/i],
  ["stored settings", /\b(?:eeprom|nvs|non-?volatile|persist\w*|across (?:a )?(?:reset|reboot|power)\w*)\b/i],
  ["a motor", /\b(?:motors?|servos?|steppers?)\b/i],
  ["a watchdog", /\b(?:watchdog|wdt)\b/i],
  ["a low-power mode", /\b(?:deep sleep|sleep mode|low[- ]power)\b/i],
];

/** The kinds of part the text speaks of. */
export function kindsIn(text: string): string[] {
  return KINDS.filter(([, w]) => w.test(text)).map(([n]) => n);
}

/** The kinds of part a requirement speaks of that the person's words (request and answers) never do. */
export function unaskedKinds(requirement: string, personsWords: string): string[] {
  const said = new Set(kindsIn(personsWords));
  return kindsIn(requirement).filter((k) => !said.has(k));
}
