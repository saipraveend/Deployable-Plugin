import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { builtWith, compiledWith, linkedText, undriven, whyNotBuilt } from "./linked.js";

/** A small made-up Zephyr: the build files, sources, settings and guides that the lookup reads, in the shapes the real ones have. */
let base = "", build = "";
const put = (root: string, file: string, text: string) => { const at = path.join(root, file); mkdirSync(path.dirname(at), { recursive: true }); writeFileSync(at, text); return at; };
const undefinedRefs = (...names: string[]) => names.map((n) => `/usr/bin/ld: app/libapp.a(main.c.obj): in function \`main':\nsrc/main.c:9:(.text.main+0x4): undefined reference to \`${n}'`).join("\n");
const settings = (lines: string) => put(build, "zephyr/.config", lines);

beforeAll(() => {
  base = mkdtempSync(path.join(os.tmpdir(), "linked-zephyr-"));
  build = mkdtempSync(path.join(os.tmpdir(), "linked-build-"));
  put(base, "VERSION", "VERSION_MAJOR = 4\nVERSION_MINOR = 5\nPATCHLEVEL = 1\n");
  put(base, "CMakeLists.txt", "add_subdirectory(kernel)\nadd_subdirectory(subsys)\nadd_subdirectory(drivers)\nadd_subdirectory(lib)\n");
  put(base, "kernel/CMakeLists.txt", "# poll.c is named here too, in a comment\ntarget_sources_ifdef(CONFIG_POLL kernel PRIVATE poll.c)\nif(${CONFIG_KERNEL_MEM_POOL})\n  target_sources(kernel PRIVATE mempool.c)\nendif()\n");
  put(base, "kernel/poll.c", "int z_impl_k_poll(struct k_poll_event *events, int num_events,\n\t\t  k_timeout_t timeout)\n{\n\treturn 0;\n}\n");
  put(base, "kernel/mempool.c", "#if (K_HEAP_MEM_POOL_SIZE > 0)\nvoid *k_malloc(size_t size)\n{\n\treturn 0;\n}\n#endif\n");
  put(base, "lib/CMakeLists.txt", "zephyr_sources(${CMAKE_CURRENT_SOURCE_DIR}/always.c)\nzephyr_sources_ifdef(CONFIG_REBOOT reboot.c)\n");
  put(base, "lib/always.c", "int always_there(void)\n{\n\treturn 0;\n}\n#ifdef CONFIG_ALWAYS_EXTRA\nint extra_there(void)\n{\n\treturn 0;\n}\n#endif\n");
  put(base, "lib/reboot.c", "void sys_reboot(int type)\n{\n}\n");
  put(base, "subsys/CMakeLists.txt", "add_subdirectory_ifdef(CONFIG_SETTINGS settings)\nadd_subdirectory_ifdef(CONFIG_BT bluetooth)\nadd_subdirectory(crc)\n");
  put(base, "subsys/settings/CMakeLists.txt", "add_subdirectory(src)\n");
  put(base, "subsys/settings/src/CMakeLists.txt", "zephyr_sources(\n  settings_init.c # the start\n  settings_store.c\n)\n");
  put(base, "subsys/settings/src/settings_init.c", "int settings_subsys_init(void)\n{\n\treturn settings_load();\n}\n");
  put(base, "subsys/settings/src/settings_store.c", "int settings_load(void)\n{\n\treturn 0;\n}\nstatic int private_one(void)\n{\n\treturn 0;\n}\n");
  put(base, "subsys/bluetooth/CMakeLists.txt", "add_subdirectory_ifdef(CONFIG_BT_HOST host)\n");
  put(base, "subsys/bluetooth/host/CMakeLists.txt", "if(CONFIG_BT_CENTRAL OR CONFIG_BT_PERIPHERAL)\n  zephyr_library_sources(conn.c)\nelse()\n  zephyr_library_sources(none.c)\nendif()\nzephyr_library_sources(hci.c)\n");
  put(base, "subsys/bluetooth/host/conn.c", "int bt_conn_go(void)\n{\n\treturn 0;\n}\n");
  put(base, "subsys/bluetooth/host/hci.c", "int bt_enable(bt_ready_cb_t cb)\n{\n\treturn 0;\n}\n");
  put(base, "subsys/crc/CMakeLists.txt", "zephyr_library_sources_ifdef(CONFIG_CRC_HW crc_hw.c)\nzephyr_library_sources_ifdef(CONFIG_CRC_SW crc_sw.c)\n");
  for (const f of ["crc_hw.c", "crc_sw.c"]) put(base, `subsys/crc/${f}`, "uint16_t crc16(const uint8_t *src, size_t len)\n{\n\treturn 0;\n}\n");
  put(base, "drivers/CMakeLists.txt", "add_subdirectory_ifdef(CONFIG_SENSOR sensor)\nadd_subdirectory_ifdef(CONFIG_SPI spi)\nadd_subdirectory_ifdef(CONFIG_HWINFO hwinfo)\n");
  put(base, "drivers/hwinfo/CMakeLists.txt", "zephyr_sources_ifdef(CONFIG_HWINFO_A a.c)\nzephyr_sources_ifdef(CONFIG_HWINFO_B b.c)\n");
  for (const f of ["a.c", "b.c"]) put(base, `drivers/hwinfo/${f}`, "ssize_t z_impl_hwinfo_get_device_id(uint8_t *buffer, size_t length)\n{\n\treturn 0;\n}\n");
  put(base, "drivers/sensor/CMakeLists.txt", "add_subdirectory(acme)\n");
  put(base, "drivers/sensor/acme/CMakeLists.txt", "add_subdirectory_ifdef(CONFIG_ACME1 acme1)\n");
  put(base, "drivers/sensor/acme/acme1/CMakeLists.txt", "zephyr_library()\nzephyr_library_sources(acme1.c)\n");
  put(base, "drivers/sensor/acme/acme1/acme1.h", "#define DT_DRV_COMPAT acme_acme1\n");
  put(base, "drivers/sensor/acme/acme1/acme1.c", "#include \"acme1.h\"\nDT_INST_FOREACH_STATUS_OKAY(ACME1_DEFINE)\n");
  put(base, "drivers/spi/CMakeLists.txt", "zephyr_library_sources_ifdef(CONFIG_SPI_ACME spi_acme.c)\n");
  put(base, "drivers/spi/spi_acme.c", "#define DT_DRV_COMPAT acme_spi\nDT_INST_FOREACH_STATUS_OKAY(SPI_DEFINE)\n");
  put(base, "dts/bindings/sensor/acme,acme1.yaml", "description: Acme's thermometer\ncompatible: \"acme,acme1\"\ninclude: [i2c-device.yaml]\n");
  put(base, "dts/bindings/spi/acme,spi.yaml", "description: Acme's SPI\ncompatible: \"acme,spi\"\n");
  put(base, "dts/bindings/misc/acme,none.yaml", "description: A part without a driver\ncompatible: \"acme,none\"\n");
  put(base, "Kconfig.all", `config POLL
	bool "Async I/O Framework"

config REBOOT
	bool "Reboot functionality"

config SETTINGS
	bool "Settings subsystem with non-volatile storage support"
	help
	  The settings subsystem allows its users to serialize and
	  deserialize state in memory into and from non-volatile memory.

	  config NOT_ONE is only said here.

menuconfig BT
	bool "Bluetooth support"

config BT_HOST
	# Hidden option to make the conditions more intuitive
	bool
	default y

config BT_CONN
	bool

config BT_CENTRAL
	bool "Central Role support"
	select BT_CONN

config BT_PERIPHERAL
	bool "Peripheral Role support"
	select BT_CONN

config SENSOR
	bool "Sensor drivers"

config ACME1
	bool "Acme's thermometer"
	default y

config SPI
	bool "SPI hardware bus support"

config HWINFO
	bool "Hardware Information driver"
`);
  put(base, "doc/releases/migration-guide-4.5.rst", "Migration guide to Zephyr v4.5.0\n################################\n\nKernel\n******\n\n* ``sys_reboot`` now takes the reason in another form.\n\n* ``old_call`` has been replaced by ``new_call``.\n");
  put(build, "zephyr/include/generated/zephyr/devicetree_generated.h", `/*
 * Node dependency ordering (ordinal and path):
 *   0   /
 *   41  /soc/i2c@40/acme1@48
 *   42  /soc/spi@50
 *   43  /none
 */

/*
 * Devicetree node: /soc/i2c@40/acme1@48
 *
 * Node identifier: DT_N_S_soc_S_i2c_40_S_acme1_48
 *
 * Binding (compatible = acme,acme1):
 *   $ZEPHYR_BASE/dts/bindings/sensor/acme,acme1.yaml
 */
#define DT_N_S_soc_S_i2c_40_S_acme1_48_FOREACH_NODELABEL(fn) fn(acme1) fn(thermo)
#define DT_N_S_soc_S_i2c_40_S_acme1_48_CHILD_NUM_STATUS_OKAY 1
#define DT_N_S_soc_S_i2c_40_S_acme1_48_STATUS_okay 1

/*
 * Devicetree node: /soc/spi@50
 *
 * Node identifier: DT_N_S_soc_S_spi_50
 *
 * Binding (compatible = acme,spi):
 *   $ZEPHYR_BASE/dts/bindings/spi/acme,spi.yaml
 */
#define DT_N_S_soc_S_spi_50_FOREACH_NODELABEL(fn) fn(spi1)
#define DT_N_S_soc_S_spi_50_STATUS_disabled 1

/*
 * Devicetree node: /none
 *
 * Node identifier: DT_N_S_none
 *
 * Binding (compatible = acme,none):
 *   $ZEPHYR_BASE/dts/bindings/misc/acme,none.yaml
 */
#define DT_N_S_none_STATUS_okay 1
`);
  settings("CONFIG_GPIO=y\n");
});
afterAll(() => { for (const d of [base, build]) rmSync(d, { recursive: true, force: true }); });

describe("what a file of the tree is compiled with", () => {
  const at = (f: string) => compiledWith(base, path.join(base, f));
  it("reads the settings along the way to it, the outermost first", () => {
    expect(at("kernel/poll.c")).toEqual(["CONFIG_POLL"]);
    expect(at("subsys/settings/src/settings_init.c")).toEqual(["CONFIG_SETTINGS"]);
    expect(at("drivers/sensor/acme/acme1/acme1.c")).toEqual(["CONFIG_SENSOR", "CONFIG_ACME1"]);
  });
  it("reads the if() a file is in, a choice of settings as one, and nothing for its else()", () => {
    expect(at("kernel/mempool.c")).toEqual(["CONFIG_KERNEL_MEM_POOL"]);
    expect(at("subsys/bluetooth/host/conn.c")).toEqual(["CONFIG_BT", "CONFIG_BT_HOST", "CONFIG_BT_CENTRAL or CONFIG_BT_PERIPHERAL"]);
    expect(at("subsys/bluetooth/host/hci.c")).toEqual(["CONFIG_BT", "CONFIG_BT_HOST"]);
  });
  it("tells a file that is always compiled from one no build file names", () => {
    expect(at("lib/always.c")).toEqual([]);
    expect(at("drivers/sensor/acme/acme1/acme1.h")).toBeUndefined();
  });
});

describe("the setting that builds a function", () => {
  it("is found by the function's name, also where Zephyr calls it through its system calls", () => {
    expect(builtWith(base, ["z_impl_k_poll", "settings_load"])).toEqual(new Map([["k_poll", { file: "kernel/poll.c", needs: ["CONFIG_POLL"] }], ["settings_load", { file: "subsys/settings/src/settings_store.c", needs: ["CONFIG_SETTINGS"] }]]));
  });
  it("is what all versions of it share, and nothing where they share none", () => {
    expect(builtWith(base, ["hwinfo_get_device_id"]).get("hwinfo_get_device_id")).toEqual({ file: "drivers/hwinfo", needs: ["CONFIG_HWINFO"] });
    expect(builtWith(base, ["crc16"]).size).toBe(0);
  });
  it("also reads the condition a function has inside its file, and leaves a file's own function alone", () => {
    expect(builtWith(base, ["extra_there"]).get("extra_there")!.needs).toEqual(["CONFIG_ALWAYS_EXTRA"]);
    expect(builtWith(base, ["private_one", "nowhere"]).size).toBe(0);
  });
});

describe("what is said of what the linker did not find", () => {
  it("names the settings, once for the functions that share them", () => {
    expect(linkedText(base, undefinedRefs("settings_subsys_init", "settings_load", "sys_reboot"), build).split("\n")).toEqual([
      "settings_subsys_init, settings_load are parts of Zephyr this build has not turned on (subsys/settings/src/settings_init.c, subsys/settings/src/settings_store.c): set CONFIG_SETTINGS=y in prj.conf.",
      "sys_reboot is a part of Zephyr this build has not turned on (lib/reboot.c): set CONFIG_REBOOT=y in prj.conf.",
    ]);
  });
  it("leaves out what the build has already, and a setting that cannot be set by hand", () => {
    settings("CONFIG_BT=y\n");
    expect(linkedText(base, undefinedRefs("bt_conn_go"), build)).toContain("set CONFIG_BT_CENTRAL=y or CONFIG_BT_PERIPHERAL=y in prj.conf.");
    settings("CONFIG_GPIO=y\n");
    expect(linkedText(base, undefinedRefs("bt_enable"), build)).toMatch(/set CONFIG_BT=y in prj\.conf\.$/);
  });
  it("says nothing of the program's own functions, nor of an output without such a line", () => {
    expect(linkedText(base, undefinedRefs("my_function"), build)).toBe("");
    expect(linkedText(base, "src/main.c:3:1: error: expected ';' before '}' token", build)).toBe("");
    expect(linkedText(undefined, undefinedRefs("k_poll"), build)).toBe("");
  });
  it("says what random numbers take on the chip built for, by the generator its devicetree names", () => {
    const asks = undefinedRefs("z_impl_sys_rand_get", "sys_csrand_get");
    const chip = (text: string) => { const dir = mkdtempSync(path.join(os.tmpdir(), "linked-chip-")); put(dir, "zephyr/include/generated/zephyr/devicetree_generated.h", text); const said = linkedText(base, asks, dir); rmSync(dir, { recursive: true, force: true }); return said; };
    expect(linkedText(base, asks, path.join(build, "none"))).toMatch(/CONFIG_ENTROPY_GENERATOR=y turns it on; where it has none \(many small chips\), CONFIG_TEST_RANDOM_GENERATOR=y gives numbers that can be guessed: right for trying a program out, not for a product/);
    expect(linkedText(base, asks, build)).toMatch(/This chip has no generator that Zephyr drives\. CONFIG_TEST_RANDOM_GENERATOR=y gives/);
    const rng = (status: string) => `#define DT_CHOSEN_zephyr_entropy DT_N_S_soc_S_rng_5\n#define DT_N_S_soc_S_rng_5_FOREACH_NODELABEL(fn) fn(rng)\n#define DT_N_S_soc_S_rng_5_CHILD_NUM_STATUS_OKAY 0\n#define DT_N_S_soc_S_rng_5_STATUS_${status} 1\n`;
    expect(chip(rng("disabled"))).toMatch(/The chip has a generator, which is turned off\. Turn it on in the overlay: &rng \{ status = "okay"; \};$/);
    expect(chip(rng("okay"))).toMatch(/Set CONFIG_ENTROPY_GENERATOR=y, which turns the chip's own generator on\.$/);
  });
  it("says what the kernel's heap takes", () => {
    expect(linkedText(base, undefinedRefs("k_malloc", "k_free"), build)).toBe("The program takes memory from the kernel's heap (k_malloc), which has no size unless one is set: CONFIG_HEAP_MEM_POOL_SIZE=<bytes>.");
  });
});

describe("a device without a driver", () => {
  it("is named, with the settings its driver lacks, read from beside the driver's header", () => {
    expect(undriven(base, undefinedRefs("__device_dts_ord_41"), build)).toEqual(["The program uses the device acme1@48 (acme,acme1), whose driver was not built: prj.conf lacks CONFIG_SENSOR=y (and CONFIG_ACME1=y, where it does not follow by itself)."]);
    settings("CONFIG_SENSOR=y\n");
    expect(undriven(base, undefinedRefs("__device_dts_ord_41"), build)).toEqual(["The program uses the device acme1@48 (acme,acme1), whose driver was not built: prj.conf lacks CONFIG_ACME1=y."]);
    settings("CONFIG_GPIO=y\n");
  });
  it("is given what its driver's setting depends on, which Zephyr leaves out without a word where it is off", () => {
    const own = readFileSync(path.join(base, "Kconfig.all"), "utf8");
    const more = "\tdepends on DT_HAS_ACME_ACME1_ENABLED\n\tdepends on ACMEBUS && !ACMEOLD\n\tdepends on ACMEA || ACMEB\n";
    put(base, "Kconfig.all", own.replace("\tbool \"Acme's thermometer\"\n", (m) => m + more));
    put(base, "drivers/bus/Kconfig", "config ACMEBUS\n\tbool \"Bus\"\nconfig ACMEOLD\n\tbool \"Old\"\nconfig ACMEA\n\tbool \"A\"\nconfig ACMEB\n\tbool \"B\"\n");
    settings("CONFIG_SENSOR=y\n");
    // The settings of a tree are read once for each release.
    put(base, "VERSION", "VERSION_MAJOR = 4\nVERSION_MINOR = 6\nPATCHLEVEL = 9\n");
    expect(undriven(base, undefinedRefs("__device_dts_ord_41"), build)[0]).toMatch(/lacks CONFIG_ACMEBUS=y \(and CONFIG_ACME1=y, where it does not follow by itself\)\.$/);
    put(base, "Kconfig.all", own);
    put(base, "VERSION", "VERSION_MAJOR = 4\nVERSION_MINOR = 5\nPATCHLEVEL = 1\n");
    settings("CONFIG_GPIO=y\n");
  });
  it("is said to be turned off where its node is, with the line that turns it on", () => {
    expect(undriven(base, undefinedRefs("__device_dts_ord_42"), build)).toEqual(['The program uses the device spi@50, which is turned off in the devicetree (status = "disabled"). Turn it on in the overlay: &spi1 { status = "okay"; };']);
  });
  it("is left to other words where Zephyr has no driver for it, or the build left no devicetree", () => {
    expect(undriven(base, undefinedRefs("__device_dts_ord_43"), build)).toEqual([]);
    expect(undriven(base, undefinedRefs("__device_dts_ord_41"), path.join(build, "none"))).toEqual([]);
    expect(undriven(base, undefinedRefs("__device_dts_ord_41"), undefined)).toEqual([]);
  });
});

describe("a failed build in plain words", () => {
  it("does not quote a guide on a call that is there and only not turned on, and does on one that went", () => {
    const was = process.env.ZEPHYR_BASE;
    process.env.ZEPHYR_BASE = base;
    try {
      expect(whyNotBuilt(undefinedRefs("sys_reboot"), "nucleo_g431rb", build)).toBe("sys_reboot is a part of Zephyr this build has not turned on (lib/reboot.c): set CONFIG_REBOOT=y in prj.conf.");
      expect(whyNotBuilt(undefinedRefs("old_call"), "nucleo_g431rb", build)).toContain("old_call has been replaced by new_call");
    } finally { if (was === undefined) delete process.env.ZEPHYR_BASE; else process.env.ZEPHYR_BASE = was; }
  });
});
