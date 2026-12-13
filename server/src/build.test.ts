import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { countFindings } from "./analyze.js";
import { boardFilesChanged, buildFailureKind, ensureRenode, ensureToolchain, ensureZephyr, findZephyr, parseYaml, planBuild, planFlash, renodeOnPath, simulatedRunProblem, summarize, toolchainEnv, toolchainProblem, zephyrBoard } from "./build.js";
import { Engine, missingFlashTool } from "./engine.js";
import { FAULT, simulate } from "./simulate.js";

/**
 * Everything here runs without a network and without a compiler for any board: installers, compilers and emulators
 * are stood in for by small scripts in a temporary folder. The board tests read the Zephyr tree Deployable installs,
 * where this machine has one.
 */

const PLUGIN = path.resolve(__dirname, "..", "..", "plugin");
const TREE = path.join(os.homedir(), ".deployable", "zephyr", "ws", "zephyr");
const hasTree = existsSync(path.join(TREE, "boards")) && existsSync(path.join(TREE, "soc"));
const hasBash = process.platform !== "win32" && spawnSync("bash", ["-c", "true"]).status === 0;

const tmp = (name: string) => mkdtempSync(path.join(os.tmpdir(), `deployable-${name}-`));
const script = (file: string, body: string) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`); chmodSync(file, 0o755); return file; };

// Each test gets the environment it started with back: findZephyr and the installers' helpers set PATH and ZEPHYR_BASE.
const saved = { env: { ...process.env }, argv1: process.argv[1] };
/**
 * The PATH, with nothing on it that is a compiler for a board or Renode. A folder that holds one is replaced, not
 * dropped: the distribution's own Arm compiler (apt install gcc-arm-none-eabi) is in /usr/bin, beside bash and the
 * rest. Its stand-in holds a link to everything else in it.
 */
const HIDDEN = ["arm-none-eabi-gcc", "renode"];
const shadows = mkdtempSync(path.join(os.tmpdir(), "deployable-path-"));
const cleanPath = (saved.env.PATH ?? "").split(path.delimiter).map((dir, i) => {
  if (!HIDDEN.some((name) => existsSync(path.join(dir, name)))) return dir;
  const shadow = path.join(shadows, String(i));
  mkdirSync(shadow);
  for (const name of readdirSync(dir)) if (!HIDDEN.includes(name)) { try { symlinkSync(path.join(dir, name), path.join(shadow, name)); } catch { /* skipped */ } }
  return shadow;
}).join(path.delimiter);
let home: string;
beforeEach(() => {
  home = tmp("home");
  process.env.HOME = home;
  process.env.DEPLOYABLE_ZEPHYR_DIR = path.join(home, "own-zephyr");
  process.env.DEPLOYABLE_RENODE_DIR = path.join(home, "own-renode");
  delete process.env.ZEPHYR_TOOLCHAIN_VARIANT;
  delete process.env.ZEPHYR_SDK_INSTALL_DIR;
  delete process.env.GNUARMEMB_TOOLCHAIN_PATH;
  process.env.PATH = cleanPath;
});
afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved.env)) delete process.env[k];
  Object.assign(process.env, saved.env);
  process.argv[1] = saved.argv1!;
});

describe("the YAML of Zephyr's board and SoC files", () => {
  it("is read with its nesting, lists at the key's own indent, and quoted values", () => {
    const y = parseYaml(`board:
  name: nrf5340dk
  full_name: "micro:bit V2" # a comment
  socs:
  - name: 'nrf5340'
    variants:
    - name: 'ns'
      cpucluster: 'cpuapp'
  - name: other
`);
    expect(y).toEqual({ board: { name: "nrf5340dk", full_name: "micro:bit V2", socs: [{ name: "nrf5340", variants: [{ name: "ns", cpucluster: "cpuapp" }] }, { name: "other" }] } });
    expect(parseYaml("runners:\n- uf2\n- openocd\nargs:\n  uf2:\n    - --board-id=RPI-RP2\n")).toEqual({ runners: ["uf2", "openocd"], args: { uf2: ["--board-id=RPI-RP2"] } });
  });
});

describe.skipIf(!hasTree)("a board, as the Zephyr tree describes it", () => {
  const board = (name: string) => zephyrBoard(TREE, name);
  it("is found by the name in its board.yml, not its folder's, with the module its chip's drivers are in", () => {
    expect(board("nucleo_g431rb")).toMatchObject({ soc: "stm32g431xx", module: "hal_stm32", arch: "arm", toolchain: "arm-zephyr-eabi" });
    expect(board("blackpill_f411ce")?.module).toBe("hal_stm32");
    expect(board("arduino_nano_33_ble")).toMatchObject({ soc: "nrf52840", module: "hal_nordic" });
    expect(board("bbc_microbit_v2")).toMatchObject({ soc: "nrf52833", module: "hal_nordic" });
    expect(board("rpi_pico/rp2040/w")).toMatchObject({ soc: "rp2040", module: "hal_rpi_pico" });
    expect(board("nrf5340dk/nrf5340/cpuapp")).toMatchObject({ module: "hal_nordic", arch: "arm" });
    // The emulated Stellaris of QEMU is driven by Zephyr's own drivers: no module to fetch.
    expect(board("qemu_cortex_m3")).toMatchObject({ soc: "ti_lm3s6965", arch: "arm" });
    expect(board("qemu_cortex_m3")?.module).toBeUndefined();
    expect(board("esp32c3_devkitm")).toMatchObject({ arch: "riscv", toolchain: "riscv64-zephyr-elf" });
    expect(board("esp32_devkitc_wroom/esp32/procpu")).toMatchObject({ arch: "xtensa", toolchain: "xtensa-espressif_esp32_zephyr-elf" });
    expect(board("no_such_board")).toBeUndefined();
  });
  it("gets the devicetree file Zephyr picks for the name", () => {
    const dts = (name: string) => path.basename(board(name)?.dts ?? "none");
    expect(dts("nrf5340dk/nrf5340/cpunet")).toBe("nrf5340dk_nrf5340_cpunet.dts");
    expect(dts("rpi_pico/rp2040/w")).toBe("rpi_pico_rp2040_w.dts");
    expect(dts("rpi_pico")).toBe("rpi_pico.dts");
    expect(dts("arduino_nano_33_ble")).toBe("arduino_nano_33_ble.dts");
    expect(dts("bbc_microbit_v2")).toBe("bbc_microbit_v2.dts");
  });
  it("says when the name does not pick one processor", () => {
    expect(board("nrf5340dk")?.problem).toMatch(/more than one processor.*nrf5340dk\/nrf5340\/cpuapp/);
    expect(board("rpi_pico/rp2350")?.problem).toMatch(/not one of the names/);
    // A chip with one processor still needs it named, and is not said to have more than one.
    expect(board("apard32690")?.problem).toMatch(/must be named with its processor: apard32690\/max32690\/m4$/);
  });
  it("knows a variant of a variant, a chip its family lists directly, and the name that leaves the chip out", () => {
    expect(board("adafruit_feather_nrf52840/nrf52840/sense/uf2")).toMatchObject({ module: "hal_nordic" });
    expect(board("adafruit_feather_nrf52840/nrf52840/sense/uf2")?.problem).toBeUndefined();
    expect(path.basename(board("adafruit_feather_nrf52840/nrf52840/sense/uf2")?.dts ?? "")).toBe("adafruit_feather_nrf52840_nrf52840_sense_uf2.dts");
    // soc/adi/max32/soc.yml lists its SoCs under the family, with no series.
    expect(board("apard32690/max32690/m4")).toMatchObject({ soc: "max32690", module: "hal_adi", arch: "arm" });
    expect(board("apard32690/max32690/m4")?.problem).toBeUndefined();
    expect(board("nrf5340dk//cpuapp")).toMatchObject({ soc: "nrf5340", arch: "arm" });
    expect(path.basename(board("nrf5340dk//cpuapp")?.dts ?? "")).toBe("nrf5340dk_nrf5340_cpuapp.dts");
  });
  const python = path.join(TREE, "..", "..", "venv", "bin", "python");
  it.skipIf(!existsSync(python))("can be built as exactly the names Zephyr's own list gives, for every board in the tree", () => {
    const r = spawnSync(python, ["scripts/list_boards.py", "--arch-root", ".", "--board-root", ".", "--soc-root", ".", "--cmakeformat", "{NAME}|{QUALIFIERS}"], { cwd: TREE, env: { ...process.env, PYTHONPATH: path.join(TREE, "scripts") }, encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    const wrong: string[] = [];
    for (const line of r.stdout.split("\n").filter((l) => l.startsWith("NAME;"))) {
      const [name, quals] = line.split("|").map((f) => f.slice(f.indexOf(";") + 1));
      const want = quals!.split(";").filter(Boolean).map((q) => `${name}/${q}`).sort();
      const got = [...(board(name!)?.targets ?? [])].sort();
      if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${name}: ${got.join(",")} but Zephyr: ${want.join(",")}`);
      for (const t of want) if (board(t)?.problem) wrong.push(`${t}: ${board(t)!.problem}`);
    }
    expect(wrong).toEqual([]);
  });
});

describe("the compiler for a real board", () => {
  const sdk = (where: string, toolchain: string, version = where.match(/(\d+\.\d+\.\d+)$/)?.[1] ?? "0.17.0") => {
    mkdirSync(where, { recursive: true });
    writeFileSync(path.join(where, "sdk_version"), version);
    script(path.join(where, toolchain, "bin", `${toolchain}-gcc`), "exit 0");
    return where;
  };
  it.skipIf(!hasTree)("is said to be missing, with how to get it, where there is none", () => {
    process.env.ZEPHYR_BASE = TREE;
    const problem = toolchainProblem("nucleo_g431rb");
    expect(problem).toMatch(/No compiler for Arm chips/);
    expect(problem).toMatch(/simulated run does not need/);
    expect(problem).toMatch(/sdk install -H -t arm-zephyr-eabi/);
    expect(problem).toMatch(/arm-none-eabi-gcc/);
    expect(toolchainProblem("native_sim")).toBeUndefined();
    expect(toolchainProblem("esp32c3_devkitm")).toMatch(/RISC-V/);
  });
  it.skipIf(!hasTree)("is a Zephyr SDK that has the board's compiler, where one is", () => {
    process.env.ZEPHYR_BASE = TREE;
    const found = sdk(path.join(home, "zephyr-sdk-0.17.0"), "arm-zephyr-eabi");
    expect(toolchainProblem("nucleo_g431rb")).toBeUndefined();
    expect(toolchainEnv("nucleo_g431rb")).toEqual({ ZEPHYR_TOOLCHAIN_VARIANT: "zephyr", ZEPHYR_SDK_INSTALL_DIR: found });
    expect(planBuild("build", { system: "zephyr", board: "nucleo_g431rb" })[0]).toMatchObject({ env: { ZEPHYR_SDK_INSTALL_DIR: found } });
    // That SDK has no RISC-V compiler.
    expect(toolchainProblem("esp32c3_devkitm")).toMatch(/RISC-V/);
  });
  it.skipIf(!hasTree)("counts one Deployable's installer put in its own folder only once the installer marked it complete", () => {
    process.env.ZEPHYR_BASE = TREE;
    const own = process.env.DEPLOYABLE_ZEPHYR_DIR!;
    sdk(path.join(own, "zephyr-sdk-0.17.0"), "arm-zephyr-eabi");
    expect(toolchainProblem("nucleo_g431rb")).toMatch(/No compiler/);
    writeFileSync(path.join(own, ".installed-sdk-arm-zephyr-eabi"), "");
    expect(toolchainProblem("nucleo_g431rb")).toBeUndefined();
  });
  it.skipIf(!hasTree)("is the Arm GNU toolchain on the PATH for an Arm board, and only for one", () => {
    process.env.ZEPHYR_BASE = TREE;
    const bin = path.join(home, "gnu", "bin");
    script(path.join(bin, "arm-none-eabi-gcc"), "exit 0");
    process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
    expect(toolchainEnv("nucleo_g431rb")).toEqual({ ZEPHYR_TOOLCHAIN_VARIANT: "gnuarmemb", GNUARMEMB_TOOLCHAIN_PATH: path.join(home, "gnu") });
    expect(toolchainProblem("esp32c3_devkitm")).toMatch(/RISC-V/);
  });
  it.skipIf(!hasTree)("is the newest Zephyr SDK, as Zephyr picks it, in a folder named with or without its version", () => {
    process.env.ZEPHYR_BASE = TREE;
    sdk(path.join(home, "zephyr-sdk-0.16.5"), "arm-zephyr-eabi");
    const newest = sdk(path.join(home, ".local", "zephyr-sdk-0.17.0"), "arm-zephyr-eabi");
    expect(toolchainEnv("nucleo_g431rb").ZEPHYR_SDK_INSTALL_DIR).toBe(newest);
    // The one the person named comes first, whatever its version.
    process.env.ZEPHYR_SDK_INSTALL_DIR = path.join(home, "zephyr-sdk-0.16.5");
    expect(toolchainEnv("nucleo_g431rb").ZEPHYR_SDK_INSTALL_DIR).toBe(path.join(home, "zephyr-sdk-0.16.5"));
    delete process.env.ZEPHYR_SDK_INSTALL_DIR;
    // CMake finds <place>/zephyr-sdk* in any letter case: so does this.
    const bare = sdk(path.join(home, "bin", "Zephyr-SDK"), "riscv64-zephyr-elf");
    expect(toolchainEnv("esp32c3_devkitm").ZEPHYR_SDK_INSTALL_DIR).toBe(bare);
  });
  it("is the person's own where they chose one", () => {
    process.env.ZEPHYR_TOOLCHAIN_VARIANT = "llvm";
    expect(toolchainProblem("nucleo_g431rb")).toBeUndefined();
    expect(toolchainEnv("nucleo_g431rb")).toEqual({});
  });
});

describe("why a build failed", () => {
  const head = "$ west build -p auto -b nucleo_g431rb -d build .\n[exit code 1, 12.0 s]\n-- Zephyr version: 4.1.0\nParsing /z/zephyr/Kconfig\nLoaded configuration '/z/boards/st/nucleo_g431rb/nucleo_g431rb_defconfig'\n-- Generated devicetree_generated.h: /p/build/zephyr/include/generated/zephyr/devicetree_generated.h\n";
  it("is a missing compiler", () => {
    expect(buildFailureKind(`${head}CMake Error at /z/zephyr/cmake/modules/FindZephyr-sdk.cmake:159 (find_package):\n  Could not find a package configuration file provided by "Zephyr-sdk"\n  (requested version 0.16) with any of the following names:`)).toBe("toolchain");
  });
  it("is a name the board's devicetree lacks", () => {
    expect(buildFailureKind(`${head}/z/zephyr/include/zephyr/devicetree.h:3172:62: error: pasting ")" and "_P_" does not give a valid preprocessing token`)).toBe("devicetree");
    expect(buildFailureKind(`${head}FAILED: CMakeFiles/app.dir/src/main.c.obj\n/p/src/main.c:7:44: error: '__device_dts_ord_DT_N_ALIAS_led1_P_gpios_IDX_0_PH_ORD' undeclared here (not in a function)`)).toBe("devicetree");
    expect(buildFailureKind(`${head}devicetree error: /p/boards/nucleo_g431rb.overlay:3 (column 1): parse error: expected '/'`)).toBe("devicetree");
  });
  it("is a setting", () => {
    expect(buildFailureKind(`${head}/p/prj.conf:3: warning: attempt to assign the value 'y' to the undefined symbol FOO\nerror: Aborting due to Kconfig warnings`)).toBe("kconfig");
  });
  it("is the program", () => {
    expect(buildFailureKind(`${head}FAILED: CMakeFiles/app.dir/src/main.c.obj\n/p/src/main.c:12:3: error: expected ';' before 'return'`)).toBe("code");
  });
  it("is this machine, when Zephyr or the board's module could not be set up: no build was made", () => {
    const fetch = "The Zephyr modules this board needs (hal_rpi_pico) could not be fetched. They come from github.com, so this machine must be able to reach it; the next build for the board tries again.\nFetching Zephyr modules: hal_rpi_pico\nfatal: unable to access 'https://github.com/zephyrproject-rtos/hal_rpi_pico/': Could not resolve host: github.com\nERROR: update failed for project hal_rpi_pico";
    expect(buildFailureKind(fetch)).toBe("toolchain");
    expect(buildFailureKind("Zephyr could not be installed.\nerror: could not write to disk")).toBe("toolchain");
    expect(buildFailureKind("The Zephyr modules rpi_pico needs (hal_rpi_pico) is still being installed (started 40 s ago). It carries on by itself: call this again in a minute, and it continues where it is.")).toBe("toolchain");
    // Only as what the report begins with: a build's own output that happens to say so is the build's.
    expect(buildFailureKind(`${head}FAILED: CMakeFiles/app.dir/src/main.c.obj\n/p/src/main.c:3:1: error: The Zephyr modules this board needs (x) could not be fetched.`)).toBe("code");
  });
  it("is something else, such as a module that is missing", () => {
    expect(buildFailureKind(`${head}/z/zephyr/soc/st/stm32/common/soc.h:9:10: fatal error: stm32g4xx.h: No such file or directory`)).toBe("other");
  });
});

describe("the steps of a build", () => {
  it("build every form of the simulated board in its 64-bit form", () => {
    process.env.ZEPHYR_BASE ??= TREE;
    const board = (b: string) => (planBuild("build", { system: "zephyr", board: b })[0] as { args: string[] }).args[4];
    expect(board("native_sim")).toBe("native_sim/native/64");
    expect(board("native_sim/native")).toBe("native_sim/native/64");
    expect(board("native_posix")).toBe("native_posix/native/64");
    expect(board("native_sim/native/64")).toBe("native_sim/native/64");
  });
  it("start the build folder afresh once the board's overlay or settings files are not the ones it was set up with", () => {
    // Zephyr lists these files once, when it sets the folder up: an overlay written after a failed build is otherwise never read.
    const dir = tmp("project");
    mkdirSync(path.join(dir, "build"));
    writeFileSync(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\n");
    const cache = (overlays: string[]) => writeFileSync(path.join(dir, "build", "CMakeCache.txt"), `CONF_FILE:STRING=${path.join(dir, "prj.conf")}\nDTC_OVERLAY_FILE:STRING=${overlays.join(";")}\n`);
    cache([]);
    expect(boardFilesChanged(dir, "nucleo_g431rb")).toBe(false);
    // The simulated board's overlay is not this board's.
    mkdirSync(path.join(dir, "boards"));
    writeFileSync(path.join(dir, "boards", "native_sim.overlay"), "/ { };\n");
    expect(boardFilesChanged(dir, "nucleo_g431rb")).toBe(false);
    const own = path.join(dir, "boards", "nucleo_g431rb.overlay");
    writeFileSync(own, "/ { };\n");
    expect(boardFilesChanged(dir, "nucleo_g431rb")).toBe(true);
    cache([own]);
    expect(boardFilesChanged(dir, "nucleo_g431rb")).toBe(false);
    writeFileSync(path.join(dir, "boards", "nucleo_g431rb.conf"), "CONFIG_ADC=y\n");
    expect(boardFilesChanged(dir, "nucleo_g431rb")).toBe(true);
    rmSync(path.join(dir, "boards", "nucleo_g431rb.conf"));
    rmSync(own);
    expect(boardFilesChanged(dir, "nucleo_g431rb")).toBe(true);
    // No build folder yet: it is set up from what is there.
    expect(boardFilesChanged(tmp("project"), "nucleo_g431rb")).toBe(false);
    process.env.ZEPHYR_BASE ??= TREE;
    process.env.ZEPHYR_TOOLCHAIN_VARIANT = "zephyr";
    expect((planBuild("build", { system: "zephyr", board: "nucleo_g431rb", pristine: true })[0] as { args: string[] }).args.slice(0, 3)).toEqual(["build", "-p", "always"]);
    expect((planBuild("build", { system: "zephyr", board: "nucleo_g431rb" })[0] as { args: string[] }).args.slice(0, 3)).toEqual(["build", "-p", "auto"]);
  });
  it("count only the files Zephyr reads for a board with qualifiers, so the simulated board is not set up afresh on every run", () => {
    // Zephyr 4.1 reads boards/native_sim_native_64.* and native_sim_64.* for native_sim/native/64, never native_sim.*.
    const dir = tmp("project");
    mkdirSync(path.join(dir, "build"));
    mkdirSync(path.join(dir, "boards"));
    writeFileSync(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\n");
    const cache = (files: string[]) => writeFileSync(path.join(dir, "build", "CMakeCache.txt"), `CONF_FILE:STRING=${[path.join(dir, "prj.conf"), ...files.filter((f) => f.endsWith(".conf"))].join(";")}\nDTC_OVERLAY_FILE:STRING=${files.filter((f) => f.endsWith(".overlay")).join(";")}\n`);
    cache([]);
    for (const f of ["native_sim.overlay", "native_sim.conf", "native_sim_native.conf"]) writeFileSync(path.join(dir, "boards", f), "\n");
    for (const b of ["native_sim", "native_sim/native", "native_sim/native/64"]) expect(boardFilesChanged(dir, b), b).toBe(false);
    const full = path.join(dir, "boards", "native_sim_native_64.overlay"), short = path.join(dir, "boards", "native_sim_64.conf");
    writeFileSync(full, "/ { };\n");
    expect(boardFilesChanged(dir, "native_sim/native/64")).toBe(true);
    expect(boardFilesChanged(dir, "native_sim")).toBe(true);
    cache([full]);
    expect(boardFilesChanged(dir, "native_sim/native/64")).toBe(false);
    writeFileSync(short, "CONFIG_ASSERT=y\n");
    expect(boardFilesChanged(dir, "native_sim/native/64")).toBe(true);
    cache([full, short]);
    expect(boardFilesChanged(dir, "native_sim/native/64")).toBe(false);
    // Another board with qualifiers: its full name, and its name without the SoC, followed by a revision.
    writeFileSync(path.join(dir, "boards", "nrf5340dk_nrf5340.overlay"), "/ { };\n");
    expect(boardFilesChanged(dir, "nrf5340dk/nrf5340/cpuapp")).toBe(false);
    writeFileSync(path.join(dir, "boards", "nrf5340dk_cpuapp_0_14_0.overlay"), "/ { };\n");
    expect(boardFilesChanged(dir, "nrf5340dk/nrf5340/cpuapp")).toBe(true);
  });
  it("flash with the runner and probe asked for", () => {
    expect(planFlash({ system: "zephyr", runner: "openocd", probeId: "066DFF485550755187121722" })[0]).toMatchObject({ args: ["flash", "-d", "build", "-r", "openocd", "--dev-id", "066DFF485550755187121722"] });
    expect(() => planFlash({ system: "zephyr", runner: "--evil" })).toThrow(/Invalid runner/);
  });
  it("report a successful build without its progress lines", () => {
    const out = summarize([...Array.from({ length: 300 }, (_, i) => `[${i}/300] Building C object zephyr/x${i}.obj`), "Memory region         Used Size  Region Size  %age Used", "           FLASH:       15000 B       128 KB     11.44%"].join("\n"), true);
    expect(out).not.toMatch(/Building C object/);
    expect(out).toMatch(/FLASH: +15000 B/);
  });
  it("name the program a flash runner needs and where to get it", () => {
    expect(missingFlashTool("FATAL ERROR: required program STM32_Programmer_CLI not found; install it or add its location to PATH")).toMatch(/STM32_Programmer_CLI.*STM32CubeProgrammer/);
    expect(missingFlashTool("everything went fine")).toBeUndefined();
  });
});

describe("Zephyr and Renode, where Deployable installs them", () => {
  it("are found in the folders the installers were told to use", () => {
    delete process.env.ZEPHYR_BASE;
    const own = process.env.DEPLOYABLE_ZEPHYR_DIR!;
    mkdirSync(path.join(own, "ws", "zephyr"), { recursive: true });
    writeFileSync(path.join(own, "ws", "zephyr", "west.yml"), "manifest: {}\n");
    expect(findZephyr()).toBeUndefined();
    writeFileSync(path.join(own, ".installed-v4.1.0"), "");
    expect(findZephyr()).toBe(path.join(own, "ws", "zephyr"));
  });
  it("put the installer's west on the PATH when ZEPHYR_BASE is set to its tree and west is nowhere else", () => {
    const own = process.env.DEPLOYABLE_ZEPHYR_DIR!;
    const venv = path.join(own, "venv", "bin");
    mkdirSync(venv, { recursive: true });
    writeFileSync(path.join(venv, "west"), "#!/bin/sh\n", { mode: 0o755 });
    process.env.ZEPHYR_BASE = path.join(own, "ws", "zephyr");
    process.env.PATH = (process.env.PATH ?? "").split(path.delimiter).filter((d) => !existsSync(path.join(d, "west"))).join(path.delimiter);
    expect(findZephyr()).toBe(path.join(own, "ws", "zephyr"));
    expect((process.env.PATH ?? "").split(path.delimiter)).toContain(venv);
  });
  it("Renode: is put on the PATH from its own folder", async () => {
    process.argv[1] = path.join(home, "no-installers-here", "x.cjs");
    script(path.join(process.env.DEPLOYABLE_RENODE_DIR!, "renode"), "echo Renode v1.15.3");
    expect(await ensureRenode()).toBeUndefined();
    expect(renodeOnPath()).toBe(true);
    expect((process.env.PATH ?? "").split(path.delimiter)).toContain(process.env.DEPLOYABLE_RENODE_DIR);
  });
  it("say before downloading anything that simulated runs need Linux", () => {
    expect(simulatedRunProblem("darwin")).toMatch(/need Linux.*macOS.*Nothing was installed/);
    expect(simulatedRunProblem("linux")).toBeUndefined();
  });
});

describe.skipIf(!hasBash)("the installers", () => {
  const zephyrFakes = (root: string) => {
    const log = path.join(root, "calls.log");
    for (const tool of ["pip", "west"]) script(path.join(root, "venv", "bin", tool), `echo "${tool} $*" >> "${log}"`);
    mkdirSync(path.join(root, "ws", "zephyr", "scripts"), { recursive: true });
    writeFileSync(path.join(root, "ws", "zephyr", "west.yml"), "manifest: {}\n");
    writeFileSync(path.join(root, "ws", "zephyr", "scripts", "requirements-base.txt"), "");
    return log;
  };
  const install = (args: string[], env: Record<string, string>) => spawnSync("bash", [path.join(PLUGIN, "install-zephyr.sh"), ...args], { env: { ...process.env, ...env }, encoding: "utf8" });
  const hasTools = ["python3", "git", "cmake", "ninja"].every((t) => spawnSync("bash", ["-c", `command -v ${t}`]).status === 0);
  it.skipIf(!hasTools)("Zephyr: finish an install that was cut short, mark it complete last, and install one compiler on request", () => {
    const root = tmp("zephyr");
    const log = zephyrFakes(root);
    let r = install(["--sdk", "arm", "hal_stm32"], { DEPLOYABLE_ZEPHYR_DIR: root });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const calls = readFileSync(log, "utf8");
    // The clone was there but west had not been set up: that step is done, the clone is not made again.
    expect(calls).toMatch(/^west init -l zephyr$/m);
    expect(calls).toMatch(/^west update hal_stm32 --narrow -o=--depth=1$/m);
    expect(calls).toMatch(new RegExp(`^west sdk install --no-hosttools --toolchains arm-zephyr-eabi --install-base ${root}$`, "m"));
    expect(existsSync(path.join(root, ".installed-v4.1.0"))).toBe(true);
    expect(existsSync(path.join(root, ".installed-sdk-arm-zephyr-eabi"))).toBe(true);
    // Run again: everything is marked done, so nothing but the module fetch asked for runs.
    writeFileSync(log, "");
    r = install(["--sdk", "arm-zephyr-eabi"], { DEPLOYABLE_ZEPHYR_DIR: root });
    expect(r.status).toBe(0);
    expect(readFileSync(log, "utf8")).toBe("");
    // An Xtensa chip's compiler is named for the chip, with _zephyr-elf: the name the board's build asks for.
    r = install(["--sdk", "xtensa-espressif_esp32_zephyr-elf"], { DEPLOYABLE_ZEPHYR_DIR: root });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(readFileSync(log, "utf8")).toMatch(/^west sdk install --no-hosttools --toolchains xtensa-espressif_esp32_zephyr-elf /m);
    expect(install(["--sdk", "z80"], { DEPLOYABLE_ZEPHYR_DIR: root }).status).toBe(2);
    expect(install(["--sdk", "x_zephyr-elf;rm"], { DEPLOYABLE_ZEPHYR_DIR: root }).status).toBe(2);
    expect(install(["hal_stm32;rm"], { DEPLOYABLE_ZEPHYR_DIR: root }).status).toBe(2);
  });
  it.skipIf(!hasTools)("Zephyr: two runs at once take turns (each Claude window runs its own Deployable), and a lock left by a stopped run is taken over", () => {
    const root = tmp("zephyr");
    zephyrFakes(root);
    mkdirSync(path.join(root, "ws", ".west"), { recursive: true });
    writeFileSync(path.join(root, "ws", ".west", "config"), "");
    const order = path.join(root, "order.log");
    script(path.join(root, "venv", "bin", "west"), `echo "start $2" >> "${order}"; sleep 1; echo "end $2" >> "${order}"`);
    const both = spawnSync("bash", ["-c", `bash "$1" hal_a & bash "$1" hal_b & wait`, "-", path.join(PLUGIN, "install-zephyr.sh")], { env: { ...process.env, DEPLOYABLE_ZEPHYR_DIR: root }, encoding: "utf8" });
    expect(both.status, both.stdout + both.stderr).toBe(0);
    const lines = readFileSync(order, "utf8").trim().split("\n");
    expect(lines).toHaveLength(4);
    // Never two at once: each run ends before the next starts.
    expect([lines[0]!.split(" ")[0], lines[1]!.split(" ")[0], lines[2]!.split(" ")[0], lines[3]!.split(" ")[0]]).toEqual(["start", "end", "start", "end"]);
    expect(both.stdout).toMatch(/Another install is running in .*; waiting for it to finish/);
    expect(existsSync(path.join(root, ".install.lock"))).toBe(false);
    // A run killed when its caller gave up leaves its lock behind: the next run takes it over at once.
    mkdirSync(path.join(root, ".install.lock"));
    writeFileSync(path.join(root, ".install.lock", "owner"), `999999999 ${os.hostname()}\n`);
    const after = spawnSync("bash", [path.join(PLUGIN, "install-zephyr.sh"), "hal_c"], { env: { ...process.env, DEPLOYABLE_ZEPHYR_DIR: root }, encoding: "utf8", timeout: 10_000 });
    expect(after.status, after.stdout + after.stderr).toBe(0);
    expect(readFileSync(order, "utf8")).toMatch(/start hal_c\nend hal_c\n$/);
  });
  it("Zephyr: a failed step leaves no mark of a complete install", () => {
    const root = tmp("zephyr");
    zephyrFakes(root);
    script(path.join(root, "venv", "bin", "pip"), "exit 1");
    expect(install([], { DEPLOYABLE_ZEPHYR_DIR: root }).status).not.toBe(0);
    expect(existsSync(path.join(root, ".installed-v4.1.0"))).toBe(false);
  });
  it("Renode: keep a copy installed before the mark existed when it starts, without downloading", () => {
    const root = path.join(tmp("renode"), "renode");
    script(path.join(root, "renode"), "echo Renode v1.15.3");
    const r = spawnSync("bash", [path.join(PLUGIN, "install-renode.sh")], { env: { ...process.env, DEPLOYABLE_RENODE_DIR: root, PATH: `/nonexistent${path.delimiter}${process.env.PATH}` }, encoding: "utf8" });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(existsSync(path.join(root, ".installed"))).toBe(true);
  });
});

describe.skipIf(!hasBash)("installs started by Deployable", () => {
  // The installer Deployable runs is the one beside the connector: a stand-in that takes a moment and logs each run.
  const standIn = () => {
    const dir = tmp("plugin");
    const log = path.join(dir, "runs.log");
    script(path.join(dir, "install-zephyr.sh"), `echo "run $*" >> "${log}"
sleep 0.6
root="$DEPLOYABLE_ZEPHYR_DIR"
mkdir -p "$root/ws/zephyr" "$root/ws/.west"
[ -e "$root/ws/zephyr/boards" ] || ln -s "${TREE}/boards" "$root/ws/zephyr/boards"
[ -e "$root/ws/zephyr/soc" ] || ln -s "${TREE}/soc" "$root/ws/zephyr/soc"
[ -e "$root/ws/zephyr/west.yml" ] || cp "${TREE}/west.yml" "$root/ws/zephyr/west.yml"
touch "$root/ws/.west/config" "$root/.installed-v4.1.0"
if [ "$1" = --sdk ]; then sdk="$root/zephyr-sdk-0.17.0"; mkdir -p "$sdk/$2/bin"; echo 0.17.0 > "$sdk/sdk_version"; printf '#!/bin/sh\n' > "$sdk/$2/bin/$2-gcc"; touch "$root/.installed-sdk-$2"; exit 0; fi
for m in "$@"; do case "$m" in hal_*) mkdir -p "$root/ws/modules/hal/\${m#hal_}" && touch "$root/ws/modules/hal/\${m#hal_}/x";; *) d="$root/ws/modules/hal/$m"; [ "$m" = picolibc ] && d="$root/ws/modules/lib/$m"; mkdir -p "$d" && touch "$d/x";; esac; done`);
    process.argv[1] = path.join(dir, "deployable-connector.cjs");
    return log;
  };
  const runs = (log: string) => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);
  it.skipIf(!hasTree)("run once for callers asking at the same time, and carry on when a caller stops waiting", async () => {
    delete process.env.ZEPHYR_BASE;
    const log = standIn();
    const first = await ensureZephyr(undefined, undefined, undefined, 100);
    expect(first).toMatch(/still being installed.*carries on by itself/);
    const [a, b] = await Promise.all([ensureZephyr(), ensureZephyr()]);
    expect([a, b]).toEqual([undefined, undefined]);
    expect(runs(log)).toEqual(["run"]);
  });
  it.skipIf(!hasTree)("fetch the module the board's chip needs, found through the tree's board files", async () => {
    delete process.env.ZEPHYR_BASE;
    const log = standIn();
    expect(await ensureZephyr()).toBeUndefined();
    for (const [b, module] of [["blackpill_f411ce", "hal_stm32"], ["arduino_nano_33_ble", "hal_nordic"], ["rpi_pico/rp2040/w", "hal_rpi_pico"]] as const) {
      expect(await ensureZephyr(b)).toBeUndefined();
      expect(runs(log).at(-1)).toContain(module);
    }
    const before = runs(log).length;
    expect(await ensureZephyr("qemu_cortex_m3")).toBeUndefined();
    expect(await ensureZephyr("nucleo_f411re")).toBeUndefined();
    // Both need nothing new: Zephyr's own drivers, and the module fetched for the Black Pill above.
    expect(runs(log)).toHaveLength(before);
  });
  it.skipIf(!hasTree)("install the compiler a real board needs, and then build with it", async () => {
    delete process.env.ZEPHYR_BASE;
    const log = standIn();
    expect(await ensureZephyr()).toBeUndefined();
    expect(toolchainProblem("nucleo_g431rb")).toMatch(/install-zephyr\.sh --sdk arm-zephyr-eabi/);
    expect(await ensureToolchain("nucleo_g431rb")).toBeUndefined();
    expect(runs(log).at(-1)).toBe("run --sdk arm-zephyr-eabi");
    expect(toolchainEnv("nucleo_g431rb")).toEqual({ ZEPHYR_TOOLCHAIN_VARIANT: "zephyr", ZEPHYR_SDK_INSTALL_DIR: path.join(process.env.DEPLOYABLE_ZEPHYR_DIR!, "zephyr-sdk-0.17.0") });
    expect(await ensureToolchain("bbc_microbit_v2")).toBeUndefined();
    expect(runs(log)).toHaveLength(2);
  });
});

describe("the engine", () => {
  const engine = () => new Engine({ instruments: [{ name: "scope", host: "127.0.0.1", port: 1, simulated: false }], allowFlash: true, allowScpiWrite: false });
  it("sends only queries as queries, every part of a compound command included", async () => {
    const r = await engine().scpiQuery(undefined, { instrument: "scope", command: "*RST;*IDN?" });
    expect(r).toMatchObject({ ok: false });
    expect(r.report).toMatch(/only sends queries/);
    const q = await engine().scpiQuery(undefined, { instrument: "scope", command: "MEAS:VOLT? CH1;*OPC?", timeoutMs: 300 });
    expect(q.report).not.toMatch(/only sends queries/);
  });
  it("waits for a build of the folder still running before it runs the folder's image, or says it is busy", async () => {
    const e = engine();
    const dir = tmp("project");
    e.track(dir, new Promise((r) => setTimeout(r, 400)));
    expect(e.busy(dir)).toBe(true);
    const aborted = new AbortController();
    aborted.abort();
    expect((await e.simulate(dir, { engine: "qemu", machine: "netduinoplus2", firmware: "x y.elf" }, { signal: aborted.signal })).report).toMatch(/still running/);
    const started = Date.now();
    const r = await e.simulate(dir, { engine: "qemu", machine: "netduinoplus2", firmware: "x y.elf" });
    expect(Date.now() - started).toBeGreaterThanOrEqual(350);
    expect(r.report).toBe("Invalid firmware path.");
    expect(e.busy(dir)).toBe(false);
  });
  it("in the background, ends in a failed result rather than an error, for a build that cannot start", async () => {
    // A rejection nothing awaits in time would stop the server; a refused setting is a failed build like any other.
    const e = engine();
    const dir = tmp("project");
    const r = await e.buildInBackground(dir, { system: "platformio", environment: "two words" });
    expect(r).toMatchObject({ ok: false, report: expect.stringMatching(/Invalid environment/) });
    expect(e.busy(dir)).toBe(false);
  });
  it.skipIf(!hasTree)("builds for the board given to plan, and says a missing compiler is no fault of the code", async () => {
    process.env.ZEPHYR_BASE = TREE;
    const dir = tmp("project");
    writeFileSync(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\n");
    writeFileSync(path.join(dir, "CMakeLists.txt"), "project(x)\n");
    mkdirSync(path.join(dir, ".deployable"));
    writeFileSync(path.join(dir, ".deployable", "target.json"), JSON.stringify({ board: "nucleo_g431rb" }));
    const r = await engine().build(dir, { system: "zephyr" });
    expect(r.ok).toBe(false);
    expect(r.report).toMatch(/No compiler for Arm chips.*nucleo_g431rb/);
    expect(r.evidence).toBeUndefined();
  });
});

describe("static analysis", () => {
  it("does not count cargo's closing lines as findings", () => {
    const out = "warning: unused variable: `x`\n --> src/main.rs:2:9\nerror: could not compile `blink` (bin \"blink\") due to 1 previous error\nwarning: `blink` (bin \"blink\") generated 1 warning";
    expect(countFindings("clippy", out)).toBe(1);
  });
});

describe.skipIf(!hasBash)("an emulated run", () => {
  const firmware = () => {
    const dir = path.join(tmp("fw"), "My Projects");
    mkdirSync(dir, { recursive: true });
    const elf = path.join(dir, "zephyr.elf");
    writeFileSync(elf, "\x7fELF");
    return elf;
  };
  it("that prints Zephyr's fault report fails, though the emulator runs on", async () => {
    expect(FAULT.test("***** HARD FAULT *****")).toBe(true);
    expect(FAULT.test(">>> ZEPHYR FATAL ERROR 0: CPU exception on CPU 0")).toBe(true);
    expect(FAULT.test("***** USAGE FAULT *****")).toBe(true);
    expect(FAULT.test("led on\nled off")).toBe(false);
    const bin = path.join(home, "bin");
    script(path.join(bin, "qemu-system-arm"), `if [ "$2" = help ]; then echo "netduinoplus2 Netduino Plus 2 Machine (Cortex-M4)"; exit 0; fi
echo "*** Booting Zephyr OS build v4.1.0 ***"
echo "E: ***** HARD FAULT *****"
echo "E: >>> ZEPHYR FATAL ERROR 0: CPU exception on CPU 0"
echo "E: Halting system"
sleep 10`);
    process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
    const r = await simulate({ engine: "qemu", machine: "netduinoplus2", firmware: firmware(), seconds: 1 });
    expect(r.ok).toBe(false);
    expect(r.report).toMatch(/faulted/);
  });
  // A stand-in for Renode that does what Renode does with its script: a path with a space in it cannot be read.
  const RENODE = `resc="\${@: -1}"
elf=$(sed -n 's/^sysbus LoadELF @//p' "$resc"); log=$(sed -n 's/^sysbus.usart2 CreateFileBackend @\\(.*\\) true$/\\1/p' "$resc")
case "$elf" in *" "*) echo "[WARNING] Could not tokenize here"; exit 0;; esac
[ -f "$elf" ] || { echo "[ERROR] no such file"; exit 0; }
printf '%s\\n' "$UART_TEXT" > "$log"`;
  it("on Renode loads an image from a folder with a space in its name, and fails on a fault the firmware prints", async () => {
    const bin = path.join(home, "bin");
    script(path.join(bin, "renode"), RENODE);
    process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
    process.env.UART_TEXT = "hello from the board";
    const elf = firmware();
    const r = await simulate({ engine: "renode", machine: "platforms/boards/stm32f4_discovery-kit.repl", firmware: elf, seconds: 1 });
    expect(r.report).toMatch(/hello from the board/);
    expect(r.ok).toBe(true);
    process.env.UART_TEXT = "*** Booting Zephyr OS ***\n***** BUS FAULT *****";
    expect((await simulate({ engine: "renode", machine: "platforms/boards/stm32f4_discovery-kit.repl", firmware: elf, seconds: 1 })).ok).toBe(false);
  });
  it("on Renode is not failed by a register description it could not download", async () => {
    const bin = path.join(home, "bin");
    script(path.join(bin, "renode"), `echo "[ERROR] Failed to download from https://dl.antmicro.com/projects/renode/svd/STM32F40x.svd.gz, reason: server name resolution error"\n${RENODE}`);
    process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
    process.env.UART_TEXT = "hello";
    expect((await simulate({ engine: "renode", machine: "platforms/boards/stm32f4_discovery-kit.repl", firmware: firmware(), seconds: 1 })).ok).toBe(true);
  });
  it("on Renode says it could not read the image, rather than stopping with an error", async () => {
    const r = await simulate({ engine: "renode", machine: "platforms/boards/stm32f4_discovery-kit.repl", firmware: path.join(tmp("fw"), "missing.elf"), seconds: 1 });
    expect(r).toMatchObject({ ok: false, report: expect.stringMatching(/Could not read the firmware file missing\.elf.*Nothing was run/) });
  });
  it("on Renode fails when the script stopped early, though Renode exits 0", async () => {
    const bin = path.join(home, "bin");
    script(path.join(bin, "renode"), `echo "[WARNING] Could not tokenize here"; exit 0`);
    process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
    const r = await simulate({ engine: "renode", machine: "platforms/boards/stm32f4_discovery-kit.repl", firmware: firmware(), seconds: 1 });
    expect(r.ok).toBe(false);
    expect(r.report).toMatch(/stopped early/);
  });
});
