import { existsSync } from "node:fs";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { boardAbout, boardDeclares, boardFileText, boardText, buildSignature, firmwareFor, lessonOfBuild, noteBuildFailure, overlayFile, settingsAdded, traceText } from "./target.js";

const TREE = path.join(os.homedir(), ".deployable", "zephyr", "ws", "zephyr");
const hasTree = existsSync(path.join(TREE, "boards"));

// The shape of a real board file: one LED, one button, a PWM LED, no analogue input for the program.
const DTS = `
/ {
	chosen { zephyr,console = &lpuart1; };
	leds { green_led: led_0 { gpios = <&gpioa 5 GPIO_ACTIVE_HIGH>; }; };
	aliases {
		led0 = &green_led;
		/* led1 = &none; */
		mcuboot-led0 = &green_led;
		pwm-led0 = &green_pwm_led;
		sw0 = &user_button;
		watchdog0 = &iwdg;
	};
};`;

describe("what a board declares", () => {
  it("is read from its aliases, and a commented-out name does not count", () => {
    const d = boardDeclares(DTS);
    expect(d.has).toEqual(["led0", "sw0", "pwm-led0"]);
    expect(d.lacks).toContain("led1");
    expect(d.analogue).toBe(false);
    const t = boardText("nucleo_g431rb", d);
    expect(t).toContain("does not declare led1, led2, led3, sw1, pwm_led1");
    expect(t).toContain("an analogue input");
    expect(t).toContain("boards/nucleo_g431rb.overlay");
  });
  it("sees an analogue input given to the program", () => {
    expect(boardDeclares(`/ { zephyr,user { io-channels = <&adc1 1>; }; };`).analogue).toBe(true);
  });
  it("names the overlay file as Zephyr looks for it for that board", () => {
    expect(overlayFile("nucleo_g431rb")).toBe("boards/nucleo_g431rb.overlay");
    expect(overlayFile("nrf5340dk/nrf5340/cpuapp")).toBe("boards/nrf5340dk_nrf5340_cpuapp.overlay");
    expect(overlayFile("rpi_pico/rp2040/w")).toBe("boards/rpi_pico_rp2040_w.overlay");
    expect(overlayFile("nrf9160dk@0.14.0/nrf9160/ns")).toBe("boards/nrf9160dk_nrf9160_ns.overlay");
    // The form that leaves the chip out gets the short name Zephyr also reads, not one with a doubled _.
    expect(overlayFile("nrf5340dk//cpuapp")).toBe("boards/nrf5340dk_cpuapp.overlay");
    expect(boardText("nrf5340dk/nrf5340/cpuapp", boardDeclares(DTS))).toContain("write boards/nrf5340dk_nrf5340_cpuapp.overlay");
  });
});

describe.skipIf(!hasTree)("a board's own file in the Zephyr tree", () => {
  const declares = (board: string) => { const t = boardFileText(TREE, board); return t === undefined ? undefined : boardDeclares(t).has; };
  it("is the one for the processor and variant named", () => {
    // Each core of a two-core chip has its own file: the network core's, not the application core's.
    expect(declares("nrf5340dk/nrf5340/cpuapp")).toEqual(expect.arrayContaining(["led0", "sw0"]));
    expect(boardFileText(TREE, "nrf5340dk/nrf5340/cpunet")).toMatch(/nrf5340_cpunet_qkaa\.dtsi/);
    expect(boardFileText(TREE, "nrf5340dk/nrf5340/cpuapp")).not.toMatch(/nrf5340_cpunet_qkaa\.dtsi/);
    // The M7 core's file declares a button and a PWM LED; the M4 core's (first by name) only an LED.
    expect(declares("nucleo_h745zi_q/stm32h745xx/m7")).toEqual(["led0", "sw0", "pwm-led0"]);
    expect(declares("nucleo_h745zi_q/stm32h745xx/m4")).toEqual(["led0"]);
    expect(boardFileText(TREE, "rpi_pico/rp2040/w")).toMatch(/rpi_pico_rp2040_w|cyw43|wifi/i);
  });
  it("is found for a board whose folder has another name", () => {
    expect(declares("arduino_nano_33_ble")).toContain("led0");
    expect(declares("bbc_microbit_v2")).toContain("sw0");
    expect(declares("qemu_cortex_m3")).toEqual([]);
  });
  it("is said to be unknown, with the reason, where the name picks no file", () => {
    expect(boardAbout(TREE, "nrf5340dk")).toMatch(/more than one processor/);
    expect(boardAbout(TREE, "no_such_board")).toMatch(/no board of that name/);
    expect(boardAbout(TREE, "nucleo_g431rb")).toMatch(/^BOARD nucleo_g431rb: its own file declares/);
  });
});

describe("the firmware file for the person", () => {
  const build = async (files: Record<string, string>) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "target-"));
    await mkdir(path.join(dir, "build", "zephyr"), { recursive: true });
    for (const [name, text] of Object.entries(files)) await writeFile(path.join(dir, "build", "zephyr", name), text);
    return dir;
  };
  it("is the UF2 file for a board with a UF2 bootloader drive", async () => {
    const dir = await build({ "zephyr.uf2": "u", "zephyr.bin": "b", "runners.yaml": "flash-runner: uf2\nrunners:\n- openocd\n- uf2\nargs:\n  uf2:\n    - --board-id=RPI-RP2\n" });
    const f = await firmwareFor(dir, "rpi_pico");
    expect(path.basename(f!.file)).toBe("zephyr.uf2");
    expect(f!.how).toMatch(/BOOTSEL.*drive named RPI-RP2/);
  });
  it("is the board's own bootloader's file, with no drive to copy onto, where it has none", async () => {
    const dir = await build({ "zephyr.bin": "b", "zephyr.elf": "e", "runners.yaml": "flash-runner: esp32\nrunners:\n- esp32\n" });
    const f = await firmwareFor(dir, "esp32_devkitc_wroom/esp32/procpu");
    expect(path.basename(f!.file)).toBe("zephyr.bin");
    expect(f!.how).toMatch(/no USB drive.*esptool/);
    // A bare .bin is no use to esptool without the address it goes at: the hand-off says so.
    expect(f!.how).toMatch(/flash address/);
  });
  it("is the .hex a debugger's drive takes, for a board programmed by a probe", async () => {
    const dir = await build({ "zephyr.hex": "h", "zephyr.bin": "b", "runners.yaml": "flash-runner: stm32cubeprogrammer\nrunners:\n- stm32cubeprogrammer\n- openocd\n" });
    const f = await firmwareFor(dir, "nucleo_g431rb");
    expect(path.basename(f!.file)).toBe("zephyr.hex");
    expect(f!.how).toMatch(/USB drive/);
  });
  it("is nothing before a build for the board made one", async () => {
    expect(await firmwareFor(await mkdtemp(path.join(os.tmpdir(), "target-")), "nucleo_g431rb")).toBeUndefined();
  });
});

describe("a build fix that worked", () => {
  // The first error of a real failed build for a board with no analogue input.
  const REPORT = `$ west build -p auto -b nucleo_g431rb -d build .\n[exit code 1, 36.1 s]\n/root/.deployable/zephyr/ws/zephyr/include/zephyr/devicetree.h:3172:62: error: pasting ")" and "_P_" does not give a valid preprocessing token\n 3172 | x`;
  it("is named without the machine's paths or line numbers", () => {
    expect(buildSignature(REPORT)).toBe(`devicetree.h: error: pasting ")" and "_P_" does not give a valid preprocessing token`);
  });
  it("is kept with the settings lines that were added, and only once", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "target-"));
    await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\nCONFIG_ADC=y\n");
    await writeFile(path.join(dir, "CMakeLists.txt"), "project(x)\n");
    await noteBuildFailure(dir, "nucleo_g431rb", REPORT);
    await mkdir(path.join(dir, "boards"));
    await writeFile(path.join(dir, "boards", "nucleo_g431rb.overlay"), "/ {\n\tzephyr,user { io-channels = <&adc1 1>; };\n};\n");
    const lesson = await lessonOfBuild(dir, "nucleo_g431rb");
    expect(lesson?.text).toContain("boards/nucleo_g431rb.overlay (new file)");
    expect(lesson?.text).toContain("io-channels = <&adc1 1>");
    expect(lesson?.text).not.toContain("CONFIG_GPIO");
    expect(await lessonOfBuild(dir, "nucleo_g431rb")).toBeUndefined();
  });
  it("is not noted for a folder that has no project yet", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "target-"));
    await noteBuildFailure(dir, "nucleo_g431rb", REPORT);
    await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\n");
    expect(await lessonOfBuild(dir, "nucleo_g431rb")).toBeUndefined();
  });
  it("is not kept when only the program changed", () => {
    expect(settingsAdded({ "prj.conf": "CONFIG_GPIO=y" }, { "prj.conf": "CONFIG_GPIO=y\n" })).toBe("");
  });
  const project = async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "target-"));
    await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\n");
    await writeFile(path.join(dir, "CMakeLists.txt"), "project(x)\n");
    await mkdir(path.join(dir, "src"));
    await writeFile(path.join(dir, "src", "main.c"), "int main(void) { return 0; }\n");
    return dir;
  };
  it("is not noted for a failure no settings line fixes: a missing compiler, or the program's own error", async () => {
    for (const report of [
      `$ west build -p auto -b nucleo_g431rb -d build .\n[exit code 1, 3.0 s]\nCMake Error at /z/cmake/modules/FindZephyr-sdk.cmake:159 (find_package):\n  Could not find a package configuration file provided by "Zephyr-sdk"`,
      `$ west build -p auto -b nucleo_g431rb -d build .\n[exit code 1, 3.0 s]\n/p/src/main.c:1:30: error: expected ';' before '}' token`,
    ]) {
      const dir = await project();
      await noteBuildFailure(dir, "nucleo_g431rb", report);
      await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\nCONFIG_LOG=y\n");
      expect(await lessonOfBuild(dir, "nucleo_g431rb")).toBeUndefined();
    }
  });
  it("is not kept when the program changed as well as the settings", async () => {
    // With the program left as it was, the same steps keep the lesson: what follows tests the program's change alone.
    const same = await project();
    await noteBuildFailure(same, "nucleo_g431rb", REPORT);
    await writeFile(path.join(same, "prj.conf"), "CONFIG_GPIO=y\nCONFIG_ADC=y\n");
    expect(await lessonOfBuild(same, "nucleo_g431rb")).toMatchObject({ text: expect.stringContaining("CONFIG_ADC=y") });
    const dir = await project();
    await noteBuildFailure(dir, "nucleo_g431rb", REPORT);
    await writeFile(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\nCONFIG_ADC=y\n");
    await writeFile(path.join(dir, "src", "main.c"), "int main(void) { return 1; }\n");
    expect(await lessonOfBuild(dir, "nucleo_g431rb")).toBeUndefined();
  });
});

describe("the account of a register trace", () => {
  it("names the peripherals written and says it is not a run on the board", () => {
    const t = traceText("nucleo_g431rb", { ran: true, seconds: 0.2, written: { "RCC.CR": {}, "GPIOA.MODER": {}, "GPIOA.BSRR": {} }, assumedWaits: [{ name: "RCC.CR" }] });
    expect(t).toContain("wrote registers of: RCC, GPIOA.");
    expect(t).toContain("not a run on the board");
    expect(t).toContain("Waits on RCC.CR were taken to end");
  });
  it("says why when nothing was traced", () => {
    expect(traceText("b", { ran: false, reason: "the emulator (Renode) is not installed on this bench" })).toContain("Not traced: the emulator");
  });
});
