// The part of the page that puts the firmware on the person's board, whichever board it is. The firmware is in the page. Chrome and
// Edge can load two kinds of board themselves: over USB DFU (WebUSB; STM32 and Arduino's STM32 boards) and over a serial
// port (Web Serial; every ESP32). For a board that shows up as a USB drive the page saves the file to copy onto it, and
// for one that needs a tool of its own it says which.
import { deflateSync, inflateSync } from "node:zlib";
import { ESP_JS } from "./espjs.js";

/** What the page needs to load a board through a DfuSe bootloader (ST's extension of USB DFU, which Arduino's STM32 boards use too). */
export interface DfuTarget { vendor: number; product: number; start: number }

/** What the page needs to load an ESP32: the chip the image is for, and where and how it goes into its flash. */
export interface EspTarget { chip: string; at: number; baud: number; mode: string; freq: string; size: string }

/** How a board is loaded. `drive`: it shows up as a USB drive, its bootloader's (`name`, where known) or its debugger's (`probe`). `tool`: with a program of the maker's, by `steps`. */
export type LoadWay =
  | ({ kind: "usb" } & DfuTarget)
  | ({ kind: "esp" } & EspTarget)
  | { kind: "drive"; name?: string; probe?: boolean }
  | { kind: "tool"; steps: string[] };

/** The chips' numbers in the header of an ESP32 image, and the names esptool gives them. */
const ESP_CHIPS: Record<number, string> = { 0: "ESP32", 2: "ESP32-S2", 5: "ESP32-C3", 9: "ESP32-S3", 12: "ESP32-C2", 13: "ESP32-C6", 16: "ESP32-H2", 18: "ESP32-P4", 20: "ESP32-C61", 23: "ESP32-C5" };

/** The chip an image was built for, as its own header says. An image of the whole flash holds the header where that chip starts: at 0, 0x1000 or 0x2000. */
export function espChip(image: Uint8Array): string | undefined {
  for (const at of [0, 0x1000, 0x2000]) if (image[at] === 0xe9 && image.length > at + 24) return ESP_CHIPS[image[at + 12]! | (image[at + 13]! << 8)];
  return undefined;
}

/** The target of a Zephyr build for an ESP32: its image, and the settings Zephyr itself would give esptool (runners.yaml). */
export function espTarget(args: string[] | undefined, image: Uint8Array): EspTarget | undefined {
  const arg = (name: string) => args?.map((a) => new RegExp(`^--esp-${name}=([\\w.]+)$`).exec(a)?.[1]).findLast(Boolean);
  const chip = espChip(image), at = arg("app-address");
  if (!chip || at === undefined || !/^(?:0x[0-9a-f]+|\d+)$/i.test(at)) return undefined;
  // The page loads one file: an image that is no start of the flash needs the parts before it too.
  if (Number(at) > 0x2000) return undefined;
  return { chip, at: Number(at), baud: Math.min(Number(arg("baud-rate") ?? 460800) || 460800, 460800), mode: arg("flash-mode") ?? "keep", freq: arg("flash-freq") ?? "keep", size: arg("flash-size") ?? "keep" };
}

const escHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The build's dfu-util settings as a target, where they are for a DfuSe bootloader and the image's address is known. */
export function dfuTarget(args: string[] | undefined, start: number | undefined): DfuTarget | undefined {
  if (!args?.includes("--dfuse") || start === undefined) return undefined;
  const id = args.map((a) => /^--pid=([0-9a-f]{4}):([0-9a-f]{4})$/i.exec(a)).find(Boolean);
  return id ? { vendor: parseInt(id[1]!, 16), product: parseInt(id[2]!, 16), start } : undefined;
}

/**
 * The loading itself, as the page runs it: `loadBoard(device, image, start, say)`, where device is a WebUSB device.
 * It asks the bootloader for its memory map and writes nothing unless every sector the image needs may be erased and
 * written: a part the bootloader protects (itself) is refused before the first erase. What was written is read back
 * and compared where the bootloader lets it be read. Requests and states are those of USB DFU 1.1 and ST's AN3156.
 */
export const LOADER_JS = String.raw`
const DFU = { DNLOAD: 1, UPLOAD: 2, GETSTATUS: 3, CLRSTATUS: 4, ABORT: 6, IDLE: 2, BUSY: 4, DNIDLE: 5, UPIDLE: 9, ERROR: 10 };
const REASONS = { 1: "this file is not for this board", 3: "it could not write its memory", 4: "it could not erase its memory", 5: "its memory was not empty after erasing", 7: "what it wrote does not match", 8: "an address outside its memory", 14: "an unknown error" };
const hex = (n) => "0x" + n.toString(16).padStart(8, "0");
class LoadError extends Error {}
/* "@Internal Flash /0x08000000/02*128Ka,14*128Kg": each stretch of memory, and whether it may be read, erased, written. */
function memoryMap(name) {
  const out = [];
  if (!name || name[0] !== "@") return out;
  for (const part of name.matchAll(/\/\s*(0x[0-9a-f]{1,8})\s*\/((?:\s*\d+\s*\*\s*\d+\s?[ BKM]\s*[a-g]\s*,?)+)/gi)) {
    let at = parseInt(part[1], 16);
    for (const s of part[2].matchAll(/(\d+)\s*\*\s*(\d+)\s?([ BKM])\s*([a-g])/gi)) {
      const size = +s[2] * { K: 1024, M: 1048576 }[s[3].toUpperCase()] || +s[2], may = s[4].toLowerCase().charCodeAt(0) - 96;
      out.push({ from: at, to: at + size * +s[1], size, read: !!(may & 1), erase: !!(may & 2), write: !!(may & 4) });
      at += size * +s[1];
    }
  }
  return out;
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
/* Waits for a step of the board's, but not for ever. */
const within = (ms, step, late) => { let t; return Promise.race([step, new Promise((_, no) => { t = setTimeout(() => no(late()), ms); })]).finally(() => clearTimeout(t)); };
/*
 * Chrome on Windows lists a device whose driver is missing, pairs with it, and then waits for the driver without a word.
 * It goes on by itself once the driver is there: so does this. Meanwhile the page tells the person.
 */
const noAnswer = () => Object.assign(new LoadError("The board is connected, but it does not answer."), { driver: true });
const patiently = (step, patience, waiting) => { const t = setTimeout(waiting, patience); return within(20 * 60000, step, noAnswer).finally(() => clearTimeout(t)); };
const slow = () => new LoadError("The board stopped answering. Do step 2 again, then press Load.");
async function loadBoard(dev, image, start, say, log = () => {}, waiting = () => {}, patience = 4000) {
  await dev.open();
  try {
    if (!dev.configuration) await dev.selectConfiguration(1);
    log("opened " + (dev.productName || "") + " " + (dev.manufacturerName || "") + ", version " + dev.deviceVersionMajor + "." + dev.deviceVersionMinor);
    const dfu = dev.configuration.interfaces.find((f) => f.alternates.some((a) => a.interfaceClass === 0xfe && a.interfaceSubclass === 1));
    for (const f of dev.configuration.interfaces) log("interface " + f.interfaceNumber + ": " + f.alternates.map((a) => "class " + a.interfaceClass + " " + (a.interfaceName || "")).join(" | "));
    if (!dfu) throw new LoadError("The board answered, but it is not in its loading mode. Do step 2 again, then press Load.");
    try { await patiently(dev.claimInterface(dfu.interfaceNumber), patience, () => { log("no answer yet: waiting for this computer to open the board"); waiting(); }); }
    catch (e) { log("claim: " + e.message); if (/disconnected/.test(e.message)) throw e; throw e instanceof LoadError ? e : Object.assign(new LoadError("This computer would not open the board for the browser."), { driver: true }); }
    log("claimed interface " + dfu.interfaceNumber);
    /* The configuration as the device sends it: which text names each part of its memory, and how much it takes at a time. */
    const ask = async (value, index, length) => { const r = await within(8000, dev.controlTransferIn({ requestType: "standard", recipient: "device", request: 6, value, index }, length), noAnswer).catch((e) => { if (e instanceof LoadError) throw e; log("descriptor " + value.toString(16) + ": " + e.message); return {}; }); return r.status === "ok" && r.data ? new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength) : new Uint8Array(0); };
    const head = await ask(0x200, 0, 9), whole = head.length >= 4 ? await ask(0x200, 0, head[2] | (head[3] << 8)) : head;
    const text = {};
    let size = 0, cur;
    for (let i = 0; i + 1 < whole.length && whole[i] > 0; i += whole[i]) {
      if (whole[i + 1] === 4) { cur = whole[i + 5] === 0xfe && whole[i + 6] === 1; if (cur) text[whole[i + 2] + "." + whole[i + 3]] = whole[i + 8]; }
      if (whole[i + 1] === 0x21 && whole[i] >= 7) size = whole[i + 5] | (whole[i + 6] << 8);
    }
    let found;
    for (const face of [dfu]) for (const alt of face.alternates) {
      if (alt.interfaceClass !== 0xfe || alt.interfaceSubclass !== 1 || found) continue;
      let name = alt.interfaceName;
      if (!name) { const b = await ask(0x300 | (text[face.interfaceNumber + "." + alt.alternateSetting] || 0), 0x409, 255); name = String.fromCharCode(...Array.from({ length: Math.max(0, (b.length - 2) >> 1) }, (_, k) => b[2 + 2 * k] | (b[3 + 2 * k] << 8))); }
      const map = memoryMap(name);
      if (map.some((m) => m.from <= start && start < m.to)) found = { face: face.interfaceNumber, alt: alt.alternateSetting, map };
    }
    if (!found) throw new LoadError("The board answered, but it is not in the bootloader this file is for. Double-tap its reset button and try again.");
    const { face, map } = found;
    log("memory " + found.alt + ": " + map.map((m) => hex(m.from) + "-" + hex(m.to) + (m.write ? " writable" : "")).join(", ") + "; " + size + " bytes a step");
    await within(8000, dev.selectAlternateInterface(face, found.alt), slow);
    const step = Math.min(size || 1024, 4096);
    /* Reading back counts in the device's own step: only where that is the one used here. */
    const countable = size === step;
    const out = async (request, value, data) => { const r = await within(30000, dev.controlTransferOut({ requestType: "class", recipient: "interface", request, value, index: face }, data), slow); if (r.status !== "ok") throw new LoadError("The board refused a step (" + r.status + ")."); };
    const inn = async (request, value, length) => { const r = await within(30000, dev.controlTransferIn({ requestType: "class", recipient: "interface", request, value, index: face }, length), slow); if (r.status !== "ok") throw new LoadError("The board did not answer (" + r.status + ")."); return new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength); };
    const status = async () => { const b = await inn(DFU.GETSTATUS, 0, 6); return { status: b[0], wait: b[1] | (b[2] << 8) | (b[3] << 16), state: b[4] }; };
    const idle = async () => {
      for (let i = 0; i < 6; i++) { const s = await status(); if (s.state === DFU.IDLE) return; await out(s.state === DFU.ERROR ? DFU.CLRSTATUS : DFU.ABORT, 0); }
      throw new LoadError("The board's bootloader did not get ready. Double-tap reset and try again.");
    };
    const send = async (block, data, what) => {
      await out(DFU.DNLOAD, block, data);
      for (const began = Date.now(); Date.now() - began < 60000;) {
        const s = await status();
        if (s.status) throw new LoadError("The board stopped while " + what + ": " + (REASONS[s.status] || "error " + s.status) + ".");
        if (s.state === DFU.DNIDLE) return;
        await pause(Math.min(s.wait, 5000));
      }
      throw new LoadError("The board took too long while " + what + ".");
    };
    const command = (code, at, what) => send(0, Uint8Array.of(code, at & 255, (at >>> 8) & 255, (at >>> 16) & 255, at >>> 24), what);
    /* Every sector the image lies in, looked at before anything is erased. */
    const sectors = [], end = start + image.length;
    for (let at = start; at < end;) {
      const m = map.find((x) => x.from <= at && at < x.to);
      if (!m) throw new LoadError("This firmware does not fit in the board's memory. Nothing was written.");
      if (!m.erase || !m.write) throw new LoadError("This firmware would write over a part the board protects (" + hex(at) + "). Nothing was written.");
      const from = m.from + Math.floor((at - m.from) / m.size) * m.size;
      if (at === start && from !== start) throw new LoadError("This firmware does not begin at the start of a block of memory (" + hex(start) + "). Nothing was written.");
      sectors.push(from);
      at = from + m.size;
    }
    await idle();
    log("ready; " + sectors.length + " blocks to erase");
    for (const [i, at] of sectors.entries()) { say("erase", i / sectors.length); await command(0x41, at, "erasing"); log("erased " + hex(at)); }
    for (let at = 0; at < image.length; at += step) {
      say("write", at / image.length);
      await command(0x21, start + at, "writing");
      await send(2, image.slice(at, at + step), "writing");
    }
    let checked = countable && map.every((m) => m.to <= start || m.from >= end || m.read);
    if (checked) {
      try {
        await out(DFU.ABORT, 0); await idle();
        await command(0x21, start, "reading back");
        await out(DFU.ABORT, 0); await idle();
        for (let at = 0, block = 2; at < image.length; at += step, block++) {
          say("check", at / image.length);
          const want = Math.min(step, image.length - at), got = await inn(DFU.UPLOAD, block, step);
          if (got.length < want) throw 0;
          for (let i = 0; i < want; i++) if (got[i] !== image[at + i]) throw new LoadError("The board holds something other than what was sent (at " + hex(start + at + i) + "). Load it again.");
        }
      } catch (e) { if (e instanceof LoadError) throw e; checked = false; }
      await idle();
    } else { await out(DFU.ABORT, 0); await idle(); }
    /* Start the program. The board leaves the USB bus as it does, so that an error from here on is no fault. */
    say("start", 1);
    await command(0x21, start, "starting");
    try { await out(DFU.DNLOAD, 2); await status(); } catch { /* it has gone: it is running */ }
    return { checked };
  } finally { dev.close().catch(() => {}); }
}
`;

/** Arduino's packages that bring a driver for a board's loading mode, by USB product. */
const ARDUINO_PACKS: Record<number, string> = { 0x0366: "Arduino Mbed OS Giga Boards", 0x035b: "Arduino Mbed OS Portenta Boards", 0x035f: "Arduino Mbed OS Nicla Boards" };

/**
 * The driver that is part of Windows, chosen by hand: nothing to download or run. "ADB Device" and "WinUsb Device" are
 * one driver under two names (winusb.inf), but only the first gives the board the interface id by which Chrome finds
 * one part of a device that has several, as Arduino's bootloaders do. scripts/windows-driver.ps1 checks this.
 */
export const WINDOWS_STEPS = [
  "Right-click the Start button and open Device Manager.",
  "Under Other devices, right-click the entry with a yellow mark that is your board, and choose Update driver. Its name can be the board's, or start with @Internal Flash.",
  "Choose Browse my computer for drivers, then Let me pick from a list of available drivers on my computer.",
  "Choose Universal Serial Bus devices (not controllers), then Next. Not in the list? Choose Show All Devices.",
  "Choose WinUsb Device on the left if you are asked for a maker, then ADB Device. Press Next, and Yes.",
];

/** The other way: the board maker's own program, which brings its driver with it. */
function makersDriver(t: DfuTarget): string {
  if (t.vendor === 0x2341) return `Have the Arduino IDE? In Boards Manager, install ${ARDUINO_PACKS[t.product] ? `“${ARDUINO_PACKS[t.product]}”` : "your board's package"} and say yes to its driver. That does the same.`;
  if (t.vendor === 0x0483) return "Have STM32CubeProgrammer? ST's driver comes with it, and does the same.";
  return "";
}

const PICK = `<svg class="pick" viewBox="0 0 360 132" role="img" aria-label="In the list of models, ADB Device is chosen, not WinUsb Device"><rect x="1" y="1" width="358" height="130" rx="8" fill="#fff" stroke="#17262b" stroke-width="2"/><path d="M1 28h358" stroke="#17262b" stroke-width="2"/><g font-family="Segoe UI,system-ui,sans-serif" font-size="14" fill="#17262b"><text x="14" y="20" font-weight="700">Model</text><rect x="8" y="36" width="344" height="28" rx="4" fill="#1d4ed8"/><text x="18" y="55" fill="#fff">ADB Device</text><path d="M326 50l6 6 10-12" fill="none" stroke="#fff" stroke-width="3"/><text x="18" y="86">Billboard Device</text><text x="18" y="114">WinUsb Device</text></g></svg>`;

const PICTURES = {
  plug: `<rect x="96" y="22" width="126" height="76" rx="8" fill="#2350b8"/><rect x="84" y="46" width="30" height="26" rx="4" fill="#cdd8f2"/><path d="M8 59h52" stroke="#14203a" stroke-width="7" stroke-linecap="round"/><rect x="52" y="48" width="26" height="22" rx="4" fill="#14203a"/><rect x="146" y="42" width="34" height="34" rx="3" fill="#14203a"/>`,
  button: `<rect x="30" y="22" width="180" height="76" rx="8" fill="#2350b8"/><rect x="60" y="42" width="40" height="40" rx="6" fill="#cdd8f2"/><circle cx="80" cy="62" r="11" fill="#14203a"/><path d="M58 34q22-16 44 0M52 26q28-20 56 0" fill="none" stroke="#f3b128" stroke-width="4" stroke-linecap="round"/><circle class="fade" cx="170" cy="62" r="10" fill="#ffd27a"/>`,
  press: `<rect x="44" y="18" width="152" height="88" rx="8" fill="#14203a"/><rect x="52" y="34" width="136" height="64" rx="3" fill="#fff"/><rect x="82" y="56" width="76" height="22" rx="6" fill="#2350b8"/><path d="M142 72l20 20" stroke="#f3b128" stroke-width="7" stroke-linecap="round"/>`,
  save: `<rect x="44" y="18" width="152" height="88" rx="8" fill="#14203a"/><rect x="52" y="34" width="136" height="64" rx="3" fill="#fff"/><path d="M120 42v32m-13-12l13 13 13-13M100 88h40" fill="none" stroke="#2350b8" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`,
  drive: `<rect x="22" y="40" width="58" height="42" rx="5" fill="#fff" stroke="#14203a" stroke-width="4"/><path d="M94 61h40m-13-13l14 13-14 13" fill="none" stroke="#f3b128" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/><path d="M148 40h30l8 10h32v44h-70z" fill="#2350b8"/>`,
  tool: `<rect x="34" y="20" width="172" height="80" rx="8" fill="#14203a"/><path d="M52 42l14 12-14 12M78 68h34" fill="none" stroke="#a9c1ff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`,
};

/** The steps of one way, as the page numbers them; the workbench page shows the same ones. */
export function loadSteps(way: LoadWay): { picture: keyof typeof PICTURES; title: string; text: string }[] {
  const plug = { picture: "plug" as const, title: "Plug the board in", text: "With a USB cable that carries data. Some cables only charge." };
  if (way.kind === "usb") return [plug,
    way.vendor === 0x2341
      ? { picture: "button", title: "Double-tap RST", text: "Press the board's RST button twice, quickly. A light on the board starts to fade in and out: it is waiting. Do not hold BOOT0." }
      : { picture: "button", title: "Hold BOOT0, press reset", text: "Hold the board's BOOT0 (or BOOT) button, press and let go of reset, then let go of BOOT0." },
    { picture: "press", title: "Press Load", text: "The browser lists the board. Choose it, then Connect." }];
  if (way.kind === "esp") return [plug, { picture: "press", title: "Press Load", text: "The browser lists the computer's serial ports. Choose the board's, then Connect." },
    { picture: "button", title: "Only if it does not answer", text: "Hold the board's BOOT button, tap RESET (EN), let go of BOOT, and press Load again." }];
  if (way.kind === "drive") return way.probe
    ? [plug, { picture: "save", title: "Save the file", text: "Press the button below." }, { picture: "drive", title: "Copy it onto the board's drive", text: "Boards with a built-in debugger show up as a USB drive. The board restarts by itself. No drive: see “If it does not work”." }]
    : [{ picture: "button", title: "Hold BOOT while you plug it in", text: `The button may be called BOOTSEL. A board without one takes a quick double press of reset. A USB drive${way.name ? ` named ${way.name}` : ""} appears.` }, { picture: "save", title: "Save the file", text: "Press the button below." }, { picture: "drive", title: "Copy it onto that drive", text: "The board restarts by itself with the new program." }];
  return [plug, { picture: "save", title: "Save the file", text: "Press the button below." }, ...way.steps.map((text) => ({ picture: "tool" as const, title: "Load it", text }))];
}

export type System = "windows" | "mac" | "linux";
export interface Setup { say: string; first?: { title: string; steps?: string[]; pick?: boolean; code?: string; after?: string } }
const SYSTEMS: [System, string][] = [["windows", "Windows"], ["mac", "Mac"], ["linux", "Linux"]];
const hex4 = (n: number) => n.toString(16).padStart(4, "0");

/** What each kind of computer needs before it can load this board: nothing, or one thing the first time. */
export function setupFor(way: LoadWay): Record<System, Setup> {
  if (way.kind === "usb") return {
    windows: { say: "Use Chrome or Edge. The first time, Windows needs one setting, once. There is nothing to download.", first: { title: "First time on this Windows computer? One setting, once", steps: WINDOWS_STEPS, pick: true, after: `The name is odd, but it is Microsoft's own USB driver. Windows asks for an administrator: on a work computer, ask whoever looks after it.${makersDriver(way) ? ` ${makersDriver(way)}` : ""}` } },
    mac: { say: "Use Chrome or Edge. Nothing to install." },
    linux: { say: "Use Chrome or Edge. The first time, Linux has to be told that you may use the board.", first: { title: "First time on this Linux computer? One command, once", code: `echo 'SUBSYSTEM=="usb", ATTR{idVendor}=="${hex4(way.vendor)}", TAG+="uaccess"' | sudo tee /etc/udev/rules.d/60-board.rules && sudo udevadm control --reload`, after: "Then do step 2 again, so that the board shows up anew. A browser installed as a Snap or Flatpak may not be let near USB devices at all: use one from its maker's own package." } },
  };
  if (way.kind === "esp") {
    const chip = "No port in the list? Try another cable, then the driver for the board's USB chip (CP210x or CH340: the board's maker names it).";
    return {
      windows: { say: `Use Chrome or Edge. Most boards need nothing installed. ${chip}` },
      mac: { say: `Use Chrome or Edge. Most boards need nothing installed. ${chip}` },
      linux: { say: "Use Chrome or Edge. The first time, Linux has to be told that you may use serial ports.", first: { title: "First time on this Linux computer? One command, once", code: `sudo usermod -aG dialout "$USER"`, after: "Then log out and in again. (On Arch the group is uucp.)" } },
    };
  }
  const say = way.kind === "drive" ? "Any browser will do. Nothing to install: the board is a USB drive." : "Any browser will do. The last step names the program that loads this board.";
  return { windows: { say }, mac: { say }, linux: { say } };
}

export interface Loading { name: string; board: string; way: LoadWay; command?: string; /** The page's own file, which has the firmware in it. */ one: string; image?: Buffer; file?: string }

/**
 * The section of the page that loads the board, and its script. With `image`, the page itself loads it. Without, it is
 * the copy shown inside Claude, which no browser lets near a USB port: it says which file to open instead.
 */
export function loadSection(p: Loading): { html: string; script: string } {
  const { way } = p, direct = way.kind === "usb" || way.kind === "esp", setup = setupFor(way);
  const first = (o: System, f: NonNullable<Setup["first"]>) => `<details class="first" id="ld-first-${o}"><summary>${escHtml(f.title)}</summary>${f.steps ? `<ol>${f.steps.map((s) => `<li>${escHtml(s)}</li>`).join("")}</ol>` : ""}${f.pick ? PICK : ""}${f.code ? `<pre>${escHtml(f.code)}</pre>` : ""}${f.after ? `<p class="quiet">${escHtml(f.after)}</p>` : ""}</details>`;
  const systems = `<div class="sys" role="group" aria-label="The computer the board is plugged into">${SYSTEMS.map(([o, l], i) => `<button type="button" data-sys="${o}" aria-pressed="${i === 0}">${l}</button>`).join("")}</div>${SYSTEMS.map(([o], i) => `<div data-for="${o}"${i ? " hidden" : ""}><p>${escHtml(setup[o].say)}</p>${setup[o].first ? first(o, setup[o].first!) : ""}</div>`).join("")}`;
  const steps = `<ol class="steps">${loadSteps(way).map((s) => `<li><svg viewBox="0 0 240 120" aria-hidden="true">${PICTURES[s.picture]}</svg><h3>${escHtml(s.title)}</h3><p>${escHtml(s.text)}</p></li>`).join("")}</ol>`;
  const kb = p.image ? Math.max(1, Math.round(p.image.length / 1024)) : 0;
  const act = !p.image
    ? `<p class="openfile">To load it, open <b>${escHtml(p.one)}</b>${direct ? " in Chrome or Edge" : ""} on the computer your board is plugged into. Claude sends you that file: it is this same page, with the firmware in it and a ${direct ? "Load" : "Save"} button here. <a id="ld-open" href="${escHtml(encodeURI(p.one))}" hidden>Open it now</a></p>`
    : `<button id="ld-go" class="go" type="button">${direct ? "Load the board" : "Save the firmware file"}</button>${direct ? `<div class="bar" id="ld-bar" role="progressbar" aria-label="Progress" aria-valuemin="0" aria-valuemax="100"><i></i></div>` : ""}<p id="ld-say" role="status"></p>
<details id="ld-more"><summary>If it does not work, or you prefer a command</summary>
${way.kind === "usb" ? `<p>The board is not in the list: do step 2 again, and look for the light. The bootloader is never written over, so step 2 always brings it back.</p>` : way.kind === "esp" ? `<p>The chip's own loader cannot be written over, so holding BOOT always brings it back.</p>` : ""}
${p.command ? `<pre>${escHtml(p.command)}</pre>` : ""}${direct ? `<button class="low" id="ld-save" type="button">Save the firmware file</button> <button class="low" id="ld-copy" type="button">Copy the details for Claude</button><pre id="ld-log"></pre>` : ""}</details>`;
  const html = `<section class="load" id="load"><h2>Put it on your board</h2><p class="quiet">For ${escHtml(p.board)}.${p.image ? ` The firmware (${kb} KB) is inside this page${direct ? " and goes straight from this computer to the board" : ""}. It replaces the program that is on the board now.` : ""}</p>${systems}${steps}${act}<p class="quiet">Then tell Claude what you see. Only that shows it works on the real board.</p></section>`;
  const choose = `const pick=(o)=>{for(const b of document.querySelectorAll("[data-sys]"))b.setAttribute("aria-pressed",b.dataset.sys===o);for(const d of document.querySelectorAll("[data-for]"))d.hidden=d.dataset.for!==o};
const agent=navigator.userAgent,phone=/Android|iPhone|iPad|iPod/.test(agent)||(/Macintosh/.test(agent)&&navigator.maxTouchPoints>1),framed=window.top!==window,system=/Windows/.test(agent)?"windows":/Mac OS X|Macintosh/.test(agent)?"mac":"linux";pick(system);
if(phone){const n=document.createElement("p");n.className="openfile";n.id="ld-phone";n.textContent="Loading a board from a phone or tablet comes later. Open this file on a computer, with the board plugged in. The steps below are for that computer.";document.querySelector("#load h2").after(n)}
for(const b of document.querySelectorAll("[data-sys]"))b.addEventListener("click",()=>pick(b.dataset.sys));`;
  if (!p.image) return { html, script: `<script>{${choose}if(location.protocol==="file:")document.getElementById("ld-open").hidden=false}</script>` };
  const data = { way, n: p.image.length, file: p.file, fw: deflateSync(p.image, { level: 9 }).toString("base64") };
  const script = `${way.kind === "esp" ? `<script>class LoadError extends Error {}globalThis.LoadError=LoadError;</script><script>${inflateSync(Buffer.from(ESP_JS, "base64")).toString("utf8").replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--")}</script>` : ""}<script>{
const D=${JSON.stringify(data).replace(/</g, "\\u003c")};
${way.kind === "usb" ? LOADER_JS : ""}
${choose}
const $=(i)=>document.getElementById("ld-"+i),go=$("go"),say=$("say"),bar=$("bar"),tell=(t,c)=>{say.textContent=t;say.className=c||""};
const record=[],log=(t)=>{t=String(t).trim();if(t){record.push((performance.now()/1000).toFixed(1)+" s  "+t);if(record.length>300)record.shift();if($("log"))$("log").textContent=record.join("\\n")}};
const share={connect:[0,0,"Looking for the board"],erase:[0,.25,"Making room"],write:[D.way.kind==="esp"?.02:.25,D.way.kind==="esp"?.98:.8,"Sending the firmware"],check:[.8,.99,"Reading it back to compare"],start:[1,1,"Starting it"]};
const step=(k,f)=>{const[a,b,t]=share[k],n=Math.round(100*(a+(b-a)*f));bar.firstElementChild.style.width=n+"%";bar.setAttribute("aria-valuenow",n);tell(t+(n?" ("+n+" %)":"")+". Leave the cable in.")};
const unpack=async()=>{const packed=Uint8Array.from(atob(D.fw),(c)=>c.charCodeAt(0)),image=new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());if(image.length!==D.n)throw Object.assign(new Error("This file is damaged. Ask for it again. Nothing was written."),{plain:true});return image};
const hand=(what,name)=>{const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([what]));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000)};
const save=async()=>hand(await unpack(),D.file);
if(!${direct}){go.addEventListener("click",async()=>{await save();tell("Saved as "+D.file+", with your downloads. Now the last step.","ok")})}
else{
$("save").addEventListener("click",save);
$("copy").addEventListener("click",async()=>{const t="Loading "+D.file+" ("+D.n+" bytes) by "+D.way.kind+"\\n"+agent+"\\n"+say.textContent+"\\n"+record.join("\\n");try{await navigator.clipboard.writeText(t);$("copy").textContent="Copied"}catch{const r=document.createRange();r.selectNodeContents($("log"));getSelection().removeAllRanges();getSelection().addRange(r)}});
const usb=D.way.kind==="usb",reach=usb?navigator.usb:navigator.serial;
if(phone){go.disabled=true}
else if(framed){go.disabled=true;tell("This page is shown inside another one, which cannot reach USB. Download the file and open it in Chrome or Edge.","bad")}
else if(!reach){go.disabled=true;tell("This browser cannot reach the board. Open this file in Chrome or Edge on a computer.","bad")}
/* The one thing this computer needs the first time: opened where the person is looking. */
const first=()=>{const d=$("first-"+system);if(!d)return false;pick(system);d.open=true;d.scrollIntoView({block:"nearest",behavior:"smooth"});return true};
const names={windows:"Windows",mac:"This Mac",linux:"Linux"};
const waiting=()=>tell(system==="windows"&&first()?"Waiting for Windows to open the board. Do the steps under “First time on this Windows computer”; nothing here needs pressing again.":"The board has not answered yet. If this stays, unplug it, plug it in, and do step 2 again.");
go.addEventListener("click",async()=>{
 let dev;try{dev=usb?await reach.requestDevice({filters:[{vendorId:D.way.vendor,productId:D.way.product}]}):await reach.requestPort()}catch(e){tell(e.name==="NotFoundError"?(usb?"No board was chosen. If the list was empty, do step 2 again and look for the light.":"No port was chosen. If the list was empty, try another USB cable."):"The browser did not allow it: "+e.message,"bad");return}
 go.disabled=true;tell("Looking for the board…");bar.firstElementChild.style.width="0";record.length=0;const began=performance.now();
 try{
  const image=await unpack();
  const r=usb?await loadBoard(dev,image,D.way.start,step,log,waiting):await loadEsp(dev,image,D.way,step,log);
  tell("Done in "+Math.max(1,Math.round((performance.now()-began)/1000))+" s. The program is on your board"+(r.checked?", checked against what was sent":"")+". If it does not start by itself, press reset once. Now try it: it should do what it does on this page, under “Try it”.","ok");
 }catch(e){
  log("stopped: "+(e.stack||e));
  const refused=e.driver||e.name==="SecurityError"||/access denied|failed to open/i.test(e.message);
  if(refused&&first())tell(names[system]+" would not let the browser use the board. The board and the firmware are fine. Do the steps under “First time on this "+(system==="windows"?"Windows":"Linux")+" computer”, then press Load.","bad");
  else tell(e.plain||e instanceof LoadError?e.message+(e.driver?" Unplug it, plug it in, do step 2 again, and close any other program that uses the board.":""):"The connection to the board was lost ("+e.message+"). "+(usb?"Do step 2 again, then press Load.":"Close any other program that uses the port, plug the board in again, then press Load."),"bad");
  $("more").open=true}
 go.disabled=false;
});}
}</script>`;
  return { html, script };
}

export const LOAD_CSS = `.load{margin-top:18px}.load>h2{font-size:22px;margin:0 0 2px}.load .quiet{max-width:70ch}
.sys{display:inline-flex;gap:4px;background:var(--soft);border-radius:11px;padding:4px;margin:14px 0 8px}.sys button{font:600 14px var(--sans);color:var(--mute);background:none;border:0;border-radius:8px;padding:0 16px;min-height:40px;cursor:pointer}.sys button[aria-pressed=true]{background:var(--bg);color:var(--ink);box-shadow:0 1px 3px #0003}
.first{background:light-dark(#fdeccd,#3a2f16);border-radius:14px;padding:4px 18px;margin-top:10px;max-width:760px}.first[open]{padding-bottom:16px}.first ol{margin:6px 0 0;padding-left:1.3em;display:grid;gap:6px}.first .quiet{margin-top:10px;color:inherit;opacity:.85}.load summary{cursor:pointer;font-weight:600;min-height:44px;display:flex;align-items:center;gap:9px}.load summary::before{content:"";flex:none;width:8px;height:8px;border:solid currentColor;border-width:0 2.5px 2.5px 0;transform:rotate(-45deg)}.load details[open]>summary::before{transform:rotate(45deg)}.pick{display:block;width:min(100%,360px);margin-top:14px}
.load pre{margin:8px 0;padding:12px 14px;background:var(--bg);border-radius:10px;font:13px/1.55 var(--mono);white-space:pre-wrap;overflow-wrap:anywhere}#ld-more pre{background:var(--soft)}#ld-log:empty{display:none}
.steps{list-style:none;margin:16px 0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:14px;counter-reset:n}.steps li{counter-increment:n;position:relative;border-radius:16px;padding:16px 18px;display:grid;gap:6px;align-content:start;background:light-dark(#dfe8ff,#1b2746)}.steps li:nth-child(3n+2){background:light-dark(#fdeccd,#3a2f16)}.steps li:nth-child(3n){background:light-dark(#fbe0e4,#3c2027)}.steps li::before{content:counter(n);position:absolute;top:14px;left:16px;width:28px;height:28px;border-radius:50%;display:grid;place-items:center;background:var(--ink);color:var(--bg);font:700 14px var(--sans)}.steps svg{width:100%;height:112px}
.go{font:700 18px/1 var(--sans);border:0;border-radius:12px;background:var(--acc);color:var(--bg);padding:18px 30px;min-height:56px;cursor:pointer;text-decoration:none;display:inline-block}.bar:has(i:not([style])){display:none}.go:disabled{opacity:.55;cursor:default}.low{font:600 15px var(--sans);background:none;color:var(--ink);border:2px solid var(--line);border-radius:10px;min-height:44px;padding:0 16px;margin:4px 0;cursor:pointer}.go:focus-visible,.low:focus-visible,.sys button:focus-visible,.load summary:focus-visible{outline:3px solid var(--acc);outline-offset:3px}
.bar{height:12px;border-radius:6px;background:var(--soft);overflow:hidden;margin:16px 0 8px;max-width:560px}.bar i{display:block;height:100%;width:0;background:var(--acc)}
#ld-say{min-height:1.6em;margin:10px 0;max-width:62ch;font-weight:600}#ld-say.bad{color:var(--bad)}#ld-say.ok{color:var(--ok)}
.openfile{background:light-dark(#dfe8ff,#1b2746);border-radius:14px;padding:16px 18px;margin:4px 0 12px;max-width:760px;font-size:17px}.openfile b{font:600 15px var(--mono);overflow-wrap:anywhere}.openfile a{color:var(--acc);font-weight:600}
@media(prefers-reduced-motion:no-preference){.fade{animation:f 1.6s ease-in-out infinite}@keyframes f{50%{opacity:.15}}}`;
