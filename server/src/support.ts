import { kindsIn } from "./parts.js";

/**
 * What Deployable cannot do, found by fixed rules from words, names, settings and build output (no model is asked),
 * and the one form every reply says it in:
 *
 *   NOT SUPPORTED BY DEPLOYABLE[ ON THIS MACHINE[ YET]]: <the thing> (<what shows it>).
 *   <What Deployable has instead.> <"Nothing was run or recorded." | "The rest of the result below stands.">
 *   CARRY ON: <what to do>. Record no result for it, and tell the person Deployable did not check it.
 *
 * Nothing in such a reply is for the caller to fix, so it is not an error. Everything here is a pure function of its
 * arguments: the callers read the files and run the builds.
 */

/** Every such reply has a line that starts with this. */
export const NOT_SUPPORTED = "NOT SUPPORTED BY DEPLOYABLE";
/** What every CARRY ON line ends with. */
export const NO_RESULT = "Record no result for it, and tell the person Deployable did not check it.";

export interface Unsupported {
  /** The thing, in a few words: "building for \"bluepill\"". */
  what: string;
  /** What shows it: the person's words, a file, a setting or a name. */
  evidence?: string;
  /** A limit of Deployable itself, of this computer ("machine"), or of this computer until a named step is taken ("yet"). */
  limit?: "deployable" | "machine" | "yet";
  /** What the limit covers: the whole request, the board, one requirement, the simulated run, or this computer. */
  scope: "request" | "board" | "requirement" | "run" | "machine";
  /** What Deployable has instead, and whether the rest of the result stands: whole sentences. */
  instead: string;
  /** What the caller does now, without the closing sentence. */
  carryOn: string;
}

const sentence = (s: string) => { const t = s.trim(); return /[.!?]$/.test(t) ? t : `${t}.`; };

/** The reply block for one unsupported thing, in the fixed form. */
export function notSupportedText(u: Unsupported): string {
  const prefix = `${NOT_SUPPORTED}${u.limit === "machine" ? " ON THIS MACHINE" : u.limit === "yet" ? " ON THIS MACHINE YET" : ""}`;
  return `${prefix}: ${u.what}${u.evidence ? ` (${u.evidence})` : ""}.\n${sentence(u.instead)}\nCARRY ON: ${sentence(u.carryOn)} ${NO_RESULT}`;
}

/** Whether a reply says something is not supported, in the fixed form. */
export const saysNotSupported = (reply: string) => /^NOT SUPPORTED BY DEPLOYABLE/m.test(reply);

// ── What the simulated run has, and the kinds of part it does not ───────────────────────────────────────────────

/** The parts of the pretend board, as a reply names them. */
export const PRETEND_PARTS = "led0 to led3, sw0 and sw1, pwm_led0 to pwm_led3, ain0 and ain1, pretend sensors read through Zephyr's sensor API (ambient_temp0, accel0 and others), a screen (zephyr,display) and an addressable LED strip (led-strip) drawn on through Zephyr's display and LED strip APIs, a touch panel over that screen (zephyr,touch), a console that prints and can be typed into, and printed lines";

/**
 * The pretend sensors of the simulated board, by the name a program reaches each through (DT_ALIAS(ambient_temp0)),
 * with the channel that name stands for when a run's input names none. sensor0 and sensor1 stand for no channel.
 */
export const PRETEND_SENSORS: [alias: string, channel: string][] = [
  ["ambient_temp0", "ambient_temp"], ["die_temp0", "die_temp"], ["humidity0", "humidity"], ["pressure0", "press"], ["light0", "light"],
  ["distance0", "distance"], ["accel0", "accel_x"], ["gyro0", "gyro_x"], ["magn0", "magn_x"], ["sensor0", ""], ["sensor1", ""],
];
/** Their names as a reply lists them. */
export const PRETEND_SENSOR_NAMES = PRETEND_SENSORS.map(([a]) => a).join(", ");

/** The kinds of part (as parts.ts names them) whose behaviour a simulated run sees. */
const MODELLED = new Set(["a button", "a light or LED", "printed output", "an analogue input or sensor", "a PWM output", "a display"]);

/**
 * Kinds of part no simulated run sees, beside the ones parts.ts already names (sound, a radio or network
 * link, stored settings, a motor, a watchdog, a low-power mode). Names of things only, in the words a request or a
 * requirement uses.
 */
const SEGMENTS = "a segment or character display";
const BEYOND: [name: string, words: RegExp][] = [
  ["a device on an I2C or SPI bus", /\b(?:i2c|i²c|iic|twi|spi|1-?wire|onewire|ds3231|mcp\d{4}\w*|ads1\d{3}\w*|max\d{4,5}\w*|sd cards?|rfid|nfc)\b/i],
  ["a CAN bus", /\b(?:can[- ]?bus|can[- ]?fd|canopen|j1939|twai|can (?:frames?|messages?|ids?|transceiver|interface|network|nodes?))\b/i],
  ["USB", /\b(?:usb|hid|cdc[- ]acm|mass storage)\b/i],
  [SEGMENTS, /\b(?:(?:7|seven|14|fourteen)[- ]?segment|tm163\d|max7219|ht16k33|hd44780|pcf8574|character lcds?|(?:16|20) ?x ?[24](?: (?:lcd|display|characters?))?|(?:1602|2004)(?: ?lcd)?)\b/i],
  ["a touch pad", /\b(?:touch ?(?:pads?|sensors?|buttons?|keys?)|capacitive (?:buttons?|keys?|touch))\b/i],
  ["an encoder", /\b(?:encoders?|quadrature|qdec)\b/i],
  ["a real-time clock", /\b(?:rtc|real[- ]time clock|wall[- ]clock|time of day|calendar (?:time|date)|alarm at \d)\b/i],
  ["audio or a DAC", /\b(?:dac|i2s|audio|microphones?|codec)\b/i],
];

/**
 * A sensor a program reads values from, named by its chip or by what it is. The simulated board has pretend sensors
 * that answer Zephyr's sensor API with the values a run gives them, so what the program does with a reading is seen;
 * the chip itself and the bus it sits on are not modelled, and need not be for that.
 */
const SENSOR_WORDS = /\b(?:bm[epi]\d{3}\w*|sht\d+\w*|sh[t]c\d\w*|aht\d+\w*|hdc\d+\w*|hts\d+\w*|lps\d+\w*|lis\d\w+|lsm\d\w+|mpu-?\d+\w*|icm-?\d+\w*|bno\d+\w*|adxl\d+\w*|ina\d{3}\w*|tmp1\d\d\w*|lm75\w*|ds18b20|vl53\w+|dht\d+\w*|imus?|accelerometers?|gyro(?:scope)?s?|magnetometers?|barometers?|(?:temperature|humidity|pressure|light|distance|proximity|motion) sensors?)\b/i;
/**
 * A screen or an LED strip by its chip or its everyday name. The simulated board has one of each, drawn on through
 * Zephyr's display and LED strip APIs; as for a sensor, the chip and the bus it sits on are not modelled.
 */
const SCREEN_WORDS = /\b(?:ssd1[36]\d\d\w*|sh110\d|st77\d\d\w*|ili9\d+\w*|gc9a01\w*|lvgl)\b/i;
const STRIP_WORDS = /\b(?:led strips?|led rings?|neopixels?|ws281\d\w*|sk68\d\d\w*|apa102\w*|dotstars?|addressable leds?|rgb strips?)\b/i;
const STRIP_KIND = "an addressable LED strip";
/** A screen that is touched, by its controller, its everyday name or what a finger does on it. */
const TOUCH_WORDS = /\b(?:touch[- ]?screens?|touch (?:panels?|displays?|inputs?|controllers?)|gt911|ft[56]\d{3}|cst8\d\d\w*|xpt2046|swip(?:es?|ed|ing)|pinch(?:es|ed|ing)?|two fingers|(?:double[- ]?|long[- ]?)?(?:taps?|tapped|tapping|touch(?:es|ed|ing)?|press(?:es|ed|ing)?|drags?|dragging) (?:on |anywhere on )?(?:the |its )?(?:screen|display)|(?:screen|display)(?: is| gets)? (?:double[- ]?)?(?:tapped|touched|pressed))\b/i;
const TOUCH_KIND = "a touch screen";
/** The kind of part a sensor is, in parts.ts's words. */
const SENSOR_KIND = "an analogue input or sensor";

/** How each unmodelled kind is said in a "why". */
const UNMODELLED_NOTE = "the pretend board has no such part";

export interface Reach {
  /** Kinds of part the simulated run models that the text speaks of. */
  modelled: string[];
  /** Kinds it does not model. */
  unmodelled: string[];
}

/**
 * The kinds of part a text speaks of, split by whether a simulated run sees them. A sensor read over a bus is one
 * part, the sensor, which the run models with a pretend one: "read the temperature from a BME280 over I2C" names no
 * second, unmodelled part; so with a screen or an LED strip. A bus named with none (an EEPROM, raw transfers) is not modelled.
 */
export function reachOf(text: string): Reach {
  const sensor = SENSOR_WORDS.test(text);
  const kinds = kindsIn(text);
  const strip = STRIP_WORDS.test(text);
  const segments = BEYOND.some(([n, w]) => n === SEGMENTS && w.test(text));
  // A display of segments or fixed characters is a part of its own, and not the screen of pixels the run has.
  const screen = SCREEN_WORDS.test(text) || (kinds.includes("a display") && !segments);
  const known = [...kinds.filter((k) => k !== "a display"), ...(screen ? ["a display"] : [])];
  // A part named with its bus (an SSD1306 on I2C, a BME280 on SPI) is that part, said once.
  const beyond = BEYOND.filter(([n, w]) => w.test(text) && !((sensor || screen || strip) && n === "a device on an I2C or SPI bus" && !/\b(?:ds3231|mcp\d{4}\w*|sd cards?|rfid|nfc|eeprom)\b/i.test(text))).map(([n]) => n);
  const unmodelled = [...known.filter((k) => !MODELLED.has(k)), ...beyond];
  const modelled = [...new Set([...known.filter((k) => MODELLED.has(k)), ...(sensor ? [SENSOR_KIND] : []), ...(strip ? [STRIP_KIND] : []), ...(TOUCH_WORDS.test(text) ? [TOUCH_KIND] : [])])];
  return { modelled, unmodelled: [...new Set(unmodelled)] };
}

/** A figure of the plan with its unit, in milliseconds; undefined where it is not a time. */
export function milliseconds(value: string, unit?: string): number | undefined {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*([a-zµμ]*)\s*$/i.exec(`${value}${unit && !/[a-zµμ]\s*$/i.test(value) ? ` ${unit}` : ""}`.replace(/_/g, ""));
  if (!m) return undefined;
  const n = Number(m[1]);
  const per: Record<string, number> = { us: 0.001, "µs": 0.001, "μs": 0.001, usec: 0.001, microseconds: 0.001, ms: 1, msec: 1, milliseconds: 1, s: 1000, sec: 1000, secs: 1000, second: 1000, seconds: 1000, min: 60_000, mins: 60_000, minute: 60_000, minutes: 60_000, h: 3_600_000, hr: 3_600_000, hour: 3_600_000, hours: 3_600_000 };
  const k = per[m[2]!.toLowerCase()];
  return k === undefined || !Number.isFinite(n) ? undefined : n * k;
}

/** The shortest and longest time a simulated run measures: one tick, and the longest run. */
export const RUN_MIN_MS = 0.1;
export const RUN_MAX_MS = 600_000;

/** Why a named time lies outside what a simulated run measures; undefined when it is inside, or is no time. */
export function outsideRun(value: string, unit?: string): string | undefined {
  const ms = milliseconds(value, unit);
  if (ms === undefined || ms <= 0) return undefined;
  const said = `${value}${unit ? ` ${unit}` : ""}`.trim();
  if (ms < RUN_MIN_MS) return `a simulated run keeps time in steps of 0.1 ms, so ${said} is not measured here`;
  if (ms > RUN_MAX_MS) return `a simulated run lasts at most 600 s, so ${said} is not measured here`;
  return undefined;
}

export interface RequirementReach {
  /** "unsupported": no simulated run can decide it. "modelled": a run can. "mixed": it speaks of both kinds. "none": it names no part. */
  verdict: "unsupported" | "modelled" | "mixed" | "none";
  /** For the page and the reply: "speaks of a CAN bus, and the pretend board has no such part". */
  why?: string;
  reach: Reach;
}

/**
 * Whether a simulated run can decide a requirement, from its own words and the values of the plan it names. A
 * requirement that speaks only of parts the run does not model, or whose figure lies outside what a run measures,
 * cannot be decided here; one that speaks only of modelled parts can.
 */
export function requirementReach(words: string, values: { name: string; value: string; unit?: string }[] = []): RequirementReach {
  const reach = reachOf(words);
  const named = values.filter((v) => v.name && new RegExp(`\\b${v.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(words));
  const beyond = named.map((v) => outsideRun(v.value, v.unit)).find(Boolean);
  if (reach.unmodelled.length && !reach.modelled.length) return { verdict: "unsupported", why: `speaks of ${list(reach.unmodelled)}, and ${UNMODELLED_NOTE}`, reach };
  if (beyond) return { verdict: "unsupported", why: beyond, reach };
  if (reach.unmodelled.length) return { verdict: "mixed", why: `speaks of ${list(reach.unmodelled)}, and ${UNMODELLED_NOTE}`, reach };
  if (reach.modelled.length) return { verdict: "modelled", reach };
  return { verdict: "none", reach };
}

const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** Words that ask a device to do something: with a part's name beside them, a statement is no mere context. */
const DOING = /\b(?:shows?|showing|displays?|displaying|draws?|scrolls?|sends?|sending|transmits?|receiv\w+|reads?|reading|writes?|writing|saves?|saving|stores?|storing|keeps?|remembers?|restores?|logs?|logging|drives?|driving|spins?|turns?|rotates?|moves?|steps?|plays?|beeps?|sounds?|connects?|publish\w*|subscrib\w*|advertis\w*|pairs?|scans?|sleeps?|wakes?|resets?|feeds?|kicks?|echo\w*|types?|counts?|measures?|samples?|prints?|reports?|sets?|updates?|uploads?|streams?|blinks?|lights?|toggles?|controls?)\b/i;

/**
 * The kinds of unmodelled part a statement set aside as context asks something of: it names the part and says what
 * the device does with it ("show the temperature on the OLED"). Words that only describe ("a board with a USB port")
 * name no doing and stay context.
 */
export function contextAsks(quote: string): string[] {
  const { modelled, unmodelled } = reachOf(quote);
  // A screen and a strip are modelled, and as easily left out of the list by calling them context.
  const parts = [...unmodelled, ...modelled.filter((k) => k === "a display" || k === STRIP_KIND)];
  // "A 128x64 OLED display" is a thing, not something to do.
  const words = quote.replace(/\b(a|an|the|my|its|oled|lcd|tft|i2c|spi|colou?r|small|ssd1\w+|sh110\d|st77\w+|ili9\w+|\d+ ?x ?\d+)\s+displays?\b/gi, "$1");
  return parts.length && DOING.test(words) ? parts : [];
}

// ── The board ───────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Names people call well-known boards by that share no word with Zephyr's own name for them, with that name. Each
 * is offered only where the installed Zephyr has the board.
 */
const NICKNAMES: [nick: RegExp, boards: string[]][] = [
  [/^blue[-_ ]?pill/, ["stm32_min_dev@blue"]],
  [/^black[-_ ]?pill/, ["blackpill_f411ce", "blackpill_f401ce", "blackpill_f401cc", "stm32_min_dev@black"]],
  [/^(?:raspberry[-_ ]?pi[-_ ]?)?pico[-_ ]?2(?![-_ ]?w)/, ["rpi_pico2"]],
  [/^(?:raspberry[-_ ]?pi[-_ ]?)?pico[-_ ]?w$/, ["rpi_pico/rp2040/w"]],
  [/^(?:raspberry[-_ ]?pi[-_ ]?)?pico$/, ["rpi_pico"]],
  [/^micro[-_: ]?bit(?:[-_ ]?v?1)?$/, ["bbc_microbit", "bbc_microbit_v2"]],
  [/^micro[-_: ]?bit[-_ ]?v?2$/, ["bbc_microbit_v2"]],
  [/^(?:stm32)?f4[-_ ]?disco(?:very)?$|^discovery[-_ ]?f4/, ["stm32f4_disco"]],
  [/^esp[-_ ]?32[-_ ]?(?:dev[-_ ]?(?:kit|module|board)?|wroom|wrover|node[-_ ]?mcu)|^node[-_ ]?mcu[-_ ]?(?:esp[-_ ]?)?32/, ["esp32_devkitc"]],
  [/^esp[-_ ]?32[-_ ]?s3[-_ ]?(?:dev[-_ ]?(?:kit|module|board)?|wroom)/, ["esp32s3_devkitc"]],
  [/^esp[-_ ]?32[-_ ]?c3[-_ ]?(?:dev[-_ ]?(?:kit|module|board)?|wroom|mini)(?![\w-]*c)/, ["esp32c3_devkitm"]],
  [/^esp[-_ ]?32[-_ ]?c6[-_ ]?(?:dev[-_ ]?(?:kit|module|board)?|wroom)/, ["esp32c6_devkitc"]],
  [/^(?:seeed(?:uino)?[-_ ]?(?:studio)?[-_ ]?)?xiao[-_ ]?nrf[-_ ]?52840[-_ ]?sense/, ["xiao_ble/nrf52840/sense"]],
  [/^(?:seeed(?:uino)?[-_ ]?(?:studio)?[-_ ]?)?xiao[-_ ]?(?:nrf[-_ ]?52840|ble)(?![-_ ]?sense)/, ["xiao_ble"]],
  [/^(?:seeed(?:uino)?[-_ ]?(?:studio)?[-_ ]?)?xiao[-_ ]?samd21/, ["seeeduino_xiao"]],
  [/^(?:raspberry[-_ ]?pi[-_ ]?)?pico[-_ ]?2[-_ ]?w$/, ["rpi_pico2/rp2350a/m33_0/w"]],
  [/^(?:arduino[-_ ]?)?uno[-_ ]?r4[-_ ]?wi-?fi$/, ["arduino_uno_r4@wifi"]],
  [/^(?:arduino[-_ ]?)?uno[-_ ]?r4(?:[-_ ]?minima)?$/, ["arduino_uno_r4@minima"]],
  [/^teensy[-_ ]?4\.?0/, ["teensy40"]],
  [/^teensy[-_ ]?4\.?1/, ["teensy41"]],
  [/^teensy[-_ ]?4$/, ["teensy40", "teensy41"]],
];

/** The boards a well-known everyday name is used for, whether or not a tree has them; more than one where the name does not say which. */
export function nicknamed(name: string): string[] {
  const plain = name.trim().toLowerCase();
  // The entry that says most is the one meant: "pico 2 w" is not only a "pico 2".
  const hits = NICKNAMES.filter(([re]) => re.test(plain)).map(([re, boards]) => ({ boards, said: re.exec(plain)![0].length }));
  const most = Math.max(0, ...hits.map((h) => h.said));
  return hits.filter((h) => h.said === most).flatMap((h) => h.boards);
}

/** Up to five board names of the tree that share most with a name it does not have, best first. */
export function nearBoards(name: string, known: Iterable<string>, limit = 5): string[] {
  const all = [...known];
  const has = new Set(all);
  const nick = nicknamed(name).filter((b) => has.has(b.split(/[@/]/)[0]!));
  const rest = nearByWords(name, all, limit);
  return [...new Set([...nick, ...rest])].slice(0, limit);
}

function nearByWords(name: string, known: Iterable<string>, limit: number): string[] {
  const tokens = (s: string) => s.toLowerCase().split(/[^a-z0-9]+|(?<=[a-z])(?=\d)|(?<=\d)(?=[a-z])/).filter((t) => t.length > 0);
  const want = tokens(name.split(/[@/]/)[0] ?? name);
  if (!want.length) return [];
  const joined = want.join("");
  const scored: { board: string; score: number }[] = [];
  for (const board of known) {
    const have = tokens(board);
    let score = 0;
    for (const t of want) {
      if (have.includes(t)) score += t.length > 1 ? 3 : 1;
      else if (t.length >= 3 && have.some((h) => h.startsWith(t) || t.startsWith(h) && h.length >= 3)) score += 2;
    }
    const flat = have.join("");
    if (flat.includes(joined) || joined.includes(flat)) score += 4;
    if (score >= 3) scored.push({ board, score: score - Math.abs(have.length - want.length) * 0.1 });
  }
  return scored.sort((a, b) => b.score - a.score || a.board.length - b.board.length || a.board.localeCompare(b.board)).slice(0, limit).map((s) => s.board);
}

/**
 * A name that is no one board: a chip's, one that several boards share, or one that leaves open which of the board's
 * processors is meant. No image is built until the person has said which; `why` names them.
 */
export function boardToName(name: string, why: string): Unsupported {
  return {
    what: `building for "${name}" as it is named`,
    evidence: why,
    scope: "board",
    instead: "No board build is made until one is named. The simulated run is not affected.",
    carryOn: "ask the person which one they have, then call plan again with that name as board",
  };
}

/**
 * A board the tree does not have: the image for it is the person's to build; the simulated run is not affected.
 * `same`: boards it has with the same chip, one of which builds an image that chip runs.
 */
export function unknownBoard(name: string, zephyrVersion: string | undefined, near: string[], same: string[] = []): Unsupported {
  if (same.length) return {
    what: `building for "${name}"`,
    evidence: `Zephyr${zephyrVersion ? ` ${zephyrVersion}` : ""}, which Deployable builds with, has no board of that name`,
    scope: "board",
    instead: `Zephyr has boards with the same chip: ${same.slice(0, 6).join(", ")}${same.length > 6 ? ", …" : ""}. An image built for one of them runs on that chip, with the pins of the person's own board set in an overlay.`,
    carryOn: "tell the person that, ask which pins their board uses, and call plan again with the nearest of those boards; the overlay then names their pins. Its clock crystal and memory must match theirs, so have them check before they program the board",
  };
  return {
    what: `building for "${name}"`,
    evidence: `Zephyr${zephyrVersion ? ` ${zephyrVersion}` : ""}, which Deployable builds with, has no board of that name${near.length ? `; near names it has: ${near.join(", ")}` : ""}`,
    scope: "board",
    instead: "No board build is made for it. The simulated run is not affected, and the rest of the result below stands.",
    carryOn: `${near.length ? "if the person's board is one of those names, ask them and call plan again with it; otherwise" : "ask the person for the board's Zephyr name if it has one; otherwise"} the image for their board is theirs to build with their own board files`,
  };
}

/** Whether a build's output says the tree has no such board. */
export const saysUnknownBoard = (output: string) => /No board named '[^'\n]*' found|Invalid BOARD/.test(output);

// ── This computer ───────────────────────────────────────────────────────────────────────────────────────────────

const OS_NAME: Record<string, string> = { darwin: "macOS", win32: "Windows", linux: "Linux" };

/** What this computer cannot do, from its system and processor alone. Empty on Linux x86-64. */
export function hostLimits(platform: string, arch: string, opts: { wsl?: boolean } = {}): Unsupported[] {
  const out: Unsupported[] = [];
  const os = OS_NAME[platform] ?? platform;
  if (platform === "win32" && !opts.wsl) {
    out.push({
      what: "Windows without WSL", evidence: "Deployable's installers and simulated runs need Linux", limit: "machine", scope: "machine",
      instead: "Run Claude Code inside WSL (Ubuntu) to use them. Nothing was installed or run.",
      carryOn: "write the code as planned, without a simulated run or a board build from Deployable here; the person's word at the board (requirement_witness) decides the requirements",
    });
  } else if (platform !== "linux") {
    out.push({
      what: `simulated runs on ${os}`, evidence: "Zephyr's native_sim board builds only on Linux; on Windows, inside WSL", limit: "machine", scope: "machine",
      instead: "No requirement is decided by a run here. Deployable still builds for the board and writes the page.",
      carryOn: "write the code; the person's word at the board (requirement_witness) decides the requirements, or verify can run later on a Linux machine",
    });
  }
  if (!(platform === "linux" && arch === "x64")) {
    out.push({
      what: "the register trace", evidence: `it runs Renode, which Deployable installs on Linux x86-64 only; this is ${os} on ${arch}`, limit: "machine", scope: "machine",
      instead: "Nothing about the chip's registers is decided here. The rest of the result stands.",
      carryOn: "leave the registers out of what you report as checked",
    });
  }
  return out;
}

/** The command the installer gives for what is missing, for the person to agree to: it needs administrator rights. */
const installCommand = (output: string): string => {
  const command = /The command: ((?:sudo (?:apt-get|dnf|zypper) install -y|sudo pacman -S --needed|brew install) [a-z0-9 .+-]+)/.exec(output)?.[1]?.trim().replace(/\.$/, "");
  return command ? ` with \`${command}\` (show them the command and run it only if they agree; where it asks for a password, they run it themselves)` : "";
};

/**
 * Why an install could not be made on this computer, from the installer's output: a host that could not be reached,
 * or a tool that is missing. Undefined when the output shows neither (the failure is then reported as it is).
 */
export function installLimit(output: string, what = "the first simulated run downloads Zephyr (from github.com, about 750 MB on the disk, and Python packages from pypi.org)"): Unsupported | undefined {
  const missing = /^Missing: ([^\n]+?)\.?\s*(?:Install|$)/m.exec(output)?.[1]?.trim();
  if (missing) {
    return {
      what: `installing what Deployable needs`, evidence: `${what}, and this computer lacks ${missing}`, limit: "yet", scope: "machine",
      instead: "Nothing was run, decided or recorded. Nothing in the program needs changing.",
      carryOn: `write the code as planned. Tell the person that ${missing} must be installed on this computer${installCommand(output) || " (their package manager has it)"}, and call verify again once it is`,
    };
  }
  const line = output.split("\n").map((l) => l.trim()).find((l) => /Could not resolve host|Failed to connect|Connection (?:refused|timed out|reset)|Network is unreachable|Temporary failure in name resolution|ConnectionError|NewConnectionError|SSL(?:Error)?[: ]|certificate verify failed|The requested URL returned error: \d+|\b40[37] (?:Forbidden|Proxy)|unable to access '|No matching distribution found|timed out/i.test(l));
  if (!line) return undefined;
  const host = /(?:resolve host:?|connect to|access 'https?:\/\/|host=')\s*'?([a-z0-9.-]+\.[a-z]{2,})/i.exec(line)?.[1];
  return {
    what: `installing what Deployable needs`, evidence: `${what}, and that download failed: ${line.replace(/^(?:fatal|error|ERROR|curl: \(\d+\)):?\s*/, "").slice(0, 200)}`, limit: "yet", scope: "machine",
    instead: "Nothing was run, decided or recorded. Nothing in the program needs changing.",
    carryOn: `write the code as planned. Once this computer can reach ${host ?? "github.com and pypi.org"}, call verify again; the install picks up where it stopped`,
  };
}

/**
 * The same, from what ensureZephyr reports when its install failed ("Zephyr could not be installed: <why>."): the
 * install is something this computer could not do yet, whatever stopped it, and nothing in the program changes that.
 */
export function zephyrInstallLimit(problem: string): Unsupported | undefined {
  const m = /^(?:Zephyr could not be installed|The Zephyr modules this board needs \([^)\n]*\) could not be fetched)[.:]\s*([^\n]*)/.exec(problem.trimStart());
  if (!m) return undefined;
  const why = m[1]!.replace(/\.$/, "").slice(0, 300) || "the installer stopped without saying why";
  const tool = /Missing: ([^.\n]+)/.exec(problem)?.[1]?.trim();
  return {
    what: "the first simulated run on this computer", evidence: `it downloads Zephyr (from github.com, about 750 MB on the disk, and Python packages from pypi.org), and that did not work: ${why}`, limit: "yet", scope: "machine",
    instead: "Nothing was run, decided or recorded. Nothing in the program needs changing.",
    carryOn: tool
      ? `write the code as planned. Tell the person that ${tool} must be installed on this computer${installCommand(problem)}, and call verify again once it is`
      : "write the code as planned. Once this computer can reach github.com and pypi.org, call verify again; the install picks up where it stopped",
  };
}

/** A board whose compiler is not on this computer and could not be installed. `reason` is the first line of why. */
export function noCompiler(board: string, reason: string): Unsupported {
  return {
    what: `building for ${board}`, evidence: reason.split("\n")[0]!.replace(/\.$/, "").slice(0, 300), limit: "yet", scope: "board",
    instead: "Nothing in the program needs changing, and the simulated run stands.",
    carryOn: "tell the person what it takes, and call verify again once this computer has the compiler",
  };
}

// ── The simulated run ───────────────────────────────────────────────────────────────────────────────────────────

/** Names a program may reach on the pretend board. */
/**
 * Names a program may reach on the pretend board, and names of the same families beyond the ones it has (led5, sw2):
 * such a name is a slip in the program, to be put right there, and never a part the run "does not support".
 */
const PRETEND_NAME = new RegExp(`^(?:led\\d+|sw\\d+|pwm_?led\\d+|zephyr_user|zephyr_console|zephyr_shell_uart|zephyr_display|zephyr_touch|led_strip|${PRETEND_SENSORS.map(([a]) => a).join("|")})$`);

export interface SimBuildLimit {
  /** device: a devicetree device the pretend board lacks. console: console or UART input. hostlib: a library this computer lacks. compiler: no C compiler here. */
  kind: "device" | "console" | "hostlib" | "compiler";
  /** The devicetree name, the library or the tool. */
  name: string;
  /** How the program names it: DT_ALIAS(ambient_temp0). */
  as?: string;
}

/**
 * What a failed build for the pretend board failed on, where that is a limit of the simulated run and no fault of the
 * program: a device the pretend board does not have, a host library a simulated driver needs, or no compiler here.
 * Undefined for any other failure, which is the program's to fix.
 */
export function simBuildLimit(output: string): SimBuildLimit | undefined {
  const named = /__device_dts_ord_DT_N_(ALIAS|NODELABEL|CHOSEN)_([a-z0-9_]+?)_ORD\b/.exec(output) ?? /\bDT_N_(ALIAS|NODELABEL|CHOSEN)_([a-z0-9_]+?)(?:_P_|_ORD|_BUS|_FOREACH|_EXISTS|_FULL_NAME|_PATH)\w*['’]? undeclared/.exec(output);
  if (named && !PRETEND_NAME.test(named[2]!)) {
    const macro = named[1] === "ALIAS" ? "DT_ALIAS" : named[1] === "CHOSEN" ? "DT_CHOSEN" : "DT_NODELABEL";
    return { kind: "device", name: named[2]!, as: `${macro}(${named[2]})` };
  }
  // Only what stopped the build: every Zephyr build prints "Could NOT find" lines for optional tools it goes on without.
  const lib = /None of the required '([^'\n]+)' found/.exec(output);
  if (lib) return { kind: "hostlib", name: lib[1]!.split(";")[0]! };
  if (/No CMAKE_C_COMPILER could be found|is not able to compile a simple test program|\b(?:gcc|cc): (?:command )?not found/.test(output)) return { kind: "compiler", name: "gcc" };
  // A device that is in the pretend board's description but has no driver there: the console's UART without a serial driver.
  const ord = /undefined reference to [`'‘]__device_dts_ord_(\d+)['’]/.exec(output);
  if (ord) return { kind: "console", name: `__device_dts_ord_${ord[1]}` };
  return undefined;
}

/** The reply for a simulated build stopped by such a limit. */
export function simBuildLimitText(l: SimBuildLimit): string {
  const head = `${NOT_SUPPORTED} (simulated run)`;
  if (l.kind === "device") {
    const guard = l.as?.startsWith("DT_CHOSEN") ? `#if DT_HAS_CHOSEN(${l.name})` : l.as?.startsWith("DT_NODELABEL") ? `#if DT_NODE_EXISTS(DT_NODELABEL(${l.name}))` : `#if DT_HAS_ALIAS(${l.name})`;
    return `${head}: the device ${l.name} (${l.as}).\nThe pretend board has only ${PRETEND_PARTS}; it has no other I2C or SPI devices, CAN or other parts. The program is not at fault, and nothing was decided.\nCARRY ON: if ${l.name} is a sensor the program reads through Zephyr's sensor API, reach it through one of the pretend sensors' names instead (${PRETEND_SENSOR_NAMES}; the person's board then needs that alias in its devicetree or the project's overlay for it), and give the run its values as inputs. Otherwise keep the code that uses ${l.name} inside ${guard} … #endif. It is then compiled in on the person's board and left out on the pretend one, so the rest runs and is checked. Call verify again, with no check for the requirement about ${l.name}: give that requirement the method unsupported in plan (or manual, if the person will check it at the board). ${NO_RESULT}`;
  }
  if (l.kind === "console") {
    return `${head}: a device the pretend board describes but has no driver for (the build could not link ${l.name}; this is what a bus, a second serial port or another device without a simulated driver gives, or a console read in a project that describes the simulated board itself).\nThe pretend board has only ${PRETEND_PARTS}. The program is not at fault, and nothing was decided.\nCARRY ON: keep the code that uses that device out of the simulated build (#if DT_HAS_CHOSEN(name) or #if DT_HAS_ALIAS(name) for a device named in the devicetree; #ifndef CONFIG_BOARD_NATIVE_SIM otherwise), and call verify again with no check for the requirement about it: give that requirement the method unsupported in plan (or manual). ${NO_RESULT}`;
  }
  if (l.kind === "hostlib") {
    return `${NOT_SUPPORTED} ON THIS MACHINE (simulated run): a simulated driver that needs the library ${l.name} on this computer, which is not installed.\nThe program is not at fault, and nothing was decided. The pretend board has only ${PRETEND_PARTS}.\nCARRY ON: keep the setting that brings the driver in (touch input, a simulated sound card) out of the simulated build: put it in the board's own settings file (boards/<board>.conf) and not in prj.conf, and call verify again. Give the requirement about that part the method unsupported in plan (or manual). ${NO_RESULT}`;
  }
  return `${NOT_SUPPORTED} ON THIS MACHINE YET (simulated run): building a program for this computer, which has no C compiler (${l.name}).\nThe program is not at fault, and nothing was run, decided or recorded.\nCARRY ON: write the code as planned. Tell the person a C compiler must be installed on this computer (on Ubuntu: apt install build-essential), and call verify again once it is. ${NO_RESULT}`;
}

/** Settings whose effects a simulated run never sees, with what each is. Matched on prj.conf lines set to y. */
const UNSEEN_SETTINGS: [setting: RegExp, what: string][] = [
  [/^BT(?:_|$)/, "Bluetooth"], [/^(?:NETWORKING|NET_\w+|WIFI\w*|MQTT_LIB|LWM2M|HTTP_CLIENT)$/, "networking or Wi-Fi"], [/^CAN(?:_|$)/, "CAN"],
  [/^USB_DEVICE_STACK\w*$|^USBD_\w+$/, "USB"], [/^(?:NVS|SETTINGS|FLASH|FLASH_MAP|ZMS)$/, "memory kept across resets"], [/^(?:WATCHDOG|WDT_\w+)$/, "the watchdog"],
  [/^PM(?:_DEVICE)?$/, "sleep modes"], [/^RTC$/, "the real-time clock"], [/^DAC$/, "a DAC"], [/^I2S$|^AUDIO\w*$/, "audio"],
  [/^STEPPER$/, "a stepper motor"], [/^I2C$/, "I2C devices"], [/^SPI$/, "SPI devices"], [/^INPUT_(?:GT911|FT5336|CST8\w*|XPT2046)$/, "touch input"],
  [/^UART_ASYNC_API$/, "the serial port's async calls (the pretend console answers polling and interrupt-driven reads only)"], [/^EEPROM$/, "an EEPROM"],
];

/** The parts a project's settings turn on whose effects no simulated run sees: [{ what: "Bluetooth", setting: "CONFIG_BT" }]. */
export function unseenSettings(prjConf: string): { what: string; setting: string }[] {
  const out: { what: string; setting: string }[] = [];
  for (const m of prjConf.matchAll(/^\s*CONFIG_([A-Z0-9_]+)\s*=\s*y\s*$/gm)) {
    const hit = UNSEEN_SETTINGS.find(([re]) => re.test(m[1]!));
    if (hit && !out.some((o) => o.what === hit[1])) out.push({ what: hit[1], setting: `CONFIG_${m[1]}` });
  }
  return out;
}

/** One line for a run's reply: what was built in but never seen. */
export function unseenSettingsText(found: { what: string; setting: string }[]): string {
  if (!found.length) return "";
  return `${NOT_SUPPORTED} (simulated run): ${found.map((f) => `${f.what} (${f.setting})`).join(", ")}. The code was built and run, but nothing it does with ${found.length === 1 ? "that" : "those"} is seen or checked here. The rest of the result stands.`;
}

/** Devicetree names a program reaches (DT_ALIAS, DT_CHOSEN) that the pretend board does not have. */
export function unmodelledNames(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
  const out = new Set<string>();
  for (const m of code.matchAll(/\bDT_(?:ALIAS|CHOSEN)\(\s*([a-z0-9_]+)\s*\)/g)) if (!PRETEND_NAME.test(m[1]!)) out.add(m[1]!);
  return [...out];
}

/** What a run can be given, as a reply says it. */
export const RUN_INPUTS = `press and release sw0 and sw1, set ain0 and ain1 (0 to 3300 mV, at once or as a ramp), give the pretend sensors their readings (${PRETEND_SENSOR_NAMES}) type lines into the console (name "console") and touch the screen of a Zephyr program that listens to a touch panel (name "touch")`;

/** Inputs of a run that the pretend board cannot be given: only buttons, analogue inputs, the pretend sensors, the console and the touch screen can. */
export function unmodelledInputs(names: string[]): string[] {
  const sensors = new Set(PRETEND_SENSORS.map(([a]) => a));
  return [...new Set(names.filter((n) => !/^(?:sw\d+|ain\d+|button\d+|console|touch|screen)$/i.test(n.trim()) && !sensors.has(n.trim().split(".")[0]!)))];
}

/** The reply for inputs the run cannot give. */
export function unmodelledInputsText(names: string[]): string {
  const serial = names.some((n) => /uart|serial|usart|stdin|shell|rx/i.test(n));
  return `${NOT_SUPPORTED} (simulated run): the input${names.length === 1 ? "" : "s"} ${names.map((n) => `"${n}"`).join(", ")}.\nThe run can ${RUN_INPUTS}; it cannot drive any other part${serial ? " (typed input goes to the console only: name it console; a second serial port is not modelled)" : ""}. Nothing was run, so nothing was decided.\nCARRY ON: remove ${names.length === 1 ? "that input" : "those inputs"} and the checks that need ${names.length === 1 ? "it" : "them"} from this verify call, and call it again for the rest. Give the requirement that needs ${names.length === 1 ? "it" : "them"} the method unsupported in plan (or manual, if the person will check it at the board). ${NO_RESULT}`;
}

// ── Requirements ────────────────────────────────────────────────────────────────────────────────────────────────

/** The refusal of a result for a requirement Deployable cannot decide. */
export function noResultFor(id: string, title: string, why?: string): string {
  return `${NOT_SUPPORTED}: a result for ${id} (${title}${why ? `: ${why}` : ""}).\nDeployable records no result for it, by a check or by your judgement. Nothing was recorded.\nCARRY ON: if the person checks it at their board, record their own words with requirement_witness. Otherwise claim nothing for it, and tell the person Deployable did not check it.`;
}

// ── The register trace and the board's serial port ──────────────────────────────────────────────────────────────

/**
 * A register trace that could not be made, in the fixed form, from the tracer's own reason: a core the tracer does
 * not run or a chip with no description is a limit of Deployable's; an emulator or a description that could not be
 * fetched is one of this computer's, for now. Empty for any other reason (the trace itself went wrong).
 */
export function traceLimitText(reason: string): string {
  const rest = "Nothing about the chip's registers was decided; the rest of the result stands.";
  if (/tracer has no .* core|names no processor core/i.test(reason)) return `${NOT_SUPPORTED}: the register trace of this chip (${reason}; the tracer runs Arm Cortex-M0, M0+, M3, M4, M7, M23 and M33 cores only). ${rest}`;
  if (/needs Linux on x86-64/i.test(reason)) return `${NOT_SUPPORTED} ON THIS MACHINE: the register trace (it runs Renode, which Deployable installs on Linux x86-64 only). ${rest}`;
  if (/could not (?:be )?(?:reach|install|download|fetch)|not every source could be asked|unreachable|is not installed/i.test(reason)) return `${NOT_SUPPORTED} ON THIS MACHINE YET: the register trace (${reason.slice(0, 240)}). ${rest} Verify again once this computer can download what it needs.`;
  if (/memory layout could not be worked out/i.test(reason)) return `${NOT_SUPPORTED}: the register trace of this image (it does not begin with its vector table and names none, so where its stack and RAM lie is not known; the tracer takes an Arm Cortex-M image that begins with its vector table or names it by a symbol). ${rest}\nCARRY ON: the simulated run and the board build are not affected. ${NO_RESULT}`;
  if (/no SVD for this chip/i.test(reason)) return `${NOT_SUPPORTED}: the register trace of this chip (Deployable reads chips from Arm CMSIS packs and found no description, SVD, for it). ${rest}`;
  return "";
}

/** A serial port that is not on this computer: no board is attached to it (a cloud session has none). */
export function noSerialPortText(port: string, reason: string): string {
  return `${NOT_SUPPORTED} ON THIS MACHINE: reading the board's serial port (${port} could not be opened: ${reason.replace(/\.$/, "").slice(0, 200)}).\nNo board is attached to this computer at that port. Nothing was read or recorded.\nCARRY ON: ask the person which port their board is on if it is plugged into this computer; otherwise ask them to copy what the board prints, or record what they saw with requirement_witness. ${NO_RESULT}`;
}

/**
 * An emulated run this computer cannot make because the emulator is not on it. `program` is the command that was
 * not found (qemu-system-arm, renode); `reason` is what starting it said.
 */
export function noEmulatorText(program: string, reason: string): string {
  const qemu = /qemu/i.test(program);
  return notSupportedText({
    what: `emulated runs on ${qemu ? "QEMU" : "Renode"}`,
    evidence: `${program} could not be started here: ${reason.replace(/\s+/g, " ").replace(/\.$/, "").slice(0, 160)}`,
    limit: "machine", scope: "machine",
    instead: `${qemu ? "QEMU is installed with this computer's package manager (on Debian or Ubuntu: apt install qemu-system-arm), which is the person's to decide" : "Deployable installs Renode itself on Linux x86-64 only; elsewhere it is installed by hand and put on the PATH"}. Nothing was run or recorded.`,
    carryOn: "tell the person the emulator is not on this computer, and ask before installing anything; what the program prints can still be read from the real board with serial_capture",
  });
}

/** An emulated run of a chip no emulator Deployable uses has a model of: it runs on the board only. */
export function noEmulatedRunText(chip: string, starter?: string): string {
  return notSupportedText({
    what: `an emulated run of the ${chip}`,
    evidence: `no emulator Deployable uses models this chip${starter ? `; this folder holds the starter ${starter}` : ""}`,
    scope: "run",
    instead: "The program runs on the board only. Nothing was run or recorded.",
    carryOn: "program the board with flash where it is plugged into this computer, or give the person the firmware file; read what it prints with serial_capture, and record what the person sees with requirement_witness",
  });
}

/** The oldest Zephyr whose simulated board (native_sim/native/64) Deployable's run is made for. */
export const OLDEST_ZEPHYR = "3.7";

/**
 * A Zephyr tree a simulated run cannot be made with: one older than the simulated board Deployable uses, or a folder
 * that is no Zephyr tree at all (it has no VERSION file). `version` is the tree's own, undefined where it has none;
 * `base` is where the tree is, as ZEPHYR_BASE names it. Undefined for a tree that will do.
 */
export function zephyrTreeLimit(version: string | undefined, base: string): Unsupported | undefined {
  const m = /^(\d+)\.(\d+)/.exec(version ?? "");
  const [needMajor, needMinor] = OLDEST_ZEPHYR.split(".").map(Number) as [number, number];
  if (m && (Number(m[1]) > needMajor || (Number(m[1]) === needMajor && Number(m[2]) >= needMinor))) return undefined;
  return {
    what: m ? `simulated runs with Zephyr ${version}` : "simulated runs with this Zephyr tree",
    evidence: m ? `ZEPHYR_BASE is ${base}; the simulated board Deployable uses needs Zephyr ${OLDEST_ZEPHYR} or later` : `ZEPHYR_BASE is ${base}, which has no VERSION file, so it is not a Zephyr tree Deployable can read`,
    limit: "machine", scope: "machine",
    instead: "Start Claude Code without ZEPHYR_BASE set and Deployable uses its own Zephyr, installed on first use. Nothing was run, decided or recorded.",
    carryOn: "tell the person which Zephyr this is and that the choice of tree is theirs; write the code as planned",
  };
}

/**
 * The programs a simulated run needs on this computer. With Deployable's own Zephyr: a C compiler for this computer,
 * git, and something to download with; the installer brings the rest. With a Zephyr the person set up themselves
 * (ZEPHYR_BASE), what its build is made of as well.
 */
export const runToolsMissing = (own: boolean, has: (tool: string) => boolean): string[] =>
  [...["gcc", "git", ...(own ? [] : ["cmake", "ninja", "python3"])].filter((t) => !has(t)), ...(own && !has("curl") && !has("wget") ? ["curl"] : [])];

/** The command that installs programs with this computer's package manager; undefined where none is known. */
export function installWith(missing: string[], has: (tool: string) => boolean): string | undefined {
  const names = (map: Record<string, string>) => missing.map((m) => map[m] ?? m).join(" ");
  if (has("apt-get")) return `sudo apt-get install -y ${names({ gcc: "gcc libc6-dev", ninja: "ninja-build", python3: "python3 python3-venv" })}`;
  if (has("dnf")) return `sudo dnf install -y ${names({ ninja: "ninja-build" })}`;
  if (has("pacman")) return `sudo pacman -S --needed ${names({ python3: "python" })}`;
  if (has("zypper")) return `sudo zypper install -y ${names({})}`;
  if (has("brew")) return `brew install ${names({ python3: "python" })}`;
  return undefined;
}

/** Simulated runs this computer cannot make until the named programs are installed. Undefined when none is missing. */
export function missingToolsLimit(missing: string[], command?: string): Unsupported | undefined {
  if (!missing.length) return undefined;
  return {
    what: "simulated runs", evidence: `${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} not installed on this computer, and a simulated run needs ${missing.length === 1 ? "it" : "them"}`,
    limit: "yet", scope: "machine",
    instead: "Nothing in the request or the code is at fault. The requirements are still held to the person's words, and the page is written.",
    carryOn: `write the code as planned; tell the person that ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} missing${command ? ` and that \`${command}\` installs ${missing.length === 1 ? "it" : "them"} (run it only if they agree; where it asks for a password, they run it themselves)` : " and ask before installing anything"}; call verify once ${missing.length === 1 ? "it is" : "they are"} there`,
  };
}
