// One page that puts the firmware on the person's board, whichever board it is. The firmware is in the page. Chrome and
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

/** Arduino's own drivers for its boards' loading mode: files of the release of their core named here, by their SHA-256. All they do is let Windows' own WinUSB driver take the board. */
const ARDUINO_DRIVERS = "https://raw.githubusercontent.com/arduino/ArduinoCore-mbed/4.4.1/drivers";
export const WINDOWS_DRIVERS: Record<number, { file: string; inf: string; cat: string; pack: string }> = {
  0x0366: { file: "giga", inf: "eb218f0a2902b802efef88c597613db631de0e0549e6c1376dec746c5cbff69e", cat: "980052e34d097ee80a1b1bdecfaafc4f50e265929b39990b32985bfc19ca605b", pack: "Arduino Mbed OS Giga Boards" },
  0x035b: { file: "portentah7", inf: "7dc5b3e2a4f003eea1c09a32fe11fca4c96d522f5acbb197568841358450b79f", cat: "38783ddc720a3db28ff8afb18a43614f74b65778702ac097be891f3e036b0c78", pack: "Arduino Mbed OS Portenta Boards" },
  0x035f: { file: "niclavision", inf: "76f78c292e4af3f5c82ddc0c5f97ddaebd9413f5e2e5948daf1a654986e4c50f", cat: "c958ed855b96fb5b532bd7ffd4a1301f1280a54a2d4f8975eca55be259244972", pack: "Arduino Mbed OS Nicla Boards" },
};

/** The small Windows script that installs one of them: it fetches Arduino's two files, checks that they are those files, and hands them to Windows. */
export function driverScript(product: number): string | undefined {
  const d = WINDOWS_DRIVERS[product];
  if (!d) return undefined;
  const get = (ext: "inf" | "cat") => [`curl.exe -fsSL --retry 6 --retry-delay 2 -o "%D%\\${d.file}.${ext}" ${ARDUINO_DRIVERS}/${d.file}.${ext} || goto offline`, `certutil -hashfile "%D%\\${d.file}.${ext}" SHA256 | findstr /i ${d[ext]} >nul || goto changed`];
  return ["@echo off", "rem Installs Arduino's own signed driver for this board's loading mode, from Arduino's files on GitHub. Written by Deployable.", "title Driver for your board",
    "net session >nul 2>&1", "if errorlevel 1 (", `  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"`, "  exit /b", ")",
    `set "D=%TEMP%\\deployable-driver-%RANDOM%%RANDOM%"`, `mkdir "%D%" || goto failed`, "echo Fetching Arduino's driver...", ...get("inf"), ...get("cat"),
    "echo Installing it. If Windows asks about Arduino SA, choose Install.", `pnputil.exe /add-driver "%D%\\${d.file}.inf" /install`, "if %errorlevel% equ 0 goto done", "if %errorlevel% equ 259 goto done", "if %errorlevel% equ 3010 goto done", "goto failed",
    ":done", "echo.", "echo Done. Go back to the page: it carries on by itself.", "goto end", ":offline", "echo The driver could not be downloaded. Check the internet connection, then run this again.", "set F=1", "goto end", ":changed", "echo The downloaded file is not the one expected. Nothing was installed.", "set F=1", "goto end", ":failed", "echo Windows did not install it. The message above says why.", "set F=1",
    ":end", `if not "%1"=="/quiet" pause`, "if defined F exit /b 1", "exit /b 0", ""].join("\r\n");
}

/** Where Windows gets the driver a board's loading mode needs, for a person to do by hand. */
function windowsDriver(t: DfuTarget): string[] {
  const d = t.vendor === 0x2341 ? WINDOWS_DRIVERS[t.product] : undefined;
  if (d) return ["Press Get the driver and open the file it saves (board-driver.cmd). Windows asks whether you allow it: say yes. If it asks about Arduino SA, choose Install.", "Leave this page open and the board plugged in. Loading goes on by itself."];
  if (t.vendor === 0x2341) return ["In the Arduino IDE, install your board's package in Boards Manager, and say yes to its driver.", "Leave this page open and the board plugged in. Loading goes on by itself."];
  if (t.vendor === 0x0483) return ["Install STM32CubeProgrammer from st.com: ST's driver comes with it.", "Leave this page open and the board plugged in. Loading goes on by itself."];
  return ["Open Zadig (zadig.akeo.ie), choose the board in its list, choose WinUSB, and press Install Driver.", "Leave this page open and the board plugged in. Loading goes on by itself."];
}

const PICTURES = {
  plug: `<rect x="96" y="22" width="126" height="76" rx="8" fill="#0f6f78"/><rect x="84" y="46" width="30" height="26" rx="4" fill="#c9d3d4"/><path d="M8 59h52" stroke="#17262b" stroke-width="7" stroke-linecap="round"/><rect x="52" y="48" width="26" height="22" rx="4" fill="#17262b"/><rect x="146" y="42" width="34" height="34" rx="3" fill="#17262b"/>`,
  button: `<rect x="30" y="22" width="180" height="76" rx="8" fill="#0f6f78"/><rect x="60" y="42" width="40" height="40" rx="6" fill="#c9d3d4"/><circle cx="80" cy="62" r="11" fill="#17262b"/><path d="M58 34q22-16 44 0M52 26q28-20 56 0" fill="none" stroke="#e8a33c" stroke-width="4" stroke-linecap="round"/><circle class="fade" cx="170" cy="62" r="10" fill="#ffd27a"/>`,
  press: `<rect x="44" y="18" width="152" height="88" rx="8" fill="#17262b"/><rect x="52" y="34" width="136" height="64" rx="3" fill="#fff"/><rect x="82" y="56" width="76" height="22" rx="6" fill="#0f6f78"/><path d="M142 72l20 20" stroke="#e8a33c" stroke-width="7" stroke-linecap="round"/>`,
  save: `<rect x="44" y="18" width="152" height="88" rx="8" fill="#17262b"/><rect x="52" y="34" width="136" height="64" rx="3" fill="#fff"/><path d="M120 42v32m-13-12l13 13 13-13M100 88h40" fill="none" stroke="#0f6f78" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`,
  drive: `<rect x="22" y="40" width="58" height="42" rx="5" fill="#fff" stroke="#17262b" stroke-width="4"/><path d="M94 61h40m-13-13l14 13-14 13" fill="none" stroke="#e8a33c" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/><path d="M148 40h30l8 10h32v44h-70z" fill="#0f6f78"/>`,
  tool: `<rect x="34" y="20" width="172" height="80" rx="8" fill="#17262b"/><path d="M52 42l14 12-14 12M78 68h34" fill="none" stroke="#9fe0d0" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`,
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
    ? [plug, { picture: "save", title: "Save the file", text: "Press the button below." }, { picture: "drive", title: "Copy it onto the board's drive", text: "Boards with a built-in debugger show up as a USB drive. The board restarts by itself. No drive: see “If it does not work” below." }]
    : [{ picture: "button", title: "Hold BOOT while you plug it in", text: `The button may be called BOOTSEL. A board without one takes a quick double press of reset. A USB drive${way.name ? ` named ${way.name}` : ""} appears.` }, { picture: "save", title: "Save the file", text: "Press the button below." }, { picture: "drive", title: "Copy it onto that drive", text: "The board restarts by itself with the new program." }];
  return [plug, { picture: "save", title: "Save the file", text: "Press the button below." }, ...way.steps.map((text) => ({ picture: "tool" as const, title: "Load it", text }))];
}

/** The page: one file with the firmware in it. `command`: what does the same by hand. */
export function loaderPage(p: { name: string; board: string; file: string; image: Buffer; way: LoadWay; command?: string }): string {
  const kb = Math.max(1, Math.round(p.image.length / 1024)), { way } = p, direct = way.kind === "usb" || way.kind === "esp";
  const script = way.kind === "usb" && way.vendor === 0x2341 ? driverScript(way.product) : undefined;
  const data = { way, ...(script ? { script } : {}), n: p.image.length, file: p.file, fw: deflateSync(p.image, { level: 9 }).toString("base64") };
  const list = (steps: string[]) => `<ol class="plain">${steps.map((s) => `<li>${escHtml(s)}</li>`).join("")}</ol>`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Load ${escHtml(p.name)}</title>
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#111618);--ink:light-dark(#17262b,#e9f0f0);--mute:light-dark(#55676d,#9fb1b5);--a:light-dark(#d9efe9,#17383a);--b:light-dark(#fdeccd,#3a2f16);--c:light-dark(#dfe6fb,#222c4a);--go:light-dark(#0f6f78,#5fc4c4);--on:light-dark(#fff,#08201f);--bad:light-dark(#b3261e,#ff9a90);--ok:light-dark(#176b3a,#7ddba0)}
*{box-sizing:border-box;min-width:0}body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1040px;margin:auto;padding:clamp(20px,4vw,48px)}[hidden]{display:none!important}
h1{font-size:clamp(28px,4.4vw,44px);line-height:1.08;margin:0 0 8px;letter-spacing:-.02em;text-wrap:balance}p{margin:0}.sub{color:var(--mute);max-width:62ch}
.steps{list-style:none;margin:28px 0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:16px}
.steps li{border-radius:18px;padding:20px;display:grid;gap:8px;align-content:start}.steps li:nth-child(3n+1){background:var(--a)}.steps li:nth-child(3n+2){background:var(--b)}.steps li:nth-child(3n){background:var(--c)}
.steps svg{width:100%;height:120px}h2{font-size:20px;margin:0}.plain{margin:10px 0 0;padding-left:1.3em;display:grid;gap:6px;max-width:66ch}
button{font-family:inherit;font-size:18px;line-height:1;font-weight:700;border:0;border-radius:12px;background:var(--go);color:var(--on);padding:18px 30px;min-height:56px;cursor:pointer}button:disabled{opacity:.55;cursor:default}
button.low{background:none;color:var(--ink);border:2px solid var(--mute);font-size:15px;min-height:44px;padding:12px 18px;margin-top:12px}
:focus-visible{outline:3px solid var(--go);outline-offset:3px}
.bar{height:12px;border-radius:6px;background:var(--a);overflow:hidden;margin:18px 0 8px;max-width:560px}.bar i{display:block;height:100%;width:0;background:var(--go)}
#say{min-height:3em;margin-top:12px;max-width:62ch;font-weight:600}.bad{color:var(--bad)}.ok{color:var(--ok)}
.quiet{color:var(--mute);font-size:15px;margin-top:10px}
#driver{background:var(--b);border-radius:18px;padding:20px 24px;margin:0 0 24px}
details{margin-top:24px;color:var(--mute);font-size:15px}summary{cursor:pointer;color:var(--ink)}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.5 ui-monospace,Menlo,Consolas,monospace}
@media(prefers-reduced-motion:no-preference){.fade{animation:f 1.6s ease-in-out infinite}@keyframes f{50%{opacity:.15}}}
</style></head><body><main>
<h1>Put ${escHtml(p.name)} on your board</h1>
<p class="sub">For ${escHtml(p.board)}. The firmware (${kb} KB) is inside this page${direct ? " and goes straight from this computer to the board" : ""}. It replaces the program that is on the board now.</p>
<ol class="steps">${loadSteps(way).map((s) => `
<li><svg viewBox="0 0 240 120" aria-hidden="true">${PICTURES[s.picture]}</svg><h2>${escHtml(s.title)}</h2><p>${escHtml(s.text)}</p></li>`).join("")}
</ol>
${way.kind === "usb" ? `<section id="driver" hidden><h2>Windows needs one small thing, once</h2><p>It sees the board, but has no driver yet to talk to it. The board and the firmware are fine.</p>${list(windowsDriver(way))}${script ? `<button class="low" id="get" type="button">Get the driver</button><p class="quiet">Arduino's own signed driver, from Arduino. If you have the Arduino IDE, installing “${escHtml(WINDOWS_DRIVERS[way.product]!.pack)}” in Boards Manager does the same.</p>` : ""}</section>` : ""}
<button id="go" type="button">${direct ? "Load the board" : "Save the firmware file"}</button>
${direct ? `<div class="bar" role="progressbar" aria-label="Progress" aria-valuemin="0" aria-valuemax="100"><i></i></div>` : ""}
<p id="say" role="status"></p>
<details id="more"><summary>If it does not work, or you prefer a command</summary>
${way.kind === "usb" ? `<p>The board is not in the list: do step 2 again, and look for the light. On Linux, allow access to the device with a udev rule. The bootloader is never written over, so step 2 always brings it back.</p>` : way.kind === "esp" ? `<p>No port in the list: try another cable, then the driver for the board's USB chip (CP210x or CH340; the maker's page names it). The chip's own loader cannot be written over, so holding BOOT always brings it back.</p>` : ""}
${p.command ? `<pre>${escHtml(p.command)}</pre>` : ""}${direct ? `<button class="low" id="save" type="button">Save the firmware file</button> <button class="low" id="copy" type="button">Copy the details for Claude</button><pre id="log"></pre>` : ""}</details>
</main>${way.kind === "esp" ? `<script>class LoadError extends Error {}globalThis.LoadError=LoadError;</script><script>${inflateSync(Buffer.from(ESP_JS, "base64")).toString("utf8").replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--")}</script>` : ""}<script>{
const D=${JSON.stringify(data).replace(/</g, "\\u003c")};
${way.kind === "usb" ? LOADER_JS : ""}
const $=(i)=>document.getElementById(i),go=$("go"),say=$("say"),bar=document.querySelector(".bar"),tell=(t,c)=>{say.textContent=t;say.className=c||""};
const record=[],log=(t)=>{t=String(t).trim();if(t){record.push((performance.now()/1000).toFixed(1)+" s  "+t);if(record.length>300)record.shift();if($("log"))$("log").textContent=record.join("\\n")}};
const share={connect:[0,0,"Looking for the board"],erase:[0,.25,"Making room"],write:[D.way.kind==="esp"?.02:.25,D.way.kind==="esp"?.98:.8,"Sending the firmware"],check:[.8,.99,"Reading it back to compare"],start:[1,1,"Starting it"]};
const step=(k,f)=>{const[a,b,t]=share[k],n=Math.round(100*(a+(b-a)*f));bar.firstElementChild.style.width=n+"%";bar.setAttribute("aria-valuenow",n);tell(t+(n?" ("+n+" %)":"")+". Leave the cable in.")};
const unpack=async()=>{const packed=Uint8Array.from(atob(D.fw),(c)=>c.charCodeAt(0)),image=new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());if(image.length!==D.n)throw Object.assign(new Error("This file is damaged. Ask for it again. Nothing was written."),{plain:true});return image};
const hand=(what,name)=>{const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([what]));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000)};
const save=async()=>hand(await unpack(),D.file);
const windows=/Windows/.test(navigator.userAgent);
if(!${direct}){go.addEventListener("click",async()=>{await save();tell("Saved as "+D.file+", with your downloads. Now the last step.","ok")})}
else{
$("save").addEventListener("click",save);
$("copy").addEventListener("click",async()=>{const t="Loading "+D.file+" ("+D.n+" bytes) by "+D.way.kind+"\\n"+navigator.userAgent+"\\n"+say.textContent+"\\n"+record.join("\\n");try{await navigator.clipboard.writeText(t);$("copy").textContent="Copied"}catch{const r=document.createRange();r.selectNodeContents($("log"));getSelection().removeAllRanges();getSelection().addRange(r)}});
const usb=D.way.kind==="usb",reach=usb?navigator.usb:navigator.serial;
if(!reach){go.disabled=true;tell("This browser cannot reach the board. Open this file in Chrome or Edge on a computer.","bad")}
if($("get"))$("get").addEventListener("click",()=>hand(D.script,"board-driver.cmd"));
const waiting=()=>{if(windows){$("driver").hidden=false;$("driver").scrollIntoView({block:"nearest",behavior:"smooth"});tell("Waiting for Windows to open the board. Do the two steps in the box above; nothing here needs pressing again.")}else tell("The board has not answered yet. If this stays, unplug it, plug it in, and do step 2 again.")};
go.addEventListener("click",async()=>{
 let dev;try{dev=usb?await reach.requestDevice({filters:[{vendorId:D.way.vendor,productId:D.way.product}]}):await reach.requestPort()}catch(e){tell(e.name==="NotFoundError"?(usb?"No board was chosen. If the list was empty, do step 2 again and look for the light.":"No port was chosen. If the list was empty, try another USB cable."):"The browser did not allow it: "+e.message,"bad");return}
 go.disabled=true;tell("Looking for the board…");bar.firstElementChild.style.width="0";record.length=0;
 try{
  const image=await unpack();
  const r=usb?await loadBoard(dev,image,D.way.start,(k,f)=>{if($("driver"))$("driver").hidden=true;step(k,f)},log,waiting):await loadEsp(dev,image,D.way,step,log);
  tell("Done. The program is on your board"+(r.checked?", checked against what was sent":"")+". If it does not start by itself, press reset once.","ok");
 }catch(e){
  log("stopped: "+(e.stack||e));
  if(e.driver&&windows){waiting();tell("Windows has no driver for this board's loading mode yet. The board and the firmware are fine. Do the first step in the box above, then press Load.","bad")}
  else tell(e.plain||e instanceof LoadError?e.message+(e.driver?" Unplug it, plug it in, do step 2 again, and close any other program that uses the board.":""):"The connection to the board was lost ("+e.message+"). "+(usb?"Do step 2 again, then press Load.":"Plug it in again, then press Load."),"bad");
  $("more").open=true}
 go.disabled=false;
});}
}</script></body></html>`;
}
