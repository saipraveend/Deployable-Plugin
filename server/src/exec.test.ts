import { spawn, spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { afterAll, describe, expect, it } from "vitest";
import { run, stopAllRuns } from "./exec.js";
import { captureSerial } from "./serial.js";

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
});

/* ───── a serial port with nothing on it: a pseudo-terminal held open by a small Python program ───── */

const PTY = `
import os, pty, select, sys, time
n, say = int(sys.argv[1]), sys.argv[2].encode()
pairs = [pty.openpty() for _ in range(n)]
print(" ".join(os.ttyname(s) for _, s in pairs), flush=True)
t0, said = time.time(), False
while time.time() - t0 < 20:
    if say and not said and time.time() - t0 > 0.3:
        for m, _ in pairs: os.write(m, say)
        said = True
    r, _, _ = select.select([m for m, _ in pairs], [], [], 0.05)
    for m in r:
        try: print("GOT:" + os.read(m, 1024).decode(errors="replace"), flush=True)
        except OSError: pass
`;
const hasPty = process.platform === "linux" && spawnSync("python3", ["-c", "import pty"]).status === 0;
const children: ReturnType<typeof spawn>[] = [];
afterAll(() => { for (const c of children) c.kill(); });

async function ptys(n: number, say = ""): Promise<{ ports: string[]; heard: () => string }> {
  const py = spawn("python3", ["-I", "-c", PTY, String(n), say], { stdio: ["ignore", "pipe", "inherit"] });
  children.push(py);
  let out = "";
  const ports = await new Promise<string[]>((resolve) => py.stdout!.once("data", (d) => resolve(String(d).trim().split(" "))));
  py.stdout!.on("data", (d) => { out += String(d); });
  return { ports, heard: () => out };
}

describe.skipIf(!hasPty)("a serial capture without the serialport package", () => {
  process.env.DEPLOYABLE_SERIAL = "system";
  it("on quiet ports leaves file operations free", async () => {
    const { ports } = await ptys(5);
    const got = await Promise.all(ports.map((port) => captureSerial({ port, baud: 115200, seconds: 0.3 })));
    expect(got).toEqual(["", "", "", "", ""]);
    // With the ports read through file streams, the four threads file operations share were all held here.
    const read = await Promise.race([readFile("/etc/hostname", "utf8").then(() => "read"), new Promise((r) => setTimeout(() => r("stuck"), 3000))]);
    expect(read).toBe("read");
  });
  it("receives what the board prints and sends what it is given, once the board has had time to start", async () => {
    const { ports, heard } = await ptys(1, "boot ok\n");
    const started = Date.now();
    const got = await captureSerial({ port: ports[0]!, baud: 115200, seconds: 1.2, send: "status\r", sendAfterMs: 400 });
    expect(got).toContain("boot ok");
    await new Promise((r) => setTimeout(r, 200));
    expect(heard()).toContain("GOT:status");
    expect(Date.now() - started).toBeLessThan(2500);
  });
  it("refuses a device that is not a serial port", async () => {
    await expect(captureSerial({ port: "/dev/null", baud: 115200, seconds: 0.2 })).rejects.toThrow(/not a serial port|Could not open/);
  });
});
