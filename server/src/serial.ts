import { createReadStream, createWriteStream } from "node:fs";
import { readdir } from "node:fs/promises";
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
}

export interface CaptureOptions {
  port: string;
  baud: number;
  seconds: number;
  send?: string;
  signal?: AbortSignal;
}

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
  const wanted = process.platform === "darwin" ? /^cu\.(usb|SLAB|wch)/i : /^tty(ACM|USB)\d+$/;
  return names.filter((n) => wanted.test(n)).sort().map((n) => ({ path: `/dev/${n}` }));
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
      if (opts.send) port.write(opts.send);
    });
  });
}

/** Windows: a fixed PowerShell script. The port, baud rate and duration are validated values; text to send goes through the environment. */
async function captureWithPowerShell(opts: CaptureOptions): Promise<string> {
  const script = [
    `$p = New-Object System.IO.Ports.SerialPort '${opts.port}',${opts.baud},'None',8,'One'`,
    "$p.ReadTimeout = 200; $p.DtrEnable = $true; $p.Open()",
    "if ($env:DEPLOYABLE_SERIAL_SEND) { $p.Write($env:DEPLOYABLE_SERIAL_SEND) }",
    `$end = (Get-Date).AddMilliseconds(${Math.round(opts.seconds * 1000)})`,
    "while ((Get-Date) -lt $end) { try { $s = $p.ReadExisting(); if ($s) { [Console]::Out.Write($s) } } catch {} ; Start-Sleep -Milliseconds 40 }",
    "$p.Close()",
  ].join("; ");
  const r = await run("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], {
    timeoutMs: opts.seconds * 1000 + 15_000,
    signal: opts.signal,
    env: { ...process.env, DEPLOYABLE_SERIAL_SEND: opts.send ?? "" },
  });
  if (r.spawnError) throw new Error(`Could not start PowerShell: ${r.spawnError}`);
  if (r.exitCode !== 0) throw new Error(`Could not read ${opts.port}: ${r.output.trim().split("\n")[0] ?? "unknown error"}`);
  return r.output;
}

/** Linux and macOS: put the line in raw mode with stty, then read the device file. */
async function captureWithStty(opts: CaptureOptions): Promise<string> {
  const flag = process.platform === "darwin" ? "-f" : "-F";
  const mode = await run("stty", [flag, opts.port, String(opts.baud), "raw", "-echo"], { timeoutMs: 8000 });
  if (mode.spawnError || mode.exitCode !== 0) throw new Error(`Could not open ${opts.port}: ${(mode.spawnError ?? mode.output).trim() || "stty failed"}`);
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const stream = createReadStream(opts.port);
    let done = false;
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      stream.destroy();
      if (err) reject(new Error(`Could not read ${opts.port}: ${err.message}`));
      else resolve(Buffer.concat(chunks).toString("utf8"));
    };
    const timer = setTimeout(() => finish(), opts.seconds * 1000);
    opts.signal?.addEventListener("abort", () => finish(), { once: true });
    stream.on("data", (d) => {
      chunks.push(d as Buffer);
      size += (d as Buffer).length;
      if (size > MAX_CAPTURE) finish();
    });
    stream.on("error", (e) => finish(e));
    stream.on("open", () => {
      if (!opts.send) return;
      const w = createWriteStream(opts.port, { flags: "w" });
      w.on("error", () => {});
      w.end(opts.send);
    });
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
