import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { arduinoIsABoard, carryOnLines, frameworkNamed, frameworkOfFolder, isZephyrFolder, wantsZephyr } from "./framework.js";
import { BOARD_PACKS } from "./packs.js";

/** What a folder's own files say it is. Nothing is run: only names and the first part of a few files are read. */

async function folder(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "framework-"));
  for (const [rel, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), text);
  }
  return dir;
}
const of = async (files: Record<string, string>) => { const f = (await frameworkOfFolder(await folder(files)))?.framework; return f ? `${f.id}${f.weak ? "?" : ""}: ${f.words}` : undefined; };

describe("the framework a folder's files show", () => {
  it("is read from the build file each framework has", async () => {
    expect(await of({ "platformio.ini": "[env:uno]\n", "src/main.cpp": "#include <Arduino.h>\n" })).toBe("platformio: platformio.ini");
    expect(await of({ "blink/blink.ino": "", "blink.ino": "void setup(){}" })).toBe("arduino: blink.ino");
    expect(await of({ "src/sketch.ino": "void setup(){}" })).toBe("arduino: src/sketch.ino");
    expect(await of({ "sdkconfig.defaults": "CONFIG_X=y\n", "CMakeLists.txt": "project(app)\n" })).toBe("espidf: sdkconfig.defaults");
    expect(await of({ "CMakeLists.txt": "cmake_minimum_required(VERSION 3.16)\nproject(app)\n", "main/CMakeLists.txt": 'idf_component_register(SRCS "main.c")\n' })).toBe("espidf: idf_component_register in main/CMakeLists.txt");
    expect(await of({ "CMakeLists.txt": "include($ENV{IDF_PATH}/tools/cmake/project.cmake)\nproject(app)\n" })).toBe("espidf: ESP-IDF's project lines in CMakeLists.txt");
    expect(await of({ "CMakeLists.txt": "include(pico_sdk_import.cmake)\nproject(blink C CXX)\npico_sdk_init()\n" })).toBe("picosdk: pico_sdk_import in CMakeLists.txt");
    expect(await of({ "blinky.ioc": "Mcu.Name=STM32G431RBTx\n", "Makefile": "all:\n", "Core/Src/main.c": "int main(void){}" })).toBe("stm32cube: blinky.ioc");
    expect(await of({ "mbed_app.json": "{}", "main.cpp": '#include "mbed.h"\n' })).toBe("mbed: mbed_app.json");
    expect(await of({ "Cargo.toml": "[package]\n" })).toBe("rust: Cargo.toml");
  });

  it("is only hinted at by a script's name or a header a source includes", async () => {
    expect(await of({ "main.py": "print(1)\n" })).toBe("micropython?: main.py");
    expect(await of({ "code.py": "" })).toBe("circuitpython?: code.py");
    expect(await of({ "Makefile": "all:\n", "Core/Src/main.c": '#include "main.h"\n#include "stm32g4xx_hal.h"\n' })).toBe("stm32cube?: Core/Src/main.c includes stm32g4xx_hal.h");
    expect(await of({ "src/main.c": '#include "FreeRTOS.h"\n#include "task.h"\n' })).toBe("freertos?: src/main.c includes FreeRTOS.h");
    expect(await of({ "main/app.c": '#include "freertos/FreeRTOS.h"\n' })).toBe("espidf?: main/app.c includes freertos/FreeRTOS.h");
    expect(await of({ "src/main.c": "#include <pico/stdlib.h>\n" })).toBe("picosdk?: src/main.c includes pico/stdlib.h");
    expect(await of({ "src/main.cpp": "#include <Arduino.h>\n" })).toBe("arduino?: src/main.cpp includes Arduino.h");
  });

  it("is none for a Zephyr project, a plain C project or an empty folder", async () => {
    expect(await of({ "CMakeLists.txt": "find_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})\n", "prj.conf": "", "platformio.ini": "" })).toBeUndefined();
    // Zephyr's CMakeLists.txt before prj.conf is written is still Zephyr's.
    expect(await of({ "CMakeLists.txt": "find_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})\nproject(app)\n", "src/main.c": "#include <zephyr/kernel.h>\n" })).toBeUndefined();
    expect(await of({ "Makefile": "all:\n", "src/main.c": "#include <stdio.h>\nint main(void){return 0;}\n" })).toBeUndefined();
    expect(await of({})).toBeUndefined();
  });

  it("tells a Zephyr project from its files", async () => {
    expect(await isZephyrFolder(await folder({ "CMakeLists.txt": "project(app)\n", "prj.conf": "" }))).toBe(true);
    expect(await isZephyrFolder(await folder({ "CMakeLists.txt": "find_package(Zephyr REQUIRED)\n" }))).toBe(true);
    expect(await isZephyrFolder(await folder({ "CMakeLists.txt": "project(app)\n" }))).toBe(false);
    expect(await isZephyrFolder(await folder({ "prj.conf": "" }))).toBe(false);
  });
  it("takes Arduino for the board's maker unless the words ask for Arduino code", () => {
    for (const t of ["Write a game for the Arduino giga r1 wifi", "port it to Arduino Nano 33 BLE", "blink on my Arduino."]) expect(arduinoIsABoard([t]), t).toBe(true);
    for (const t of ["an Arduino sketch for the GIGA", "rewrite it in Arduino.", "move it to Arduino instead", "use the Arduino IDE", "make blink.ino"]) expect(arduinoIsABoard([t]), t).toBe(false);
  });
  it("never reads a source through a link, and knows Deployable's own starter", async () => {
    const outside = await folder({ "secret.c": "#include <Arduino.h>\n" });
    const dir = await folder({ "Makefile": "all:\n" });
    await mkdir(path.join(dir, "src"));
    await symlink(path.join(outside, "secret.c"), path.join(dir, "src", "main.c"));
    expect(await frameworkOfFolder(dir)).toBeUndefined();
    const pack = BOARD_PACKS.find((p) => p.id === "stm32f405-baremetal")!;
    expect(await frameworkOfFolder(await folder({ Makefile: "all:\n", "bsp/board.h": pack.files["bsp/board.h"]! }))).toEqual({ starter: "stm32f405-baremetal" });
  });

  it("says where it was read from, in the block a reply carries", () => {
    const words = carryOnLines({ ...frameworkNamed("platformio")!, words: "PlatformIO" });
    expect(words).toContain('(the request says "PlatformIO")');
    expect(words).toContain("as the person asked");
    const files = carryOnLines({ ...frameworkNamed("platformio")!, words: "platformio.ini", fromFiles: true });
    expect(files).toMatch(/^NOT SUPPORTED BY DEPLOYABLE: a simulated run of PlatformIO code \(this folder holds platformio\.ini\)/);
    expect(files).toContain("as this project already is");
    expect(wantsZephyr(["Blink an LED", "Zephyr please"])).toBe(true);
    expect(wantsZephyr(["Blink an LED without Zephyr"])).toBe(false);
  });
});
