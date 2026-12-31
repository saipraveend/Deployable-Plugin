// Written by `npm run load-esp` (server/browser/build.mjs). Do not edit.
"use strict";
(() => {
  var __create = Object.create;
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __getProtoOf = Object.getPrototypeOf;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __esm = (fn, res, err) => function __init() {
    if (err) throw err[0];
    try {
      return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
    } catch (e) {
      throw err = [e], e;
    }
  };
  var __commonJS = (cb, mod) => function __require() {
    try {
      return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
    } catch (e) {
      throw mod = 0, e;
    }
  };
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
    // If the importer is in node compatibility mode or this is not an ESM
    // file that has been converted to a CommonJS file using a Babel-
    // compatible transform (i.e. "__esModule" has not been set), then set
    // "default" to the CommonJS "module.exports" for node compatibility.
    isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
    mod
  ));

  // apart:pako
  var require_pako = __commonJS({
    "apart:pako"(exports, module) {
      module.exports = globalThis.espPako;
    }
  });

  // node_modules/atob-lite/atob-browser.js
  var require_atob_browser = __commonJS({
    "node_modules/atob-lite/atob-browser.js"(exports, module) {
      module.exports = function _atob(str) {
        return atob(str);
      };
    }
  });

  // stub:esp32
  var require_esp32 = __commonJS({
    "stub:esp32"(exports, module) {
      module.exports = globalThis.espStubs["esp32"];
    }
  });

  // stub:esp32c2
  var require_esp32c2 = __commonJS({
    "stub:esp32c2"(exports, module) {
      module.exports = globalThis.espStubs["esp32c2"];
    }
  });

  // stub:esp32c3
  var require_esp32c3 = __commonJS({
    "stub:esp32c3"(exports, module) {
      module.exports = globalThis.espStubs["esp32c3"];
    }
  });

  // stub:esp32c5
  var require_esp32c5 = __commonJS({
    "stub:esp32c5"(exports, module) {
      module.exports = globalThis.espStubs["esp32c5"];
    }
  });

  // stub:esp32c6
  var require_esp32c6 = __commonJS({
    "stub:esp32c6"(exports, module) {
      module.exports = globalThis.espStubs["esp32c6"];
    }
  });

  // stub:esp32c61
  var require_esp32c61 = __commonJS({
    "stub:esp32c61"(exports, module) {
      module.exports = globalThis.espStubs["esp32c61"];
    }
  });

  // stub:esp32h2
  var require_esp32h2 = __commonJS({
    "stub:esp32h2"(exports, module) {
      module.exports = globalThis.espStubs["esp32h2"];
    }
  });

  // stub:esp32h4
  var require_esp32h4 = __commonJS({
    "stub:esp32h4"(exports, module) {
      module.exports = globalThis.espStubs["esp32h4"];
    }
  });

  // stub:esp32h21
  var require_esp32h21 = __commonJS({
    "stub:esp32h21"(exports, module) {
      module.exports = globalThis.espStubs["esp32h21"];
    }
  });

  // stub:esp32p4-rev1
  var require_esp32p4_rev1 = __commonJS({
    "stub:esp32p4-rev1"(exports, module) {
      module.exports = globalThis.espStubs["esp32p4-rev1"];
    }
  });

  // stub:esp32p4
  var require_esp32p4 = __commonJS({
    "stub:esp32p4"(exports, module) {
      module.exports = globalThis.espStubs["esp32p4"];
    }
  });

  // stub:esp32s2
  var require_esp32s2 = __commonJS({
    "stub:esp32s2"(exports, module) {
      module.exports = globalThis.espStubs["esp32s2"];
    }
  });

  // stub:esp32s3
  var require_esp32s3 = __commonJS({
    "stub:esp32s3"(exports, module) {
      module.exports = globalThis.espStubs["esp32s3"];
    }
  });

  // stub:esp32s31
  var require_esp32s31 = __commonJS({
    "stub:esp32s31"(exports, module) {
      module.exports = globalThis.espStubs["esp32s31"];
    }
  });

  // stub:esp8266
  var require_esp8266 = __commonJS({
    "stub:esp8266"(exports, module) {
      module.exports = globalThis.espStubs["esp8266"];
    }
  });

  // node_modules/esptool-js/lib/targets/rom.js
  var ROM;
  var init_rom = __esm({
    "node_modules/esptool-js/lib/targets/rom.js"() {
      ROM = class {
        constructor() {
          this.FLASH_SIZES = {
            "1MB": 0,
            "2MB": 16,
            "4MB": 32,
            "8MB": 48,
            "16MB": 64,
            "32MB": 80,
            "64MB": 96,
            "128MB": 112
          };
          this.FLASH_FREQUENCY = {
            "80m": 15,
            "40m": 0,
            "26m": 1,
            "20m": 2
          };
          this.USES_MAGIC_VALUE = false;
          this.USB_OTG_SUPPORTED = false;
        }
        /**
         * Get the chip erase size.
         * @param {number} offset - Offset to start erase.
         * @param {number} size - Size to erase.
         * @returns {number} The erase size of the chip as number.
         */
        getEraseSize(offset, size) {
          return size;
        }
      };
    }
  });

  // node_modules/esptool-js/lib/targets/esp8266.js
  var esp8266_exports = {};
  __export(esp8266_exports, {
    ESP8266ROM: () => ESP8266ROM
  });
  var ESP8266ROM;
  var init_esp8266 = __esm({
    "node_modules/esptool-js/lib/targets/esp8266.js"() {
      init_rom();
      ESP8266ROM = class extends ROM {
        constructor() {
          super(...arguments);
          this.CHIP_NAME = "ESP8266";
          this.USES_MAGIC_VALUE = true;
          this.CHIP_DETECT_MAGIC_VALUE = [4293968129];
          this.EFUSE_RD_REG_BASE = 1072693328;
          this.UART_CLKDIV_REG = 1610612756;
          this.UART_CLKDIV_MASK = 1048575;
          this.XTAL_CLK_DIVIDER = 2;
          this.FLASH_WRITE_SIZE = 16384;
          this.BOOTLOADER_FLASH_OFFSET = 0;
          this.UART_DATE_REG_ADDR = 0;
          this.FLASH_SIZES = {
            "512KB": 0,
            "256KB": 16,
            "1MB": 32,
            "2MB": 48,
            "4MB": 64,
            "2MB-c1": 80,
            "4MB-c1": 96,
            "8MB": 128,
            "16MB": 144
          };
          this.FLASH_FREQUENCY = {
            "80m": 15,
            "40m": 0,
            "26m": 1,
            "20m": 2
          };
          this.MEMORY_MAP = [
            [1072693248, 1072693264, "DPORT"],
            [1073643520, 1073741824, "DRAM"],
            [1074790400, 1074823168, "IRAM"],
            [1075843088, 1076760592, "IROM"]
          ];
          this.SPI_REG_BASE = 1610613248;
          this.SPI_USR_OFFS = 28;
          this.SPI_USR1_OFFS = 32;
          this.SPI_USR2_OFFS = 36;
          this.SPI_MOSI_DLEN_OFFS = void 0;
          this.SPI_MISO_DLEN_OFFS = void 0;
          this.SPI_W0_OFFS = 64;
          this.getChipFeatures = async (loader) => {
            const features = ["WiFi"];
            if (await this.getChipDescription(loader) == "ESP8285")
              features.push("Embedded Flash");
            return features;
          };
        }
        async readEfuse(loader, offset) {
          const addr = this.EFUSE_RD_REG_BASE + 4 * offset;
          loader.debug("Read efuse " + addr);
          return await loader.readReg(addr);
        }
        async getChipDescription(loader) {
          const efuse3 = await this.readEfuse(loader, 2);
          const efuse0 = await this.readEfuse(loader, 0);
          const is8285 = (efuse0 & 1 << 4 | efuse3 & 1 << 16) != 0;
          return is8285 ? "ESP8285" : "ESP8266EX";
        }
        async getCrystalFreq(loader) {
          const uartDiv = await loader.readReg(this.UART_CLKDIV_REG) & this.UART_CLKDIV_MASK;
          const etsXtal = loader.transport.baudrate * uartDiv / 1e6 / this.XTAL_CLK_DIVIDER;
          let normXtal;
          if (etsXtal > 33) {
            normXtal = 40;
          } else {
            normXtal = 26;
          }
          if (Math.abs(normXtal - etsXtal) > 1) {
            loader.info("WARNING: Detected crystal freq " + etsXtal + "MHz is quite different to normalized freq " + normXtal + "MHz. Unsupported crystal in use?");
          }
          return normXtal;
        }
        _d2h(d) {
          const h = (+d).toString(16);
          return h.length === 1 ? "0" + h : h;
        }
        async readMac(loader) {
          let mac0 = await this.readEfuse(loader, 0);
          mac0 = mac0 >>> 0;
          let mac1 = await this.readEfuse(loader, 1);
          mac1 = mac1 >>> 0;
          let mac3 = await this.readEfuse(loader, 3);
          mac3 = mac3 >>> 0;
          const mac = new Uint8Array(6);
          if (mac3 != 0) {
            mac[0] = mac3 >> 16 & 255;
            mac[1] = mac3 >> 8 & 255;
            mac[2] = mac3 & 255;
          } else if ((mac1 >> 16 & 255) == 0) {
            mac[0] = 24;
            mac[1] = 254;
            mac[2] = 52;
          } else if ((mac1 >> 16 & 255) == 1) {
            mac[0] = 172;
            mac[1] = 208;
            mac[2] = 116;
          } else {
            loader.error("Unknown OUI");
          }
          mac[3] = mac1 >> 8 & 255;
          mac[4] = mac1 & 255;
          mac[5] = mac0 >> 24 & 255;
          return this._d2h(mac[0]) + ":" + this._d2h(mac[1]) + ":" + this._d2h(mac[2]) + ":" + this._d2h(mac[3]) + ":" + this._d2h(mac[4]) + ":" + this._d2h(mac[5]);
        }
        getEraseSize(offset, size) {
          return size;
        }
      };
      ESP8266ROM.IROM_MAP_START = 1075838976;
      ESP8266ROM.IROM_MAP_END = 1076887552;
    }
  });

  // node_modules/esptool-js/lib/targets/esp32.js
  var esp32_exports = {};
  __export(esp32_exports, {
    ESP32ROM: () => ESP32ROM
  });
  var ESP32ROM;
  var init_esp32 = __esm({
    "node_modules/esptool-js/lib/targets/esp32.js"() {
      init_rom();
      ESP32ROM = class extends ROM {
        constructor() {
          super(...arguments);
          this.CHIP_NAME = "ESP32";
          this.IMAGE_CHIP_ID = 0;
          this.USES_MAGIC_VALUE = true;
          this.EFUSE_RD_REG_BASE = 1073061888;
          this.DR_REG_SYSCON_BASE = 1073111040;
          this.UART_CLKDIV_REG = 1072955412;
          this.UART_CLKDIV_MASK = 1048575;
          this.UART_DATE_REG_ADDR = 1610612856;
          this.XTAL_CLK_DIVIDER = 1;
          this.IROM_MAP_START = 1074593792;
          this.IROM_MAP_END = 1077936128;
          this.DROM_MAP_START = 1061158912;
          this.DROM_MAP_END = 1065353216;
          this.MEMORY_MAP = [
            [0, 65536, "PADDING"],
            [1061158912, 1065353216, "DROM"],
            [1065353216, 1069547520, "EXTRAM_DATA"],
            [1073217536, 1073225728, "RTC_DRAM"],
            [1073283072, 1073741824, "BYTE_ACCESSIBLE"],
            [1073405952, 1073741824, "DRAM"],
            [1073610752, 1073741820, "DIRAM_DRAM"],
            [1073741824, 1074200576, "IROM"],
            [1074200576, 1074233344, "CACHE_PRO"],
            [1074233344, 1074266112, "CACHE_APP"],
            [1074266112, 1074397184, "IRAM"],
            [1074397184, 1074528252, "DIRAM_IRAM"],
            [1074528256, 1074536448, "RTC_IRAM"],
            [1074593792, 1077936128, "IROM"],
            [1342177280, 1342185472, "RTC_DATA"]
          ];
          this.FLASH_SIZES = {
            "1MB": 0,
            "2MB": 16,
            "4MB": 32,
            "8MB": 48,
            "16MB": 64,
            "32MB": 80,
            "64MB": 96,
            "128MB": 112
          };
          this.FLASH_FREQUENCY = {
            "80m": 15,
            "40m": 0,
            "26m": 1,
            "20m": 2
          };
          this.FLASH_WRITE_SIZE = 1024;
          this.BOOTLOADER_FLASH_OFFSET = 4096;
          this.SPI_REG_BASE = 1072963584;
          this.SPI_USR_OFFS = 28;
          this.SPI_USR1_OFFS = 32;
          this.SPI_USR2_OFFS = 36;
          this.SPI_W0_OFFS = 128;
          this.SPI_MOSI_DLEN_OFFS = 40;
          this.SPI_MISO_DLEN_OFFS = 44;
        }
        async readEfuse(loader, offset) {
          const addr = this.EFUSE_RD_REG_BASE + 4 * offset;
          loader.debug("Read efuse " + addr);
          return await loader.readReg(addr);
        }
        async getPkgVersion(loader) {
          const word3 = await this.readEfuse(loader, 3);
          let pkgVersion = word3 >> 9 & 7;
          pkgVersion += (word3 >> 2 & 1) << 3;
          return pkgVersion;
        }
        async getChipRevision(loader) {
          const word3 = await this.readEfuse(loader, 3);
          const word5 = await this.readEfuse(loader, 5);
          const apbCtlDate = await loader.readReg(this.DR_REG_SYSCON_BASE + 124);
          const revBit0 = word3 >> 15 & 1;
          const revBit1 = word5 >> 20 & 1;
          const revBit2 = apbCtlDate >> 31 & 1;
          if (revBit0 != 0) {
            if (revBit1 != 0) {
              if (revBit2 != 0) {
                return 3;
              } else {
                return 2;
              }
            } else {
              return 1;
            }
          }
          return 0;
        }
        async getChipDescription(loader) {
          const chipDesc = [
            "ESP32-D0WDQ6",
            "ESP32-D0WD",
            "ESP32-D2WD",
            "",
            "ESP32-U4WDH",
            "ESP32-PICO-D4",
            "ESP32-PICO-V3-02"
          ];
          let chipName = "";
          const pkgVersion = await this.getPkgVersion(loader);
          const chipRevision = await this.getChipRevision(loader);
          const rev3 = chipRevision == 3;
          const single_core = await this.readEfuse(loader, 3) & 1 << 0;
          if (single_core != 0) {
            chipDesc[0] = "ESP32-S0WDQ6";
            chipDesc[1] = "ESP32-S0WD";
          }
          if (rev3) {
            chipDesc[5] = "ESP32-PICO-V3";
          }
          if (pkgVersion >= 0 && pkgVersion <= 6) {
            chipName = chipDesc[pkgVersion];
          } else {
            chipName = "Unknown ESP32";
          }
          if (rev3 && (pkgVersion === 0 || pkgVersion === 1)) {
            chipName += "-V3";
          }
          return chipName + " (revision " + chipRevision + ")";
        }
        async getChipFeatures(loader) {
          const features = ["Wi-Fi"];
          const word3 = await this.readEfuse(loader, 3);
          const chipVerDisBt = word3 & 1 << 1;
          if (chipVerDisBt === 0) {
            features.push(" BT");
          }
          const chipVerDisAppCpu = word3 & 1 << 0;
          if (chipVerDisAppCpu !== 0) {
            features.push(" Single Core");
          } else {
            features.push(" Dual Core");
          }
          const chipCpuFreqRated = word3 & 1 << 13;
          if (chipCpuFreqRated !== 0) {
            const chipCpuFreqLow = word3 & 1 << 12;
            if (chipCpuFreqLow !== 0) {
              features.push(" 160MHz");
            } else {
              features.push(" 240MHz");
            }
          }
          const pkgVersion = await this.getPkgVersion(loader);
          if ([2, 4, 5, 6].indexOf(pkgVersion) !== -1) {
            features.push(" Embedded Flash");
          }
          if (pkgVersion === 6) {
            features.push(" Embedded PSRAM");
          }
          const word4 = await this.readEfuse(loader, 4);
          const adcVref = word4 >> 8 & 31;
          if (adcVref !== 0) {
            features.push(" VRef calibration in efuse");
          }
          const blk3PartRes = word3 >> 14 & 1;
          if (blk3PartRes !== 0) {
            features.push(" BLK3 partially reserved");
          }
          const word6 = await this.readEfuse(loader, 6);
          const codingScheme = word6 & 3;
          const codingSchemeArr = ["None", "3/4", "Repeat (UNSUPPORTED)", "Invalid"];
          features.push(" Coding Scheme " + codingSchemeArr[codingScheme]);
          return features;
        }
        async getCrystalFreq(loader) {
          const uartDiv = await loader.readReg(this.UART_CLKDIV_REG) & this.UART_CLKDIV_MASK;
          const etsXtal = loader.transport.baudrate * uartDiv / 1e6 / this.XTAL_CLK_DIVIDER;
          let normXtal;
          if (etsXtal > 33) {
            normXtal = 40;
          } else {
            normXtal = 26;
          }
          if (Math.abs(normXtal - etsXtal) > 1) {
            loader.info("WARNING: Unsupported crystal in use");
          }
          return normXtal;
        }
        _d2h(d) {
          const h = (+d).toString(16);
          return h.length === 1 ? "0" + h : h;
        }
        async readMac(loader) {
          let mac0 = await this.readEfuse(loader, 1);
          mac0 = mac0 >>> 0;
          let mac1 = await this.readEfuse(loader, 2);
          mac1 = mac1 >>> 0;
          const mac = new Uint8Array(6);
          mac[0] = mac1 >> 8 & 255;
          mac[1] = mac1 & 255;
          mac[2] = mac0 >> 24 & 255;
          mac[3] = mac0 >> 16 & 255;
          mac[4] = mac0 >> 8 & 255;
          mac[5] = mac0 & 255;
          return this._d2h(mac[0]) + ":" + this._d2h(mac[1]) + ":" + this._d2h(mac[2]) + ":" + this._d2h(mac[3]) + ":" + this._d2h(mac[4]) + ":" + this._d2h(mac[5]);
        }
      };
    }
  });

  // node_modules/esptool-js/lib/targets/esp32c3.js
  var esp32c3_exports = {};
  __export(esp32c3_exports, {
    ESP32C3ROM: () => ESP32C3ROM
  });
  var ESP32C3ROM;
  var init_esp32c3 = __esm({
    "node_modules/esptool-js/lib/targets/esp32c3.js"() {
      init_esp32();
      ESP32C3ROM = class extends ESP32ROM {
        constructor() {
          super(...arguments);
          this.CHIP_NAME = "ESP32-C3";
          this.IMAGE_CHIP_ID = 5;
          this.USES_MAGIC_VALUE = false;
          this.EFUSE_BASE = 1610647552;
          this.MAC_EFUSE_REG = this.EFUSE_BASE + 68;
          this.UART_CLKDIV_REG = 1072955412;
          this.UART_CLKDIV_MASK = 1048575;
          this.UART_DATE_REG_ADDR = 1610612860;
          this.FLASH_WRITE_SIZE = 1024;
          this.BOOTLOADER_FLASH_OFFSET = 0;
          this.SPI_REG_BASE = 1610620928;
          this.SPI_USR_OFFS = 24;
          this.SPI_USR1_OFFS = 28;
          this.SPI_USR2_OFFS = 32;
          this.SPI_MOSI_DLEN_OFFS = 36;
          this.SPI_MISO_DLEN_OFFS = 40;
          this.SPI_W0_OFFS = 88;
          this.IROM_MAP_START = 1107296256;
          this.IROM_MAP_END = 1115684864;
          this.MEMORY_MAP = [
            [0, 65536, "PADDING"],
            [1006632960, 1015021568, "DROM"],
            [1070071808, 1070465024, "DRAM"],
            [1070104576, 1070596096, "BYTE_ACCESSIBLE"],
            [1072693248, 1072824320, "DROM_MASK"],
            [1073741824, 1074135040, "IROM_MASK"],
            [1107296256, 1115684864, "IROM"],
            [1077395456, 1077805056, "IRAM"],
            [1342177280, 1342185472, "RTC_IRAM"],
            [1342177280, 1342185472, "RTC_DRAM"],
            [1611653120, 1611661312, "MEM_INTERNAL2"]
          ];
        }
        async getPkgVersion(loader) {
          const numWord = 3;
          const block1Addr = this.EFUSE_BASE + 68;
          const addr = block1Addr + 4 * numWord;
          const word3 = await loader.readReg(addr);
          const pkgVersion = word3 >> 21 & 7;
          return pkgVersion;
        }
        async getChipRevision(loader) {
          const block1Addr = this.EFUSE_BASE + 68;
          const numWord = 3;
          const pos = 18;
          const addr = block1Addr + 4 * numWord;
          const ret = (await loader.readReg(addr) & 7 << pos) >> pos;
          return ret;
        }
        async getMinorChipVersion(loader) {
          const hiNumWord = 5;
          const hiAddr = this.EFUSE_BASE + 68 + 4 * hiNumWord;
          const hi = await loader.readReg(hiAddr) >> 23 & 1;
          const lowNumWord = 3;
          const lowAddr = this.EFUSE_BASE + 68 + 4 * lowNumWord;
          const low = await loader.readReg(lowAddr) >> 18 & 7;
          return (hi << 3) + low;
        }
        async getMajorChipVersion(loader) {
          const numWord = 5;
          const addr = this.EFUSE_BASE + 68 + 4 * numWord;
          return await loader.readReg(addr) >> 24 & 3;
        }
        async getChipDescription(loader) {
          const chipDesc = {
            0: "ESP32-C3 (QFN32)",
            1: "ESP8685 (QFN28)",
            2: "ESP32-C3 AZ (QFN32)",
            3: "ESP8686 (QFN24)"
          };
          const chipIndex = await this.getPkgVersion(loader);
          const majorRev = await this.getMajorChipVersion(loader);
          const minorRev = await this.getMinorChipVersion(loader);
          return `${chipDesc[chipIndex] || "Unknown ESP32-C3"} (revision v${majorRev}.${minorRev})`;
        }
        async getFlashCap(loader) {
          const numWord = 3;
          const block1Addr = this.EFUSE_BASE + 68;
          const addr = block1Addr + 4 * numWord;
          const registerValue = await loader.readReg(addr);
          const flashCap = registerValue >> 27 & 7;
          return flashCap;
        }
        async getFlashVendor(loader) {
          const numWord = 4;
          const block1Addr = this.EFUSE_BASE + 68;
          const addr = block1Addr + 4 * numWord;
          const registerValue = await loader.readReg(addr);
          const vendorId = registerValue >> 0 & 7;
          const vendorMap = {
            1: "XMC",
            2: "GD",
            3: "FM",
            4: "TT",
            5: "ZBIT"
          };
          return vendorMap[vendorId] || "";
        }
        async getChipFeatures(loader) {
          const features = ["Wi-Fi", "BLE"];
          const flashMap = {
            0: null,
            1: "Embedded Flash 4MB",
            2: "Embedded Flash 2MB",
            3: "Embedded Flash 1MB",
            4: "Embedded Flash 8MB"
          };
          const flashCap = await this.getFlashCap(loader);
          const flashVendor = await this.getFlashVendor(loader);
          const flash = flashMap[flashCap];
          const flashDescription = flash !== void 0 ? flash : "Unknown Embedded Flash";
          if (flash !== null) {
            features.push(`${flashDescription} (${flashVendor})`);
          }
          return features;
        }
        async getCrystalFreq(loader) {
          return 40;
        }
        _d2h(d) {
          const h = (+d).toString(16);
          return h.length === 1 ? "0" + h : h;
        }
        async readMac(loader) {
          let mac0 = await loader.readReg(this.MAC_EFUSE_REG);
          mac0 = mac0 >>> 0;
          let mac1 = await loader.readReg(this.MAC_EFUSE_REG + 4);
          mac1 = mac1 >>> 0 & 65535;
          const mac = new Uint8Array(6);
          mac[0] = mac1 >> 8 & 255;
          mac[1] = mac1 & 255;
          mac[2] = mac0 >> 24 & 255;
          mac[3] = mac0 >> 16 & 255;
          mac[4] = mac0 >> 8 & 255;
          mac[5] = mac0 & 255;
          return this._d2h(mac[0]) + ":" + this._d2h(mac[1]) + ":" + this._d2h(mac[2]) + ":" + this._d2h(mac[3]) + ":" + this._d2h(mac[4]) + ":" + this._d2h(mac[5]);
        }
        getEraseSize(offset, size) {
          return size;
        }
      };
    }
  });

  // node_modules/esptool-js/lib/targets/esp32c2.js
  var esp32c2_exports = {};
  __export(esp32c2_exports, {
    ESP32C2ROM: () => ESP32C2ROM
  });
  var ESP32C2ROM;
  var init_esp32c2 = __esm({
    "node_modules/esptool-js/lib/targets/esp32c2.js"() {
      init_esp32c3();
      ESP32C2ROM = class extends ESP32C3ROM {
        constructor() {
          super(...arguments);
          this.CHIP_NAME = "ESP32-C2";
          this.IMAGE_CHIP_ID = 12;
          this.EFUSE_BASE = 1610647552;
          this.MAC_EFUSE_REG = this.EFUSE_BASE + 64;
          this.UART_CLKDIV_REG = 1610612756;
          this.UART_CLKDIV_MASK = 1048575;
          this.UART_DATE_REG_ADDR = 1610612860;
          this.XTAL_CLK_DIVIDER = 1;
          this.FLASH_WRITE_SIZE = 1024;
          this.BOOTLOADER_FLASH_OFFSET = 0;
          this.SPI_REG_BASE = 1610620928;
          this.SPI_USR_OFFS = 24;
          this.SPI_USR1_OFFS = 28;
          this.SPI_USR2_OFFS = 32;
          this.SPI_MOSI_DLEN_OFFS = 36;
          this.SPI_MISO_DLEN_OFFS = 40;
          this.SPI_W0_OFFS = 88;
          this.IROM_MAP_START = 1107296256;
          this.IROM_MAP_END = 1111490560;
          this.MEMORY_MAP = [
            [0, 65536, "PADDING"],
            [1006632960, 1010827264, "DROM"],
            [1070202880, 1070465024, "DRAM"],
            [1070104576, 1070596096, "BYTE_ACCESSIBLE"],
            [1072693248, 1073020928, "DROM_MASK"],
            [1073741824, 1074331648, "IROM_MASK"],
            [1107296256, 1111490560, "IROM"],
            [1077395456, 1077673984, "IRAM"]
          ];
        }
        async getPkgVersion(loader) {
          const numWord = 1;
          const block1Addr = this.EFUSE_BASE + 64;
          const addr = block1Addr + 4 * numWord;
          const word3 = await loader.readReg(addr);
          const pkgVersion = word3 >> 22 & 7;
          return pkgVersion;
        }
        async getChipRevision(loader) {
          const block1Addr = this.EFUSE_BASE + 64;
          const numWord = 1;
          const pos = 20;
          const addr = block1Addr + 4 * numWord;
          const ret = (await loader.readReg(addr) & 3 << pos) >> pos;
          return ret;
        }
        async getChipDescription(loader) {
          let desc;
          const pkgVer = await this.getPkgVersion(loader);
          if (pkgVer === 0 || pkgVer === 1) {
            desc = "ESP32-C2";
          } else {
            desc = "unknown ESP32-C2";
          }
          const chip_rev = await this.getChipRevision(loader);
          desc += " (revision " + chip_rev + ")";
          return desc;
        }
        async getChipFeatures(loader) {
          return ["Wi-Fi", "BLE"];
        }
        async getCrystalFreq(loader) {
          const uartDiv = await loader.readReg(this.UART_CLKDIV_REG) & this.UART_CLKDIV_MASK;
          const etsXtal = loader.transport.baudrate * uartDiv / 1e6 / this.XTAL_CLK_DIVIDER;
          let normXtal;
          if (etsXtal > 33) {
            normXtal = 40;
          } else {
            normXtal = 26;
          }
          if (Math.abs(normXtal - etsXtal) > 1) {
            loader.info("WARNING: Unsupported crystal in use");
          }
          return normXtal;
        }
        async changeBaudRate(loader) {
          const rom_with_26M_XTAL = await this.getCrystalFreq(loader);
          if (rom_with_26M_XTAL === 26) {
            loader.changeBaud();
          }
        }
        _d2h(d) {
          const h = (+d).toString(16);
          return h.length === 1 ? "0" + h : h;
        }
        async readMac(loader) {
          let mac0 = await loader.readReg(this.MAC_EFUSE_REG);
          mac0 = mac0 >>> 0;
          let mac1 = await loader.readReg(this.MAC_EFUSE_REG + 4);
          mac1 = mac1 >>> 0 & 65535;
          const mac = new Uint8Array(6);
          mac[0] = mac1 >> 8 & 255;
          mac[1] = mac1 & 255;
          mac[2] = mac0 >> 24 & 255;
          mac[3] = mac0 >> 16 & 255;
          mac[4] = mac0 >> 8 & 255;
          mac[5] = mac0 & 255;
          return this._d2h(mac[0]) + ":" + this._d2h(mac[1]) + ":" + this._d2h(mac[2]) + ":" + this._d2h(mac[3]) + ":" + this._d2h(mac[4]) + ":" + this._d2h(mac[5]);
        }
        getEraseSize(offset, size) {
          return size;
        }
      };
    }
  });

  // node_modules/esptool-js/lib/targets/esp32c6.js
  var esp32c6_exports = {};
  __export(esp32c6_exports, {
    ESP32C6ROM: () => ESP32C6ROM
  });
  var ESP32C6ROM;
  var init_esp32c6 = __esm({
    "node_modules/esptool-js/lib/targets/esp32c6.js"() {
      init_esp32c3();
      ESP32C6ROM = class extends ESP32C3ROM {
        constructor() {
          super(...arguments);
          this.CHIP_NAME = "ESP32-C6";
          this.IMAGE_CHIP_ID = 13;
          this.EFUSE_BASE = 1611335680;
          this.EFUSE_BLOCK1_ADDR = this.EFUSE_BASE + 68;
          this.MAC_EFUSE_REG = this.EFUSE_BASE + 68;
          this.UART_CLKDIV_REG = 1072955412;
          this.UART_CLKDIV_MASK = 1048575;
          this.UART_DATE_REG_ADDR = 1610612860;
          this.FLASH_WRITE_SIZE = 1024;
          this.BOOTLOADER_FLASH_OFFSET = 0;
          this.SPI_REG_BASE = 1610625024;
          this.SPI_USR_OFFS = 24;
          this.SPI_USR1_OFFS = 28;
          this.SPI_USR2_OFFS = 32;
          this.SPI_MOSI_DLEN_OFFS = 36;
          this.SPI_MISO_DLEN_OFFS = 40;
          this.SPI_W0_OFFS = 88;
          this.FLASH_FREQUENCY = {
            // ROM MSPI high-speed divider is wrong; 80 MHz is programmed as 40 MHz.
            "80m": 0,
            "40m": 0,
            "20m": 2
          };
          this.IROM_MAP_START = 1107296256;
          this.IROM_MAP_END = 1115684864;
          this.MEMORY_MAP = [
            [0, 65536, "PADDING"],
            [1107296256, 1124073472, "DROM"],
            [1082130432, 1082654720, "DRAM"],
            [1082130432, 1082654720, "BYTE_ACCESSIBLE"],
            [1074048e3, 1074069504, "DROM_MASK"],
            [1073741824, 1074048e3, "IROM_MASK"],
            [1107296256, 1124073472, "IROM"],
            [1082130432, 1082654720, "IRAM"],
            [1342177280, 1342193664, "RTC_IRAM"],
            [1342177280, 1342193664, "RTC_DRAM"],
            [1611653120, 1611661312, "MEM_INTERNAL2"]
          ];
        }
        async getPkgVersion(loader) {
          const numWord = 3;
          const block1Addr = this.EFUSE_BASE + 68;
          const addr = block1Addr + 4 * numWord;
          const word3 = await loader.readReg(addr);
          const pkgVersion = word3 >> 21 & 7;
          return pkgVersion;
        }
        async getChipRevision(loader) {
          const block1Addr = this.EFUSE_BASE + 68;
          const numWord = 3;
          const pos = 18;
          const addr = block1Addr + 4 * numWord;
          const ret = (await loader.readReg(addr) & 7 << pos) >> pos;
          return ret;
        }
        async getChipDescription(loader) {
          let desc;
          const pkgVer = await this.getPkgVersion(loader);
          if (pkgVer === 0) {
            desc = "ESP32-C6";
          } else {
            desc = "unknown ESP32-C6";
          }
          const chipRev = await this.getChipRevision(loader);
          desc += " (revision " + chipRev + ")";
          return desc;
        }
        async getChipFeatures(loader) {
          return ["Wi-Fi 6", "BT 5", "IEEE802.15.4"];
        }
        async getCrystalFreq(loader) {
          return 40;
        }
        _d2h(d) {
          const h = (+d).toString(16);
          return h.length === 1 ? "0" + h : h;
        }
        async readMac(loader) {
          let mac0 = await loader.readReg(this.MAC_EFUSE_REG);
          mac0 = mac0 >>> 0;
          let mac1 = await loader.readReg(this.MAC_EFUSE_REG + 4);
          mac1 = mac1 >>> 0 & 65535;
          const mac = new Uint8Array(6);
          mac[0] = mac1 >> 8 & 255;
          mac[1] = mac1 & 255;
          mac[2] = mac0 >> 24 & 255;
          mac[3] = mac0 >> 16 & 255;
          mac[4] = mac0 >> 8 & 255;
          mac[5] = mac0 & 255;
          return this._d2h(mac[0]) + ":" + this._d2h(mac[1]) + ":" + this._d2h(mac[2]) + ":" + this._d2h(mac[3]) + ":" + this._d2h(mac[4]) + ":" + this._d2h(mac[5]);
        }
        getEraseSize(offset, size) {
          return size;
        }
      };
    }
  });

  // node_modules/esptool-js/lib/targets/esp32c5.js
  var esp32c5_exports = {};
  __export(esp32c5_exports, {
    ESP32C5ROM: () => ESP32C5ROM
  });
  var ESP32C5ROM;
  var init_esp32c5 = __esm({
    "node_modules/esptool-js/lib/targets/esp32c5.js"() {
      init_esp32c6();
      ESP32C5ROM = class extends ESP32C6ROM {
        constructor() {
          super(...arguments);
          this.CHIP_NAME = "ESP32-C5";
          this.IMAGE_CHIP_ID = 23;
          this.BOOTLOADER_FLASH_OFFSET = 8192;
          this.EFUSE_BASE = 1611352064;
          this.EFUSE_BLOCK1_ADDR = this.EFUSE_BASE + 68;
          this.MAC_EFUSE_REG = this.EFUSE_BASE + 68;
          this.UART_CLKDIV_REG = 1610612756;
          this.EFUSE_RD_REG_BASE = this.EFUSE_BASE + 48;
          this.EFUSE_FORCE_USE_KEY_MANAGER_KEY_REG = this.EFUSE_BASE + 52;
          this.EFUSE_FORCE_USE_KEY_MANAGER_KEY_SHIFT = 10;
          this.FORCE_USE_KEY_MANAGER_VAL_XTS_AES_KEY = 2;
          this.EFUSE_PURPOSE_KEY0_REG = this.EFUSE_BASE + 52;
          this.EFUSE_PURPOSE_KEY0_SHIFT = 22;
          this.EFUSE_PURPOSE_KEY1_REG = this.EFUSE_BASE + 52;
          this.EFUSE_PURPOSE_KEY1_SHIFT = 27;
          this.EFUSE_PURPOSE_KEY2_REG = this.EFUSE_BASE + 56;
          this.EFUSE_PURPOSE_KEY2_SHIFT = 0;
          this.EFUSE_PURPOSE_KEY3_REG = this.EFUSE_BASE + 56;
          this.EFUSE_PURPOSE_KEY3_SHIFT = 5;
          this.EFUSE_PURPOSE_KEY4_REG = this.EFUSE_BASE + 56;
          this.EFUSE_PURPOSE_KEY4_SHIFT = 10;
          this.EFUSE_PURPOSE_KEY5_REG = this.EFUSE_BASE + 56;
          this.EFUSE_PURPOSE_KEY5_SHIFT = 15;
          this.EFUSE_DIS_DOWNLOAD_MANUAL_ENCRYPT_REG = this.EFUSE_RD_REG_BASE;
          this.EFUSE_DIS_DOWNLOAD_MANUAL_ENCRYPT = 1 << 20;
          this.EFUSE_SPI_BOOT_CRYPT_CNT_REG = this.EFUSE_BASE + 52;
          this.EFUSE_SPI_BOOT_CRYPT_CNT_MASK = 7 << 16;
          this.EFUSE_SECURE_BOOT_EN_REG = this.EFUSE_BASE + 56;
          this.EFUSE_SECURE_BOOT_EN_MASK = 1 << 25;
          this.IROM_MAP_START = 1107296256;
          this.IROM_MAP_END = 1140850688;
          this.DROM_MAP_START = 1107296256;
          this.DROM_MAP_END = 1140850688;
          this.PCR_SYSCLK_CONF_REG = 1611227408;
          this.PCR_SYSCLK_XTAL_FREQ_V = 127 << 24;
          this.PCR_SYSCLK_XTAL_FREQ_S = 24;
          this.XTAL_CLK_DIVIDER = 1;
          this.UARTDEV_BUF_NO = 1082520852;
          this.CHIP_DETECT_MAGIC_VALUE = [285294703, 1675706479, 1607549039, 820080751];
          this.FLASH_FREQUENCY = {
            "80m": 15,
            "40m": 0,
            "20m": 2
          };
          this.MEMORY_MAP = [
            [0, 65536, "PADDING"],
            [1107296256, 1140850688, "DROM"],
            [1082130432, 1082523648, "DRAM"],
            [1082130432, 1082523648, "BYTE_ACCESSIBLE"],
            [1073979392, 1074003968, "DROM_MASK"],
            [1073741824, 1073979392, "IROM_MASK"],
            [1107296256, 1140850688, "IROM"],
            [1082130432, 1082523648, "IRAM"],
            [1342177280, 1342193664, "RTC_IRAM"],
            [1342177280, 1342193664, "RTC_DRAM"],
            [1611653120, 1611661312, "MEM_INTERNAL2"]
          ];
          this.UF2_FAMILY_ID = 4145808195;
          this.EFUSE_MAX_KEY = 5;
          this.PURPOSE_VAL_XTS_AES128_KEY = 4;
          this.KEY_PURPOSES = {
            0: "USER/EMPTY",
            1: "ECDSA_KEY",
            4: "XTS_AES_128_KEY",
            5: "HMAC_DOWN_ALL",
            6: "HMAC_DOWN_JTAG",
            7: "HMAC_DOWN_DIGITAL_SIGNATURE",
            8: "HMAC_UP",
            9: "SECURE_BOOT_DIGEST0",
            10: "SECURE_BOOT_DIGEST1",
            11: "SECURE_BOOT_DIGEST2",
            12: "KM_INIT_KEY",
            15: "XTS_AES_128_PSRAM_KEY",
            16: "ECDSA_KEY_P192",
            17: "ECDSA_KEY_P384_L",
            18: "ECDSA_KEY_P384_H"
          };
        }
        async getPkgVersion(loader) {
          const numWord = 2;
          return await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * numWord) >> 26 & 7;
        }
        async getMinorChipVersion(loader) {
          const numWord = 2;
          return await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * numWord) >> 0 & 15;
        }
        async getMajorChipVersion(loader) {
          const numWord = 2;
          return await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * numWord) >> 4 & 3;
        }
        async getChipDescription(loader) {
          const pkgVer = await this.getPkgVersion(loader);
          let desc;
          if (pkgVer === 0) {
            desc = "ESP32-C5";
          } else {
            desc = "unknown ESP32-C5";
          }
          const majorRev = await this.getMajorChipVersion(loader);
          const minorRev = await this.getMinorChipVersion(loader);
          return `${desc} (revision v${majorRev}.${minorRev})`;
        }
        async getChipFeatures(loader) {
          return ["Wi-Fi 6 (dual-band)", "BT 5 (LE)", "IEEE802.15.4", "Single Core + LP Core", "240MHz"];
        }
        async getCrystalFreq(loader) {
          const uartDiv = await loader.readReg(this.UART_CLKDIV_REG) & this.UART_CLKDIV_MASK;
          const etsXtal = loader.transport.baudrate * uartDiv / 1e6 / this.XTAL_CLK_DIVIDER;
          let normXtal;
          if (etsXtal > 45) {
            normXtal = 48;
          } else if (etsXtal > 33) {
            normXtal = 40;
          } else {
            normXtal = 26;
          }
          if (Math.abs(normXtal - etsXtal) > 1) {
            loader.info("WARNING: Unsupported crystal in use");
          }
          return normXtal;
        }
        async getCrystalFreqRomExpect(loader) {
          return (await loader.readReg(this.PCR_SYSCLK_CONF_REG) & this.PCR_SYSCLK_XTAL_FREQ_V) >> this.PCR_SYSCLK_XTAL_FREQ_S;
        }
        async getKeyBlockPurpose(loader, keyBlock) {
          if (keyBlock < 0 || keyBlock > this.EFUSE_MAX_KEY) {
            throw new Error(`Valid key block numbers must be in range 0-${this.EFUSE_MAX_KEY}`);
          }
          const regShiftDictionary = [
            [this.EFUSE_PURPOSE_KEY0_REG, this.EFUSE_PURPOSE_KEY0_SHIFT],
            [this.EFUSE_PURPOSE_KEY1_REG, this.EFUSE_PURPOSE_KEY1_SHIFT],
            [this.EFUSE_PURPOSE_KEY2_REG, this.EFUSE_PURPOSE_KEY2_SHIFT],
            [this.EFUSE_PURPOSE_KEY3_REG, this.EFUSE_PURPOSE_KEY3_SHIFT],
            [this.EFUSE_PURPOSE_KEY4_REG, this.EFUSE_PURPOSE_KEY4_SHIFT],
            [this.EFUSE_PURPOSE_KEY5_REG, this.EFUSE_PURPOSE_KEY5_SHIFT]
          ];
          const [reg, shift] = regShiftDictionary[keyBlock];
          const registerValue = await loader.readReg(reg);
          return registerValue >> shift & 31;
        }
        async isFlashEncryptionKeyValid(loader) {
          const purposes = [];
          for (let i = 0; i <= this.EFUSE_MAX_KEY; i++) {
            const purpose = await this.getKeyBlockPurpose(loader, i);
            purposes.push(purpose);
          }
          if (purposes.some((p) => p === this.PURPOSE_VAL_XTS_AES128_KEY)) {
            return true;
          }
          const registerValue = await loader.readReg(this.EFUSE_FORCE_USE_KEY_MANAGER_KEY_REG);
          return (registerValue >> this.EFUSE_FORCE_USE_KEY_MANAGER_KEY_SHIFT & this.FORCE_USE_KEY_MANAGER_VAL_XTS_AES_KEY) !== 0;
        }
        checkSpiConnection(loader, spiConnection) {
          if (!spiConnection.every((pin) => pin >= 0 && pin <= 28)) {
            throw new Error("SPI Pin numbers must be in the range 0-28.");
          }
          if (spiConnection.some((pin) => pin === 13 || pin === 14)) {
            loader.info("GPIO pins 13 and 14 are used by USB-Serial/JTAG, consider using other pins for SPI flash connection.");
          }
        }
        async usesUsbJtagSerial(loader) {
          const uartBufNoAddr = this.UARTDEV_BUF_NO;
          const uartNo = await loader.readReg(uartBufNoAddr) & 255;
          return uartNo === 3;
        }
        async watchdogReset(loader) {
          loader.info("Hard resetting with a watchdog...");
          throw new Error("watchdogReset not yet implemented for ESP32-C5");
        }
        async changeBaud(loader) {
          if (loader.secureDownloadMode) {
            loader.info("Baud rate change is not supported in secure download mode. Keeping 115200 baud.");
            return;
          }
          if (!loader.IS_STUB) {
            const crystalFreqRomExpect = await this.getCrystalFreqRomExpect(loader);
            const crystalFreqDetect = await this.getCrystalFreq(loader);
            loader.info(`ROM expects crystal freq: ${crystalFreqRomExpect} MHz, detected ${crystalFreqDetect} MHz.`);
            if (crystalFreqDetect === 48 && crystalFreqRomExpect === 40) {
              loader.info("Crystal frequency mismatch detected. Baud rate adjustment may be needed but is not fully implemented in this version.");
            } else if (crystalFreqDetect === 40 && crystalFreqRomExpect === 48) {
              loader.info("Crystal frequency mismatch detected. Baud rate adjustment may be needed but is not fully implemented in this version.");
            }
          }
          await loader.changeBaud();
        }
      };
    }
  });

  // node_modules/esptool-js/lib/targets/esp32c61.js
  var esp32c61_exports = {};
  __export(esp32c61_exports, {
    ESP32C61ROM: () => ESP32C61ROM
  });
  var ESP32C61ROM;
  var init_esp32c61 = __esm({
    "node_modules/esptool-js/lib/targets/esp32c61.js"() {
      init_esp32c6();
      ESP32C61ROM = class extends ESP32C6ROM {
        constructor() {
          super(...arguments);
          this.CHIP_NAME = "ESP32-C61";
          this.IMAGE_CHIP_ID = 20;
          this.CHIP_DETECT_MAGIC_VALUE = [871374959, 606167151];
          this.UART_DATE_REG_ADDR = 1610612736 + 124;
          this.EFUSE_BASE = 1611352064;
          this.EFUSE_BLOCK1_ADDR = this.EFUSE_BASE + 68;
          this.MAC_EFUSE_REG = this.EFUSE_BASE + 68;
          this.EFUSE_RD_REG_BASE = this.EFUSE_BASE + 48;
          this.EFUSE_PURPOSE_KEY0_REG = this.EFUSE_BASE + 52;
          this.EFUSE_PURPOSE_KEY0_SHIFT = 0;
          this.EFUSE_PURPOSE_KEY1_REG = this.EFUSE_BASE + 52;
          this.EFUSE_PURPOSE_KEY1_SHIFT = 4;
          this.EFUSE_PURPOSE_KEY2_REG = this.EFUSE_BASE + 52;
          this.EFUSE_PURPOSE_KEY2_SHIFT = 8;
          this.EFUSE_PURPOSE_KEY3_REG = this.EFUSE_BASE + 52;
          this.EFUSE_PURPOSE_KEY3_SHIFT = 12;
          this.EFUSE_PURPOSE_KEY4_REG = this.EFUSE_BASE + 52;
          this.EFUSE_PURPOSE_KEY4_SHIFT = 16;
          this.EFUSE_PURPOSE_KEY5_REG = this.EFUSE_BASE + 52;
          this.EFUSE_PURPOSE_KEY5_SHIFT = 20;
          this.EFUSE_DIS_DOWNLOAD_MANUAL_ENCRYPT_REG = this.EFUSE_RD_REG_BASE;
          this.EFUSE_DIS_DOWNLOAD_MANUAL_ENCRYPT = 1 << 14;
          this.EFUSE_SPI_BOOT_CRYPT_CNT_REG = this.EFUSE_BASE + 48;
          this.EFUSE_SPI_BOOT_CRYPT_CNT_MASK = 7 << 23;
          this.EFUSE_SECURE_BOOT_EN_REG = this.EFUSE_BASE + 52;
          this.EFUSE_SECURE_BOOT_EN_MASK = 1 << 26;
          this.FLASH_FREQUENCY = {
            "80m": 15,
            "40m": 0,
            "20m": 2
          };
          this.IROM_MAP_START = 1107296256;
          this.IROM_MAP_END = 1115684864;
          this.MEMORY_MAP = [
            [0, 65536, "PADDING"],
            [1098907648, 1107296256, "DROM"],
            [1082130432, 1082523648, "DRAM"],
            [1082130432, 1082523648, "BYTE_ACCESSIBLE"],
            [1074048e3, 1074069504, "DROM_MASK"],
            [1073741824, 1074048e3, "IROM_MASK"],
            [1090519040, 1098907648, "IROM"],
            [1082130432, 1082523648, "IRAM"],
            [1342177280, 1342193664, "RTC_IRAM"],
            [1342177280, 1342193664, "RTC_DRAM"],
            [1611653120, 1611661312, "MEM_INTERNAL2"]
          ];
          this.UF2_FAMILY_ID = 2010665156;
          this.EFUSE_MAX_KEY = 5;
          this.KEY_PURPOSES = {
            0: "USER/EMPTY",
            1: "ECDSA_KEY",
            2: "XTS_AES_256_KEY_1",
            3: "XTS_AES_256_KEY_2",
            4: "XTS_AES_128_KEY",
            5: "HMAC_DOWN_ALL",
            6: "HMAC_DOWN_JTAG",
            7: "HMAC_DOWN_DIGITAL_SIGNATURE",
            8: "HMAC_UP",
            9: "SECURE_BOOT_DIGEST0",
            10: "SECURE_BOOT_DIGEST1",
            11: "SECURE_BOOT_DIGEST2",
            12: "KM_INIT_KEY",
            13: "XTS_AES_256_KEY_1_PSRAM",
            14: "XTS_AES_256_KEY_2_PSRAM",
            15: "XTS_AES_128_KEY_PSRAM"
          };
        }
        async getPkgVersion(loader) {
          const numWord = 2;
          return await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * numWord) >> 26 & 7;
        }
        async getMinorChipVersion(loader) {
          const numWord = 2;
          return await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * numWord) >> 0 & 15;
        }
        async getMajorChipVersion(loader) {
          const numWord = 2;
          return await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * numWord) >> 4 & 3;
        }
        async getChipDescription(loader) {
          const pkgVer = await this.getPkgVersion(loader);
          let desc;
          if (pkgVer === 0) {
            desc = "ESP32-C61";
          } else {
            desc = "unknown ESP32-C61";
          }
          const majorRev = await this.getMajorChipVersion(loader);
          const minorRev = await this.getMinorChipVersion(loader);
          return `${desc} (revision v${majorRev}.${minorRev})`;
        }
        async getChipFeatures(loader) {
          return ["WiFi 6", "BT 5"];
        }
        async readMac(loader) {
          let mac0 = await loader.readReg(this.MAC_EFUSE_REG);
          mac0 = mac0 >>> 0;
          let mac1 = await loader.readReg(this.MAC_EFUSE_REG + 4);
          mac1 = mac1 >>> 0 & 65535;
          const mac = new Uint8Array(6);
          mac[0] = mac1 >> 8 & 255;
          mac[1] = mac1 & 255;
          mac[2] = mac0 >> 24 & 255;
          mac[3] = mac0 >> 16 & 255;
          mac[4] = mac0 >> 8 & 255;
          mac[5] = mac0 & 255;
          return this._d2h(mac[0]) + ":" + this._d2h(mac[1]) + ":" + this._d2h(mac[2]) + ":" + this._d2h(mac[3]) + ":" + this._d2h(mac[4]) + ":" + this._d2h(mac[5]);
        }
      };
    }
  });

  // node_modules/esptool-js/lib/targets/esp32h2.js
  var esp32h2_exports = {};
  __export(esp32h2_exports, {
    ESP32H2ROM: () => ESP32H2ROM
  });
  var ESP32H2ROM;
  var init_esp32h2 = __esm({
    "node_modules/esptool-js/lib/targets/esp32h2.js"() {
      init_esp32c6();
      ESP32H2ROM = class extends ESP32C6ROM {
        constructor() {
          super(...arguments);
          this.CHIP_NAME = "ESP32-H2";
          this.IMAGE_CHIP_ID = 16;
          this.EFUSE_BASE = 1611335680;
          this.EFUSE_BLOCK1_ADDR = this.EFUSE_BASE + 68;
          this.MAC_EFUSE_REG = this.EFUSE_BASE + 68;
          this.UART_CLKDIV_REG = 1072955412;
          this.UART_CLKDIV_MASK = 1048575;
          this.UART_DATE_REG_ADDR = 1610612860;
          this.FLASH_WRITE_SIZE = 1024;
          this.BOOTLOADER_FLASH_OFFSET = 0;
          this.SPI_REG_BASE = 1610625024;
          this.SPI_USR_OFFS = 24;
          this.SPI_USR1_OFFS = 28;
          this.SPI_USR2_OFFS = 32;
          this.SPI_MOSI_DLEN_OFFS = 36;
          this.SPI_MISO_DLEN_OFFS = 40;
          this.SPI_W0_OFFS = 88;
          this.USB_RAM_BLOCK = 2048;
          this.UARTDEV_BUF_NO_USB = 3;
          this.UARTDEV_BUF_NO = 1070526796;
          this.FLASH_FREQUENCY = {
            "48m": 15,
            "24m": 0,
            "16m": 1,
            "12m": 2
          };
          this.IROM_MAP_START = 1107296256;
          this.IROM_MAP_END = 1115684864;
          this.MEMORY_MAP = [
            [0, 65536, "PADDING"],
            [1107296256, 1124073472, "DROM"],
            [1082130432, 1082654720, "DRAM"],
            [1082130432, 1082654720, "BYTE_ACCESSIBLE"],
            [1074048e3, 1074069504, "DROM_MASK"],
            [1073741824, 1074048e3, "IROM_MASK"],
            [1107296256, 1124073472, "IROM"],
            [1082130432, 1082654720, "IRAM"],
            [1342177280, 1342193664, "RTC_IRAM"],
            [1342177280, 1342193664, "RTC_DRAM"],
            [1611653120, 1611661312, "MEM_INTERNAL2"]
          ];
        }
        async getPkgVersion(loader) {
          const numWord = 4;
          return await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * numWord) >> 0 & 7;
        }
        async getMinorChipVersion(loader) {
          const numWord = 3;
          return await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * numWord) >> 18 & 7;
        }
        async getMajorChipVersion(loader) {
          const numWord = 3;
          return await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * numWord) >> 21 & 3;
        }
        async getChipDescription(loader) {
          const pkgVer = await this.getPkgVersion(loader);
          let desc;
          if (pkgVer === 0) {
            desc = "ESP32-H2";
          } else {
            desc = "unknown ESP32-H2";
          }
          const majorRev = await this.getMajorChipVersion(loader);
          const minorRev = await this.getMinorChipVersion(loader);
          return `${desc} (revision v${majorRev}.${minorRev})`;
        }
        async getChipFeatures(loader) {
          return ["BT 5 (LE)", "IEEE802.15.4", "Single Core", "96MHz"];
        }
        async getCrystalFreq(loader) {
          return 32;
        }
        _d2h(d) {
          const h = (+d).toString(16);
          return h.length === 1 ? "0" + h : h;
        }
        async postConnect(loader) {
          const bufNo = await loader.readReg(this.UARTDEV_BUF_NO) & 255;
          loader.debug("In _post_connect " + bufNo);
          if (bufNo == this.UARTDEV_BUF_NO_USB) {
            loader.ESP_RAM_BLOCK = this.USB_RAM_BLOCK;
          }
        }
        async usesUsbJtagSerial(loader) {
          const bufNo = await loader.readReg(this.UARTDEV_BUF_NO) & 255;
          return bufNo === this.UARTDEV_BUF_NO_USB;
        }
        async readMac(loader) {
          let mac0 = await loader.readReg(this.MAC_EFUSE_REG);
          mac0 = mac0 >>> 0;
          let mac1 = await loader.readReg(this.MAC_EFUSE_REG + 4);
          mac1 = mac1 >>> 0 & 65535;
          const mac = new Uint8Array(6);
          mac[0] = mac1 >> 8 & 255;
          mac[1] = mac1 & 255;
          mac[2] = mac0 >> 24 & 255;
          mac[3] = mac0 >> 16 & 255;
          mac[4] = mac0 >> 8 & 255;
          mac[5] = mac0 & 255;
          return this._d2h(mac[0]) + ":" + this._d2h(mac[1]) + ":" + this._d2h(mac[2]) + ":" + this._d2h(mac[3]) + ":" + this._d2h(mac[4]) + ":" + this._d2h(mac[5]);
        }
        getEraseSize(offset, size) {
          return size;
        }
      };
    }
  });

  // node_modules/esptool-js/lib/targets/esp32p4.js
  var esp32p4_exports = {};
  __export(esp32p4_exports, {
    ESP32P4ROM: () => ESP32P4ROM
  });
  var ESP32P4ROM;
  var init_esp32p4 = __esm({
    "node_modules/esptool-js/lib/targets/esp32p4.js"() {
      init_esp32();
      ESP32P4ROM = class extends ESP32ROM {
        constructor() {
          super(...arguments);
          this.CHIP_NAME = "ESP32-P4";
          this.IMAGE_CHIP_ID = 18;
          this.IROM_MAP_START = 1073741824;
          this.IROM_MAP_END = 1275068416;
          this.DROM_MAP_START = 1073741824;
          this.DROM_MAP_END = 1275068416;
          this.BOOTLOADER_FLASH_OFFSET = 8192;
          this.CHIP_DETECT_MAGIC_VALUE = [0, 182303440];
          this.UART_DATE_REG_ADDR = 1343004672 + 140;
          this.EFUSE_BASE = 1343410176;
          this.EFUSE_BLOCK1_ADDR = this.EFUSE_BASE + 68;
          this.MAC_EFUSE_REG = this.EFUSE_BASE + 68;
          this.SPI_REG_BASE = 1342754816;
          this.SPI_USR_OFFS = 24;
          this.SPI_USR1_OFFS = 28;
          this.SPI_USR2_OFFS = 32;
          this.SPI_MOSI_DLEN_OFFS = 36;
          this.SPI_MISO_DLEN_OFFS = 40;
          this.SPI_W0_OFFS = 88;
          this.SPI_ADDR_REG_MSB = false;
          this.USES_MAGIC_VALUE = false;
          this.EFUSE_RD_REG_BASE = this.EFUSE_BASE + 48;
          this.EFUSE_FORCE_USE_KEY_MANAGER_KEY_REG = this.EFUSE_BASE + 52;
          this.EFUSE_FORCE_USE_KEY_MANAGER_KEY_SHIFT = 9;
          this.FORCE_USE_KEY_MANAGER_VAL_XTS_AES_KEY = 2;
          this.EFUSE_PURPOSE_KEY0_REG = this.EFUSE_BASE + 52;
          this.EFUSE_PURPOSE_KEY0_SHIFT = 24;
          this.EFUSE_PURPOSE_KEY1_REG = this.EFUSE_BASE + 52;
          this.EFUSE_PURPOSE_KEY1_SHIFT = 28;
          this.EFUSE_PURPOSE_KEY2_REG = this.EFUSE_BASE + 56;
          this.EFUSE_PURPOSE_KEY2_SHIFT = 0;
          this.EFUSE_PURPOSE_KEY3_REG = this.EFUSE_BASE + 56;
          this.EFUSE_PURPOSE_KEY3_SHIFT = 4;
          this.EFUSE_PURPOSE_KEY4_REG = this.EFUSE_BASE + 56;
          this.EFUSE_PURPOSE_KEY4_SHIFT = 8;
          this.EFUSE_PURPOSE_KEY5_REG = this.EFUSE_BASE + 56;
          this.EFUSE_PURPOSE_KEY5_SHIFT = 12;
          this.EFUSE_DIS_DOWNLOAD_MANUAL_ENCRYPT_REG = this.EFUSE_RD_REG_BASE;
          this.EFUSE_DIS_DOWNLOAD_MANUAL_ENCRYPT = 1 << 20;
          this.EFUSE_RD_REPEAT_DATA1_REG = this.EFUSE_BASE + 52;
          this.EFUSE_SPI_BOOT_CRYPT_CNT_REG = this.EFUSE_RD_REPEAT_DATA1_REG;
          this.EFUSE_SPI_BOOT_CRYPT_CNT_MASK = 7 << 18;
          this.EFUSE_DOWNLOAD_MODE_XPD_ON_MASK = 1 << 16;
          this.EFUSE_SECURE_BOOT_EN_REG = this.EFUSE_BASE + 56;
          this.EFUSE_SECURE_BOOT_EN_MASK = 1 << 20;
          this.PURPOSE_VAL_XTS_AES256_KEY_1 = 2;
          this.PURPOSE_VAL_XTS_AES256_KEY_2 = 3;
          this.PURPOSE_VAL_XTS_AES128_KEY = 4;
          this.SUPPORTS_ENCRYPTED_FLASH = true;
          this.FLASH_ENCRYPTED_WRITE_ALIGN = 16;
          this.USB_RAM_BLOCK = 2048;
          this.USB_OTG_SUPPORTED = true;
          this.GPIO_STRAP_REG = 1343094840;
          this.GPIO_STRAP_SPI_BOOT_MASK = 8;
          this.RTC_CNTL_OPTION1_REG = 1343291400;
          this.RTC_CNTL_FORCE_DOWNLOAD_BOOT_MASK = 4;
          this.DR_REG_LPAON_BASE = 1343291392;
          this.DR_REG_PMU_BASE = this.DR_REG_LPAON_BASE + 20480;
          this.DR_REG_LP_SYS_BASE = this.DR_REG_LPAON_BASE + 0;
          this.LP_SYSTEM_REG_ANA_XPD_PAD_GROUP_REG = this.DR_REG_LP_SYS_BASE + 268;
          this.PMU_EXT_LDO_P0_0P1A_ANA_REG = this.DR_REG_PMU_BASE + 444;
          this.PMU_ANA_0P1A_EN_CUR_LIM_0 = 1 << 27;
          this.PMU_EXT_LDO_P0_0P1A_REG = this.DR_REG_PMU_BASE + 440;
          this.PMU_0P1A_TARGET0_0 = 255 << 23;
          this.PMU_0P1A_FORCE_TIEH_SEL_0 = 1 << 7;
          this.PMU_DATE_REG = this.DR_REG_PMU_BASE + 1020;
          this.PMU_DATE_FLASH_FORCE_ON = 3;
          this.UARTDEV_BUF_NO_USB_OTG = 5;
          this.UARTDEV_BUF_NO_USB_JTAG_SERIAL = 6;
          this.DR_REG_LP_WDT_BASE = 1343315968;
          this.RTC_CNTL_WDTCONFIG0_REG = this.DR_REG_LP_WDT_BASE + 0;
          this.RTC_CNTL_WDTCONFIG1_REG = this.DR_REG_LP_WDT_BASE + 4;
          this.RTC_CNTL_WDTWPROTECT_REG = this.DR_REG_LP_WDT_BASE + 24;
          this.RTC_CNTL_WDT_WKEY = 1356348065;
          this.RTC_CNTL_SWD_CONF_REG = this.DR_REG_LP_WDT_BASE + 28;
          this.RTC_CNTL_SWD_AUTO_FEED_EN = 1 << 18;
          this.RTC_CNTL_SWD_WPROTECT_REG = this.DR_REG_LP_WDT_BASE + 32;
          this.RTC_CNTL_SWD_WKEY = 1356348065;
          this.MEMORY_MAP = [
            [0, 65536, "PADDING"],
            [1073741824, 1275068416, "DROM"],
            [1341128704, 1341784064, "DRAM"],
            [1341128704, 1341784064, "BYTE_ACCESSIBLE"],
            [1337982976, 1338114048, "DROM_MASK"],
            [1337982976, 1338114048, "IROM_MASK"],
            [1073741824, 1275068416, "IROM"],
            [1341128704, 1341784064, "IRAM"],
            [1343258624, 1343291392, "RTC_IRAM"],
            [1343258624, 1343291392, "RTC_DRAM"],
            [1611653120, 1611661312, "MEM_INTERNAL2"]
          ];
          this.UF2_FAMILY_ID = 1026592404;
          this.EFUSE_MAX_KEY = 5;
          this.KEY_PURPOSES = {
            0: "USER/EMPTY",
            1: "ECDSA_KEY",
            2: "XTS_AES_256_KEY_1",
            3: "XTS_AES_256_KEY_2",
            4: "XTS_AES_128_KEY",
            5: "HMAC_DOWN_ALL",
            6: "HMAC_DOWN_JTAG",
            7: "HMAC_DOWN_DIGITAL_SIGNATURE",
            8: "HMAC_UP",
            9: "SECURE_BOOT_DIGEST0",
            10: "SECURE_BOOT_DIGEST1",
            11: "SECURE_BOOT_DIGEST2",
            12: "KM_INIT_KEY"
          };
        }
        async getPkgVersion(loader) {
          const numWord = 2;
          const addr = this.EFUSE_BLOCK1_ADDR + 4 * numWord;
          const registerValue = await loader.readReg(addr);
          return registerValue >> 20 & 7;
        }
        async getMinorChipVersion(loader) {
          const numWord = 2;
          const addr = this.EFUSE_BLOCK1_ADDR + 4 * numWord;
          const registerValue = await loader.readReg(addr);
          return registerValue >> 0 & 15;
        }
        async getMajorChipVersion(loader) {
          const numWord = 2;
          const addr = this.EFUSE_BLOCK1_ADDR + 4 * numWord;
          const registerValue = await loader.readReg(addr);
          return (registerValue >> 23 & 1) << 2 | registerValue >> 4 & 3;
        }
        async getChipRevision(loader) {
          const major = await this.getMajorChipVersion(loader);
          const minor = await this.getMinorChipVersion(loader);
          return major * 100 + minor;
        }
        async getStubJsonPath(loader) {
          const chipRevision = await this.getChipRevision(loader);
          if (chipRevision < 300) {
            return "esp-flasher-stub/esp32p4-rev1.json";
          } else {
            return "esp-flasher-stub/esp32p4.json";
          }
        }
        async getChipDescription(loader) {
          const pkgVersion = await this.getPkgVersion(loader);
          const chipNameMap = {
            0: "ESP32-P4"
          };
          const chipName = chipNameMap[pkgVersion] || "Unknown ESP32-P4";
          const majorRev = await this.getMajorChipVersion(loader);
          const minorRev = await this.getMinorChipVersion(loader);
          return `${chipName} (revision v${majorRev}.${minorRev})`;
        }
        async getChipFeatures(loader) {
          return ["High-Performance MCU"];
        }
        async getCrystalFreq(loader) {
          return 40;
        }
        async getFlashVoltage(loader) {
          return;
        }
        async overrideVddsdio(loader) {
          loader.debug("VDD_SDIO overrides are not supported for ESP32-P4");
        }
        async readMac(loader) {
          let mac0 = await loader.readReg(this.MAC_EFUSE_REG);
          mac0 = mac0 >>> 0;
          let mac1 = await loader.readReg(this.MAC_EFUSE_REG + 4);
          mac1 = mac1 >>> 0 & 65535;
          const mac = new Uint8Array(6);
          mac[0] = mac1 >> 8 & 255;
          mac[1] = mac1 & 255;
          mac[2] = mac0 >> 24 & 255;
          mac[3] = mac0 >> 16 & 255;
          mac[4] = mac0 >> 8 & 255;
          mac[5] = mac0 & 255;
          return this._d2h(mac[0]) + ":" + this._d2h(mac[1]) + ":" + this._d2h(mac[2]) + ":" + this._d2h(mac[3]) + ":" + this._d2h(mac[4]) + ":" + this._d2h(mac[5]);
        }
        async getFlashCryptConfig(loader) {
          return;
        }
        async getSecureBootEnabled(loader) {
          const registerValue = await loader.readReg(this.EFUSE_SECURE_BOOT_EN_REG);
          return (registerValue & this.EFUSE_SECURE_BOOT_EN_MASK) !== 0;
        }
        /**
         * Get the UARTDEV_BUF_NO address based on chip revision
         * Variable .bss.UartDev.buff_uart_no in ROM .bss which indicates the port in use.
         * @param {ESPLoader} loader - Loader class to communicate with chip.
         * @returns {number} The UARTDEV_BUF_NO address.
         */
        async getUartdevBufNo(loader) {
          const BUF_UART_NO_OFFSET = 24;
          const chipRev = await this.getChipRevision(loader);
          const BSS_UART_DEV_ADDR = chipRev < 300 ? 1341390512 : 1341914800;
          return BSS_UART_DEV_ADDR + BUF_UART_NO_OFFSET;
        }
        /**
         * Check the UARTDEV_BUF_NO register to see if USB-OTG console is being used
         * @param {ESPLoader} loader - Loader class to communicate with chip.
         * @returns {boolean} True if USB-OTG console is being used, false otherwise.
         */
        async usesUsbOtg(loader) {
          const uartBufNoAddr = await this.getUartdevBufNo(loader);
          const uartNo = await loader.readReg(uartBufNoAddr) & 255;
          return uartNo === this.UARTDEV_BUF_NO_USB_OTG;
        }
        /**
         * Check the UARTDEV_BUF_NO register to see if USB-JTAG/Serial is being used
         * @param {ESPLoader} loader - Loader class to communicate with chip.
         * @returns {boolean} True if USB-JTAG/Serial is being used, false otherwise.
         */
        async usesUsbJtagSerial(loader) {
          if (loader.secureDownloadMode) {
            return false;
          }
          const uartBufNoAddr = await this.getUartdevBufNo(loader);
          const uartNo = await loader.readReg(uartBufNoAddr) & 255;
          return uartNo === this.UARTDEV_BUF_NO_USB_JTAG_SERIAL;
        }
        async getKeyBlockPurpose(loader, keyBlock) {
          if (keyBlock < 0 || keyBlock > this.EFUSE_MAX_KEY) {
            loader.debug(`Valid key block numbers must be in range 0-${this.EFUSE_MAX_KEY}`);
            return;
          }
          const regShiftDictionary = [
            [this.EFUSE_PURPOSE_KEY0_REG, this.EFUSE_PURPOSE_KEY0_SHIFT],
            [this.EFUSE_PURPOSE_KEY1_REG, this.EFUSE_PURPOSE_KEY1_SHIFT],
            [this.EFUSE_PURPOSE_KEY2_REG, this.EFUSE_PURPOSE_KEY2_SHIFT],
            [this.EFUSE_PURPOSE_KEY3_REG, this.EFUSE_PURPOSE_KEY3_SHIFT],
            [this.EFUSE_PURPOSE_KEY4_REG, this.EFUSE_PURPOSE_KEY4_SHIFT],
            [this.EFUSE_PURPOSE_KEY5_REG, this.EFUSE_PURPOSE_KEY5_SHIFT]
          ];
          const [reg, shift] = regShiftDictionary[keyBlock];
          const registerValue = await loader.readReg(reg);
          return registerValue >> shift & 15;
        }
        async isFlashEncryptionKeyValid(loader) {
          const purposes = [];
          for (let i = 0; i <= this.EFUSE_MAX_KEY; i++) {
            const purpose = await this.getKeyBlockPurpose(loader, i);
            purposes.push(purpose);
          }
          if (purposes.some((p) => p === this.PURPOSE_VAL_XTS_AES128_KEY)) {
            return true;
          }
          if (purposes.some((p) => p === this.PURPOSE_VAL_XTS_AES256_KEY_1) && purposes.some((p) => p === this.PURPOSE_VAL_XTS_AES256_KEY_2)) {
            return true;
          }
          const registerValue = await loader.readReg(this.EFUSE_FORCE_USE_KEY_MANAGER_KEY_REG);
          return (registerValue >> this.EFUSE_FORCE_USE_KEY_MANAGER_KEY_SHIFT & this.FORCE_USE_KEY_MANAGER_VAL_XTS_AES_KEY) !== 0;
        }
        /**
         * Function to be executed after chip connection
         * Sets ESP_RAM_BLOCK if USB OTG is used and disables watchdogs if needed
         * @param {ESPLoader} loader - Loader class to communicate with chip.
         */
        async postConnect(loader) {
          if (await loader.usesUsbOtg()) {
            loader.ESP_RAM_BLOCK = this.USB_RAM_BLOCK;
          }
          if (!loader.IS_STUB) {
            await this.disableWatchdogs(loader);
          }
          if (!loader.secureDownloadMode) {
            await this.powerOnFlash(loader);
          }
        }
        /**
         * Disable watchdogs when USB-JTAG/Serial is used
         * The RTC WDT and SWD watchdog are not reset and can reset the board during flashing
         * @param {ESPLoader} loader - Loader class to communicate with chip.
         */
        async disableWatchdogs(loader) {
          if (await this.usesUsbJtagSerial(loader)) {
            await loader.writeReg(this.RTC_CNTL_WDTWPROTECT_REG, this.RTC_CNTL_WDT_WKEY);
            await loader.writeReg(this.RTC_CNTL_WDTCONFIG0_REG, 0);
            await loader.writeReg(this.RTC_CNTL_WDTWPROTECT_REG, 0);
            await loader.writeReg(this.RTC_CNTL_SWD_WPROTECT_REG, this.RTC_CNTL_SWD_WKEY);
            const swdConfReg = await loader.readReg(this.RTC_CNTL_SWD_CONF_REG);
            await loader.writeReg(this.RTC_CNTL_SWD_CONF_REG, swdConfReg | this.RTC_CNTL_SWD_AUTO_FEED_EN);
            await loader.writeReg(this.RTC_CNTL_SWD_WPROTECT_REG, 0);
          }
        }
        /**
         * Check SPI connection pin numbers
         * @param {ESPLoader} loader - Loader class to communicate with chip.
         * @param {number[]} spiConnection - The SPI connection pin numbers.
         */
        checkSpiConnection(loader, spiConnection) {
          if (!spiConnection.every((pin) => pin >= 0 && pin <= 54)) {
            throw new Error("SPI Pin numbers must be in the range 0-54.");
          }
          if (spiConnection.some((pin) => pin === 24 || pin === 25)) {
            loader.debug("GPIO pins 24 and 25 are used by USB-Serial/JTAG, consider using other pins for SPI flash connection.");
          }
        }
        /**
         * Reset the chip using watchdog
         * @param {ESPLoader} loader - Loader class to communicate with chip.
         */
        async watchdogReset(loader) {
          loader.info("Hard resetting with a watchdog...");
          await loader.writeReg(this.RTC_CNTL_WDTWPROTECT_REG, this.RTC_CNTL_WDT_WKEY);
          await loader.writeReg(this.RTC_CNTL_WDTCONFIG1_REG, 2e3);
          await loader.writeReg(this.RTC_CNTL_WDTCONFIG0_REG, 1 << 31 | 5 << 28 | 1 << 8 | 2);
          await loader.writeReg(this.RTC_CNTL_WDTWPROTECT_REG, 0);
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
        /**
         * Power on the flash chip by setting the appropriate registers
         * Required for ECO6+ when default flash voltage changed from 1.8V to 3.3V
         * @param {ESPLoader} loader - Loader class to communicate with chip.
         */
        async powerOnFlash(loader) {
          if (loader.secureDownloadMode) {
            throw new Error("Powering on flash in secure download mode is not allowed.");
          }
          const chipRev = await this.getChipRevision(loader);
          if (chipRev < 301) {
            return;
          }
          if (chipRev === 302) {
            const efuseRepeatData1 = await loader.readReg(this.EFUSE_RD_REPEAT_DATA1_REG);
            if (efuseRepeatData1 & this.EFUSE_DOWNLOAD_MODE_XPD_ON_MASK) {
              const date = await loader.readReg(this.PMU_DATE_REG);
              if ((date & this.PMU_DATE_FLASH_FORCE_ON) === this.PMU_DATE_FLASH_FORCE_ON) {
                await loader.writeReg(this.PMU_DATE_REG, date & ~this.PMU_DATE_FLASH_FORCE_ON);
              }
              return;
            }
          }
          await loader.writeReg(this.LP_SYSTEM_REG_ANA_XPD_PAD_GROUP_REG, 1);
          await new Promise((resolve) => setTimeout(resolve, 10));
          let regValue = await loader.readReg(this.PMU_EXT_LDO_P0_0P1A_ANA_REG);
          await loader.writeReg(this.PMU_EXT_LDO_P0_0P1A_ANA_REG, regValue | this.PMU_ANA_0P1A_EN_CUR_LIM_0);
          regValue = await loader.readReg(this.PMU_EXT_LDO_P0_0P1A_REG);
          await loader.writeReg(this.PMU_EXT_LDO_P0_0P1A_REG, regValue | this.PMU_0P1A_FORCE_TIEH_SEL_0);
          regValue = await loader.readReg(this.PMU_DATE_REG);
          await loader.writeReg(this.PMU_DATE_REG, regValue | this.PMU_DATE_FLASH_FORCE_ON);
          await new Promise((resolve) => setTimeout(resolve, 1));
          regValue = await loader.readReg(this.PMU_EXT_LDO_P0_0P1A_ANA_REG);
          await loader.writeReg(this.PMU_EXT_LDO_P0_0P1A_ANA_REG, regValue & ~this.PMU_ANA_0P1A_EN_CUR_LIM_0);
          regValue = await loader.readReg(this.PMU_EXT_LDO_P0_0P1A_REG);
          await loader.writeReg(this.PMU_EXT_LDO_P0_0P1A_REG, regValue & ~this.PMU_0P1A_TARGET0_0);
          regValue = await loader.readReg(this.PMU_EXT_LDO_P0_0P1A_REG);
          await loader.writeReg(this.PMU_EXT_LDO_P0_0P1A_REG, regValue | 128);
          regValue = await loader.readReg(this.PMU_EXT_LDO_P0_0P1A_REG);
          await loader.writeReg(this.PMU_EXT_LDO_P0_0P1A_REG, regValue & ~this.PMU_0P1A_FORCE_TIEH_SEL_0);
          await new Promise((resolve) => setTimeout(resolve, 2));
        }
      };
    }
  });

  // node_modules/esptool-js/lib/targets/esp32s2.js
  var esp32s2_exports = {};
  __export(esp32s2_exports, {
    ESP32S2ROM: () => ESP32S2ROM
  });
  var ESP32S2ROM;
  var init_esp32s2 = __esm({
    "node_modules/esptool-js/lib/targets/esp32s2.js"() {
      init_esp32();
      ESP32S2ROM = class extends ESP32ROM {
        constructor() {
          super(...arguments);
          this.CHIP_NAME = "ESP32-S2";
          this.IMAGE_CHIP_ID = 2;
          this.IROM_MAP_START = 1074266112;
          this.IROM_MAP_END = 1085800448;
          this.DROM_MAP_START = 1056964608;
          this.DROM_MAP_END = 1061093376;
          this.CHIP_DETECT_MAGIC_VALUE = [1990];
          this.SPI_REG_BASE = 1061167104;
          this.SPI_USR_OFFS = 24;
          this.SPI_USR1_OFFS = 28;
          this.SPI_USR2_OFFS = 32;
          this.SPI_MOSI_DLEN_OFFS = 36;
          this.SPI_MISO_DLEN_OFFS = 40;
          this.SPI_W0_OFFS = 88;
          this.SPI_ADDR_REG_MSB = false;
          this.MAC_EFUSE_REG = 1061265476;
          this.UART_CLKDIV_REG = 1061158932;
          this.SUPPORTS_ENCRYPTED_FLASH = true;
          this.FLASH_ENCRYPTED_WRITE_ALIGN = 16;
          this.EFUSE_BASE = 1061265408;
          this.EFUSE_RD_REG_BASE = this.EFUSE_BASE + 48;
          this.EFUSE_BLOCK1_ADDR = this.EFUSE_BASE + 68;
          this.EFUSE_BLOCK2_ADDR = this.EFUSE_BASE + 92;
          this.EFUSE_PURPOSE_KEY0_REG = this.EFUSE_BASE + 52;
          this.EFUSE_PURPOSE_KEY0_SHIFT = 24;
          this.EFUSE_PURPOSE_KEY1_REG = this.EFUSE_BASE + 52;
          this.EFUSE_PURPOSE_KEY1_SHIFT = 28;
          this.EFUSE_PURPOSE_KEY2_REG = this.EFUSE_BASE + 56;
          this.EFUSE_PURPOSE_KEY2_SHIFT = 0;
          this.EFUSE_PURPOSE_KEY3_REG = this.EFUSE_BASE + 56;
          this.EFUSE_PURPOSE_KEY3_SHIFT = 4;
          this.EFUSE_PURPOSE_KEY4_REG = this.EFUSE_BASE + 56;
          this.EFUSE_PURPOSE_KEY4_SHIFT = 8;
          this.EFUSE_PURPOSE_KEY5_REG = this.EFUSE_BASE + 56;
          this.EFUSE_PURPOSE_KEY5_SHIFT = 12;
          this.EFUSE_DIS_DOWNLOAD_MANUAL_ENCRYPT_REG = this.EFUSE_RD_REG_BASE;
          this.EFUSE_DIS_DOWNLOAD_MANUAL_ENCRYPT = 1 << 19;
          this.EFUSE_SPI_BOOT_CRYPT_CNT_REG = this.EFUSE_BASE + 52;
          this.EFUSE_SPI_BOOT_CRYPT_CNT_MASK = 7 << 18;
          this.EFUSE_SECURE_BOOT_EN_REG = this.EFUSE_BASE + 56;
          this.EFUSE_SECURE_BOOT_EN_MASK = 1 << 20;
          this.EFUSE_RD_REPEAT_DATA3_REG = this.EFUSE_BASE + 60;
          this.EFUSE_RD_REPEAT_DATA3_REG_FLASH_TYPE_MASK = 1 << 9;
          this.PURPOSE_VAL_XTS_AES256_KEY_1 = 2;
          this.PURPOSE_VAL_XTS_AES256_KEY_2 = 3;
          this.PURPOSE_VAL_XTS_AES128_KEY = 4;
          this.UARTDEV_BUF_NO = 1073741076;
          this.UARTDEV_BUF_NO_USB_OTG = 2;
          this.USB_RAM_BLOCK = 2048;
          this.USB_OTG_SUPPORTED = true;
          this.GPIO_STRAP_REG = 1061175352;
          this.GPIO_STRAP_SPI_BOOT_MASK = 1 << 3;
          this.GPIO_STRAP_VDDSPI_MASK = 1 << 4;
          this.RTC_CNTL_OPTION1_REG = 1061191976;
          this.RTC_CNTL_FORCE_DOWNLOAD_BOOT_MASK = 1;
          this.RTCCNTL_BASE_REG = 1061191680;
          this.RTC_CNTL_WDTCONFIG0_REG = this.RTCCNTL_BASE_REG + 148;
          this.RTC_CNTL_WDTCONFIG1_REG = this.RTCCNTL_BASE_REG + 152;
          this.RTC_CNTL_WDTWPROTECT_REG = this.RTCCNTL_BASE_REG + 172;
          this.RTC_CNTL_WDT_WKEY = 1356348065;
          this.MEMORY_MAP = [
            [0, 65536, "PADDING"],
            [1056964608, 1073217536, "DROM"],
            [1062207488, 1073217536, "EXTRAM_DATA"],
            [1073340416, 1073348608, "RTC_DRAM"],
            [1073340416, 1073741824, "BYTE_ACCESSIBLE"],
            [1073340416, 1074208768, "MEM_INTERNAL"],
            [1073414144, 1073741824, "DRAM"],
            [1073741824, 1073848576, "IROM_MASK"],
            [1073872896, 1074200576, "IRAM"],
            [1074200576, 1074208768, "RTC_IRAM"],
            [1074266112, 1082130432, "IROM"],
            [1342177280, 1342185472, "RTC_DATA"]
          ];
          this.EFUSE_VDD_SPI_REG = this.EFUSE_BASE + 52;
          this.VDD_SPI_XPD = 1 << 4;
          this.VDD_SPI_TIEH = 1 << 5;
          this.VDD_SPI_FORCE = 1 << 6;
          this.UF2_FAMILY_ID = 3218951918;
          this.EFUSE_MAX_KEY = 5;
          this.KEY_PURPOSES = {
            0: "USER/EMPTY",
            1: "RESERVED",
            2: "XTS_AES_256_KEY_1",
            3: "XTS_AES_256_KEY_2",
            4: "XTS_AES_128_KEY",
            5: "HMAC_DOWN_ALL",
            6: "HMAC_DOWN_JTAG",
            7: "HMAC_DOWN_DIGITAL_SIGNATURE",
            8: "HMAC_UP",
            9: "SECURE_BOOT_DIGEST0",
            10: "SECURE_BOOT_DIGEST1",
            11: "SECURE_BOOT_DIGEST2"
          };
          this.UART_CLKDIV_MASK = 1048575;
          this.UART_DATE_REG_ADDR = 1610612856;
          this.FLASH_WRITE_SIZE = 1024;
          this.BOOTLOADER_FLASH_OFFSET = 4096;
        }
        async getPkgVersion(loader) {
          const numWord = 4;
          const addr = this.EFUSE_BLOCK1_ADDR + 4 * numWord;
          const word = await loader.readReg(addr);
          const pkgVersion = word >> 0 & 15;
          return pkgVersion;
        }
        async getMinorChipVersion(loader) {
          const hiNumWord = 3;
          const hi = await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * hiNumWord) >> 20 & 1;
          const lowNumWord = 4;
          const low = await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * lowNumWord) >> 4 & 7;
          return (hi << 3) + low;
        }
        async getMajorChipVersion(loader) {
          const numWord = 3;
          return await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * numWord) >> 18 & 3;
        }
        async getFlashVersion(loader) {
          const numWord = 3;
          return await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * numWord) >> 21 & 15;
        }
        async getChipDescription(loader) {
          const chipDesc = {
            0: "ESP32-S2",
            1: "ESP32-S2FH2",
            2: "ESP32-S2FH4",
            102: "ESP32-S2FNR2",
            100: "ESP32-S2R2"
          };
          const chipIndex = await this.getFlashCap(loader) + await this.getPsramCap(loader) * 100;
          const majorRev = await this.getMajorChipVersion(loader);
          const minorRev = await this.getMinorChipVersion(loader);
          return `${chipDesc[chipIndex] || "unknown ESP32-S2"} (revision v${majorRev}.${minorRev})`;
        }
        async getFlashCap(loader) {
          return await this.getFlashVersion(loader);
        }
        async getPsramVersion(loader) {
          const numWord = 3;
          const addr = this.EFUSE_BLOCK1_ADDR + 4 * numWord;
          const registerValue = await loader.readReg(addr);
          const psramCap = registerValue >> 28 & 15;
          return psramCap;
        }
        async getPsramCap(loader) {
          return await this.getPsramVersion(loader);
        }
        async getBlock2Version(loader) {
          const numWord = 4;
          const addr = this.EFUSE_BLOCK2_ADDR + 4 * numWord;
          const registerValue = await loader.readReg(addr);
          const block2Ver = registerValue >> 4 & 7;
          return block2Ver;
        }
        async getChipFeatures(loader) {
          const features = ["Wi-Fi"];
          const flashMap = {
            0: "No Embedded Flash",
            1: "Embedded Flash 2MB",
            2: "Embedded Flash 4MB"
          };
          const flashCap = await this.getFlashCap(loader);
          const flashDescription = flashMap[flashCap] || "Unknown Embedded Flash";
          features.push(flashDescription);
          const psramMap = {
            0: "No Embedded Flash",
            1: "Embedded PSRAM 2MB",
            2: "Embedded PSRAM 4MB"
          };
          const psramCap = await this.getPsramCap(loader);
          const psramDescription = psramMap[psramCap] || "Unknown Embedded PSRAM";
          features.push(psramDescription);
          const block2VersionMap = {
            0: "No calibration in BLK2 of efuse",
            1: "ADC and temperature sensor calibration in BLK2 of efuse V1",
            2: "ADC and temperature sensor calibration in BLK2 of efuse V2"
          };
          const block2Ver = await this.getBlock2Version(loader);
          const block2VersionDescription = block2VersionMap[block2Ver] || "Unknown Calibration in BLK2";
          features.push(block2VersionDescription);
          return features;
        }
        async getCrystalFreq(loader) {
          return 40;
        }
        _d2h(d) {
          const h = (+d).toString(16);
          return h.length === 1 ? "0" + h : h;
        }
        async readMac(loader) {
          let mac0 = await loader.readReg(this.MAC_EFUSE_REG);
          mac0 = mac0 >>> 0;
          let mac1 = await loader.readReg(this.MAC_EFUSE_REG + 4);
          mac1 = mac1 >>> 0 & 65535;
          const mac = new Uint8Array(6);
          mac[0] = mac1 >> 8 & 255;
          mac[1] = mac1 & 255;
          mac[2] = mac0 >> 24 & 255;
          mac[3] = mac0 >> 16 & 255;
          mac[4] = mac0 >> 8 & 255;
          mac[5] = mac0 & 255;
          return this._d2h(mac[0]) + ":" + this._d2h(mac[1]) + ":" + this._d2h(mac[2]) + ":" + this._d2h(mac[3]) + ":" + this._d2h(mac[4]) + ":" + this._d2h(mac[5]);
        }
        getEraseSize(offset, size) {
          return size;
        }
        async usingUsbOtg(loader) {
          const uartNo = await loader.readReg(this.UARTDEV_BUF_NO) & 255;
          return uartNo === this.UARTDEV_BUF_NO_USB_OTG;
        }
        async postConnect(loader) {
          if (await loader.usesUsbOtg()) {
            loader.ESP_RAM_BLOCK = this.USB_RAM_BLOCK;
          }
        }
      };
    }
  });

  // node_modules/esptool-js/lib/targets/esp32s3.js
  var esp32s3_exports = {};
  __export(esp32s3_exports, {
    ESP32S3ROM: () => ESP32S3ROM
  });
  var ESP32S3ROM;
  var init_esp32s3 = __esm({
    "node_modules/esptool-js/lib/targets/esp32s3.js"() {
      init_esp32();
      ESP32S3ROM = class extends ESP32ROM {
        constructor() {
          super(...arguments);
          this.CHIP_NAME = "ESP32-S3";
          this.IMAGE_CHIP_ID = 9;
          this.USES_MAGIC_VALUE = false;
          this.EFUSE_BASE = 1610641408;
          this.MAC_EFUSE_REG = this.EFUSE_BASE + 68;
          this.EFUSE_BLOCK1_ADDR = this.EFUSE_BASE + 68;
          this.EFUSE_BLOCK2_ADDR = this.EFUSE_BASE + 92;
          this.UART_CLKDIV_REG = 1610612756;
          this.UART_CLKDIV_MASK = 1048575;
          this.UART_DATE_REG_ADDR = 1610612864;
          this.FLASH_WRITE_SIZE = 1024;
          this.BOOTLOADER_FLASH_OFFSET = 0;
          this.SPI_REG_BASE = 1610620928;
          this.SPI_USR_OFFS = 24;
          this.SPI_USR1_OFFS = 28;
          this.SPI_USR2_OFFS = 32;
          this.SPI_MOSI_DLEN_OFFS = 36;
          this.SPI_MISO_DLEN_OFFS = 40;
          this.SPI_W0_OFFS = 88;
          this.USB_RAM_BLOCK = 2048;
          this.USB_OTG_SUPPORTED = true;
          this.UARTDEV_BUF_NO_USB = 3;
          this.UARTDEV_BUF_NO = 1070526796;
          this.IROM_MAP_START = 1107296256;
          this.IROM_MAP_END = 1140850688;
          this.MEMORY_MAP = [
            [0, 65536, "PADDING"],
            [1006632960, 1023410176, "DROM"],
            [1023410176, 1040187392, "EXTRAM_DATA"],
            [1611653120, 1611661312, "RTC_DRAM"],
            [1070104576, 1070596096, "BYTE_ACCESSIBLE"],
            [1070104576, 1077813248, "MEM_INTERNAL"],
            [1070104576, 1070596096, "DRAM"],
            [1073741824, 1073848576, "IROM_MASK"],
            [1077346304, 1077805056, "IRAM"],
            [1611653120, 1611661312, "RTC_IRAM"],
            [1107296256, 1115684864, "IROM"],
            [1342177280, 1342185472, "RTC_DATA"]
          ];
        }
        async getChipDescription(loader) {
          const majorRev = await this.getMajorChipVersion(loader);
          const minorRev = await this.getMinorChipVersion(loader);
          const pkgVersion = await this.getPkgVersion(loader);
          const chipName = {
            0: "ESP32-S3 (QFN56)",
            1: "ESP32-S3-PICO-1 (LGA56)"
          };
          return `${chipName[pkgVersion] || "unknown ESP32-S3"} (revision v${majorRev}.${minorRev})`;
        }
        async getPkgVersion(loader) {
          const numWord = 3;
          return await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * numWord) >> 21 & 7;
        }
        async getRawMinorChipVersion(loader) {
          const hiNumWord = 5;
          const hi = await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * hiNumWord) >> 23 & 1;
          const lowNumWord = 3;
          const low = await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * lowNumWord) >> 18 & 7;
          return (hi << 3) + low;
        }
        async getMinorChipVersion(loader) {
          const minorRaw = await this.getRawMinorChipVersion(loader);
          if (await this.isEco0(loader, minorRaw)) {
            return 0;
          }
          return this.getRawMinorChipVersion(loader);
        }
        async getRawMajorChipVersion(loader) {
          const numWord = 5;
          return await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * numWord) >> 24 & 3;
        }
        async getMajorChipVersion(loader) {
          const minorRaw = await this.getRawMinorChipVersion(loader);
          if (await this.isEco0(loader, minorRaw)) {
            return 0;
          }
          return this.getRawMajorChipVersion(loader);
        }
        async getBlkVersionMajor(loader) {
          const numWord = 4;
          return await loader.readReg(this.EFUSE_BLOCK2_ADDR + 4 * numWord) >> 0 & 3;
        }
        async getBlkVersionMinor(loader) {
          const numWord = 3;
          return await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * numWord) >> 24 & 7;
        }
        async isEco0(loader, minorRaw) {
          return (minorRaw & 7) === 0 && await this.getBlkVersionMajor(loader) === 1 && await this.getBlkVersionMinor(loader) === 1;
        }
        async getFlashCap(loader) {
          const numWord = 3;
          const block1Addr = this.EFUSE_BASE + 68;
          const addr = block1Addr + 4 * numWord;
          const registerValue = await loader.readReg(addr);
          const flashCap = registerValue >> 27 & 7;
          return flashCap;
        }
        async getFlashVendor(loader) {
          const numWord = 4;
          const block1Addr = this.EFUSE_BASE + 68;
          const addr = block1Addr + 4 * numWord;
          const registerValue = await loader.readReg(addr);
          const vendorId = registerValue >> 0 & 7;
          const vendorMap = {
            1: "XMC",
            2: "GD",
            3: "FM",
            4: "TT",
            5: "BY"
          };
          return vendorMap[vendorId] || "";
        }
        async getPsramCap(loader) {
          const numWord = 4;
          const block1Addr = this.EFUSE_BASE + 68;
          const addr = block1Addr + 4 * numWord;
          const registerValue = await loader.readReg(addr);
          const psramCap = registerValue >> 3 & 3;
          return psramCap;
        }
        async getPsramVendor(loader) {
          const numWord = 4;
          const block1Addr = this.EFUSE_BASE + 68;
          const addr = block1Addr + 4 * numWord;
          const registerValue = await loader.readReg(addr);
          const vendorId = registerValue >> 7 & 3;
          const vendorMap = {
            1: "AP_3v3",
            2: "AP_1v8"
          };
          return vendorMap[vendorId] || "";
        }
        async getChipFeatures(loader) {
          const features = ["Wi-Fi", "BLE"];
          const flashMap = {
            0: null,
            1: "Embedded Flash 8MB",
            2: "Embedded Flash 4MB"
          };
          const flashCap = await this.getFlashCap(loader);
          const flashVendor = await this.getFlashVendor(loader);
          const flash = flashMap[flashCap];
          const flashDescription = flash !== void 0 ? flash : "Unknown Embedded Flash";
          if (flash !== null) {
            features.push(`${flashDescription} (${flashVendor})`);
          }
          const psramMap = {
            0: null,
            1: "Embedded PSRAM 8MB",
            2: "Embedded PSRAM 2MB"
          };
          const psramCap = await this.getPsramCap(loader);
          const psramVendor = await this.getPsramVendor(loader);
          const psram = psramMap[psramCap];
          const psramDescription = psram !== void 0 ? psram : "Unknown Embedded PSRAM";
          if (psram !== null) {
            features.push(`${psramDescription} (${psramVendor})`);
          }
          return features;
        }
        async getCrystalFreq(loader) {
          return 40;
        }
        _d2h(d) {
          const h = (+d).toString(16);
          return h.length === 1 ? "0" + h : h;
        }
        async postConnect(loader) {
          if (await loader.usesUsbOtg()) {
            loader.ESP_RAM_BLOCK = this.USB_RAM_BLOCK;
          }
        }
        async usesUsbJtagSerial(loader) {
          const bufNo = await loader.readReg(this.UARTDEV_BUF_NO) & 255;
          return bufNo === this.UARTDEV_BUF_NO_USB;
        }
        async readMac(loader) {
          let mac0 = await loader.readReg(this.MAC_EFUSE_REG);
          mac0 = mac0 >>> 0;
          let mac1 = await loader.readReg(this.MAC_EFUSE_REG + 4);
          mac1 = mac1 >>> 0 & 65535;
          const mac = new Uint8Array(6);
          mac[0] = mac1 >> 8 & 255;
          mac[1] = mac1 & 255;
          mac[2] = mac0 >> 24 & 255;
          mac[3] = mac0 >> 16 & 255;
          mac[4] = mac0 >> 8 & 255;
          mac[5] = mac0 & 255;
          return this._d2h(mac[0]) + ":" + this._d2h(mac[1]) + ":" + this._d2h(mac[2]) + ":" + this._d2h(mac[3]) + ":" + this._d2h(mac[4]) + ":" + this._d2h(mac[5]);
        }
        getEraseSize(offset, size) {
          return size;
        }
      };
    }
  });

  // node_modules/esptool-js/lib/types/error.js
  var ESPError = class extends Error {
    constructor(message) {
      super(message);
      this.name = new.target.name;
      Object.setPrototypeOf(this, new.target.prototype);
    }
  };
  var UnsupportedCommandError = class extends ESPError {
    constructor(message = "unsupported command error") {
      super(message);
    }
  };
  var UnexpectedChipIdError = class extends ESPError {
    constructor(chipId) {
      super(`Unexpected chip ID value ${chipId}. Failed to autodetect chip type.`);
    }
  };
  var UnexpectedChipMagicError = class extends ESPError {
    constructor(chipMagicValue) {
      super(`Unexpected CHIP magic value 0x${chipMagicValue.toString(16)}. Failed to autodetect chip type.`);
    }
  };
  var MissingChipIdError = class extends ESPError {
    constructor(message = "Security info command does not contain chip ID. This is expected for ESP32-S2 which doesn't support chip ID in security info.") {
      super(message);
    }
  };

  // node_modules/esptool-js/lib/esploader.js
  var import_pako = __toESM(require_pako(), 1);

  // node_modules/esptool-js/lib/util.js
  function padTo(data, alignment, padCharacter = 255) {
    const padMod = data.length % alignment;
    if (padMod !== 0) {
      const padding = new Uint8Array(alignment - padMod).fill(padCharacter);
      const paddedData = new Uint8Array(data.length + padding.length);
      paddedData.set(data);
      paddedData.set(padding, data.length);
      return paddedData;
    }
    return data;
  }
  var ESP_CHECKSUM_MAGIC = 239;
  function checksum(data, state = ESP_CHECKSUM_MAGIC) {
    for (let i = 0; i < data.length; i++) {
      state ^= data[i];
    }
    return state;
  }
  function bstrToUi8(bStr) {
    const u8Array = new Uint8Array(bStr.length);
    for (let i = 0; i < bStr.length; i++) {
      u8Array[i] = bStr.charCodeAt(i);
    }
    return u8Array;
  }
  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // node_modules/esptool-js/lib/webserial.js
  var DEFAULT_SERIAL_BUFFER_SIZE = 65536;
  var RECOVERABLE_SERIAL_ERRORS = ["BufferOverrunError", "FramingError", "BreakError", "ParityError"];
  var SlipPayload = class {
    constructor() {
      this.data = new Uint8Array(64);
      this.length = 0;
    }
    /**
     * Append one decoded byte.
     * @param {number} byte Decoded payload byte.
     */
    push(byte) {
      if (this.length === this.data.length) {
        const grown = new Uint8Array(this.data.length * 2);
        grown.set(this.data);
        this.data = grown;
      }
      this.data[this.length] = byte;
      this.length++;
    }
    /**
     * Copy out the bytes pushed so far.
     * @returns {Uint8Array} Decoded payload.
     */
    bytes() {
      return this.data.slice(0, this.length);
    }
  };
  var Transport = class {
    constructor(device, tracing = false, enableSlipReader = true) {
      this.device = device;
      this.tracing = tracing;
      this.slipReaderEnabled = false;
      this.baudrate = 0;
      this.traceLog = "";
      this.lastTraceTime = Date.now();
      this.buffer = new Uint8Array(0);
      this.dataWaiters = /* @__PURE__ */ new Set();
      this.onDeviceLostCallback = null;
      this.reading = false;
      this.readLoopActive = false;
      this.SLIP_END = 192;
      this.SLIP_ESC = 219;
      this.SLIP_ESC_END = 220;
      this.SLIP_ESC_ESC = 221;
      this._DTR_state = false;
      this._RTS_state = void 0;
      this.slipReaderEnabled = enableSlipReader;
    }
    /**
     * Set callback for when device is lost
     * @param {Function} callback Function to call when device is lost
     */
    setDeviceLostCallback(callback) {
      this.onDeviceLostCallback = callback;
    }
    /**
     * Update the device reference (used when re-selecting device after reset)
     * @param {typeof import("w3c-web-serial").SerialPort} newDevice New SerialPort device
     */
    updateDevice(newDevice) {
      this.device = newDevice;
      this.trace("Device reference updated");
    }
    /**
     * Request the serial device vendor ID and Product ID as string.
     * @returns {string} Return the device VendorID and ProductID from SerialPortInfo as formatted string.
     */
    getInfo() {
      const info = this.device.getInfo();
      return info.usbVendorId && info.usbProductId ? `WebSerial VendorID 0x${info.usbVendorId.toString(16)} ProductID 0x${info.usbProductId.toString(16)}` : "";
    }
    /**
     * Request the serial device vendor id from SerialPortInfo.
     * @returns {number | undefined} Return the vendor ID.
     */
    getVid() {
      return this.device.getInfo().usbVendorId;
    }
    /**
     * Request the serial device product id from SerialPortInfo.
     * @returns {number | undefined} Return the product ID.
     */
    getPid() {
      return this.device.getInfo().usbProductId;
    }
    /**
     * Format received or sent data for tracing output.
     * @param {string} message Message to format as trace line.
     */
    trace(message) {
      const delta = Date.now() - this.lastTraceTime;
      const prefix = `TRACE ${delta.toFixed(3)}`;
      const traceMessage = `${prefix} ${message}`;
      console.log(traceMessage);
      this.traceLog += traceMessage + "\n";
    }
    async returnTrace() {
      try {
        await navigator.clipboard.writeText(this.traceLog);
        console.log("Text copied to clipboard!");
      } catch (err) {
        console.error("Failed to copy text:", err);
      }
    }
    hexify(s) {
      return Array.from(s).map((byte) => byte.toString(16).padStart(2, "0")).join("").padEnd(16, " ");
    }
    hexConvert(uint8Array, autoSplit = true) {
      if (autoSplit && uint8Array.length > 16) {
        let result = "";
        let s = uint8Array;
        while (s.length > 0) {
          const line = s.slice(0, 16);
          const asciiLine = String.fromCharCode(...line).split("").map((c) => c === " " || c >= " " && c <= "~" && c !== "  " ? c : ".").join("");
          s = s.slice(16);
          result += `
    ${this.hexify(line.slice(0, 8))} ${this.hexify(line.slice(8))} | ${asciiLine}`;
        }
        return result;
      } else {
        return this.hexify(uint8Array);
      }
    }
    /**
     * Format data packet using the Serial Line Internet Protocol (SLIP).
     * @param {Uint8Array} data Binary unsigned 8 bit array data to format.
     * @returns {Uint8Array} Formatted unsigned 8 bit data array.
     */
    slipWriter(data) {
      const outData = [];
      outData.push(192);
      for (let i = 0; i < data.length; i++) {
        if (data[i] === 219) {
          outData.push(219, 221);
        } else if (data[i] === 192) {
          outData.push(219, 220);
        } else {
          outData.push(data[i]);
        }
      }
      outData.push(192);
      return new Uint8Array(outData);
    }
    /**
     * Write binary data to device using the WebSerial device writable stream.
     * @param {Uint8Array} data 8 bit unsigned data array to write to device.
     */
    async write(data) {
      const outData = this.slipWriter(data);
      if (this.device.writable) {
        const writer = this.device.writable.getWriter();
        try {
          if (this.tracing) {
            this.trace(`Write ${outData.length} bytes: ${this.hexConvert(outData)}`);
          }
          await writer.write(outData);
        } finally {
          writer.releaseLock();
          this.notifyWaiters();
        }
      }
    }
    /**
     * Wake readers, drain, and unlock waiters after serial input or a stream lock change.
     */
    notifyWaiters() {
      for (const wake of this.dataWaiters)
        wake();
    }
    /**
     * Wait until notifyWaiters() runs or the timeout elapses.
     * Background tabs throttle polling timers, so callers re-check state after waking.
     * @param {number} timeoutMs Maximum time to wait.
     * @returns {Promise<void>} Resolves when notified or the timeout fires.
     */
    waitForNotify(timeoutMs) {
      return new Promise((resolve) => {
        const wake = () => {
          clearTimeout(timer);
          this.dataWaiters.delete(wake);
          resolve();
        };
        const timer = setTimeout(wake, Math.max(0, timeoutMs));
        this.dataWaiters.add(wake);
      });
    }
    /**
     * Append a buffer array after another buffer array
     * @param {Uint8Array} arr1 - First array buffer.
     * @param {Uint8Array} arr2 - magic hex number to select ROM.
     * @returns {Uint8Array} Return a 8 bit unsigned array.
     */
    appendArray(arr1, arr2) {
      const combined = new Uint8Array(arr1.length + arr2.length);
      combined.set(arr1);
      combined.set(arr2, arr1.length);
      return combined;
    }
    /**
     * Read from serial device and append to buffer.
     * One reader is held across chunks. After a non-fatal stream close, the loop
     * opens the replacement stream while `reading` is set. disconnect() clears it.
     * @returns {Promise<void>} Resolves when the loop stops.
     */
    readLoop() {
      this.reading = true;
      this.readLoopActive = true;
      const run = this.runReadLoop().finally(() => {
        this.readLoopActive = false;
        this.notifyWaiters();
        if (this.readLoopPromise === run) {
          this.readLoopPromise = void 0;
        }
      });
      this.readLoopPromise = run;
      return run;
    }
    /**
     * Body of readLoop(). Kept separate so disconnect() can await the in-flight call.
     */
    async runReadLoop() {
      this.reading = true;
      let consecutiveEmptyStreams = 0;
      while (this.reading && this.device.readable) {
        const reader = this.device.readable.getReader();
        this.reader = reader;
        let fatal = false;
        let receivedData = false;
        try {
          while (this.reading) {
            const { value, done } = await reader.read();
            if (done) {
              this.trace(`Serial port done`);
              break;
            }
            if (value && value.length) {
              receivedData = true;
              this.buffer = this.appendArray(this.buffer, Uint8Array.from(value));
              this.notifyWaiters();
            }
          }
        } catch (error) {
          if (error instanceof Error) {
            if (RECOVERABLE_SERIAL_ERRORS.includes(error.name)) {
              this.trace(`Recoverable serial port error: ${error.message}`);
              continue;
            }
            this.trace(`Unrecoverable serial port error: ${error.message}`);
          } else if (error instanceof DOMException) {
            if (this.onDeviceLostCallback) {
              this.onDeviceLostCallback();
            } else {
              this.trace(`Unrecoverable serial port error: ${error.message}`);
            }
          } else {
            this.trace(`Unrecoverable serial port error: ${error}`);
          }
          fatal = true;
        } finally {
          reader.releaseLock();
          if (this.reader === reader) {
            this.reader = void 0;
          }
          this.notifyWaiters();
        }
        if (fatal || !this.reading || !this.device.readable) {
          break;
        }
        if (receivedData) {
          consecutiveEmptyStreams = 0;
        } else {
          consecutiveEmptyStreams++;
          if (consecutiveEmptyStreams >= 100) {
            this.trace(`readLoop stopped after ${consecutiveEmptyStreams} empty streams`);
            break;
          }
          await sleep(1);
        }
      }
      this.trace(`readLoop exited`);
    }
    flushInput() {
      this.buffer = new Uint8Array(0);
    }
    /**
     * Actively drain the input buffer: wait for in-flight bytes to arrive
     * (the ROM repeats an unsupported command response 8 times) and discard them.
     * Flushing alone only drops the bytes already buffered.
     * @param {number} quietMs Time without new bytes before considering the stream drained
     * @param {number} maxMs Upper bound on the total wait
     */
    async drainInput(quietMs = 100, maxMs = 400) {
      const deadline = Date.now() + maxMs;
      while (Date.now() < deadline) {
        const lastLength = this.buffer.length;
        const quietDeadline = Date.now() + quietMs;
        while (this.buffer.length === lastLength && Date.now() < quietDeadline && Date.now() < deadline) {
          const remaining = Math.min(quietDeadline, deadline) - Date.now();
          await this.waitForNotify(remaining);
        }
        if (this.buffer.length === lastLength) {
          break;
        }
      }
      if (this.tracing) {
        this.trace(`Drained ${this.buffer.length} bytes from serial buffer`);
      }
      this.flushInput();
    }
    async flushOutput() {
      try {
        if (this.device.writable) {
          const writer = this.device.writable.getWriter();
          try {
            await writer.close();
          } finally {
            writer.releaseLock();
            this.notifyWaiters();
          }
        }
      } catch (error) {
        this.trace(`Error while flushing output: ${error}`);
      }
    }
    // `inWaiting` returns the count of bytes in the buffer
    inWaiting() {
      return this.buffer.length;
    }
    // peek at the buffer without removing the data from the buffer
    peek() {
      return this.buffer;
    }
    /**
     * Detect if the data read from device is a Fatal or Guru meditation error.
     * @param {Uint8Array} input Data read from device
     */
    detectPanicHandler(input) {
      const guruMeditationRegex = /G?uru Meditation Error: (?:Core \d panic'ed \(([a-zA-Z ]*)\))?/;
      const fatalExceptionRegex = /F?atal exception \(\d+\): (?:([a-zA-Z ]*)?.*epc)?/;
      const inputString = new TextDecoder("utf-8").decode(input);
      const match = inputString.match(guruMeditationRegex) || inputString.match(fatalExceptionRegex);
      if (match) {
        const cause = match[1] || match[2];
        const msg = `Guru Meditation Error detected${cause ? ` (${cause})` : ""}`;
        throw new Error(msg);
      }
    }
    /**
     * Take a data array and return the first well formed packet after
     * replacing the escape sequence. Reads at least 8 bytes.
     * @param {number} timeout Timeout read data.
     * @returns {Uint8Array} Formatted packet using SLIP escape sequences.
     */
    async read(timeout) {
      let payload = null;
      let isEscaping = false;
      let readBytes = null;
      while (true) {
        const timeStamp = Date.now();
        readBytes = new Uint8Array(0);
        while (Date.now() - timeStamp < timeout) {
          if (this.buffer.length > 0) {
            readBytes = this.buffer;
            this.buffer = new Uint8Array(0);
            break;
          } else if (!this.reading || !this.readLoopActive) {
            break;
          } else {
            await this.waitForNotify(timeout - (Date.now() - timeStamp));
          }
        }
        if (!readBytes || readBytes.length === 0) {
          const msg = payload === null ? "Serial data stream stopped: Possible serial noise or corruption." : "No serial data received.";
          if (this.tracing) {
            this.trace(msg);
          }
          throw new ESPError(msg);
        }
        if (this.tracing) {
          this.trace(`Read ${readBytes.length} bytes: ${this.hexConvert(readBytes)}`);
        }
        for (let i = 0; i < readBytes.length; i++) {
          const byte = readBytes[i];
          if (payload === null) {
            if (byte === this.SLIP_END) {
              payload = new SlipPayload();
            } else {
              if (this.tracing) {
                this.trace(`Read invalid data: ${this.hexConvert(readBytes)}`);
              }
              const remainingData = this.buffer;
              if (this.tracing) {
                this.trace(`Remaining data in serial buffer: ${this.hexConvert(remainingData)}`);
              }
              this.detectPanicHandler(new Uint8Array([...readBytes, ...remainingData || []]));
              throw new ESPError(`Invalid head of packet (0x${byte.toString(16)}): Possible serial noise or corruption.`);
            }
          } else if (isEscaping) {
            isEscaping = false;
            if (byte === this.SLIP_ESC_END) {
              payload.push(this.SLIP_END);
            } else if (byte === this.SLIP_ESC_ESC) {
              payload.push(this.SLIP_ESC);
            } else {
              if (this.tracing) {
                this.trace(`Read invalid data: ${this.hexConvert(readBytes)}`);
              }
              const remainingData = this.buffer;
              if (this.tracing) {
                this.trace(`Remaining data in serial buffer: ${this.hexConvert(remainingData)}`);
              }
              this.detectPanicHandler(new Uint8Array([...readBytes, ...remainingData || []]));
              throw new ESPError(`Invalid SLIP escape (0xdb, 0x${byte.toString(16)})`);
            }
          } else if (byte === this.SLIP_ESC) {
            isEscaping = true;
          } else if (byte === this.SLIP_END) {
            const packet = payload.bytes();
            if (this.tracing) {
              this.trace(`Received full packet: ${this.hexConvert(packet)}`);
            }
            if (i + 1 < readBytes.length) {
              const remainingBytes = readBytes.subarray(i + 1);
              this.buffer = this.appendArray(remainingBytes, this.buffer);
            }
            return packet;
          } else {
            payload.push(byte);
          }
        }
      }
    }
    /**
     * Read from serial device without SLIP formatting. Calls onData for each chunk.
     * Stops when isClosed() returns true, the stream ends/errors, or disconnect() is called.
     *
     * The reader is stored on the instance so that disconnect() can cancel a pending
     * read: isClosed() is only evaluated after each chunk arrives, so on an idle
     * device a function-local reader would keep the stream locked forever and make
     * disconnect() block in waitForUnlock().
     * @param {Function} onData Callback for each chunk of data read
     * @param {Function} isClosed Function that returns true when reading should stop (e.g. when console is closed)
     */
    async rawRead(onData, isClosed) {
      let reader;
      try {
        if (!this.device.readable) {
          return;
        }
        reader = this.device.readable.getReader();
        this.reader = reader;
        while (!isClosed()) {
          const { value, done } = await reader.read();
          if (done || !value)
            break;
          if (this.tracing) {
            this.trace(`Read ${value.length} bytes: ${this.hexConvert(value)}`);
          }
          onData(value);
        }
      } catch (error) {
        this.trace(`Error reading from serial port: ${error}`);
        if (error instanceof Error && error.name === "NetworkError" && error.message.includes("device has been lost")) {
          this.trace("Device lost detected (NetworkError)");
          if (this.onDeviceLostCallback) {
            this.onDeviceLostCallback();
          }
        }
      } finally {
        reader === null || reader === void 0 ? void 0 : reader.releaseLock();
        if (this.reader === reader) {
          this.reader = void 0;
        }
        this.notifyWaiters();
      }
    }
    /**
     * Send the RequestToSend (RTS) signal to given state
     * # True for EN=LOW, chip in reset and False EN=HIGH, chip out of reset
     * @param {boolean} state Boolean state to set the signal
     */
    async setRTS(state) {
      await this.device.setSignals({ requestToSend: state });
      this._RTS_state = state;
      await this.setDTR(this._DTR_state);
    }
    /**
     * Send the dataTerminalReady (DTS) signal to given state
     * # True for IO0=LOW, chip in reset and False IO0=HIGH
     * @param {boolean} state Boolean state to set the signal
     */
    async setDTR(state) {
      await this.device.setSignals({ dataTerminalReady: state });
      this._DTR_state = state;
    }
    /**
     * Set the device signals to given states
     * # True for IO0=LOW, chip in reset and False IO0=HIGH
     * @param {boolean} dtr dataTerminalReady (DTS) signal boolean state
     * @param {boolean} rts requestToSend (RTS) signal boolean state
     * @param {boolean} breakSignal break signal boolean state
     */
    async setSignals(dtr, rts, breakSignal) {
      await this.device.setSignals({ dataTerminalReady: dtr, requestToSend: rts, break: breakSignal });
      if (dtr !== void 0) {
        this._DTR_state = dtr;
      }
      if (rts !== void 0) {
        this._RTS_state = rts;
      }
    }
    /**
     * Connect to serial device using the Webserial open method.
     * When `serialOptions.bufferSize` is omitted, the port opens with a 64 KiB buffer.
     * Chrome's default of 255 bytes drops bytes on large high-baud transfers.
     * @param {number} baud Number baud rate for serial connection. Default is 115200.
     * @param {SerialOptions} serialOptions Serial options. `bufferSize` overrides the 64 KiB default.
     */
    async connect(baud = 115200, serialOptions = {}) {
      var _a;
      await this.device.open({
        baudRate: baud,
        dataBits: serialOptions === null || serialOptions === void 0 ? void 0 : serialOptions.dataBits,
        stopBits: serialOptions === null || serialOptions === void 0 ? void 0 : serialOptions.stopBits,
        bufferSize: (_a = serialOptions === null || serialOptions === void 0 ? void 0 : serialOptions.bufferSize) !== null && _a !== void 0 ? _a : DEFAULT_SERIAL_BUFFER_SIZE,
        parity: serialOptions === null || serialOptions === void 0 ? void 0 : serialOptions.parity,
        flowControl: serialOptions === null || serialOptions === void 0 ? void 0 : serialOptions.flowControl
      });
      this.baudrate = baud;
    }
    /**
     * Change the host-side baud rate, preferring an in-place capability when the
     * serial-port implementation provides one.
     * @param {number} baud New baud rate.
     * @param {SerialOptions} serialOptions Options to preserve when a reopen is required.
     * @param {boolean} restoreSignals When false, leave RTS and DTR alone after a reopen.
     * Native USB-OTG uses those lines as CDC control signals, and forcing DTR false drops the device.
     * UART adapters pass true so the auto-reset circuit is restored RTS, then DTR.
     * @returns {boolean} True when the port had to be closed and reopened.
     */
    async changeBaudrate(baud, serialOptions = {}, restoreSignals = true) {
      const configurableDevice = this.device;
      if (typeof configurableDevice.setBaudRate === "function") {
        if (this.tracing) {
          this.trace(`Changing host baud rate to ${baud} in place`);
        }
        await configurableDevice.setBaudRate(baud);
        this.baudrate = baud;
        return false;
      }
      if (this.tracing) {
        this.trace(`Reopening serial port at ${baud} baud`);
      }
      const rts = this._RTS_state;
      const dtr = this._DTR_state;
      await this.disconnect();
      await this.connect(baud, serialOptions);
      if (restoreSignals && rts !== void 0 && serialOptions.flowControl !== "hardware") {
        await this.device.setSignals({ requestToSend: rts });
        await this.setDTR(dtr);
      }
      this.readLoop();
      return true;
    }
    /**
     * Wait until the readable and writable streams are unlocked.
     * Gives up after 2 seconds so a stuck reader cannot block close() forever.
     * @param {number} timeout Retained for compatibility. Unlock waits wake when a stream lock is released.
     */
    async waitForUnlock(timeout) {
      var _a, _b;
      const deadline = Date.now() + 2e3;
      while (((_a = this.device.readable) === null || _a === void 0 ? void 0 : _a.locked) || ((_b = this.device.writable) === null || _b === void 0 ? void 0 : _b.locked)) {
        if (Date.now() >= deadline) {
          throw new ESPError("Serial streams did not unlock before closing the port");
        }
        await this.waitForNotify(Math.min(timeout, deadline - Date.now()));
      }
    }
    /**
     * Disconnect from serial device by running SerialPort.close() after streams unlock.
     * A second call is a no-op once the port is closed, so a failed baud reopen can disconnect again.
     */
    async disconnect() {
      var _a;
      if (!this.baudrate) {
        return;
      }
      this.reading = false;
      this.flushInput();
      this.notifyWaiters();
      if (((_a = this.device.readable) === null || _a === void 0 ? void 0 : _a.locked) && this.reader) {
        this.reader.cancel().catch((error) => this.trace("Serial reader cancellation failed: " + error));
      }
      await this.waitForUnlock(10);
      await this.readLoopPromise;
      await this.device.close();
      this.reader = void 0;
      this.baudrate = 0;
      this.flushInput();
    }
  };

  // node_modules/esptool-js/lib/reset.js
  function sleep2(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  var ClassicReset = class {
    constructor(transport, resetDelay) {
      this.resetDelay = resetDelay;
      this.transport = transport;
    }
    async reset() {
      await this.transport.setSignals(false, true);
      await sleep2(100);
      await this.transport.setSignals(true, false);
      await sleep2(this.resetDelay);
      await this.transport.setSignals(false, false);
    }
  };
  var UsbJtagSerialReset = class {
    constructor(transport) {
      this.transport = transport;
    }
    async reset() {
      await this.transport.setRTS(false);
      await this.transport.setDTR(false);
      await sleep2(100);
      await this.transport.setDTR(true);
      await this.transport.setRTS(false);
      await sleep2(100);
      await this.transport.setRTS(true);
      await this.transport.setDTR(false);
      await this.transport.setRTS(true);
      await sleep2(100);
      await this.transport.setRTS(false);
      await this.transport.setDTR(false);
    }
  };
  var HardReset = class {
    constructor(transport, usingUsbOtg = false) {
      this.transport = transport;
      this.usingUsbOtg = usingUsbOtg;
      this.transport = transport;
    }
    async reset() {
      if (typeof this.transport.setDTR === "function") {
        await this.transport.setDTR(false);
      }
      await this.transport.setRTS(true);
      if (this.usingUsbOtg) {
        await sleep2(200);
        await this.transport.setRTS(false);
        await sleep2(200);
      } else {
        await sleep2(100);
        await this.transport.setRTS(false);
      }
    }
  };
  function validateCustomResetStringSequence(seqStr) {
    const commands = ["D", "R", "W"];
    const commandsList = seqStr.split("|");
    for (const cmd of commandsList) {
      const code = cmd[0];
      const arg = cmd.slice(1);
      if (!commands.includes(code)) {
        return false;
      }
      if (code === "D" || code === "R") {
        if (arg !== "0" && arg !== "1") {
          return false;
        }
      } else if (code === "W") {
        const delay = parseInt(arg);
        if (isNaN(delay) || delay <= 0) {
          return false;
        }
      }
    }
    return true;
  }
  var CustomReset = class {
    constructor(transport, sequenceString) {
      this.transport = transport;
      this.sequenceString = sequenceString;
      this.transport = transport;
    }
    async reset() {
      const resetDictionary = {
        D: async (arg) => await this.transport.setDTR(arg),
        R: async (arg) => await this.transport.setRTS(arg),
        W: async (delay) => await sleep2(delay)
      };
      try {
        const isValidSequence = validateCustomResetStringSequence(this.sequenceString);
        if (!isValidSequence) {
          return;
        }
        const cmds = this.sequenceString.split("|");
        for (const cmd of cmds) {
          const cmdKey = cmd[0];
          const cmdVal = cmd.slice(1);
          if (cmdKey === "W") {
            await resetDictionary["W"](Number(cmdVal));
          } else if (cmdKey === "D" || cmdKey === "R") {
            await resetDictionary[cmdKey](cmdVal === "1");
          }
        }
      } catch (error) {
        throw new Error("Invalid custom reset sequence");
      }
    }
  };

  // node_modules/esptool-js/lib/stubFlasher.js
  var import_atob_lite = __toESM(require_atob_browser(), 1);
  async function getStubJsonByChipName(chipName, chipRevision) {
    let jsonStub;
    switch (chipName) {
      case "ESP32":
        jsonStub = await Promise.resolve().then(() => __toESM(require_esp32(), 1));
        break;
      case "ESP32-C2":
        jsonStub = await Promise.resolve().then(() => __toESM(require_esp32c2(), 1));
        break;
      case "ESP32-C3":
        jsonStub = await Promise.resolve().then(() => __toESM(require_esp32c3(), 1));
        break;
      case "ESP32-C5":
        jsonStub = await Promise.resolve().then(() => __toESM(require_esp32c5(), 1));
        break;
      case "ESP32-C6":
        jsonStub = await Promise.resolve().then(() => __toESM(require_esp32c6(), 1));
        break;
      case "ESP32-C61":
        jsonStub = await Promise.resolve().then(() => __toESM(require_esp32c61(), 1));
        break;
      case "ESP32-H2":
        jsonStub = await Promise.resolve().then(() => __toESM(require_esp32h2(), 1));
        break;
      case "ESP32-H4":
        jsonStub = await Promise.resolve().then(() => __toESM(require_esp32h4(), 1));
        break;
      case "ESP32-H21":
        jsonStub = await Promise.resolve().then(() => __toESM(require_esp32h21(), 1));
        break;
      case "ESP32-E22":
        break;
      case "ESP32-P4":
        if (chipRevision && chipRevision < 300) {
          jsonStub = await Promise.resolve().then(() => __toESM(require_esp32p4_rev1(), 1));
        } else {
          jsonStub = await Promise.resolve().then(() => __toESM(require_esp32p4(), 1));
        }
        break;
      case "ESP32-S2":
        jsonStub = await Promise.resolve().then(() => __toESM(require_esp32s2(), 1));
        break;
      case "ESP32-S3":
        jsonStub = await Promise.resolve().then(() => __toESM(require_esp32s3(), 1));
        break;
      case "ESP32-S31":
        jsonStub = await Promise.resolve().then(() => __toESM(require_esp32s31(), 1));
        break;
      case "ESP8266":
        jsonStub = await Promise.resolve().then(() => __toESM(require_esp8266(), 1));
        break;
    }
    if (jsonStub) {
      const stub = "default" in jsonStub ? jsonStub.default : jsonStub;
      return {
        bss_start: stub.bss_start,
        data: stub.data,
        data_start: stub.data_start,
        entry: stub.entry,
        text: stub.text,
        text_start: stub.text_start,
        decodedData: decodeBase64Data(stub.data),
        decodedText: decodeBase64Data(stub.text)
      };
    }
    return;
  }
  function decodeBase64Data(dataStr) {
    const decoded = (0, import_atob_lite.default)(dataStr);
    const chardata = decoded.split("").map(function(x) {
      return x.charCodeAt(0);
    });
    return new Uint8Array(chardata);
  }

  // node_modules/esptool-js/lib/md5.js
  var SHIFT = [
    7,
    12,
    17,
    22,
    7,
    12,
    17,
    22,
    7,
    12,
    17,
    22,
    7,
    12,
    17,
    22,
    5,
    9,
    14,
    20,
    5,
    9,
    14,
    20,
    5,
    9,
    14,
    20,
    5,
    9,
    14,
    20,
    4,
    11,
    16,
    23,
    4,
    11,
    16,
    23,
    4,
    11,
    16,
    23,
    4,
    11,
    16,
    23,
    6,
    10,
    15,
    21,
    6,
    10,
    15,
    21,
    6,
    10,
    15,
    21,
    6,
    10,
    15,
    21
  ];
  var K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) {
    K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0;
  }
  function md5(data) {
    const bitLength = data.length * 8;
    const mod = (data.length + 1) % 64;
    const zeros = mod <= 56 ? 56 - mod : 120 - mod;
    const padded = new Uint8Array(data.length + 1 + zeros + 8);
    padded.set(data);
    padded[data.length] = 128;
    const paddedView = new DataView(padded.buffer);
    paddedView.setUint32(padded.length - 8, bitLength >>> 0, true);
    paddedView.setUint32(padded.length - 4, Math.floor(bitLength / 4294967296), true);
    let a0 = 1732584193;
    let b0 = 4023233417;
    let c0 = 2562383102;
    let d0 = 271733878;
    const words = new Uint32Array(16);
    for (let offset = 0; offset < padded.length; offset += 64) {
      for (let i = 0; i < 16; i++) {
        words[i] = paddedView.getUint32(offset + i * 4, true);
      }
      let a = a0;
      let b = b0;
      let c = c0;
      let d = d0;
      for (let i = 0; i < 64; i++) {
        let f = 0;
        let g = 0;
        if (i < 16) {
          f = b & c | ~b & d;
          g = i;
        } else if (i < 32) {
          f = d & b | ~d & c;
          g = (5 * i + 1) % 16;
        } else if (i < 48) {
          f = b ^ c ^ d;
          g = (3 * i + 5) % 16;
        } else {
          f = c ^ (b | ~d);
          g = 7 * i % 16;
        }
        f = f + a + K[i] + words[g] >>> 0;
        const rotated = (f << SHIFT[i] | f >>> 32 - SHIFT[i]) >>> 0;
        a = d;
        d = c;
        c = b;
        b = b + rotated >>> 0;
      }
      a0 = a0 + a >>> 0;
      b0 = b0 + b >>> 0;
      c0 = c0 + c >>> 0;
      d0 = d0 + d >>> 0;
    }
    const out = new Uint8Array(16);
    const outView = new DataView(out.buffer);
    outView.setUint32(0, a0, true);
    outView.setUint32(4, b0, true);
    outView.setUint32(8, c0, true);
    outView.setUint32(12, d0, true);
    return out;
  }

  // node_modules/esptool-js/lib/image/base.js
  init_esp8266();
  var ESP_IMAGE_MAGIC = 233;
  function alignFilePosition(position, size) {
    const align = size - 1 - position % size;
    return position + align;
  }
  function readUInt32LE(data, offset) {
    return (data[offset] | data[offset + 1] << 8 | data[offset + 2] << 16 | data[offset + 3] << 24) >>> 0;
  }
  var ImageSegment = class _ImageSegment {
    constructor(addr, data, fileOffs = null, flags = 0) {
      this.addr = addr;
      this.data = data;
      this.fileOffs = fileOffs;
      this.flags = flags;
      this.includeInChecksum = true;
      if (this.addr !== 0) {
        this.padToAlignment(4);
      }
    }
    copyWithNewAddr(newAddr) {
      return new _ImageSegment(newAddr, this.data, 0);
    }
    splitImage(splitLen) {
      const result = new _ImageSegment(this.addr, this.data.slice(0, splitLen), 0);
      this.data = this.data.slice(splitLen);
      this.addr += splitLen;
      this.fileOffs = null;
      return result;
    }
    toString() {
      let r = `len 0x${this.data.length.toString(16).padStart(5, "0")} load 0x${this.addr.toString(16).padStart(8, "0")}`;
      if (this.fileOffs !== null) {
        r += ` file_offs 0x${this.fileOffs.toString(16).padStart(8, "0")}`;
      }
      return r;
    }
    getMemoryType(image) {
      return image.ROM_LOADER.MEMORY_MAP.filter((mapRange) => mapRange[0] <= this.addr && this.addr < mapRange[1]).map((mapRange) => mapRange[2]);
    }
    padToAlignment(alignment) {
      this.data = padTo(this.data, alignment, 0);
    }
  };
  var ELFSection = class extends ImageSegment {
    constructor(name, addr, data, flags) {
      super(addr, data, null, flags);
      this.name = name;
    }
    toString() {
      return `${this.name} ${super.toString()}`;
    }
  };
  var BaseFirmwareImage = class {
    constructor(rom) {
      this.SEG_HEADER_LEN = 8;
      this.SHA256_DIGEST_LEN = 32;
      this.ELF_FLAG_WRITE = 1;
      this.ELF_FLAG_READ = 2;
      this.ELF_FLAG_EXEC = 4;
      this.segments = [];
      this.entrypoint = 0;
      this.elfSha256 = null;
      this.elfSha256Offset = 0;
      this.padToSize = 0;
      this.flashMode = 0;
      this.flashSizeFreq = 0;
      this.checksum = 0;
      this.dataLength = 0;
      this.IROM_ALIGN = 0;
      this.MMU_PAGE_SIZE_CONF = [];
      this.ROM_LOADER = rom;
    }
    loadCommonHeader(data, offset, expectedMagic) {
      if (offset + 8 > data.length) {
        throw new ESPError("Truncated firmware image reading common header");
      }
      const magic = data[offset];
      const segments = data[offset + 1];
      this.flashMode = data[offset + 2];
      this.flashSizeFreq = data[offset + 3];
      this.entrypoint = readUInt32LE(data, offset + 4);
      if (magic !== expectedMagic) {
        throw new ESPError(`Invalid firmware image magic=0x${magic.toString(16)}`);
      }
      return segments;
    }
    verify() {
      if (this.segments.length > 16) {
        throw new ESPError(`Invalid segment count ${this.segments.length} (max 16). Usually this indicates a linker script problem.`);
      }
      const calculatedChecksum = this.calculateChecksum();
      if (this.checksum !== calculatedChecksum) {
        throw new ESPError(`Checksum failed. Calculated 0x${calculatedChecksum.toString(16)} read 0x${this.checksum.toString(16)}`);
      }
    }
    loadSegment(data, offset, isIromSegment = false) {
      if (offset + 8 > data.length) {
        throw new ESPError("Truncated firmware image reading segment header");
      }
      const fileOffs = offset;
      const segmentAddr = readUInt32LE(data, offset);
      const segmentSize = readUInt32LE(data, offset + 4);
      this.warnIfUnusualSegment(segmentAddr, segmentSize, isIromSegment);
      if (offset + 8 + segmentSize > data.length) {
        const actualLength = Math.max(0, data.length - (offset + 8));
        throw new ESPError(`End of file reading segment 0x${segmentAddr.toString(16)}, length ${segmentSize} (actual length ${actualLength})`);
      }
      const segmentData = data.slice(offset + 8, offset + 8 + segmentSize);
      const segment = new ImageSegment(segmentAddr, segmentData, fileOffs);
      this.segments.push(segment);
      return segment;
    }
    warnIfUnusualSegment(offset, size, isIromSegment) {
      if (!isIromSegment) {
        if (offset > 1075838976 || offset < 1073610752 || size > 65536) {
          console.warn(`WARNING: Suspicious segment 0x${offset.toString(16)}, length ${size}`);
        }
      }
    }
    maybePatchSegmentData(data, filePos) {
      const segmentLen = data.length;
      if (this.elfSha256Offset >= filePos && this.elfSha256Offset < filePos + segmentLen) {
        const patchOffset = this.elfSha256Offset - filePos;
        if (patchOffset < this.SEG_HEADER_LEN || patchOffset + this.SHA256_DIGEST_LEN > segmentLen) {
          throw new ESPError(`Cannot place SHA256 digest on segment boundary(elf_sha256_offset=${this.elfSha256Offset}, file_pos=${filePos}, segment_size=${segmentLen})`);
        }
        const dataPatchOffset = patchOffset - this.SEG_HEADER_LEN;
        const targetArea = data.slice(dataPatchOffset, dataPatchOffset + this.SHA256_DIGEST_LEN);
        const isAllZeros = targetArea.every((byte) => byte === 0);
        if (!isAllZeros) {
          throw new ESPError(`Contents of segment at SHA256 digest offset 0x${this.elfSha256Offset.toString(16)} are not all zero. Refusing to overwrite.`);
        }
        if (!this.elfSha256 || this.elfSha256.length !== this.SHA256_DIGEST_LEN) {
          throw new ESPError("ELF SHA256 digest is not properly initialized");
        }
        const beforePatch = data.slice(0, dataPatchOffset);
        const afterPatch = data.slice(dataPatchOffset + this.SHA256_DIGEST_LEN);
        const newLength = beforePatch.length + this.elfSha256.length + afterPatch.length;
        const result = new Uint8Array(newLength);
        result.set(beforePatch, 0);
        result.set(this.elfSha256, beforePatch.length);
        result.set(afterPatch, beforePatch.length + this.elfSha256.length);
        return result;
      }
      return data;
    }
    saveSegment(output, offset, segment, checksumValue = null) {
      const segmentData = this.maybePatchSegmentData(segment.data, offset);
      const view = new DataView(output.buffer, offset);
      view.setUint32(0, segment.addr, true);
      view.setUint32(4, segmentData.length, true);
      output.set(segmentData, offset + 8);
      if (checksumValue !== null) {
        return checksum(segmentData, checksumValue);
      }
      return 0;
    }
    saveFlashSegment(output, offset, segment, checksumValue = null) {
      if (this.ROM_LOADER.CHIP_NAME === "ESP32") {
        const segmentEndPos = offset + segment.data.length + this.SEG_HEADER_LEN;
        const segmentLenRemainder = segmentEndPos % this.IROM_ALIGN;
        if (segmentLenRemainder < 36) {
          const paddedData = new Uint8Array(segment.data.length + (36 - segmentLenRemainder));
          paddedData.set(segment.data);
          paddedData.fill(0, segment.data.length);
          segment.data = paddedData;
        }
      }
      return this.saveSegment(output, offset, segment, checksumValue);
    }
    /**
     * Return ESPLoader checksum from end of just-read image
     * @param {Uint8Array} data image to read checksum from
     * @param {number} offset Current offset in image
     * @returns {number} checksum value
     */
    readChecksum(data, offset) {
      const alignedOffset = alignFilePosition(offset, 16);
      if (alignedOffset >= data.length) {
        throw new ESPError("Truncated firmware image before checksum");
      }
      return data[alignedOffset];
    }
    /**
     * Calculate checksum of loaded image, based on segments in segment array.
     * @returns {number} checksum value
     */
    calculateChecksum() {
      let checksumValue = ESP_CHECKSUM_MAGIC;
      for (const seg of this.segments) {
        if (seg.includeInChecksum) {
          checksumValue = checksum(seg.data, checksumValue);
        }
      }
      return checksumValue;
    }
    appendChecksum(output, offset, checksumValue) {
      const alignedOffset = alignFilePosition(offset, 16);
      output[alignedOffset] = checksumValue;
    }
    writeCommonHeader(output, offset, segments) {
      output[offset] = ESP_IMAGE_MAGIC;
      output[offset + 1] = segments;
      output[offset + 2] = this.flashMode;
      output[offset + 3] = this.flashSizeFreq;
      const view = new DataView(output.buffer, offset + 4);
      view.setUint32(0, this.entrypoint, true);
    }
    isIromAddr(addr) {
      return ESP8266ROM.IROM_MAP_START <= addr && addr < ESP8266ROM.IROM_MAP_END;
    }
    getIromSegment() {
      const iromSegments = this.segments.filter((s) => this.isIromAddr(s.addr));
      if (iromSegments.length > 0) {
        if (iromSegments.length !== 1) {
          throw new ESPError(`Found ${iromSegments.length} segments that could be irom0. Bad ELF file?`);
        }
        return iromSegments[0];
      }
      return null;
    }
    getNonIromSegments() {
      const iromSegment = this.getIromSegment();
      return this.segments.filter((s) => s !== iromSegment);
    }
    sortSegments() {
      if (!this.segments.length) {
        return;
      }
      this.segments.sort((a, b) => a.addr - b.addr);
    }
    mergeAdjacentSegments() {
      if (!this.segments.length) {
        return;
      }
      const segments = [];
      for (let i = this.segments.length - 1; i > 0; i--) {
        const elem = this.segments[i - 1];
        const nextElem = this.segments[i];
        if (elem.getMemoryType(this).join(",") === nextElem.getMemoryType(this).join(",") && elem.includeInChecksum === nextElem.includeInChecksum && nextElem.addr === elem.addr + elem.data.length && (nextElem.flags & this.ELF_FLAG_EXEC) === (elem.flags & this.ELF_FLAG_EXEC)) {
          const mergedData = new Uint8Array(elem.data.length + nextElem.data.length);
          mergedData.set(elem.data);
          mergedData.set(nextElem.data, elem.data.length);
          elem.data = mergedData;
        } else {
          segments.unshift(nextElem);
        }
      }
      segments.unshift(this.segments[0]);
      this.segments = segments;
    }
    setMmuPageSize(size) {
      if (!this.MMU_PAGE_SIZE_CONF && size !== this.IROM_ALIGN) {
        console.warn(`WARNING: Changing MMU page size is not supported on ${this.ROM_LOADER.CHIP_NAME}! ` + (this.IROM_ALIGN !== 0 ? `Defaulting to ${this.IROM_ALIGN / 1024}KB.` : ""));
      } else if (this.MMU_PAGE_SIZE_CONF && !this.MMU_PAGE_SIZE_CONF.includes(size)) {
        const validSizes = this.MMU_PAGE_SIZE_CONF.map((x) => `${x / 1024}KB`).join(", ");
        throw new ESPError(`${size} bytes is not a valid ${this.ROM_LOADER.CHIP_NAME} page size, select from ${validSizes}.`);
      } else {
        this.IROM_ALIGN = size;
      }
    }
  };

  // node_modules/esptool-js/lib/image/esp32.js
  var ESP32FirmwareImage = class extends BaseFirmwareImage {
    constructor(rom, loadFile = null, appendDigest = true, ramOnlyHeader = false) {
      super(rom);
      this.securePad = null;
      this.flashMode = 0;
      this.flashSizeFreq = 0;
      this.version = 1;
      this.WP_PIN_DISABLED = 238;
      this.wpPin = this.WP_PIN_DISABLED;
      this.clkDrv = 0;
      this.qDrv = 0;
      this.dDrv = 0;
      this.csDrv = 0;
      this.hdDrv = 0;
      this.wpDrv = 0;
      this.chipId = 0;
      this.minRev = 0;
      this.minRevFull = 0;
      this.maxRevFull = 0;
      this.storedDigest = null;
      this.calcDigest = null;
      this.IROM_ALIGN = 65536;
      this.ROM_LOADER = rom;
      this.appendDigest = appendDigest;
      this.ramOnlyHeader = ramOnlyHeader;
      if (loadFile !== null) {
        this.loadFromFile(loadFile);
      }
    }
    async loadFromFile(loadFile) {
      const start = 0;
      const binaryData = loadFile instanceof Uint8Array ? loadFile : bstrToUi8(loadFile);
      let offset = 0;
      const segments = this.loadCommonHeader(binaryData, offset, ESP_IMAGE_MAGIC);
      offset += 8;
      this.loadExtendedHeader(binaryData, offset);
      offset += 16;
      for (let i = 0; i < segments; i++) {
        const segment = this.loadSegment(binaryData, offset);
        offset += 8 + segment.data.length;
      }
      this.checksum = this.readChecksum(binaryData, offset);
      offset = alignFilePosition(offset, 16) + 1;
      if (this.appendDigest) {
        if (offset + this.SHA256_DIGEST_LEN > binaryData.length) {
          throw new ESPError("Truncated firmware image before SHA-256 digest");
        }
        const end = offset;
        this.storedDigest = binaryData.slice(offset, offset + this.SHA256_DIGEST_LEN);
        const shaDigest = await crypto.subtle.digest("SHA-256", binaryData.slice(start, end));
        this.calcDigest = new Uint8Array(shaDigest);
        this.dataLength = end - start;
      }
      this.verify();
    }
    /**
     * Check whether the loaded image has a valid SHA-256 digest when `appendDigest` is enabled.
     * @returns {boolean} True when digest is not appended or calculated digest matches stored digest.
     */
    hasValidDigest() {
      if (!this.appendDigest) {
        return true;
      }
      if (this.calcDigest === null || this.storedDigest === null || this.storedDigest.length !== this.SHA256_DIGEST_LEN || this.calcDigest.length !== this.SHA256_DIGEST_LEN) {
        return false;
      }
      for (let i = 0; i < this.SHA256_DIGEST_LEN; i++) {
        if (this.calcDigest[i] !== this.storedDigest[i]) {
          return false;
        }
      }
      return true;
    }
    isFlashAddr(addr) {
      return this.ROM_LOADER.IROM_MAP_START <= addr && addr < this.ROM_LOADER.IROM_MAP_END || this.ROM_LOADER.DROM_MAP_START <= addr && addr < this.ROM_LOADER.DROM_MAP_END;
    }
    async save() {
      let totalSegments = 0;
      const output = new Uint8Array(1024 * 1024);
      let offset = 0;
      this.writeCommonHeader(output, offset, this.segments.length);
      offset += 8;
      this.saveExtendedHeader(output, offset);
      offset += 16;
      let checksum2 = ESP_CHECKSUM_MAGIC;
      const flashSegments = this.segments.filter((s) => this.isFlashAddr(s.addr)).sort((a, b) => a.addr - b.addr);
      const ramSegments = this.segments.filter((s) => !this.isFlashAddr(s.addr)).sort((a, b) => a.addr - b.addr);
      for (let i = 0; i < flashSegments.length; i++) {
        const segment = flashSegments[i];
        if (segment instanceof ELFSection && segment.name === ".flash.appdesc") {
          flashSegments.splice(i, 1);
          flashSegments.unshift(segment);
          break;
        }
      }
      for (let i = 0; i < ramSegments.length; i++) {
        const segment = ramSegments[i];
        if (segment instanceof ELFSection && segment.name === ".dram0.bootdesc") {
          ramSegments.splice(i, 1);
          ramSegments.unshift(segment);
          break;
        }
      }
      if (flashSegments.length > 0) {
        let lastAddr = flashSegments[0].addr;
        for (const segment of flashSegments.slice(1)) {
          if (Math.floor(segment.addr / this.IROM_ALIGN) === Math.floor(lastAddr / this.IROM_ALIGN)) {
            throw new ESPError(`Segment loaded at 0x${segment.addr.toString(16)} lands in same 64KB flash mapping as segment loaded at 0x${lastAddr.toString(16)}. Can't generate binary. Suggest changing linker script or ELF to merge sections.`);
          }
          lastAddr = segment.addr;
        }
      }
      if (this.ramOnlyHeader) {
        for (const segment of ramSegments) {
          checksum2 = this.saveSegment(output, offset, segment, checksum2);
          offset += 8 + segment.data.length;
          totalSegments++;
        }
        this.appendChecksum(output, offset, checksum2);
        offset = alignFilePosition(offset, 16) + 1;
        for (const segment of flashSegments.reverse()) {
          let padLen = this.getAlignmentDataNeeded(segment, offset);
          if (padLen > 0) {
            const align_min = this.ROM_LOADER.BOOTLOADER_FLASH_OFFSET - this.SEG_HEADER_LEN;
            if (padLen < align_min) {
              padLen += this.IROM_ALIGN;
            }
            padLen -= this.ROM_LOADER.BOOTLOADER_FLASH_OFFSET;
            const padSegment = new ImageSegment(0, new Uint8Array(padLen).fill(0), offset);
            checksum2 = this.saveSegment(output, offset, padSegment, checksum2);
            offset += 8 + padLen;
            totalSegments++;
          }
          this.saveFlashSegment(output, offset, segment);
          offset += 8 + segment.data.length;
          totalSegments++;
        }
      } else {
        while (flashSegments.length > 0) {
          const segment = flashSegments[0];
          const padLen = this.getAlignmentDataNeeded(segment, offset);
          if (padLen > 0) {
            if (ramSegments.length > 0 && padLen > this.SEG_HEADER_LEN) {
              const padSegment = ramSegments[0].splitImage(padLen);
              if (ramSegments[0].data.length === 0) {
                ramSegments.shift();
              }
              checksum2 = this.saveSegment(output, offset, padSegment, checksum2);
            } else {
              const padSegment = new ImageSegment(0, new Uint8Array(padLen).fill(0), offset);
              checksum2 = this.saveSegment(output, offset, padSegment, checksum2);
            }
            offset += 8 + padLen;
            totalSegments++;
          } else {
            if ((offset + 8) % this.IROM_ALIGN !== segment.addr % this.IROM_ALIGN) {
              throw new Error("Flash segment alignment mismatch");
            }
            checksum2 = this.saveFlashSegment(output, offset, segment, checksum2);
            flashSegments.shift();
            offset += 8 + segment.data.length;
            totalSegments++;
          }
        }
        for (const segment of ramSegments) {
          checksum2 = this.saveSegment(output, offset, segment, checksum2);
          offset += 8 + segment.data.length;
          totalSegments++;
        }
      }
      if (this.securePad) {
        if (!this.appendDigest) {
          throw new Error("secure_pad only applies if a SHA-256 digest is also appended to the image");
        }
        const alignPast = (offset + this.SEG_HEADER_LEN) % this.IROM_ALIGN;
        const checksumSpace = 16;
        let spaceAfterChecksum = 0;
        if (this.securePad === "1") {
          spaceAfterChecksum = 32 + 4 + 64 + 12;
        } else if (this.securePad === "2") {
          spaceAfterChecksum = 32;
        }
        const padLen = (this.IROM_ALIGN - alignPast - checksumSpace - spaceAfterChecksum) % this.IROM_ALIGN;
        const padSegment = new ImageSegment(0, new Uint8Array(padLen).fill(0), offset);
        checksum2 = this.saveSegment(output, offset, padSegment, checksum2);
        offset += 8 + padLen;
        totalSegments++;
      }
      if (!this.ramOnlyHeader) {
        this.appendChecksum(output, offset, checksum2);
        offset = alignFilePosition(offset, 16) + 1;
      }
      const imageLength = offset;
      if (this.ramOnlyHeader) {
        output[1] = ramSegments.length;
      } else {
        output[1] = totalSegments;
      }
      if (this.appendDigest) {
        const shaDigest = await crypto.subtle.digest("SHA-256", output.slice(0, imageLength));
        const digest = new Uint8Array(shaDigest);
        output.set(digest, imageLength);
        offset += 32;
      }
      if (this.padToSize) {
        if (offset % this.padToSize !== 0) {
          const padBy = this.padToSize - offset % this.padToSize;
          const padding = new Uint8Array(padBy);
          padding.fill(255);
          output.set(padding, offset);
          offset += padBy;
        }
      }
      return output;
    }
    loadExtendedHeader(data, offset) {
      if (offset + 16 > data.length) {
        throw new ESPError("Truncated firmware image extended header");
      }
      const view = new DataView(data.buffer, data.byteOffset + offset, 16);
      this.wpPin = view.getUint8(0);
      const driveConfig = view.getUint8(1);
      [this.clkDrv, this.qDrv] = this.splitByte(driveConfig);
      const dConfig = view.getUint8(2);
      [this.dDrv, this.csDrv] = this.splitByte(dConfig);
      const hdConfig = view.getUint8(3);
      [this.hdDrv, this.wpDrv] = this.splitByte(hdConfig);
      this.chipId = view.getUint8(4);
      if (this.ROM_LOADER.IMAGE_CHIP_ID !== void 0 && this.chipId !== this.ROM_LOADER.IMAGE_CHIP_ID) {
        console.warn(`Unexpected chip id in image. Expected ${this.ROM_LOADER.IMAGE_CHIP_ID} but value was ${this.chipId}. Is this image for a different chip model?`);
      }
      this.minRev = view.getUint8(5);
      this.minRevFull = view.getUint16(6, true);
      this.maxRevFull = view.getUint16(8, true);
      const appendDigest = view.getUint8(15);
      if (appendDigest === 0 || appendDigest === 1) {
        this.appendDigest = appendDigest === 1;
      } else {
        throw new ESPError(`Invalid value for append_digest field (0x${appendDigest.toString(16)}). Should be 0 or 1.`);
      }
    }
    saveExtendedHeader(output, offset) {
      var _a;
      const headerBuffer = new ArrayBuffer(16);
      const view = new DataView(headerBuffer);
      view.setUint8(0, this.wpPin);
      view.setUint8(1, this.joinByte(this.clkDrv, this.qDrv));
      view.setUint8(2, this.joinByte(this.dDrv, this.csDrv));
      view.setUint8(3, this.joinByte(this.hdDrv, this.wpDrv));
      view.setUint8(4, (_a = this.ROM_LOADER.IMAGE_CHIP_ID) !== null && _a !== void 0 ? _a : 0);
      view.setUint8(5, this.minRev);
      view.setUint16(6, this.minRevFull, true);
      view.setUint16(8, this.maxRevFull, true);
      for (let i = 9; i < 15; i++) {
        view.setUint8(i, 0);
      }
      view.setUint8(15, this.appendDigest ? 1 : 0);
      output.set(new Uint8Array(headerBuffer), offset);
    }
    splitByte(n) {
      return [n & 15, n >> 4 & 15];
    }
    joinByte(ln, hn) {
      return ln & 15 | (hn & 15) << 4;
    }
    getAlignmentDataNeeded(segment, currentOffset) {
      const alignPast = segment.addr % this.IROM_ALIGN - this.SEG_HEADER_LEN;
      let padLen = this.IROM_ALIGN - currentOffset % this.IROM_ALIGN + alignPast;
      if (padLen === 0 || padLen === this.IROM_ALIGN) {
        return 0;
      }
      padLen -= this.SEG_HEADER_LEN;
      if (padLen < 0) {
        padLen += this.IROM_ALIGN;
      }
      return padLen;
    }
  };

  // node_modules/esptool-js/lib/image/esp8266.js
  init_esp8266();
  var ESP8266ROMFirmwareImage = class extends BaseFirmwareImage {
    constructor(rom, loadFile = null) {
      super(rom);
      this.version = 1;
      this.ROM_LOADER = rom;
      this.flashMode = 0;
      this.flashSizeFreq = 0;
      if (loadFile !== null) {
        this.loadFromFile(loadFile);
      }
    }
    loadFromFile(file) {
      const binaryData = file instanceof Uint8Array ? file : bstrToUi8(file);
      let offset = 0;
      const segments = this.loadCommonHeader(binaryData, offset, ESP_IMAGE_MAGIC);
      offset += 8;
      for (let i = 0; i < segments; i++) {
        const segment = this.loadSegment(binaryData, offset);
        offset += 8 + segment.data.length;
      }
      this.checksum = this.readChecksum(binaryData, offset);
      this.verify();
    }
    defaultOutputName(inputFile) {
      return inputFile + "-";
    }
  };
  var ESP8266V2FirmwareImage = class _ESP8266V2FirmwareImage extends BaseFirmwareImage {
    constructor(rom, loadFile = null) {
      super(rom);
      this.version = 2;
      this.ROM_LOADER = rom;
      this.flashMode = 0;
      this.flashSizeFreq = 0;
      if (loadFile !== null) {
        this.loadFromFile(loadFile);
      }
    }
    async loadFromFile(fileStr) {
      const binaryData = fileStr instanceof Uint8Array ? fileStr : bstrToUi8(fileStr);
      let offset = 0;
      const segments = this.loadCommonHeader(binaryData, offset, _ESP8266V2FirmwareImage.IMAGE_V2_MAGIC);
      offset += 8;
      if (segments !== _ESP8266V2FirmwareImage.IMAGE_V2_SEGMENT) {
        console.warn(`Warning: V2 header has unexpected "segment" count ${segments} (usually 4)`);
      }
      const firstFlashMode = this.flashMode;
      const firstFlashSizeFreq = this.flashSizeFreq;
      const firstEntrypoint = this.entrypoint;
      const iromSegment = this.loadSegment(binaryData, offset, true);
      iromSegment.addr = 0;
      iromSegment.includeInChecksum = false;
      offset += 8 + iromSegment.data.length;
      const secondSegments = this.loadCommonHeader(binaryData, offset, ESP_IMAGE_MAGIC);
      offset += 8;
      if (firstFlashMode !== this.flashMode) {
        console.warn(`WARNING: Flash mode value in first header (0x${firstFlashMode.toString(16)}) disagrees with second (0x${this.flashMode.toString(16)}). Using second value.`);
      }
      if (firstFlashSizeFreq !== this.flashSizeFreq) {
        console.warn(`WARNING: Flash size/freq value in first header (0x${firstFlashSizeFreq.toString(16)}) disagrees with second (0x${this.flashSizeFreq.toString(16)}). Using second value.`);
      }
      if (firstEntrypoint !== this.entrypoint) {
        console.warn(`WARNING: Entrypoint address in first header (0x${firstEntrypoint.toString(16)}) disagrees with second header (0x${this.entrypoint.toString(16)}). Using second value.`);
      }
      for (let i = 0; i < secondSegments; i++) {
        const segment = this.loadSegment(binaryData, offset);
        offset += 8 + segment.data.length;
      }
      this.checksum = this.readChecksum(binaryData, offset);
      this.verify();
    }
    defaultOutputName(inputFile) {
      const iromSegment = this.getIromSegment();
      let iromOffs = 0;
      if (iromSegment !== null) {
        iromOffs = iromSegment.addr - ESP8266ROM.IROM_MAP_START;
      }
      const baseName = inputFile.replace(/\.[^/.]+$/, "");
      const FLASH_SECTOR_SIZE = 4096;
      const alignedOffset = iromOffs & ~(FLASH_SECTOR_SIZE - 1);
      return `${baseName}-0x${alignedOffset.toString(16).padStart(5, "0")}.bin`;
    }
  };
  ESP8266V2FirmwareImage.IMAGE_V2_MAGIC = 234;
  ESP8266V2FirmwareImage.IMAGE_V2_SEGMENT = 4;

  // node_modules/esptool-js/lib/image/others.js
  var ESP32S2FirmwareImage = class extends ESP32FirmwareImage {
    constructor(rom, loadFile = null, appendDigest = true, ramOnlyHeader = false) {
      super(rom, loadFile, appendDigest, ramOnlyHeader);
      this.ROM_LOADER = rom;
    }
  };
  var ESP32S3FirmwareImage = class extends ESP32FirmwareImage {
    constructor(rom, loadFile = null, appendDigest = true, ramOnlyHeader = false) {
      super(rom, loadFile, appendDigest, ramOnlyHeader);
      this.ROM_LOADER = rom;
    }
  };
  var ESP32C3FirmwareImage = class extends ESP32FirmwareImage {
    constructor(rom, loadFile = null, appendDigest = true, ramOnlyHeader = false) {
      super(rom, loadFile, appendDigest, ramOnlyHeader);
      this.ROM_LOADER = rom;
    }
  };
  var ESP32C2FirmwareImage = class extends ESP32FirmwareImage {
    constructor(rom, loadFile = null, appendDigest = true, ramOnlyHeader = false) {
      super(rom, loadFile, appendDigest, ramOnlyHeader);
      this.MMU_PAGE_SIZE_CONF = [16384, 32768, 65536];
      this.ROM_LOADER = rom;
    }
  };
  var ESP32C6FirmwareImage = class extends ESP32FirmwareImage {
    constructor(rom, loadFile = null, appendDigest = true, ramOnlyHeader = false) {
      super(rom, loadFile, appendDigest, ramOnlyHeader);
      this.MMU_PAGE_SIZE_CONF = [8192, 16384, 32768, 65536];
      this.ROM_LOADER = rom;
    }
  };
  var ESP32C61FirmwareImage = class extends ESP32C6FirmwareImage {
    constructor(rom, loadFile = null, appendDigest = true, ramOnlyHeader = false) {
      super(rom, loadFile, appendDigest, ramOnlyHeader);
      this.ROM_LOADER = rom;
    }
  };
  var ESP32C5FirmwareImage = class extends ESP32FirmwareImage {
    constructor(rom, loadFile = null, appendDigest = true, ramOnlyHeader = false) {
      super(rom, loadFile, appendDigest, ramOnlyHeader);
      this.ROM_LOADER = rom;
    }
  };
  var ESP32P4FirmwareImage = class extends ESP32FirmwareImage {
    constructor(rom, loadFile = null, appendDigest = true, ramOnlyHeader = false) {
      super(rom, loadFile, appendDigest, ramOnlyHeader);
      this.ROM_LOADER = rom;
    }
  };
  var ESP32H2FirmwareImage = class extends ESP32C6FirmwareImage {
    constructor(rom, loadFile = null, appendDigest = true, ramOnlyHeader = false) {
      super(rom, loadFile, appendDigest, ramOnlyHeader);
      this.ROM_LOADER = rom;
    }
  };
  var ESP32H21FirmwareImage = class extends ESP32C6FirmwareImage {
    constructor(rom, loadFile = null, appendDigest = true, ramOnlyHeader = false) {
      super(rom, loadFile, appendDigest, ramOnlyHeader);
      this.ROM_LOADER = rom;
    }
  };
  var ESP32H4FirmwareImage = class extends ESP32FirmwareImage {
    constructor(rom, loadFile = null, appendDigest = true, ramOnlyHeader = false) {
      super(rom, loadFile, appendDigest, ramOnlyHeader);
      this.MMU_PAGE_SIZE_CONF = [8192, 16384, 32768, 65536];
      this.ROM_LOADER = rom;
    }
  };
  var ESP32S31FirmwareImage = class extends ESP32C5FirmwareImage {
    constructor(rom, loadFile = null, appendDigest = true, ramOnlyHeader = false) {
      super(rom, loadFile, appendDigest, ramOnlyHeader);
      this.MMU_PAGE_SIZE_CONF = [32768, 65536, 131072, 262144];
      this.ROM_LOADER = rom;
    }
  };
  var ESP32E22FirmwareImage = class extends ESP32FirmwareImage {
    constructor(rom, loadFile = null, appendDigest = true, ramOnlyHeader = false) {
      super(rom, loadFile, appendDigest, ramOnlyHeader);
      this.ROM_LOADER = rom;
    }
  };

  // node_modules/esptool-js/lib/image/index.js
  async function loadFirmwareImage(rom, imageData) {
    const binaryData = imageData instanceof Uint8Array ? imageData : bstrToUi8(imageData);
    const chipName = rom.CHIP_NAME.toLowerCase().replace(/[-()]/g, "");
    let firmwareImageClass;
    if (chipName !== "esp8266") {
      switch (chipName) {
        case "esp32":
          firmwareImageClass = ESP32FirmwareImage;
          break;
        case "esp32s2":
          firmwareImageClass = ESP32S2FirmwareImage;
          break;
        case "esp32s3":
          firmwareImageClass = ESP32S3FirmwareImage;
          break;
        case "esp32s31":
          firmwareImageClass = ESP32S31FirmwareImage;
          break;
        case "esp32c3":
          firmwareImageClass = ESP32C3FirmwareImage;
          break;
        case "esp32c2":
          firmwareImageClass = ESP32C2FirmwareImage;
          break;
        case "esp32c6":
          firmwareImageClass = ESP32C6FirmwareImage;
          break;
        case "esp32c61":
          firmwareImageClass = ESP32C61FirmwareImage;
          break;
        case "esp32c5":
          firmwareImageClass = ESP32C5FirmwareImage;
          break;
        case "esp32e22":
          firmwareImageClass = ESP32E22FirmwareImage;
          break;
        case "esp32h2":
          firmwareImageClass = ESP32H2FirmwareImage;
          break;
        case "esp32h21":
          firmwareImageClass = ESP32H21FirmwareImage;
          break;
        case "esp32h4":
          firmwareImageClass = ESP32H4FirmwareImage;
          break;
        case "esp32p4":
          firmwareImageClass = ESP32P4FirmwareImage;
          break;
        default:
          throw new ESPError(`Unsupported chip name: ${chipName}`);
      }
    } else {
      const magic = binaryData[0];
      if (magic === ESP_IMAGE_MAGIC) {
        firmwareImageClass = ESP8266ROMFirmwareImage;
      } else if (magic === ESP8266V2FirmwareImage.IMAGE_V2_MAGIC) {
        firmwareImageClass = ESP8266V2FirmwareImage;
      } else {
        throw new ESPError(`Invalid image magic number: ${magic}`);
      }
    }
    const image = new firmwareImageClass(rom);
    const imageWithLoad = image;
    if (typeof imageWithLoad.loadFromFile === "function") {
      const loadResult = imageWithLoad.loadFromFile(binaryData);
      if (loadResult instanceof Promise) {
        await loadResult;
      }
    }
    return image;
  }

  // node_modules/esptool-js/lib/targets/index.js
  init_esp32();
  init_esp32c2();
  init_esp32c3();
  init_esp32c5();
  init_esp32c6();
  init_esp32c61();

  // node_modules/esptool-js/lib/targets/esp32e22.js
  init_esp32();
  var ESP32E22ROM = class extends ESP32ROM {
    constructor() {
      super(...arguments);
      this.CHIP_NAME = "ESP32-E22";
      this.IMAGE_CHIP_ID = 31;
      this.USES_MAGIC_VALUE = false;
      this.IROM_MAP_START = 1006632960;
      this.IROM_MAP_END = 1073741824;
      this.DROM_MAP_START = 1006632960;
      this.DROM_MAP_END = 1073741824;
      this.BOOTLOADER_FLASH_OFFSET = 0;
      this.UART_DATE_REG_ADDR = 3272613888 + 140;
      this.UART_CLKDIV_REG = 3272613888 + 20;
      this.EFUSE_BASE = 3288367104;
      this.EFUSE_BLOCK1_ADDR = this.EFUSE_BASE + 68;
      this.MAC_EFUSE_REG = this.EFUSE_BASE + 68;
      this.SPI_REG_BASE = 3271569408;
      this.SPI_USR_OFFS = 24;
      this.SPI_USR1_OFFS = 28;
      this.SPI_USR2_OFFS = 32;
      this.SPI_MOSI_DLEN_OFFS = 36;
      this.SPI_MISO_DLEN_OFFS = 40;
      this.SPI_W0_OFFS = 88;
      this.SPI_ADDR_REG_MSB = false;
      this.EFUSE_RD_REG_BASE = this.EFUSE_BASE + 48;
      this.EFUSE_PURPOSE_KEY0_REG = this.EFUSE_BASE + 52;
      this.EFUSE_PURPOSE_KEY0_SHIFT = 24;
      this.EFUSE_PURPOSE_KEY1_REG = this.EFUSE_BASE + 52;
      this.EFUSE_PURPOSE_KEY1_SHIFT = 28;
      this.EFUSE_PURPOSE_KEY2_REG = this.EFUSE_BASE + 56;
      this.EFUSE_PURPOSE_KEY2_SHIFT = 0;
      this.EFUSE_PURPOSE_KEY3_REG = this.EFUSE_BASE + 56;
      this.EFUSE_PURPOSE_KEY3_SHIFT = 4;
      this.EFUSE_PURPOSE_KEY4_REG = this.EFUSE_BASE + 56;
      this.EFUSE_PURPOSE_KEY4_SHIFT = 8;
      this.EFUSE_PURPOSE_KEY5_REG = this.EFUSE_BASE + 56;
      this.EFUSE_PURPOSE_KEY5_SHIFT = 12;
      this.EFUSE_SECURE_BOOT_EN_REG = this.EFUSE_BASE + 56;
      this.EFUSE_SECURE_BOOT_EN_MASK = 1 << 20;
      this.PURPOSE_VAL_XTS_AES256_KEY_1 = 2;
      this.PURPOSE_VAL_XTS_AES256_KEY_2 = 3;
      this.PURPOSE_VAL_XTS_AES128_KEY = 4;
      this.FLASH_ENCRYPTED_WRITE_ALIGN = 16;
      this.USB_RAM_BLOCK = 2048;
      this.USB_OTG_SUPPORTED = true;
      this.MEMORY_MAP = [
        [0, 65536, "PADDING"],
        [1006632960, 1073741824, "DROM"],
        [822083584, 824180736, "DRAM"],
        [822083584, 824180736, "BYTE_ACCESSIBLE"],
        [805306368, 806486016, "DROM_MASK"],
        [805306368, 806486016, "IROM_MASK"],
        [1006632960, 1073741824, "IROM"],
        [821952512, 824180736, "IRAM"],
        [3221225472, 3221258240, "RTC_IRAM"],
        [3221225472, 3221258240, "RTC_DRAM"]
      ];
      this.EFUSE_MAX_KEY = 5;
      this.KEY_PURPOSES = {
        0: "USER/EMPTY",
        1: "ECDSA_KEY",
        2: "XTS_AES_256_KEY_1",
        3: "XTS_AES_256_KEY_2",
        4: "XTS_AES_128_KEY",
        5: "HMAC_DOWN_ALL",
        6: "HMAC_DOWN_JTAG",
        7: "HMAC_DOWN_DIGITAL_SIGNATURE",
        8: "HMAC_UP",
        9: "SECURE_BOOT_DIGEST0",
        10: "SECURE_BOOT_DIGEST1",
        11: "SECURE_BOOT_DIGEST2",
        12: "KM_INIT_KEY"
      };
    }
    async getPkgVersion(loader) {
      return 0;
    }
    async getMinorChipVersion(loader) {
      return 0;
    }
    async getMajorChipVersion(loader) {
      return 0;
    }
    async getChipRevision(loader) {
      const major = await this.getMajorChipVersion(loader);
      const minor = await this.getMinorChipVersion(loader);
      return major * 100 + minor;
    }
    async getChipDescription(loader) {
      const pkgVer = await this.getPkgVersion(loader);
      const desc = pkgVer === 0 ? "ESP32-E22" : "unknown ESP32-E22";
      const majorRev = await this.getMajorChipVersion(loader);
      const minorRev = await this.getMinorChipVersion(loader);
      return `${desc} (revision v${majorRev}.${minorRev})`;
    }
    async getChipFeatures(loader) {
      return ["Wi-Fi 6E (tri-band, 2x2 MU-MIMO)", "BT 5.4 (LE) + Classic", "Dual Core", "500MHz"];
    }
    async readMac(loader) {
      let mac0 = await loader.readReg(this.MAC_EFUSE_REG);
      mac0 = mac0 >>> 0;
      let mac1 = await loader.readReg(this.MAC_EFUSE_REG + 4);
      mac1 = mac1 >>> 0 & 65535;
      const mac = new Uint8Array(6);
      mac[0] = mac1 >> 8 & 255;
      mac[1] = mac1 & 255;
      mac[2] = mac0 >> 24 & 255;
      mac[3] = mac0 >> 16 & 255;
      mac[4] = mac0 >> 8 & 255;
      mac[5] = mac0 & 255;
      return this._d2h(mac[0]) + ":" + this._d2h(mac[1]) + ":" + this._d2h(mac[2]) + ":" + this._d2h(mac[3]) + ":" + this._d2h(mac[4]) + ":" + this._d2h(mac[5]);
    }
    async getKeyBlockPurpose(loader, keyBlock) {
      if (keyBlock < 0 || keyBlock > this.EFUSE_MAX_KEY) {
        throw new Error(`Valid key block numbers must be in range 0-${this.EFUSE_MAX_KEY}`);
      }
      const regShiftDictionary = [
        [this.EFUSE_PURPOSE_KEY0_REG, this.EFUSE_PURPOSE_KEY0_SHIFT],
        [this.EFUSE_PURPOSE_KEY1_REG, this.EFUSE_PURPOSE_KEY1_SHIFT],
        [this.EFUSE_PURPOSE_KEY2_REG, this.EFUSE_PURPOSE_KEY2_SHIFT],
        [this.EFUSE_PURPOSE_KEY3_REG, this.EFUSE_PURPOSE_KEY3_SHIFT],
        [this.EFUSE_PURPOSE_KEY4_REG, this.EFUSE_PURPOSE_KEY4_SHIFT],
        [this.EFUSE_PURPOSE_KEY5_REG, this.EFUSE_PURPOSE_KEY5_SHIFT]
      ];
      const [reg, shift] = regShiftDictionary[keyBlock];
      const registerValue = await loader.readReg(reg);
      return registerValue >> shift & 15;
    }
    checkSpiConnection(loader, spiConnection) {
      if (!spiConnection.every((pin) => pin >= 0 && pin <= 52)) {
        throw new Error("SPI Pin numbers must be in the range 0-52.");
      }
      if (spiConnection.some((pin) => pin === 18 || pin === 19)) {
        loader.info("GPIO pins 18 and 19 are used by USB-OTG, consider using other pins for SPI flash connection.");
      }
    }
    async postConnect(loader) {
      if (await loader.usesUsbOtg()) {
        loader.ESP_RAM_BLOCK = this.USB_RAM_BLOCK;
      }
    }
  };

  // node_modules/esptool-js/lib/targets/index.js
  init_esp32h2();

  // node_modules/esptool-js/lib/targets/esp32h21.js
  init_esp32h2();
  var ESP32H21ROM = class extends ESP32H2ROM {
    constructor() {
      super(...arguments);
      this.CHIP_NAME = "ESP32-H21";
      this.IMAGE_CHIP_ID = 25;
      this.USES_MAGIC_VALUE = false;
      this.UF2_FAMILY_ID = 3067936943;
      this.IROM_MAP_START = 1107296256;
      this.IROM_MAP_END = 1124073472;
      this.DROM_MAP_START = 1107296256;
      this.DROM_MAP_END = 1124073472;
      this.UART_DATE_REG_ADDR = 1610612736 + 140;
      this.FLASH_FREQUENCY = {
        "48m": 15,
        "24m": 0
      };
      this.MEMORY_MAP = [
        [0, 65536, "PADDING"],
        [1107296256, 1124073472, "DROM"],
        [1082130432, 1082458112, "DRAM"],
        [1082130432, 1082458112, "BYTE_ACCESSIBLE"],
        [1073741824, 1073872896, "DROM_MASK"],
        [1073741824, 1073872896, "IROM_MASK"],
        [1107296256, 1124073472, "IROM"],
        [1082130432, 1082458112, "IRAM"],
        [1342177280, 1342181376, "RTC_IRAM"],
        [1342177280, 1342181376, "RTC_DRAM"],
        [1082130432, 1082458112, "MEM_INTERNAL"]
      ];
      this.DR_REG_LP_WDT_BASE = 1611340800;
      this.RTC_CNTL_WDTCONFIG0_REG = this.DR_REG_LP_WDT_BASE + 0;
      this.RTC_CNTL_WDTWPROTECT_REG = this.DR_REG_LP_WDT_BASE + 28;
      this.RTC_CNTL_SWD_CONF_REG = this.DR_REG_LP_WDT_BASE + 32;
      this.RTC_CNTL_SWD_AUTO_FEED_EN = 1 << 18;
      this.RTC_CNTL_SWD_WPROTECT_REG = this.DR_REG_LP_WDT_BASE + 36;
      this.RTC_CNTL_SWD_WKEY = 1356348065;
      this.EFUSE_BASE = 1611350016;
      this.EFUSE_BLOCK1_ADDR = this.EFUSE_BASE + 68;
      this.MAC_EFUSE_REG = this.EFUSE_BASE + 68;
      this.EFUSE_RD_REG_BASE = this.EFUSE_BASE + 48;
      this.EFUSE_PURPOSE_KEY0_REG = this.EFUSE_BASE + 52;
      this.EFUSE_PURPOSE_KEY0_SHIFT = 24;
      this.EFUSE_PURPOSE_KEY1_REG = this.EFUSE_BASE + 52;
      this.EFUSE_PURPOSE_KEY1_SHIFT = 28;
      this.EFUSE_PURPOSE_KEY2_REG = this.EFUSE_BASE + 56;
      this.EFUSE_PURPOSE_KEY2_SHIFT = 0;
      this.EFUSE_PURPOSE_KEY3_REG = this.EFUSE_BASE + 56;
      this.EFUSE_PURPOSE_KEY3_SHIFT = 4;
      this.EFUSE_PURPOSE_KEY4_REG = this.EFUSE_BASE + 56;
      this.EFUSE_PURPOSE_KEY4_SHIFT = 8;
      this.EFUSE_PURPOSE_KEY5_REG = this.EFUSE_BASE + 56;
      this.EFUSE_PURPOSE_KEY5_SHIFT = 12;
      this.EFUSE_DIS_DOWNLOAD_MANUAL_ENCRYPT_REG = this.EFUSE_RD_REG_BASE;
      this.EFUSE_DIS_DOWNLOAD_MANUAL_ENCRYPT = 1 << 20;
      this.EFUSE_SPI_BOOT_CRYPT_CNT_REG = this.EFUSE_BASE + 52;
      this.EFUSE_SPI_BOOT_CRYPT_CNT_MASK = 7 << 18;
      this.EFUSE_SECURE_BOOT_EN_REG = this.EFUSE_BASE + 56;
      this.EFUSE_SECURE_BOOT_EN_MASK = 1 << 20;
      this.KEY_PURPOSES = {
        0: "USER/EMPTY",
        1: "ECDSA_KEY",
        2: "RESERVED",
        4: "XTS_AES_128_KEY",
        5: "HMAC_DOWN_ALL",
        6: "HMAC_DOWN_JTAG",
        7: "HMAC_DOWN_DIGITAL_SIGNATURE",
        8: "HMAC_UP",
        9: "SECURE_BOOT_DIGEST0",
        10: "SECURE_BOOT_DIGEST1",
        11: "SECURE_BOOT_DIGEST2"
      };
    }
    async getPkgVersion(loader) {
      const numWord = 5;
      return await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * numWord) >> 11 & 7;
    }
    async getMinorChipVersion(loader) {
      const numWord = 5;
      return await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * numWord) >> 4 & 15;
    }
    async getMajorChipVersion(loader) {
      const numWord = 5;
      return await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * numWord) >> 8 & 3;
    }
    async getChipRevision(loader) {
      const major = await this.getMajorChipVersion(loader);
      const minor = await this.getMinorChipVersion(loader);
      return major * 100 + minor;
    }
    async getChipDescription(loader) {
      const pkgVer = await this.getPkgVersion(loader);
      const desc = pkgVer === 0 ? "ESP32-H21" : "Unknown ESP32-H21";
      const majorRev = await this.getMajorChipVersion(loader);
      const minorRev = await this.getMinorChipVersion(loader);
      return `${desc} (revision v${majorRev}.${minorRev})`;
    }
    async getChipFeatures(loader) {
      return ["BT 5 (LE)", "IEEE802.15.4", "Single Core", "96MHz"];
    }
    async getCrystalFreq(loader) {
      return 32;
    }
    checkSpiConnection(loader, spiConnection) {
      if (!spiConnection.every((pin) => pin >= 0 && pin <= 27)) {
        throw new Error("SPI Pin numbers must be in the range 0-27.");
      }
      if (spiConnection.some((pin) => pin === 26 || pin === 27)) {
        loader.info("GPIO pins 26 and 27 are used by USB-Serial/JTAG, consider using other pins for SPI flash connection.");
      }
    }
  };

  // node_modules/esptool-js/lib/targets/esp32h4.js
  init_esp32c3();
  var ESP32H4ROM = class extends ESP32C3ROM {
    constructor() {
      super(...arguments);
      this.CHIP_NAME = "ESP32-H4";
      this.IMAGE_CHIP_ID = 28;
      this.USES_MAGIC_VALUE = false;
      this.IROM_MAP_START = 1107296256;
      this.IROM_MAP_END = 1140850688;
      this.DROM_MAP_START = 1107296256;
      this.DROM_MAP_END = 1140850688;
      this.BOOTLOADER_FLASH_OFFSET = 8192;
      this.SPI_REG_BASE = 1611239424;
      this.SPI_USR_OFFS = 24;
      this.SPI_USR1_OFFS = 28;
      this.SPI_USR2_OFFS = 32;
      this.SPI_MOSI_DLEN_OFFS = 36;
      this.SPI_MISO_DLEN_OFFS = 40;
      this.SPI_W0_OFFS = 88;
      this.UART_DATE_REG_ADDR = 1610686464 + 140;
      this.EFUSE_BASE = 1611339776;
      this.EFUSE_BLOCK1_ADDR = this.EFUSE_BASE + 68;
      this.MAC_EFUSE_REG = this.EFUSE_BASE + 68;
      this.EFUSE_RD_REG_BASE = this.EFUSE_BASE + 48;
      this.EFUSE_PURPOSE_KEY0_REG = this.EFUSE_BASE + 52;
      this.EFUSE_PURPOSE_KEY0_SHIFT = 0;
      this.EFUSE_PURPOSE_KEY1_REG = this.EFUSE_BASE + 52;
      this.EFUSE_PURPOSE_KEY1_SHIFT = 5;
      this.EFUSE_PURPOSE_KEY2_REG = this.EFUSE_BASE + 52;
      this.EFUSE_PURPOSE_KEY2_SHIFT = 10;
      this.EFUSE_PURPOSE_KEY3_REG = this.EFUSE_BASE + 52;
      this.EFUSE_PURPOSE_KEY3_SHIFT = 15;
      this.EFUSE_PURPOSE_KEY4_REG = this.EFUSE_BASE + 52;
      this.EFUSE_PURPOSE_KEY4_SHIFT = 20;
      this.EFUSE_PURPOSE_KEY5_REG = this.EFUSE_BASE + 52;
      this.EFUSE_PURPOSE_KEY5_SHIFT = 25;
      this.EFUSE_DIS_DOWNLOAD_MANUAL_ENCRYPT_REG = this.EFUSE_RD_REG_BASE;
      this.EFUSE_DIS_DOWNLOAD_MANUAL_ENCRYPT = 1 << 14;
      this.EFUSE_SPI_BOOT_CRYPT_CNT_REG = this.EFUSE_BASE + 48;
      this.EFUSE_SPI_BOOT_CRYPT_CNT_MASK = 7 << 23;
      this.EFUSE_SECURE_BOOT_EN_REG = this.EFUSE_BASE + 56;
      this.EFUSE_SECURE_BOOT_EN_MASK = 1 << 5;
      this.EFUSE_FORCE_USE_KEY_MANAGER_KEY_REG = this.EFUSE_BASE + 56;
      this.EFUSE_FORCE_USE_KEY_MANAGER_KEY_SHIFT = 19;
      this.FORCE_USE_KEY_MANAGER_VAL_XTS_AES_KEY = 2;
      this.PURPOSE_VAL_XTS_AES256_KEY_1 = 2;
      this.PURPOSE_VAL_XTS_AES256_KEY_2 = 3;
      this.PURPOSE_VAL_XTS_AES128_KEY = 4;
      this.FLASH_ENCRYPTED_WRITE_ALIGN = 16;
      this.FLASH_FREQUENCY = {
        // Second-stage bootloader uses a 64 MHz source: 0xF is 64 MHz, 0x0 is 32 MHz.
        // Names stay 48m/24m because ESP-IDF remaps 64M/32M onto those labels.
        "48m": 15,
        "24m": 0
      };
      this.MEMORY_MAP = [
        [0, 65536, "PADDING"],
        [1107296256, 1140850688, "DROM"],
        [1082195968, 1082523648, "DRAM"],
        [1082195968, 1082523648, "BYTE_ACCESSIBLE"],
        [1073741824, 1073872896, "DROM_MASK"],
        [1073741824, 1073872896, "IROM_MASK"],
        [1107296256, 1140850688, "IROM"],
        [1082195968, 1082523648, "IRAM"],
        [1082195968, 1082523648, "MEM_INTERNAL"]
      ];
      this.UF2_FAMILY_ID = 2651564682;
      this.EFUSE_MAX_KEY = 5;
      this.KEY_PURPOSES = {
        0: "USER/EMPTY",
        1: "ECDSA_KEY",
        2: "XTS_AES_256_KEY_FLASH_1",
        3: "XTS_AES_256_KEY_FLASH_2",
        4: "XTS_AES_128_KEY",
        5: "HMAC_DOWN_ALL",
        6: "HMAC_DOWN_JTAG",
        7: "HMAC_DOWN_DIGITAL_SIGNATURE",
        8: "HMAC_UP",
        9: "SECURE_BOOT_DIGEST0",
        10: "SECURE_BOOT_DIGEST1",
        11: "SECURE_BOOT_DIGEST2",
        12: "KM_INIT_KEY",
        13: "XTS_AES_256_KEY_PSRAM_1",
        14: "XTS_AES_256_KEY_PSRAM_2",
        15: "XTS_AES_128_KEY_PSRAM",
        16: "ECDSA_KEY_P192",
        17: "ECDSA_KEY_P384_L",
        18: "ECDSA_KEY_P384_H"
      };
    }
    async getPkgVersion(loader) {
      const numWord = 4;
      return await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * numWord) >> 12 & 7;
    }
    async getMinorChipVersion(loader) {
      const numWord = 3;
      return await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * numWord) >> 18 & 15;
    }
    async getMajorChipVersion(loader) {
      const numWord = 3;
      return await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * numWord) >> 22 & 3;
    }
    async getChipRevision(loader) {
      const major = await this.getMajorChipVersion(loader);
      const minor = await this.getMinorChipVersion(loader);
      return major * 100 + minor;
    }
    async getChipDescription(loader) {
      const pkgVer = await this.getPkgVersion(loader);
      const desc = pkgVer === 0 ? "ESP32-H4 (QFN40)" : "Unknown ESP32-H4";
      const majorRev = await this.getMajorChipVersion(loader);
      const minorRev = await this.getMinorChipVersion(loader);
      return `${desc} (revision v${majorRev}.${minorRev})`;
    }
    async getChipFeatures(loader) {
      return ["BT 5 (LE)", "IEEE802.15.4", "Dual Core", "96MHz"];
    }
    async getCrystalFreq(loader) {
      return 32;
    }
    async getKeyBlockPurpose(loader, keyBlock) {
      if (keyBlock < 0 || keyBlock > this.EFUSE_MAX_KEY) {
        throw new Error(`Valid key block numbers must be in range 0-${this.EFUSE_MAX_KEY}`);
      }
      const regShiftDictionary = [
        [this.EFUSE_PURPOSE_KEY0_REG, this.EFUSE_PURPOSE_KEY0_SHIFT],
        [this.EFUSE_PURPOSE_KEY1_REG, this.EFUSE_PURPOSE_KEY1_SHIFT],
        [this.EFUSE_PURPOSE_KEY2_REG, this.EFUSE_PURPOSE_KEY2_SHIFT],
        [this.EFUSE_PURPOSE_KEY3_REG, this.EFUSE_PURPOSE_KEY3_SHIFT],
        [this.EFUSE_PURPOSE_KEY4_REG, this.EFUSE_PURPOSE_KEY4_SHIFT],
        [this.EFUSE_PURPOSE_KEY5_REG, this.EFUSE_PURPOSE_KEY5_SHIFT]
      ];
      const [reg, shift] = regShiftDictionary[keyBlock];
      const registerValue = await loader.readReg(reg);
      return registerValue >> shift & 31;
    }
    checkSpiConnection(loader, spiConnection) {
      if (!spiConnection.every((pin) => pin >= 0 && pin <= 39)) {
        throw new Error("SPI Pin numbers must be in the range 0-39.");
      }
      if (spiConnection.some((pin) => pin === 13 || pin === 14)) {
        loader.info("GPIO pins 13 and 14 are used by USB-Serial/JTAG, consider using other pins for SPI flash connection.");
      }
    }
  };

  // node_modules/esptool-js/lib/targets/index.js
  init_esp32p4();
  init_esp32s2();
  init_esp32s3();

  // node_modules/esptool-js/lib/targets/esp32s31.js
  init_esp32c5();
  var ESP32S31ROM = class extends ESP32C5ROM {
    constructor() {
      super(...arguments);
      this.CHIP_NAME = "ESP32-S31";
      this.IMAGE_CHIP_ID = 32;
      this.USES_MAGIC_VALUE = false;
      this.IROM_MAP_START = 1073741824;
      this.IROM_MAP_END = 1409286144;
      this.DROM_MAP_START = 1073741824;
      this.DROM_MAP_END = 1409286144;
      this.BOOTLOADER_FLASH_OFFSET = 8192;
      this.UART_DATE_REG_ADDR = 540581888 + 140;
      this.UART_CLKDIV_REG = 540581888 + 20;
      this.EFUSE_BASE = 544296960;
      this.EFUSE_BLOCK1_ADDR = this.EFUSE_BASE + 80;
      this.MAC_EFUSE_REG = this.EFUSE_BASE + 80;
      this.SPI_REG_BASE = 542117888;
      this.SPI_USR_OFFS = 24;
      this.SPI_USR1_OFFS = 28;
      this.SPI_USR2_OFFS = 32;
      this.SPI_MOSI_DLEN_OFFS = 36;
      this.SPI_MISO_DLEN_OFFS = 40;
      this.SPI_W0_OFFS = 88;
      this.SPI_ADDR_REG_MSB = false;
      this.DR_REG_LP_WDT_BASE = 545263616;
      this.RTC_CNTL_WDTCONFIG0_REG = this.DR_REG_LP_WDT_BASE + 0;
      this.RTC_CNTL_WDTCONFIG1_REG = this.DR_REG_LP_WDT_BASE + 4;
      this.RTC_CNTL_WDTWPROTECT_REG = this.DR_REG_LP_WDT_BASE + 24;
      this.RTC_CNTL_WDT_WKEY = 1356348065;
      this.RTC_CNTL_SWD_WPROTECT_REG = this.DR_REG_LP_WDT_BASE + 32;
      this.RTC_CNTL_SWD_CONF_REG = this.DR_REG_LP_WDT_BASE + 28;
      this.RTC_CNTL_SWD_AUTO_FEED_EN = 1 << 18;
      this.RTC_CNTL_SWD_WKEY = 1356348065;
      this.EFUSE_RD_REG_BASE = this.EFUSE_BASE + 48;
      this.EFUSE_PURPOSE_KEY0_REG = this.EFUSE_BASE + 56;
      this.EFUSE_PURPOSE_KEY0_SHIFT = 0;
      this.EFUSE_PURPOSE_KEY1_REG = this.EFUSE_BASE + 56;
      this.EFUSE_PURPOSE_KEY1_SHIFT = 5;
      this.EFUSE_PURPOSE_KEY2_REG = this.EFUSE_BASE + 56;
      this.EFUSE_PURPOSE_KEY2_SHIFT = 10;
      this.EFUSE_PURPOSE_KEY3_REG = this.EFUSE_BASE + 56;
      this.EFUSE_PURPOSE_KEY3_SHIFT = 15;
      this.EFUSE_PURPOSE_KEY4_REG = this.EFUSE_BASE + 56;
      this.EFUSE_PURPOSE_KEY4_SHIFT = 20;
      this.EFUSE_DIS_DOWNLOAD_MANUAL_ENCRYPT_REG = this.EFUSE_RD_REG_BASE;
      this.EFUSE_DIS_DOWNLOAD_MANUAL_ENCRYPT = 1 << 20;
      this.EFUSE_SPI_BOOT_CRYPT_CNT_REG = this.EFUSE_BASE + 52;
      this.EFUSE_SPI_BOOT_CRYPT_CNT_MASK = 7 << 21;
      this.EFUSE_SECURE_BOOT_EN_REG = this.EFUSE_BASE + 60;
      this.EFUSE_SECURE_BOOT_EN_MASK = 1 << 2;
      this.EFUSE_FORCE_USE_KEY_MANAGER_KEY_REG = this.EFUSE_BASE + 52;
      this.EFUSE_FORCE_USE_KEY_MANAGER_KEY_SHIFT = 12;
      this.FORCE_USE_KEY_MANAGER_VAL_XTS_AES_KEY = 2;
      this.PURPOSE_VAL_XTS_AES256_KEY_1 = 2;
      this.PURPOSE_VAL_XTS_AES256_KEY_2 = 3;
      this.PURPOSE_VAL_XTS_AES128_KEY = 4;
      this.FLASH_ENCRYPTED_WRITE_ALIGN = 16;
      this.USB_RAM_BLOCK = 2048;
      this.USB_OTG_SUPPORTED = true;
      this.MEMORY_MAP = [
        [0, 65536, "PADDING"],
        [1073741824, 1409286144, "DROM"],
        [788529152, 789053440, "DRAM"],
        [788529152, 789053440, "BYTE_ACCESSIBLE"],
        [796917760, 797245440, "DROM_MASK"],
        [796917760, 797245440, "IROM_MASK"],
        [1073741824, 1409286144, "IROM"],
        [788529152, 789053440, "IRAM"],
        [771751936, 771784704, "RTC_IRAM"],
        [771751936, 771784704, "RTC_DRAM"]
      ];
      this.UF2_FAMILY_ID = 822212545;
      this.EFUSE_MAX_KEY = 4;
      this.KEY_PURPOSES = {
        0: "USER/EMPTY",
        1: "ECDSA_KEY",
        2: "XTS_AES_256_KEY_1",
        3: "XTS_AES_256_KEY_2",
        4: "XTS_AES_128_KEY",
        5: "HMAC_DOWN_ALL",
        6: "HMAC_DOWN_JTAG",
        7: "HMAC_DOWN_DIGITAL_SIGNATURE",
        8: "HMAC_UP",
        9: "SECURE_BOOT_DIGEST0",
        10: "SECURE_BOOT_DIGEST1",
        11: "SECURE_BOOT_DIGEST2",
        12: "KM_INIT_KEY",
        13: "XTS_AES_256_PSRAM_KEY_1",
        14: "XTS_AES_256_PSRAM_KEY_2",
        15: "XTS_AES_128_PSRAM_KEY",
        16: "ECDSA_KEY_P192",
        17: "ECDSA_KEY_P384_L",
        18: "ECDSA_KEY_P384_H",
        19: "SDC_KEY_DIGEST"
      };
    }
    async getPkgVersion(loader) {
      const numWord = 4;
      return await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * numWord) >> 6 & 3;
    }
    async getMinorChipVersion(loader) {
      const numWord = 3;
      return await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * numWord) >> 18 & 15;
    }
    async getMajorChipVersion(loader) {
      const numWord = 3;
      return await loader.readReg(this.EFUSE_BLOCK1_ADDR + 4 * numWord) >> 22 & 3;
    }
    async getChipRevision(loader) {
      const major = await this.getMajorChipVersion(loader);
      const minor = await this.getMinorChipVersion(loader);
      return major * 100 + minor;
    }
    async getChipDescription(loader) {
      const pkgVer = await this.getPkgVersion(loader);
      const desc = pkgVer === 0 ? "ESP32-S31" : "unknown ESP32-S31";
      const majorRev = await this.getMajorChipVersion(loader);
      const minorRev = await this.getMinorChipVersion(loader);
      return `${desc} (revision v${majorRev}.${minorRev})`;
    }
    async getChipFeatures(loader) {
      return ["Wi-Fi 6", "BT 5.4 (LE)", "IEEE802.15.4", "Dual Core + LP Core", "300MHz"];
    }
    async getCrystalFreq(loader) {
      return 40;
    }
    async getKeyBlockPurpose(loader, keyBlock) {
      if (keyBlock < 0 || keyBlock > this.EFUSE_MAX_KEY) {
        throw new Error(`Valid key block numbers must be in range 0-${this.EFUSE_MAX_KEY}`);
      }
      const regShiftDictionary = [
        [this.EFUSE_PURPOSE_KEY0_REG, this.EFUSE_PURPOSE_KEY0_SHIFT],
        [this.EFUSE_PURPOSE_KEY1_REG, this.EFUSE_PURPOSE_KEY1_SHIFT],
        [this.EFUSE_PURPOSE_KEY2_REG, this.EFUSE_PURPOSE_KEY2_SHIFT],
        [this.EFUSE_PURPOSE_KEY3_REG, this.EFUSE_PURPOSE_KEY3_SHIFT],
        [this.EFUSE_PURPOSE_KEY4_REG, this.EFUSE_PURPOSE_KEY4_SHIFT]
      ];
      const [reg, shift] = regShiftDictionary[keyBlock];
      const registerValue = await loader.readReg(reg);
      return registerValue >> shift & 31;
    }
    async isFlashEncryptionKeyValid(loader) {
      const purposes = [];
      for (let i = 0; i <= this.EFUSE_MAX_KEY; i++) {
        purposes.push(await this.getKeyBlockPurpose(loader, i));
      }
      if (purposes.some((p) => p === this.PURPOSE_VAL_XTS_AES128_KEY)) {
        return true;
      }
      if (purposes.some((p) => p === this.PURPOSE_VAL_XTS_AES256_KEY_1) && purposes.some((p) => p === this.PURPOSE_VAL_XTS_AES256_KEY_2)) {
        return true;
      }
      const registerValue = await loader.readReg(this.EFUSE_FORCE_USE_KEY_MANAGER_KEY_REG);
      return (registerValue >> this.EFUSE_FORCE_USE_KEY_MANAGER_KEY_SHIFT & this.FORCE_USE_KEY_MANAGER_VAL_XTS_AES_KEY) !== 0;
    }
    checkSpiConnection(loader, spiConnection) {
      if (!spiConnection.every((pin) => pin >= 0 && pin <= 60)) {
        throw new Error("SPI Pin numbers must be in the range 0-60.");
      }
      if (spiConnection.some((pin) => pin === 33 || pin === 34)) {
        loader.info("GPIO pins 33 and 34 are used by USB-Serial/JTAG, consider using other pins for SPI flash connection.");
      }
    }
    async postConnect(loader) {
      if (await loader.usesUsbOtg()) {
        loader.ESP_RAM_BLOCK = this.USB_RAM_BLOCK;
      }
      if (!loader.IS_STUB && !loader.detectedRunningStub() && !loader.secureDownloadMode) {
        await this.disableWatchdogs(loader);
      }
    }
    /**
     * USB-Serial/JTAG does not reset the RTC watchdog or super watchdog, so they
     * can reset the board during flashing. Detect the port by VID/PID, not the
     * inherited C5 UARTDEV_BUF_NO address.
     * @param {ESPLoader} loader - Loader class to communicate with chip.
     */
    async disableWatchdogs(loader) {
      if (!loader.usesUsbJtagSerial()) {
        return;
      }
      await loader.writeReg(this.RTC_CNTL_WDTWPROTECT_REG, this.RTC_CNTL_WDT_WKEY);
      await loader.writeReg(this.RTC_CNTL_WDTCONFIG0_REG, 0);
      await loader.writeReg(this.RTC_CNTL_WDTWPROTECT_REG, 0);
      await loader.writeReg(this.RTC_CNTL_SWD_WPROTECT_REG, this.RTC_CNTL_SWD_WKEY);
      const swdConfReg = await loader.readReg(this.RTC_CNTL_SWD_CONF_REG);
      await loader.writeReg(this.RTC_CNTL_SWD_CONF_REG, swdConfReg | this.RTC_CNTL_SWD_AUTO_FEED_EN);
      await loader.writeReg(this.RTC_CNTL_SWD_WPROTECT_REG, 0);
    }
    /**
     * Reset via the LP watchdog. RTS does not reset the chip in USB-OTG mode.
     * @param {ESPLoader} loader - Loader class to communicate with chip.
     */
    async watchdogReset(loader) {
      loader.info("Hard resetting with a watchdog...");
      await loader.writeReg(this.RTC_CNTL_WDTWPROTECT_REG, this.RTC_CNTL_WDT_WKEY);
      await loader.writeReg(this.RTC_CNTL_WDTCONFIG1_REG, 2e3);
      await loader.writeReg(this.RTC_CNTL_WDTCONFIG0_REG, 1 << 31 | 5 << 28 | 1 << 8 | 2);
      await loader.writeReg(this.RTC_CNTL_WDTWPROTECT_REG, 0);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    async changeBaud(loader) {
      await loader.changeBaud();
    }
  };

  // node_modules/esptool-js/lib/targets/index.js
  init_esp8266();
  var CHIP_DEFS = {
    esp8266: new ESP8266ROM(),
    esp32: new ESP32ROM(),
    esp32s2: new ESP32S2ROM(),
    esp32s3: new ESP32S3ROM(),
    esp32s31: new ESP32S31ROM(),
    esp32c3: new ESP32C3ROM(),
    esp32c2: new ESP32C2ROM(),
    esp32c6: new ESP32C6ROM(),
    esp32c61: new ESP32C61ROM(),
    esp32c5: new ESP32C5ROM(),
    esp32e22: new ESP32E22ROM(),
    esp32h2: new ESP32H2ROM(),
    esp32h21: new ESP32H21ROM(),
    esp32p4: new ESP32P4ROM(),
    esp32h4: new ESP32H4ROM()
  };
  var CHIP_LIST = Object.keys(CHIP_DEFS);
  var ROM_LIST = Object.values(CHIP_DEFS);

  // node_modules/esptool-js/lib/types/securityInfo.js
  var SECURITY_INFO_FLAG_MAP = {
    SECURE_BOOT_EN: 1 << 0,
    SECURE_BOOT_AGGRESSIVE_REVOKE: 1 << 1,
    SECURE_DOWNLOAD_ENABLE: 1 << 2,
    SECURE_BOOT_KEY_REVOKE0: 1 << 3,
    SECURE_BOOT_KEY_REVOKE1: 1 << 4,
    SECURE_BOOT_KEY_REVOKE2: 1 << 5,
    SOFT_DIS_JTAG: 1 << 6,
    HARD_DIS_JTAG: 1 << 7,
    DIS_USB: 1 << 8,
    DIS_DOWNLOAD_DCACHE: 1 << 9,
    DIS_DOWNLOAD_ICACHE: 1 << 10
  };
  function parseSecurityFlags(flagsValue) {
    const parsedFlags = {};
    for (const flagName of Object.keys(SECURITY_INFO_FLAG_MAP)) {
      parsedFlags[flagName] = (flagsValue & SECURITY_INFO_FLAG_MAP[flagName]) !== 0;
    }
    return parsedFlags;
  }

  // node_modules/esptool-js/lib/esploader.js
  var ESPRESSIF_VID = 12346;
  var USB_JTAG_SERIAL_PID = 4097;
  async function magic2Chip(magic) {
    switch (magic) {
      case 15736195: {
        const { ESP32ROM: ESP32ROM2 } = await Promise.resolve().then(() => (init_esp32(), esp32_exports));
        return new ESP32ROM2();
      }
      case 203546735:
      case 1867591791:
      case 2084675695: {
        const { ESP32C2ROM: ESP32C2ROM2 } = await Promise.resolve().then(() => (init_esp32c2(), esp32c2_exports));
        return new ESP32C2ROM2();
      }
      case 1763790959:
      case 456216687:
      case 1216438383:
      case 1130455151: {
        const { ESP32C3ROM: ESP32C3ROM2 } = await Promise.resolve().then(() => (init_esp32c3(), esp32c3_exports));
        return new ESP32C3ROM2();
      }
      case 752910447: {
        const { ESP32C6ROM: ESP32C6ROM2 } = await Promise.resolve().then(() => (init_esp32c6(), esp32c6_exports));
        return new ESP32C6ROM2();
      }
      case 606167151:
      case 871374959:
      case 1333878895: {
        const { ESP32C61ROM: ESP32C61ROM2 } = await Promise.resolve().then(() => (init_esp32c61(), esp32c61_exports));
        return new ESP32C61ROM2();
      }
      case 285294703:
      case 1675706479:
      case 1607549039:
      case 820080751: {
        const { ESP32C5ROM: ESP32C5ROM2 } = await Promise.resolve().then(() => (init_esp32c5(), esp32c5_exports));
        return new ESP32C5ROM2();
      }
      case 3619110528:
      case 2548236392: {
        const { ESP32H2ROM: ESP32H2ROM2 } = await Promise.resolve().then(() => (init_esp32h2(), esp32h2_exports));
        return new ESP32H2ROM2();
      }
      case 9: {
        const { ESP32S3ROM: ESP32S3ROM2 } = await Promise.resolve().then(() => (init_esp32s3(), esp32s3_exports));
        return new ESP32S3ROM2();
      }
      case 1990: {
        const { ESP32S2ROM: ESP32S2ROM2 } = await Promise.resolve().then(() => (init_esp32s2(), esp32s2_exports));
        return new ESP32S2ROM2();
      }
      case 4293968129: {
        const { ESP8266ROM: ESP8266ROM2 } = await Promise.resolve().then(() => (init_esp8266(), esp8266_exports));
        return new ESP8266ROM2();
      }
      case 0:
      case 182303440:
      case 117676761: {
        const { ESP32P4ROM: ESP32P4ROM2 } = await Promise.resolve().then(() => (init_esp32p4(), esp32p4_exports));
        return new ESP32P4ROM2();
      }
      default:
        return null;
    }
  }
  var ESPLoader = class {
    /**
     * Create a new ESPLoader to perform serial communication
     * such as read/write flash memory and registers using a LoaderOptions object.
     * @param {LoaderOptions} options - LoaderOptions object argument for ESPLoader.
     * ```
     * const myLoader = new ESPLoader({ transport: Transport, baudrate: number, terminal?: IEspLoaderTerminal });
     * ```
     */
    constructor(options) {
      var _a, _b, _c, _d, _e, _f, _g, _h;
      this.ESP_RAM_BLOCK = 6144;
      this.ESP_FLASH_BEGIN = 2;
      this.ESP_FLASH_DATA = 3;
      this.ESP_FLASH_END = 4;
      this.ESP_MEM_BEGIN = 5;
      this.ESP_MEM_END = 6;
      this.ESP_MEM_DATA = 7;
      this.ESP_WRITE_REG = 9;
      this.ESP_READ_REG = 10;
      this.ESP_SPI_ATTACH = 13;
      this.ESP_CHANGE_BAUDRATE = 15;
      this.ESP_FLASH_DEFL_BEGIN = 16;
      this.ESP_FLASH_DEFL_DATA = 17;
      this.ESP_FLASH_DEFL_END = 18;
      this.ESP_SPI_FLASH_MD5 = 19;
      this.ESP_GET_SECURITY_INFO = 20;
      this.ESP_ERASE_FLASH = 208;
      this.ESP_ERASE_REGION = 209;
      this.ESP_READ_FLASH = 210;
      this.ESP_RUN_USER_CODE = 211;
      this.ESP_IMAGE_MAGIC = 233;
      this.ESP_CHECKSUM_MAGIC = 239;
      this.ROM_INVALID_RECV_MSG = 5;
      this.DEFAULT_TIMEOUT = 3e3;
      this.ERASE_REGION_TIMEOUT_PER_MB = 3e4;
      this.ERASE_WRITE_TIMEOUT_PER_MB = 4e4;
      this.MD5_TIMEOUT_PER_MB = 8e3;
      this.CHIP_ERASE_TIMEOUT = 12e4;
      this.FLASH_READ_TIMEOUT = 1e5;
      this.MAX_TIMEOUT = this.CHIP_ERASE_TIMEOUT * 2;
      this.WRITE_BLOCK_ATTEMPTS = 3;
      this.WRITE_BLOCK_RETRY_DELAY_MS = 150;
      this.SPI_ADDR_REG_MSB = true;
      this.CHIP_DETECT_MAGIC_REG_ADDR = 1073745920;
      this.DETECTED_FLASH_SIZES = {
        18: "256KB",
        19: "512KB",
        20: "1MB",
        21: "2MB",
        22: "4MB",
        23: "8MB",
        24: "16MB",
        25: "32MB",
        26: "64MB",
        27: "128MB",
        28: "256MB",
        32: "64MB",
        33: "128MB",
        34: "256MB",
        50: "256KB",
        51: "512KB",
        52: "1MB",
        53: "2MB",
        54: "4MB",
        55: "8MB",
        56: "16MB",
        57: "32MB",
        58: "64MB"
      };
      this.secureDownloadMode = false;
      this.securityInfoCache = null;
      this.romBaudrate = 115200;
      this.debugLogging = false;
      this.syncStubDetected = false;
      this.IS_STUB = false;
      this.FLASH_WRITE_SIZE = 16384;
      this.transport = options.transport;
      this.baudrate = options.baudrate;
      if (typeof options.romBaudrate !== "undefined") {
        this.romBaudrate = options.romBaudrate;
      }
      this.resetConstructors = {
        classicReset: (transport, resetDelay) => new ClassicReset(transport, resetDelay),
        customReset: (transport, sequenceString) => new CustomReset(transport, sequenceString),
        hardReset: (transport, usingUsbOtg) => new HardReset(transport, usingUsbOtg),
        usbJTAGSerialReset: (transport) => new UsbJtagSerialReset(transport)
      };
      if (options.serialOptions) {
        this.serialOptions = options.serialOptions;
      }
      if (options.terminal) {
        this.terminal = options.terminal;
        this.terminal.clean();
      }
      if (typeof options.debugLogging !== "undefined") {
        this.debugLogging = options.debugLogging;
      }
      if (options.port) {
        this.transport = new Transport(options.port);
      }
      if (typeof options.enableTracing !== "undefined") {
        this.transport.tracing = options.enableTracing;
      }
      if ((_a = options.resetConstructors) === null || _a === void 0 ? void 0 : _a.classicReset) {
        this.resetConstructors.classicReset = (_b = options.resetConstructors) === null || _b === void 0 ? void 0 : _b.classicReset;
      }
      if ((_c = options.resetConstructors) === null || _c === void 0 ? void 0 : _c.customReset) {
        this.resetConstructors.customReset = (_d = options.resetConstructors) === null || _d === void 0 ? void 0 : _d.customReset;
      }
      if ((_e = options.resetConstructors) === null || _e === void 0 ? void 0 : _e.hardReset) {
        this.resetConstructors.hardReset = (_f = options.resetConstructors) === null || _f === void 0 ? void 0 : _f.hardReset;
      }
      if ((_g = options.resetConstructors) === null || _g === void 0 ? void 0 : _g.usbJTAGSerialReset) {
        this.resetConstructors.usbJTAGSerialReset = (_h = options.resetConstructors) === null || _h === void 0 ? void 0 : _h.usbJTAGSerialReset;
      }
      this.info("esptool.js");
      this.info("Serial port " + this.transport.getInfo());
    }
    /**
     * Write to ESP Loader constructor's terminal with or without new line.
     * @param {string} str - String to write.
     * @param {boolean} withNewline - Add new line at the end ?
     */
    write(str, withNewline = true) {
      if (this.terminal) {
        if (withNewline) {
          this.terminal.writeLine(str);
        } else {
          this.terminal.write(str);
        }
      } else {
        console.log(str);
      }
    }
    /**
     * Write error message to ESP Loader constructor's terminal with or without new line.
     * @param {string} str - String to write.
     * @param {boolean} withNewline - Add new line at the end ?
     */
    error(str, withNewline = true) {
      this.write(`Error: ${str}`, withNewline);
    }
    /**
     * Write information message to ESP Loader constructor's terminal with or without new line.
     * @param {string} str - String to write.
     * @param {boolean} withNewline - Add new line at the end ?
     */
    info(str, withNewline = true) {
      this.write(str, withNewline);
    }
    /**
     * Write debug message to ESP Loader constructor's terminal with or without new line.
     * @param {string} str - String to write.
     * @param {boolean} withNewline - Add new line at the end ?
     */
    debug(str, withNewline = true) {
      if (this.debugLogging) {
        this.write(`Debug: ${str}`, withNewline);
      }
    }
    /**
     * Convert short integer to byte array
     * @param {number} i - Number to convert.
     * @returns {Uint8Array} Byte array.
     */
    _shortToBytearray(i) {
      return new Uint8Array([i & 255, i >> 8 & 255]);
    }
    /**
     * Convert an integer to byte array
     * @param {number} i - Number to convert.
     * @returns {ROM} The chip ROM class related to given magic hex number.
     */
    _intToByteArray(i) {
      return new Uint8Array([i & 255, i >> 8 & 255, i >> 16 & 255, i >> 24 & 255]);
    }
    /**
     * Convert a byte array to integer.
     * @param {number} i - Number to convert.
     * @param {number} j - Number to convert.
     * @param {number} k - Number to convert.
     * @param {number} l - Number to convert.
     * @returns {number} Return a integer number.
     */
    _byteArrayToInt(i, j, k, l) {
      return i | j << 8 | k << 16 | l << 24;
    }
    /**
     * Append a buffer array after another buffer array
     * @param {Uint8Array} arr1 - First array buffer.
     * @param {Uint8Array} arr2 - magic hex number to select ROM.
     * @returns {Uint8Array} Return a 8 bit unsigned array.
     */
    _appendArray(arr1, arr2) {
      const c = new Uint8Array(arr1.length + arr2.length);
      c.set(arr1, 0);
      c.set(arr2, arr1.length);
      return c;
    }
    /**
     * Use the device serial port read function with given timeout to create a valid packet.
     * @param {number} op Operation number
     * @param {number} timeout timeout number in milliseconds
     * @returns {[number, Uint8Array]} valid response packet.
     */
    async readPacket(op = null, timeout = this.DEFAULT_TIMEOUT) {
      for (let i = 0; i < 100; i++) {
        const p = await this.transport.read(timeout);
        if (!p || p.length < 8) {
          continue;
        }
        const resp = p[0];
        if (resp !== 1) {
          continue;
        }
        const opRet = p[1];
        const val = this._byteArrayToInt(p[4], p[5], p[6], p[7]);
        const data = p.slice(8);
        if (resp == 1) {
          if (op == null || opRet == op) {
            return [val, data];
          } else if (data[0] != 0 && data[1] == this.ROM_INVALID_RECV_MSG) {
            await this.transport.drainInput();
            throw new UnsupportedCommandError();
          }
        }
      }
      throw new ESPError("invalid response");
    }
    /**
     * Write a serial command to the chip
     * @param {number} op - Operation number
     * @param {Uint8Array} data - Unsigned 8 bit array
     * @param {number} chk - channel number
     * @param {boolean} waitResponse - wait for response ?
     * @param {number} timeout - timeout number in milliseconds
     * @returns {Promise<[number, Uint8Array]>} Return a number and a 8 bit unsigned integer array.
     */
    async command(op = null, data = new Uint8Array(0), chk = 0, waitResponse = true, timeout = this.DEFAULT_TIMEOUT) {
      if (op != null) {
        this.transport.flushInput();
        if (this.transport.tracing) {
          this.transport.trace(`command op:0x${op.toString(16).padStart(2, "0")} data len=${data.length} wait_response=${waitResponse ? 1 : 0} timeout=${(timeout / 1e3).toFixed(3)} data=${this.transport.hexConvert(data)}`);
        }
        const pkt = new Uint8Array(8 + data.length);
        pkt[0] = 0;
        pkt[1] = op;
        pkt[2] = this._shortToBytearray(data.length)[0];
        pkt[3] = this._shortToBytearray(data.length)[1];
        pkt[4] = this._intToByteArray(chk)[0];
        pkt[5] = this._intToByteArray(chk)[1];
        pkt[6] = this._intToByteArray(chk)[2];
        pkt[7] = this._intToByteArray(chk)[3];
        let i;
        for (i = 0; i < data.length; i++) {
          pkt[8 + i] = data[i];
        }
        await this.transport.write(pkt);
      }
      if (!waitResponse) {
        return [0, new Uint8Array(0)];
      }
      return this.readPacket(op, timeout);
    }
    /**
     * Read a register from chip.
     * @param {number} addr - Register address number
     * @param {number} timeout - Timeout in milliseconds (Default: 3000ms)
     * @returns {number} - Command number value
     */
    async readReg(addr, timeout = this.DEFAULT_TIMEOUT) {
      this.debug(`Read Register:${this.toHex(addr)}`);
      const pkt = this._intToByteArray(addr);
      const val = await this.command(this.ESP_READ_REG, pkt, void 0, void 0, timeout);
      this.debug(`Read Register Value:${val[0]}`);
      return val[0];
    }
    /**
     * Write a number value to register address in chip.
     * @param {number} addr - Register address number
     * @param {number} value - Number value to write in register
     * @param {number} mask - Hex number for mask
     * @param {number} delayUs Delay number
     * @param {number} delayAfterUs Delay after previous delay
     */
    async writeReg(addr, value, mask = 4294967295, delayUs = 0, delayAfterUs = 0) {
      let pkt = this._appendArray(this._intToByteArray(addr), this._intToByteArray(value));
      pkt = this._appendArray(pkt, this._intToByteArray(mask));
      pkt = this._appendArray(pkt, this._intToByteArray(delayUs));
      if (delayAfterUs > 0) {
        pkt = this._appendArray(pkt, this._intToByteArray(this.chip.UART_DATE_REG_ADDR));
        pkt = this._appendArray(pkt, this._intToByteArray(0));
        pkt = this._appendArray(pkt, this._intToByteArray(0));
        pkt = this._appendArray(pkt, this._intToByteArray(delayAfterUs));
      }
      await this.checkCommand("write target memory", this.ESP_WRITE_REG, pkt);
    }
    /**
     * Sync chip by sending sync command.
     * @returns {[number, Uint8Array]} Command result
     */
    async sync() {
      this.debug("Sync");
      const cmd = new Uint8Array(36);
      let i;
      cmd[0] = 7;
      cmd[1] = 7;
      cmd[2] = 18;
      cmd[3] = 32;
      for (i = 0; i < 32; i++) {
        cmd[4 + i] = 85;
      }
      try {
        let resp = await this.command(8, cmd, void 0, void 0, 100);
        this.syncStubDetected = resp[0] === 0;
        for (let i2 = 0; i2 < 7; i2++) {
          resp = await this.readPacket(8, 100);
          this.syncStubDetected = this.syncStubDetected && resp[0] === 0;
        }
        return resp;
      } catch (e) {
        this.debug("Sync err " + e);
        throw e;
      }
    }
    /**
     * Attempt to connect to the chip by sending a reset sequence and later a sync command.
     * @param {string} mode - Reset mode to use
     * @param {ResetStrategy} resetStrategy - Reset strategy class to use for connect
     * @returns {string} - Returns 'success' or 'error' message.
     */
    async _connectAttempt(mode = "default_reset", resetStrategy) {
      this.debug("_connect_attempt " + mode);
      if (resetStrategy) {
        await resetStrategy.reset();
      }
      const readBytes = this.transport.peek();
      const binaryString = Array.from(readBytes, (byte) => String.fromCharCode(byte)).join("");
      const regex = /boot:(0x[0-9a-fA-F]+)([\s\S]*?waiting for download)?/;
      const match = binaryString.match(regex);
      let bootLogDetected = false, bootMode = "", downloadMode = false;
      if (match) {
        bootLogDetected = true;
        bootMode = match[1];
        downloadMode = !!match[2];
      }
      this.debug(`bootMode:${bootMode} downloadMode:${downloadMode}`);
      let lastError = "";
      for (let i = 0; i < 5; i++) {
        try {
          this.debug(`Sync connect attempt ${i}`);
          this.transport.flushInput();
          const resp = await this.sync();
          this.debug(resp[0].toString());
          return "success";
        } catch (error) {
          this.debug(`Error at sync ${error}`);
          if (error instanceof Error) {
            lastError = error.message;
          } else if (typeof error === "string") {
            lastError = error;
          } else {
            lastError = JSON.stringify(error);
          }
        }
      }
      if (bootLogDetected) {
        lastError = `Wrong boot mode detected (${bootMode}).
        This chip needs to be in download mode.`;
        if (downloadMode) {
          lastError = `Download mode successfully detected, but getting no sync reply:
           The serial TX path seems to be down.`;
        }
      }
      return lastError;
    }
    /**
     * True when Web Serial reports Espressif USB-Serial/JTAG VID/PID.
     * Safe before chip identify/sync (no register reads).
     * @returns {boolean} True when the port VID/PID is Espressif USB-Serial/JTAG.
     */
    usesUsbJtagSerial() {
      return this.transport.getVid() === ESPRESSIF_VID && this.transport.getPid() === USB_JTAG_SERIAL_PID;
    }
    isUsbJtagSerialPort() {
      return this.usesUsbJtagSerial();
    }
    /**
     * True when sync() talked to a flasher stub that was already running.
     * @returns {boolean} True when the stub was already running at connect time.
     */
    detectedRunningStub() {
      return this.syncStubDetected;
    }
    /**
     * True if the host sees this port as Espressif USB-OTG (VID/PID match).
     * Falls back to the chip UARTDEV_BUF_NO helper when Web Serial omits IDs
     * or the USB product ID was customized.
     */
    async usesUsbOtg() {
      const vid = this.transport.getVid();
      const pid = this.transport.getPid();
      if (vid === ESPRESSIF_VID && this.chip.IMAGE_CHIP_ID != null && pid === this.chip.IMAGE_CHIP_ID) {
        return true;
      }
      if (vid === ESPRESSIF_VID && pid === USB_JTAG_SERIAL_PID) {
        return false;
      }
      if (vid !== void 0 && vid !== ESPRESSIF_VID) {
        return false;
      }
      if (typeof this.chip.usesUsbOtg === "function") {
        return await this.chip.usesUsbOtg(this);
      }
      if (typeof this.chip.usingUsbOtg === "function") {
        return await this.chip.usingUsbOtg(this);
      }
      return false;
    }
    /**
     * Cap ROM stub upload to 0x800 on USB-OTG chips.
     * Applied when USB-OTG is detected, and when the host reports no VID/PID,
     * because USB-OTG cannot be ruled out. UART bridges accept the smaller
     * blocks. Flash writes after the stub is running are not changed here.
     */
    async applyUsbOtgRomBlock() {
      if (this.IS_STUB || !this.chip.USB_OTG_SUPPORTED) {
        return;
      }
      const vid = this.transport.getVid();
      const pid = this.transport.getPid();
      const noVidPid = vid === void 0 && pid === void 0;
      if (!noVidPid && !await this.usesUsbOtg()) {
        return;
      }
      this.ESP_RAM_BLOCK = 2048;
      this.debug("Using 0x800 ROM block size for USB-OTG stub upload");
    }
    /**
     * Cap FLASH_WRITE_SIZE to USB_RAM_BLOCK when the stub is talking over
     * USB-OTG. Matches esptool.py's stub USB buffer limit; USB-Serial/JTAG
     * and USB-UART bridges keep the 16 KB default.
     */
    async applyUsbFlashWriteSize() {
      const usbRamBlock = this.chip.USB_RAM_BLOCK;
      if (!usbRamBlock) {
        return;
      }
      if (await this.usesUsbOtg()) {
        this.FLASH_WRITE_SIZE = usbRamBlock;
        this.debug(`Using USB_RAM_BLOCK (0x${usbRamBlock.toString(16)}) for FLASH_WRITE_SIZE (USB-OTG)`);
      }
    }
    /**
     * Constructs a sequence of reset strategies based on the OS,
     * used ESP chip, external settings, and environment variables.
     * Returns a tuple of one or more reset strategies to be tried sequentially.
     * @param {string} mode - Reset mode to use
     * @returns {ResetStrategy[]} - Array of reset strategies
     */
    constructResetSequence(mode) {
      if (mode === "no_reset") {
        return [];
      }
      if (mode === "usb_reset" || this.isUsbJtagSerialPort()) {
        if (this.resetConstructors.usbJTAGSerialReset) {
          this.debug("using USB JTAG Serial Reset");
          return [this.resetConstructors.usbJTAGSerialReset(this.transport)];
        }
      } else {
        const DEFAULT_RESET_DELAY = 50;
        const EXTRA_DELAY = DEFAULT_RESET_DELAY + 500;
        if (this.resetConstructors.classicReset) {
          this.debug("using Classic Serial Reset");
          return [
            this.resetConstructors.classicReset(this.transport, DEFAULT_RESET_DELAY),
            this.resetConstructors.classicReset(this.transport, EXTRA_DELAY)
          ];
        }
      }
      return [];
    }
    /**
     * Open the serial port and sync with the ROM bootloader.
     * Does not identify the chip.
     * @param {Before} mode - Reset mode to use. Example: 'default_reset' | 'no_reset'
     * @param {number} attempts - Number of connection attempts
     */
    async openAndSync(mode, attempts) {
      this.securityInfoCache = null;
      let resp;
      this.info("Connecting...", false);
      await this.transport.connect(this.romBaudrate, this.serialOptions);
      this.transport.readLoop();
      const resetSequences = this.constructResetSequence(mode);
      for (let i = 0; i < attempts; i++) {
        const resetSequence = resetSequences.length > 0 ? resetSequences[i % resetSequences.length] : null;
        resp = await this._connectAttempt(mode, resetSequence);
        if (resp === "success") {
          break;
        }
      }
      if (resp !== "success") {
        throw new ESPError("Failed to connect with the device");
      }
      this.debug("Connect attempt successful.");
      this.info("\n\r", false);
    }
    /**
     * Perform a connection to chip.
     * @param {string} mode - Reset mode to use. Example: 'default_reset' | 'no_reset'
     * @param {number} attempts - Number of connection attempts
     * @param {boolean} detecting - Detect the connected chip
     */
    async connect(mode = "default_reset", attempts = 7, detecting = true) {
      await this.openAndSync(mode, attempts);
      if (!detecting) {
        return;
      }
      this.info("Detecting chip type... ");
      try {
        this.applyDetectedChip(await this.identifyChip());
      } catch (error) {
        if (error instanceof UnexpectedChipIdError || error instanceof UnexpectedChipMagicError) {
          throw error;
        }
        if (!(error instanceof ESPError)) {
          throw error;
        }
        this.info(" Autodetection failed, trying again...");
        await this.transport.disconnect();
        await this.openAndSync(mode, attempts);
        this.info("Detecting chip type... ");
        this.applyDetectedChip(await this.identifyChipByMagic());
      }
    }
    /**
     * Identify the connected chip using GET_SECURITY_INFO chip-id, then magic-register fallback.
     * @returns {Promise<ROM>} Detected chip ROM
     */
    async identifyChip() {
      try {
        const chipId = await this.getChipId();
        const chip = this.romFromChipId(chipId);
        if (chip === null) {
          throw new UnexpectedChipIdError(chipId);
        }
        await this.readSecureDownloadMode();
        return chip;
      } catch (error) {
        if (error instanceof UnexpectedChipIdError) {
          throw error;
        }
        if (error instanceof UnsupportedCommandError || error instanceof MissingChipIdError) {
          this.debug("GET_SECURITY_INFO not supported, falling back to magic value");
        } else {
          throw error;
        }
      }
      return this.identifyChipByMagic();
    }
    /**
     * Map a GET_SECURITY_INFO chip ID to a registered ROM instance.
     * @param {number} chipId Chip ID from GET_SECURITY_INFO
     * @returns {ROM | null} Matching ROM, or null if the ID is unknown
     */
    romFromChipId(chipId) {
      for (const cls of ROM_LIST) {
        if (cls.USES_MAGIC_VALUE) {
          continue;
        }
        if (chipId === cls.IMAGE_CHIP_ID) {
          return cls;
        }
      }
      return null;
    }
    /**
     * Read GET_SECURITY_INFO flags and update secure download mode.
     * @returns {Promise<boolean>} Whether secure download mode is enabled
     */
    async readSecureDownloadMode() {
      const securityInfo = await this.getSecurityInfo();
      this.secureDownloadMode = securityInfo.parsedFlags.SECURE_DOWNLOAD_ENABLE;
      return this.secureDownloadMode;
    }
    /**
     * Identify the chip from the magic register, or ESP32-S2 in secure download mode.
     * @returns {Promise<ROM>} Detected chip ROM
     */
    async identifyChipByMagic() {
      try {
        return await this.chipFromMagicValue();
      } catch (error) {
        if (error instanceof UnsupportedCommandError) {
          await this.readSecureDownloadMode();
          return CHIP_DEFS.esp32s2;
        }
        throw error;
      }
    }
    /**
     * Store the detected ROM on the loader.
     * @param {ROM} chip Detected chip ROM
     */
    applyDetectedChip(chip) {
      this.chip = chip;
      if (chip.SPI_ADDR_REG_MSB !== void 0) {
        this.SPI_ADDR_REG_MSB = chip.SPI_ADDR_REG_MSB;
      }
    }
    async chipFromMagicValue() {
      const chipMagicValue = await this.readReg(this.CHIP_DETECT_MAGIC_REG_ADDR) >>> 0;
      this.debug("Chip Magic " + chipMagicValue.toString(16));
      const chip = await magic2Chip(chipMagicValue);
      if (chip === null) {
        throw new UnexpectedChipMagicError(chipMagicValue);
      }
      return chip;
    }
    /**
     * Read GET_SECURITY_INFO (0x14): flags, flash crypt count, key purposes, chip id, API version.
     * Tries the 20-byte layout first (ESP32-S3 and later), then 12 bytes (ESP32-S2).
     * @param {boolean} cache Return a previously parsed result when available
     * @returns {Promise<SecurityInfo>} Parsed security information
     */
    async getSecurityInfo(cache = true) {
      if (cache && this.securityInfoCache !== null) {
        return this.securityInfoCache;
      }
      let res;
      let esp32s2 = false;
      try {
        res = await this.checkCommand("get security info", this.ESP_GET_SECURITY_INFO, new Uint8Array(0), 0, 20);
      } catch (error) {
        if (error instanceof UnsupportedCommandError) {
          throw error;
        }
        res = await this.checkCommand("get security info", this.ESP_GET_SECURITY_INFO, new Uint8Array(0), 0, 12);
        esp32s2 = true;
      }
      const flags = this._byteArrayToInt(res[0], res[1], res[2], res[3]) >>> 0;
      const securityInfo = {
        flags,
        flashCryptCnt: res[4],
        keyPurposes: Array.from(res.slice(5, 12)),
        chipId: esp32s2 ? null : this._byteArrayToInt(res[12], res[13], res[14], res[15]) >>> 0,
        apiVersion: esp32s2 ? null : this._byteArrayToInt(res[16], res[17], res[18], res[19]) >>> 0,
        parsedFlags: parseSecurityFlags(flags)
      };
      this.securityInfoCache = securityInfo;
      return securityInfo;
    }
    /**
     * Get the CHIP ID from ESP_GET_SECURITY_INFO.
     * @returns {number} Chip ID number
     */
    async getChipId() {
      const chipId = (await this.getSecurityInfo()).chipId;
      if (chipId === null) {
        throw new MissingChipIdError();
      }
      this.debug("get_chip_id " + chipId.toString(16));
      return chipId;
    }
    /**
     * Connect and detect the existing chip.
     * @param {string} mode Reset mode to use for connection.
     * @param {number} attempts - Number of connection attempts
     */
    async detectChip(mode = "default_reset", attempts = 7) {
      await this.connect(mode, attempts, true);
      if (this.chip != null) {
        this.info(this.chip.CHIP_NAME);
      } else {
        this.info("unknown chip! detectchip has failed.");
      }
    }
    /**
     * Execute the command and check the command response.
     * @param {string} opDescription Command operation description.
     * @param {number} op Command operation number
     * @param {Uint8Array} data Command value
     * @param {number} chk Checksum to use
     * @param {number} responseDataLength Length of the response data to expect
     * @param {number} timeout TImeout number in milliseconds (ms)
     * @returns {number} Command result
     */
    async checkCommand(opDescription = "", op = null, data = new Uint8Array(0), chk = 0, responseDataLength = 0, timeout = this.DEFAULT_TIMEOUT) {
      this.debug("check_command " + opDescription);
      const STATUS_BYTES_LENGTH = 2;
      const resp = await this.command(op, data, chk, void 0, timeout);
      if (resp && resp[1] && resp[1].length < responseDataLength + STATUS_BYTES_LENGTH) {
        const statusBytes2 = resp[1].slice(0, 2);
        if (statusBytes2[0] !== 0) {
          throw new ESPError(`Failed to ${opDescription} failed with status ${statusBytes2}`);
        } else {
          throw new ESPError(`Failed to ${opDescription}.
 Only got ${resp[1].length} bytes of data.`);
        }
      }
      const statusBytes = resp[1].slice(responseDataLength, responseDataLength + STATUS_BYTES_LENGTH);
      if (statusBytes[0] !== 0) {
        throw new ESPError(`Failed to ${opDescription} failed with status ${statusBytes}`);
      }
      if (responseDataLength > 0) {
        return resp[1].slice(0, responseDataLength);
      } else {
        return resp[0];
      }
    }
    /**
     * Start downloading an application image to RAM
     * @param {number} size Image size number
     * @param {number} blocks Number of data blocks
     * @param {number} blocksize Size of each data block
     * @param {number} offset Image offset number
     */
    async memBegin(size, blocks, blocksize, offset) {
      if (this.IS_STUB) {
        const loadStart = offset;
        const loadEnd = offset + size;
        const chipRevision = this.chip.getChipRevision ? await this.chip.getChipRevision(this) : void 0;
        const stub = await getStubJsonByChipName(this.chip.CHIP_NAME, chipRevision);
        if (stub) {
          const areasToCheck = [
            [stub.bss_start || stub.data_start, stub.data_start + stub.decodedData.length],
            [stub.text_start, stub.text_start + stub.decodedText.length]
          ];
          for (const [stubStart, stubEnd] of areasToCheck) {
            if (loadStart < stubEnd && loadEnd > stubStart) {
              throw new ESPError(`Software loader is resident at 0x${stubStart.toString(16).padStart(8, "0")}-0x${stubEnd.toString(16).padStart(8, "0")}.
            Can't load binary at overlapping address range 0x${loadStart.toString(16).padStart(8, "0")}-0x${loadEnd.toString(16).padStart(8, "0")}.
            Either change binary loading address, or use the no-stub option to disable the software loader.`);
            }
          }
        }
      }
      this.debug("mem_begin " + size + " " + blocks + " " + blocksize + " " + offset.toString(16));
      let pkt = this._appendArray(this._intToByteArray(size), this._intToByteArray(blocks));
      pkt = this._appendArray(pkt, this._intToByteArray(blocksize));
      pkt = this._appendArray(pkt, this._intToByteArray(offset));
      await this.checkCommand("enter RAM download mode", this.ESP_MEM_BEGIN, pkt);
    }
    /**
     * Get the checksum for given unsigned 8-bit array
     * @param {Uint8Array} data Unsigned 8-bit integer array
     * @param {number} state Initial checksum
     * @returns {number} - Array checksum
     */
    checksum(data, state = this.ESP_CHECKSUM_MAGIC) {
      for (let i = 0; i < data.length; i++) {
        state ^= data[i];
      }
      return state;
    }
    /**
     * Send a block of image to RAM
     * @param {Uint8Array} buffer Unsigned 8-bit array
     * @param {number} seq Sequence number
     */
    async memBlock(buffer, seq) {
      let pkt = this._appendArray(this._intToByteArray(buffer.length), this._intToByteArray(seq));
      pkt = this._appendArray(pkt, this._intToByteArray(0));
      pkt = this._appendArray(pkt, this._intToByteArray(0));
      pkt = this._appendArray(pkt, buffer);
      const checksum2 = this.checksum(buffer);
      await this.checkCommand("write to target RAM", this.ESP_MEM_DATA, pkt, checksum2);
    }
    /**
     * Leave RAM download mode and run application
     * @param {number} entrypoint - Entrypoint number
     */
    async memFinish(entrypoint) {
      const isEntry = entrypoint === 0 ? 1 : 0;
      const pkt = this._appendArray(this._intToByteArray(isEntry), this._intToByteArray(entrypoint));
      await this.checkCommand("leave RAM download mode", this.ESP_MEM_END, pkt, void 0, void 0, 200);
    }
    /**
     * Configure SPI flash pins
     * @param {number} hspiArg -  Argument for SPI attachment
     */
    async flashSpiAttach(hspiArg) {
      const pkt = this._intToByteArray(hspiArg);
      await this.checkCommand("configure SPI flash pins", this.ESP_SPI_ATTACH, pkt);
    }
    /**
     * Scale timeouts which are size-specific.
     * @param {number} secondsPerMb Seconds per megabytes as number
     * @param {number} sizeBytes Size bytes number
     * @returns {number} - Scaled timeout for specified size.
     */
    timeoutPerMb(secondsPerMb, sizeBytes) {
      const result = secondsPerMb * (sizeBytes / 1e6);
      if (result < 3e3) {
        return 3e3;
      } else {
        return result;
      }
    }
    /**
     * Start downloading to Flash (performs an erase)
     * @param {number} size Size to erase
     * @param {number} offset Offset to erase
     * @returns {number} Number of blocks (of size self.FLASH_WRITE_SIZE) to write.
     */
    async flashBegin(size, offset) {
      const numBlocks = Math.floor((size + this.FLASH_WRITE_SIZE - 1) / this.FLASH_WRITE_SIZE);
      const eraseSize = this.chip.getEraseSize(offset, size);
      const d = /* @__PURE__ */ new Date();
      const t1 = d.getTime();
      let timeout = 3e3;
      if (this.IS_STUB == false) {
        timeout = this.timeoutPerMb(this.ERASE_REGION_TIMEOUT_PER_MB, size);
      }
      this.debug("flash begin " + eraseSize + " " + numBlocks + " " + this.FLASH_WRITE_SIZE + " " + offset + " " + size);
      let pkt = this._appendArray(this._intToByteArray(eraseSize), this._intToByteArray(numBlocks));
      pkt = this._appendArray(pkt, this._intToByteArray(this.FLASH_WRITE_SIZE));
      pkt = this._appendArray(pkt, this._intToByteArray(offset));
      if (this.IS_STUB == false) {
        pkt = this._appendArray(pkt, this._intToByteArray(0));
      }
      await this.checkCommand("enter Flash download mode", this.ESP_FLASH_BEGIN, pkt, void 0, void 0, timeout);
      const t2 = d.getTime();
      if (size != 0 && this.IS_STUB == false) {
        this.info("Took " + (t2 - t1) / 1e3 + "." + (t2 - t1) % 1e3 + "s to erase flash block");
      }
      return numBlocks;
    }
    /**
     * Start downloading compressed data to Flash (performs an erase)
     * @param {number} size Write size
     * @param {number} compsize Compressed size
     * @param {number} offset Offset for write
     * @returns {number} Returns number of blocks (size self.FLASH_WRITE_SIZE) to write.
     */
    async flashDeflBegin(size, compsize, offset) {
      const numBlocks = Math.floor((compsize + this.FLASH_WRITE_SIZE - 1) / this.FLASH_WRITE_SIZE);
      const eraseBlocks = Math.floor((size + this.FLASH_WRITE_SIZE - 1) / this.FLASH_WRITE_SIZE);
      const d = /* @__PURE__ */ new Date();
      const t1 = d.getTime();
      let writeSize, timeout;
      if (this.IS_STUB) {
        writeSize = size;
        timeout = this.DEFAULT_TIMEOUT;
      } else {
        writeSize = eraseBlocks * this.FLASH_WRITE_SIZE;
        timeout = this.timeoutPerMb(this.ERASE_REGION_TIMEOUT_PER_MB, writeSize);
      }
      this.info("Compressed " + size + " bytes to " + compsize + "...");
      let pkt = this._appendArray(this._intToByteArray(writeSize), this._intToByteArray(numBlocks));
      pkt = this._appendArray(pkt, this._intToByteArray(this.FLASH_WRITE_SIZE));
      pkt = this._appendArray(pkt, this._intToByteArray(offset));
      if ((this.chip.CHIP_NAME === "ESP32-S2" || this.chip.CHIP_NAME === "ESP32-S3" || this.chip.CHIP_NAME === "ESP32-C3" || this.chip.CHIP_NAME === "ESP32-C2") && this.IS_STUB === false) {
        pkt = this._appendArray(pkt, this._intToByteArray(0));
      }
      await this.checkCommand("enter compressed flash mode", this.ESP_FLASH_DEFL_BEGIN, pkt, void 0, void 0, timeout);
      const t2 = d.getTime();
      if (size != 0 && this.IS_STUB === false) {
        this.info("Took " + (t2 - t1) / 1e3 + "." + (t2 - t1) % 1e3 + "s to erase flash block");
      }
      return numBlocks;
    }
    /**
     * Write block to flash, retry up to WRITE_BLOCK_ATTEMPTS times on failure.
     * @param {Uint8Array} data Unsigned 8-bit array data.
     * @param {number} seq Sequence number
     * @param {number} timeout Timeout in milliseconds (ms)
     * @returns {Promise<void>} Promise that resolves when the block is written.
     */
    async flashBlock(data, seq, timeout) {
      let pkt = this._appendArray(this._intToByteArray(data.length), this._intToByteArray(seq));
      pkt = this._appendArray(pkt, this._intToByteArray(0));
      pkt = this._appendArray(pkt, this._intToByteArray(0));
      pkt = this._appendArray(pkt, data);
      const checksum2 = this.checksum(data);
      for (let attemptsLeft = this.WRITE_BLOCK_ATTEMPTS - 1; attemptsLeft >= 0; attemptsLeft--) {
        try {
          await this.checkCommand("write to target Flash after seq " + seq, this.ESP_FLASH_DATA, pkt, checksum2, void 0, timeout);
          return;
        } catch (e) {
          if (attemptsLeft === 0) {
            throw e;
          }
          this.debug(`Block ${seq} write failed (${e}), retrying with ${attemptsLeft} attempts left...`);
          await sleep(this.WRITE_BLOCK_RETRY_DELAY_MS);
        }
      }
    }
    /**
     * Write compressed block to flash, retry up to WRITE_BLOCK_ATTEMPTS times on failure.
     * @param {Uint8Array} data Unsigned int 8-bit array data to write
     * @param {number} seq Sequence number
     * @param {number} timeout Timeout in milliseconds (ms)
     */
    async flashDeflBlock(data, seq, timeout) {
      let pkt = this._appendArray(this._intToByteArray(data.length), this._intToByteArray(seq));
      pkt = this._appendArray(pkt, this._intToByteArray(0));
      pkt = this._appendArray(pkt, this._intToByteArray(0));
      pkt = this._appendArray(pkt, data);
      const checksum2 = this.checksum(data);
      this.debug(`flash_defl_block ${Array.from(data.slice(0, 2)).map((b) => b.toString(16)).join(" ")}`);
      for (let attemptsLeft = this.WRITE_BLOCK_ATTEMPTS - 1; attemptsLeft >= 0; attemptsLeft--) {
        try {
          await this.checkCommand("write compressed data to flash after seq " + seq, this.ESP_FLASH_DEFL_DATA, pkt, checksum2, void 0, timeout);
          return;
        } catch (e) {
          if (attemptsLeft === 0) {
            throw e;
          }
          this.debug(`Compressed block ${seq} write failed (${e}), retrying with ${attemptsLeft} attempts left...`);
          await sleep(this.WRITE_BLOCK_RETRY_DELAY_MS);
        }
      }
    }
    /**
     * Leave flash mode and run/reboot
     * @param {boolean} reboot Reboot after leaving flash mode ?
     * @param {number} timeout Timeout in milliseconds (ms)
     * @returns {Promise<void>} Promise that resolves when the flash mode is left.
     */
    async flashFinish(reboot = false, timeout = this.DEFAULT_TIMEOUT) {
      const val = reboot ? 0 : 1;
      const pkt = this._intToByteArray(val);
      await this.checkCommand("leave Flash mode", this.ESP_FLASH_END, pkt, void 0, void 0, timeout);
    }
    /**
     * Leave compressed flash mode and run/reboot
     * @param {boolean} reboot Reboot after leaving flash mode ?
     * @param {number} timeout Timeout in milliseconds (ms)
     * @returns {Promise<void>} Promise that resolves when the compressed flash mode is left.
     */
    async flashDeflFinish(reboot = false, timeout = this.DEFAULT_TIMEOUT) {
      const val = reboot ? 0 : 1;
      const pkt = this._intToByteArray(val);
      await this.checkCommand("leave compressed flash mode", this.ESP_FLASH_DEFL_END, pkt, void 0, void 0, timeout);
    }
    /**
     * Run an arbitrary SPI flash command.
     *
     * This function uses the "USR_COMMAND" functionality in the ESP
     * SPI hardware, rather than the precanned commands supported by
     * hardware. So the value of spiflashCommand is an actual command
     * byte, sent over the wire.
     *
     * After writing command byte, writes 'data' to MOSI and then
     * reads back 'readBits' of reply on MISO. Result is a number.
     * @param {number} spiflashCommand Command to execute in SPI
     * @param {Uint8Array} data Data to send
     * @param {number} readBits Number of bits to read
     * @param {number} addr Address to use
     * @param {number} addrLen Length of address
     * @param {number} dummyLen length of dummy
     * @returns {number} Register SPI_W0_REG value
     */
    async runSpiflashCommand(spiflashCommand, data, readBits, addr = null, addrLen = 0, dummyLen = 0) {
      const SPI_USR_COMMAND = 1 << 31;
      const SPI_USR_ADDR = 1 << 30;
      const SPI_USR_DUMMY = 1 << 29;
      const SPI_USR_MISO = 1 << 28;
      const SPI_USR_MOSI = 1 << 27;
      const base = this.chip.SPI_REG_BASE;
      const SPI_CMD_REG = base + 0;
      const SPI_ADDR_REG = base + 4;
      const SPI_USR_REG = base + this.chip.SPI_USR_OFFS;
      const SPI_USR1_REG = base + this.chip.SPI_USR1_OFFS;
      const SPI_USR2_REG = base + this.chip.SPI_USR2_OFFS;
      const SPI_W0_REG = base + this.chip.SPI_W0_OFFS;
      const mosiDlenOffs = this.chip.SPI_MOSI_DLEN_OFFS;
      const misoDlenOffs = this.chip.SPI_MISO_DLEN_OFFS;
      let setDataLengths;
      if (mosiDlenOffs != null && misoDlenOffs != null) {
        setDataLengths = async (mosiBits, misoBits) => {
          const SPI_MOSI_DLEN_REG = base + mosiDlenOffs;
          const SPI_MISO_DLEN_REG = base + misoDlenOffs;
          if (mosiBits > 0) {
            await this.writeReg(SPI_MOSI_DLEN_REG, mosiBits - 1);
          }
          if (misoBits > 0) {
            await this.writeReg(SPI_MISO_DLEN_REG, misoBits - 1);
          }
          let flags2 = 0;
          if (dummyLen > 0) {
            flags2 |= dummyLen - 1;
          }
          if (addrLen > 0) {
            flags2 |= addrLen - 1 << SPI_USR_ADDR_LEN_SHIFT;
          }
          if (flags2) {
            await this.writeReg(SPI_USR1_REG, flags2);
          }
        };
      } else {
        setDataLengths = async (mosiBits, misoBits) => {
          const SPI_DATA_LEN_REG = SPI_USR1_REG;
          const SPI_MOSI_BITLEN_S = 17;
          const SPI_MISO_BITLEN_S = 8;
          const mosiMask = mosiBits === 0 ? 0 : mosiBits - 1;
          const misoMask = misoBits === 0 ? 0 : misoBits - 1;
          let flags2 = misoMask << SPI_MISO_BITLEN_S | mosiMask << SPI_MOSI_BITLEN_S;
          if (dummyLen > 0) {
            flags2 |= dummyLen - 1;
          }
          if (addrLen > 0) {
            flags2 |= addrLen - 1 << SPI_USR_ADDR_LEN_SHIFT;
          }
          await this.writeReg(SPI_DATA_LEN_REG, flags2);
        };
      }
      const SPI_CMD_USR = 1 << 18;
      const SPI_USR2_COMMAND_LEN_SHIFT = 28;
      const SPI_USR_ADDR_LEN_SHIFT = 26;
      if (readBits > 32) {
        throw new ESPError("Reading more than 32 bits back from a SPI flash operation is unsupported");
      }
      if (data.length > 64) {
        throw new ESPError("Writing more than 64 bytes of data with one SPI command is unsupported");
      }
      const dataBits = data.length * 8;
      const oldSpiUsr = await this.readReg(SPI_USR_REG);
      const oldSpiUsr2 = await this.readReg(SPI_USR2_REG);
      let flags = SPI_USR_COMMAND;
      if (readBits > 0) {
        flags |= SPI_USR_MISO;
      }
      if (dataBits > 0) {
        flags |= SPI_USR_MOSI;
      }
      if (addrLen > 0) {
        flags |= SPI_USR_ADDR;
      }
      if (dummyLen > 0) {
        flags |= SPI_USR_DUMMY;
      }
      await setDataLengths(dataBits, readBits);
      await this.writeReg(SPI_USR_REG, flags);
      let val = 7 << SPI_USR2_COMMAND_LEN_SHIFT | spiflashCommand;
      await this.writeReg(SPI_USR2_REG, val);
      if (addr && addrLen > 0) {
        if (this.SPI_ADDR_REG_MSB) {
          addr = addr << 32 - addrLen;
        }
        await this.writeReg(SPI_ADDR_REG, addr);
      }
      if (dataBits == 0) {
        await this.writeReg(SPI_W0_REG, 0);
      } else {
        data = padTo(data, 4, 0);
        const words = [];
        for (let i2 = 0; i2 < data.length; i2 += 4) {
          words.push((data[i2] | data[i2 + 1] << 8 | data[i2 + 2] << 16 | data[i2 + 3] << 24) >>> 0);
        }
        let nextReg = SPI_W0_REG;
        for (const word of words) {
          await this.writeReg(nextReg, word);
          nextReg += 4;
        }
      }
      await this.writeReg(SPI_CMD_REG, SPI_CMD_USR);
      let i;
      for (i = 0; i < 10; i++) {
        val = await this.readReg(SPI_CMD_REG) & SPI_CMD_USR;
        if (val == 0) {
          break;
        }
      }
      if (i === 10) {
        throw new ESPError("SPI command did not complete in time");
      }
      const status = await this.readReg(SPI_W0_REG);
      await this.writeReg(SPI_USR_REG, oldSpiUsr);
      await this.writeReg(SPI_USR2_REG, oldSpiUsr2);
      return status;
    }
    /**
     * Read flash id by executing the SPIFLASH_RDID flash command.
     * @returns {Promise<number>} Register SPI_W0_REG value
     */
    async readFlashId() {
      const SPIFLASH_RDID = 159;
      const pkt = new Uint8Array(0);
      return await this.runSpiflashCommand(SPIFLASH_RDID, pkt, 24);
    }
    /**
     * Execute the erase flash command
     * @returns {Promise<number | Uint8Array>} Erase flash command result
     */
    async eraseFlash() {
      this.info("Erasing flash (this may take a while)...");
      let d = /* @__PURE__ */ new Date();
      const t1 = d.getTime();
      const ret = await this.checkCommand("erase flash", this.ESP_ERASE_FLASH, void 0, void 0, void 0, this.CHIP_ERASE_TIMEOUT);
      d = /* @__PURE__ */ new Date();
      const t2 = d.getTime();
      this.info("Chip erase completed successfully in " + (t2 - t1) / 1e3 + "s");
      return ret;
    }
    /**
     * Convert a number or unsigned 8-bit array to hex string
     * @param {number | Uint8Array } buffer Data to convert to hex string.
     * @returns {string} A hex string
     */
    toHex(buffer) {
      return Array.prototype.map.call(buffer, (x) => ("00" + x.toString(16)).slice(-2)).join("");
    }
    /**
     * Calculate the MD5 checksum of flash contents.
     * The stub returns 16 raw digest bytes. The ROM returns 32 ASCII hex characters.
     * @param {number} addr Address number
     * @param {number} size Package size
     * @returns {string} Lowercase MD5 hex string
     */
    async flashMd5sum(addr, size) {
      const timeout = this.timeoutPerMb(this.MD5_TIMEOUT_PER_MB, size);
      let pkt = this._appendArray(this._intToByteArray(addr), this._intToByteArray(size));
      pkt = this._appendArray(pkt, this._intToByteArray(0));
      pkt = this._appendArray(pkt, this._intToByteArray(0));
      const RESP_DATA_LEN = 32;
      const RESP_DATA_LEN_STUB = 16;
      const RESP_DATA_LEN_TO_USE = this.IS_STUB ? RESP_DATA_LEN_STUB : RESP_DATA_LEN;
      const res = await this.checkCommand("calculate md5sum", this.ESP_SPI_FLASH_MD5, pkt, void 0, RESP_DATA_LEN_TO_USE, timeout);
      if (!(res instanceof Uint8Array)) {
        throw new ESPError("Expected MD5 digest bytes, got: " + res);
      }
      if (res.length === 16) {
        return this.toHex(res);
      }
      if (res.length === 32) {
        return String.fromCharCode(...res).toLowerCase();
      }
      throw new ESPError("Expected 16-byte or 32-byte MD5 digest, got " + res.length + " bytes");
    }
    /**
     * Read data from flash memory of the chip.
     * This function reads a specified amount of data from the flash memory starting at a given address.
     * It sends a read command to the chip and processes the response packets until the requested size is read.
     * The stub then sends a raw 16-byte MD5 SLIP frame. That digest is compared with the MD5 of the received bytes.
     * @param {number} addr - The starting address in flash memory to read from.
     * @param {number} size - The number of bytes to read from flash memory.
     * @param {FlashReadCallback} onPacketReceived - Optional callback function to handle each received packet.
     * @returns {Promise<Uint8Array>} A promise that resolves to the data read from flash memory as a Uint8Array.
     * @throws {ESPError} If the read fails, the length is wrong, or the MD5 digest does not match.
     */
    async readFlash(addr, size, onPacketReceived = null) {
      const blockSize = 4096;
      const maxInFlight = 4;
      let pkt = this._appendArray(this._intToByteArray(addr), this._intToByteArray(size));
      pkt = this._appendArray(pkt, this._intToByteArray(blockSize));
      pkt = this._appendArray(pkt, this._intToByteArray(maxInFlight));
      const res = await this.checkCommand("read flash", this.ESP_READ_FLASH, pkt);
      if (res != 0) {
        throw new ESPError("Failed to read memory: " + res);
      }
      let resp = new Uint8Array(0);
      while (resp.length < size) {
        const packet = await this.transport.read(this.FLASH_READ_TIMEOUT);
        if (!(packet instanceof Uint8Array)) {
          throw new ESPError("Failed to read memory: " + packet);
        }
        if (packet.length > 0 && packet.length < blockSize && resp.length + packet.length < size) {
          throw new ESPError(`Corrupt data, expected 0x${blockSize.toString(16)} bytes but received 0x${packet.length.toString(16)} bytes. Reset the chip before retrying.`);
        }
        if (packet.length > 0) {
          resp = this._appendArray(resp, packet);
          await this.transport.write(this._intToByteArray(resp.length));
          if (onPacketReceived) {
            onPacketReceived(packet, resp.length, size);
          }
        }
      }
      if (resp.length > size) {
        throw new ESPError("Read more than expected.");
      }
      const digest = await this.transport.read(this.FLASH_READ_TIMEOUT);
      if (!(digest instanceof Uint8Array) || digest.length !== 16) {
        throw new ESPError("Expected 16-byte readFlash digest, got: " + digest);
      }
      const calculated = md5(resp);
      let digestMatches = true;
      for (let i = 0; i < digest.length; i++) {
        if (digest[i] !== calculated[i]) {
          digestMatches = false;
          break;
        }
      }
      const deviceHex = this.toHex(digest).toUpperCase();
      if (!digestMatches) {
        throw new ESPError(`Digest mismatch: expected ${deviceHex}, got ${this.toHex(calculated).toUpperCase()}. Reset the chip before retrying.`);
      }
      this.debug("readFlash digest " + deviceHex);
      return resp;
    }
    /**
     * Upload the flasher ROM bootloader (flasher stub) to the chip.
     * @returns {ROM} The Chip ROM
     */
    async runStub() {
      if (this.syncStubDetected) {
        this.info("Stub is already running. No upload is necessary.");
        this.IS_STUB = true;
        await this.applyUsbFlashWriteSize();
        return this.chip;
      }
      if (this.secureDownloadMode) {
        this.info("Stub flasher is not supported in Secure Download Mode, it has been disabled.");
        return this.chip;
      }
      const chipRevision = this.chip.getChipRevision ? await this.chip.getChipRevision(this) : void 0;
      const stubFlasher = await getStubJsonByChipName(this.chip.CHIP_NAME, chipRevision);
      if (stubFlasher === void 0) {
        this.info(`Stub flasher is not yet supported on ${this.chip.CHIP_NAME}, it has been disabled.`);
        return this.chip;
      }
      await this.applyUsbOtgRomBlock();
      this.info("Uploading stub...");
      const stub = [stubFlasher.decodedText, stubFlasher.decodedData];
      for (let i = 0; i < stub.length; i++) {
        if (stub[i]) {
          const offs = i === 0 ? stubFlasher.text_start : stubFlasher.data_start;
          const length = stub[i].length;
          const blocks = Math.floor((length + this.ESP_RAM_BLOCK - 1) / this.ESP_RAM_BLOCK);
          await this.memBegin(length, blocks, this.ESP_RAM_BLOCK, offs);
          for (let seq = 0; seq < blocks; seq++) {
            const fromOffs = seq * this.ESP_RAM_BLOCK;
            const toOffs = fromOffs + this.ESP_RAM_BLOCK;
            await this.memBlock(stub[i].slice(fromOffs, toOffs), seq);
          }
        }
      }
      this.info("Running stub...");
      await this.memFinish(stubFlasher.entry);
      const packetResult = await this.transport.read(this.DEFAULT_TIMEOUT);
      const packetStr = String.fromCharCode(...packetResult);
      if (packetStr !== "OHAI") {
        throw new ESPError(`Failed to start stub. Unexpected response ${packetStr}`);
      }
      this.info("Stub running...");
      this.IS_STUB = true;
      await this.applyUsbFlashWriteSize();
      return this.chip;
    }
    /**
     * Probe whether the chip still answers a register read.
     * Used after a baud-rate port reopen; sync() is unsuitable because the stub
     * answers SYNC once, not eight times like the ROM.
     * The chip-detect address can fall inside the flash map (ESP32-P4, ESP32-S31),
     * so a UART session prefers the UART date register when the chip defines one.
     * @param {number} attempts How many register reads to try.
     * @returns {Promise<boolean>} True when a read succeeds.
     */
    async isResponsive(attempts = 2) {
      var _a;
      const probeAddr = !((_a = this.chip) === null || _a === void 0 ? void 0 : _a.UART_DATE_REG_ADDR) ? this.CHIP_DETECT_MAGIC_REG_ADDR : this.chip.UART_DATE_REG_ADDR;
      for (let i = 0; i < attempts; i++) {
        try {
          await this.readReg(probeAddr, 500);
          return true;
        } catch (error) {
          this.debug(`Responsiveness probe failed: ${error}`);
          this.transport.flushInput();
        }
      }
      return false;
    }
    /**
     * Change the chip baudrate.
     */
    async changeBaud() {
      if (this.secureDownloadMode) {
        this.info("Baud rate change is not supported in secure download mode. Keeping 115200 baud.");
        return;
      }
      if (await this.usesUsbOtg()) {
        this.info("USB-OTG does not support changing the baud rate. Forcing 115200 baud.");
        this.baudrate = this.romBaudrate;
        return;
      }
      this.info("Changing baudrate to " + this.baudrate);
      const secondArg = this.IS_STUB ? this.romBaudrate : 0;
      const pkt = this._appendArray(this._intToByteArray(this.baudrate), this._intToByteArray(secondArg));
      await this.command(this.ESP_CHANGE_BAUDRATE, pkt);
      this.info("Chip acknowledged the baud-rate change.");
      await sleep(50);
      this.securityInfoCache = null;
      let portReopened = false;
      let baudChangeError;
      try {
        portReopened = await this.transport.changeBaudrate(this.baudrate, this.serialOptions);
      } catch (error) {
        baudChangeError = error;
        this.debug(`Host baud-rate change failed: ${error}`);
      }
      if (!baudChangeError) {
        await this.transport.drainInput();
        if (await this.isResponsive(2)) {
          this.info("Register read confirmed at " + this.baudrate + " baud.");
          return;
        }
      }
      if (baudChangeError) {
        this.info(`Unable to use ${this.baudrate} baud. Continuing at ${this.romBaudrate} baud.`);
      } else if (portReopened) {
        this.info(`No response at ${this.baudrate} baud after reopening the serial port. Reconnecting at ${this.romBaudrate} baud.`);
      } else {
        this.info(`The board stopped responding after changing baud rate. Continuing at ${this.romBaudrate} baud.`);
      }
      await this.transport.disconnect();
      await sleep(50);
      this.baudrate = this.romBaudrate;
      this.IS_STUB = false;
      await this.connect("default_reset", 7, false);
      if (typeof this.chip.postConnect != "undefined") {
        await this.chip.postConnect(this);
      }
      await this.runStub();
    }
    /**
     * Execute the main function of ESPLoader.
     * @param {string} mode Reset mode to use
     * @returns {string} chip ROM
     */
    async main(mode = "default_reset") {
      await this.detectChip(mode);
      let chip;
      if (this.secureDownloadMode) {
        this.info("WARNING: Connected chip is in Secure Download Mode. Register reads (chip description, features, MAC) are not supported.");
        chip = this.chip.CHIP_NAME;
        this.info("Chip is " + chip);
      } else {
        chip = await this.chip.getChipDescription(this);
        if (this.chip.getChipRevision) {
          const chipRevision = await this.chip.getChipRevision(this);
          this.info("Chip Revision: " + chipRevision);
        }
        this.info("Chip is " + chip);
        this.info("Features: " + await this.chip.getChipFeatures(this));
        this.info("Crystal is " + await this.chip.getCrystalFreq(this) + "MHz");
        this.info("MAC: " + await this.chip.readMac(this));
        await this.chip.readMac(this);
        if (typeof this.chip.postConnect != "undefined") {
          await this.chip.postConnect(this);
        }
      }
      await this.runStub();
      if (this.romBaudrate !== this.baudrate) {
        await this.changeBaud();
      }
      if (!this.secureDownloadMode) {
        try {
          const flashId = await this.readFlashId();
          this.info("Flash ID: " + flashId.toString(16));
          if (flashId === 16777215 || flashId === 0) {
            this.info(`WARNING: Failed to communicate with the flash chip,
read/write operations will fail.
Try checking the chip connections or removing
any other hardware connected to IOs.`);
          }
        } catch (error) {
          throw new ESPError("Unable to verify flash chip connection " + error);
        }
      }
      return chip;
    }
    /**
     * Get flash size bytes from flash size string.
     * @param {string} flashSize Flash Size string
     * @returns {number} Flash size bytes
     */
    flashSizeBytes(flashSize) {
      let flashSizeB = -1;
      this.transport.trace(`Flash size string ${flashSize}`);
      if (flashSize.toString().indexOf("KB") !== -1) {
        flashSizeB = parseInt(flashSize.toString().slice(0, flashSize.toString().indexOf("KB"))) * 1024;
      } else if (flashSize.toString().indexOf("MB") !== -1) {
        flashSizeB = parseInt(flashSize.toString().slice(0, flashSize.toString().indexOf("MB"))) * 1024 * 1024;
      }
      this.transport.trace(`Flash size in bytes ${flashSizeB}`);
      return flashSizeB;
    }
    /**
     * Parse a given flash size string to a number
     * @param {string} flsz Flash size to request
     * @returns {number} Flash size number
     */
    parseFlashSizeArg(flsz) {
      if (typeof this.chip.FLASH_SIZES[flsz] === "undefined") {
        throw new ESPError("Flash size " + flsz + " is not supported by this chip type. Supported sizes: " + this.chip.FLASH_SIZES);
      }
      return this.chip.FLASH_SIZES[flsz];
    }
    /**
     * Update the image flash parameters with given arguments.
     * @param {Uint8Array} image binary image as Uint8Array
     * @param {number} address flash address number
     * @param {FlashModeValues} flashMode Flash mode string
     * @param {FlashFreqValues} flashFreq Flash frequency string
     * @param {FlashSizeValues} flashSize Already-resolved flash size (`"keep"` or a concrete size such as `"8MB"`).
     * `"detect"` is not accepted here; resolve it in `writeFlash` first.
     * @returns {Uint8Array} modified image Uint8Array
     */
    async _updateImageFlashParams(image, address, flashMode = "keep", flashFreq = "keep", flashSize = "keep") {
      this.debug(`_update_image_flash_params ${flashSize} ${flashMode} ${flashFreq}`);
      if (image.length < 8) {
        return image;
      }
      if (address != this.chip.BOOTLOADER_FLASH_OFFSET) {
        return image;
      }
      if (flashSize === "keep" && flashMode === "keep" && flashFreq === "keep") {
        this.info("Not changing the image");
        return image;
      }
      const magic = image[0];
      let aFlashMode = image[2];
      const flashSizeFreq = image[3];
      if (magic !== this.ESP_IMAGE_MAGIC) {
        this.info("Warning: Image file at 0x" + address.toString(16) + " doesn't look like an image file, so not changing any flash settings.");
        return image;
      }
      let imageObject;
      try {
        imageObject = await loadFirmwareImage(this.chip, image);
        if (imageObject instanceof ESP32FirmwareImage && !imageObject.hasValidDigest()) {
          throw new ESPError(`Original SHA-256 digest mismatch (calculated ${imageObject.calcDigest ? this.toHex(imageObject.calcDigest) : "none"}, stored ${imageObject.storedDigest ? this.toHex(imageObject.storedDigest) : "none"})`);
        }
      } catch (error) {
        if (!(error instanceof ESPError)) {
          throw error;
        }
        this.info(`Warning: Image file at 0x${address.toString(16)} is not a valid ${this.chip.CHIP_NAME} image (${error.message}), so not changing any flash settings.`);
        return image;
      }
      const shaAppended = imageObject instanceof ESP32FirmwareImage && imageObject.appendDigest;
      if (flashMode !== "keep") {
        const flashModes = { qio: 0, qout: 1, dio: 2, dout: 3 };
        aFlashMode = flashModes[flashMode];
      }
      let aFlashFreq = flashSizeFreq & 15;
      if (flashFreq !== "keep") {
        const encoded = this.chip.FLASH_FREQUENCY[flashFreq];
        if (encoded === void 0) {
          throw new ESPError(`Flash frequency ${flashFreq} is not supported by ${this.chip.CHIP_NAME}. Supported frequencies: ${Object.keys(this.chip.FLASH_FREQUENCY).join(", ")}`);
        }
        aFlashFreq = encoded;
      }
      let aFlashSize = flashSizeFreq & 240;
      if (flashSize !== "keep") {
        aFlashSize = this.parseFlashSizeArg(flashSize);
      }
      const targetFlashSizeFreq = aFlashFreq + aFlashSize;
      if (image[2] === aFlashMode && image[3] === targetFlashSizeFreq) {
        this.info("Flash params unchanged; not modifying image");
        return image;
      }
      const flashParams = aFlashMode << 8 | targetFlashSizeFreq;
      this.info("Flash params set to " + flashParams.toString(16));
      const updatedImage = new Uint8Array(image);
      if (image[2] !== aFlashMode) {
        updatedImage[2] = aFlashMode;
      }
      if (image[3] !== targetFlashSizeFreq) {
        updatedImage[3] = targetFlashSizeFreq;
      }
      if (shaAppended) {
        const shaDigestCalculated = new Uint8Array(await crypto.subtle.digest("SHA-256", updatedImage.subarray(0, imageObject.dataLength)));
        if (shaDigestCalculated.length !== imageObject.SHA256_DIGEST_LEN || imageObject.dataLength + imageObject.SHA256_DIGEST_LEN > updatedImage.length) {
          throw new ESPError("SHA recalculation for binary failed");
        }
        updatedImage.set(shaDigestCalculated, imageObject.dataLength);
        this.info("SHA digest in image updated");
      }
      return updatedImage;
    }
    /**
     * True when SPI_FLASH_MD5 can confirm a write.
     * Secure Download Mode refuses the command. The ESP8266 ROM does not implement it;
     * the stub does. Matches esptool.py's secure-download guard and NotImplementedInROMError catch.
     * @returns {boolean} True when post-write MD5 verification should run.
     */
    canVerifyWrittenFlashMd5() {
      if (this.secureDownloadMode) {
        return false;
      }
      if (!this.IS_STUB && this.chip.CHIP_NAME === "ESP8266") {
        return false;
      }
      return true;
    }
    /**
     * Write set of file images into given address based on given FlashOptions object.
     * When `options.flashSize` is `"detect"`, the flash ID is read before any file is written
     * (including images that are not at `BOOTLOADER_FLASH_OFFSET`) so the bounds check can
     * use a concrete size. Throws if the flash ID cannot be read or mapped.
     * Bootloader flash parameters are updated on unpadded image data prior to erasing or writing flash.
     * After each image is written, its MD5 is checked against the digest read from the chip.
     * Verification is skipped in Secure Download Mode and on ESP8266 ROM without the stub.
     * @param {FlashOptions} options FlashOptions to configure how and what to write into flash.
     */
    async writeFlash(options) {
      this.debug("EspLoader program");
      for (let i = 0; i < options.fileArray.length; i++) {
        if (!(options.fileArray[i].data instanceof Uint8Array)) {
          throw new ESPError(`File ${i + 1} data must be a Uint8Array`);
        }
      }
      let resolvedFlashSize = options.flashSize;
      if (options.flashSize === "detect") {
        this.info("Configuring flash size...");
        const detectedFlashSize = await this.detectFlashSize();
        if (!detectedFlashSize) {
          throw new ESPError("Could not auto-detect Flash size. Set flash size explicitly or check the flash connection.");
        }
        this.info("Detected flash size set to " + detectedFlashSize);
        resolvedFlashSize = detectedFlashSize;
      }
      if (resolvedFlashSize !== "keep") {
        const flashEnd = this.flashSizeBytes(resolvedFlashSize);
        if (flashEnd < 0) {
          throw new ESPError(`Invalid flash size: ${resolvedFlashSize}`);
        }
        for (let i = 0; i < options.fileArray.length; i++) {
          if (options.fileArray[i].data.length + options.fileArray[i].address > flashEnd) {
            throw new ESPError(`File ${i + 1} doesn't fit in the available flash`);
          }
        }
      }
      const preparedImages = [];
      for (let i = 0; i < options.fileArray.length; i++) {
        this.debug("Data Length " + options.fileArray[i].data.length);
        let rawImage = options.fileArray[i].data;
        this.debug("Image Length " + rawImage.length);
        if (rawImage.length === 0) {
          this.debug("Warning: File is empty");
          preparedImages.push(null);
          continue;
        }
        rawImage = await this._updateImageFlashParams(rawImage, options.fileArray[i].address, options.flashMode, options.flashFreq, resolvedFlashSize);
        preparedImages.push(padTo(rawImage, 4));
      }
      if (this.IS_STUB === true && options.eraseAll === true) {
        await this.eraseFlash();
      }
      let image, address;
      for (let i = 0; i < options.fileArray.length; i++) {
        const prepared = preparedImages[i];
        if (!prepared) {
          continue;
        }
        image = prepared;
        address = options.fileArray[i].address;
        const calcmd5 = options.calculateMD5Hash ? options.calculateMD5Hash(image) : this.toHex(md5(image));
        this.debug("Image MD5 " + calcmd5);
        const uncsize = image.length;
        let blocks;
        if (options.compress) {
          const compressedImage = (0, import_pako.deflate)(image, { level: 9 });
          image = compressedImage;
          blocks = await this.flashDeflBegin(uncsize, image.length, address);
        } else {
          blocks = await this.flashBegin(uncsize, address);
        }
        let seq = 0;
        let bytesSent = 0;
        const totalBytes = uncsize;
        if (options.reportProgress)
          options.reportProgress(i, 0, totalBytes);
        let d = /* @__PURE__ */ new Date();
        const t1 = d.getTime();
        let timeout = 5e3;
        const inflate = new import_pako.Inflate({ chunkSize: 1 });
        let totalLenUncompressed = 0;
        inflate.onData = function(chunk) {
          totalLenUncompressed += chunk.byteLength;
        };
        let imageOffset = 0;
        while (imageOffset < image.length) {
          this.debug("Write loop " + address + " " + seq + " " + blocks);
          this.info("Writing at 0x" + (address + (options.compress ? totalLenUncompressed : bytesSent)).toString(16) + "... (" + Math.floor(100 * (seq + 1) / blocks) + "%)");
          const blockSize = Math.min(this.FLASH_WRITE_SIZE, image.length - imageOffset);
          const block = image.slice(imageOffset, imageOffset + blockSize);
          const isLastBlock = imageOffset + blockSize >= image.length;
          if (options.compress) {
            const lenUncompressedPrevious = totalLenUncompressed;
            inflate.push(block, isLastBlock);
            const blockUncompressed = totalLenUncompressed - lenUncompressedPrevious;
            let blockTimeout = 3e3;
            if (this.timeoutPerMb(this.ERASE_WRITE_TIMEOUT_PER_MB, blockUncompressed) > 3e3) {
              blockTimeout = this.timeoutPerMb(this.ERASE_WRITE_TIMEOUT_PER_MB, blockUncompressed);
            }
            if (this.IS_STUB === false) {
              timeout = blockTimeout;
            }
            await this.flashDeflBlock(block, seq, timeout);
            if (this.IS_STUB) {
              timeout = blockTimeout;
            }
          } else {
            let dataToSend = block;
            if (block.length < this.FLASH_WRITE_SIZE) {
              dataToSend = new Uint8Array(this.FLASH_WRITE_SIZE).fill(255);
              dataToSend.set(block);
            }
            let blockTimeout = 3e3;
            if (this.timeoutPerMb(this.ERASE_WRITE_TIMEOUT_PER_MB, dataToSend.length) > 3e3) {
              blockTimeout = this.timeoutPerMb(this.ERASE_WRITE_TIMEOUT_PER_MB, dataToSend.length);
            }
            if (this.IS_STUB === false) {
              timeout = blockTimeout;
            }
            await this.flashBlock(dataToSend, seq, timeout);
            if (this.IS_STUB) {
              timeout = blockTimeout;
            }
          }
          bytesSent += block.length;
          imageOffset += blockSize;
          seq++;
          if (options.reportProgress) {
            options.reportProgress(i, options.compress ? totalLenUncompressed : bytesSent, totalBytes);
          }
        }
        if (this.IS_STUB) {
          if (options.compress) {
            await this.flashDeflFinish(false, timeout);
          } else {
            await this.flashFinish(false, timeout);
          }
        }
        d = /* @__PURE__ */ new Date();
        const t = d.getTime() - t1;
        if (options.compress) {
          this.info("Wrote " + uncsize + " bytes (" + bytesSent + " compressed) at 0x" + address.toString(16) + " in " + t / 1e3 + " seconds.");
        } else {
          this.info("Wrote " + bytesSent + " bytes at 0x" + address.toString(16) + " in " + t / 1e3 + " seconds.");
        }
        this.info("File  md5: " + calcmd5);
        if (!this.canVerifyWrittenFlashMd5()) {
          if (this.secureDownloadMode) {
            this.info("Cannot verify written data if encrypted or in secure download mode.");
          } else {
            this.debug("Skipping MD5 verification: SPI_FLASH_MD5 is not supported by the ESP8266 ROM.");
          }
        } else {
          const flashMd5 = await this.flashMd5sum(address, uncsize);
          this.info("Flash md5: " + flashMd5);
          if (flashMd5 !== calcmd5) {
            throw new ESPError("MD5 of file does not match data in flash!");
          }
          this.info("Hash of data verified.");
        }
      }
      this.info("Leaving...");
    }
    /**
     * Read SPI flash manufacturer and device id.
     */
    async flashId() {
      this.debug("flash_id");
      const flashid = await this.readFlashId();
      this.info("Manufacturer: " + (flashid & 255).toString(16));
      const flidLowbyte = flashid >> 16 & 255;
      this.info("Device: " + (flashid >> 8 & 255).toString(16) + flidLowbyte.toString(16));
      this.info("Detected flash size: " + this.DETECTED_FLASH_SIZES[flidLowbyte]);
    }
    /**
     * Detect attached flash size from the SPI flash ID.
     * @returns {Promise<string | undefined>} Detected size string, or undefined if the flash ID could not be read / mapped.
     */
    async detectFlashSize() {
      this.debug("detectFlashSize");
      const flashid = await this.readFlashId();
      const sizeId = flashid >> 16 & 255;
      const flashSizeStr = this.DETECTED_FLASH_SIZES[sizeId];
      if (!flashSizeStr) {
        this.info("Could not auto-detect Flash size");
        return void 0;
      }
      this.info("Auto-detected Flash size: " + flashSizeStr);
      return flashSizeStr;
    }
    /**
     * Soft reset the device chip. Soft reset with run user code is the closest.
     * @param {boolean} stayInBootloader Flag to indicate if to stay in bootloader
     */
    async softReset(stayInBootloader) {
      if (!this.IS_STUB) {
        if (stayInBootloader) {
          return;
        }
        await this.flashBegin(0, 0);
        await this.flashFinish(false);
      } else if (this.chip.CHIP_NAME != "ESP8266") {
        throw new ESPError("Soft resetting is currently only supported on ESP8266");
      } else {
        if (stayInBootloader) {
          await this.flashBegin(0, 0);
          await this.flashFinish(true);
        } else {
          await this.command(this.ESP_RUN_USER_CODE, void 0, void 0, false);
        }
      }
    }
    /**
     * Execute this function to execute after operation reset functions.
     * @param {After} mode After operation mode. Default is 'hard_reset'.
     * @param { boolean } usingUsbOtg For 'hard_reset'. When omitted, detected via usesUsbOtg()
     * @param {string} sequenceString For 'custom_reset' to specify the custom reset sequence string
     */
    async after(mode = "hard_reset", usingUsbOtg, sequenceString) {
      switch (mode) {
        case "hard_reset": {
          const usbOtg = usingUsbOtg !== null && usingUsbOtg !== void 0 ? usingUsbOtg : await this.usesUsbOtg();
          if (usbOtg && !this.secureDownloadMode && this.chip.USB_OTG_SUPPORTED && typeof this.chip.watchdogReset === "function") {
            await this.chip.watchdogReset(this);
            break;
          }
          if (this.resetConstructors.hardReset) {
            this.info("Hard resetting via RTS pin...");
            const hardReset = this.resetConstructors.hardReset(this.transport, usbOtg);
            await hardReset.reset();
          }
          break;
        }
        case "soft_reset":
          this.info("Soft resetting...");
          await this.softReset(false);
          break;
        case "no_reset_stub":
          this.info("Staying in flasher stub.");
          break;
        case "custom_reset":
          if (!sequenceString) {
            this.info("Custom reset sequence not provided, doing nothing.");
          }
          if (!this.resetConstructors.customReset) {
            this.info("Custom reset constructor not available, doing nothing.");
          }
          if (this.resetConstructors.customReset && sequenceString) {
            this.info("Custom resetting using sequence " + sequenceString);
            const customReset = this.resetConstructors.customReset(this.transport, sequenceString);
            await customReset.reset();
          }
          break;
        default:
          this.info("Staying in bootloader.");
          if (this.IS_STUB) {
            this.softReset(true);
          }
          break;
      }
    }
  };

  // node_modules/esptool-js/lib/index.js
  init_rom();

  // server/browser/esp.js
  var plain = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");
  globalThis.loadEsp = async (port, image, p, say, log) => {
    let helper = p.helper !== false;
    for (let tries = 1; ; tries++) {
      const transport = new Transport(port, false);
      const loader = new ESPLoader({ transport, baudrate: helper ? p.baud : 115200, romBaudrate: 115200, terminal: { clean() {
      }, writeLine: log, write: log } });
      const start = loader.runStub.bind(loader);
      let asked = false, on = false;
      loader.runStub = async () => {
        if (!helper) return loader.chip;
        asked = true;
        return start();
      };
      const detect = loader.detectChip.bind(loader);
      loader.detectChip = async (...args) => {
        await detect(...args);
        if (loader.chip && loader.chip.CHIP_NAME !== "ESP32" && !Object.hasOwn(Object.getPrototypeOf(loader.chip), "getChipRevision")) loader.chip.getChipRevision = void 0;
      };
      try {
        say("connect", 0);
        await loader.main();
        on = true;
        if (!helper) {
          loader.FLASH_WRITE_SIZE = 1024;
          const send = loader.checkCommand.bind(loader);
          loader.checkCommand = (what, op, data, ...rest) => send(what, op, op === loader.ESP_FLASH_BEGIN && loader.chip.CHIP_NAME === "ESP32" ? data.slice(0, 16) : data, ...rest);
          await loader.flashSpiAttach(0);
        }
        const found = loader.chip.CHIP_NAME;
        if (plain(found) !== plain(p.chip)) throw new globalThis.LoadError("This board has an " + found + ", and the firmware is for an " + p.chip + ". Nothing was written.");
        await loader.writeFlash({
          fileArray: [{ data: image, address: p.at }],
          flashMode: p.mode,
          flashFreq: p.freq,
          flashSize: p.size,
          eraseAll: false,
          compress: helper,
          reportProgress: (_, done, total) => say("write", done / total)
        });
        say("start", 1);
        await loader.after("hard_reset");
        return { checked: true };
      } catch (e) {
        if (on || e instanceof globalThis.LoadError) throw e;
        log("not connected: " + (e && e.message || e));
        if (!asked && tries < 4) continue;
        if (!asked) throw new globalThis.LoadError("The board did not answer. Hold its BOOT button, tap RESET (EN), let go of BOOT, then press Load again. Close any other program that has the board's port open, such as a serial monitor.");
        helper = false;
      } finally {
        try {
          await transport.disconnect();
        } catch {
        }
      }
    }
  };
})();
