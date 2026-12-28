import { describe, expect, it } from "vitest";
import { ESPTOOL_JS, ESP_JS } from "./espjs.js";
import { dfuTarget, espChip, espTarget, loadSection, loadSteps, LOADER_JS, setupFor, WINDOWS_STEPS, type LoadWay } from "./loader.js";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";

type Load = (dev: unknown, image: Uint8Array, start: number, say: (k: string, f: number) => void, log?: (t: string) => void, waiting?: () => void, patience?: number) => Promise<{ checked: boolean }>;
/** The section and its script, as the page has them. */
const loaderPage = (p: { name: string; board: string; file: string; image?: Buffer; way: LoadWay; command?: string }): string => { const s = loadSection({ ...p, one: "n.html" }); return s.html + s.script; };
const { loadBoard, memoryMap } = new Function(`${LOADER_JS}; return { loadBoard, memoryMap };`)() as { loadBoard: Load; memoryMap: (s: string) => { from: number; to: number; size: number; read: boolean; erase: boolean; write: boolean }[] };

/** A board in a DfuSe bootloader, as ST's AN3156 describes it: a write sets bits to 0 only, so a sector must be erased first. */
class Board {
  mem = new Uint8Array(0x200000).fill(0x5a);
  state = 2; status = 0; ptr = 0x08000000; running?: number; erased: number[] = []; log: string[] = []; opened = false; pending?: () => void; claimed = false;
  configuration: unknown;
  constructor(readonly map: string, readonly opts: { named?: boolean; corrupt?: number; noRead?: boolean; driver?: Promise<void> } = {}) {
    this.configuration = { interfaces: [{ interfaceNumber: 0, alternates: [{ alternateSetting: 0, interfaceClass: 0xfe, interfaceSubclass: 1, interfaceName: opts.named === false ? undefined : map }] }] };
  }
  async open() { this.opened = true; }
  async close() { this.opened = false; }
  /** Chrome on Windows: the claim waits, without a word, until the interface has a driver. */
  async claimInterface() { await this.opts.driver; this.claimed = true; }
  async selectAlternateInterface() {}
  async controlTransferIn(s: { requestType: string; request: number; value: number }, length: number) {
    const reply = (b: number[] | Uint8Array) => ({ status: "ok", data: new DataView(Uint8Array.from(b).slice(0, length).buffer) });
    if (s.requestType === "standard") {
      if (s.value >> 8 === 2) return reply([9, 2, 27, 0, 1, 1, 0, 0x80, 50, 9, 4, 0, 0, 0, 0xfe, 1, 2, 4, 9, 0x21, 0x0b, 0xff, 0, 0, 4, 0x1a, 1]);
      if (s.value === 0x304) return reply([2 + 2 * this.map.length, 3, ...[...this.map].flatMap((c) => [c.charCodeAt(0), 0])]);
      return reply([]);
    }
    if (!this.claimed) throw new Error("not claimed");
    if (s.request === 3) {
      // A command is carried out when its status is asked for: busy first, then idle.
      if (this.pending) { const run = this.pending; this.pending = undefined; run(); return reply([this.status, 1, 0, 0, this.status ? 10 : 4, 0]); }
      if (this.state === 7) { this.running = this.ptr; throw new Error("The device was disconnected."); }
      return reply([this.status, 0, 0, 0, this.state, 0]);
    }
    if (s.request === 2) {
      if (this.opts.noRead) throw new Error("stall");
      if (this.state !== 2 && this.state !== 9) throw new Error("wrong state for reading");
      this.state = 9;
      const at = this.ptr + (s.value - 2) * length - 0x08000000;
      const got = this.mem.slice(at, at + length);
      if (this.opts.corrupt !== undefined && at <= this.opts.corrupt && this.opts.corrupt < at + length) got[this.opts.corrupt - at]! ^= 1;
      return reply(got);
    }
    throw new Error(`unknown request ${s.request}`);
  }
  async controlTransferOut(s: { request: number; value: number }, data?: Uint8Array) {
    if (s.request === 6) { this.state = 2; return { status: "ok" }; }
    if (s.request === 4) { this.status = 0; this.state = 2; return { status: "ok" }; }
    if (s.request !== 1) throw new Error(`unknown request ${s.request}`);
    if (this.state !== 2 && this.state !== 5) throw new Error(`wrong state ${this.state} for writing`);
    this.state = 5;
    if (!data?.length) { this.state = 7; return { status: "ok" }; }
    const d = Uint8Array.from(data);
    const addr = () => (d[1]! | (d[2]! << 8) | (d[3]! << 16) | (d[4]! << 24)) >>> 0;
    this.pending = s.value === 0
      ? d[0] === 0x21 ? () => { this.ptr = addr(); }
        : d[0] === 0x41 ? () => { const a = addr(); if (a < 0x08040000) { this.status = 4; this.state = 10; return; } this.erased.push(a); this.mem.fill(0xff, a - 0x08000000, a - 0x08000000 + 0x20000); }
        : () => { this.status = 14; }
      : () => { const at = this.ptr + (s.value - 2) * 1024 - 0x08000000; for (let i = 0; i < d.length; i++) this.mem[at + i]! &= d[i]!; };
    return { status: "ok" };
  }
}
const GIGA = "@Internal Flash   /0x08000000/2*128Ka,14*128Kg";
const image = Uint8Array.from({ length: 263_881 }, (_, i) => (i * 7 + (i >> 8)) & 255);

describe("loading a board from the browser", () => {
  it("reads the bootloader's memory map", () => {
    expect(memoryMap(GIGA)).toEqual([
      { from: 0x08000000, to: 0x08040000, size: 0x20000, read: true, erase: false, write: false },
      { from: 0x08040000, to: 0x08200000, size: 0x20000, read: true, erase: true, write: true },
    ]);
    expect(memoryMap("@Option Bytes  /0x52002000/01*128 e")[0]).toMatchObject({ size: 128, write: true, erase: false });
    expect(memoryMap("something else")).toEqual([]);
  });
  it("erases the sectors the image needs, writes it whole, reads it back and starts it", async () => {
    const b = new Board(GIGA), told: string[] = [];
    expect(await loadBoard(b, image, 0x08040000, (k) => told.push(k))).toEqual({ checked: true });
    expect(b.erased).toEqual([0x08040000, 0x08060000, 0x08080000]);
    expect(Buffer.compare(b.mem.slice(0x40000, 0x40000 + image.length), image)).toBe(0);
    expect(b.mem.slice(0, 0x40000).every((x) => x === 0x5a)).toBe(true);
    expect(b.running).toBe(0x08040000);
    expect([...new Set(told)]).toEqual(["erase", "write", "check", "start"]);
    expect(b.opened).toBe(false);
  });
  it("finds the memory map where the browser gives no name for it", async () => {
    const b = new Board(GIGA, { named: false });
    expect(await loadBoard(b, image.slice(0, 5000), 0x08040000, () => {})).toEqual({ checked: true });
  });
  it("starts from a bootloader left in an error", async () => {
    const b = new Board(GIGA); b.state = 10; b.status = 14;
    expect(await loadBoard(b, image.slice(0, 5000), 0x08040000, () => {})).toEqual({ checked: true });
  });
  it("refuses, before erasing anything, an image that would write over the bootloader or does not fit", async () => {
    for (const [at, len, why] of [[0x08000000, 1000, /protects/], [0x08020000, 0x30000, /protects/], [0x081e0000, 0x20001, /does not fit/], [0x08040400, 1000, /does not begin/]] as const) {
      const b = new Board(GIGA);
      await expect(loadBoard(b, new Uint8Array(len), at, () => {})).rejects.toThrow(why);
      expect(b.erased).toEqual([]);
      expect(b.mem.every((x) => x === 0x5a)).toBe(true);
    }
  });
  it("says so when what the board holds is not what was sent, and does not start it", async () => {
    const b = new Board(GIGA, { corrupt: 0x40000 + 3000 });
    await expect(loadBoard(b, image, 0x08040000, () => {})).rejects.toThrow(/0x08040bb8/);
    expect(b.running).toBeUndefined();
  });
  it("does not claim a comparison it could not make", async () => {
    const b = new Board(GIGA, { noRead: true });
    expect(await loadBoard(b, image.slice(0, 5000), 0x08040000, () => {})).toEqual({ checked: false });
    expect(b.running).toBe(0x08040000);
  });
  it("waits for a missing Windows driver, says so, and goes on by itself once it is there", async () => {
    let install!: () => void; let told = 0;
    const b = new Board(GIGA, { driver: new Promise<void>((r) => { install = r; }) });
    const done = loadBoard(b, image.slice(0, 5000), 0x08040000, () => {}, () => {}, () => { told++; expect(b.erased).toEqual([]); setTimeout(install, 30); }, 20);
    expect(await done).toEqual({ checked: true });
    expect(told).toBe(1);
    expect(b.running).toBe(0x08040000);
  });
  it("says nothing of a driver to a board that answers", async () => {
    let told = 0;
    await loadBoard(new Board(GIGA), image.slice(0, 5000), 0x08040000, () => {}, () => {}, () => { told++; }, 500);
    expect(told).toBe(0);
  });
  it("is offered only where the build says all it needs", () => {
    expect(dfuTarget(["--pid=2341:0366", "--alt=0", "--dfuse"], 0x08040000)).toEqual({ vendor: 0x2341, product: 0x0366, start: 0x08040000 });
    expect(dfuTarget(["--pid=2341:0366", "--alt=0"], 0x08040000)).toBeUndefined();
    expect(dfuTarget(["--pid=2341:0366", "--dfuse"], undefined)).toBeUndefined();
  });
  it("puts a project's name into the page as text", () => {
    const html = loaderPage({ name: "<img src=x>", board: "b", file: "x.bin", image: Buffer.from("abc"), way: { kind: "usb", vendor: 0x2341, product: 0x0366, start: 0 }, command: "dfu-util" });
    expect(html).not.toContain("<img src=x>");
    expect(html).toContain("Double-tap RST");
  });
});

describe("one page for every board", () => {
  const image = (chip: number, at = 0) => { const b = Buffer.alloc(at + 64); b[at] = 0xe9; b.writeUInt16LE(chip, at + 12); return b; };
  it("knows the ESP32 an image is for by the image itself, a whole-flash file included", () => {
    expect(espChip(image(0))).toBe("ESP32");
    expect(espChip(image(9))).toBe("ESP32-S3");
    expect(espChip(image(13))).toBe("ESP32-C6");
    expect(espChip(image(0, 0x1000))).toBe("ESP32");
    expect(espChip(Buffer.alloc(64))).toBeUndefined();
  });
  it("takes an ESP32's address and flash settings from the build", () => {
    expect(espTarget(["--esp-idf-path=/x", "--esp-app-address=0x1000", "--esp-flash-size=4MB", "--esp-flash-freq=40m", "--esp-flash-mode=dio"], image(0))).toEqual({ chip: "ESP32", at: 0x1000, baud: 460800, mode: "dio", freq: "40m", size: "4MB" });
    // An image that is not the start of the flash does not start alone, and one of an unknown chip is not guessed at.
    expect(espTarget(["--esp-app-address=0x20000"], image(9))).toBeUndefined();
    expect(espTarget(["--esp-app-address=0x0"], image(200))).toBeUndefined();
    expect(espTarget(undefined, image(9))).toBeUndefined();
  });
  const ways: [string, LoadWay, RegExp, RegExp][] = [
    ["an Arduino STM32 board", { kind: "usb", vendor: 0x2341, product: 0x0366, start: 0x08040000 }, /Double-tap RST/, /Arduino Mbed OS Giga Boards/],
    ["an STM32's own bootloader", { kind: "usb", vendor: 0x0483, product: 0xdf11, start: 0x08000000 }, /Hold BOOT0, press reset/, /STM32CubeProgrammer/],
    ["an ESP32", { kind: "esp", chip: "ESP32-S3", at: 0, baud: 460800, mode: "dio", freq: "80m", size: "8MB" }, /serial ports/, /loadEsp/],
    ["a board with a UF2 drive", { kind: "drive", name: "RP2350" }, /named RP2350/, /Save the firmware file/],
    ["a board with a debugger's drive", { kind: "drive", probe: true }, /Copy it onto the board&#39;s drive/, /Save the firmware file/],
    ["a board with a tool of its own", { kind: "tool", steps: ["Open it in the Teensy Loader app."] }, /Teensy Loader/, /Save the firmware file/],
  ];
  it.each(ways)("shows %s its own steps, in a script that is whole", (_, way, step, also) => {
    const html = loaderPage({ name: "n", board: "b", file: "n.bin", image: Buffer.from("abc"), way });
    expect(html).toMatch(step);
    expect(html).toMatch(also);
    expect(loadSteps(way).length).toBeGreaterThanOrEqual(3);
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
    expect(scripts.length).toBe(way.kind === "esp" ? 3 : 1);
    for (const js of scripts) expect(() => new Function(js)).not.toThrow();
  });
  it("sends Windows to its own driver, and hands out nothing to run", () => {
    const html = loaderPage({ name: "n", board: "b", file: "n.bin", image: Buffer.from("abc"), way: ways[0]![1] });
    // The entry named WinUsb Device gives the board no interface id, and Chrome then never finds it.
    expect(WINDOWS_STEPS.at(-1)).toContain("then ADB Device");
    for (const step of WINDOWS_STEPS) expect(html).toContain(step.replace(/'/g, "&#39;"));
    expect(html).not.toMatch(/\.cmd|pnputil|powershell/i);
  });
  it("gives each kind of computer its own first step, and only where there is one", () => {
    const usb = setupFor(ways[0]![1]), esp = setupFor(ways[2]![1]), drive = setupFor({ kind: "drive" });
    expect(usb.windows.first?.steps).toBe(WINDOWS_STEPS);
    expect(usb.mac.first).toBeUndefined();
    expect(usb.linux.first?.code).toContain('ATTR{idVendor}=="2341"');
    expect(esp.linux.first?.code).toContain("dialout");
    expect(esp.windows.first).toBeUndefined();
    for (const o of ["windows", "mac", "linux"] as const) expect(drive[o]).toEqual({ say: expect.stringContaining("Nothing to install") });
  });
  it("names the file to open where the page cannot reach a board itself", () => {
    const s = loadSection({ name: "n", board: "b", way: ways[0]![1], one: "my board.html" });
    expect(s.html).toContain("open <b>my board.html</b> in Chrome or Edge");
    expect(s.html).toContain('href="my%20board.html"');
    expect(s.html).not.toContain("ld-go");
    expect(s.script.length).toBeLessThan(1500);
  });
  it("carries the esptool-js of package.json", () => {
    const at = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
    expect((JSON.parse(at("../../package.json")) as { devDependencies: Record<string, string> }).devDependencies["esptool-js"]).toBe(ESPTOOL_JS);
    expect(inflateSync(Buffer.from(ESP_JS, "base64")).toString("utf8")).toContain("loadEsp");
  });
});
