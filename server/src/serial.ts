import { closeSync, constants, openSync, writeSync } from "node:fs";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { isatty, ReadStream } from "node:tty";
import { run } from "./exec.js";

/**
 * Serial access. Uses the `serialport` package when it is installed; otherwise falls
 * back to what the operating system already provides (PowerShell's SerialPort on
 * Windows, stty on Linux and macOS), so Deployable works bundled with no native modules.
 */

export interface PortInfo {
  path: string;
  manufacturer?: string;
  vendorId?: string;
  productId?: string;
  serialNumber?: string;
  /** The name the system gives the device where it has one (Linux's /dev/serial/by-id), which usually names its maker and model. */
  label?: string;
}

export interface CaptureOptions {
  port: string;
  baud: number;
  seconds: number;
  send?: string;
  /**
   * How long after the port opens the text is sent. Opening a port resets many boards, so text sent at once goes to
   * a board that is still starting. Default 1000 ms, or half the capture when that is shorter.
   */
  sendAfterMs?: number;
  signal?: AbortSignal;
  /**
   * Called with each piece as it arrives, and how long after the port was opened that was, in ms. These are this
   * computer's times: a piece is seen when the operating system hands it over, some ms after the board sent it.
   * Not called where the port is read through PowerShell, which hands the text over only in batches.
   */
  onData?: (atMs: number, data: Buffer) => void;
}

/** A line a board sent, with when its first byte reached this computer (ms after the port was opened). */
export interface TimedLine { ms: number; text: string }

/**
 * The lines in what a board sent, each with the arrival time of the piece its first byte came in. A line cut in two
 * by the link keeps the time of its first part. Empty lines are left out; a last line with no line end is kept.
 */
export function timedLines(pieces: { ms: number; data: Buffer }[]): TimedLine[] {
  const decoder = new StringDecoder("utf8");
  const out: TimedLine[] = [];
  let cur = "";
  let at: number | undefined;
  const close = () => { const text = cur.replace(/\r+$/, ""); if (text.trim() && at !== undefined) out.push({ ms: at, text }); cur = ""; at = undefined; };
  for (const p of pieces) {
    for (const ch of decoder.write(p.data)) {
      if (ch === "\n") { close(); continue; }
      if (at === undefined) at = p.ms;
      cur += ch;
    }
  }
  cur += decoder.end();
  close();
  return out;
}

const sendDelay = (opts: CaptureOptions) => Math.max(0, Math.min(opts.sendAfterMs ?? 1000, opts.seconds * 1000 / 2));

const WINDOWS_PORT = /^COM\d{1,3}$/i;
const POSIX_PORT = /^\/dev\/[A-Za-z0-9._\/:+-]{1,120}$/;
/** macOS names a serial device with a dot (/dev/cu.usbmodem1101); its terminals have none (/dev/ttys003). */
const MAC_PORT = /^\/dev\/(?:cu|tty)\.[A-Za-z0-9._-]{1,100}$/;
/**
 * Where a person types, never a board: the terminal of this process, the console, the screens of the machine and
 * every pseudo-terminal (a terminal window, an ssh session). Reading one takes what the person types there, and
 * writing to one writes on their screen.
 */
const TERMINAL = /^\/dev\/(?:tty|console|ptmx|ptc|pts\/.*|pty.*|tty\d+|ttys\d+)$/;
/** The screens of a BSD machine (ttyv0, ttyC0, ttyE0). Those systems keep no list like Linux's to check a device against, so these go by name. */
const BSD_SCREEN = /^\/dev\/tty[vCE][0-9a-f]+$/;
const MAX_CAPTURE = 512 * 1024;

async function loadSerialport(): Promise<any | null> {
  // DEPLOYABLE_SERIAL=system forces the operating-system fallback even when the package is present.
  if (process.env.DEPLOYABLE_SERIAL === "system") return null;
  try {
    return await import("serialport");
  } catch {
    return null;
  }
}

/**
 * Whether a name can be a board's serial port at all, by its form: COMn on Windows, a device with a dot in its name
 * on macOS, and elsewhere a device under /dev that is not a terminal or a console. Whether there is such a device,
 * with hardware behind it, is serialDevice's to say.
 */
export function validPort(port: string, platform: NodeJS.Platform = process.platform): boolean {
  if (platform === "win32") return WINDOWS_PORT.test(port);
  if (platform === "darwin") return MAC_PORT.test(port);
  if (platform !== "linux" && BSD_SCREEN.test(port)) return false;
  return POSIX_PORT.test(port) && !port.includes("..") && !TERMINAL.test(port);
}

/** What serialDevice asks the system: stood in for where a test states what the system has. */
export interface PortHost {
  platform: NodeJS.Platform;
  /** The device a path leads to, links followed. */
  realpath: (port: string) => Promise<string>;
  /**
   * Linux: the kernel's number for the serial line of this name ("166:0"), where the line has a device behind it
   * (/sys/class/tty/<name>/device). Terminals, consoles and pseudo-terminals have none.
   */
  line: (name: string) => Promise<string | undefined>;
  /** The kernel's number for the device at a path ("166:0"); undefined when it is no device of that kind. */
  number: (file: string) => Promise<string | undefined>;
}

const SYSTEM: PortHost = {
  platform: process.platform,
  realpath: (port) => realpath(port),
  line: async (name) => {
    try {
      await stat(`/sys/class/tty/${name}/device`);
      return (await readFile(`/sys/class/tty/${name}/dev`, "utf8")).trim();
    } catch { return undefined; }
  },
  number: async (file) => {
    try {
      const info = await stat(file, { bigint: true });
      if (!info.isCharacterDevice()) return undefined;
      // Linux packs the two numbers of a device into one.
      const d = info.rdev;
      return `${((d >> 8n) & 0xfffn) | ((d >> 32n) & ~0xfffn)}:${(d & 0xffn) | ((d >> 12n) & ~0xffn)}`;
    } catch { return undefined; }
  },
};

/**
 * The device to open for a port, or nothing when the port is not a board's serial port. The name may be a link (the
 * names under /dev/serial/by-id are): what it leads to is what is checked, and what is opened. On Linux the device
 * must be a serial line with hardware behind it, by the kernel's own list, and the very device that list means: a
 * terminal window, an ssh session, the console and this process's own terminal are none, whatever they are called.
 */
export async function serialDevice(port: string, host: PortHost = SYSTEM): Promise<string | undefined> {
  if (!validPort(port, host.platform)) return undefined;
  if (host.platform === "win32") return port;
  let device: string;
  try { device = await host.realpath(port); } catch { return undefined; }
  if (!validPort(device, host.platform)) return undefined;
  if (host.platform !== "linux") return device;
  const line = await host.line(path.posix.basename(device));
  return line !== undefined && line === (await host.number(device)) ? device : undefined;
}

export async function listSerialPorts(): Promise<PortInfo[]> {
  const lib = await loadSerialport();
  if (lib) {
    const ports = await lib.SerialPort.list();
    return ports.map((p: any) => ({ path: p.path, manufacturer: p.manufacturer, vendorId: p.vendorId, productId: p.productId, serialNumber: p.serialNumber }));
  }
  if (process.platform === "win32") {
    const r = await run("powershell", ["-NoProfile", "-NonInteractive", "-Command", "[System.IO.Ports.SerialPort]::GetPortNames() -join ','"], { timeoutMs: 15_000 });
    if (r.spawnError || r.exitCode !== 0) throw new Error(`Could not list serial ports: ${r.spawnError ?? r.output.trim()}`);
    return r.output.trim().split(",").map((p) => p.trim()).filter((p) => WINDOWS_PORT.test(p)).map((p) => ({ path: p }));
  }
  const names = await readdir("/dev").catch(() => [] as string[]);
  const wanted = process.platform === "darwin" ? /^cu\.(usb|SLAB|wch)/i : /^tty(ACM|USB|AMA)\d+$/;
  // Linux names each USB serial device by its maker, model and serial number here: what tells two boards apart.
  const labels = new Map<string, string>();
  for (const id of await readdir("/dev/serial/by-id").catch(() => [] as string[])) {
    const target = await realpath(path.join("/dev/serial/by-id", id)).catch(() => undefined);
    if (target) labels.set(target, id);
  }
  return names.filter((n) => wanted.test(n)).sort().map((n) => ({ path: `/dev/${n}`, ...(labels.has(`/dev/${n}`) ? { label: labels.get(`/dev/${n}`)! } : {}) }));
}

async function captureWithLibrary(lib: any, opts: CaptureOptions): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const port = new lib.SerialPort({ path: opts.port, baudRate: opts.baud, autoOpen: false });
    let done = false;
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const text = Buffer.concat(chunks).toString("utf8");
      const end = () => (err ? reject(err) : resolve(text));
      if (port.isOpen) port.close(end);
      else end();
    };
    const timer = setTimeout(() => finish(), opts.seconds * 1000);
    opts.signal?.addEventListener("abort", () => finish(), { once: true });
    let opened = Date.now();
    port.on("data", (d: Buffer) => {
      chunks.push(d);
      opts.onData?.(Date.now() - opened, d);
      size += d.length;
      if (size > MAX_CAPTURE) finish();
    });
    port.on("error", (e: Error) => finish(e));
    port.open((e: Error | null) => {
      if (e) return finish(new Error(`Could not open ${opts.port}: ${e.message}`));
      opened = Date.now();
      if (opts.send) setTimeout(() => { if (!done) port.write(opts.send); }, sendDelay(opts));
    });
  });
}

/** Windows: a fixed PowerShell script. The port, baud rate and duration are validated values; text to send goes through the environment. */
async function captureWithPowerShell(opts: CaptureOptions): Promise<string> {
  const script = [
    `$p = New-Object System.IO.Ports.SerialPort '${opts.port}',${opts.baud},'None',8,'One'`,
    "$p.ReadTimeout = 200; $p.DtrEnable = $true; $p.Open()",
    `$send = (Get-Date).AddMilliseconds(${Math.round(sendDelay(opts))}); $sent = -not $env:DEPLOYABLE_SERIAL_SEND`,
    `$end = (Get-Date).AddMilliseconds(${Math.round(opts.seconds * 1000)})`,
    "while ((Get-Date) -lt $end) { if (-not $sent -and (Get-Date) -ge $send) { $p.Write($env:DEPLOYABLE_SERIAL_SEND); $sent = $true }; try { $s = $p.ReadExisting(); if ($s) { [Console]::Out.Write($s) } } catch {} ; Start-Sleep -Milliseconds 40 }",
    "$p.Close()",
  ].join("; ");
  const r = await run("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], {
    timeoutMs: opts.seconds * 1000 + 15_000,
    keepBytes: MAX_CAPTURE,
    signal: opts.signal,
    env: { ...process.env, DEPLOYABLE_SERIAL_SEND: opts.send ?? "" },
  });
  if (r.spawnError) throw new Error(`Could not start PowerShell: ${r.spawnError}`);
  if (r.exitCode !== 0) throw new Error(`Could not read ${opts.port}: ${r.output.trim().split("\n")[0] ?? "unknown error"}`);
  return r.output;
}

/**
 * Linux and macOS: put the line in raw mode with stty, then read it the way a terminal is read. Read through the
 * file functions (fs streams), a quiet port holds one of the four threads every file operation of this process
 * shares until a byte arrives, and stopping the capture does not free it: four quiet captures stopped every file
 * operation of the server. Opened without blocking, the port is read with no thread held, and closing it ends the read.
 */
async function captureWithStty(opts: CaptureOptions): Promise<string> {
  const flag = process.platform === "darwin" ? "-f" : "-F";
  // clocal: the port opens and reads without waiting for a modem line that a board's USB serial never raises.
  const mode = await run("stty", [flag, opts.port, String(opts.baud), "raw", "-echo", "clocal"], { timeoutMs: 8000 });
  if (mode.spawnError || mode.exitCode !== 0) throw new Error(`Could not open ${opts.port}: ${(mode.spawnError ?? mode.output).trim() || "stty failed"}`);
  const open = (flags: number) => openSync(opts.port, flags | constants.O_NOCTTY | constants.O_NONBLOCK);
  let fd: number;
  try { fd = open(constants.O_RDONLY); } catch (err) { throw new Error(`Could not open ${opts.port}: ${(err as Error).message}`); }
  const opened = Date.now();
  if (!isatty(fd)) { closeSync(fd); throw new Error(`${opts.port} is not a serial port.`); }
  let stream: ReadStream;
  try { stream = new ReadStream(fd); } catch (err) { closeSync(fd); throw new Error(`Could not read ${opts.port}: ${(err as Error).message}`); }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    let sendTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(sendTimer);
      opts.signal?.removeEventListener("abort", stop);
      stream.destroy();
      if (err) reject(new Error(`Could not read ${opts.port}: ${err.message}`));
      else resolve(Buffer.concat(chunks).toString("utf8"));
    };
    const stop = () => finish();
    const timer = setTimeout(stop, opts.seconds * 1000);
    if (opts.signal?.aborted) return finish();
    opts.signal?.addEventListener("abort", stop, { once: true });
    stream.on("data", (d: Buffer) => {
      chunks.push(d);
      opts.onData?.(Date.now() - opened, d);
      size += d.length;
      if (size > MAX_CAPTURE) finish();
    });
    stream.on("error", (e) => finish(e));
    if (opts.send) {
      // Written without blocking too, a piece at a time as the port takes it, until the capture ends.
      let rest = Buffer.from(opts.send, "utf8");
      const write = () => {
        if (done || !rest.length) return;
        try {
          const w = open(constants.O_WRONLY);
          try { rest = rest.subarray(writeSync(w, rest)); } catch (err) { if ((err as NodeJS.ErrnoException).code !== "EAGAIN") rest = Buffer.alloc(0); } finally { closeSync(w); }
        } catch { rest = Buffer.alloc(0); }
        if (rest.length) sendTimer = setTimeout(write, 20);
      };
      sendTimer = setTimeout(write, sendDelay(opts));
    }
  });
}

/**
 * Reads a board's serial port for a while, and sends it text where asked.
 * @param device says which device a port name stands for, or that it is no serial port (serialDevice). Nothing is
 *   opened, and no line's settings are changed, for a port it refuses.
 */
export async function captureSerial(opts: CaptureOptions, device: (port: string) => Promise<string | undefined> = serialDevice): Promise<string> {
  const port = await device(opts.port);
  if (!port) {
    const there = (await listSerialPorts().catch(() => [])).map((p) => p.path).slice(0, 8);
    const seen = ` ${there.length ? `Seen here: ${there.join(", ")}.` : "No serial port is seen on this computer: is the board plugged into another one?"}`;
    throw new Error(process.platform === "win32" ? `Invalid port "${opts.port}". Expected a name like COM5.${seen}` : `Invalid port "${opts.port}": it is not a serial port of a board. Expected a device like /dev/ttyACM0${process.platform === "darwin" ? " or /dev/cu.usbmodem1101" : ""}. A terminal or a console is never read.${seen}`);
  }
  const checked = { ...opts, port };
  const lib = await loadSerialport();
  if (lib) return captureWithLibrary(lib, checked);
  return process.platform === "win32" ? captureWithPowerShell(checked) : captureWithStty(checked);
}

