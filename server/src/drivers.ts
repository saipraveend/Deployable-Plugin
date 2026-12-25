/**
 * The driver Zephyr has for a part on a board: a sensor, a display, a radio, a clock, a memory, a motor driver.
 *
 * Zephyr has drivers for well over a thousand parts, and each is used the same way: a node in the board's overlay
 * that names it, the properties its description asks for, and one setting for its kind. What the node must say is in
 * the installed Zephyr itself, in the description of the part (dts/bindings) and in the nodes that its samples,
 * shields and boards have for it. It is read from there, not recalled: a wrong name or a missing property fails a
 * build, or builds a program that finds no device. With a board, the overlay is written for that board: on the bus
 * its connector carries, with the pins to wire.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { settleBoard } from "./boards.js";
import { zephyrBoard, zephyrVersion } from "./build.js";
import { boardFileText, overlayFile } from "./target.js";

/** `choices` are the only values it takes, where there are such; `usual` is its value where a node does not say it. */
export interface Property { name: string; type: string; required: boolean; about: string; choices?: string[]; usual?: string }
export interface Binding {
  compatible: string;
  /** The folder of dts/bindings it is described in: sensor, display, rtc. */
  group: string;
  about: string;
  /** Everything the description says, for names it only mentions (AM2303 in the DHT's). */
  said: string;
  /** The description as it is written, line by line. */
  whole: string;
  /** The buses it can be on: i2c, spi, i3c, uart, w1; none for a part on plain pins, or a peripheral of a chip. */
  buses: string[];
  /** What a node of it can say, by the bus it is on ("" where it is on none). */
  on: Record<string, Property[]>;
}

const read = (f: string): string => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
const list = (dir: string): string[] => { try { return readdirSync(dir).sort(); } catch { return []; } };
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** Every file under a folder that has one of these endings. */
function files(dir: string, ends: RegExp, depth = 8): string[] {
  const out: string[] = [];
  for (const f of list(dir)) {
    const full = path.join(dir, f);
    if (ends.test(f)) out.push(full);
    else if (depth > 0 && !f.includes(".") && statSync(full, { throwIfNoEntry: false })?.isDirectory()) out.push(...files(full, ends, depth - 1));
  }
  return out;
}

/** The parts of a binding file at its left edge, by key, each with the lines below it. */
function sections(yaml: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let cur: string[] | undefined;
  for (const line of yaml.split(/\r?\n/)) {
    const m = /^([A-Za-z][\w#-]*|"[^"]+"):\s*(.*)$/.exec(line);
    if (m) { cur = [m[2]!.replace(/\s+#.*$/, "")]; out.set(m[1]!.replace(/"/g, ""), cur); } else if (cur && !/^#/.test(line)) cur.push(line);
  }
  return out;
}
/** A text value: on the key's own line, or the block below it. */
const words = (lines: string[] | undefined): string => {
  if (!lines) return "";
  const first = lines[0]!.trim();
  const all = /^[|>][+-]?\d*$/.test(first) || !first ? lines.slice(1) : lines;
  return all.map((l) => l.trim()).join("\n").trim().replace(/^(["'])([\s\S]*)\1$/, "$2");
};
/** The files a binding includes, whichever of the three ways it lists them. */
const included = (lines: string[] | undefined): string[] => (lines ? [...lines.join("\n").replace(/#.*$/gm, "").matchAll(/[\w,.+-]+\.yaml/g)].map((m) => m[0]) : []);

function propertiesOf(lines: string[] | undefined): Property[] {
  const out: Property[] = [];
  let cur: Property | undefined;
  let about = false, choices = false;
  for (const line of (lines ?? []).slice(1)) {
    const top = /^ {2}([\w#,.+-]+|"[^"]+"):\s*$/.exec(line);
    if (top) { cur = { name: top[1]!.replace(/"/g, ""), type: "", required: false, about: "" }; out.push(cur); about = choices = false; continue; }
    if (!cur) continue;
    const key = /^ {4}([\w-]+):\s*(.*)$/.exec(line);
    if (key) {
      about = key[1] === "description";
      choices = key[1] === "enum";
      const v = key[2]!.replace(/\s+#.*$/, "").trim();
      if (key[1] === "type") cur.type = v.replace(/["']/g, "");
      else if (key[1] === "required") cur.required = v === "true";
      else if (key[1] === "default") cur.usual = v.replace(/^["']|["']$/g, "");
      else if (key[1] === "const") cur.choices = [v.replace(/^["']|["']$/g, "")];
      else if (choices && v) cur.choices = v.replace(/^\[|\]$/g, "").split(",").map((x) => x.trim().replace(/^["']|["']$/g, ""));
      else if (about && !/^[|>]/.test(v)) cur.about = v.replace(/^["']|["']$/g, "");
    } else if (choices && /^ {6}- /.test(line)) (cur.choices ??= []).push(line.trim().slice(2).replace(/\s+#.*$/, "").trim().replace(/^["']|["']$/g, ""));
    else if (about && line.trim() && cur.about.length < 160) cur.about = `${cur.about} ${line.trim()}`.trim();
  }
  return out;
}

interface Index { version?: string; bindings: Binding[]; }
const indexes = new Map<string, Index>();

/** Every part and peripheral the tree describes: those of one name that differ by bus (I2C, SPI) as one. Read once for each release. */
export function bindings(base: string): Binding[] {
  const version = zephyrVersion(base);
  const had = indexes.get(base);
  if (had && had.version === version) return had.bindings;
  const root = path.join(base, "dts", "bindings");
  const raw = new Map<string, { file: string; s: Map<string, string[]> }>();
  for (const f of files(root, /\.yaml$/)) raw.set(path.basename(f), { file: f, s: sections(read(f)) });
  const whole = (name: string, seen = new Set<string>()): { buses: string[]; properties: Map<string, Property> } => {
    const out = { buses: [] as string[], properties: new Map<string, Property>() };
    const r = raw.get(name);
    if (!r || seen.has(name)) return out;
    seen.add(name);
    for (const inc of included(r.s.get("include"))) {
      const sub = whole(inc, seen);
      out.buses.push(...sub.buses);
      for (const [k, p] of sub.properties) out.properties.set(k, p);
    }
    const on = words(r.s.get("on-bus"));
    if (on) out.buses.push(...(on.match(/[\w-]+/g) ?? []));
    // A property named again adds to what the included file says of it.
    for (const p of propertiesOf(r.s.get("properties"))) {
      const above = out.properties.get(p.name);
      out.properties.set(p.name, { name: p.name, type: p.type || above?.type || "", required: p.required || Boolean(above?.required), about: p.about || above?.about || "", ...(p.choices ?? above?.choices ? { choices: p.choices ?? above?.choices } : {}), ...(p.usual ?? above?.usual ? { usual: p.usual ?? above?.usual } : {}) });
    }
    return out;
  };
  const made = new Map<string, Binding>();
  for (const [name, { file, s }] of raw) {
    const compatible = words(s.get("compatible"));
    if (!compatible) continue;
    const w = whole(name);
    const buses = w.buses.length ? [...new Set(w.buses)] : [""];
    const on = Object.fromEntries(buses.map((b) => [b, [...w.properties.values()]]));
    const about = words(s.get("title")) || words(s.get("description")).split(/\n\s*\n|\n(?=[-*•])/)[0]!.replace(/\s+/g, " ");
    const said = `${words(s.get("title"))} ${words(s.get("description"))} ${[...w.properties.keys()].join(" ")}`;
    const group = path.relative(root, file).split(path.sep)[0]!;
    const same = made.get(compatible);
    if (!same) { made.set(compatible, { compatible, group, about, said, whole: words(s.get("description")), buses: buses.filter(Boolean), on }); continue; }
    same.buses = [...new Set([...same.buses, ...buses.filter(Boolean)])];
    Object.assign(same.on, on);
  }
  const all = [...made.values()];
  indexes.set(base, { ...(version ? { version } : {}), bindings: all });
  return all;
}

/** Modules and everyday names, by the part that is on them. */
const KNOWN_AS: [RegExp, string][] = [
  [/^gy521$/, "mpu6050"], [/^(?:neopixels?|ws2812b?|ws2813|sk6812|addressable(?:rgb)?leds?)$/, "ws2812"], [/^rfm9[568]w?$/, "sx1276"],
  [/^am230[123]$/, "dht22"], [/^(?:w25q\w*|spinorflash|mx25\w*|gd25q\w*)$/, "spi-nor"], [/^(?:microsd|sd|sdcard|microsdcard|tfcard)$/, "sdhc-spi-slot"],
  [/^(?:lcd1602|lcd2004|1602lcd|2004lcd|16x2lcd|20x4lcd|characterlcd)$/, "hd44780"], [/^(?:neo[678]m\w*|ubloxneo\w*|gps|gnss)$/, "gnss-nmea-generic"],
  [/^(?:(?:at|cat|br|m)?24(?:c|lc|aa|fc|cw|cs|m)\w*|(?:at|m)24\w*|i2ceeprom|eeprom)$/, "at24"], [/^(?:(?:at|cat|br)?25(?:c|lc|aa|cs|m)\w*|at25\d\w*|m95\w*|spieeprom)$/, "at25"], [/^pcf857[45]\w*$/, "pcf857x"], [/^(?:28byj48|uln2003)$/, "h-bridge-stepper-ctrl"],
];
/** Parts that are a plain pin to a program: they need no driver of their own. */
const PLAIN: [RegExp, string][] = [
  [/^(?:\w*servos?|sg90|mg90s|mg99[56]r)$/, "A servo is a PWM output: pwm_led0 (PWM_DT_SPEC_GET(DT_ALIAS(pwm_led0))) with a pulse of 1 to 2 ms every 20 ms."],
  [/^(?:\w*relays?|leds?|mosfets?|solenoids?|activebuzzers?)$/, "It is a digital output: led0 to led3 by the board's names, or an alias on the pin the person names."],
  [/^(?:passivebuzzers?|buzzers?|piezos?|dcmotors?|fans?)$/, "It is a PWM output (pwm_led0 to pwm_led3), through a transistor or motor driver where it takes more current than a pin gives."],
  [/^(?:buttons?|switch(?:es)?|pushbuttons?|limitswitch(?:es)?|pirs?|hcsr50[15])$/, "It is a digital input: sw0 or sw1 by the board's names, or an alias on the pin the person names."],
  [/^(?:potentiometers?|pots?|ldrs?|photoresistors?|joysticks?|lm35|tmp36)$/, "It is an analogue input: ain0 or ain1 (io-channels under zephyr,user)."],
];

/** The kinds of part a person wires to a board; the rest of the bindings describe what is inside a chip. */
const PART_GROUPS = new Set(["sensor", "display", "auxdisplay", "led", "led_strip", "rtc", "lora", "gnss", "haptics", "stepper", "input", "biometrics", "fuel-gauge", "charger", "modem", "w1", "audio", "buzzer", "sd", "fpga", "wifi", "bluetooth", "ieee802154"]);

/** Part numbers the drivers' own settings name ("BME280/BMP280 sensor"), by the compatible they are for. */
const settingNames = new Map<string, Map<string, string>>();
function namedInSettings(base: string): Map<string, string> {
  const key = `${base} ${zephyrVersion(base)}`;
  let out = settingNames.get(key);
  if (out) return out;
  out = new Map();
  for (const f of files(path.join(base, "drivers"), /^Kconfig/)) {
    for (const block of read(f).split(/^(?=\s*(?:menu)?config\s)/m)) {
      const on = [...block.matchAll(/\bDT_HAS_(\w+?)_ENABLED\b/g)].map((m) => m[1]!);
      if (on.length === 1) out.set(on[0]!, `${out.get(on[0]!) ?? ""} ${block.replace(/\bDT_HAS_\w+|\bdepends on.*|\bselect.*/g, " ")}`);
    }
  }
  settingNames.set(key, out);
  return out;
}

export interface Found { driver?: Binding; near: Binding[]; plain?: string }

const nameOf = (b: Binding) => squash(b.compatible.replace(/^[^,]*,/, ""));

/** Zephyr's driver for a part by its part number or everyday name; where it has none, the parts whose names or descriptions come nearest. */
export function findDriver(base: string, part: string): Found {
  const all = bindings(base);
  const asked = squash(part.replace(/\b(?:sensor|module|breakout|board|chip)s?\b/gi, " "));
  const plain = PLAIN.find(([re]) => re.test(asked))?.[1];
  if (plain) return { near: [], plain };
  const wants = [asked, ...KNOWN_AS.filter(([re]) => re.test(asked)).map(([, to]) => squash(to))];
  // A maker's name before the part's ("Bosch BME280"), and a word for what it is after it ("SSD1306 OLED").
  for (const w of part.split(/[\s/]+/).map(squash)) if (w.length >= 4 && /\d/.test(w) && w !== asked) { wants.push(w); for (const [re, to] of KNOWN_AS) if (re.test(w)) wants.push(squash(to)); }
  const isPart = (b: Binding) => b.buses.length > 0 || PART_GROUPS.has(b.group);
  const names = (text: string, w: string) => new RegExp(`(?:^|[^a-z0-9])${w}(?![a-z0-9])`).test(text.toLowerCase().replace(/(?<=[a-z0-9])[-_](?=[a-z0-9])/g, ""));
  const worth = (b: Binding): number => {
    const name = nameOf(b);
    // An x in a name stands for any figure or letter (sht3xd for the SHT30, 31 and 35; gc9x01x), and a letter after it is a grade's.
    const wild = /\dx|x\d/.test(name) ? new RegExp(`^${name.replace(/(?:(?<=x)[a-wyz]|x)$/, "$&?").replace(/x/g, "[a-z0-9]")}$`) : undefined;
    let best = 0;
    wants.forEach((w, i) => {
      if (w.length < 2) return;
      const first = i === 0 ? 1 : 0;
      if (squash(b.compatible) === w) best = Math.max(best, 100);
      if (name === w) best = Math.max(best, 90 + first);
      // ssd1306fb, ws2812-spi; and the other way round for a package or grade letter after the number (bme280a).
      else if (w.length >= 4 && name.startsWith(w)) best = Math.max(best, 80 + first - Math.min(9, name.length - w.length));
      else if (wild?.test(w)) best = Math.max(best, 75 + first);
      else if (name.length >= 5 && /\d/.test(name) && w.startsWith(name) && w.length - name.length <= 2) best = Math.max(best, 70 + first);
      else if (w.length >= 4 && /\d/.test(w) && names(b.said, w)) best = Math.max(best, 60 + first);
    });
    return best ? best + (isPart(b) ? 0.5 : 0) : 0;
  };
  const ranked = all.map((b) => ({ b, n: worth(b) })).filter((x) => x.n > 0).sort((x, y) => y.n - x.n || (x.b.compatible < y.b.compatible ? -1 : 1));
  // Where it is found by its name, a part that only mentions it is no near one.
  if (ranked.length) return { driver: ranked[0]!.b, near: ranked.slice(1).filter((x) => x.n >= (ranked[0]!.n >= 70 ? 70 : 60)).slice(0, 6).map((x) => x.b) };
  if (/\d/.test(asked) && asked.length >= 4) {
    // A part the driver's own settings name beside the one it is called after (BMP280, in the BME280's).
    const symbol = [...namedInSettings(base)].filter(([, said]) => wants.some((w) => w.length >= 4 && /\d/.test(w) && names(said, w))).map(([sym]) => sym);
    const by = all.filter((b) => isPart(b) && symbol.includes(b.compatible.toUpperCase().replace(/[^A-Z0-9]+/g, "_")));
    if (by.length) return { driver: by[0]!, near: by.slice(1, 6) };
    // A part some board has under its own name, on the driver that serves it (lsm6ds3tr_c: … { compatible = "st,lsm6dsl"; }).
    for (const { file, dts } of treeFiles(base)) {
      if (!file.startsWith("boards")) continue;
      for (const m of dts.matchAll(/(?:(\w+):\s*)?([\w-]+)(?:@\w+)?\s*\{\s*(?:status\s*=\s*"\w+";\s*)?compatible\s*=\s*([^;]+);/g)) {
        const said = [m[1] ?? "", m[2]!, ...[...m[3]!.matchAll(/"[^",]*,?([^"]*)"/g)].map((x) => x[1]!)].map(squash);
        if (!wants.some((w) => w.length >= 5 && said.some((x) => x.startsWith(w)))) continue;
        const serves = [...m[3]!.matchAll(/"([^"]+)"/g)].map((x) => all.find((b) => b.compatible === x[1] && isPart(b))).find(Boolean);
        if (serves) return { driver: serves, near: [] };
      }
    }
  }
  // Words in place of a part number ("temperature humidity"): the parts whose descriptions have them all.
  const said = part.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !/^(?:sensors?|modules?|board|the|and|for|with|chip|breakout)$/.test(w)).map((w) => w.replace(/s$/, ""));
  const about = said.length && !/\d/.test(asked) ? all.filter((b) => (/\bsensors?\b/i.test(part) ? b.group === "sensor" : PART_GROUPS.has(b.group)) && said.every((w) => new RegExp(`\\b${w}`, "i").test(`${b.said} ${b.group.replace(/_/g, " ")}`))) : [];
  if (about.length) return { near: about.slice(0, 40) };
  // The nearest numbers: the same letters first (MCP3008: mcp3208, mcp3204), as few characters apart as can be.
  const letters = /^[a-z]+/.exec(asked)?.[0] ?? "";
  const apart = (a: string, b: string) => { let d = Math.abs(a.length - b.length); for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) d++; return d; };
  return { near: letters && /\d/.test(asked) ? all.filter((b) => isPart(b) && nameOf(b).startsWith(letters)).map((b) => ({ b, d: apart(nameOf(b), asked) })).filter((x) => x.d <= (letters.length >= 2 ? 3 : 2)).sort((x, y) => x.d - y.d).slice(0, 6).map((x) => x.b) : [] };
}

export interface Example { file: string; text: string; parent: string; reg?: string }

/** The devicetree files of the tree's shields, samples, boards and tests, and the examples its descriptions give, read once for each release: about 10 MB. */
const sources = new Map<string, { file: string; dts: string }[]>();
function treeFiles(base: string): { file: string; dts: string }[] {
  const key = `${base} ${zephyrVersion(base)}`;
  let out = sources.get(key);
  if (!out) {
    const under = (place: string) => files(path.join(base, place), /\.(?:overlay|dtsi?)$/).filter((f) => place !== "boards" || !f.includes(`${path.sep}shields${path.sep}`)).map((f) => ({ file: path.relative(base, f), dts: read(f) }));
    const told = files(path.join(base, "dts", "bindings"), /\.yaml$/).flatMap((f) => { const said = read(f); const at = said.search(/^examples:/m); return at < 0 ? [] : [{ file: path.relative(base, f), dts: said.slice(at) }]; });
    out = [...under("boards/shields"), ...under("samples"), ...under("boards"), ...told, ...under("tests/drivers")];
    sources.set(key, out);
  }
  return out;
}

/** The nodes the tree's own shields, samples, boards and tests have for a part, the most telling first: a node of a real module before one of a test that only compiles. */
export function examples(base: string, compatible: string): Example[] {
  const out: Example[] = [];
  for (const { file, dts } of treeFiles(base)) {
    if (!dts.includes(`"${compatible}"`)) continue;
    const plain = dts.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " ")).replace(/\/\/.*$/gm, "");
    for (const m of plain.matchAll(/compatible\s*=\s*([^;]*);/g)) {
      if (!m[1]!.includes(`"${compatible}"`)) continue;
      const block = around(plain, m.index!);
      if (!block) continue;
      const reg = /<\s*([^>]*?)\s*>/.exec(propertiesIn(block.text).find((p) => p.name === "reg")?.value ?? "")?.[1];
      out.push({ file, text: block.text, parent: around(plain, block.start - 1)?.head ?? "", ...(reg ? { reg } : {}) });
    }
  }
  return out;
}

/** The devicetree node that holds a place in a file: its opening line, and the whole of it. */
function around(dts: string, at: number): { head: string; text: string; start: number } | undefined {
  let depth = 0, open = -1;
  for (let i = at; i >= 0; i--) { if (dts[i] === "}") depth++; else if (dts[i] === "{") { if (depth === 0) { open = i; break; } depth--; } }
  if (open < 0) return undefined;
  const start = Math.max(dts.lastIndexOf(";", open - 1), dts.lastIndexOf("{", open - 1), dts.lastIndexOf("}", open - 1), dts.lastIndexOf("\n#", open - 1)) + 1;
  let end = open + 1;
  for (depth = 1; end < dts.length && depth > 0; end++) { if (dts[end] === "{") depth++; else if (dts[end] === "}") depth--; }
  return { head: dts.slice(start, open).replace(/^#.*$/gm, "").trim().split("\n").at(-1)!.trim(), text: dts.slice(start, end), start };
}

export interface Bus { kind: "i2c" | "spi" | "uart"; label: string; node: string; pins: string[]; cs?: string; enabled: boolean }

const CONNECTOR = (kind: string) => new RegExp(`^(?:arduino|zephyr|feather|xiao|pico|mikrobus|arduino_nano|arduino_mkr|grove|qwiic|stemma|pmod|m5stack_mbus|nordic_expansion|boosterpack|uext|ext|pro_micro|raspberrypi|sparkfun)\\d*(?:_\\d+)?_${kind === "uart" ? "(?:serial|uart)" : kind}\\d*$`);
/** SDA GPIO21, from however the maker writes a pin and its signal: I2C0_SDA_GPIO21, i2c1_sda_pb9, NRF_PSEL(TWIM_SDA, 0, 26). */
export function pinSaid(token: string): string {
  const nrf = /NRF_PSEL\w*\((\w+),\s*(\d+),\s*(\d+)\)/.exec(token);
  if (nrf) return `${nrf[1]!.replace(/^(?:TWI|TWIM|TWIS|SPI|SPIM|SPIS)_/, "")} P${nrf[2]}.${nrf[3]!.padStart(2, "0")}`;
  const ra = /RA_PSEL\(\w+,\s*(\d+),\s*(\d+)\)/.exec(token);
  if (ra) return `P${ra[1]}${ra[2]!.padStart(2, "0")}`;
  const signal = /(?:^|_)(sda|scl|mosi|miso|sck|sclk|clk|copi|cipo|sdi|sdo|sin|sout|csel|cs|csn|ss|nss|pcs|tx|rx)(?:\d*)(?=_|$)/i.exec(token)?.[1]?.toUpperCase();
  const pin = /(?:^|_)(gpio_?\d+|pt[a-e]\d+|p[a-k]_?\d+|pio\d+_\d+|p\d+_\d+|p\d+\.\d+|p\d+)[a-z]?(?=_|$)/i.exec(token)?.[1]?.toUpperCase().replace(/^GPIO_/, "GPIO").replace(/^(P[A-K])_/, "$1");
  const sercom = /SERCOM\d+_PAD(\d)/.exec(token);
  return pin ? `${signal ? `${signal} ` : sercom ? `PAD${sercom[1]} ` : ""}${pin}` : token;
}

/** A pin as devicetree writes it (<&gpiob 6 GPIO_ACTIVE_LOW>), as the board's legend does: PB6, P1.12, D10. */
export function pinWritten(cell: string, dts = ""): string {
  return cell.replace(/<\s*&(\w+)\s+(\w+)\s*(?:\([^)]*\)|[^>]*)?>/g, (_, port: string, pin: string) => {
    if (port === "arduino_header" && /^\d+$/.test(pin)) return Number(pin) < 6 ? `A${pin} of the Arduino header` : `D${Number(pin) - 6} of the Arduino header`;
    const letter = /^gpio([a-k])$/.exec(port)?.[1];
    if (letter && /^\d+$/.test(pin)) return `P${/\bnxp\b|kinetis/i.test(dts) ? "T" : ""}${letter.toUpperCase()}${pin}`;
    const bank = /^gpio(\d+)$/.exec(port)?.[1];
    if (bank && /^\d+$/.test(pin)) return /<nordic\//.test(dts) ? `P${bank}.${pin.padStart(2, "0")}` : /<raspberrypi\//.test(dts) ? `GP${pin}` : /<espressif\//.test(dts) ? `GPIO${Number(pin) + 32 * Number(bank)}` : `${port} pin ${pin}`;
    return `${port} pin ${pin}`;
  });
}

/** The I2C, SPI and serial buses a board's own file turns on or gives its connectors, with their pins: a connector's first. The serial port the board prints on is not one of them. */
export function boardBuses(dts: string): Bus[] {
  const plain = dts.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/.*$/gm, "");
  // The pins of Raspberry Pi's chips are GP4 on every board that has one.
  const pico = /RP2_PIN|\bRP2040|rp2|raspberrypi|_P\d+>/i.test(dts) && /#include <(?:raspberrypi|zephyr\/dt-bindings\/pinctrl\/rpi-pico)/.test(dts);
  const nodes = new Map<string, { text: string; names: string[] }>();
  for (const m of plain.matchAll(/((?:\w+:\s*)*)&(\w+)\s*\{/g)) {
    const block = around(plain, m.index! + m[0].length);
    const n = nodes.get(m[2]!) ?? { text: "", names: [] };
    n.text += `\n${block?.text ?? ""}`;
    n.names.push(...(m[1]!.match(/\w+(?=:)/g) ?? []));
    nodes.set(m[2]!, n);
  }
  const out: Bus[] = [];
  const printsOn = [...plain.matchAll(/zephyr,(?:console|shell-uart)\s*=\s*&(\w+)/g)].map((m) => m[1]!);
  for (const [node, n] of nodes) {
    for (const kind of ["i2c", "spi", "uart"] as const) {
      if (kind === "uart" && [node, ...n.names].some((x) => printsOn.includes(x))) continue;
      const names = n.names.filter((x) => CONNECTOR(kind).test(x)).sort((a, b) => rank(a) - rank(b));
      const enabled = /\bstatus\s*=\s*"okay"/.test(n.text);
      // A bus the board gives pins but leaves off (ESP32-S3 DevKitC's i2c0) is as good as one that is on: it is turned on.
      // One for a flash chip (qspi, flexspi, xspi) is not a bus for a part of one's own.
      const called = `${node} ${/compatible\s*=\s*"([^"]+)"/.exec(n.text)?.[1]?.replace(/^[^,]*,/, "") ?? ""}`;
      const is = names.length > 0 || ((enabled || /\bpinctrl-0\b/.test(n.text)) && (kind === "i2c" ? /i2c|iic|twi(?!st)/i : kind === "uart" ? /uart|usart|serial/i : /(?<![qxoem]|octo|flex|quad|hyper|fl)spi/i).test(called) && !/slave|target|peripheral|cdc|usb/i.test(called));
      if (!is) continue;
      const controls = [...(/pinctrl-0\s*=\s*([^;]*);/.exec(n.text)?.[1] ?? "").matchAll(/&(\w+)/g)].map((m) => m[1]!);
      const pins = controls.flatMap((c) => {
        const def = new RegExp(`\\b${c}:\\s*[\\w-]+\\s*\\{`).exec(plain);
        const block = def ? around(plain, def.index + def[0].length) : undefined;
        const tokens = block ? [...block.text.matchAll(/(?:pinmux|psels|pins|pinmuxs)\s*=\s*([^;]*);/g)].flatMap((p) => [...p[1]!.matchAll(/<\s*([^>]*?)\s*>/g)].flatMap((t) => (t[1]!.includes("(") ? [t[1]!] : t[1]!.split(/\s+/)))) : [];
        return tokens.length ? tokens : [c];
      }).map((t) => (pico ? pinSaid(t).replace(/\bP(\d+)$/, "GP$1").replace(/^TX /, "TX (data to the part) ").replace(/^RX /, "RX (data from the part) ") : pinSaid(t)));
      const cs = /cs-gpios\s*=\s*([^;]*);/.exec(n.text)?.[1]?.replace(/\s+/g, " ").trim();
      out.push({ kind, label: names[0] ?? node, node, pins: [...new Set(pins)], ...(cs ? { cs } : {}), enabled });
    }
  }
  // The connector's bus first, then one that is on; one with a part of the board's own on it is shared, which I2C allows.
  return out.sort((a, b) => Number(b.enabled || b.label !== b.node) - Number(a.enabled || a.label !== a.node) || Number(b.label !== b.node) - Number(a.label !== a.node) || rank(a.label) - rank(b.label) || (a.node < b.node ? -1 : 1));
}
/** A general connector before one of a kind few people have; Arduino's before the others. */
const rank = (label: string) => { const i = ["arduino_i2c", "arduino_spi", "arduino_serial", "zephyr_i2c", "feather", "xiao", "pico", "arduino_nano", "mikrobus"].findIndex((x) => label.startsWith(x)); return i < 0 ? 9 : i; };

/**
 * I2C addresses parts answer to with their address pins left as most modules leave them: for a part whose node no
 * board of the tree has, and for those where the tree's boards set another.
 */
const ADDRESS: [RegExp, string][] = [
  [/^ti,tmp11x$/, "0x48"], [/^ti,ina2(?:19|26)$/, "0x40"], [/^adi,adxl345$/, "0x53"], [/^ams,tsl2561$/, "0x39"], [/^nxp,pcf857x$/, "0x20"],
  [/^ti,(?:ads1(?:01[345]|11[345])|tmp112)$/, "0x48"], [/^ti,(?:hdc202[12]|tmp007)$/, "0x40"], [/^ti,(?:hdc302x|opt3004)$/, "0x44"], [/^ti,(?:lp5009|lp5012)$/, "0x14"], [/^ti,(?:lp5018|lp5024)$/, "0x28"], [/^ti,lp5036$/, "0x30"],
  [/^solomon,ssd13(?:05|06b?|09|27)$/, "0x3c"], [/^nintendo,nunchuk$/, "0x52"], [/^microchip,mcp230(?:08|09|16|18)$/, "0x20"], [/^(?:nxp,pca(?:9554|6408)|ti,tca9554)$/, "0x20"], [/^nxp,pca9539$/, "0x74"],
  [/^maxim,ds13(?:07|37)$/, "0x68"], [/^microcrystal,rv-8263-c8$/, "0x51"], [/^ams,(?:as5600)$/, "0x36"], [/^ams,tcs34725$/, "0x29"], [/^aosong,(?:dht20|am2301b)$/, "0x38"], [/^asahi-kasei,(?:ak8975|akm09918c)$/, "0x0c"],
  [/^bosch,(?:bmi323|bmi08x-gyro)$/, "0x68"], [/^bosch,(?:bma280|bmi08x-accel)$/, "0x18"], [/^honeywell,hmc5883l$/, "0x1e"], [/^honeywell,mpr$/, "0x18"], [/^invensense,(?:mpu9250|icm4\w+)$/, "0x68"], [/^maxim,max30102$/, "0x57"], [/^maxim,max17055$/, "0x36"], [/^maxim,max44009$/, "0x4a"],
  [/^meas,ms5(?:607|837)\S*$/, "0x76"], [/^plantower,pmsa003i$/, "0x12"], [/^sensirion,scd4[01]$/, "0x62"], [/^sensirion,sht21$/, "0x40"], [/^st,(?:iis2dh|lis2dh12)$/, "0x18"], [/^st,lsm6ds\w+$/, "0x6a"], [/^adi,adt74\w+$/, "0x48"], [/^fujitsu,mb85rcxx$/, "0x50"],
];

/** An EEPROM's own figures, from its number: 24C256 holds 256 kbit in pages of 64 bytes, 25LC040 holds 4. */
export function eepromIn(part: string): { size: number; pagesize: number; width: number } | undefined {
  const m = /(?:^|[^0-9])(24|25|95)(?:c|lc|aa|fc|cw|cs)?(m0[124]|\d{2,4})(?![0-9])/.exec(squash(part));
  if (!m) return undefined;
  const n = Number(m[2]!.replace(/^m/, ""));
  const kbit = m[2]!.startsWith("m") ? n * 1024 : /^(?:0[1248]|16|32|64)0$/.test(m[2]!) ? n / 10 : /^102[456]$/.test(m[2]!) ? 1024 : n;
  if (!Number.isInteger(Math.log2(kbit)) || kbit > 4096) return undefined;
  // The smallest page any maker gives that size: a write within it is within every maker's.
  const page = kbit <= (m[1] === "24" ? 2 : 4) ? 8 : kbit <= 16 ? 16 : kbit <= 64 ? 32 : kbit <= 256 ? 64 : kbit === 512 || (kbit === 1024 && m[1] === "24") ? 128 : 256;
  return { size: kbit * 128, pagesize: page, width: m[1] === "24" ? (kbit <= 16 ? 8 : 16) : kbit <= 4 ? 8 : kbit <= 512 ? 16 : 24 };
}

/** The names the simulated board gives its pretend sensors, by the channel each stands for. */
const PRETEND: [RegExp, string][] = [
  [/^AMBIENT_TEMP$/, "ambient_temp0"], [/^HUMIDITY$/, "humidity0"], [/^PRESS$/, "pressure0"], [/^LIGHT$/, "light0"], [/^(?:DISTANCE|PROX)$/, "distance0"],
  [/^ACCEL_/, "accel0"], [/^GYRO_/, "gyro0"], [/^MAGN_/, "magn0"], [/^DIE_TEMP$/, "die_temp0"],
];

interface Drivers { /** The files that make a driver for a compatible, by its symbol (bosch_bme280). */ sources: Map<string, string[]>; /** The settings that turn on with a compatible, by its symbol (BOSCH_BME280), and the libraries outside Zephyr each needs. */ settings: Map<string, Setting[]>; }
interface Setting { name: string; /** How many parts it is for: one for few of them says most. */ parts: number; /** It is on wherever the part is, as a driver's own setting is. */ own: boolean; /** The choice it is one way of. */ choice?: string; /** Zephyr means to take it away. */ leaving?: true; modules: string[] }
const driverIndexes = new Map<string, Drivers>();
/** Every driver of the tree, by what it is a driver for. Read once for each release. */
function drivers(base: string): Drivers {
  const key = `${base} ${zephyrVersion(base)}`;
  let out = driverIndexes.get(key);
  if (out) return out;
  out = { sources: new Map(), settings: new Map() };
  let choices = 0;
  const add = <T,>(map: Map<string, T[]>, k: string, v: T) => { const had = map.get(k); if (!had) map.set(k, [v]); else if (!had.includes(v)) had.push(v); };
  for (const place of ["drivers", "subsys", "modules"]) {
    for (const f of files(path.join(base, place), /\.[ch]$|^Kconfig/)) {
      const said = read(f);
      if (/^Kconfig/.test(path.basename(f))) {
        let choice = "";
        for (const block of said.split(/^(?=\s*(?:(?:menu)?config\s|choice\b|endchoice\b|if\s|endif\b))/m)) {
          if (/^\s*(?:end)?choice\b/.test(block)) { choice = /^\s*choice/.test(block) ? `${f} ${++choices}` : ""; continue; }
          const name = /^\s*(?:menu)?config\s+(\w+)/.exec(block)?.[1];
          // A number a driver takes (its stack, its speed) is no setting that turns it on.
          if (!name || !/^\s*(?:def_)?(?:bool|tristate)\b/m.test(block)) continue;
          const on = [...new Set([...block.matchAll(/\bDT_HAS_(\w+?)_ENABLED\b/g)].map((m) => m[1]!))];
          const made = { name, parts: on.length, own: /^\s*(?:default|def_bool)\s+y\b/m.test(block), ...(choice ? { choice } : {}), ...(/^\s*select\s+DEPRECATED\s*$/m.test(block) ? { leaving: true as const } : {}), modules: [...new Set([...block.matchAll(/\bZEPHYR_(\w+?)_MODULE\b/g)].map((x) => x[1]!))] };
          for (const c of on) add(out.settings, c, made);
        }
      } else for (const m of said.matchAll(/\bDT_DRV_COMPAT\s+(\w+)|\b(?:DT_FOREACH_STATUS_OKAY\w*|DT_COMPAT_GET_ANY\w*|DT_HAS_COMPAT\w*)\((\w+)/g)) add(out.sources, (m[1] ?? m[2])!.toLowerCase(), f);
    }
  }
  driverIndexes.set(key, out);
  return out;
}
const symbolOf = (compatible: string) => compatible.replace(/[^A-Za-z0-9]+/g, "_");
/** The files that make a driver for a part or a peripheral. */
export const driverSources = (base: string, compatible: string): string[] => drivers(base).sources.get(symbolOf(compatible).toLowerCase()) ?? [];

/** What a driver's own source says: the channels it answers, the setting that turns it on (`byHand` where the part in the devicetree does not), and the libraries outside Zephyr it is built from. */
export function driverFacts(base: string, b: Binding): { channels: string[]; modules: string[]; setting?: string; byHand?: true; leaving?: true } {
  const { sources, settings } = drivers(base);
  const hits = sources.get(symbolOf(b.compatible).toLowerCase()) ?? [];
  // A driver has a folder of its own as a rule; in a folder that many share, only its own files are read.
  const mine = [...new Set(hits.map((f) => path.dirname(f)))].flatMap((d) => {
    const beside = list(d).filter((f) => /\.[ch]$/.test(f)).map((f) => path.join(d, f));
    const others = new Set(beside.flatMap((f) => [...read(f).matchAll(/DT_DRV_COMPAT\s+(\w+)/g)].map((m) => m[1]!)));
    return others.size <= 3 ? beside : hits.filter((f) => path.dirname(f) === d);
  });
  // What a sensor hub reads is another part's, wired behind this one: the lines for it are left out.
  const ownLines = (c: string) => c.replace(/^#if.*(?:SENSORHUB|EXT\d_).*$[\s\S]*?^#endif.*$/gm, "");
  const channels = [...new Set(mine.filter((f) => !/shub|sensorhub/.test(path.basename(f))).flatMap((f) => [...ownLines(read(f)).matchAll(/\bSENSOR_CHAN_([A-Z][A-Z0-9_]*)\b/g)].map((m) => m[1]!)))].filter((c) => !/^(?:ALL|COMMON_COUNT|PRIV_START|MAX|COUNT)$/.test(c)).sort();
  const on = [...(settings.get(symbolOf(b.compatible).toUpperCase()) ?? [])].sort((x, y) => Number(y.own) - Number(x.own) || x.parts - y.parts);
  // Of the ways one choice gives, one without a library outside Zephyr is enough.
  const needed = on.filter((x) => x.modules.length && !(x.choice && on.some((y) => y.choice === x.choice && !y.modules.length)));
  return { channels, modules: [...new Set(needed.flatMap((x) => x.modules))], ...(on[0] ? { setting: on[0].name, ...(!on[0].own && !on[0].choice ? { byHand: true as const } : {}), ...(on[0].leaving ? { leaving: true as const } : {}) } : {}) };
}

/**
 * The names a node of a part must carry, the most telling first. Some parts are only a name on another's driver
 * (st,lis3dh, on st,lis2dh's): a node that says its own name alone gets no driver, and the build fails at the link.
 */
function namesFor(base: string, d: Binding, nodes: Example[]): { names: string[]; by?: Binding } {
  const { settings, sources } = drivers(base);
  const served = (c: string) => settings.has(symbolOf(c).toUpperCase()) || sources.has(symbolOf(c).toLowerCase());
  const has = (c: string) => settings.has(symbolOf(c).toUpperCase());
  if (has(d.compatible)) return { names: [d.compatible], by: d };
  for (const n of nodes) {
    const names = [...(/compatible\s*=\s*([^;{}=]*)/.exec(n.text)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
    const by = names.find((c) => c !== d.compatible && has(c));
    if (names.includes(d.compatible) && by) return { names, by: bindings(base).find((b) => b.compatible === by) ?? d };
  }
  return { names: [d.compatible], ...(served(d.compatible) ? { by: d } : {}) };
}

interface Use { /** What it is, where its folder's name does not say. */ kind?: string; conf: string; /** Settings it is of no use without. */ also?: string[]; name?: string; how: string; sample?: string }
const GROUP_USE: Record<string, Use> = {
  sensor: { conf: "SENSOR", how: "read with sensor_sample_fetch and sensor_channel_get" },
  display: { conf: "DISPLAY", name: "chosen", how: "drawn on with display_write, or with LVGL (CONFIG_LVGL=y)" },
  auxdisplay: { conf: "AUXDISPLAY", name: "auxdisplay-0", how: "written to with auxdisplay_write" },
  led_strip: { conf: "LED_STRIP", name: "led-strip", how: "set with led_strip_update_rgb" },
  led: { conf: "LED", how: "set with led_on, led_off and led_set_brightness" },
  rtc: { conf: "RTC", name: "rtc", how: "read and set with rtc_get_time and rtc_set_time" },
  lora: { conf: "LORA", name: "lora0", how: "used with lora_config, lora_send and lora_recv" },
  gnss: { conf: "GNSS", also: ["UART_INTERRUPT_DRIVEN"], name: "gnss", how: "answers through GNSS_DATA_CALLBACK_DEFINE" },
  haptics: { conf: "HAPTICS", name: "haptic", how: "started with haptics_start_output" },
  stepper: { conf: "STEPPER", name: "stepper", how: "moved with the stepper API" },
  input: { conf: "INPUT", how: "answers through INPUT_CALLBACK_DEFINE" },
  "fuel-gauge": { conf: "FUEL_GAUGE", how: "read with fuel_gauge_get_prop" },
  charger: { conf: "CHARGER", how: "read with charger_get_prop" },
  dac: { conf: "DAC", how: "set with dac_write_value" },
  adc: { conf: "ADC", how: "read with the ADC API" },
  gpio: { conf: "GPIO", how: "its pins are used as any gpio (gpios = <&name pin flags>)" },
  pwm: { conf: "PWM", how: "its outputs are used as any PWM (pwms = <&name channel period flags>)" },
  can: { conf: "CAN", name: "chosen", how: "used with can_send and can_add_rx_filter" },
  wifi: { kind: "Wi-Fi", conf: "WIFI", also: ["NETWORKING", "NET_IPV4", "NET_SOCKETS", "NET_MGMT", "NET_MGMT_EVENT"], how: "used through Zephyr's network stack: joined with net_mgmt(NET_REQUEST_WIFI_CONNECT, …), then sockets", sample: "samples/net/wifi/shell" },
  modem: { kind: "cellular modem", conf: "MODEM", also: ["NETWORKING", "NET_L2_PPP", "NET_IPV4", "NET_SOCKETS", "UART_INTERRUPT_DRIVEN"], how: "a network interface (PPP): brought up with net_if_up, then sockets", sample: "samples/net/cellular_modem" },
  ethernet: { conf: "NETWORKING", also: ["ETH_DRIVER", "NET_L2_ETHERNET", "NET_IPV4", "NET_DHCPV4"], how: "used through Zephyr's network stack: sockets (CONFIG_NET_SOCKETS=y) once net_dhcpv4_start has an address", sample: "samples/net/dhcpv4_client" },
  w1: { conf: "W1", how: "the 1-Wire bus other parts sit on" },
  regulator: { conf: "REGULATOR", how: "set with regulator_enable and regulator_set_voltage" },
  sdhc: { kind: "disk", conf: "DISK_ACCESS", also: ["FILE_SYSTEM", "FAT_FILESYSTEM_ELM"], how: "fs_mount (FS_FATFS, \"/SD:\"), then fs_open, fs_read and fs_write", sample: "samples/subsys/fs/fs_sample" },
  mtd: { kind: "flash memory", conf: "FLASH", how: "read and written with flash_read, flash_erase and flash_write", sample: "samples/drivers/spi_flash" },
  audio: { conf: "AUDIO", how: "used with the audio codec or microphone API" },
  haptic: { conf: "HAPTICS", how: "started with haptics_start_output" },
};
const EEPROM: Use = { kind: "eeprom", conf: "EEPROM", name: "eeprom-0", how: "read and written with eeprom_read and eeprom_write", sample: "samples/drivers/eeprom" };
/** A flash chip that tells its own size and commands: nothing about it has to be written down. */
const TELLS_ITSELF = "SPI_NOR_SFDP_RUNTIME";
const useOf = (b: Binding): Use | undefined => (/^(?:atmel,at2[45]\w*|fujitsu,mb85\w+)$/.test(b.compatible) ? EEPROM : GROUP_USE[b.group]);
const CHOSEN: Record<string, string> = { display: "zephyr,display", can: "zephyr,canbus" };

export interface OnBoard { label: string; binding: Binding; /** For a node with no label of its own: its bus and its name, by which an overlay gives it one. */ under?: string; node?: string }

/** The parts a board's own file has on it already: a sensor, a display, a memory; not what is inside its chip. */
export function partsOnBoard(base: string, dts: string): OnBoard[] {
  const plain = dts.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/.*$/gm, "");
  const all = new Map(bindings(base).map((b) => [b.compatible, b]));
  const out: OnBoard[] = [];
  for (const m of plain.matchAll(/compatible\s*=\s*([^;]*);/g)) {
    const binding = [...m[1]!.matchAll(/"([^"]+)"/g)].map((x) => all.get(x[1]!)).find(Boolean);
    if (!binding || !(PART_GROUPS.has(binding.group) || binding.buses.some((b) => /^(?:i2c|spi|i3c|w1|mipi-dbi|uart)$/.test(b))) || /^(?:gpio-keys|gpio-leds|pwm-leds|zephyr,(?:lvgl|sdmmc|mmc|bt-hci|mdio))/.test(binding.compatible)) continue;
    const at = around(plain, m.index!);
    const head = /^(?:(\w+):\s*)?([\w,.+-]+(?:@\w+)?)$/.exec(at?.head ?? "");
    if (!at || !head) continue;
    const under = /&(\w+)$/.exec(around(plain, at.start - 1)?.head ?? "")?.[1];
    if (head[1]) { if (!out.some((o) => o.label === head[1])) out.push({ label: head[1], binding }); }
    else if (under) out.push({ label: head[2]!.replace(/@.*/, "").replace(/[^A-Za-z0-9]+/g, "_"), binding, under, node: head[2]! });
  }
  return out;
}

/** A node's own properties, one a line, without its children's. */
function propertiesIn(node: string): { name: string; value: string }[] {
  const inner = node.slice(node.indexOf("{") + 1, node.lastIndexOf("}"));
  let depth = 0, flat = "";
  for (const c of inner) { if (c === "{") depth++; if (depth === 0) flat += c; if (c === "}") { depth--; if (depth === 0) flat += ";"; } }
  return flat.split(";").map((x) => x.trim().replace(/\s+/g, " ")).filter((x) => /^[\w#,.+-]+(?:\s*=|$)/.test(x) && !/:/.test(x.split("=")[0]!)).map((x) => ({ name: /^[\w#,.+-]+/.exec(x)![0], value: x.includes("=") ? x.slice(x.indexOf("=") + 1).trim() : "" }));
}

/** Whether a property takes a value, written as devicetree writes it. */
const takes = (p: Property, value: string): boolean => !p.choices || p.choices.some((c) => Number(c) === Number(value.replace(/^<|>$/g, "")) || c === value.replace(/^["<]|[">]$/g, ""));
/** What the person or the part must give a node: not what every node has. One of a few that one of them must be given counts (a LoRa radio's output pin), and one left out where its usual value is none the part takes (ngpios is 32 for most, and 8 or 16 for a PCF8574). */
const demanded = (props: Property[] | undefined) => (props ?? []).filter((p) => (p.required || /\brequired when neither\b/i.test(p.about) || (p.usual !== undefined && !takes(p, p.usual))) && !/^(?:reg|compatible|status|#(?:address|size)-cells)$/.test(p.name));

const EEPROM_FIGURES: Record<string, "size" | "pagesize" | "width"> = { size: "size", pagesize: "pagesize", "address-width": "width" };
const LAYOUT = new Set(["display", "led_strip", "auxdisplay"]);
const isPin = (name: string) => /(?:^|-)gpios?$/.test(name);

/**
 * A node for the part, with what its description demands on this bus: the values of a real module of it where the tree
 * has one, and the person's own pins left for them to name.
 */
function nodeOf(b: Binding, kind: string, nodes: Example[], label: string, controller: string, header: boolean, asked: string[]): { lines: string[]; pins: string[]; model?: Example } {
  const parentIs = (n: Example) => (kind === "mipi-dbi" ? /mipi_?dbi/i.test(n.parent) : kind ? new RegExp(kind, "i").test(n.parent) || !/i2c|spi|i3c/i.test(n.parent) : true);
  const named = squash(b.compatible.replace(/^[^,]*,/, "")).slice(0, 7);
  const size = (n: Example) => (n.text.match(/\b(?:height|width)\s*=\s*<(\d+)>/g) ?? []).reduce((x, m) => x * Number(/\d+/.exec(m)![0]), 1);
  const own = nodes.filter((n) => !/^tests/.test(n.file) && parentIs(n));
  const usual = (n: Example) => own.filter((x) => size(x) === size(n)).length;
  const real = [...own].sort((x, y) => Number(/yaml$/.test(x.file)) - Number(/yaml$/.test(y.file)) || Number(squash(y.file.split("/")[2] ?? "").includes(named)) - Number(squash(x.file.split("/")[2] ?? "").includes(named)) || usual(y) - usual(x) || size(y) - size(x));
  const tests = nodes.filter((n) => /^tests/.test(n.file));
  const model = real[0];
  const all = b.on[kind] ?? b.on[""] ?? Object.values(b.on)[0] ?? [];
  const needs = demanded(all);
  // What the tree's own nodes say, as far as the part's description still knows it: a few samples lag behind it.
  const known = new Map(all.map((p) => [p.name, p]));
  const stands = (p: { name: string; value: string }) => !known.size || (known.has(p.name) && takes(known.get(p.name)!, p.value));
  const has = new Map((model ? propertiesIn(model.text) : []).filter(stands).map((p) => [p.name, p.value]));
  const test = new Map(tests.flatMap((n) => propertiesIn(n.text)).filter(stands).map((p) => [p.name, p.value]));
  /** What the tree's boards and modules with this part give a property, the value most of them give first. */
  const given = (name: string) => {
    const seen = new Map<string, number>();
    for (const n of own) for (const p of propertiesIn(n.text)) if (p.name === name && stands(p)) seen.set(p.value, (seen.get(p.value) ?? 0) + 1);
    return [...seen].sort((x, y) => y[1] - x[1]).map(([value]) => value);
  };
  const pins: string[] = [];
  const lines: string[] = [];
  const put = (name: string, value: string | undefined, note = "") => lines.push(`${name}${value ? ` = ${value}` : ""};${note ? ` /* ${note} */` : ""}`);
  const short = (t: string) => { const one = t.replace(/\s+/g, " ").replace(/\*\//g, "").trim().split(/(?<=\w{3})\.\s/)[0]!.replace(/\.$/, ""); return one.length <= 110 ? one : `${one.slice(0, one.lastIndexOf(" ", 107))} …`; };
  const pinOf = (name: string, was: string | undefined, about: string) => {
    // A shield's own pin stands where the board has that connector; a pin of the person's own wiring is theirs to name.
    if (was && header && /&arduino_header\b/.test(was)) { put(name, was, "the pin of Zephyr's own shield for it: change it to the one wired"); return; }
    // One place for each pin; one the wiring leaves out (<0>, as the first four data lines of a display on four) stays so.
    const places = was?.match(/<\s*(?:&|0\s*>)/g) ?? ["<&"];
    const flags = /\(?((?:GPIO_\w+(?:\s*\|\s*)?)+)\)?/.exec(was ?? "")?.[1]?.trim() ?? "GPIO_ACTIVE_HIGH";
    pins.push(name);
    put(name, places.map((x) => (x.includes("&") ? `<&${controller} PIN ${flags.includes("|") ? `(${flags})` : flags}>` : "<0>")).join(", "), short(about) || "the pin it is wired to");
  };
  const done = new Set<string>();
  for (const p of needs) {
    done.add(p.name);
    if (isPin(p.name)) { pinOf(p.name, has.get(p.name) ?? test.get(p.name), p.about); continue; }
    const eeprom = EEPROM_FIGURES[p.name] && eepromIn(asked.join(" "));
    if (eeprom) { put(p.name, `<${eeprom[EEPROM_FIGURES[p.name]!]}>`); continue; }
    // The pins of an I/O expander are in its number: a PCF8574 has 8, a PCF8575 16.
    if (p.name === "ngpios" && p.choices?.includes("16") && p.choices.includes("8")) { put(p.name, /(?:75|17|16|55|35|39)[a-z]*$/.test(asked[0] ?? "") ? "<16>" : "<8>", "the number of its pins"); continue; }
    // One of a few things is as most of the tree's boards say it, not as the first one does; the others are named
    // where they do not all say the same.
    const said = given(p.name);
    if (p.choices && p.choices.length > 1 ? said.length > 0 : has.has(p.name)) {
      const first = p.choices && p.choices.length > 1 ? said[0]! : has.get(p.name)!;
      const others = p.choices && said.length > 1 ? p.choices.filter((c) => c !== first.replace(/^["<]|[">]$/g, "")) : [];
      put(p.name, first, others.length ? `or ${others.slice(0, 5).join(", ")}: ${short(p.about)}` : "");
      continue;
    }
    // A test has no bus to run at a speed, and says so.
    if (test.has(p.name) && !/&/.test(test.get(p.name)!) && !(p.name === "spi-max-frequency" && test.get(p.name) === "<0>")) { put(p.name, test.get(p.name), p.name.startsWith("#") || p.type === "boolean" || p.choices?.length === 1 ? "" : "from a test of the driver: check it against the part"); continue; }
    if (p.choices?.length) {
      put(p.name, p.type.startsWith("string") ? `"${p.choices[0]}"` : `<${p.choices[0]}>`, p.choices.length > 1 ? `or ${p.choices.slice(1, 6).join(", ")}: ${short(p.about)}` : "");
      continue;
    }
    // Slow enough for any part on short wires; the driver works at it all the same.
    if (p.name === "spi-max-frequency") { put(p.name, "<1000000>", "a speed any part takes: its data sheet gives the fastest"); continue; }
    put(p.name, p.type === "boolean" ? undefined : "<…>", p.about.slice(0, 90) || "the part needs it");
  }
  // A driver for several parts can have a property that says which it is (dht22, where the default is the DHT11).
  for (const p of all) if (p.type === "boolean" && !done.has(p.name) && asked.includes(squash(p.name))) { done.add(p.name); put(p.name, undefined); }
  // How a display or a strip is laid out is not demanded by its description, and nothing is seen without it.
  if (LAYOUT.has(b.group)) for (const [name, value] of has) if (!done.has(name) && !isPin(name) && !/&/.test(value) && !/^(?:compatible|reg|status|label|pinctrl.*|#.*|interrupt.*|duplex)$/.test(name)) put(name, value);
  // An Ethernet chip has no address of its own, and one driver does not build without: this one is of the range left for one's own use.
  if (b.group === "ethernet" && known.has("local-mac-address")) put("local-mac-address", "[02 00 00 00 00 01]", "its address on the network: another one for each board made");
  // A node inside it that is a device of its own (the disk of an SD card slot) goes with it.
  for (const m of (model?.text.slice(model.text.indexOf("{") + 1) ?? "").matchAll(/([\w-]+(?::\s*[\w-]+)?(?:@\w+)?)\s*\{([^{}]*)\}/g)) {
    const compatible = /compatible\s*=\s*"([^"]+)"/.exec(m[2]!)?.[1];
    if (compatible && !/partition/.test(compatible) && !/&|^\s*reg\s*=/m.test(m[2]!)) lines.push(`${m[1]} {`, ...m[2]!.split(";").map((x) => x.trim().replace(/\s+/g, " ")).filter(Boolean).map((x) => `${x};`), "};");
  }
  return { lines, pins, ...(model ? { model } : {}) };
}

/**
 * Where nothing in the tree says what a part must be given: the boards of its nearest relative, one with the same
 * driver that is asked for the same things (an SSD1309 is laid out as an SSD1306 is).
 */
function relative(base: string, d: Binding, its: Example[]): { of: Binding; nodes: Example[] } | undefined {
  const mine = new Set(driverSources(base, d.compatible));
  const figures = (b: Binding) => demanded(Object.values(b.on).flat()).filter((p) => p.type !== "boolean" && p.choices?.length !== 1 && !isPin(p.name) && p.name !== "spi-max-frequency").map((p) => p.name);
  const needs = [...new Set(figures(d))];
  const told = new Set(its.flatMap((n) => propertiesIn(n.text).map((p) => p.name)));
  if (!mine.size || its.some((n) => !/^tests/.test(n.file)) || needs.every((n) => told.has(n))) return undefined;
  const asks = (b: Binding) => new Set(figures(b));
  const shared = (b: Binding) => { const x = nameOf(b), y = nameOf(d); let i = 0; while (i < x.length && x[i] === y[i]) i++; return i; };
  return bindings(base)
    .filter((b) => b.group === d.group && b.compatible !== d.compatible && driverSources(base, b.compatible).some((f) => mine.has(f)) && needs.every((n) => asks(b).has(n)))
    .map((b) => ({ of: b, nodes: examples(base, b.compatible).filter((n) => !/^tests/.test(n.file)) }))
    .filter((x) => x.nodes.length).sort((x, y) => shared(y.of) - shared(x.of))[0];
}

/** The arches a chip's devicetree file is kept under, as the names in angle brackets leave them out. */
const CHIP_FILES = ["", "arm", "arm64", "riscv", "xtensa", "x86", "arc", "mips", "rx", "sparc", "openrisc", "common", "vendor"];
/**
 * The random number generator of a board's chip, which network code cannot do without: "on", the label of one that is
 * there and turned off, or undefined where the chip has none that Zephyr drives (an RP2040, many small STM32s).
 */
export function generatorOf(base: string, dts: string): "on" | { off: string } | undefined {
  const seen = new Set<string>();
  // A chip's file takes others by their place under dts/<arch>, or by their name alone where they are beside it.
  const whole = (text: string, depth: number, from?: string): string => {
    const more = depth > 9 ? [] : [...text.matchAll(/^\s*#include\s+[<"]([^>"]+\.dtsi?)[>"]/gm)].map((m) => [...(from ? [path.join(from, m[1]!)] : []), ...CHIP_FILES.map((d) => path.join(base, "dts", d, m[1]!))].find((f) => existsSync(f))).filter((f): f is string => Boolean(f) && !seen.has(f!));
    for (const f of more) seen.add(f);
    return `${more.map((f) => whole(read(f), depth + 1, path.dirname(f))).join("\n")}\n${text}`;
  };
  const all = whole(dts, 0).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  const label = [...all.matchAll(/\bzephyr,entropy\s*=\s*&(\w+)/g)].at(-1)?.[1];
  if (!label) return undefined;
  // What is said of it last counts: the chip's file turns it off as a rule, and the board's turns it on.
  const said = [...all.matchAll(new RegExp(`(?:&${label}|\\b${label}\\s*:[^{};]*)\\s*\\{([^{}]*)`, "g"))].flatMap((m) => /\bstatus\s*=\s*"(\w+)"/.exec(m[1]!)?.[1] ?? []).at(-1);
  return said && !/^ok(?:ay)?$/.test(said) ? { off: label } : "on";
}
/** The kinds of part that are used through Zephyr's network code. */
const NETWORKED = new Set(["wifi", "ethernet", "modem"]);

/** Devicetree lines set out by their brackets. */
function laidOut(dts: string): string {
  let depth = 0;
  return dts.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => { if (/^\}/.test(l)) depth--; const out = `${"\t".repeat(Math.max(0, depth))}${l}`; if (/\{$/.test(l)) depth++; return out; }).join("\n");
}

/**
 * Where one part has several drivers, each for a different peripheral of a chip (an addressable LED strip by SPI, I2S
 * or a chip's own timer): the one the tree's boards and samples with the same maker's chip use, else the one for SPI,
 * which nearly every chip has.
 */
function forChip(base: string, first: Binding, near: Binding[], dts: string | undefined): Binding {
  const stem = first.compatible.replace(/-(?:i2s|spi|gpio|uart|pwm|\w*pio|\w*rmt)$/, "");
  const ways = [first, ...near, ...bindings(base).filter((b) => b.compatible.startsWith(`${stem}-`))].filter((b, i, all) => b.compatible.startsWith(`${stem}-`) && all.indexOf(b) === i);
  if (stem === first.compatible || ways.length < 2) return first;
  const maker = [.../#include <(\w+)\//g[Symbol.matchAll](dts ?? "")].map((m) => m[1]!).find((m) => !/^(?:zephyr|mem|freq|arm|riscv|common)$/.test(m));
  const used = (b: Binding) => (maker ? treeFiles(base).filter(({ file, dts: x }) => x.includes(`"${b.compatible}"`) && (x.includes(`<${maker}/`) || file.includes(maker))).length : 0);
  const best = ways.map((b) => ({ b, n: used(b) })).sort((x, y) => y.n - x.n)[0]!;
  return best.n ? best.b : ways.find((b) => b.buses.includes("spi")) ?? first;
}

/** What a part's description says of how it is wired, where that is not plain from its bus (an HX711 on SPI's two data lines). */
function wiringSaid(b: Binding): string {
  const said = b.whole.replace(/\/\*|\*\//g, "\n").split(/\n\s*\n|\n(?=\s*[-*]\s)|(?<=\.)\s+(?=[A-Z])|;\s*\n|\{\s*\n|\n(?=\s*GPIO\d)/).map((x) => x.replace(/\s+/g, " ").trim());
  const kept = said.filter((x) => x.length < 260 && !/[{}=;<>]/.test(x) && /\bconnect(?:s|ed)? to\b|\bwired to\b|\bpull-?ups?\b|\bresistors?\b|\bnot used\b|\blevel shift/i.test(x));
  return kept.slice(0, 3).map((x) => x.replace(/[.;,]$/, "")).join("; ").slice(0, 420);
}

/** What the agent is told: the driver, the overlay for the board, the wiring, the settings; or that Zephyr has none, and what comes near. */
export function driverText(base: string, part: string, asked?: string): string {
  const version = zephyrVersion(base) ?? "";
  const settled = asked ? settleBoard(asked) : undefined;
  const board = settled?.board;
  const target = board ? zephyrBoard(base, board) : undefined;
  const dts = target && !target.problem ? boardFileText(base, board!) : undefined;
  const line = (b: Binding) => `${b.compatible}${b.about ? ` (${b.about.length > 110 ? `${b.about.slice(0, 107)}…` : b.about})` : ""}`;
  const here = dts ? partsOnBoard(base, dts) : [];
  if (!part.trim()) {
    if (!board || !dts) return `Name a part, or a board to see what is on it. ${settled?.problem ?? (asked ? `Zephyr has no board named ${asked}.` : "")}`.trim();
    return here.length ? `ON ${board}, by its own file: ${here.map((h) => `${h.label}: ${line(h.binding)}`).join("; ")}. A part on the board needs no wiring: call part_driver with its name for the overlay lines and settings its code needs.` : `The file of ${board} has no sensor, display or other part on it beside its chip.`;
  }
  const found = findDriver(base, part);
  const { near, plain } = found;
  const d = found.driver && forChip(base, found.driver, near, dts);
  if (plain) return `${part}: ${plain} It needs no driver of its own, and the simulated run shows it.`;
  if (!d) {
    if (near.length > 6 || (near.length && !/\d/.test(part))) return `Parts Zephyr ${version} has drivers for that match "${part}": ${near.map((b) => b.compatible).join(", ")}. Ask the person which part they have, then call part_driver with its name.`;
    return `Zephyr ${version} has no driver for "${part}" by that name.${near.length ? ` Near names it has: ${near.map(line).join("; ")}. One of these serves only if the person's part really is that one, or its data sheet says it answers the same registers.` : ""} Check the part number with the person. A part with no driver is used over its bus directly (i2c_write_read_dt, spi_transceive_dt), from its data sheet: tell the person that is what it takes, and that the simulated run does not model it.`;
  }
  const its = examples(base, d.compatible);
  const { names: compatibles, by } = namesFor(base, d, its);
  const kin = relative(base, d, its);
  const nodes = [...its, ...(kin?.nodes ?? [])];
  const use = useOf(d);
  const facts = driverFacts(base, by ?? d);
  // Described, and no driver answers for it: a node of it would be a device that is never there.
  if (!by) return `Zephyr ${version} describes ${line(d)}, but has no driver of its own that answers for it.${near.length ? ` Near names: ${near.slice(0, 6).map(line).join("; ")}.` : ""} Check the part number with the person; a part with no driver is used over its bus directly, from its data sheet, and the simulated run does not model it.`;
  const own = here.find((h) => h.binding.compatible === d.compatible);
  const buses = dts ? boardBuses(dts) : [];
  const can = (k: string) => d.buses.includes(k);
  // I2C first, as it takes no pin of its own; then SPI, and a display that hangs on SPI through Zephyr's mipi-dbi.
  const wanted = [...(can("i2c") ? ["i2c"] : []), ...(can("spi") ? ["spi"] : []), ...(can("mipi-dbi") ? ["mipi-dbi"] : []), ...(can("uart") ? ["uart"] : [])];
  const over = (k: string) => (k === "mipi-dbi" ? "spi" : k);
  const kind = wanted.find((k) => buses.some((b) => b.kind === over(k))) ?? wanted[0] ?? (can("w1") ? "w1" : "");
  const wire = kind && kind !== "w1" ? over(kind) as "i2c" | "spi" | "uart" : undefined;
  const bus = wire ? buses.find((b) => b.kind === wire) : undefined;
  const out: string[] = [];
  const kinds = d.buses.map((b) => (b === "w1" ? "1-Wire" : b === "mipi-dbi" ? "SPI" : b.toUpperCase()));
  out.push(`DRIVER for ${part}: ${line(d)}, in Zephyr ${version}${kinds.length ? `, on ${[...new Set(kinds)].join(" or ")}` : ""}.${use ? ` Its kind is ${use.kind ?? d.group.replace(/_/g, " ")}: ${use.how}.` : ""}${near.length ? ` Other parts of nearly that name: ${near.slice(0, 4).map((b) => b.compatible).join(", ")}.` : ""}`);
  if (d.group === "sensor" && facts.channels.length) out.push(`Channels its driver answers: ${facts.channels.slice(0, 20).map((c) => c.toLowerCase()).join(", ")}${facts.channels.length > 20 ? ", …" : ""}.`);
  if (asked && !dts) out.push(`BOARD: ${settled?.problem ?? `Zephyr has no board named ${asked}`}. The overlay below is not written for it.`);

  const label = own?.label ?? squash(d.compatible.replace(/^[^,]*,/, "").replace(/-(?:mfd|spi|i2c)$/, "")).slice(0, 24);
  // What a part of several functions in one (a clock with a thermometer) is used by: its functions' own nodes.
  const inside = d.group === "mfd" ? bindings(base).filter((b) => !b.buses.length && b.compatible.startsWith(d.compatible.replace(/-?mfd$|-$/, "")) && b.compatible !== d.compatible && !demanded(b.on[""]).length) : [];
  const names: { alias: string; to: string }[] = [];
  if (d.group === "sensor") for (const a of new Set(facts.channels.flatMap((c) => PRETEND.filter(([re]) => re.test(c)).map(([, x]) => x)))) names.push({ alias: a, to: label });
  else if (use?.name && use.name !== "chosen") names.push({ alias: use.name, to: label });
  for (const b of inside) { const u = GROUP_USE[b.group]; const to = `${label}_${b.group.replace(/-/g, "_")}`; if (b.group === "sensor") names.push(...driverFacts(base, b).channels.flatMap((c) => PRETEND.filter(([re]) => re.test(c)).map(([, x]) => ({ alias: x, to })))); else if (u?.name && u.name !== "chosen") names.push({ alias: u.name, to }); }
  const chosen = CHOSEN[d.group];
  const root = [
    ...(names.length ? ["aliases {", ...names.map((n) => `${n.alias.replace(/_/g, "-")} = &${n.to};`), "};"] : []),
    ...(chosen ? ["chosen {", `${chosen} = &${label};`, "};"] : []),
  ];

  // Network code takes its ports and its timing from random numbers, and does not link without a source of them.
  const generator = NETWORKED.has(d.group) && dts ? generatorOf(base, dts) : "on";
  let pins: string[] = [];
  let model: Example | undefined;
  if (own) {
    out.push(`It is on ${board} already (node ${own.node ?? own.label} of its own file): nothing to wire.`);
    const label = own.under ? [`&${own.under} {`, `${own.label}: ${own.node} {`, "};", "};"] : [];
    if (root.length || label.length) out.push(`OVERLAY ${overlayFile(board!)}, for the names the code uses:\n${laidOut([...label, ...(root.length ? ["/ {", ...root, "};"] : [])].join("\n"))}`);
  } else {
    const controller = /&(gpio\w*|port[a-z]|pio\w)\s+\d/.exec(dts ?? "")?.[1] ?? "gpio0";
    const alsoCalled = squash(part.replace(/\b(?:sensor|module|breakout|board)s?\b/gi, " "));
    const made = nodeOf(d, kind, nodes, label, controller, /\barduino_header:/.test(dts ?? ""), [alsoCalled, ...KNOWN_AS.filter(([re]) => re.test(alsoCalled)).map(([, to]) => to)]);
    pins = made.pins; model = made.model ?? nodes[0];
    // The address most boards have it at first: one board can carry several, each set to its own.
    const carried = nodes.filter((n) => !/^tests/.test(n.file) && /i2c/i.test(n.parent)).map((n) => (n.reg ?? "").toLowerCase()).filter((r) => /^0x[0-9a-f]+$/.test(r));
    const usual = ADDRESS.find(([re]) => re.test(d.compatible))?.[1];
    const addresses = [...new Set([...(usual && carried.length ? [usual] : []), ...carried])].sort((x, y) => Number(y === usual) - Number(x === usual) || carried.filter((r) => r === y).length - carried.filter((r) => r === x).length);
    // A driver's description may give the part's address where no board of the tree carries it.
    const told = /(?:address|reg\s*=\s*<)[^\n]{0,40}?(0x[1-7][0-9a-f])\b/i.exec(d.said)?.[1] ?? usual;
    const others = addresses.length > 1 ? `or ${addresses.slice(1, 4).join(", ")}, as the module is set` : addresses.length ? "" : told ? "its usual address: a module can be set to another" : "the part's I2C address, from its data sheet";
    const addressed = kind === "i2c" || wire === "spi";
    const reg = kind === "i2c" ? addresses[0] ?? told : addressed ? "0" : undefined;
    const at = kind === "i2c" ? addresses[0] ?? told : reg;
    const node = [
      `${label}: ${label}${addressed ? `@${(at ?? "0xADDRESS").replace(/^0x/, "")}` : ""} {`,
      `compatible = ${compatibles.map((c) => `"${c}"`).join(", ")};`,
      ...(addressed ? [`reg = <${at ?? "0xADDRESS"}>;${kind === "i2c" && others ? ` /* ${others} */` : ""}`] : []),
      ...made.lines,
      ...inside.flatMap((b) => [`${label}_${b.group.replace(/-/g, "_")}: ${label}_${b.group.replace(/-/g, "_")} {`, `compatible = "${b.compatible}";`, "};"]),
      "};",
    ];
    const cs = wire === "spi" && !bus?.cs && !bus?.pins.some((p) => /^(?:CS|CSN|CSEL|NSS|SS|PCS)\b/.test(p));
    if (cs) pins.push("cs-gpios");
    const on = [
      ...(bus?.enabled ? [] : ['status = "okay";']),
      ...(cs ? [`cs-gpios = <&${controller} PIN GPIO_ACTIVE_LOW>; /* the pin its chip select is wired to */`] : []),
      ...(d.group === "gnss" ? ["current-speed = <9600>; /* what most GPS modules speak: see its data sheet */"] : []),
    ];
    const busName = bus?.label ?? `${wire}0`;
    const blocks: string[] = [];
    if (kind === "mipi-dbi") {
      pins.push("dc-gpios", "reset-gpios");
      if (on.length) blocks.push(`&${busName} {`, ...on, "};");
      blocks.push("/ {", "mipi_dbi {", 'compatible = "zephyr,mipi-dbi-spi";', `spi-dev = <&${busName}>;`, `dc-gpios = <&${controller} PIN GPIO_ACTIVE_HIGH>; /* the pin its DC (data/command, RS) is wired to */`, `reset-gpios = <&${controller} PIN GPIO_ACTIVE_LOW>; /* the pin its RST is wired to; leave the line out where it has none */`, "write-only;", "#address-cells = <1>;", "#size-cells = <0>;", ...node, "};", ...root, "};");
    } else if (kind === "w1") {
      // A 1-Wire part hangs on a bus of its own, which any pin of the chip can be.
      pins.push("gpios");
      blocks.push("/ {", "w1_bus: w1 {", 'compatible = "zephyr,w1-gpio";', `gpios = <&${controller} PIN (GPIO_ACTIVE_HIGH | GPIO_OPEN_DRAIN | GPIO_PULL_UP)>; /* the pin its data line is wired to, with a 4.7 kOhm resistor from there to its supply */`, ...node, "};", ...root, "};");
    } else if (kind) blocks.push(`&${busName} {`, ...on, ...node, "};", ...(root.length ? ["/ {", ...root, "};"] : []));
    else blocks.push("/ {", ...node, ...root, "};");
    if (generator && generator !== "on") blocks.push(`&${generator.off} {`, 'status = "okay";', "};");
    const text = blocks.join("\n");
    const heads = [/\bGPIO_\w+/.test(text) ? "zephyr/dt-bindings/gpio/gpio.h" : "", /\bMIPI_DBI_/.test(text) ? "zephyr/dt-bindings/mipi_dbi/mipi_dbi.h" : "", /\bPANEL_PIXEL/.test(text) ? "zephyr/dt-bindings/display/panel.h" : "", /\bLED_COLOR_ID/.test(text) ? "zephyr/dt-bindings/led/led.h" : "", /\bDT_FREQ_/.test(text) ? "freq.h" : "", /\bDT_SIZE_/.test(text) ? "mem.h" : ""].filter(Boolean);
    if (bus) out.push(`On ${board}: the ${wire!.toUpperCase()} bus ${bus.label}${bus.label === bus.node ? "" : ` (${bus.node})`}${bus.pins.length ? `, pins ${bus.pins.join(", ")}` : ""}${bus.cs && wire === "spi" ? `, chip select ${pinWritten(bus.cs, dts)}` : ""}. Tell the person to wire the part to these pins${wire === "uart" ? " (its TX to the board's RX, its RX to the board's TX)" : ""}, with its supply as its data sheet says and ground. If theirs is wired elsewhere, change the bus.`);
    else if (dts && wire) out.push(`${board}: its own file gives no ${wire === "uart" ? "serial port beside the one it prints on" : `${wire.toUpperCase()} bus`} its pins. The overlay must also give one its pins (pinctrl-0 and pinctrl-names, as another board with this chip does: see ${path.relative(base, target!.dir)}); ask the person which pins they use.`);
    out.push(`OVERLAY ${board ? overlayFile(board) : "boards/<board>.overlay"}:\n${heads.map((h) => `#include <${h}>\n`).join("")}${laidOut(text)}`);
    if (kin) out.push(`No board of Zephyr's has this part: the values are those of ${model?.file ?? "one"} for its relative ${kin.of.compatible}, which has the same driver. Check each against the person's own module.`);
    else if (d.group === "display" && model) out.push(`Its width, height and offsets are those of ${model.file}: set them to the person's own module.`);
    const wiring = wiringSaid(d);
    if (wiring) out.push(`Its description on wiring: ${wiring}.`);
    if (pins.length) out.push(`PIN stands for a pin the person must name (${[...new Set(pins)].join(", ")}), and &${controller} for the port it is on: ask them, never pick one.`);
  }
  const written = out.find((x) => x.startsWith("OVERLAY")) ?? "";
  const conf = [...new Set([use ? `CONFIG_${use.conf}=y` : "", ...(use?.also ?? []).map((x) => `CONFIG_${x}=y`), d.compatible === "jedec,spi-nor" && !own ? `CONFIG_${TELLS_ITSELF}=y` : "", ...inside.map((b) => (useOf(b) ? `CONFIG_${useOf(b)!.conf}=y` : "")), d.group === "mfd" ? "CONFIG_MFD=y" : "", facts.byHand ? `CONFIG_${facts.setting}=y` : "", wire ? (wire === "uart" ? "CONFIG_SERIAL=y" : `CONFIG_${wire.toUpperCase()}=y`) : "", pins.length ? "CONFIG_GPIO=y" : "", kind === "w1" ? "CONFIG_W1=y" : "", generator ? "" : "CONFIG_TEST_RANDOM_GENERATOR=y"].filter(Boolean))];
  out.push(`prj.conf: ${conf.join(", ") || "the option of its kind"}.${facts.byHand ? ` CONFIG_${facts.setting} is its driver.` : facts.setting ? ` Its driver (CONFIG_${facts.setting}) turns on by itself with the node.` : ""}${facts.leaving ? " Zephyr marks this driver as deprecated: a later release may not have it." : ""}${facts.modules.length ? ` It is built from a library outside Zephyr (${facts.modules.map((m) => m.toLowerCase()).join(", ")}), which Deployable fetches when a build needs it.` : ""}`);
  if (!generator) out.push(`${board}'s chip has no random number generator that Zephyr drives, and network code needs one: CONFIG_TEST_RANDOM_GENERATOR=y stands in with numbers that can be guessed. Tell the person: it does for a trial, not for a product that keeps secrets (TLS, keys).`);
  if (names.some((n) => PRETEND.some(([, x]) => x === n.alias))) out.push(`The aliases are the names the simulated board gives its pretend sensors, so the same code (DEVICE_DT_GET(DT_ALIAS(${names[0]!.alias}))) runs simulated and on the board.`);
  else if (!["gpio", "pwm", "led"].includes(d.group)) out.push("The simulated board has no such part: code that uses it does not run there. Keep that code in a file of its own, built only where the devicetree has the part, so that the rest is still checked.");
  const optional = [...new Set(Object.values(d.on).flat().filter((p) => !p.required && !/^(?:reg|ranges|status|compatible|label|interrupts?|interrupt|friendly-name|zephyr,|supply-|vin-|wakeup|power-domain|pinctrl|clock|dma|io-channel|mbox|hwlock|memory-region|#|duplex|frame-format|spi-|easydma)/.test(p.name)).map((p) => p.name).filter((n) => !new RegExp(`^\\s*${n.replace(/[.+]/g, "\\$&")}(?: =|;)`, "m").test(written)))];
  if (optional.length) out.push(`It can also be given: ${optional.slice(0, 14).join(", ")}${optional.length > 14 ? ", …" : ""}.`);
  const kindOf = d.group === "sensor" ? "sensor" : `drivers/${d.group}`;
  const sample = [`samples/${kindOf}/${squash(part)}`, ...(use?.sample ? [use.sample] : []), ...nodes.filter((n) => n.file.startsWith("samples")).map((n) => n.file.replace(/\/(?:boards\/)?[^/]*$/, "")), `samples/drivers/${d.group}`].find((x) => existsSync(path.join(base, x, "src")));
  const shields = [...new Set(nodes.filter((n) => n.file.startsWith("boards/shields")).map((n) => n.file.split("/")[2]!))];
  out.push(`More, in ${base}: ${[`dts/bindings/${d.group} (what each property means)`, sample ? `${sample} (a sample)` : "", model ? `${model.file} (a node for it)` : "", shields.length > 1 ? `boards/shields/{${shields.slice(0, 5).join(",")}} (modules that carry it)` : ""].filter(Boolean).join("; ")}.`);
  return out.join("\n");
}

/** The headers of each library, by the name Zephyr's settings know the library by: a build that went without it stops at one. */
const HEADERS_OF: [RegExp, string][] = [
  [/^(?:ff|ffconf|diskio)\.h$/, "FATFS"], [/^(?:lvgl\/|lvgl\.h$|lv_\w+\.h$)/, "LVGL"], [/^lfs(?:_util)?\.h$/, "LITTLEFS"], [/^pb(?:_\w+)?\.h$/, "NANOPB"], [/^zcbor_\w+\.h$/, "ZCBOR"],
  [/^mbedtls\//, "MBEDTLS"], [/^(?:psa|tf-psa-crypto)\//, "TF_PSA_CRYPTO"], [/^(?:arm_math(?:_\w+)?\.h$|dsp\/)/, "CMSIS_DSP"], [/^arm_nn\w*\.h$/, "CMSIS_NN"], [/^openthread\//, "OPENTHREAD"],
  [/^LoRaMac\.h$/, "LORAMAC_NODE"], [/^smtc_\w+\.h$/, "LORA_BASICS_MODEM"], [/^openamp\//, "OPEN_AMP"], [/^metal\//, "LIBMETAL"], [/^SEGGER_\w+\.h$/, "SEGGER"], [/^bootutil\//, "MCUBOOT"], [/^lc3\.h$/, "LIBLC3"],
  [/^acpi\.h$/, "ACPICA"], [/^sbc\/|^oi_\w+\.h$/, "LIBSBC"],
];

/**
 * The libraries outside Zephyr a failed build went without, as Zephyr's settings name them: those its settings report
 * as unmet, those whose header was not found, and those the driver of a device in the devicetree is built from. A
 * driver that cannot be built is left out without a word, and the link then fails on the device alone
 * (__device_dts_ord_…).
 */
export function librariesLacking(base: string, output: string, buildDir: string): string[] {
  const out = new Set([...output.matchAll(/\bZEPHYR_(\w+?)_MODULE \(=n\)/g)].map((m) => m[1]!));
  // A setting that a library's own Kconfig defines (modules/loramac-node), selected while the library is not there.
  for (const m of output.matchAll(/\(defined at modules\/([\w.-]+)\/[^)]*\) has direct dependencies 0\b/g)) out.add(m[1]!.toUpperCase().replace(/[^A-Z0-9]+/g, "_"));
  // LVGL's settings are in LVGL: without it, Zephyr knows none of them.
  if (/to the undefined symbol LV_/.test(output)) out.add("LVGL");
  // Zephyr's own part for a library (its FAT file system) is compiled without asking whether the library is there.
  for (const m of output.matchAll(/fatal error: ([\w./-]+\.h): No such file/g)) { const lib = HEADERS_OF.find(([re]) => re.test(m[1]!))?.[1]; if (lib) out.add(lib); }
  // A library that takes another by the name Zephyr gives its folder (Mbed TLS takes its cryptography from one of its own).
  if (/^\s*(?:\|\s*)?CMake Error/m.test(output)) for (const m of output.matchAll(/\bZEPHYR_([A-Z0-9_]+)_MODULE_DIR\b/g)) out.add(m[1]!);
  if (out.has("MBEDTLS")) out.add("TF_PSA_CRYPTO");
  const ordinals = [...new Set([...output.matchAll(/undefined reference to [`'‘]__device_dts_ord_(\d+)/g)].map((m) => m[1]!))].slice(0, 12);
  if (ordinals.length) {
    const generated = read(path.join(buildDir, "zephyr", "include", "generated", "zephyr", "devicetree_generated.h"));
    const paths = new Map([...generated.matchAll(/^ \* {3}(\d+)\s+(\/\S*)$/gm)].map((m) => [m[1]!, m[2]!]));
    for (const n of ordinals) {
      const at = paths.get(n);
      const said = at ? generated.slice(generated.indexOf(` * Devicetree node: ${at}\n`)).slice(0, 1200) : "";
      const compatible = /Binding \(compatible = ([^)]+)\)/.exec(said)?.[1];
      const b = compatible ? bindings(base).find((x) => x.compatible === compatible) : undefined;
      if (b) for (const m of driverFacts(base, b).modules) out.add(m);
    }
  }
  return [...out];
}
