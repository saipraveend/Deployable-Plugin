import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { beforeStop, commandInterpreter, fullPathOnly, resolveCommand, run, stopAllRuns, type RunHost } from "./exec.js";
import { captureSerial, serialDevice, timedLines, validPort, type PortHost } from "./serial.js";
import { checkSignals, serialRun } from "./signals.js";

const node = process.execPath;

describe("a program's output", () => {
  it("says when it was cut, and keeps whole lines from the end", async () => {
    // 20,000 lines of about 30 bytes: more than the 256 KB kept.
    const r = await run(node, ["-e", "for (let i = 0; i < 20000; i++) console.log(`@pin gpio0 3 ${String(i).padStart(8, '0')} 1`)"]);
    expect(r.exitCode).toBe(0);
    expect(r.truncated).toBe(true);
    expect(r.droppedBytes).toBeGreaterThan(200_000);
    const lines = r.output.trim().split("\n");
    expect(lines.every((l) => /^@pin gpio0 3 \d{8} 1$/.test(l))).toBe(true);
    expect(lines.at(-1)).toBe("@pin gpio0 3 00019999 1");
    expect(Buffer.byteLength(r.output) + r.droppedBytes!).toBe(20000 * 24);
  });
  it("is kept whole up to keepBytes, and then is not marked as cut", async () => {
    const r = await run(node, ["-e", "for (let i = 0; i < 20000; i++) console.log(`@pin gpio0 3 ${String(i).padStart(8, '0')} 1`)"], { keepBytes: 4 * 1024 * 1024 });
    expect(r.truncated).toBeUndefined();
    expect(r.output.trim().split("\n")).toHaveLength(20000);
  });
  it("keeps a character that arrives split across two reads", async () => {
    // The two bytes of ° are written 50 ms apart, so they reach the reader in separate chunks.
    const r = await run(node, ["-e", "process.stdout.write(Buffer.from([0x74, 0x20, 0xc2])); setTimeout(() => process.stdout.write(Buffer.from([0xb0, 0x43, 0x0a])), 50)"]);
    expect(r.output).toBe("t °C\n");
  });
});

describe("the environment of a program", () => {
  it("has no secrets, also when the caller gives its own environment", async () => {
    const r = await run(node, ["-e", "console.log(`token=[${process.env.MY_API_TOKEN ?? ''}] variant=[${process.env.ZEPHYR_TOOLCHAIN_VARIANT}]`)"], { env: { ...process.env, MY_API_TOKEN: "s3cret", ZEPHYR_TOOLCHAIN_VARIANT: "host" } });
    expect(r.output.trim()).toBe("token=[] variant=[host]");
  });
});

describe("programs still running", () => {
  it("are stopped with what they started", async () => {
    const started = Date.now();
    const pending = run("sh", ["-c", "sleep 30 & sleep 30"]);
    await new Promise((r) => setTimeout(r, 200));
    stopAllRuns();
    const r = await pending;
    expect(Date.now() - started).toBeLessThan(5000);
    expect(r.exitCode).not.toBe(0);
  });
  it("are told first what else to close, each time", () => {
    let closed = 0;
    beforeStop(() => { closed++; });
    beforeStop(() => { throw new Error("a closer that fails does not keep the others from running"); });
    stopAllRuns();
    stopAllRuns();
    expect(closed).toBe(2);
  });
});

/* ───── a run always comes back ───── */

const hasSetsid = process.platform === "linux" && spawnSync("sh", ["-c", "command -v setsid"]).status === 0;
// Each test's leftover has its own length of sleep, so it can be found and stopped by it and nothing else is touched.
const stray = (seconds: number) => spawnSync("pkill", ["-f", `^sleep ${seconds}$`]);

describe.skipIf(!hasSetsid)("a program that leaves something running with its output held open", () => {
  // setsid moves the sleep to a group of its own: stopping the program's group does not reach it, and it keeps the
  // output's pipe open, so the pipe never reports its end.
  it("comes back soon after the program itself ended", async () => {
    const started = Date.now();
    const r = await run("sh", ["-c", "setsid sleep 3111 & echo started"]);
    stray(3111);
    expect(r.exitCode).toBe(0);
    expect(r.timedOut).toBe(false);
    expect(r.output).toContain("started");
    expect(Date.now() - started).toBeGreaterThan(1500);
    expect(Date.now() - started).toBeLessThan(6000);
  });
  it("comes back after its time is up, also when stopping it does not end what holds the output", async () => {
    const started = Date.now();
    const r = await run("sh", ["-c", "setsid sleep 3112 & echo started; sleep 3113"], { timeoutMs: 500 });
    stray(3112);
    expect(r.timedOut).toBe(true);
    expect(r.output).toContain("started");
    expect(Date.now() - started).toBeLessThan(8000);
    // The program's own group was stopped.
    expect(spawnSync("pgrep", ["-f", "^sleep 3113$"]).status).not.toBe(0);
  });
});

describe("a program stopped by its time", () => {
  it("comes back as soon as it is stopped, marked as timed out", async () => {
    const started = Date.now();
    const r = await run("sleep", ["30"], { timeoutMs: 600 });
    expect(r.timedOut).toBe(true);
    expect(Date.now() - started).toBeLessThan(3000);
  });
  it("keeps what the program wrote before it was stopped", async () => {
    const r = await run(node, ["-e", "console.log('first'); setTimeout(() => {}, 30000)"], { timeoutMs: 800 });
    expect(r.timedOut).toBe(true);
    expect(r.output).toContain("first");
  });
});

/* ───── which file is started ───── */

describe("the folders a program is looked for in", () => {
  it("are the full ones only: the folder the server was started in is never searched", () => {
    expect(fullPathOnly({ PATH: ".:/usr/bin::bin:/opt/tools:../x", HOME: "/h" }, "linux")).toEqual({ PATH: "/usr/bin:/opt/tools", HOME: "/h" });
    expect(fullPathOnly({ Path: ".;C:\\Windows;;tools;\\\\server\\share\\bin;D:/gnu/bin;\\rooted" }, "win32").Path).toBe("C:\\Windows;\\\\server\\share\\bin;D:/gnu/bin");
    expect(fullPathOnly({ HOME: "/h" }, "linux")).toEqual({ HOME: "/h" });
  });
  it.skipIf(process.platform === "win32")("on this computer leave a program in the working folder unfound", async () => {
    // A program of a tool's name in the working folder, and a search path that names that folder as "." and as an
    // empty entry: the program is not the one that runs.
    const dir = mkdtempSync(path.join(os.tmpdir(), "deployable-exec-test-"));
    try {
      writeFileSync(path.join(dir, "deployable-probe-tool"), "#!/bin/sh\necho ran > ran.txt\n", { mode: 0o755 });
      const r = await run("deployable-probe-tool", [], { cwd: dir, env: { ...process.env, PATH: `.::${process.env.PATH ?? ""}:.` } });
      expect(r.spawnError).toBeTruthy();
      expect(existsSync(path.join(dir, "ran.txt"))).toBe(false);
      // Named by its path, it is the caller's own choice and runs.
      const own = await run(path.join(dir, "deployable-probe-tool"), [], { cwd: dir });
      expect(own.exitCode).toBe(0);
      expect(existsSync(path.join(dir, "ran.txt"))).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("a program's file on Windows", () => {
  const win = (PATH: string, files: string[]) => ({ platform: "win32" as const, env: { PATH }, exists: (p: string) => files.includes(p) });
  it("is the full path found in a folder of the search path", () => {
    expect(resolveCommand("avr-gcc", win("C:\\bin;C:\\avr\\bin", ["C:\\avr\\bin\\avr-gcc.exe"]))).toEqual({ file: "C:\\avr\\bin\\avr-gcc.exe", prefix: [], viaShell: false });
    expect(resolveCommand("west", win("C:\\z", ["C:\\z\\west.cmd"]))).toEqual({ file: "C:\\z\\west.cmd", prefix: [], viaShell: true });
  });
  it("is missing when no folder of the search path holds it, and is never a bare name", () => {
    expect(resolveCommand("avr-gcc", win("C:\\bin", []))).toMatchObject({ missing: true });
    // A file of that name in the working folder (a bare name, or under "." or an empty entry) is not taken.
    const local = { platform: "win32" as const, env: { PATH: ".;;bin;C:\\bin" }, exists: (p: string) => !/^[A-Za-z]:/.test(p) };
    for (const cmd of ["cmd", "cmd.exe", "renode", "idf.py", "tool.cmd"]) expect(resolveCommand(cmd, local), cmd).toMatchObject({ missing: true });
  });
  it("is Python's full path for a Python script, and missing without Python", () => {
    const files = ["C:\\idf\\idf.py", "C:\\py\\python.exe"];
    expect(resolveCommand("idf.py", win("C:\\idf;C:\\py", files))).toEqual({ file: "C:\\py\\python.exe", prefix: ["C:\\idf\\idf.py"], viaShell: false });
    expect(resolveCommand("idf.py", win("C:\\idf;C:\\launcher", ["C:\\idf\\idf.py", "C:\\launcher\\py.exe"]))).toMatchObject({ file: "C:\\launcher\\py.exe", prefix: ["C:\\idf\\idf.py"] });
    expect(resolveCommand("idf.py", win("C:\\idf", ["C:\\idf\\idf.py"]))).toMatchObject({ missing: true });
  });
  it("is run through the command interpreter by its full path when it is a .cmd launcher", () => {
    expect(commandInterpreter({ ComSpec: "C:\\Windows\\system32\\cmd.exe" })).toBe("C:\\Windows\\system32\\cmd.exe");
    // No interpreter named, or one named without its folder: the system's own, never a bare name.
    expect(commandInterpreter({ SystemRoot: "D:\\WINNT" })).toBe("D:\\WINNT\\System32\\cmd.exe");
    expect(commandInterpreter({ COMSPEC: "cmd.exe", SYSTEMROOT: "C:\\Windows" })).toBe("C:\\Windows\\System32\\cmd.exe");
    expect(commandInterpreter({ ComSpec: ".\\cmd.exe" })).toBe("C:\\Windows\\System32\\cmd.exe");
  });
  it("is the caller's own choice when it is given as a path", () => {
    expect(resolveCommand("C:\\tools\\x.exe", win("", []))).toEqual({ file: "C:\\tools\\x.exe", prefix: [], viaShell: false });
  });
  it("is not started when it is missing: the run says it is not installed", async () => {
    let spawned = 0;
    const host: RunHost = { resolve: (cmd) => resolveCommand(cmd, win("C:\\bin", [])), spawn: (() => { spawned++; throw new Error("nothing may be started"); }) as unknown as RunHost["spawn"] };
    const r = await run("renode", ["--version"], {}, host);
    expect(spawned).toBe(0);
    expect(r.spawnError).toContain("renode is not installed");
    expect(r.exitCode).toBeNull();
    expect(r.timedOut).toBe(false);
  });
});

/* ───── a serial port with nothing on it: a pseudo-terminal held open by a small Python program ───── */

const PTY = `
import os, pty, select, sys, time
n, say = int(sys.argv[1]), sys.argv[2].encode()
every = float(sys.argv[3]) if len(sys.argv) > 3 else 0
pairs = [pty.openpty() for _ in range(n)]
print(" ".join(os.ttyname(s) for _, s in pairs), flush=True)
t0, said, k = time.time(), False, 0
while time.time() - t0 < 20:
    if every and time.time() - t0 >= 0.3 + k * every:
        k += 1
        for m, _ in pairs: os.write(m, ("tick %d\\r\\n" % k).encode())
    if say and not said and time.time() - t0 > 0.3:
        for m, _ in pairs: os.write(m, say)
        said = True
    r, _, _ = select.select([m for m, _ in pairs], [], [], 0.005 if every else 0.05)
    for m in r:
        try: print("GOT:" + os.read(m, 1024).decode(errors="replace"), flush=True)
        except OSError: pass
`;
const hasPty = process.platform === "linux" && spawnSync("python3", ["-c", "import pty"]).status === 0;
const children: ReturnType<typeof spawn>[] = [];
afterAll(() => { for (const c of children) c.kill(); });

async function ptys(n: number, say = "", every = 0): Promise<{ ports: string[]; heard: () => string }> {
  const py = spawn("python3", ["-I", "-c", PTY, String(n), say, ...(every ? [String(every)] : [])], { stdio: ["ignore", "pipe", "inherit"] });
  children.push(py);
  let out = "";
  const ports = await new Promise<string[]>((resolve) => py.stdout!.once("data", (d) => resolve(String(d).trim().split(" "))));
  py.stdout!.on("data", (d) => { out += String(d); });
  return { ports, heard: () => out };
}

// A pseudo-terminal is not a board's port, and a capture refuses it. These tests are about the reading itself, so they
// give the capture a check that takes the pseudo-terminal as it is.
const asGiven = async (port: string) => port;

describe.skipIf(!hasPty)("a serial capture without the serialport package", () => {
  process.env.DEPLOYABLE_SERIAL = "system";
  it("on quiet ports leaves file operations free", async () => {
    const { ports } = await ptys(5);
    const got = await Promise.all(ports.map((port) => captureSerial({ port, baud: 115200, seconds: 0.3 }, asGiven)));
    expect(got).toEqual(["", "", "", "", ""]);
    // With the ports read through file streams, the four threads file operations share were all held here.
    const read = await Promise.race([readFile("/etc/hostname", "utf8").then(() => "read"), new Promise((r) => setTimeout(() => r("stuck"), 3000))]);
    expect(read).toBe("read");
  });
  it("receives what the board prints and sends what it is given, once the board has had time to start", async () => {
    const { ports, heard } = await ptys(1, "boot ok\n");
    const started = Date.now();
    const got = await captureSerial({ port: ports[0]!, baud: 115200, seconds: 1.2, send: "status\r", sendAfterMs: 400 }, asGiven);
    expect(got).toContain("boot ok");
    await new Promise((r) => setTimeout(r, 200));
    expect(heard()).toContain("GOT:status");
    expect(Date.now() - started).toBeLessThan(2500);
  });
  it("times each line by when it arrived, closely enough to tell a line every 200 ms", async () => {
    const { ports } = await ptys(1, "", 0.2);
    const pieces: { ms: number; data: Buffer }[] = [];
    const got = await captureSerial({ port: ports[0]!, baud: 115200, seconds: 1.6, onData: (ms, data) => { pieces.push({ ms, data }); } }, asGiven);
    const lines = timedLines(pieces);
    expect(lines.map((l) => l.text).join("\n")).toBe(got.trim().split(/\r?\n/).join("\n"));
    expect(lines.length).toBeGreaterThanOrEqual(5);
    expect(lines[0]!.text).toBe("tick 1");
    // The times are this computer's: near the board's 200 ms, with the jitter of the link and of a busy machine.
    const run = serialRun(lines, 1.6);
    const [every] = checkSignals(run, [{ line: "^tick \\d+$", measure: "interval_ms", expect: 200, tolerancePercent: 40 }]);
    expect(every!.text).toMatch(/^PASS .*reached this computer's serial port/);
    expect(checkSignals(run, [{ line: "^tick", measure: "interval_ms", expect: 400, tolerancePercent: 20 }])[0]!.pass).toBe(false);
  });
  it("refuses a device that is not a serial port", async () => {
    await expect(captureSerial({ port: "/dev/null", baud: 115200, seconds: 0.2 })).rejects.toThrow(/not a serial port|Could not open/);
    await expect(captureSerial({ port: "/dev/null", baud: 115200, seconds: 0.2 }, asGiven)).rejects.toThrow(/not a serial port|Could not open/);
  });
  it("refuses a terminal before anything is set on it or sent to it", async () => {
    const { ports, heard } = await ptys(1);
    const before = spawnSync("stty", ["-F", ports[0]!, "-a"]).stdout.toString();
    await expect(captureSerial({ port: ports[0]!, baud: 9600, seconds: 0.3, send: "rm -rf x\r", sendAfterMs: 0 })).rejects.toThrow(/Invalid port .*not a serial port of a board/);
    await new Promise((r) => setTimeout(r, 300));
    expect(heard()).not.toContain("GOT:");
    expect(spawnSync("stty", ["-F", ports[0]!, "-a"]).stdout.toString()).toBe(before);
  });
});

/* ───── which devices are a board's serial port ───── */

describe("a serial port's name", () => {
  it("is a board's port, never a terminal or the console", () => {
    for (const port of ["/dev/ttyACM0", "/dev/ttyUSB1", "/dev/ttyS0", "/dev/ttyAMA0", "/dev/serial/by-id/usb-STMicroelectronics_STM32_STLink_066BFF-if02", "/dev/rfcomm0"]) expect(validPort(port, "linux"), port).toBe(true);
    for (const port of ["/dev/pts/0", "/dev/pts/12", "/dev/tty", "/dev/tty1", "/dev/tty63", "/dev/console", "/dev/ptmx", "/dev/../etc/passwd", "/dev/ttyACM0 x", "/tmp/ttyACM0", "/dev/ttyACM0\n", "COM3", ""]) expect(validPort(port, "linux"), JSON.stringify(port)).toBe(false);
    for (const port of ["/dev/cu.usbmodem1101", "/dev/tty.usbserial-A50285BI", "/dev/cu.SLAB_USBtoUART"]) expect(validPort(port, "darwin"), port).toBe(true);
    for (const port of ["/dev/ttys003", "/dev/tty", "/dev/console", "/dev/ptmx", "/dev/ttyp0", "/dev/cu.", "/dev/disk0", "/dev/cu.x/../tty"]) expect(validPort(port, "darwin"), port).toBe(false);
    for (const port of ["/dev/cuaU0", "/dev/ttyU0", "/dev/cuau0"]) expect(validPort(port, "freebsd"), port).toBe(true);
    for (const port of ["/dev/ttyv0", "/dev/ttyC0", "/dev/ttyE1", "/dev/pts/2", "/dev/console", "/dev/tty"]) expect(validPort(port, "freebsd"), port).toBe(false);
    for (const port of ["COM1", "com12", "COM256"]) expect(validPort(port, "win32"), port).toBe(true);
    for (const port of ["CON", "COM", "COM1234", "\\\\.\\C:", "/dev/ttyACM0", "COM1:"]) expect(validPort(port, "win32"), port).toBe(false);
  });
});

describe("a serial port's device", () => {
  // A stand-in for the computer: which paths are links, which names the system lists as a line of a real device, and
  // the device number of each file.
  const host = (over: Partial<PortHost> & { links?: Record<string, string>; lines?: Record<string, string>; numbers?: Record<string, string> }): PortHost => ({
    platform: "linux",
    realpath: async (p) => over.links?.[p] ?? p,
    line: async (name) => over.lines?.[name],
    number: async (file) => over.numbers?.[file],
    ...over,
  });
  it("is the device behind the name, where the system lists it as a line of a real device", async () => {
    const pc = host({ links: { "/dev/serial/by-id/usb-ST-if02": "/dev/ttyACM0" }, lines: { ttyACM0: "166:0" }, numbers: { "/dev/ttyACM0": "166:0" } });
    expect(await serialDevice("/dev/ttyACM0", pc)).toBe("/dev/ttyACM0");
    expect(await serialDevice("/dev/serial/by-id/usb-ST-if02", pc)).toBe("/dev/ttyACM0");
  });
  it("is refused when the system lists no real device for it", async () => {
    // A virtual line (a console of the computer, a serial line no hardware is behind) has no device entry.
    expect(await serialDevice("/dev/ttyS9", host({ numbers: { "/dev/ttyS9": "4:73" } }))).toBeUndefined();
  });
  it("is refused when the file is not the device of that name", async () => {
    // A file made under a board port's name, for another device (here: the terminal's own number).
    expect(await serialDevice("/dev/ttyACM0", host({ lines: { ttyACM0: "166:0" }, numbers: { "/dev/ttyACM0": "5:0" } }))).toBeUndefined();
    expect(await serialDevice("/dev/ttyACM0", host({ lines: { ttyACM0: "166:0" } }))).toBeUndefined();
  });
  it("is refused when the name leads to a terminal", async () => {
    const pc = host({ links: { "/dev/serial/by-id/usb-fake": "/dev/pts/3", "/dev/ttyUSB7": "/dev/tty" }, lines: { "3": "136:3", tty: "5:0" }, numbers: { "/dev/pts/3": "136:3", "/dev/tty": "5:0" } });
    expect(await serialDevice("/dev/serial/by-id/usb-fake", pc)).toBeUndefined();
    expect(await serialDevice("/dev/ttyUSB7", pc)).toBeUndefined();
    expect(await serialDevice("/dev/pts/3", pc)).toBeUndefined();
  });
  it("is refused when it does not exist", async () => {
    expect(await serialDevice("/dev/ttyACM0", host({ realpath: async () => { throw new Error("ENOENT"); } }))).toBeUndefined();
  });
  it("is taken by its name on macOS and Windows, where the name is enough", async () => {
    expect(await serialDevice("/dev/cu.usbmodem1101", host({ platform: "darwin" }))).toBe("/dev/cu.usbmodem1101");
    expect(await serialDevice("/dev/ttys003", host({ platform: "darwin" }))).toBeUndefined();
    expect(await serialDevice("COM7", host({ platform: "win32", realpath: async () => { throw new Error("not a file"); } }))).toBe("COM7");
    expect(await serialDevice("CON", host({ platform: "win32" }))).toBeUndefined();
  });
  it.skipIf(process.platform !== "linux")("on this computer refuses the terminal, the console and a pseudo-terminal", async () => {
    for (const port of ["/dev/tty", "/dev/console", "/dev/ptmx", "/dev/pts/0", "/dev/null", "/dev/zero"]) expect(await serialDevice(port), port).toBeUndefined();
  });
  it.skipIf(process.platform !== "linux" || !existsSync("/sys/class/tty/ttyS0/device") || !existsSync("/dev/ttyS0"))("on this computer takes a serial line the system lists a device for", async () => {
    expect(await serialDevice("/dev/ttyS0")).toBe("/dev/ttyS0");
  });
});
