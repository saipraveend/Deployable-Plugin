import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { run, tail } from "./exec.js";

export type SimEngine = "qemu" | "renode";

export interface SimRequest {
  engine: SimEngine;
  /** QEMU machine name, or a Renode platform description path such as platforms/boards/stm32f4_discovery-kit.repl */
  machine: string;
  /** Absolute path of the firmware image, already confined to the project directory by the caller. */
  firmware: string;
  seconds: number;
  /** Renode only: the UART peripheral to capture, e.g. sysbus.usart2 */
  uart?: string;
  /** Renode only: the SysTick clock (Hz) the firmware counts time by, where the platform's own differs (sysbus.nvic Frequency). */
  systickHz?: number;
  /**
   * Text sent to the firmware's console after it has started, as a person typing it would send it. Only where the
   * emulator's console is a stream both ways (QEMU); elsewhere the run is refused, not made without it.
   */
  send?: string;
  /** How long after the start the text is sent; default 1000 ms, time for the firmware to start. */
  sendAfterMs?: number;
  signal?: AbortSignal;
  onOutput?: (chunk: string) => void;
}

/** What may be sent to an emulated console: printable ASCII, tab, carriage return and line feed, at most 400 characters. */
export const SENDABLE = /^[\x20-\x7E\t\r\n]{1,400}$/;
/** The line of a run's report that says input was sent: a caller that asked for input checks for it. */
export const SENT_MARK = "[Sent to the console";
const shown = (text: string) => JSON.stringify(text).slice(0, 200);

export interface SimResult {
  ok: boolean;
  report: string;
  /** Nothing was run (no emulator, a refused name, an image that cannot be read): not evidence about the code. */
  notRun?: boolean;
}

const QEMU_MACHINE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const RENODE_PLATFORM = /^platforms\/[A-Za-z0-9_\-/.]{1,160}\.repl$/;
const RENODE_UART = /^sysbus\.[A-Za-z0-9_]{1,40}$/;

/**
 * Signs that the firmware crashed rather than ran: the emulator's own (a locked-up core), and the fault reports the
 * firmware prints itself before it halts (Zephyr's "***** HARD FAULT *****" and ">>> ZEPHYR FATAL ERROR"), which
 * come out on its console while the emulator runs on to the time limit.
 */
export const FAULT = /Lockup|Hard ?Fault|can't escalate|CPU abort|Invalid instruction|qemu: fatal|PC is not|bus fault|\*{3,} *(?:HARD|MPU|BUS|USAGE|SECURE|MEM(?:ORY)?(?: MANAGE)?) FAULT|ZEPHYR FATAL ERROR|Halting system|Kernel panic|Unhandled exception/i;

/** Boards that share one chip model in QEMU, newest name first. Older QEMU releases only know the later entries. */
const SAME_CHIP: string[][] = [["olimex-stm32-h405", "netduinoplus2"]];

/**
 * Chooses the machine to run. If the requested board is missing from this QEMU but a board
 * with the same chip is present, that one is used, and the substitution is reported.
 */
export function pickQemuMachine(requested: string, available: string[] | null): { machine: string; note?: string } {
  if (!available || available.includes(requested)) return { machine: requested };
  const group = SAME_CHIP.find((g) => g.includes(requested));
  const substitute = group?.find((m) => available.includes(m));
  if (!substitute) return { machine: requested };
  return { machine: substitute, note: `This QEMU has no "${requested}" machine; ran on "${substitute}", which emulates the same chip.` };
}

async function simulateQemu(input: SimRequest): Promise<SimResult> {
  if (!QEMU_MACHINE.test(input.machine)) return { ok: false, report: `Invalid QEMU machine name: ${input.machine}`, notRun: true };
  const names = (await qemuMachines())?.map((line) => line.split(/\s+/)[0]!) ?? null;
  const choice = pickQemuMachine(input.machine, names);
  const req = { ...input, machine: choice.machine };
  // No semihosting: it would let firmware open files on this machine. The first UART goes to stdout;
  // guest errors (bad memory accesses) go to stderr, which often explains why firmware misbehaves.
  const args = ["-M", req.machine, "-kernel", req.firmware, "-nographic", "-monitor", "none", "-serial", "stdio", "-no-reboot", "-d", "guest_errors"];
  if (req.send !== undefined && !SENDABLE.test(req.send)) return { ok: false, report: "The text to send must be 1 to 400 printable characters (with tabs and line ends).", notRun: true };
  const afterMs = Math.min(Math.max(req.sendAfterMs ?? 1000, 0), Math.max(0, req.seconds * 1000 - 500));
  const r = await run("qemu-system-arm", args, { timeoutMs: req.seconds * 1000, signal: req.signal, onOutput: req.onOutput, ...(req.send !== undefined ? { input: { text: req.send, afterMs } } : {}) });
  // Only the end of a long run's output is kept (a crash, which ends the printing, is in it); the report says so.
  const cut = r.truncated ? `[The firmware printed more than is kept; only the last part is shown and checked (${r.droppedBytes ?? 0} bytes before it were dropped).]` : "";
  if (r.spawnError) return { ok: false, report: `Could not start qemu-system-arm: ${r.spawnError}\nInstall QEMU (system-arm) on the bridge machine to emulate.`, notRun: true };
  // Separate what the firmware printed from the emulator's own remarks.
  const unmodelled = new Set<string>();
  let unmodelledCount = 0;
  const output = r.output
    .split("\n")
    .filter((l) => {
      if (/^qemu-system-arm: terminating on signal/.test(l) || /^Timer with period zero/.test(l)) return false;
      const access = /^Invalid (?:read|write) at addr (0x[0-9A-Fa-f]+)/.exec(l);
      if (!access) return true;
      unmodelledCount++;
      // The reset vector is read before the image is in place on some machines; that is not the firmware's doing.
      if (Number(access[1]) >= 0x100) unmodelled.add(access[1]!);
      return false;
    })
    .join("\n")
    .trim();
  const unmodelledNote = unmodelled.size
    ? `[The firmware touched ${unmodelledCount} time${unmodelledCount === 1 ? "" : "s"} memory this emulator does not model (${[...unmodelled].slice(0, 6).join(", ")}${unmodelled.size > 6 ? ", …" : ""}). Those peripherals did nothing here; on the real chip they would.]`
    : "";
  const crashed = FAULT.test(output);
  // Firmware normally runs forever, so being stopped at the time limit is the expected outcome.
  const ended = r.timedOut ? `ran for ${req.seconds} s, then stopped by the bridge` : `emulator exited on its own with code ${r.exitCode}`;
  const startFailed = !r.timedOut && r.exitCode !== 0;
  return {
    ok: !crashed && !startFailed,
    report: [
      `$ qemu-system-arm -M ${req.machine} -kernel ${path.basename(req.firmware)}`,
      `[QEMU: ${ended}]`,
      choice.note ? `[${choice.note}]` : "",
      cut,
      req.send !== undefined ? `${SENT_MARK} ${afterMs} ms after the start: ${shown(req.send)}]` : "",
      unmodelledNote,
      crashed ? "[The emulated CPU faulted, or the firmware reported a fatal error: see the output below.]" : "",
      "",
      "UART and emulator output:",
      output ? tail(output, 6000) : "(nothing was printed)",
      "",
      "This is an emulation: the CPU core and the modelled peripherals behave like the chip, unmodelled peripherals do not. A clean run here is not proof on hardware.",
    ].filter((l) => l !== "").join("\n"),
  };
}

async function simulateRenode(req: SimRequest): Promise<SimResult> {
  // This run reads the console from a file the emulator writes; nothing can be sent that way. Said, not skipped:
  // a run made without the input would look like a firmware that does not answer.
  if (req.send !== undefined) return { ok: false, report: "This emulator run (Renode) cannot send to the console. Nothing was run.", notRun: true };
  if (!RENODE_PLATFORM.test(req.machine) || req.machine.includes("..")) return { ok: false, report: `Invalid Renode platform: ${req.machine}. Expected a path like platforms/boards/stm32f4_discovery-kit.repl`, notRun: true };
  const uart = req.uart ?? "sysbus.usart2";
  if (!RENODE_UART.test(uart)) return { ok: false, report: `Invalid Renode UART: ${uart}. Expected something like sysbus.usart2`, notRun: true };
  if (req.systickHz !== undefined && !(Number.isInteger(req.systickHz) && req.systickHz >= 1000 && req.systickHz <= 2_000_000_000)) return { ok: false, report: `Invalid SysTick clock: ${req.systickHz}. Expected a whole number of hertz, such as 168000000.`, notRun: true };
  const dir = await mkdtemp(path.join(os.tmpdir(), "deployable-renode-"));
  const log = path.join(dir, "uart.log");
  const script = path.join(dir, "run.resc");
  // Renode's script cannot name a path with a space in it, quoted or not: the image is copied into this folder first.
  const image = path.join(dir, `firmware${path.extname(req.firmware) || ".elf"}`);
  try {
    try { await copyFile(req.firmware, image); } catch (err) { return { ok: false, report: `Could not read the firmware file ${path.basename(req.firmware)}: ${(err as Error).message}. Nothing was run.`, notRun: true }; }
    await writeFile(
      script,
      [
        'mach create "deployable"',
        `machine LoadPlatformDescription @${req.machine}`,
        ...(req.systickHz ? [`sysbus.nvic Frequency ${req.systickHz}`] : []),
        `sysbus LoadELF @${image}`,
        `${uart} CreateFileBackend @${log} true`,
        `emulation RunFor "${req.seconds}"`,
        "quit",
        "",
      ].join("\n"),
    );
    // RunFor counts virtual seconds; allow generous wall-clock time for slow hosts.
    const r = await run("renode", ["--disable-xwt", "--console", "--plain", script], { timeoutMs: req.seconds * 1000 * 6 + 60_000, signal: req.signal });
    if (r.spawnError) return { ok: false, report: `Could not start renode: ${r.spawnError}\nInstall Renode on the bridge machine to emulate with it.`, notRun: true };
    let uartText = "";
    let captured = true;
    try { uartText = (await readFile(log, "utf8")).trim(); } catch { captured = false; }
    const emulator = r.output.trim();
    // Renode logs a line of its script it could not run as a warning and goes on without the rest, then exits 0.
    // A register description Renode could not download (no network) is not a failed run.
    const errors = emulator.split("\n").filter((l) => !/Failed to download|Download failed|\.svd\b/i.test(l)).join("\n");
    const scriptFailed = /\[ERROR\]|There was an error|Could not tokenize|No such command|Could not find (?:file|peripheral)/i.test(errors);
    const failed = r.exitCode !== 0 || r.timedOut || scriptFailed || !captured;
    const crashed = FAULT.test(emulator) || FAULT.test(uartText);
    return {
      ok: !failed && !crashed,
      report: [
        `$ renode ${req.machine} · ${path.basename(req.firmware)} · ${uart}`,
        `[Renode: ${r.timedOut ? "did not finish in time" : `exit code ${r.exitCode}`}, ${req.seconds} virtual seconds${req.systickHz ? `, SysTick at ${req.systickHz} Hz` : ""}]`,
        !captured && !r.timedOut ? "[The run did not get as far as reading the console: the script stopped early. See the emulator log below.]" : "",
        crashed ? "[The emulated CPU faulted, or the firmware reported a fatal error: see the output below.]" : "",
        "",
        `${uart} output:`,
        uartText ? tail(uartText, 5000) : "(nothing was printed)",
        "",
        "Emulator log:",
        emulator ? tail(emulator, 2000) : "(empty)",
        "",
        "This is an emulation: the CPU core and the modelled peripherals behave like the chip, unmodelled peripherals do not. A clean run here is not proof on hardware.",
      ].filter((l, i) => l !== "" || i > 3).join("\n"),
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function simulate(req: SimRequest): Promise<SimResult> {
  return req.engine === "qemu" ? simulateQemu(req) : simulateRenode(req);
}

/** Lists the microcontroller-class machines the installed QEMU can emulate. */
export async function qemuMachines(): Promise<string[] | null> {
  const r = await run("qemu-system-arm", ["-M", "help"], { timeoutMs: 8000 });
  if (r.spawnError || r.exitCode !== 0) return null;
  return r.output
    .split("\n")
    .filter((l) => /Cortex-M|STM32|Netduino|nRF|micro:bit|Stellaris|MPS[23]|Olimex|B-L475|NUCLEO/i.test(l))
    .map((l) => l.trim());
}
