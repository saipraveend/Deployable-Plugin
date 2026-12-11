import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { boardDeclares, boardText, buildSignature, lessonOfBuild, noteBuildFailure, settingsAdded, traceText } from "./target.js";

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
