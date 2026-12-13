import { closeSync, constants, openSync, writeSync } from "node:fs";
import { readdir, realpath } from "node:fs/promises";
import path from "node:path";
import { isatty, ReadStream } from "node:tty";
import { run } from "./exec.js";

/**
 * Serial access. Uses the `serialport` package when it is installed; otherwise falls
 * back to what the operating system already provides (PowerShell's SerialPort on
 * Windows, stty on Linux and macOS), so the bridge works bundled with no native modules.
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
}

const sendDelay = (opts: CaptureOptions) => Math.max(0, Math.min(opts.sendAfterMs ?? 1000, opts.seconds * 1000 / 2));

const WINDOWS_PORT = /^COM\d{1,3}$/i;
const POSIX_PORT = /^\/dev\/[A-Za-z0-9._\/-]{1,120}$/;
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

export function validPort(port: string, platform: NodeJS.Platform = process.platform): boolean {
  return platform === "win32" ? WINDOWS_PORT.test(port) : POSIX_PORT.test(port) && !port.includes("..");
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
    port.on("data", (d: Buffer) => {
      chunks.push(d);
      size += d.length;
      if (size > MAX_CAPTURE) finish();
    });
    port.on("error", (e: Error) => finish(e));
    port.open((e: Error | null) => {
      if (e) return finish(new Error(`Could not open ${opts.port}: ${e.message}`));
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

export async function captureSerial(opts: CaptureOptions): Promise<string> {
  if (!validPort(opts.port)) {
    throw new Error(process.platform === "win32" ? `Invalid port "${opts.port}". Expected a name like COM5.` : `Invalid port "${opts.port}". Expected a device like /dev/ttyACM0.`);
  }
  const lib = await loadSerialport();
  if (lib) return captureWithLibrary(lib, opts);
  return process.platform === "win32" ? captureWithPowerShell(opts) : captureWithStty(opts);
}
