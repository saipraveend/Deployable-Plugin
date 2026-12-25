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

export interface Property { name: string; type: string; required: boolean; about: string }
export interface Binding {
  compatible: string;
  /** The folder of dts/bindings it is described in: sensor, display, rtc. */
  group: string;
  about: string;
  /** Everything the description says, for names it only mentions (AM2303 in the DHT's). */
  said: string;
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
  let about = false;
  for (const line of (lines ?? []).slice(1)) {
    const top = /^ {2}([\w#,.+-]+|"[^"]+"):\s*$/.exec(line);
    if (top) { cur = { name: top[1]!.replace(/"/g, ""), type: "", required: false, about: "" }; out.push(cur); about = false; continue; }
    if (!cur) continue;
    const key = /^ {4}([\w-]+):\s*(.*)$/.exec(line);
    if (key) {
      about = key[1] === "description";
      const v = key[2]!.replace(/\s+#.*$/, "").trim();
      if (key[1] === "type") cur.type = v.replace(/["']/g, "");
      else if (key[1] === "required") cur.required = v === "true";
      else if (about && !/^[|>]/.test(v)) cur.about = v.replace(/^["']|["']$/g, "");
    } else if (about && line.trim() && cur.about.length < 160) cur.about = `${cur.about} ${line.trim()}`.trim();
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
      out.properties.set(p.name, { name: p.name, type: p.type || above?.type || "", required: p.required || Boolean(above?.required), about: p.about || above?.about || "" });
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
    if (!same) { made.set(compatible, { compatible, group, about, said, buses: buses.filter(Boolean), on }); continue; }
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
  [/^(?:am230[123])$/, "dht"], [/^(?:w25q\w*|spinorflash|mx25\w*|gd25q\w*)$/, "spi-nor"], [/^(?:microsd|sd|sdcard|microsdcard|tfcard)$/, "sdhc-spi-slot"],
  [/^(?:lcd1602|lcd2004|1602lcd|2004lcd|16x2lcd|20x4lcd|characterlcd)$/, "hd44780"], [/^(?:neo[678]m\w*|ubloxneo\w*|gps|gnss)$/, "gnss-nmea-generic"],
  [/^(?:at24c?\w*|24lc\w*|24aa\w*|i2ceeprom)$/, "at24"], [/^(?:at25\w*|25lc\w*|spieeprom)$/, "at25"], [/^pcf857[45]\w*$/, "pcf857x"], [/^(?:28byj48|uln2003)$/, "h-bridge-stepper-ctrl"],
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
  if (ranked.length) return { driver: ranked[0]!.b, near: ranked.slice(1).filter((x) => x.n >= 60).slice(0, 6).map((x) => x.b) };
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

/** The devicetree files of the tree's shields, samples, boards and tests, read once for each release: about 10 MB. */
const sources = new Map<string, { file: string; dts: string }[]>();
function treeFiles(base: string): { file: string; dts: string }[] {
  const key = `${base} ${zephyrVersion(base)}`;
  let out = sources.get(key);
  if (!out) {
    out = ["boards/shields", "samples", "boards", "tests/drivers"].flatMap((place) => files(path.join(base, place), /\.(?:overlay|dtsi?)$/).filter((f) => place !== "boards" || !f.includes(`${path.sep}shields${path.sep}`)).map((f) => ({ file: path.relative(base, f), dts: read(f) })));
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
      const reg = /^\s*reg\s*=\s*<\s*([^>]*?)\s*>/m.exec(block.text)?.[1];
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

export interface Bus { kind: "i2c" | "spi"; label: string; node: string; pins: string[]; cs?: string; enabled: boolean }

const CONNECTOR = (kind: string) => new RegExp(`^(?:arduino|zephyr|feather|xiao|pico|mikrobus|arduino_nano|arduino_mkr|grove|qwiic|stemma|pmod|m5stack_mbus|nordic_expansion|boosterpack|uext|ext\\d?)(?:_\\d+)?_${kind}\\d*$`);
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

/** The I2C and SPI buses a board's own file turns on or gives its connectors, with their pins: a connector's first. */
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
  for (const [node, n] of nodes) {
    for (const kind of ["i2c", "spi"] as const) {
      const names = n.names.filter((x) => CONNECTOR(kind).test(x)).sort((a, b) => rank(a) - rank(b));
      const enabled = /\bstatus\s*=\s*"okay"/.test(n.text);
      // A bus the board gives pins but leaves off (ESP32-S3 DevKitC's i2c0) is as good as one that is on: it is turned on.
      // One for a flash chip (qspi, flexspi, xspi) is not a bus for a part of one's own.
      const called = `${node} ${/compatible\s*=\s*"([^"]+)"/.exec(n.text)?.[1]?.replace(/^[^,]*,/, "") ?? ""}`;
      const is = names.length > 0 || ((enabled || /\bpinctrl-0\b/.test(n.text)) && (kind === "i2c" ? /i2c|iic|twi(?!st)/i : /(?<![qxoem]|octo|flex|quad|hyper|fl)spi/i).test(called) && !/slave|target|peripheral|cdc|usb/i.test(called));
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
const rank = (label: string) => { const i = ["arduino_i2c", "arduino_spi", "zephyr_i2c", "feather", "xiao", "pico", "arduino_nano", "mikrobus"].findIndex((x) => label.startsWith(x)); return i < 0 ? 9 : i; };

/** The names the simulated board gives its pretend sensors, by the channel each stands for. */
const PRETEND: [RegExp, string][] = [
  [/^AMBIENT_TEMP$/, "ambient_temp0"], [/^HUMIDITY$/, "humidity0"], [/^PRESS$/, "pressure0"], [/^LIGHT$/, "light0"], [/^(?:DISTANCE|PROX)$/, "distance0"],
  [/^ACCEL_/, "accel0"], [/^GYRO_/, "gyro0"], [/^MAGN_/, "magn0"], [/^DIE_TEMP$/, "die_temp0"],
];

/** What a driver's own source says: the channels it answers, and the modules outside Zephyr it is built from. */
export function driverFacts(base: string, b: Binding): { channels: string[]; modules: string[]; setting?: string } {
  const symbol = b.compatible.replace(/[^A-Za-z0-9]+/g, "_");
  const groups = [b.group.replace(/-/g, "_"), b.group, ""];
  let mine: string[] = [];
  for (const g of groups) {
    const all = files(path.join(base, "drivers", g), /\.[ch]$/);
    const hits = all.filter((f) => new RegExp(`\\bDT_DRV_COMPAT\\s+${symbol}\\b|\\b(?:DT_FOREACH_STATUS_OKAY\\w*|DT_INST_FOREACH\\w*|DT_COMPAT_GET_ANY\\w*|DT_HAS_COMPAT\\w*)\\(${symbol}\\b`, "i").test(read(f)));
    if (!hits.length) { if (g === "") break; continue; }
    const dirs = [...new Set(hits.map((f) => path.dirname(f)))];
    // A driver has a folder of its own as a rule; in a folder that many share, only its own files are read.
    mine = dirs.flatMap((d) => { const beside = all.filter((f) => path.dirname(f) === d); const drivers = new Set(beside.flatMap((f) => [...read(f).matchAll(/DT_DRV_COMPAT\s+(\w+)/g)].map((m) => m[1]!))); return drivers.size <= 3 ? beside : hits.filter((f) => path.dirname(f) === d); });
    break;
  }
  // What a sensor hub reads is another part's, wired behind this one: the lines for it are left out.
  const ownLines = (c: string) => c.replace(/^#if.*(?:SENSORHUB|EXT\d_).*$[\s\S]*?^#endif.*$/gm, "");
  const channels = [...new Set(mine.filter((f) => !/shub|sensorhub/.test(path.basename(f))).flatMap((f) => [...ownLines(read(f)).matchAll(/\bSENSOR_CHAN_([A-Z][A-Z0-9_]*)\b/g)].map((m) => m[1]!)))].filter((c) => !/^(?:ALL|COMMON_COUNT|PRIV_START|MAX|COUNT)$/.test(c)).sort();
  const kconfigs = [...new Set(mine.map((f) => path.dirname(f)))].flatMap((d) => [path.join(d, "Kconfig"), ...list(d).filter((f) => /^Kconfig\./.test(f)).map((f) => path.join(d, f)), path.join(path.dirname(d), "Kconfig")]).filter((f) => existsSync(f));
  let setting: string | undefined;
  const modules = new Set<string>();
  for (const k of kconfigs) {
    for (const block of read(k).split(/^(?=\s*(?:menu)?config\s)/m)) {
      if (!new RegExp(`\\bDT_HAS_${symbol}_ENABLED\\b`, "i").test(block)) continue;
      setting ??= /config\s+(\w+)/.exec(block)?.[1];
      for (const m of block.matchAll(/\bZEPHYR_(\w+?)_MODULE\b/g)) modules.add(m[1]!);
    }
    if (setting) break;
  }
  return { channels, modules: [...modules], ...(setting ? { setting } : {}) };
}

const GROUP_USE: Record<string, { conf: string; name?: string; how: string }> = {
  sensor: { conf: "SENSOR", how: "read with sensor_sample_fetch and sensor_channel_get" },
  display: { conf: "DISPLAY", name: "chosen", how: "drawn on with display_write, or with LVGL (CONFIG_LVGL=y)" },
  auxdisplay: { conf: "AUXDISPLAY", name: "auxdisplay-0", how: "written to with auxdisplay_write" },
  led_strip: { conf: "LED_STRIP", name: "led-strip", how: "set with led_strip_update_rgb" },
  led: { conf: "LED", how: "set with led_on, led_off and led_set_brightness" },
  rtc: { conf: "RTC", name: "rtc", how: "read and set with rtc_get_time and rtc_set_time" },
  lora: { conf: "LORA", name: "lora0", how: "used with lora_config, lora_send and lora_recv" },
  gnss: { conf: "GNSS", name: "gnss", how: "answers through GNSS_DATA_CALLBACK_DEFINE" },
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
  wifi: { conf: "WIFI", how: "used through Zephyr's network stack" },
  ethernet: { conf: "NETWORKING", how: "used through Zephyr's network stack (CONFIG_NET_L2_ETHERNET=y)" },
  w1: { conf: "W1", how: "the 1-Wire bus other parts sit on" },
  regulator: { conf: "REGULATOR", how: "set with regulator_enable and regulator_set_voltage" },
  sdhc: { conf: "DISK_ACCESS", how: "a disk: with CONFIG_FILE_SYSTEM=y and CONFIG_FAT_FILESYSTEM_ELM=y its files are used through fs_open, fs_read and fs_write" },
  mtd: { conf: "FLASH", how: "read and written with the flash API, or kept settings on with NVS (an EEPROM: CONFIG_EEPROM=y and eeprom_read, eeprom_write)" },
  audio: { conf: "AUDIO", how: "used with the audio codec or microphone API" },
  haptic: { conf: "HAPTICS", how: "started with haptics_start_output" },
};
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

/** What the person or the part must give a node: not what every node has. */
const demanded = (props: Property[] | undefined) => (props ?? []).filter((p) => p.required && !/^(?:reg|compatible|status|#(?:address|size)-cells)$/.test(p.name));

const LAYOUT = new Set(["display", "led_strip", "auxdisplay"]);
const isPin = (name: string) => /(?:^|-)gpios?$/.test(name);

/**
 * A node for the part, with what its description demands on this bus: the values of a real module of it where the tree
 * has one, and the person's own pins left for them to name.
 */
function nodeOf(b: Binding, kind: string, nodes: Example[], label: string, controller: string, header: boolean): { lines: string[]; pins: string[]; model?: Example } {
  const parentIs = (n: Example) => (kind === "mipi-dbi" ? /mipi_?dbi/i.test(n.parent) : kind ? new RegExp(kind, "i").test(n.parent) || !/i2c|spi|i3c/i.test(n.parent) : true);
  const named = squash(b.compatible.replace(/^[^,]*,/, "")).slice(0, 7);
  const size = (n: Example) => (n.text.match(/\b(?:height|width)\s*=\s*<(\d+)>/g) ?? []).reduce((x, m) => x * Number(/\d+/.exec(m)![0]), 1);
  const real = nodes.filter((n) => !/^tests/.test(n.file) && parentIs(n)).sort((x, y) => Number(squash(y.file.split("/")[2] ?? "").includes(named)) - Number(squash(x.file.split("/")[2] ?? "").includes(named)) || size(y) - size(x));
  const tests = nodes.filter((n) => /^tests/.test(n.file));
  const model = real[0];
  const needs = demanded(b.on[kind] ?? b.on[""] ?? Object.values(b.on)[0]);
  const has = new Map((model ? propertiesIn(model.text) : []).map((p) => [p.name, p.value]));
  const test = new Map(tests.flatMap((n) => propertiesIn(n.text)).map((p) => [p.name, p.value]));
  const pins: string[] = [];
  const lines: string[] = [];
  const put = (name: string, value: string | undefined, note = "") => lines.push(`${name}${value ? ` = ${value}` : ""};${note ? ` /* ${note} */` : ""}`);
  const pinOf = (name: string, was: string | undefined) => {
    // A shield's own pin stands where the board has that connector; a pin of the person's own wiring is theirs to name.
    if (was && header && /&arduino_header\b/.test(was)) { put(name, was, "the pin of Zephyr's own shield for it: change it to the one wired"); return; }
    const count = Math.max(1, (was?.match(/<\s*&/g) ?? []).length);
    const flags = /\(?((?:GPIO_\w+(?:\s*\|\s*)?)+)\)?/.exec(was ?? "")?.[1]?.trim() ?? "GPIO_ACTIVE_HIGH";
    pins.push(name);
    put(name, Array.from({ length: count }, () => `<&${controller} PIN ${flags.includes("|") ? `(${flags})` : flags}>`).join(", "), "the pin it is wired to");
  };
  const done = new Set<string>();
  for (const p of needs) {
    done.add(p.name);
    if (isPin(p.name)) { pinOf(p.name, has.get(p.name) ?? test.get(p.name)); continue; }
    if (has.has(p.name)) { put(p.name, has.get(p.name)); continue; }
    if (test.has(p.name) && !/&/.test(test.get(p.name)!)) { put(p.name, test.get(p.name), "from a test of the driver: check it against the part"); continue; }
    put(p.name, p.type === "boolean" ? undefined : "<…>", p.about.slice(0, 90) || "the part needs it");
  }
  // How a display or a strip is laid out is not demanded by its description, and nothing is seen without it.
  if (LAYOUT.has(b.group)) for (const [name, value] of has) if (!done.has(name) && !isPin(name) && !/&/.test(value) && !/^(?:compatible|reg|status|label|pinctrl.*|#.*|interrupt.*|duplex)$/.test(name)) put(name, value);
  // A node inside it that is a device of its own (the disk of an SD card slot) goes with it.
  for (const m of (model?.text.slice(model.text.indexOf("{") + 1) ?? "").matchAll(/([\w-]+(?::\s*[\w-]+)?(?:@\w+)?)\s*\{([^{}]*)\}/g)) {
    const compatible = /compatible\s*=\s*"([^"]+)"/.exec(m[2]!)?.[1];
    if (compatible && !/partition/.test(compatible) && !/&/.test(m[2]!)) lines.push(`${m[1]} {`, ...m[2]!.split(";").map((x) => x.trim().replace(/\s+/g, " ")).filter(Boolean).map((x) => `${x};`), "};");
  }
  return { lines, pins, ...(model ? { model } : {}) };
}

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
  const use = GROUP_USE[d.group];
  const facts = driverFacts(base, d);
  const own = here.find((h) => h.binding.compatible === d.compatible);
  const buses = dts ? boardBuses(dts) : [];
  const can = (k: string) => d.buses.includes(k);
  // I2C first, as it takes no pin of its own; then SPI, and a display that hangs on SPI through Zephyr's mipi-dbi.
  const wanted = [...(can("i2c") ? ["i2c"] : []), ...(can("spi") ? ["spi"] : []), ...(can("mipi-dbi") ? ["mipi-dbi"] : [])];
  const kind = wanted.find((k) => buses.some((b) => b.kind === (k === "i2c" ? "i2c" : "spi"))) ?? wanted[0] ?? "";
  const wire = kind === "i2c" ? "i2c" : kind ? "spi" : undefined;
  const bus = wire ? buses.find((b) => b.kind === wire) : undefined;
  const out: string[] = [];
  const kinds = d.buses.map((b) => (b === "w1" ? "1-Wire" : b === "mipi-dbi" ? "SPI" : b.toUpperCase()));
  out.push(`DRIVER for ${part}: ${line(d)}, in Zephyr ${version}${kinds.length ? `, on ${[...new Set(kinds)].join(" or ")}` : ""}.${use ? ` Its kind is ${d.group}: ${use.how}.` : ""}${near.length ? ` Other parts of nearly that name: ${near.slice(0, 4).map((b) => b.compatible).join(", ")}.` : ""}`);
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

  let pins: string[] = [];
  let model: Example | undefined;
  const nodes = own ? [] : examples(base, d.compatible);
  if (own) {
    out.push(`It is on ${board} already (node ${own.node ?? own.label} of its own file): nothing to wire.`);
    const label = own.under ? [`&${own.under} {`, `${own.label}: ${own.node} {`, "};", "};"] : [];
    if (root.length || label.length) out.push(`OVERLAY ${overlayFile(board!)}, for the names the code uses:\n${laidOut([...label, ...(root.length ? ["/ {", ...root, "};"] : [])].join("\n"))}`);
  } else {
    const controller = /&(gpio\w*|port[a-z]|pio\w)\s+\d/.exec(dts ?? "")?.[1] ?? "gpio0";
    const made = nodeOf(d, kind, nodes, label, controller, /\barduino_header:/.test(dts ?? ""));
    pins = made.pins; model = made.model ?? nodes[0];
    const addresses = [...new Set(nodes.filter((n) => !/^tests/.test(n.file) && /i2c/i.test(n.parent)).map((n) => n.reg ?? "").filter((r) => /^0x[0-9a-f]+$/i.test(r)))];
    // A driver's description may give the part's address where no board of the tree carries it.
    const told = /(?:address|reg\s*=\s*<)[^\n]{0,40}?(0x[1-7][0-9a-f])\b/i.exec(d.said)?.[1];
    const reg = kind === "i2c" ? addresses[0] ?? told : kind ? "0" : undefined;
    if (model?.reg && kind === "i2c" && addresses.includes(model.reg)) { addresses.splice(addresses.indexOf(model.reg), 1); addresses.unshift(model.reg); }
    const at = kind === "i2c" ? addresses[0] ?? told : reg;
    const node = [
      `${label}: ${label}${kind ? `@${(at ?? "0xADDRESS").replace(/^0x/, "")}` : ""} {`,
      `compatible = "${d.compatible}";`,
      ...(kind ? [`reg = <${at ?? "0xADDRESS"}>;${kind !== "i2c" ? "" : !at ? " /* the part's I2C address, from its data sheet */" : addresses.length > 1 ? ` /* or ${addresses.slice(1, 4).join(", ")}, as the module is set */` : ""}`] : []),
      ...made.lines,
      ...inside.flatMap((b) => [`${label}_${b.group.replace(/-/g, "_")}: ${label}_${b.group.replace(/-/g, "_")} {`, `compatible = "${b.compatible}";`, "};"]),
      "};",
    ];
    const cs = wire === "spi" && !bus?.cs && !bus?.pins.some((p) => /^(?:CS|CSN|CSEL|NSS|SS|PCS)\b/.test(p));
    if (cs) pins.push("cs-gpios");
    const on = [
      ...(bus?.enabled ? [] : ['status = "okay";']),
      ...(cs ? [`cs-gpios = <&${controller} PIN GPIO_ACTIVE_LOW>; /* the pin its chip select is wired to */`] : []),
    ];
    const busName = bus?.label ?? `${wire}0`;
    const blocks: string[] = [];
    if (kind === "mipi-dbi") {
      pins.push("dc-gpios", "reset-gpios");
      if (on.length) blocks.push(`&${busName} {`, ...on, "};");
      blocks.push("/ {", "mipi_dbi {", 'compatible = "zephyr,mipi-dbi-spi";', `spi-dev = <&${busName}>;`, `dc-gpios = <&${controller} PIN GPIO_ACTIVE_HIGH>; /* the pin its DC (data/command, RS) is wired to */`, `reset-gpios = <&${controller} PIN GPIO_ACTIVE_LOW>; /* the pin its RST is wired to; leave the line out where it has none */`, "write-only;", "#address-cells = <1>;", "#size-cells = <0>;", ...node, "};", ...root, "};");
    } else if (kind) blocks.push(`&${busName} {`, ...on, ...node, "};", ...(root.length ? ["/ {", ...root, "};"] : []));
    else blocks.push("/ {", ...node, ...root, "};");
    const text = blocks.join("\n");
    const heads = [/\bGPIO_\w+/.test(text) ? "zephyr/dt-bindings/gpio/gpio.h" : "", /\bMIPI_DBI_/.test(text) ? "zephyr/dt-bindings/mipi_dbi/mipi_dbi.h" : "", /\bPANEL_PIXEL/.test(text) ? "zephyr/dt-bindings/display/panel.h" : "", /\bLED_COLOR_ID/.test(text) ? "zephyr/dt-bindings/led/led.h" : "", /\bDT_FREQ_/.test(text) ? "freq.h" : "", /\bDT_SIZE_/.test(text) ? "mem.h" : ""].filter(Boolean);
    if (bus) out.push(`On ${board}: the ${wire!.toUpperCase()} bus ${bus.label}${bus.label === bus.node ? "" : ` (${bus.node})`}${bus.pins.length ? `, pins ${bus.pins.join(", ")}` : ""}${bus.cs && wire === "spi" ? `, chip select ${bus.cs}` : ""}. Tell the person to wire the part to these pins, with its supply as its data sheet says and ground. If theirs is wired elsewhere, change the bus.`);
    else if (dts && wire) out.push(`${board}: its own file gives no ${wire.toUpperCase()} bus pins. The overlay must also give one its pins (pinctrl-0 and pinctrl-names, as another board with this chip does: see ${path.relative(base, target!.dir)}); ask the person which pins they use.`);
    out.push(`OVERLAY ${board ? overlayFile(board) : "boards/<board>.overlay"}:\n${heads.map((h) => `#include <${h}>\n`).join("")}${laidOut(text)}`);
    if (pins.length) out.push(`PIN stands for a pin the person must name (${[...new Set(pins)].join(", ")}), and &${controller} for the port it is on: ask them, never pick one.`);
  }
  const conf = [...new Set([use ? `CONFIG_${use.conf}=y` : "", ...inside.map((b) => (GROUP_USE[b.group] ? `CONFIG_${GROUP_USE[b.group]!.conf}=y` : "")), d.group === "mfd" ? "CONFIG_MFD=y" : "", wire ? `CONFIG_${wire.toUpperCase()}=y` : "", pins.length ? "CONFIG_GPIO=y" : "", can("w1") ? "CONFIG_W1=y" : "", can("uart") ? "CONFIG_SERIAL=y" : ""].filter(Boolean))];
  out.push(`prj.conf: ${conf.join(", ") || "the option of its kind"}.${facts.setting ? ` Its driver (CONFIG_${facts.setting}) turns on by itself with the node.` : ""}${facts.modules.length ? ` It is built from a library outside Zephyr (${facts.modules.map((m) => m.toLowerCase()).join(", ")}), which Deployable fetches when a build needs it.` : ""}`);
  if (names.some((n) => PRETEND.some(([, x]) => x === n.alias))) out.push(`The aliases are the names the simulated board gives its pretend sensors, so the same code (DEVICE_DT_GET(DT_ALIAS(${names[0]!.alias}))) runs simulated and on the board.`);
  else if (!["gpio", "pwm", "led"].includes(d.group)) out.push("The simulated board has no such part: code that uses it does not run there. Keep that code in a file of its own, built only where the devicetree has the part, so that the rest is still checked.");
  const optional = [...new Set(Object.values(d.on).flat().filter((p) => !p.required && !/^(?:reg|ranges|status|compatible|label|interrupts?|interrupt|friendly-name|zephyr,|supply-|vin-|wakeup|power-domain|pinctrl|clock|dma|io-channel|mbox|hwlock|memory-region|#|duplex|frame-format|spi-|easydma)/.test(p.name)).map((p) => p.name))];
  if (optional.length) out.push(`It can also be given: ${optional.slice(0, 14).join(", ")}${optional.length > 14 ? ", …" : ""}.`);
  const kindOf = d.group === "sensor" ? "sensor" : `drivers/${d.group}`;
  const sample = [`samples/${kindOf}/${squash(part)}`, ...nodes.filter((n) => n.file.startsWith("samples")).map((n) => n.file.replace(/\/(?:boards\/)?[^/]*$/, "")), `samples/drivers/${d.group}`].find((x) => existsSync(path.join(base, x, "src")));
  const shields = [...new Set(nodes.filter((n) => n.file.startsWith("boards/shields")).map((n) => n.file.split("/")[2]!))];
  out.push(`More, in ${base}: ${[`dts/bindings/${d.group} (what each property means)`, sample ? `${sample} (a sample)` : "", model ? `${model.file} (a node for it)` : "", shields.length > 1 ? `boards/shields/{${shields.slice(0, 5).join(",")}} (modules that carry it)` : ""].filter(Boolean).join("; ")}.`);
  return out.join("\n");
}

/**
 * The libraries outside Zephyr a failed build went without, as Zephyr's settings name them: those its settings report
 * as unmet, and those the driver of a device in the devicetree is built from. A driver that cannot be built is left
 * out without a word, and the link then fails on the device alone (__device_dts_ord_…).
 */
export function librariesLacking(base: string, output: string, buildDir: string): string[] {
  const out = new Set([...output.matchAll(/\bZEPHYR_(\w+?)_MODULE \(=n\)/g)].map((m) => m[1]!));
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
