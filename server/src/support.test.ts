import { describe, expect, it } from "vitest";
import { noSerialPortText, traceLimitText } from "./support.js";
import { contextAsks, hostLimits, installLimit, milliseconds, nearBoards, noResultFor, notSupportedText, outsideRun, reachOf, requirementReach, saysNotSupported, saysUnknownBoard, simBuildLimit, simBuildLimitText, unknownBoard, unmodelledInputs, unmodelledInputsText, unmodelledNames, unseenSettings, unseenSettingsText, zephyrInstallLimit } from "./support.js";

describe("the one form of a NOT SUPPORTED reply", () => {
  it("has the prefix, what there is instead, and a CARRY ON line that ends the same way every time", () => {
    const t = notSupportedText({ what: "building for \"bluepill\"", evidence: "Zephyr has no board of that name", scope: "board", instead: "The simulated run is not affected", carryOn: "ask the person" });
    const lines = t.split("\n");
    expect(lines[0]).toBe("NOT SUPPORTED BY DEPLOYABLE: building for \"bluepill\" (Zephyr has no board of that name).");
    expect(lines[1]).toBe("The simulated run is not affected.");
    expect(lines[2]).toBe("CARRY ON: ask the person. Record no result for it, and tell the person Deployable did not check it.");
    expect(saysNotSupported(t)).toBe(true);
    expect(saysNotSupported("The build failed.")).toBe(false);
  });
  it("names this machine, and 'yet' where a step would fix it", () => {
    expect(notSupportedText({ what: "x", limit: "machine", scope: "machine", instead: "a", carryOn: "b" })).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE: x\./);
    expect(notSupportedText({ what: "x", limit: "yet", scope: "machine", instead: "a", carryOn: "b" })).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE YET: x\./);
  });
});

describe("a board Zephyr does not know", () => {
  const boards = ["arduino_uno_r4", "arduino_nano_33_ble", "arduino_zero", "arduino_due", "arduino_mkrzero", "arduino_giga_r1", "nucleo_g431rb", "stm32_min_dev", "nrf52840dk", "rpi_pico", "blackpill_f411ce", "esp32_devkitc"];
  it("is told from the build's own words", () => {
    expect(saysUnknownBoard("No board named 'bluepill' found.\n\nPlease choose one of the following boards:\n")).toBe(true);
    expect(saysUnknownBoard("CMake Error at cmake/modules/boards.cmake:196 (message):\n  Invalid BOARD; see above.")).toBe(true);
    expect(saysUnknownBoard("src/main.c:3:1: error: expected ';'")).toBe(false);
  });
  it("suggests up to five names that share most with it", () => {
    const near = nearBoards("arduino_uno", boards);
    expect(near[0]).toBe("arduino_uno_r4");
    expect(near.length).toBeLessThanOrEqual(5);
    expect(near.every((n) => n.startsWith("arduino"))).toBe(true);
    expect(nearBoards("blackpill", boards)).toContain("blackpill_f411ce");
    expect(nearBoards("acme_widget_v2", boards)).toEqual([]);
  });
  it("keeps the simulated run and gives the image to the person", () => {
    const t = notSupportedText(unknownBoard("arduino_uno", "4.1.0", ["arduino_uno_r4", "arduino_zero"]));
    expect(t).toMatch(/^NOT SUPPORTED BY DEPLOYABLE: building for "arduino_uno" \(Zephyr 4\.1\.0, which Deployable builds with, has no board of that name; near names it has: arduino_uno_r4, arduino_zero\)\./);
    expect(t).toMatch(/simulated run is not affected/);
    expect(t).toMatch(/\nCARRY ON: if the person's board is one of those names, ask them and call again/);
  });
});

describe("what a failed build for the pretend board failed on", () => {
  it("a device alias the pretend board lacks, with the pretend sensors' names to use where it is a sensor", () => {
    const l = simBuildLimit("/w/src/main.c:9:35: error: '__device_dts_ord_DT_N_ALIAS_bme280_ORD' undeclared here (not in a function)");
    expect(l).toEqual({ kind: "device", name: "bme280", as: "DT_ALIAS(bme280)" });
    const t = simBuildLimitText(l!);
    expect(t).toMatch(/^NOT SUPPORTED BY DEPLOYABLE \(simulated run\): the device bme280 \(DT_ALIAS\(bme280\)\)\./);
    expect(t).toContain("#if DT_HAS_ALIAS(bme280)");
    expect(t).toMatch(/\nCARRY ON: if bme280 is a sensor .*ambient_temp0, .*accel0/);
  });
  it("a pretend sensor's own name is a part of the board, not a limit", () => {
    expect(simBuildLimit("error: '__device_dts_ord_DT_N_ALIAS_ambient_temp0_ORD' undeclared here")).toBeUndefined();
    expect(unmodelledNames("DEVICE_DT_GET(DT_ALIAS(ambient_temp0)); DEVICE_DT_GET(DT_ALIAS(accel0)); DEVICE_DT_GET(DT_CHOSEN(zephyr_console));")).toEqual([]);
  });
  it("a chosen device; the chosen display is one the pretend board has", () => {
    const l = simBuildLimit("error: '__device_dts_ord_DT_N_CHOSEN_zephyr_canbus_ORD' undeclared");
    expect(l).toMatchObject({ kind: "device", name: "zephyr_canbus" });
    expect(simBuildLimitText(l!)).toContain("#if DT_HAS_CHOSEN(zephyr_canbus)");
    expect(simBuildLimit("error: '__device_dts_ord_DT_N_CHOSEN_zephyr_display_ORD' undeclared")).toBeUndefined();
  });
  it("a name of the pretend board itself is the program's to fix, not a limit", () => {
    expect(simBuildLimit("error: '__device_dts_ord_DT_N_ALIAS_led0_ORD' undeclared")).toBeUndefined();
    expect(simBuildLimit("error: '__device_dts_ord_DT_N_ALIAS_led5_ORD' undeclared")).toBeUndefined();
    expect(simBuildLimit("error: 'DT_N_ALIAS_led5_P_gpios_IDX_0_VAL_pin' undeclared here")).toBeUndefined();
    expect(simBuildLimit("src/main.c:4:2: error: unknown type name 'foo'")).toBeUndefined();
  });
  it("console input that does not link", () => {
    const l = simBuildLimit("/usr/bin/ld: app/libapp.a(main.c.obj): in function `main':\nmain.c:(.text+0x1c): undefined reference to `__device_dts_ord_18'");
    expect(l).toEqual({ kind: "console", name: "__device_dts_ord_18" });
    expect(simBuildLimitText(l!)).toMatch(/^NOT SUPPORTED BY DEPLOYABLE \(simulated run\): a device the pretend board describes but has no driver for .*a console that prints and can be typed into/s);
  });
  it("a display driver that needs SDL2 on this computer", () => {
    const l = simBuildLimit("CMake Error at /usr/share/cmake/Modules/FindPkgConfig.cmake:645 (message):\n  None of the required 'sdl2' found");
    expect(l).toEqual({ kind: "hostlib", name: "sdl2" });
    expect(simBuildLimitText(l!)).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE \(simulated run\): .*sdl2/);
  });
  it("an optional tool Zephyr goes on without is no limit: the program's own error stays the program's", () => {
    expect(simBuildLimit("-- Could NOT find Dtc (missing: DTC) (Required is at least version \"1.4.6\")\nsrc/main.c:4:2: error: unknown type name 'foo'")).toBeUndefined();
  });
  it("no C compiler on this computer", () => {
    expect(simBuildLimit("CMake Error: No CMAKE_C_COMPILER could be found.")).toMatchObject({ kind: "compiler" });
  });
});

describe("this computer", () => {
  it("Linux on x86-64 has no limits", () => expect(hostLimits("linux", "x64")).toEqual([]));
  it("macOS makes no simulated run, and still builds for the board", () => {
    const [run, trace] = hostLimits("darwin", "arm64");
    expect(notSupportedText(run!)).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE: simulated runs on macOS/);
    expect(run!.instead).toMatch(/still builds for the board and writes the page/);
    expect(trace!.what).toBe("the register trace");
  });
  it("Windows without WSL", () => expect(notSupportedText(hostLimits("win32", "x64")[0]!)).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE: Windows without WSL/));
  it("Linux on arm64 lacks only the register trace", () => expect(hostLimits("linux", "arm64").map((l) => l.what)).toEqual(["the register trace"]));
  it("an install with no network is 'yet', and names the host", () => {
    const l = installLimit("Cloning into 'zephyr'...\nfatal: unable to access 'https://github.com/zephyrproject-rtos/zephyr/': Could not resolve host: github.com\n");
    const t = notSupportedText(l!);
    expect(t).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE YET: /);
    expect(t).toContain("Could not resolve host: github.com");
    expect(t).toMatch(/Once this computer can reach github\.com, call verify again/);
  });
  it("a missing tool is named", () => {
    const t = notSupportedText(installLimit("Missing: ninja. Install it and run this again.")!);
    expect(t).toMatch(/lacks ninja/);
    expect(t).toMatch(/ninja must be installed/);
  });
  it("everything missing is named, with the command that installs it, which the person agrees to first", () => {
    const line = "Missing: cmake, ninja, gcc. Install it and run this again. The command: sudo apt-get install -y cmake ninja-build gcc";
    for (const l of [installLimit(line), zephyrInstallLimit(`Zephyr could not be installed: ${line}.`)]) {
      const t = notSupportedText(l!);
      expect(t).toMatch(/cmake, ninja, gcc must be installed/);
      expect(t).toContain("`sudo apt-get install -y cmake ninja-build gcc` (show them the command and run it only if they agree");
    }
  });
  it("other installer output is no such limit", () => expect(installLimit("Installed Zephyr 4.1.0")).toBeUndefined());
  it("what ensureZephyr reports is put in the same form", () => {
    const l = zephyrInstallLimit("Zephyr could not be installed: github.com could not be reached: its name was not resolved (no network, or a DNS or proxy problem).\n\nZephyr is not installed on this machine. Run: bash install-zephyr.sh");
    expect(notSupportedText(l!)).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE YET: the first simulated run on this computer \(.*github\.com could not be reached/);
    expect(zephyrInstallLimit("Simulated runs need Linux")).toBeUndefined();
  });
});

describe("the kinds of part a simulated run sees", () => {
  it("does not take the WiFi in a board's name for a radio asked for", () => {
    for (const t of ["a game for the Arduino giga r1 wifi with the display", "blink the LED of my Uno R4 WiFi", "a button on the Nano 33 BLE Sense", "a screen on the MKR WiFi 1010"]) expect(reachOf(t).unmodelled, t).toEqual([]);
    for (const t of ["connect the GIGA to WiFi", "on my GIGA R1 WiFi, send the count over wifi", "a BLE beacon on the Nano 33"]) expect(reachOf(t).unmodelled, t).toEqual(["a radio or network link"]);
  });
  it("an LED, a button, a printed line, an analogue input and PWM are modelled", () => {
    expect(reachOf("Blink led0 every 500 ms").unmodelled).toEqual([]);
    expect(reachOf("Blink led0 every 500 ms").modelled).toEqual(["a light or LED"]);
    expect(requirementReach("Print the ADC voltage every second when the button is pressed").verdict).toBe("modelled");
  });
  it("a sensor on a bus is the sensor, which a pretend one stands in for; the bus is no second part", () => {
    const r = requirementReach("Read the temperature from the BME280 over I2C every second");
    expect(r.verdict).toBe("modelled");
    expect(r.reach).toEqual({ modelled: ["an analogue input or sensor"], unmodelled: [] });
    expect(requirementReach("Turn the fan on when the accelerometer reads more than 2 g").verdict).toBe("modelled");
  });
  it("a bus with no sensor, screen or strip on it is not modelled", () => {
    const r = requirementReach("Write the count to the EEPROM over I2C every minute");
    expect(r.verdict).toBe("unsupported");
    expect(r.why).toMatch(/a device on an I2C or SPI bus/);
    expect(reachOf("Read the BME280 and show it on the SSD1306 over I2C")).toEqual({ modelled: ["a display", "an analogue input or sensor"], unmodelled: [] });
    expect(reachOf("Show the time from the DS3231 over I2C on the OLED").unmodelled).toContain("a device on an I2C or SPI bus");
  });
  it("typed commands are read by the pretend console, so they are modelled", () => {
    expect(requirementReach("Typing 'led on' on the console turns the LED on and prints OK").verdict).toBe("modelled");
    expect(reachOf("Echo each typed character back on the console").unmodelled).toEqual([]);
  });
  it("a touch screen is one the run touches", () => {
    for (const words of ["Go to the next page when the touchscreen is tapped", "A swipe to the left shows the next picture", "Pinching with two fingers zooms the map", "The coin is tossed when the screen is touched", "Tap the display to start"]) expect(reachOf(words), words).toMatchObject({ modelled: expect.arrayContaining(["a touch screen"]), unmodelled: [] });
  });
  it.each([
    ["Show the count on the 7-segment display", "a segment or character display"],
    ["Show the count on a 16x2 character LCD", "a segment or character display"],
    ["Count up when the touch pad is touched", "a touch pad"],
    ["Send a CAN frame with id 0x123 every 100 ms", "a CAN bus"],
    ["Enumerate as a USB HID keyboard", "USB"],
    ["Advertise over Bluetooth", "a radio or network link"],
    ["Keep the counter across resets in NVS", "stored settings"],
    ["Enter deep sleep between samples", "a low-power mode"],
    ["Feed the watchdog every 500 ms", "a watchdog"],
    ["Count the pulses of the rotary encoder", "an encoder"],
    ["Spin the stepper motor one turn", "a motor"],
  ])("%s: not modelled (%s)", (words, kind) => expect(reachOf(words).unmodelled).toContain(kind));
  it.each([
    ["Show the count on the OLED display", "a display"], ["Show the count on an SSD1306 over I2C", "a display"], ["Draw a gauge with LVGL on the ILI9341", "a display"],
    ["Set the WS2812 LED strip to red", "an addressable LED strip"], ["Run a rainbow around a ring of 12 NeoPixels", "an addressable LED strip"],
  ])("%s: modelled (%s)", (words, kind) => { const r = reachOf(words); expect(r.modelled).toContain(kind); expect(r.unmodelled).toEqual([]); });
  it("a segment display is not the screen of pixels a run has", () => expect(reachOf("Show the count on the 7-segment display").modelled).not.toContain("a display"));
  it("a requirement that speaks of both is mixed: the agent decides, by the rule's note", () => {
    expect(requirementReach("Read the BME280 over I2C and send the temperature in a CAN frame").verdict).toBe("mixed");
  });
  it("a time outside what a run measures cannot be decided by one", () => {
    expect(milliseconds("3600", "s")).toBe(3_600_000);
    expect(milliseconds("50 us")).toBeCloseTo(0.05);
    expect(outsideRun("500", "ms")).toBeUndefined();
    expect(outsideRun("3600", "s")).toMatch(/at most 600 s/);
    expect(outsideRun("50", "us")).toMatch(/steps of 0\.1 ms/);
    const r = requirementReach("Print a report every REPORT_PERIOD_S", [{ name: "REPORT_PERIOD_S", value: "3600", unit: "s" }]);
    expect(r.verdict).toBe("unsupported");
    expect(requirementReach("Blink the LED every PERIOD_MS", [{ name: "PERIOD_MS", value: "500", unit: "ms" }]).verdict).toBe("modelled");
  });
  it("words that ask something of an unmodelled part are not context; words that only describe are", () => {
    expect(contextAsks("show the temperature on the SSD1306 OLED")).toContain("a display");
    expect(contextAsks("I have a 128x64 OLED display")).toEqual([]);
    expect(contextAsks("a board with a USB port")).toEqual([]);
    expect(contextAsks("Zephyr on NUCLEO-G431RB")).toEqual([]);
  });
});

describe("what a run is given and what it never sees", () => {
  it("buttons, analogue inputs, the pretend sensors and the console can be driven, and nothing else", () => {
    expect(unmodelledInputs(["sw0", "ain1", "console", "ambient_temp0", "accel0.accel_z", "sensor1", "uart0", "can0"])).toEqual(["uart0", "can0"]);
    const t = unmodelledInputsText(["uart0"]);
    expect(t).toMatch(/^NOT SUPPORTED BY DEPLOYABLE \(simulated run\): the input "uart0"\./);
    expect(t).toContain("typed input goes to the console only: name it console");
    expect(t).toMatch(/\nCARRY ON: /);
  });
  it("a sensor and a console read are no longer settings whose effects go unseen; the async serial calls are", () => {
    expect(unseenSettings("CONFIG_SENSOR=y\nCONFIG_SHELL=y\nCONFIG_UART_INTERRUPT_DRIVEN=y\nCONFIG_CONSOLE_GETLINE=y\n")).toEqual([]);
    expect(unseenSettings("CONFIG_UART_ASYNC_API=y\n")[0]).toMatchObject({ setting: "CONFIG_UART_ASYNC_API" });
  });
  it("settings whose effects are never seen are named once each", () => {
    const found = unseenSettings("CONFIG_GPIO=y\nCONFIG_BT=y\nCONFIG_BT_PERIPHERAL=y\nCONFIG_I2C=y\n# CONFIG_CAN=y\nCONFIG_DISPLAY=n\n");
    expect(found).toEqual([{ what: "Bluetooth", setting: "CONFIG_BT" }, { what: "I2C devices", setting: "CONFIG_I2C" }]);
    expect(unseenSettingsText(found)).toMatch(/^NOT SUPPORTED BY DEPLOYABLE \(simulated run\): Bluetooth \(CONFIG_BT\), I2C devices \(CONFIG_I2C\)\./);
    expect(unseenSettingsText([])).toBe("");
  });
  it("devicetree names the pretend board lacks are found in the source, outside comments", () => {
    expect(unmodelledNames("#define LED DT_ALIAS(led0)\n// DT_ALIAS(old_thing)\nconst struct device *t = DEVICE_DT_GET(DT_ALIAS(bme280));\nDT_CHOSEN(zephyr_canbus); DT_CHOSEN(zephyr_display)")).toEqual(["bme280", "zephyr_canbus"]);
  });
  it("a result for a requirement Deployable cannot decide is refused in the same form", () => {
    expect(noResultFor("R2", "Temperature", "BME280 over I2C")).toMatch(/^NOT SUPPORTED BY DEPLOYABLE: a result for R2 \(Temperature: BME280 over I2C\)\.\n.*\nCARRY ON: .*requirement_witness/);
  });
});

describe("a register trace or a serial port that is not to be had", () => {
  it("tells a limit of Deployable from one of this computer, and leaves a trace that went wrong alone", () => {
    expect(traceLimitText("the tracer has no CM55 core")).toMatch(/^NOT SUPPORTED BY DEPLOYABLE: the register trace of this chip \(the tracer has no CM55 core; the tracer runs Arm Cortex-M0/);
    expect(traceLimitText("the emulator (Renode) could not be installed: The register trace needs Linux on x86-64")).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE: the register trace/);
    expect(traceLimitText("no SVD for this chip: not found, and not every source could be asked (could not reach www.keil.com)")).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE YET: /);
    expect(traceLimitText("no SVD for this chip: not found in any source")).toMatch(/^NOT SUPPORTED BY DEPLOYABLE: the register trace of this chip \(Deployable reads chips from Arm CMSIS packs/);
    expect(traceLimitText("the image stopped at a fault")).toBe("");
  });
  it("a port that is not there means no board is attached here", () => {
    const t = noSerialPortText("/dev/ttyACM0", "ENOENT: no such file or directory, open '/dev/ttyACM0'");
    expect(t).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE: reading the board's serial port \(\/dev\/ttyACM0 could not be opened/);
    expect(t).toMatch(/\nCARRY ON: .*requirement_witness/);
  });
});

describe("an emulated run that cannot be made", () => {
  it("says an emulator that is not on this computer as a limit of the computer", async () => {
    const { noEmulatorText, noEmulatedRunText } = await import("./support.js");
    const q = noEmulatorText("qemu-system-arm", "spawn qemu-system-arm ENOENT");
    expect(q).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE: emulated runs on QEMU \(qemu-system-arm could not be started here: spawn qemu-system-arm ENOENT\)\./);
    expect(q).toContain("apt install qemu-system-arm");
    expect(q).toContain("Nothing was run or recorded.");
    expect(q).toMatch(/\nCARRY ON: .*ask before installing anything/);
    expect(noEmulatorText("renode", "spawn renode ENOENT.")).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE: emulated runs on Renode \(renode could not be started here: spawn renode ENOENT\)\./);
    const none = noEmulatedRunText("STM32G431 (NUCLEO-G431RB)", "stm32g431-nucleo-baremetal");
    expect(none).toMatch(/^NOT SUPPORTED BY DEPLOYABLE: an emulated run of the STM32G431 \(NUCLEO-G431RB\) \(no emulator Deployable uses models this chip; this folder holds the starter stm32g431-nucleo-baremetal\)\./);
    expect(none).toContain("The program runs on the board only. Nothing was run or recorded.");
    expect(none).toMatch(/\nCARRY ON: .*serial_capture.*requirement_witness/);
  });
});

describe("what a simulated run needs of this computer", () => {
  it("names the programs that are missing, before any code is written", async () => {
    const { missingToolsLimit, runToolsMissing } = await import("./support.js");
    // Deployable's own Zephyr brings Python, CMake and Ninja itself; one the person set up is built with theirs.
    expect(runToolsMissing(true, () => false)).toEqual(["gcc", "git", "curl"]);
    expect(runToolsMissing(true, (t) => t === "wget")).toEqual(["gcc", "git"]);
    expect(runToolsMissing(false, () => false)).toEqual(["gcc", "git", "cmake", "ninja", "python3"]);
    expect(runToolsMissing(true, () => true)).toEqual([]);
    expect(missingToolsLimit([])).toBeUndefined();
    const t = notSupportedText(missingToolsLimit(["gcc", "ninja"])!);
    expect(t).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE YET: simulated runs \(gcc, ninja are not installed on this computer, and a simulated run needs them\)\./);
    expect(t).toMatch(/\nCARRY ON: .*ask before installing anything on this computer; call verify once they are there/);
    expect(notSupportedText(missingToolsLimit(["git"])!)).toContain("git is not installed on this computer, and a simulated run needs it");
  });

  it("gives the command that installs them, for the package manager this computer has", async () => {
    const { missingToolsLimit, installWith } = await import("./support.js");
    const only = (manager: string) => (t: string) => t === manager;
    expect(installWith(["gcc", "git"], only("apt-get"))).toBe("sudo apt-get install -y gcc libc6-dev git");
    expect(installWith(["ninja", "python3"], only("apt-get"))).toBe("sudo apt-get install -y ninja-build python3 python3-venv");
    expect(installWith(["gcc"], only("dnf"))).toBe("sudo dnf install -y gcc");
    expect(installWith(["python3"], only("pacman"))).toBe("sudo pacman -S --needed python");
    expect(installWith(["git"], only("zypper"))).toBe("sudo zypper install -y git");
    expect(installWith(["cmake"], only("brew"))).toBe("brew install cmake");
    expect(installWith(["git"], () => false)).toBeUndefined();
    const t = notSupportedText(missingToolsLimit(["gcc"], "sudo apt-get install -y gcc libc6-dev")!);
    expect(t).toMatch(/gcc is missing and that `sudo apt-get install -y gcc libc6-dev` installs it \(run it only if they agree; where it asks for a password, they run it themselves\)/);
  });

  it("takes a Zephyr of 3.7 or later, and says an older tree or a folder that is none", async () => {
    const { zephyrTreeLimit } = await import("./support.js");
    expect(zephyrTreeLimit("4.1.0", "/z")).toBeUndefined();
    expect(zephyrTreeLimit("3.7.0", "/z")).toBeUndefined();
    expect(zephyrTreeLimit("10.0.0", "/z")).toBeUndefined();
    const old = notSupportedText(zephyrTreeLimit("3.5.0", "/opt/zephyr")!);
    expect(old).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE: simulated runs with Zephyr 3\.5\.0 \(ZEPHYR_BASE is \/opt\/zephyr; the simulated board Deployable uses needs Zephyr 3\.7 or later\)\./);
    expect(old).toContain("without ZEPHYR_BASE set and Deployable uses its own Zephyr");
    expect(old).toContain("Nothing was run, decided or recorded.");
    expect(notSupportedText(zephyrTreeLimit(undefined, "/tmp/x")!)).toMatch(/simulated runs with this Zephyr tree \(ZEPHYR_BASE is \/tmp\/x, which has no VERSION file/);
  });
});
