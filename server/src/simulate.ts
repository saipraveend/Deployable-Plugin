import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ensureRenode } from "./build.js";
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
  /** Renode only: the core clock the firmware runs at. Renode's chip models have a fixed one, which is often not it. */
  clockHz?: number;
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
}

const QEMU_MACHINE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
/**
 * The core clock the built firmware runs at, read from the project: Zephyr writes it into the build's .config, and
 * the starter code into bsp/board.c. Undefined where neither says it.
 */
export async function projectClockHz(dir: string, firmware: string): Promise<number | undefined> {
  const read = (f: string) => readFile(f, "utf8").catch(() => "");
  const hz = /^CONFIG_SYS_CLOCK_HW_CYCLES_PER_SEC=(\d+)/m.exec(await read(path.join(path.dirname(firmware), ".config")))
    ?? /^#define\s+CPU_HZ\s+(\d+)/m.exec(await read(path.join(dir, "bsp", "board.c")));
  return hz && Number(hz[1]) > 0 ? Number(hz[1]) : undefined;
}

/**
 * Whether Renode's log shows a run that went wrong. A chip description (SVD) it could not download only takes the
 * register names out of its log: the firmware runs the same without it, so that is not a failure of the run.
 */
export function renodeFailed(log: string): boolean {
  return log.split("\n").some((l) => /\[ERROR\]|There was an error|Could not tokenize|No such command or device/i.test(l) && !/\[ERROR\] (?:Failed to download from \S+\.svd(?:\.gz)?,|Download failed \d+ times, aborting)/i.test(l));
}

const RENODE_PLATFORM = /^platforms\/[A-Za-z0-9_\-/.]{1,160}\.repl$/;
const RENODE_UART = /^sysbus\.[A-Za-z0-9_]{1,40}$/;

/** Signs in the emulator output that the firmware crashed rather than ran. */
const FAULT = /Lockup|HardFault|can't escalate|CPU abort|Invalid instruction|qemu: fatal|PC is not|bus fault/i;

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
  if (!QEMU_MACHINE.test(input.machine)) return { ok: false, report: `Invalid QEMU machine name: ${input.machine}` };
  const names = (await qemuMachines())?.map((line) => line.split(/\s+/)[0]!) ?? null;
  const choice = pickQemuMachine(input.machine, names);
  const req = { ...input, machine: choice.machine };
  // No semihosting: it would let firmware open files on this machine. The first UART goes to stdout;
  // guest errors (bad memory accesses) go to stderr, which often explains why firmware misbehaves.
  const args = ["-M", req.machine, "-kernel", req.firmware, "-nographic", "-monitor", "none", "-serial", "stdio", "-no-reboot", "-d", "guest_errors"];
  if (req.send !== undefined && !SENDABLE.test(req.send)) return { ok: false, report: "The text to send must be 1 to 400 printable characters (with tabs and line ends)." };
  const afterMs = Math.min(Math.max(req.sendAfterMs ?? 1000, 0), Math.max(0, req.seconds * 1000 - 500));
  const r = await run("qemu-system-arm", args, { timeoutMs: req.seconds * 1000, signal: req.signal, onOutput: req.onOutput, ...(req.send !== undefined ? { input: { text: req.send, afterMs } } : {}) });
  if (r.spawnError) return { ok: false, report: `Could not start qemu-system-arm: ${r.spawnError}\nInstall QEMU (system-arm) on the bridge machine to emulate.` };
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
      req.send !== undefined ? `${SENT_MARK} ${afterMs} ms after the start: ${shown(req.send)}]` : "",
      unmodelledNote,
      crashed ? "[The emulated CPU faulted — see the output below.]" : "",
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
  if (req.send !== undefined) return { ok: false, report: "This emulator run (Renode) cannot send to the console. Nothing was run." };
  if (!RENODE_PLATFORM.test(req.machine) || req.machine.includes("..")) return { ok: false, report: `Invalid Renode platform: ${req.machine}. Expected a path like platforms/boards/stm32f4_discovery-kit.repl` };
  const uart = req.uart ?? "sysbus.usart2";
  if (!RENODE_UART.test(uart)) return { ok: false, report: `Invalid Renode UART: ${uart}. Expected something like sysbus.usart2` };
  const missing = await ensureRenode(req.signal);
  if (missing) return { ok: false, report: `Nothing was run: ${missing}.` };
  const dir = await mkdtemp(path.join(os.tmpdir(), "deployable-renode-"));
  const log = path.join(dir, "uart.log");
  const script = path.join(dir, "run.resc");
  // Renode's script language ends a path at a space, so the image is loaded from a folder whose name has none.
  const image = path.join(dir, "firmware.elf");
  try {
    await copyFile(req.firmware, image);
    await writeFile(
      script,
      [
        'mach create "deployable"',
        `machine LoadPlatformDescription @${req.machine}`,
        ...(req.clockHz ? [`sysbus.nvic Frequency ${req.clockHz}`] : []),
        `sysbus LoadELF @${image}`,
        `${uart} CreateFileBackend @${log} true`,
        `emulation RunFor "${req.seconds}"`,
        "quit",
        "",
      ].join("\n"),
    );
    // RunFor counts virtual seconds; allow generous wall-clock time for slow hosts.
    const r = await run("renode", ["--disable-xwt", "--console", "--plain", script], { timeoutMs: req.seconds * 1000 * 6 + 60_000, signal: req.signal });
    if (r.spawnError) return { ok: false, report: `Could not start renode: ${r.spawnError}\nInstall Renode on the bridge machine to emulate with it.` };
    let uartText = "";
    try { uartText = (await readFile(log, "utf8")).trim(); } catch { /* no output file means nothing was sent */ }
    const emulator = r.output.trim();
    const failed = r.exitCode !== 0 || r.timedOut || renodeFailed(emulator);
    return {
      ok: !failed && !FAULT.test(emulator),
      report: [
        `$ renode ${req.machine} · ${path.basename(req.firmware)} · ${uart}`,
        `[Renode: ${r.timedOut ? "did not finish in time" : `exit code ${r.exitCode}`}, ${req.seconds} virtual seconds]`,
        req.clockHz
          ? `[The processor's tick (SysTick) ran from ${req.clockHz / 1e6} MHz. Hardware timers keep the chip model's own clocks.]`
          : "[The firmware's clock is not known here, so the tick ran at the chip model's own rate: do not judge timing from this run. Pass clockHz to set it.]",
        "",
        `${uart} output:`,
        uartText ? tail(uartText, 5000) : "(nothing was printed)",
        "",
        "Emulator log:",
        emulator ? tail(emulator, 2000) : "(empty)",
        "",
        "This is an emulation: the CPU core and the modelled peripherals behave like the chip, unmodelled peripherals do not. A clean run here is not proof on hardware.",
      ].join("\n"),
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
