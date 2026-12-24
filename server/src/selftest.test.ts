import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { BOARD_PACKS, type BoardPack } from "./packs.js";
import { selfTest, tickTiming, ticksOf } from "./selftest.js";

const has = (cmd: string) => spawnSync("sh", ["-c", `command -v ${cmd}`]).status === 0;
const lines = (from: number, step: number, n: number) => Array.from({ length: n }, (_, i) => `tick ${from + i} at ${(from + i) * step} ms`).join("\r\n");

describe("tickTiming (PK-5)", () => {
  // The check application's own count reads the same however fast its tick runs: only an outside clock tells.
  it("reads the tick lines of a run's output", () => {
    expect(ticksOf(`boot ok\r\n${lines(1, 200, 3)}\r\ndone\r\n`)).toEqual([{ n: 1, ms: 200 }, { n: 2, ms: 400 }, { n: 3, ms: 600 }]);
  });

  it("passes a tick that keeps time with the lines' arrival, and fails one ten times too fast", () => {
    const ticks = ticksOf(lines(1, 200, 12));
    expect(tickTiming(ticks.map((t) => ({ ...t, at: 1000 + t.ms }))).ok).toBe(true);
    const fast = tickTiming(ticks.map((t) => ({ ...t, at: 1000 + t.ms / 10 })));
    expect(fast.ok).toBe(false);
    expect(fast.detail).toContain("10.00x the emulator's clock");
    expect(tickTiming(ticks.map((t) => ({ ...t, at: 1000 + t.ms * 2 }))).ok).toBe(false);
  });

  it("times a Renode run by how far the count got in the emulator's own time", () => {
    expect(tickTiming(ticksOf(lines(1, 200, 14)), 3000)).toMatchObject({ ok: true });
    const fast = tickTiming(ticksOf(lines(1, 200, 67)), 3000);
    expect(fast).toMatchObject({ ok: false });
    expect(fast.detail).toContain("the count reached 13400 ms in a 3000 ms run");
  });

  it("fails tick lines that do not count up by 200 ms, and says when there is no clock to time them by", () => {
    expect(tickTiming(ticksOf("tick 1 at 200 ms\ntick 2 at 210 ms\ntick 3 at 220 ms")).ok).toBe(false);
    expect(tickTiming([]).ok).toBe(false);
    expect(tickTiming(ticksOf(lines(1, 200, 3)))).toEqual({ ok: true, detail: "tick not timed: no clock to time it against" });
  });
});

describe("selfTest (PK-5)", () => {
  const ready = has("arm-none-eabi-gcc") && has("make");
  const f100 = BOARD_PACKS.find((p) => p.id === "stm32f100-baremetal")!;
  const f405 = BOARD_PACKS.find((p) => p.id === "stm32f405-baremetal")!;
  /** A pack whose tick runs ten times too fast: its own lines still read "tick 3 at 600 ms". */
  const broken: BoardPack = {
    ...f100, id: "f100-fast-tick", name: "F100 with a fast tick", emulators: { qemu: f100.emulators.qemu! },
    files: { ...f100.files, "bsp/board.c": f100.files["bsp/board.c"]!.replace("s_per_ms = TICK_HZ / 1000u;", "s_per_ms = TICK_HZ / 10000u;") },
  };

  it.runIf(ready && has("qemu-system-arm"))("fails a pack whose tick runs fast on QEMU, and passes the pack as it is", async () => {
    expect(broken.files["bsp/board.c"]).not.toBe(f100.files["bsp/board.c"]);
    const log: string[] = [];
    expect(await selfTest((l) => log.push(l), { packs: [broken, { ...f100, emulators: { qemu: f100.emulators.qemu! } }] })).toBe(false);
    const line = (name: string) => log.find((l) => l.includes(`${name}: QEMU`)) ?? "";
    const rate = (l: string) => Number(/\((\d+\.\d\d)x the emulator's clock\)/.exec(l)?.[1]);
    expect(line("F100 with a fast tick")).toMatch(/FAIL .*the tick does not keep time: /);
    // Ten times too fast; a busy computer only slows QEMU's tick, so the margins hold under load.
    expect(rate(line("F100 with a fast tick"))).toBeGreaterThan(3);
    expect(line(f100.name)).toMatch(/ran on stm32vldiscovery; \d+ ms of ticks in \d+ ms/);
    expect(rate(line(f100.name))).toBeLessThan(1.25);
  }, 120_000);

  // Renode's platform runs SysTick at 72 MHz whatever the chip's clock: the pack times its tick from that there.
  it.runIf(ready && (has("renode") || has(`${process.env.HOME}/.deployable/renode/renode`)))("the STM32F405 pack keeps time on Renode", async () => {
    const log: string[] = [];
    await selfTest((l) => log.push(l), { packs: [{ ...f405, emulators: { renode: f405.emulators.renode! } }] });
    expect(log.find((l) => l.includes(`${f405.name}: Renode`))).toMatch(/PASS .*the count reached \d+ ms in a 3000 ms run \((0\.9\d|1\.0\d)x the emulator's clock\)/);
  }, 180_000);

  // Zephyr counts time by a 168 MHz SysTick on this board: without telling Renode so, its tick runs at 0.40x.
  it("tells Renode the STM32F4 Discovery's 168 MHz SysTick", () => {
    const disco = BOARD_PACKS.find((p) => p.id === "zephyr-stm32f4-disco")!;
    expect(disco.emulators.renode).toMatchObject({ platform: "platforms/boards/stm32f4_discovery-kit.repl", systickHz: 168_000_000 });
  });

  it.runIf(ready && (has("renode") || has(`${process.env.HOME}/.deployable/renode/renode`)))("the Zephyr STM32F4 Discovery pack keeps time on Renode", async () => {
    const disco = BOARD_PACKS.find((p) => p.id === "zephyr-stm32f4-disco")!;
    const log: string[] = [];
    await selfTest((l) => log.push(l), { packs: [{ ...disco, emulators: { renode: disco.emulators.renode! } }] });
    // Without Zephyr on this computer the build is skipped and there is no Renode line to check.
    const line = log.find((l) => l.includes(`${disco.name}: Renode`));
    if (line) expect(line).toMatch(/PASS .*the count reached \d+ ms in a 3000 ms run \((0\.9\d|1\.0\d)x the emulator's clock\)/);
  }, 900_000);
});
