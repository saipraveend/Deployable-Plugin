import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { boardBuses, bindings, driverFacts, driverText, eepromIn, examples, findDriver, generatorOf, librariesLacking, pinSaid, pinWritten } from "./drivers.js";

/**
 * A small Zephyr of the tests' own: one board, and a part of every kind the lookup tells apart, each written the way
 * the real tree writes them. Every part in it is made up in what it says, but the shapes are the tree's.
 */
const FILES: Record<string, string> = {
  VERSION: "VERSION_MAJOR = 4\nVERSION_MINOR = 5\nPATCHLEVEL = 1\nVERSION_TWEAK = 0\nEXTRAVERSION =\n",
  "west.yml": "manifest: {}\n",
  "soc/acme/soc.yml": "family:\n- name: acme\n  series:\n  - name: ac1\n    socs:\n    - name: ac100\n",
  "boards/acme/ac100dk/board.yml": "board:\n  name: ac100dk\n  full_name: AC100 DK\n  vendor: acme\n  socs:\n  - name: ac100\n",
  "boards/acme/ac100dk/ac100dk_defconfig": "CONFIG_SERIAL=y\n",
  "boards/acme/ac100dk/ac100dk.dts": `/dts-v1/;
#include <acme/ac100.dtsi>
/ {
	model = "AC100 DK";
	compatible = "acme,ac100dk";
	chosen { zephyr,console = &uart0; };
	leds { compatible = "gpio-leds"; led0: led_0 { gpios = <&gpiob 3 GPIO_ACTIVE_HIGH>; }; };
};
&pinctrl {
	i2c0_default: i2c0_default { pinmux = <I2C0_SDA_PB9>, <I2C0_SCL_PB8>; };
	spi1_default: spi1_default { pinmux = <SPI1_SCK_PA5>, <SPI1_MISO_PA6>, <SPI1_MOSI_PA7>; };
	uart0_default: uart0_default { pinmux = <UART0_TX_PA2>, <UART0_RX_PA3>; };
	uart1_default: uart1_default { pinmux = <UART1_TX_PC4>, <UART1_RX_PC5>; };
};
arduino_i2c: &i2c0 {
	status = "okay";
	pinctrl-0 = <&i2c0_default>;
	light: vndl10@23 { compatible = "vnd,vndl10"; reg = <0x23>; };
};
arduino_spi: &spi1 { status = "okay"; pinctrl-0 = <&spi1_default>; cs-gpios = <&gpiob 6 GPIO_ACTIVE_LOW>; };
&uart0 { status = "okay"; pinctrl-0 = <&uart0_default>; };
&uart1 { status = "okay"; pinctrl-0 = <&uart1_default>; };
`,
  "dts/bindings/base/base.yaml": "properties:\n  compatible:\n    type: string-array\n    required: true\n  reg:\n    type: array\n  status:\n    type: string\n",
  "dts/bindings/i2c/i2c-device.yaml": "include: base.yaml\non-bus: i2c\nproperties:\n  reg:\n    required: true\n",
  "dts/bindings/spi/spi-device.yaml": "include: base.yaml\non-bus: spi\nproperties:\n  reg:\n    required: true\n  spi-max-frequency:\n    type: int\n    required: true\n",
  "dts/bindings/w1/w1-device.yaml": "include: base.yaml\non-bus: w1\n",
  "dts/bindings/uart/uart-device.yaml": "include: base.yaml\non-bus: uart\n",
  // On two buses, and in the driver's settings under another part's name.
  "dts/bindings/sensor/vnd,vndt280-i2c.yaml": 'description: VNDT280 environmental sensor\ncompatible: "vnd,vndt280"\ninclude: ["i2c-device.yaml"]\n',
  "dts/bindings/sensor/vnd,vndt280-spi.yaml": 'description: VNDT280 environmental sensor\ncompatible: "vnd,vndt280"\ninclude: ["spi-device.yaml"]\n',
  "drivers/sensor/vndt280/Kconfig": 'config VNDT280\n\tbool "VNDT280/VNDP280 sensor"\n\tdefault y\n\tdepends on DT_HAS_VND_VNDT280_ENABLED\n',
  "drivers/sensor/vndt280/vndt280.c": "#define DT_DRV_COMPAT vnd_vndt280\nstatic int get(void) { return chan == SENSOR_CHAN_AMBIENT_TEMP || chan == SENSOR_CHAN_PRESS || chan == SENSOR_CHAN_ALL; }\n",
  "samples/sensor/vndt280/src/main.c": "int main(void) { return 0; }\n",
  "samples/sensor/vndt280/arduino_i2c.overlay": '&arduino_i2c { vndt280@77 { compatible = "vnd,vndt280"; reg = <0x77>; }; };\n',
  "boards/shields/weather/weather.overlay": '&arduino_i2c { vndt280@76 { compatible = "vnd,vndt280"; reg = <0x76>; }; };\n',
  "boards/shields/weather2/weather2.overlay": '&arduino_i2c { vndt280@76 { compatible = "vnd,vndt280"; reg = <0x76>; }; };\n',
  // One name for a whole family.
  "dts/bindings/sensor/vnd,vsh3xd.yaml": 'description: VSH3xD humidity sensor\ncompatible: "vnd,vsh3xd"\ninclude: ["i2c-device.yaml"]\n',
  "drivers/sensor/vsh3xd/Kconfig": "config VSH3XD\n\tbool\n\tdefault y\n\tdepends on DT_HAS_VND_VSH3XD_ENABLED\n",
  "drivers/sensor/vsh3xd/vsh3xd.c": "#define DT_DRV_COMPAT vnd_vsh3xd\nint c = SENSOR_CHAN_HUMIDITY;\n",
  // Only a name on another's driver, which every real node of it says beside its own.
  "dts/bindings/sensor/vnd,vacc12.yaml": 'description: VACC12 3-axis accelerometer\ncompatible: "vnd,vacc12"\ninclude: ["i2c-device.yaml"]\n',
  "dts/bindings/sensor/vnd,vacc.yaml": 'description: VACC accelerometer family\ncompatible: "vnd,vacc"\ninclude: ["i2c-device.yaml"]\n',
  "drivers/sensor/vacc/Kconfig": "config VACC\n\tbool\n\tdefault y\n\tdepends on DT_HAS_VND_VACC_ENABLED\n\tdepends on ZEPHYR_HAL_VND_MODULE\n",
  "drivers/sensor/vacc/vacc.c": "#define DT_DRV_COMPAT vnd_vacc\nint c = SENSOR_CHAN_ACCEL_XYZ;\n#if defined(CONFIG_VACC_SENSORHUB)\nint h = SENSOR_CHAN_PRESS;\n#endif\n",
  "boards/shields/acc/acc.overlay": '&arduino_i2c { vacc12@18 { compatible = "vnd,vacc12", "vnd,vacc"; reg = <0x18>; }; };\n',
  // Described, with no driver at all.
  "dts/bindings/sensor/vnd,vghost.yaml": 'description: VGHOST sensor\ncompatible: "vnd,vghost"\ninclude: ["i2c-device.yaml"]\n',
  // On plain pins, which are the person's to name.
  "dts/bindings/sensor/aosong,dht.yaml": 'description: |\n  DHT family, a single-wire humidity and temperature sensor (DHT11, DHT22, AM2302)\ncompatible: "aosong,dht"\ninclude: base.yaml\nproperties:\n  dio-gpios:\n    type: phandle-array\n    required: true\n    description: Pin on which the sensor is connected.\n  dht22:\n    type: boolean\n    description: Set for the DHT22.\n',
  "drivers/sensor/dht/Kconfig": "config DHT\n\tbool\n\tdefault y\n\tdepends on DT_HAS_AOSONG_DHT_ENABLED\n",
  "drivers/sensor/dht/dht.c": "#define DT_DRV_COMPAT aosong_dht\nint a = SENSOR_CHAN_AMBIENT_TEMP, b = SENSOR_CHAN_HUMIDITY;\n",
  // One wire, which needs a bus of its own.
  "dts/bindings/sensor/maxim,ds18b20.yaml": 'description: 1-Wire temperature sensor\ncompatible: "maxim,ds18b20"\ninclude: ["w1-device.yaml"]\nproperties:\n  resolution:\n    type: int\n    required: true\n',
  "drivers/sensor/ds18b20/Kconfig": "config DS18B20\n\tbool\n\tdefault y\n\tdepends on DT_HAS_MAXIM_DS18B20_ENABLED\n",
  "drivers/sensor/ds18b20/ds18b20.c": "#define DT_DRV_COMPAT maxim_ds18b20\nint a = SENSOR_CHAN_AMBIENT_TEMP;\n",
  "samples/sensor/ds18b20/w1.overlay": '&w1 { ds18b20 { compatible = "maxim,ds18b20"; resolution = <12>; }; };\n',
  // A display that hangs on SPI through mipi-dbi.
  "dts/bindings/mipi-dbi/mipi-dbi-device.yaml": "include: base.yaml\non-bus: mipi-dbi\nproperties:\n  mipi-max-frequency:\n    type: int\n    required: true\n",
  "dts/bindings/display/vnd,vtft.yaml": 'description: VTFT display controller\ncompatible: "vnd,vtft"\ninclude: ["mipi-dbi-device.yaml"]\nproperties:\n  width:\n    type: int\n    required: true\n  height:\n    type: int\n    required: true\n',
  "drivers/display/Kconfig.vtft": "config VTFT\n\tbool\n\tdefault y\n\tdepends on DT_HAS_VND_VTFT_ENABLED\n",
  "drivers/display/vtft.c": "#define DT_DRV_COMPAT vnd_vtft\n#undef DT_DRV_COMPAT\n#define DT_DRV_COMPAT vnd_vtft9\n",
  "boards/shields/tft/tft.overlay": '/ { mipi_dbi { compatible = "zephyr,mipi-dbi-spi"; vtft@0 { compatible = "vnd,vtft"; reg = <0>; mipi-max-frequency = <20000000>; width = <240>; height = <320>; }; }; };\n',
  // An EEPROM, whose size is in its number; a GPS on a serial port.
  "dts/bindings/mtd/atmel,at24.yaml": 'description: I2C EEPROMs\ncompatible: "atmel,at24"\ninclude: ["i2c-device.yaml"]\nproperties:\n  size:\n    type: int\n    required: true\n  pagesize:\n    type: int\n    required: true\n  address-width:\n    type: int\n    required: true\n  timeout:\n    type: int\n    required: true\n',
  "drivers/eeprom/Kconfig": "config EEPROM_AT24\n\tbool\n\tdefault y\n\tdepends on DT_HAS_ATMEL_AT24_ENABLED\n",
  "drivers/eeprom/eeprom_at2x.c": "#define DT_DRV_COMPAT atmel_at24\n",
  "tests/drivers/build_all/eeprom/app.overlay": '&i2c0 { eeprom@0 { compatible = "atmel,at24"; reg = <0x0>; size = <1024>; pagesize = <16>; address-width = <8>; timeout = <5>; }; };\n',
  "dts/bindings/gnss/gnss-nmea-generic.yaml": 'description: Generic NMEA GNSS module\ncompatible: "gnss-nmea-generic"\ninclude: ["uart-device.yaml"]\n',
  "drivers/gnss/Kconfig": "config GNSS_NMEA_GENERIC\n\tbool\n\tdefault y\n\tdepends on DT_HAS_GNSS_NMEA_GENERIC_ENABLED\n",
  "drivers/gnss/gnss_nmea_generic.c": "#define DT_DRV_COMPAT gnss_nmea_generic\n",
  // On the board already.
  "dts/bindings/sensor/vnd,vndl10.yaml": 'description: VNDL10 ambient light sensor\ncompatible: "vnd,vndl10"\ninclude: ["i2c-device.yaml"]\n',
  "drivers/sensor/vndl10/Kconfig": "config VNDL10\n\tbool\n\tdefault y\n\tdepends on DT_HAS_VND_VNDL10_ENABLED\n",
  "drivers/sensor/vndl10/vndl10.c": "#define DT_DRV_COMPAT vnd_vndl10\nint a = SENSOR_CHAN_LIGHT;\n",
  // Two ways in one choice: a library outside Zephyr, or a driver of its own.
  "dts/bindings/lora/vnd,vlora2.yaml": 'description: VLORA2 modem\ncompatible: "vnd,vlora2"\ninclude: ["spi-device.yaml"]\nproperties:\n  reset-gpios:\n    type: phandle-array\n    required: true\n    description: Pin of the modem\'s RESET.\n',
  "dts/bindings/lora/vnd,vlora1.yaml": 'description: VLORA1 modem\ncompatible: "vnd,vlora1"\ninclude: ["spi-device.yaml"]\n',
  "drivers/lora/Kconfig": 'menuconfig LORA\n\tbool "LoRa"\n\nchoice LORA_BACKEND\n\tprompt "backend"\n\nconfig LORA_BACKEND_LIB\n\tbool\n\tdepends on ZEPHYR_VLIB_MODULE\n\tdepends on DT_HAS_VND_VLORA1_ENABLED || DT_HAS_VND_VLORA2_ENABLED\n\nconfig LORA_BACKEND_NATIVE\n\tbool\n\tdepends on DT_HAS_VND_VLORA2_ENABLED\n\nendchoice\n\nconfig VLORA\n\tbool "driver"\n\tdefault y\n\tdepends on DT_HAS_VND_VLORA1_ENABLED || DT_HAS_VND_VLORA2_ENABLED\n',
  "drivers/lora/vlora.c": "#define DT_DRV_COMPAT vnd_vlora1\n#undef DT_DRV_COMPAT\n#define DT_DRV_COMPAT vnd_vlora2\n",
  // A radio that must be told one of a few things, which its boards say each in their own way.
  "dts/bindings/lora/vnd,vlora3.yaml": 'description: VLORA3 modem\ncompatible: "vnd,vlora3"\ninclude: ["spi-device.yaml"]\nproperties:\n  power-output:\n    type: string\n    description: Which pin the antenna uses. Required when neither of the two enable pins is given.\n    enum: ["rfo", "pa-boost"]\n',
  "drivers/lora/Kconfig.vlora3": "config LORA_VLORA3\n\tbool\n\tdefault y\n\tdepends on DT_HAS_VND_VLORA3_ENABLED\n",
  "drivers/lora/vlora3.c": "#define DT_DRV_COMPAT vnd_vlora3\n",
  ...Object.fromEntries(["one", "two", "three"].map((b, i) => [`boards/shields/lora_${b}/lora_${b}.overlay`, `&arduino_spi { vlora3@0 { compatible = "vnd,vlora3"; reg = <0>; spi-max-frequency = <1000000>; power-output = "${i ? "pa-boost" : "rfo"}"; }; };\n`])),
  // An I/O expander: the usual number of pins is none it takes, and a sample still says a property that went.
  "dts/bindings/gpio/gpio-controller.yaml": "properties:\n  ngpios:\n    type: int\n    default: 32\n    description: This property indicates the number of in-use slots\n",
  "dts/bindings/gpio/vnd,vpcf857x.yaml": 'description: VPCF857x 8/16-bit I/O expander\ncompatible: "vnd,vpcf857x"\ninclude: ["i2c-device.yaml", "gpio-controller.yaml"]\nproperties:\n  ngpios:\n    enum: [8, 16]\n  width:\n    type: int\n    required: true\n',
  "drivers/gpio/Kconfig.vpcf857x": "config GPIO_VPCF857X\n\tbool\n\tdefault y\n\tdepends on DT_HAS_VND_VPCF857X_ENABLED\n",
  "drivers/gpio/gpio_vpcf857x.c": "#define DT_DRV_COMPAT vnd_vpcf857x\n",
  "samples/drivers/vpcf/boards/ac100dk.overlay": '&arduino_i2c { vpcf857x@20 { compatible = "vnd,vpcf857x"; reg = <0x20>; width = <1>; old-one = <5>; }; };\n',
  // Another display on the same driver, which no board of the tree has.
  "dts/bindings/display/vnd,vtft9.yaml": 'description: VTFT9 display controller\ncompatible: "vnd,vtft9"\ninclude: ["mipi-dbi-device.yaml"]\nproperties:\n  width:\n    type: int\n    required: true\n  height:\n    type: int\n    required: true\n',
  "drivers/display/Kconfig.vtft9": "config VTFT9\n\tbool\n\tdefault y\n\tdepends on DT_HAS_VND_VTFT9_ENABLED\n",
  // A converter only a test has, at no speed at all, whose number of cells is fixed.
  "dts/bindings/adc/vnd,vadc.yaml": 'description: VADC3208 converter\ncompatible: "vnd,vadc3208"\ninclude: ["spi-device.yaml"]\nproperties:\n  "#io-channel-cells":\n    const: 1\n    required: true\n    type: int\n  gain:\n    type: int\n    required: true\n',
  "drivers/adc/Kconfig": "config ADC_VADC\n\tbool\n\tdefault y\n\tdepends on DT_HAS_VND_VADC3208_ENABLED\n",
  "drivers/adc/vadc.c": "#define DT_DRV_COMPAT vnd_vadc3208\n",
  "tests/drivers/build_all/adc/app.overlay": '&spi1 { vadc@1 { compatible = "vnd,vadc3208"; reg = <1>; spi-max-frequency = <0>; gain = <3>; }; };\n',
  // Drivers Zephyr does not turn on by itself, one of which it means to take away.
  "dts/bindings/modem/vnd,vgsm.yaml": 'description: VGSM cellular modem\ncompatible: "vnd,vgsm"\ninclude: ["uart-device.yaml"]\n',
  "drivers/modem/Kconfig": 'config MODEM_VGSM\n\tbool "VGSM modem"\n\tdepends on DT_HAS_VND_VGSM_ENABLED\n',
  "drivers/modem/vgsm.c": "#define DT_DRV_COMPAT vnd_vgsm\n",
  "dts/bindings/wifi/vnd,vwifi.yaml": 'description: VWIFI Wi-Fi module\ncompatible: "vnd,vwifi"\ninclude: ["spi-device.yaml"]\n',
  "drivers/wifi/Kconfig": 'config WIFI_VWIFI\n\tbool "VWIFI"\n\tdefault y\n\tselect DEPRECATED\n\tdepends on DT_HAS_VND_VWIFI_ENABLED\n',
  "drivers/wifi/vwifi.c": "#define DT_DRV_COMPAT vnd_vwifi\n",
  // An Ethernet chip, which has no address of its own.
  "dts/bindings/ethernet/vnd,veth5500.yaml": 'description: VETH5500 Ethernet\ncompatible: "vnd,veth5500"\ninclude: ["spi-device.yaml"]\nproperties:\n  local-mac-address:\n    type: uint8-array\n',
  "drivers/ethernet/Kconfig": "config ETH_VETH5500\n\tbool\n\tdefault y\n\tdepends on DT_HAS_VND_VETH5500_ENABLED\n",
  "drivers/ethernet/veth5500.c": "#define DT_DRV_COMPAT vnd_veth5500\n",
};

let base: string;
let was: string | undefined;
beforeAll(() => {
  base = path.join(mkdtempSync(path.join(os.tmpdir(), "drivers-")), "zephyr");
  for (const [f, text] of Object.entries(FILES)) { mkdirSync(path.dirname(path.join(base, f)), { recursive: true }); writeFileSync(path.join(base, f), text); }
  was = process.env.ZEPHYR_BASE;
  process.env.ZEPHYR_BASE = base;
});
afterAll(() => {
  if (was === undefined) delete process.env.ZEPHYR_BASE; else process.env.ZEPHYR_BASE = was;
  rmSync(path.dirname(base), { recursive: true, force: true });
});

const named = (part: string) => findDriver(base, part).driver?.compatible;
/** The overlay of an answer, with its white space evened out. */
const overlay = (said: string) => /^OVERLAY [^\n]*\n([\s\S]*?)\n(?=[A-Za-z])/m.exec(said)?.[1]?.replace(/\s+/g, " ") ?? "";

describe("finding a part's driver", () => {
  it("finds it by the part's number, however it is written", () => {
    expect(["VNDT280", "vndt280", "Acme VNDT-280 sensor", "VNDT280 breakout board"].map(named)).toEqual(["vnd,vndt280", "vnd,vndt280", "vnd,vndt280", "vnd,vndt280"]);
  });
  it("finds a part the driver serves under another's name: from its settings, its description, or a family's name", () => {
    expect(named("VNDP280")).toBe("vnd,vndt280");
    expect(named("AM2302")).toBe("aosong,dht");
    expect(named("VSH31")).toBe("vnd,vsh3xd");
    expect(named("VSH30")).toBe("vnd,vsh3xd");
  });
  it("finds modules and everyday names by the part on them", () => {
    expect(["DHT22", "24C256", "AT24C256", "24LC512", "M24C64", "GPS", "NEO-6M"].map(named)).toEqual(["aosong,dht", "atmel,at24", "atmel,at24", "atmel,at24", "atmel,at24", "gnss-nmea-generic", "gnss-nmea-generic"]);
  });
  it("says what a part needs that is a plain pin to a program", () => {
    expect(driverText(base, "servo", "ac100dk")).toMatch(/PWM output: pwm_led0.*needs no driver of its own/);
    expect(driverText(base, "relay", "ac100dk")).toMatch(/digital output/);
  });
  it("never makes a driver up: it says there is none, and what comes near", () => {
    const said = driverText(base, "VNDT290", "ac100dk");
    expect(said).toContain('Zephyr 4.5.1 has no driver for "VNDT290" by that name.');
    expect(said).toContain("vnd,vndt280");
    expect(said).not.toContain("OVERLAY");
    // Described, and nothing answers for it: a node of it would be a device that is never there.
    const ghost = driverText(base, "VGHOST", "ac100dk");
    expect(ghost).toContain("has no driver of its own that answers for it");
    expect(ghost).not.toContain("OVERLAY");
  });
  it("names no part as a near one that only mentions it", () => {
    for (const p of ["VACC12", "DHT22", "VNDT280"]) expect(findDriver(base, p).near).toEqual([]);
  });
});

describe("what a driver's own files say", () => {
  const b = (c: string) => bindings(base).find((x) => x.compatible === c)!;
  it("gives its channels, not those of a part wired behind it", () => {
    expect(driverFacts(base, b("vnd,vndt280")).channels).toEqual(["AMBIENT_TEMP", "PRESS"]);
    expect(driverFacts(base, b("vnd,vacc")).channels).toEqual(["ACCEL_XYZ"]);
  });
  it("gives the setting that is its own, and the library it cannot do without", () => {
    expect(driverFacts(base, b("vnd,vacc"))).toMatchObject({ setting: "VACC", modules: ["HAL_VND"] });
    expect(driverFacts(base, b("vnd,vlora1"))).toMatchObject({ setting: "VLORA", modules: ["VLIB"] });
    // One way of the choice needs none, so none is needed.
    expect(driverFacts(base, b("vnd,vlora2"))).toMatchObject({ setting: "VLORA", modules: [] });
  });
  it("has the nodes real modules have for it, before those of a test", () => {
    expect(examples(base, "vnd,vndt280").map((e) => `${e.file} ${e.reg}`)).toEqual(["boards/shields/weather/weather.overlay 0x76", "boards/shields/weather2/weather2.overlay 0x76", "samples/sensor/vndt280/arduino_i2c.overlay 0x77"]);
  });
});

describe("the overlay for a board", () => {
  it("puts an I2C part on the connector's bus, with the pins to wire and the address most modules have", () => {
    const said = driverText(base, "VNDT280", "ac100dk");
    expect(said).toContain("the I2C bus arduino_i2c (i2c0), pins SDA PB9, SCL PB8");
    expect(overlay(said)).toBe('&arduino_i2c { vndt280: vndt280@76 { compatible = "vnd,vndt280"; reg = <0x76>; /* or 0x77, as the module is set */ }; }; / { aliases { ambient-temp0 = &vndt280; pressure0 = &vndt280; }; };');
    expect(said).toContain("OVERLAY boards/ac100dk.overlay");
    expect(said).toContain("prj.conf: CONFIG_SENSOR=y, CONFIG_I2C=y. Its driver (CONFIG_VNDT280) turns on by itself");
    expect(said).toContain("Channels its driver answers: ambient_temp, press.");
    expect(said).toContain("so the same code");
  });
  it("says every name a node needs, where the part is on another's driver", () => {
    expect(overlay(driverText(base, "VACC12", "ac100dk"))).toContain('compatible = "vnd,vacc12", "vnd,vacc"; reg = <0x18>;');
    expect(driverText(base, "VACC12", "ac100dk")).toContain("built from a library outside Zephyr (hal_vnd)");
  });
  it("leaves the person's own pins for them to name, and says which part of a family it is", () => {
    const said = driverText(base, "DHT22", "ac100dk");
    expect(overlay(said)).toContain("dio-gpios = <&gpiob PIN GPIO_ACTIVE_HIGH>; /* Pin on which the sensor is connected */ dht22;");
    expect(said).toContain("PIN stands for a pin the person must name (dio-gpios)");
    expect(overlay(driverText(base, "DHT11", "ac100dk"))).not.toContain("dht22;");
  });
  it("gives a 1-Wire part a bus of its own", () => {
    expect(overlay(driverText(base, "DS18B20", "ac100dk"))).toMatch(/w1_bus: w1 \{ compatible = "zephyr,w1-gpio"; gpios = <&gpiob PIN .*4\.7 kOhm.* ds18b20: ds18b20 \{ compatible = "maxim,ds18b20"; resolution = <12>;/);
  });
  it("hangs a display on SPI through mipi-dbi, as the shield for it is laid out", () => {
    const said = driverText(base, "VTFT", "ac100dk");
    expect(overlay(said)).toMatch(/compatible = "zephyr,mipi-dbi-spi"; spi-dev = <&arduino_spi>; dc-gpios = <&gpiob PIN .*vtft: vtft@0 \{ compatible = "vnd,vtft"; reg = <0>; mipi-max-frequency = <20000000>; width = <240>; height = <320>;.*zephyr,display = &vtft;/);
    expect(said).toContain("chip select PB6");
    expect(said).toContain("set them to the person's own module");
  });
  it("gives a serial part the port the board does not print on", () => {
    const said = driverText(base, "NEO-6M", "ac100dk");
    expect(said).toContain("the UART bus uart1, pins TX PC4, RX PC5");
    expect(overlay(said)).toContain("&uart1 { current-speed = <9600>;");
  });
  it("adds only the names the code uses for a part that is on the board already", () => {
    const said = driverText(base, "VNDL10", "ac100dk");
    expect(said).toContain("It is on ac100dk already (node light of its own file): nothing to wire.");
    expect(overlay(said)).toBe("/ { aliases { light0 = &light; }; };");
    expect(driverText(base, "", "ac100dk")).toContain("light: vnd,vndl10");
  });
  it("sizes an EEPROM by its number, not by the node of a test", () => {
    const said = overlay(driverText(base, "24C256", "ac100dk"));
    expect(said).toContain("size = <32768>; pagesize = <64>; address-width = <16>;");
    expect(driverText(base, "24C256", "ac100dk")).toContain("Its kind is eeprom: read and written with eeprom_read and eeprom_write");
  });
  it("says one of a few things as most boards say it, and names the others", () => {
    expect(overlay(driverText(base, "VLORA3", "ac100dk"))).toContain('power-output = "pa-boost"; /* or rfo: Which pin the antenna uses */');
  });
  it("gives an I/O expander its number of pins, from its own number, and no property its description no longer has", () => {
    const said = overlay(driverText(base, "VPCF8574", "ac100dk"));
    expect(said).toContain("ngpios = <8>; /* the number of its pins */ width = <1>; };");
    expect(said).not.toContain("old-one");
    expect(overlay(driverText(base, "VPCF8575", "ac100dk"))).toContain("ngpios = <16>;");
  });
  it("takes what no board says from the part's nearest relative on the same driver, and says that", () => {
    const said = driverText(base, "VTFT9", "ac100dk");
    expect(overlay(said)).toContain('compatible = "vnd,vtft9"; reg = <0>; mipi-max-frequency = <20000000>; width = <240>; height = <320>;');
    expect(said).toContain("No board of Zephyr's has this part: the values are those of boards/shields/tft/tft.overlay for its relative vnd,vtft, which has the same driver. Check each against the person's own module.");
    expect(driverText(base, "VTFT", "ac100dk")).not.toContain("relative");
  });
  it("gives a bus a speed that works where only a test of the driver has the part, and the cells their fixed number", () => {
    const said = overlay(driverText(base, "VADC3208", "ac100dk"));
    expect(said).toContain("spi-max-frequency = <1000000>; /* a speed any part takes: its data sheet gives the fastest */");
    expect(said).toContain("#io-channel-cells = <1>;");
    expect(said).toContain("gain = <3>; /* from a test of the driver: check it against the part */");
    expect(said).not.toContain("<…>");
  });
  it("turns on a driver that does not follow from the node, and the settings its kind is of no use without", () => {
    const said = driverText(base, "VGSM", "ac100dk");
    expect(said).toContain("Its kind is cellular modem");
    expect(said).toMatch(/prj\.conf: CONFIG_MODEM=y, .*CONFIG_UART_INTERRUPT_DRIVEN=y, CONFIG_MODEM_VGSM=y, CONFIG_SERIAL=y, .*\. CONFIG_MODEM_VGSM is its driver\./);
  });
  it("says that Zephyr means to take a driver away", () => {
    const said = driverText(base, "VWIFI", "ac100dk");
    expect(said).toContain("Zephyr marks this driver as deprecated: a later release may not have it.");
    expect(said).toContain("CONFIG_WIFI=y, CONFIG_NETWORKING=y, CONFIG_NET_IPV4=y, CONFIG_NET_SOCKETS=y, CONFIG_NET_MGMT=y, CONFIG_NET_MGMT_EVENT=y, CONFIG_SPI=y");
  });
  it("gives an Ethernet chip an address, and says it is to be another for each board", () => {
    const said = driverText(base, "VETH5500", "ac100dk");
    expect(overlay(said)).toContain("local-mac-address = [02 00 00 00 00 01]; /* its address on the network: another one for each board made */");
    expect(said).toContain("CONFIG_ETH_DRIVER=y");
  });
  it("says so where the board is not one Zephyr has, and writes the overlay for none", () => {
    expect(driverText(base, "VNDT280", "no_such_board")).toContain("The overlay below is not written for it.");
    expect(driverText(base, "VNDT280")).toContain("OVERLAY boards/<board>.overlay");
  });
});

describe("an EEPROM's figures, from its number", () => {
  it.each([
    ["24C02", 256, 8, 8], ["AT24C32", 4096, 32, 16], ["24LC256", 32768, 64, 16], ["24FC512", 65536, 128, 16], ["24C1024", 131072, 128, 16], ["24LC1025", 131072, 128, 16], ["AT24CM02", 262144, 256, 16], ["M24C64", 8192, 32, 16],
    ["25LC040", 512, 8, 8], ["AT25010", 128, 8, 8], ["25LC640", 8192, 32, 16], ["25AA1024", 131072, 256, 24], ["AT25M01", 131072, 256, 24], ["M95256", 32768, 64, 16], ["M95M04", 524288, 256, 24],
  ])("%s", (part, size, pagesize, width) => { expect(eepromIn(part)).toEqual({ size, pagesize, width }); });
  it("gives none for a number that is not one", () => { for (const p of ["W25Q128", "BME280", "24C03", "SSD1306", "2425"]) expect(eepromIn(p)).toBeUndefined(); });
});

describe("pins as the board's legend has them", () => {
  it("reads each maker's way of writing one", () => {
    expect(["I2C0_SDA_GPIO21", "SPI2_MOSI_GPIO13", "i2c1_sda_pb9", "NRF_PSEL(TWIM_SDA, 0, 26)", "RA_PSEL(RA_PSEL_I2C, 4, 1)", "I2C1_SCL_PB_8"].map(pinSaid)).toEqual(["SDA GPIO21", "MOSI GPIO13", "SDA PB9", "SDA P0.26", "P401", "SCL PB8"]);
    expect(pinWritten("<&gpiob 6 GPIO_ACTIVE_LOW>")).toBe("PB6");
    expect(pinWritten("<&gpio1 12 GPIO_ACTIVE_LOW>", "#include <nordic/nrf52840.dtsi>")).toBe("P1.12");
    expect(pinWritten("<&gpio0 5 0>", "#include <raspberrypi/rp2040.dtsi>")).toBe("GP5");
    expect(pinWritten("<&gpio1 2 0>", "#include <espressif/esp32.dtsi>")).toBe("GPIO34");
    expect(pinWritten("<&arduino_header 16 GPIO_ACTIVE_LOW>")).toBe("D10 of the Arduino header");
  });
  it("leaves out the port the board prints on, and a flash chip's bus", () => {
    const buses = boardBuses(FILES["boards/acme/ac100dk/ac100dk.dts"]!);
    expect(buses.map((b) => `${b.kind} ${b.label}`)).toEqual(["i2c arduino_i2c", "spi arduino_spi", "uart uart1"]);
    expect(boardBuses('&qspi { status = "okay"; };\n&flexspi0 { status = "okay"; };\n')).toEqual([]);
  });
});

describe("the random number generator of a board's chip", () => {
  const chip = (name: string, text: string) => { const f = path.join(base, "dts", "arm", "acme", name); mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, text); };
  const board = (name: string, more = "") => `/dts-v1/;\n#include <acme/${name}>\n/ { model = "x"; };\n${more}`;
  it("is read from the chip's own file, which may take another beside it, and from what the board says of it", () => {
    chip("common.dtsi", '/ { chosen { zephyr,entropy = &rng; };\n\tsoc { rng: rng@5 { compatible = "acme,rng"; reg = <0x5 0x4>; status = "disabled"; }; };\n};\n');
    chip("ac200.dtsi", '#include "common.dtsi"\n');
    chip("ac300.dtsi", '/ { chosen { zephyr,entropy = &trng; };\n\tsoc { trng: trng@5 { compatible = "acme,trng"; }; };\n};\n');
    chip("ac400.dtsi", "/ { soc { }; }; /* no zephyr,entropy = &rng here */\n");
    expect(generatorOf(base, board("ac200.dtsi"))).toEqual({ off: "rng" });
    expect(generatorOf(base, board("ac200.dtsi", '&rng { status = "okay"; };'))).toBe("on");
    expect(generatorOf(base, board("ac300.dtsi"))).toBe("on");
    expect(generatorOf(base, board("ac400.dtsi"))).toBeUndefined();
  });
  it("is asked for only by a part that is used through the network code, and is stood in for where there is none", () => {
    const said = driverText(base, "VETH5500", "ac100dk");
    expect(said).toMatch(/^prj\.conf: .*CONFIG_TEST_RANDOM_GENERATOR=y\./m);
    expect(said).toContain("ac100dk's chip has no random number generator that Zephyr drives, and network code needs one");
    expect(driverText(base, "VNDT280", "ac100dk")).not.toContain("RANDOM");
    // Without a board nothing is known of the chip, and nothing is said of it.
    expect(driverText(base, "VETH5500")).not.toContain("RANDOM");
  });
});

describe("the libraries a failed build went without", () => {
  it("reads them from the settings' own report", () => {
    expect(librariesLacking(base, "warning: LSM6DSO (defined at …) has direct dependencies ZEPHYR_HAL_ST_MODULE (=n) && SENSOR (=y)", "/nowhere")).toEqual(["HAL_ST"]);
  });
  it("reads them from a library that takes another, from Zephyr's own part for one, and from a header that is not there", () => {
    expect(librariesLacking(base, "CMake Error at CMakeLists.txt:3 (add_subdirectory):\n  … ZEPHYR_TF_PSA_CRYPTO_MODULE_DIR …", "/nowhere")).toEqual(["TF_PSA_CRYPTO"]);
    expect(librariesLacking(base, "warning: HAS_SEMTECH_RADIO_DRIVERS (defined at modules/loramac-node/Kconfig:9) has direct dependencies 0 with value n", "/nowhere")).toEqual(["LORAMAC_NODE"]);
    expect(librariesLacking(base, "fatal error: ff.h: No such file or directory", "/nowhere")).toEqual(["FATFS"]);
    expect(librariesLacking(base, "src/main.c:2:10: fatal error: lvgl.h: No such file or directory", "/nowhere")).toEqual(["LVGL"]);
    expect(librariesLacking(base, "src/main.c:2:10: fatal error: mine.h: No such file or directory", "/nowhere")).toEqual([]);
    // LVGL's settings are in LVGL, so prj.conf stops the build before any header does.
    expect(librariesLacking(base, "prj.conf:4: warning: attempt to assign the value 'y' to the undefined symbol LV_USE_LABEL", "/nowhere")).toEqual(["LVGL"]);
    expect(librariesLacking(base, "prj.conf:4: warning: attempt to assign the value 'y' to the undefined symbol LVOLT", "/nowhere")).toEqual([]);
  });
  it("asks for Mbed TLS and the cryptography it is built on together", () => {
    expect(librariesLacking(base, "warning: MBEDTLS (defined at …) has direct dependencies ZEPHYR_MBEDTLS_MODULE (=n)", "/nowhere").sort()).toEqual(["MBEDTLS", "TF_PSA_CRYPTO"]);
  });
  it("finds the part behind a device the link did not find", () => {
    const build = path.join(path.dirname(base), "build");
    const at = path.join(build, "zephyr", "include", "generated", "zephyr");
    mkdirSync(at, { recursive: true });
    writeFileSync(path.join(at, "devicetree_generated.h"), "/*\n *   7   /soc/i2c@0/vacc12@18\n */\n\n/*\n * Devicetree node: /soc/i2c@0/vacc12@18\n *\n * Binding (compatible = vnd,vacc):\n *   $ZEPHYR_BASE/dts/bindings/sensor/vnd,vacc.yaml\n */\n");
    expect(librariesLacking(base, "main.c:8: undefined reference to `__device_dts_ord_7'", build)).toEqual(["HAL_VND"]);
    expect(librariesLacking(base, "main.c:8: undefined reference to `my_own_function'", build)).toEqual([]);
  });
});

/** The installed Zephyr, where the person's own is there: the names are the real tree's. */
const TREE = path.join(os.homedir(), ".deployable", "zephyr", "ws", "zephyr");
describe.runIf(existsSync(path.join(TREE, "dts", "bindings")))("on the installed Zephyr", () => {
  it("finds the parts people wire most", () => {
    const of = (p: string) => findDriver(TREE, p).driver?.compatible;
    expect(["BME280", "BMP280", "SHT31", "DHT22", "DS18B20", "MPU6050", "LSM6DS3", "BH1750", "VL53L0X", "HC-SR04", "INA219", "ADS1115", "SSD1306", "ILI9341", "ST7789", "DS3231", "W25Q128", "MCP23017", "PCA9685", "SX1276", "W5500"].map(of)).toEqual(
      ["bosch,bme280", "bosch,bme280", "sensirion,sht3xd", "aosong,dht", "maxim,ds18b20", "invensense,mpu6050", "st,lsm6dsl", "rohm,bh1750", "st,vl53l0x", "hc-sr04", "ti,ina219", "ti,ads1115", "solomon,ssd1306", "ilitek,ili9341", "sitronix,st7789v", "maxim,ds3231-mfd", "jedec,spi-nor", "microchip,mcp23017", "nxp,pca9685-pwm", "semtech,sx1276", "wiznet,w5500"]);
  });
  it("says there is none for a part it has no driver for", () => {
    for (const p of ["MFRC522", "NRF24L01", "MLX90614"]) expect(driverText(TREE, p)).toContain(`has no driver for "${p}" by that name`);
  });
});
