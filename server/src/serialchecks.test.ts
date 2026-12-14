import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it, vi } from "vitest";

// The board is a stand-in: each test says what it sends and when each piece reaches this computer.
const board: { pieces: { ms: number; text: string }[] } = { pieces: [] };
vi.mock("./serial.js", async (original) => ({
  ...(await original<typeof import("./serial.js")>()),
  captureSerial: async (opts: { onData?: (ms: number, data: Buffer) => void }) => {
    for (const p of board.pieces) opts.onData?.(p.ms, Buffer.from(p.text));
    return board.pieces.map((p) => p.text).join("");
  },
}));

const { readEvidence, readEvidenceOutput, canvasState } = await import("./canvas.js");
const { buildMcp } = await import("./server.js");

/**
 * Requirements about printed lines, decided from what a real board sent over its serial port: the checks a
 * simulated run takes, with times that are this computer's.
 */
async function arduino() {
  const root = await mkdtemp(path.join(os.tmpdir(), "serial-checks-"));
  const dir = path.join(root, "fw");
  await mkdir(dir, { recursive: true });
  const server = buildMcp({ host: "127.0.0.1", port: 0, token: "test-token-123456", origins: [], workspaceDir: path.join(root, ".home", "workspaces"), instruments: [], allowFlash: false, allowScpiWrite: false, mounts: { default: dir }, defaultProject: "default", connector: true, lean: true, noSync: true });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(b);
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: { type: string; text: string }[]; isError?: boolean };
    return { text: r.content.map((c) => c.text).join("\n"), isError: Boolean(r.isError) };
  };
  const plan = await call("plan", {
    request: "On my Arduino Uno, blink the LED twice a second and print the count on the serial port every 1000 ms.", board: "Arduino Uno",
    stated: ['S1 | "On my Arduino Uno" | context', 'S2 | "blink the LED twice a second" | 2 Hz', 'S3 | "print the count on the serial port every 1000 ms" | 1000 ms'],
    requirements: [
      { title: "Blink", statement: "The LED completes a full cycle every BLINK_PERIOD_MS.", from: "S2", method: "manual" },
      { title: "Count", statement: "The count is printed every PRINT_MS.", from: "S3", method: "serial" },
    ],
    values: [{ name: "BLINK_PERIOD_MS", value: "500", unit: "ms", from: "S2" }, { name: "PRINT_MS", value: "1000", unit: "ms", from: "S3" }],
  });
  expect(plan.isError, plan.text).toBe(false);
  await writeFile(path.join(dir, "blink.ino"), "void setup() {}\nvoid loop() {}\n");
  return { dir, call };
}

describe("serial_capture with checks", () => {
  it("decides a line every 1000 ms within 5 % from the board's own lines, on hardware, and says whose times they are", async () => {
    const { dir, call } = await arduino();
    board.pieces = [{ ms: 12, text: "boot\r\n" }, { ms: 1004, text: "count 1\r\n" }, { ms: 2001, text: "cou" }, { ms: 2003, text: "nt 2\r\n" }, { ms: 3007, text: "count 3\r\n" }, { ms: 3996, text: "count 4\r\n" }];
    const r = await call("serial_capture", { port: "/dev/ttyACM0", seconds: 5, checks: [
      { requirement: "R2", line: "^count \\d+$", measure: "interval_ms", expect: 1000, tolerancePercent: 5 },
      { requirement: "R2", line: "^count", measure: "count", expect: 2, fromMs: 1500, toMs: 3500 },
    ] });
    expect(r.isError, r.text).toBe(false);
    expect(r.text).toContain("CHECKS (decided from the lines the board sent):");
    expect(r.text).toMatch(/PASS lines matching \/\^count \\d\+\$\/ interval_ms: measured 997\.3 \(from 989 to 1006\), required 1000 within 5 %; times are when each line reached this computer's serial port/);
    expect(r.text).toContain("PASS lines matching /^count/ count, from 1500 ms to 3500 ms: measured 2, required 2");
    // The line cut in two by the link is timed by its first piece.
    expect(r.text).toMatch(/ARRIVAL TIMES[^\n]*\n(?:[^\n]*\n)*[^\n]*2001 ms {2}count 2/);
    expect(r.text).toContain("R2: pass, decided by rule from what the board sent");
    const [ev] = await readEvidence(dir);
    expect(ev).toMatchObject({ kind: "serial", level: "hardware", ok: true, detail: { checks: 2, failed: 0 } });
    // The record holds the board's text and the checks; nothing of the checks is taken as the board's own output.
    expect(await readEvidenceOutput(dir, ev!.id)).toContain("CHECKS (decided from the lines the board sent):");
    const state = await canvasState(dir);
    expect(state.requirements.find((q) => q.id === "R2")).toMatchObject({ status: "verified" });
    // The page shows the checks with the part of the capture each judged, and whose times they are.
    const page = await readFile(path.join(dir, ".deployable", "result.html"), "utf8");
    expect(page).toContain("lines matching /^count/ count, from 1500 ms to 3500 ms: measured 2, required 2");
    expect(page).toMatch(/host arrival times, with the USB link(?:'|&#39;)s own jitter/);
  });
  it("fails the requirement when the lines come at another rate, and decides no pin from a serial port", async () => {
    const { dir, call } = await arduino();
    board.pieces = [500, 1000, 1500, 2000].map((ms, i) => ({ ms, text: `count ${i + 1}\n` }));
    const r = await call("serial_capture", { port: "/dev/ttyACM0", seconds: 3, checks: [
      { requirement: "R2", line: "^count", measure: "interval_ms", expect: 1000, tolerancePercent: 5 },
      { pin: "led0", measure: "period_ms", expect: 500 },
    ] });
    expect(r.text).toMatch(/FAIL lines matching \/\^count\/ interval_ms: measured 500, required 1000 within 5 %/);
    expect(r.text).toMatch(/FAIL pin led0 period_ms: nothing to measure: lines read from a serial port show no pin/);
    expect(r.text).toContain("R2: fail, decided by rule from what the board sent");
    expect((await canvasState(dir)).requirements.find((q) => q.id === "R2")).toMatchObject({ status: "failing" });
  });
  it("refuses a check for a requirement that is not in the list before the port is opened", async () => {
    const { dir, call } = await arduino();
    board.pieces = [{ ms: 1, text: "count 1\n" }];
    const r = await call("serial_capture", { port: "/dev/ttyACM0", checks: [{ requirement: "R9", line: "count", measure: "count", expect: 1 }] });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("No requirement R9");
    expect(await readEvidence(dir)).toEqual([]);
  });
  it("still returns what the board sent when no check is given", async () => {
    const { call } = await arduino();
    board.pieces = [{ ms: 1, text: "hello\n" }];
    const r = await call("serial_capture", { port: "/dev/ttyACM0" });
    expect(r.text).toContain("RECEIVED FROM THE BOARD");
    expect(r.text).not.toContain("CHECKS");
  });
});
