import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { projectClockHz, renodeFailed } from "./simulate.js";

describe("a Renode run", () => {
  it("is not failed by a chip description that could not be downloaded, and is by any other error", () => {
    const svd = [
      "[ERROR] Failed to download from https://dl.antmicro.com/projects/renode/svd/STM32F40x.svd.gz, reason: server name resolution error (attempt 5/5)",
      "[ERROR] Download failed 5 times, aborting.",
    ].join("\n");
    expect(renodeFailed(svd)).toBe(false);
    expect(renodeFailed(`${svd}\n[ERROR] cpu: CPU abort [PC=0x0]`)).toBe(true);
    expect(renodeFailed("There was an error executing command 'sysbus LoadELF'")).toBe(true);
    // From a real run: the firmware was never loaded, and the run was recorded as passed.
    expect(renodeFailed(`${svd}\nCould not tokenize here:\nsysbus LoadELF @/home/me/my project/firmware.elf`)).toBe(true);
    expect(renodeFailed("[ERROR] Failed to download from https://example.com/firmware.elf, reason: gone")).toBe(true);
  });

  it("takes the core clock from the Zephyr build or the starter code, and says nothing where neither has it", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "clock-"));
    const elf = path.join(dir, "build", "zephyr", "zephyr.elf");
    expect(await projectClockHz(dir, elf)).toBeUndefined();
    await mkdir(path.join(dir, "bsp"));
    await writeFile(path.join(dir, "bsp", "board.c"), "#define CPU_HZ 16000000u\n");
    expect(await projectClockHz(dir, path.join(dir, "firmware.elf"))).toBe(16_000_000);
    await mkdir(path.dirname(elf), { recursive: true });
    await writeFile(path.join(path.dirname(elf), ".config"), "CONFIG_SYS_CLOCK_HW_CYCLES_PER_SEC=168000000\n");
    expect(await projectClockHz(dir, elf)).toBe(168_000_000);
  });
});
