import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compareRuns, differencesText, existingText, isProject, memoryOf, memoryText, projectsIn, readExisting } from "./existing.js";
import type { SignalRun } from "./signals.js";

const folder = async (files: Record<string, string>) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "existing-"));
  for (const [f, text] of Object.entries(files)) { await mkdir(path.dirname(path.join(dir, f)), { recursive: true }); await writeFile(path.join(dir, f), text); }
  return dir;
};
const blink = (ms: number, n = 10, skew = 0): SignalRun => ({ seconds: 5, inputs: [], lines: [], pins: Array.from({ length: n }, (_, i) => ({ name: "led0", ms: i * ms + (i % 2 ? skew : 0), level: ((i + 1) % 2) as 0 | 1 })) });

describe("code that is already there", () => {
  it("is read: framework, files, board and what it uses", async () => {
    const dir = await folder({ "CMakeLists.txt": "find_package(Zephyr REQUIRED)\n", "prj.conf": "CONFIG_GPIO=y\n", "boards/rpi_pico.overlay": "", "src/main.c": "int main(void) { DT_ALIAS(led0); DT_ALIAS(sw0); }\n", "build/junk.c": "x\n" });
    const e = await readExisting(dir);
    expect(e.framework?.id).toBe("zephyr");
    expect(e.sources.map((s) => s.file)).toEqual(["src/main.c"]);
    expect(e.boards.map((b) => b.name)).toEqual(["rpi_pico"]);
    expect(existingText(e)).toMatch(/led0/);
  });
  it("is found in the folders below, where the folder itself is no project", async () => {
    const dir = await folder({ "one/lamp.ino": "void setup() {}\nvoid loop() {}\n", "notes/readme.txt": "" });
    expect(await isProject(dir)).toBe(false);
    expect(await projectsIn(dir)).toEqual(["one"]);
  });
  it("does the same when its times move by less than the tolerance, and not when they move by more", () => {
    expect(compareRuns(blink(500), blink(500, 10, 2))).toMatchObject([{ signal: "led0", same: true }]);
    const [d] = compareRuns(blink(500), blink(250));
    expect(d).toMatchObject({ signal: "led0", same: false });
    expect(differencesText([d!], "E2", { seconds: 5 })).toMatch(/CHANGED led0: .*500.* -> .*250/);
  });
  it("shows a signal that stopped and one that is new", () => {
    const before = { ...blink(500), lines: [{ ms: 1, text: "ready" }] };
    const after = { ...blink(500), lines: [{ ms: 1, text: "ready now" }] };
    expect(compareRuns(before, after).find((x) => x.signal === "printed lines")?.same).toBe(false);
    expect(compareRuns(blink(500), { ...blink(500), pins: [] }).find((x) => x.signal === "led0")?.same).toBe(false);
  });
  it("has its size compared for the same board only", () => {
    const report = "Memory region         Used Size  Region Size  %age Used\n           FLASH:       17304 B      2096896 B      0.83%\n             RAM:        4008 B       264 KB      1.48%\n";
    const now = memoryOf(report);
    expect(now).toMatchObject({ FLASH: 17304, RAM: 4008 });
    expect(memoryText({ board: "a", used: { ...now, FLASH: 16304 } }, "a", now)).toMatch(/FLASH/);
    expect(memoryText({ board: "b", used: now }, "a", now)).not.toMatch(/the same/);
  });
  it("has every memory in its size, but none that is empty and no window onto the flash", () => {
    const row = (n: string, used: string) => `  | ${n.padStart(16)}:  ${used}      128 KB     20.00%`;
    const now = memoryOf([row("FLASH", "1794604 B"), row("ITCM", "0 B"), row("DTCM", "30976 B"), row("SRAM0", "0 B"), row("SDRAM1", "7825 KB"), row("irom0_0_seg", "900 B"), row("IDT_LIST", "0 B")].join("\n"));
    expect(now).toEqual({ FLASH: 1794604, ITCM: 0, DTCM: 30976, SRAM0: 0, SDRAM1: 7825 * 1024 });
    expect(memoryText(undefined, "a", now)).toBe("SIZE for a: FLASH 1752.5 KB, DTCM 30.3 KB, SDRAM1 7825.0 KB");
    // One that was used and now is not is a change.
    expect(memoryText({ board: "a", used: { ITCM: 512 } }, "a", { ITCM: 0 })).toContain("ITCM 512 bytes to 0 bytes");
  });
});
