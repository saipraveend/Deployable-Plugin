import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { BOARD_PACKS, leanBrief, type BoardPack } from "./packs.js";

const MAKE_PACKS = BOARD_PACKS.filter((p) => p.buildSystem === "make");
const ZEPHYR_PACKS = BOARD_PACKS.filter((p) => p.buildSystem === "zephyr");
const has = (cmd: string) => spawnSync("sh", ["-c", `command -v ${cmd}`]).status === 0;
// The make the Makefiles are run with: set DEPLOYABLE_TEST_MAKE to an old one (macOS's 3.81) to check them there.
const MAKE = process.env.DEPLOYABLE_TEST_MAKE ?? "make";
const HAS_MAKE = has(MAKE), HAS_GCC = has("gcc"), HAS_ARM = has("arm-none-eabi-gcc");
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

describe("LM3S6965 tick on QEMU (PK-4)", () => {
  it("times the tick from QEMU's 12.5 MHz when RCC holds QEMU's reset value, and from SystemCoreClock otherwise", () => {
    const c = MAKE_PACKS.find((p) => p.id === "lm3s6965-baremetal")!.files["bsp/board.c"]!;
    expect(c).toMatch(/#define SYSCTL_RCC\s+REG\(0x400FE060u\)/);
    expect(c).toMatch(/#define TICK_HZ\s+\(SYSCTL_RCC == 0x078E3AC0u \? 12500000u : SystemCoreClock\)/);
    // The definition comes before the tick code that uses it.
    expect(c.indexOf("#define TICK_HZ")).toBeLessThan(c.indexOf("#ifndef TICK_HZ"));
  });
});

describe("Zephyr brief (PK-6)", () => {
  it.each(ZEPHYR_PACKS.map((p) => [p.id, p] as const))("%s: allows prj.conf options and devicetree pins", (_, p) => {
    for (const brief of [p.brief, leanBrief(p)]) {
      expect(brief).not.toMatch(/Do not write or change them|Do not use drivers/);
      expect(brief).toContain("CONFIG_GPIO=y");
      expect(brief).toContain("DT_ALIAS(led0)");
      expect(brief).toContain("keep its console lines");
    }
  });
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

  it("the full brief and the Makefile name the cmsis target only where there is one", () => {
    for (const p of MAKE_PACKS) {
      const phony = /^\.PHONY:(.*)$/m.exec(p.files.Makefile!)![1]!;
      expect(phony.includes("cmsis"), p.id).toBe(hasCmsis(p));
      expect(/targets are [^.]*cmsis/.test(p.brief), p.id).toBe(hasCmsis(p));
      expect(p.brief.includes("vendor headers are fetched"), p.id).toBe(hasCmsis(p));
    }
  });
});
