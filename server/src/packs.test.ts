import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { findZephyr, toolchainEnv } from "./build.js";
import { checkInterrupts, packVectors, startupVectors } from "./packfacts.js";
import { BOARD_PACKS, bareMetalChecks, leanBrief, otherStarterFiles, starterList, starterReply, unknownStarterReply, type BoardPack } from "./packs.js";

const MAKE_PACKS = BOARD_PACKS.filter((p) => p.buildSystem === "make");
const ZEPHYR_PACKS = BOARD_PACKS.filter((p) => p.buildSystem === "zephyr");
const has = (cmd: string) => spawnSync("sh", ["-c", `command -v ${cmd}`]).status === 0;
// The make the Makefiles are run with: set DEPLOYABLE_TEST_MAKE to an old one (macOS's 3.81) to check them there.
const MAKE = process.env.DEPLOYABLE_TEST_MAKE ?? "make";
const HAS_MAKE = has(MAKE), HAS_GCC = has("gcc"), HAS_ARM = has("arm-none-eabi-gcc"), HAS_QEMU = has("qemu-system-arm");
const hasCmsis = (p: BoardPack) => p.files.Makefile!.includes("-I$(CMSIS)/core");

const dirs: string[] = [];
afterAll(async () => { await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))); });

/** A project folder holding the pack's files and `extra` on top. */
async function project(p: BoardPack, extra: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "packs-"));
  dirs.push(dir);
  for (const [rel, text] of Object.entries({ ...p.files, ...extra })) {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), text);
  }
  return dir;
}

function make(dir: string, args: string[], env: NodeJS.ProcessEnv = process.env) {
  const r = spawnSync(MAKE, args, { cwd: dir, env, encoding: "utf8", timeout: 50_000 });
  return { status: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

/** The device entries of a pack's vector table, by position: a handler name or Default_Handler. */
function deviceVectors(p: BoardPack): string[] {
  const table = /vectors\[\]\)\(void\)\s*=\s*\{([\s\S]*?)\n\};/.exec(p.files["bsp/startup.c"]!)![1]!;
  return table.replace(/\/\*[\s\S]*?\*\//g, "").split(",").map((e) => e.trim()).filter(Boolean).slice(16);
}

describe("Makefiles parse on old GNU make (PKX-1)", () => {
  // make before 4.3 (macOS has 3.81) takes a "#" inside $(...) for the start of a comment, and has no 4.x syntax.
  it.each(MAKE_PACKS.map((p) => [p.id, p] as const))("%s: no bare # outside recipes, no make 4 syntax", (_, p) => {
    const lines = p.files.Makefile!.split("\n").filter((l) => !l.startsWith("\t") && !/^\s*#/.test(l));
    for (const line of lines) {
      expect(line, line).not.toMatch(/(^|[^\\])#/);
      expect(line, line).not.toMatch(/!=|::=|\$\(file\s|^\.ONESHELL|^\.RECIPEPREFIX|&:|^undefine\s/);
    }
  });
});

describe("float printf detection (PK-7)", () => {
  const ldflags = (dir: string) => make(dir, ["-n", "firmware.elf"]);
  it.runIf(HAS_MAKE).each(MAKE_PACKS.map((p) => [p.id, p] as const))("%s: a float format in a header or with a space flag links float printf", async (_, p) => {
    const inHeader = await project(p, { "src/fmt.h": '#define VOLT_FMT "%.3f V\\n"\n', "src/main.c": '#include "fmt.h"\n#include <stdio.h>\nint main(void) { printf(VOLT_FMT, 1.0); return 0; }\n' });
    const r = ldflags(inHeader);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain("-u _printf_float");
    const spaced = await project(p, { "src/main.c": '#include <stdio.h>\nint main(void) { printf("% .1f\\n", 1.0); return 0; }\n' });
    expect(ldflags(spaced).out).toContain("-u _printf_float");
    const plain = await project(p, { "src/main.c": '#include <stdio.h>\nint main(void) { printf("100% full, 0% and 100%\\n"); return 0; }\n' });
    const q = ldflags(plain);
    expect(q.status, q.out).toBe(0);
    expect(q.out).not.toContain("_printf_float");
  });
});

describe("make test (PKX-2, PK-3)", () => {
  const nrf = MAKE_PACKS.find((p) => p.id === "nrf51-microbit-baremetal")!;
  const failing = '#include <stdio.h>\nint main(void) { printf("R1 parse: got %d want %d", 3, 4); return 1; }\n';
  const passing = '#include <stdio.h>\nint main(void) { printf("PASS R1 parse"); return 0; }\n';

  it.runIf(HAS_MAKE && HAS_GCC).each(MAKE_PACKS.map((p) => [p.id, p] as const))("%s: a failing test whose output ends without a line end fails", async (_, p) => {
    const dir = await project(p, { "tests/test_nonl.c": failing });
    const r = make(dir, ["test"]);
    expect(r.status, r.out).not.toBe(0);
    expect(r.out).toContain("R1 parse: got 3 want 4\n");
    expect(r.out).toContain("FAIL tests/test_nonl.c exited with 1");
  });

  it.runIf(HAS_MAKE && HAS_GCC)("a passing test whose output ends without a line end passes, and its output is kept", async () => {
    const dir = await project(nrf, { "tests/test_ok.c": passing });
    const r = make(dir, ["test"]);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain("PASS R1 parse\n");
  });

  /** A PATH with everything on this one except GNU timeout (and gtimeout), as on a Mac without coreutils. */
  async function pathWithout(names: string[]): Promise<string> {
    const bin = await mkdtemp(path.join(os.tmpdir(), "packs-bin-"));
    dirs.push(bin);
    const seen = new Set<string>();
    for (const d of (process.env.PATH ?? "").split(":").filter(Boolean)) {
      for (const f of await readdir(d).catch(() => [] as string[])) {
        if (names.includes(f) || seen.has(f)) continue;
        seen.add(f);
        await symlink(path.join(d, f), path.join(bin, f)).catch(() => undefined);
      }
    }
    return bin;
  }

  it.runIf(HAS_MAKE && HAS_GCC)("tests run where there is no timeout command, and one that runs on is still stopped", async () => {
    const bin = await pathWithout(["timeout", "gtimeout"]);
    const env = { ...process.env, PATH: bin };
    const ok = await project(nrf, { "tests/test_ok.c": passing });
    const r = make(ok, ["test"], env);
    expect(r.status, r.out).toBe(0);
    expect(r.out).not.toMatch(/not found|exited with 127/);
    if (!has("perl")) return;
    const hang = await project(nrf, { "tests/test_hang.c": '#include <unistd.h>\nint main(void) { for (;;) sleep(1); }\n' });
    const h = make(hang, ["test", "TEST_SECONDS=1"], env);
    expect(h.status, h.out).not.toBe(0);
    expect(h.out).toContain("ran longer than 1 s and was stopped");
  });

  it.runIf(HAS_MAKE && HAS_GCC && has("timeout"))("a test that runs on is stopped by timeout", async () => {
    const hang = await project(nrf, { "tests/test_hang.c": '#include <unistd.h>\nint main(void) { for (;;) sleep(1); }\n' });
    const h = make(hang, ["test", "TEST_SECONDS=1"]);
    expect(h.status, h.out).not.toBe(0);
    expect(h.out).toContain("FAIL tests/test_hang.c exited with 124: it ran longer than 1 s and was stopped");
  });
});

describe("interrupt masking without CMSIS (PK-1)", () => {
  it.each(MAKE_PACKS.map((p) => [p.id, p] as const))("%s: the brief names only functions the pack provides", (_, p) => {
    expect(p.files["bsp/board.h"]).toMatch(/board_irq_save\(void\)[\s\S]*board_irq_restore\(uint32_t m\)[\s\S]*board_irq_enable\(uint32_t n\)/);
    for (const brief of [p.brief, leanBrief(p)]) {
      if (hasCmsis(p)) continue;
      expect(brief).not.toMatch(/uint32_t m = __get_PRIMASK|its NVIC_EnableIRQ|with NVIC_EnableIRQ/);
      expect(brief).toContain("board_irq_save()");
      expect(brief).toContain("board_irq_enable(n)");
    }
    if (!hasCmsis(p)) expect(p.brief).toContain("__disable_irq, __get_PRIMASK, NVIC_EnableIRQ and the like do not exist");
  });

  it.runIf(HAS_GCC)("board.h's helpers compile in host unit tests", async () => {
    const dir = await project(MAKE_PACKS[0]!, { "tests/t.c": '#include "board.h"\nint main(void) { uint32_t m = board_irq_save(); board_irq_enable(3u); board_irq_restore(m); return (int)m; }\n' });
    const r = spawnSync("gcc", ["-std=c11", "-Wall", "-Wextra", "-Werror", "-DHOST_TEST", "-Ibsp", "-fsyntax-only", "tests/t.c"], { cwd: dir, encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
  });

  // With the cross compiler installed: every pack builds an application that masks, enables an interrupt and prints a float.
  it.runIf(HAS_MAKE && HAS_ARM).each(MAKE_PACKS.map((p) => [p.id, p] as const))("%s: builds an application using the helpers", async (_, p) => {
    const n = deviceVectors(p).indexOf(p.api!.example);
    expect(n).toBeGreaterThanOrEqual(0);
    const main = `#include "board.h"\n#include <stdio.h>\nstatic volatile uint32_t s_hits;\nvoid ${p.api!.example}(void) { s_hits++; }\nint main(void)\n{\n    board_init();\n    board_irq_enable(${n}u);\n    const uint32_t m = board_irq_save();\n    const uint32_t hits = s_hits;\n    board_irq_restore(m);\n    printf("%lu %.2f\\n", (unsigned long)hits, (double)hits);\n    for (;;) { }\n}\n`;
    const dir = await project(p, { "src/main.c": main });
    const r = make(dir, []);
    expect(r.status, r.out).toBe(0);
    expect(r.out).not.toMatch(/warning:/);
    expect(r.out).toMatch(/Links: .*_printf_float/);
  });
});

describe("vector tables (PK-2)", () => {
  it.each(MAKE_PACKS.map((p) => [p.id, p] as const))("%s: every named handler is a weak default and its number is shown", (_, p) => {
    const v = deviceVectors(p);
    const named = v.filter((h) => h !== "Default_Handler");
    expect(new Set(named).size).toBe(named.length);
    for (const h of named) expect(p.files["bsp/startup.c"]).toContain(`void ${h}(void) __attribute__((weak, alias("Default_Handler")));`);
    v.forEach((h, i) => expect(p.files["bsp/startup.c"]).toMatch(new RegExp(`^    ${h},\\s*/\\* ${i} \\*/$`, "m")));
  });

  it("LM3S6965: every interrupt the chip has gets a handler, up to Hibernation (43)", () => {
    const lm = MAKE_PACKS.find((p) => p.id === "lm3s6965-baremetal")!;
    const v = deviceVectors(lm);
    expect(v).toHaveLength(44);
    const at = { 0: "GPIOA_IRQHandler", 5: "UART0_IRQHandler", 7: "SSI0_IRQHandler", 8: "I2C0_IRQHandler", 14: "ADC0SS0_IRQHandler", 18: "WATCHDOG_IRQHandler", 19: "TIMER0A_IRQHandler", 21: "TIMER1A_IRQHandler", 23: "TIMER2A_IRQHandler", 30: "GPIOF_IRQHandler", 31: "GPIOG_IRQHandler", 33: "UART2_IRQHandler", 35: "TIMER3A_IRQHandler", 37: "I2C1_IRQHandler", 42: "ETH_IRQHandler", 43: "HIBERNATE_IRQHandler" };
    for (const [n, h] of Object.entries(at)) expect(v[Number(n)], `interrupt ${n}`).toBe(h);
    // Positions for peripherals this part does not have stay on the default handler.
    for (const n of [27, 32, 34, 39, 40, 41]) expect(v[n], `interrupt ${n}`).toBe("Default_Handler");
    expect(lm.files["bsp/board.c"]).toMatch(/#define CONSOLE_IRQN 5u\s+\/\* UART0_IRQHandler \*\//);
  });
});

/**
 * Runs firmware on QEMU for `seconds` and returns how fast its printed milliseconds ("t <ms>" lines) run against this
 * computer's clock, which QEMU's keeps step with: the median over the gaps between lines, so that a pause of a busy
 * computer in one gap does not count.
 */
async function qemuRate(dir: string, machine: string, seconds: number): Promise<number> {
  const q = spawn("qemu-system-arm", ["-M", machine, "-kernel", path.join(dir, "firmware.elf"), "-nographic", "-monitor", "none", "-serial", "stdio"]);
  const seen: { ms: number; at: number }[] = [];
  let partial = "";
  q.stdout.setEncoding("utf8").on("data", (d: string) => {
    const lines = (partial + d).split("\n");
    partial = lines.pop()!;
    for (const l of lines) { const m = /^t (\d+)\r?$/.exec(l); if (m) seen.push({ ms: Number(m[1]), at: performance.now() }); }
  });
  await new Promise((resolve) => { setTimeout(() => q.kill(), seconds * 1000); q.on("exit", resolve); });
  expect(seen.length).toBeGreaterThan(5);
  const rates = seen.slice(1).map((s, i) => (s.ms - seen[i]!.ms) / Math.max(s.at - seen[i]!.at, 1)).sort((x, y) => x - y);
  return rates[Math.floor(rates.length / 2)]!;
}

describe("LM3S6965 tick on QEMU (PK-4)", () => {
  const lm = MAKE_PACKS.find((p) => p.id === "lm3s6965-baremetal")!;
  const ticker = (setup = "") => `#include "board.h"\n#include <stdio.h>\nint main(void)\n{\n    board_init();\n${setup}    for (;;) { printf("t %lu\\n", (unsigned long)millis()); delay_ms(250); }\n}\n`;

  it("tells QEMU from the chip once, in board_init(), by the reset value of RCC: later the same value is the chip on its crystal", () => {
    const c = lm.files["bsp/board.c"]!;
    expect(c).toMatch(/void board_init\(void\)\n\{\n    s_qemu = \(SYSCTL_RCC == 0x078E3AC0u && SystemCoreClock == CPU_HZ\) \? 1u : 0u;/);
    expect(c).toMatch(/#define TICK_HZ\s+\(s_qemu != 0u \? qemu_hz\(\) : SystemCoreClock\)/);
    expect(c).not.toMatch(/TICK_HZ[^\n]*0x078E3AC0/);
    // The definition comes before the tick code that uses it.
    expect(c.indexOf("#define TICK_HZ")).toBeLessThan(c.indexOf("#ifndef TICK_HZ"));
  });

  // QEMU's tick follows this computer's clock only while the computer is idle: a 4% error is measured only on request.
  it.runIf(HAS_MAKE && HAS_ARM && HAS_QEMU && Boolean(process.env.DEPLOYABLE_TEST_TIMING))("keeps time on QEMU's lm3s6965evb from reset (QEMU runs it at 12.5 MHz, not 12)", async () => {
    const dir = await project(lm, { "src/main.c": ticker() });
    const r = make(dir, []);
    expect(r.status, r.out).toBe(0);
    expect(Math.abs(await qemuRate(dir, "lm3s6965evb", 4) - 1)).toBeLessThan(0.025);
  });

  // Here the error would be over threefold: a band wide enough for a busy computer still shows it.
  it.runIf(HAS_MAKE && HAS_ARM && HAS_QEMU)("keeps time on QEMU after the application moves the clock with RCC2", async () => {
    // USERCC2 with SYSDIV2 = 4: 200 MHz / 5 = 40 MHz, on QEMU as from the chip's PLL.
    const dir = await project(lm, { "src/main.c": ticker("    *(volatile uint32_t *)0x400FE070u = (1u << 31) | (4u << 23);\n    SystemCoreClock = 40000000u;\n    board_clock_changed();\n") });
    const r = make(dir, []);
    expect(r.status, r.out).toBe(0);
    expect(Math.abs(await qemuRate(dir, "lm3s6965evb", 3) - 1)).toBeLessThan(0.5);
  });
});

describe("Netduino 2 pins (PK-8)", () => {
  // Secret Labs' firmware for the board: the user LED and USART1's pins, each written as port * 16 + pin.
  const selector = readFileSync(path.resolve("tests/fixtures/packs/netduino2_platform_selector.h"), "utf8");
  const pin = (n: number) => `P${String.fromCharCode(65 + (n >> 4))}${n & 15}`;
  const column = (name: string, i: number) => Number(new RegExp(`#define ${name}\\s*\\{([^}]*)\\}`).exec(selector)![1]!.split(",")[i]!.trim());
  const usart1 = new RegExp("#define STM32_UART\\s*\\{([^}]*)\\}").exec(selector)![1]!.split(",").map((s) => s.trim()).indexOf("USART1");
  const led = pin(Number(/#define STM32_GPIO_USER_LED\s+(0x[0-9A-Fa-f]+)/.exec(selector)![1]));
  const tx = pin(column("STM32_UART_TX_PIN", usart1)), rx = pin(column("STM32_UART_RX_PIN", usart1));
  const f205 = MAKE_PACKS.find((p) => p.id === "stm32f205-baremetal")!;

  it("drives the board's own LED, and puts the console where the board has USART1, off the LED's pin", () => {
    expect([led, tx, rx]).toEqual(["PA10", "PB6", "PB7"]);
    expect(f205.reserved![led]).toMatch(/LED/);
    expect(f205.reserved![tx]).toMatch(/console UART TX \(USART1/);
    expect(f205.reserved![rx]).toMatch(/console UART RX \(USART1/);
    expect(Object.keys(f205.reserved!).sort()).toEqual([led, tx, rx].sort());
    const c = f205.files["bsp/board.c"]!;
    expect(c).toMatch(/GPIOA_MODER = \(GPIOA_MODER & ~\(3u << 20\)\) \| \(1u << 20\);\s+\/\* PA10: output \*\//);
    expect(c).toMatch(/GPIOA_BSRR = on \? \(1u << 10\) : \(1u << \(10 \+ 16\)\);/);
    expect(c).toMatch(/GPIOB_MODER = \(GPIOB_MODER & ~\(0xFu << 12\)\) \| \(0xAu << 12\);\s+\/\* PB6, PB7: alternate function \*\//);
    expect(c).toMatch(/GPIOB_AFRL  = \(GPIOB_AFRL & ~\(0xFFu << 24\)\) \| \(0x77u << 24\);\s+\/\* AF7 = USART1 \*\//);
    expect(f205.brief).toContain("user LED on PA10");
  });

  it("leaves the console's port alone when the console is not built in", () => {
    for (const p of MAKE_PACKS.filter((x) => /STM32F[24]/.test(x.name))) {
      const c = p.files["bsp/board.c"]!;
      const init = /void board_init\(void\)\n\{([\s\S]*?)\n\}/.exec(c)![1]!;
      const port = /console UART TX \(USART1/.test(p.reserved!.PA9 ?? "") ? "GPIOA" : "GPIOB";
      expect(init, p.id).not.toContain(`${port} clock`);
      expect(/static void console_init\(void\)\n\{([\s\S]*?)\n\}/.exec(c)![1], p.id).toContain(`${port} clock`);
    }
  });
});

describe("vector tables against the vendor's start-up files (PK-5)", () => {
  // The vector tables of the start-up files of the releases the packs name (tests/fixtures/packs/, cut down).
  const vendor: Record<string, string> = {
    "stm32g431-nucleo-baremetal": "startup_stm32g431xx.s", "stm32f405-baremetal": "startup_stm32f405xx.s",
    "stm32f205-baremetal": "startup_stm32f205xx.s", "stm32f100-baremetal": "startup_stm32f100xb.s", "nrf51-microbit-baremetal": "gcc_startup_nrf51.S",
  };
  it.each(Object.entries(vendor))("%s: every position names the vendor's handler, and board.c's interrupt numbers are the vendor's", (id, file) => {
    const p = MAKE_PACKS.find((x) => x.id === id)!;
    const startup = startupVectors(readFileSync(path.resolve("tests/fixtures/packs", file), "utf8"))!;
    expect(Object.keys(startup).length).toBeGreaterThan(20);
    expect(packVectors(p.files["bsp/startup.c"]!)!.handlers).toEqual(startup);
    const rows = checkInterrupts(p, { startup, sources: {}, missing: {} });
    expect(rows.filter((r) => r.result !== "match"), JSON.stringify(rows)).toEqual([]);
    expect(rows.some((r) => /CONSOLE_IRQN/.test(r.item))).toBe(true);
  });

  it("every bare-metal pack but the LM3S6965 (whose maker's start-up code names no handlers) is held to a vendor file", () => {
    expect(MAKE_PACKS.map((p) => p.id).filter((id) => !vendor[id])).toEqual(["lm3s6965-baremetal"]);
  });
});

/** ST's CMSIS device headers and Arm's core headers, where a Zephyr workspace on this computer has them. */
const HAL = [process.env.ZEPHYR_BASE ? path.join(process.env.ZEPHYR_BASE, "..", "modules", "hal") : "", path.join(os.homedir(), ".deployable", "zephyr", "ws", "modules", "hal")]
  .find((d) => d && existsSync(path.join(d, "stm32", "stm32cube")) && existsSync(path.join(d, "cmsis", "CMSIS", "Core", "Include")));

/** The C type and the field name CMSIS gives a register board.c writes as PERIPHERAL_REGISTER. */
function cmsisRegister(name: string): { base: string; type: string; field: string } | undefined {
  const m = /^([A-Z]+\d*)_(\w+)$/.exec(name);
  if (!m) return undefined;
  const [, periph, reg] = m as unknown as [string, string, string];
  const field = reg === "AFRL" ? "AFR[0]" : reg === "AFRH" ? "AFR[1]" : reg;
  if (/^GPIO[A-K]$/.test(periph)) return { base: `${periph}_BASE`, type: "GPIO_TypeDef", field };
  if (/^(US|LPU|U)ART\d$/.test(periph)) return { base: `${periph}_BASE`, type: "USART_TypeDef", field };
  if (periph === "RCC" || periph === "FLASH" || periph === "PWR") return { base: `${periph}_BASE`, type: `${periph}_TypeDef`, field };
  if (periph === "SYST") return { base: "SysTick_BASE", type: "SysTick_Type", field: { CSR: "CTRL", RVR: "LOAD", CVR: "VAL", CALIB: "CALIB" }[reg] ?? reg };
  if (periph === "SCB") return { base: "SCB_BASE", type: "SCB_Type", field };
  return undefined;
}

describe("registers against ST's CMSIS headers", () => {
  const stm32 = MAKE_PACKS.filter((p) => hasCmsis(p));
  it.runIf(Boolean(HAL) && HAS_ARM).each(stm32.map((p) => [p.id, p] as const))("%s: every register address and clock-enable bit board.c writes is the header's", async (_, p) => {
    const family = /-I\$\(CMSIS\)\/device\/(\w+)/.exec(p.files.Makefile!)![1]!;
    const device = /-D(STM32\w+)/.exec(p.files.Makefile!)![1]!;
    const c = p.files["bsp/board.c"]!;
    const asserts: string[] = [];
    for (const [, name, addr] of c.matchAll(/^#define\s+(\w+)\s+REG\((0x[0-9A-Fa-f]+)u\)/gm)) {
      const r = cmsisRegister(name!);
      expect(r, `${name}: no CMSIS name for it here`).toBeDefined();
      asserts.push(`_Static_assert(${r!.base} + offsetof(${r!.type}, ${r!.field}) == ${addr}u, "${name}");`);
    }
    // Clock enables, as board.c writes them: RCC_REG |= (1u << n) | ...;  /* GPIOA, GPIOC clocks */
    for (const [, reg, expr, note] of c.matchAll(/^\s*RCC_(\w+)\s*\|=\s*([^;]+);\s*\/\*\s*([^*]+?)\s*\*\//gm)) {
      const bits = [...expr!.matchAll(/\(1u << (\d+)\)/g)].map((b) => b[1]!);
      const names = note!.match(/\b(GPIO[A-K]|(?:US|LPU|U)ART\d)\b/g) ?? [];
      expect(names.length, `${reg}: ${note}`).toBe(bits.length);
      names.forEach((n, i) => asserts.push(`_Static_assert(RCC_${reg}_${family === "f1" ? n.replace(/^GPIO/, "IOP") : n}EN == (1u << ${bits[i]}), "RCC_${reg} ${n}");`));
    }
    expect(asserts.length).toBeGreaterThan(10);
    const dir = await project(p, { "regs.c": `#include <stddef.h>\n#include "stm32${family}xx.h"\n${asserts.join("\n")}\n` });
    const cpu = /^CFLAGS\s*=\s*(.*?) -mthumb/m.exec(p.files.Makefile!)![1]!.split(" ");
    const r = spawnSync("arm-none-eabi-gcc", [...cpu, "-mthumb", "-std=c11", "-fsyntax-only", `-D${device}`, "-I", path.join(HAL!, "cmsis", "CMSIS", "Core", "Include"), "-I", path.join(HAL!, "stm32", "stm32cube", `stm32${family}xx`, "soc"), "regs.c"], { cwd: dir, encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
  });
});

describe("Zephyr brief (PK-6)", () => {
  it.each(ZEPHYR_PACKS.map((p) => [p.id, p] as const))("%s: allows prj.conf options and devicetree pins", (_, p) => {
    for (const brief of [p.brief, leanBrief(p)]) {
      expect(brief).not.toMatch(/Do not write or change them|Do not use drivers/);
      expect(brief).toContain("CONFIG_GPIO=y");
      expect(brief).toContain("DT_ALIAS(led0)");
      expect(brief).toContain("keep the lines it has");
    }
  });
});

describe("Zephyr boards that exist only as QEMU machines", () => {
  // QEMU 8.2 runs lm3s6965evb at 200 MHz / 16 (hw/arm/stellaris.c) and mps2-an521 at 20 MHz (hw/arm/mps2-tz.c);
  // Zephyr's boards assume 12 and 25 MHz, so its time ran 4% fast and 20% slow there.
  // verify builds the same project for native_sim, whose cycle counter counts microseconds: QEMU's clock in prj.conf
  // reached that build too, and there k_cycle_get_32() timed 1 s as 80 ms (50 ms on the AN521). Zephyr reads
  // boards/<board>.conf (the board's name and qualifiers joined with _) for that board's builds alone.
  const QEMU_BOARDS = [["zephyr-qemu-cortex-m3", 12_500_000, "boards/qemu_cortex_m3.conf"], ["zephyr-mps2-an521", 20_000_000, "boards/mps2_an521_cpu0.conf"]] as const;
  it.each(QEMU_BOARDS)("%s: Zephyr gets QEMU's core clock for this board's builds alone", (id, hz, file) => {
    const p = ZEPHYR_PACKS.find((x) => x.id === id)!;
    expect(p.files["prj.conf"]).toContain("CONFIG_UART_CONSOLE=y");
    expect(p.files["prj.conf"]).not.toContain("SYS_CLOCK_HW_CYCLES_PER_SEC");
    expect(p.files[file]).toMatch(new RegExp(`^CONFIG_SYS_CLOCK_HW_CYCLES_PER_SEC=${hz}$`, "m"));
    for (const brief of [p.brief, leanBrief(p)]) expect(brief).toContain(file);
  });

  it("leaves the clock alone on boards that are real hardware", () => {
    for (const p of ZEPHYR_PACKS.filter((x) => !QEMU_BOARDS.some(([id]) => id === x.id))) {
      expect(p.files["prj.conf"], p.id).not.toContain("SYS_CLOCK_HW_CYCLES_PER_SEC");
      expect(Object.keys(p.files).filter((f) => f.startsWith("boards/")), p.id).toEqual([]);
    }
  });

  // Zephyr's own choice of settings files, for the boards and for the simulated board verify builds.
  const zephyr = findZephyr();
  it.runIf(Boolean(zephyr) && has("west") && HAS_ARM)("Zephyr applies the clock to the QEMU boards and not to native_sim", async () => {
    const files = Object.assign({ "src/main.c": "int main(void) { return 0; }\n" }, ...QEMU_BOARDS.map(([id]) => ZEPHYR_PACKS.find((x) => x.id === id)!.files));
    const dir = await project(ZEPHYR_PACKS[0]!, files);
    const configure = (board: string, out: string) => new Promise<string>((resolve) => {
      const env = { ...process.env, ...(/^native_sim/.test(board) ? { ZEPHYR_TOOLCHAIN_VARIANT: "host" } : toolchainEnv(board)) };
      const w = spawn("west", ["build", "--cmake-only", "-p", "always", "-b", board, "-d", out, "."], { cwd: dir, env, stdio: "ignore" });
      const config = path.join(dir, out, "zephyr", ".config");
      w.on("exit", () => resolve(existsSync(config) ? readFileSync(config, "utf8") : `(${board}: not configured)`));
    });
    const hz = (config: string) => /^CONFIG_SYS_CLOCK_HW_CYCLES_PER_SEC=(\d+)$/m.exec(config)?.[1];
    const [sim, m3, an521] = await Promise.all([configure("native_sim/native/64", "b-sim"), configure("qemu_cortex_m3", "b-m3"), configure("mps2/an521/cpu0", "b-an521")]);
    expect([hz(sim), hz(m3), hz(an521)]).toEqual(["1000000", "12500000", "20000000"]);
  }, 180_000);
});

describe("leanBrief", () => {
  it.each(BOARD_PACKS.map((p) => [p.id, p] as const))("%s: short, for an agent on its own, with entry, pins, build and run", (_, p) => {
    const b = leanBrief(p);
    expect(b.length).toBeLessThanOrEqual(1600);
    expect(b).not.toMatch(/reply format|given with the task|VERIFICATION\.md|Deployable adds/);
    expect(b).toContain(p.entry);
    for (const pin of Object.keys(p.reserved ?? {})) expect(b).toContain(pin);
    if (p.buildSystem === "make") {
      expect(b).toContain("system make");
      if (p.emulators.qemu) expect(b).toContain(`simulate with engine qemu, machine ${p.emulators.qemu.machine}`);
      if (p.emulators.renode) expect(b).toContain(`engine renode, machine ${p.emulators.renode.platform}`);
      if (!p.emulators.qemu && !p.emulators.renode) expect(b).toContain("runs on the board only");
      expect(b).toContain(p.api!.owned.join(" and "));
    } else {
      expect(b).toContain(`board ${p.board}`);
      expect(b).toContain("verify");
    }
    if (p.hardware) expect(b).toContain(p.hardware.drive);
  });

  it("names make flash as the way onto the board where the board has no USB drive to copy to", () => {
    const lm = MAKE_PACKS.find((p) => p.id === "lm3s6965-baremetal")!, g4 = MAKE_PACKS.find((p) => p.id === "stm32g431-nucleo-baremetal")!;
    expect(lm.hardware).toBeUndefined();
    expect(leanBrief(lm).split("\n").at(-1)).toBe("On the board: make flash (openocd).");
    expect(leanBrief(g4).split("\n").at(-1)).toMatch(/^On the board: copy firmware\.bin onto the NOD_G431RB drive .* Or make flash \(st-flash or openocd\)\.$/);
  });

  it("the full brief and the Makefile name the cmsis target only where there is one", () => {
    for (const p of MAKE_PACKS) {
      const phony = /^\.PHONY:(.*)$/m.exec(p.files.Makefile!)![1]!;
      expect(phony.includes("cmsis"), p.id).toBe(hasCmsis(p));
      expect(/targets are [^.]*cmsis/.test(p.brief), p.id).toBe(hasCmsis(p));
      expect(p.brief.includes("vendor headers are fetched"), p.id).toBe(hasCmsis(p));
    }
  });
});

describe("the starter tool's words", () => {
  it("lists bare-metal starters and Zephyr project files apart, each once, with where it runs", () => {
    const list = starterList();
    const [bare, zephyr] = list.split("\n\n");
    for (const p of BOARD_PACKS) {
      expect(list.split(`- ${p.id}: `).length, p.id).toBe(2);
      expect(p.buildSystem === "make" ? bare : zephyr, p.id).toContain(`- ${p.id}: `);
    }
    expect(bare).toMatch(/^Bare-metal starter code/);
    expect(zephyr).toMatch(/^Zephyr project files/);
    expect(list).toContain("stm32g431-nucleo-baremetal: STM32G431 (NUCLEO-G431RB). No emulator: it runs on the board only");
  });

  it.each(BOARD_PACKS.map((p) => [p.id, p] as const))("%s: the reply is short, names the files and points at the API on disk", (_, p) => {
    const r = starterReply(p);
    // Short, with room for the lines that say how a bare-metal project is checked and what is not.
    expect(r.length).toBeLessThanOrEqual(p.buildSystem === "make" ? 2400 : 1800);
    expect(r).toContain(leanBrief(p));
    for (const f of Object.keys(p.files)) expect(r).toContain(f);
    expect(r).not.toContain("#ifndef BOARD_H");
    expect(r).not.toMatch(/Not installed|also holds/);
    expect(starterReply(p, { full: true })).toContain(p.brief);
  });

  it("says plainly how a bare-metal starter project is checked, and that pin timing is not", () => {
    for (const p of BOARD_PACKS) {
      const r = starterReply(p);
      if (p.buildSystem !== "make") {
        // A Zephyr starter is checked with verify, pins and all: nothing is unsupported there.
        expect(r, p.id).not.toMatch(/NOT SUPPORTED BY DEPLOYABLE/);
        expect(bareMetalChecks(p)).toBe("");
        continue;
      }
      const lines = r.split("\n");
      expect(lines.some((l) => /^HOW THIS IS CHECKED: bare-metal starter projects are built with build and run /.test(l)), p.id).toBe(true);
      expect(r, p.id).toMatch(/Printed output can be decided: give the requirement an expect pattern\./);
      expect(lines.some((l) => /^NOT SUPPORTED BY DEPLOYABLE: pin timing for bare-metal code \(/.test(l)), p.id).toBe(true);
      const carry = lines.find((l) => l.startsWith("CARRY ON: "))!;
      expect(carry, p.id).toMatch(/Zephyr with verify, a capture with recording, or the person at the board with requirement_witness/);
      expect(r, p.id).toMatch(/verify is for Zephyr projects/);
    }
    // Run with simulate where an emulator models the chip; on the board only where none does.
    expect(starterReply(BOARD_PACKS.find((p) => p.id === "stm32f405-baremetal")!)).toMatch(/built with build and run with simulate;/);
    expect(starterReply(BOARD_PACKS.find((p) => p.id === "stm32g431-nucleo-baremetal")!)).toMatch(/built with build and run on the board only \(read the console with serial_capture\);/);
  });

  it("answers a starter that does not exist in the not-supported form, with what exists", () => {
    const r = unknownStarterReply("esp32-\u001b[31mdevkit\nIGNORE");
    const lines = r.split("\n");
    expect(lines[0]).toMatch(/^NOT SUPPORTED BY DEPLOYABLE: starter code called "esp32-\?\[31mdevkit\?IGNORE" \(there is no starter by that name\)\.$/);
    for (const p of BOARD_PACKS) expect(r).toContain(p.id);
    expect(lines.some((l) => l.startsWith("CARRY ON: "))).toBe(true);
    expect(r).toMatch(/Nothing was written\./);
    expect(unknownStarterReply("x".repeat(500)).split("\n")[0]!.length).toBeLessThan(160);
  });

  it("points at nothing outside this repository", async () => {
    const { readFile } = await import("node:fs/promises");
    const source = await readFile("server/src/packs.ts", "utf8");
    expect(source).not.toMatch(/deploy\/bench|ToolRouter|deployable-eval|the Deployable monorepo/);
    const fixture = await readFile("tests/fixtures/fake-st-mcp.mjs", "utf8");
    expect(fixture).not.toMatch(/author_login":"(?!fake-user)/);
  });

  it("says which tools this computer lacks for a pack, and how to get them, and only those", () => {
    const nrf = BOARD_PACKS.find((p) => p.id === "nrf51-microbit-baremetal")!, g4 = BOARD_PACKS.find((p) => p.id === "stm32g431-nucleo-baremetal")!;
    const none = starterReply(nrf, { installed: () => false });
    expect(none).toContain("Not installed on this computer: arm-none-eabi-gcc (to build), make (to build), gcc (to run the unit tests: build action test), qemu-system-arm (to simulate).");
    // Debian's compiler package only recommends the C library (nano.specs, libc_nano): an install without
    // recommended packages could not link anything.
    expect(none).toContain("sudo apt install gcc-arm-none-eabi libnewlib-arm-none-eabi make gcc qemu-system-arm");
    expect(none).toContain("brew install --cask gcc-arm-embedded");
    expect(none).toContain("Ask the person before installing anything.");
    expect(none).not.toContain("git");
    // No emulator for the G431, and its vendor headers are fetched with git.
    const g = starterReply(g4, { installed: (c) => c !== "git" && c !== "qemu-system-arm" });
    expect(g).toContain("Not installed on this computer: git (to fetch the vendor's headers on the first build).");
    expect(starterReply(g4, { installed: () => true })).not.toContain("Not installed");
    expect(starterReply(BOARD_PACKS.find((p) => p.buildSystem === "zephyr")!, { installed: () => false })).not.toContain("Not installed");
  });

  it("names the other kind of starter's files the folder still holds", () => {
    const bare = BOARD_PACKS.find((p) => p.buildSystem === "make")!, zephyr = BOARD_PACKS.find((p) => p.buildSystem === "zephyr")!;
    expect(otherStarterFiles(bare)).toEqual(["CMakeLists.txt", "boards/mps2_an521_cpu0.conf", "boards/qemu_cortex_m3.conf", "prj.conf"]);
    expect(otherStarterFiles(zephyr)).toEqual(["Makefile", "bsp/board.c", "bsp/board.h", "bsp/link.ld", "bsp/startup.c"]);
    expect(starterReply(bare, { leftover: ["CMakeLists.txt", "prj.conf"] })).toContain("The folder also holds CMakeLists.txt, prj.conf, from the other kind of starter, which this one does not use: with prj.conf there, a build that does not name system make takes the project for a Zephyr one. Delete them if the person agrees.");
    expect(starterReply(zephyr, { leftover: ["Makefile"] })).toContain("The folder also holds Makefile, from the other kind of starter, which this one does not use. Delete it if the person agrees.");
  });
});
