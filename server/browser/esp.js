// Loads an ESP32 from the browser over its serial port (Web Serial), by Espressif's own esptool-js. `npm run load-esp`
// bundles it into server/src/espjs.ts; server/src/loader.ts puts it in the page of an ESP32 board.
import { ESPLoader, Transport } from "esptool-js";

const plain = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Puts `image` at `at` in the flash of the board on `port`, as Zephyr's own `west flash` does with esptool. A chip that
 * is not the one the firmware was built for is refused before anything is written. The board's own MD5 of what it holds
 * is compared with the file's.
 */
globalThis.loadEsp = async (port, image, p, say, log) => {
  /* Espressif's helper program makes loading faster. Where it does not start, the chip's own loader does the same without it. */
  let helper = p.helper !== false;
  for (let tries = 1; ; tries++) {
    const transport = new Transport(port, false);
    const loader = new ESPLoader({ transport, baudrate: helper ? p.baud : 115200, romBaudrate: 115200, terminal: { clean() {}, writeLine: log, write: log } });
    const start = loader.runStub.bind(loader);
    let asked = false, on = false;
    loader.runStub = async () => { if (!helper) return loader.chip; asked = true; return start(); };
    const detect = loader.detectChip.bind(loader);
    loader.detectChip = async (...args) => {
      await detect(...args);
      /* A chip that has no such question of its own is asked the first ESP32's, at an address it does not have. */
      if (loader.chip && loader.chip.CHIP_NAME !== "ESP32" && !Object.hasOwn(Object.getPrototypeOf(loader.chip), "getChipRevision")) loader.chip.getChipRevision = undefined;
    };
    try {
      say("connect", 0);
      await loader.main();
      on = true;
      if (!helper) {
        /* What the chips' own loader takes, as Espressif's command-line esptool sends it: 1 KB at a time, and on the ESP32 a shorter request to begin. */
        loader.FLASH_WRITE_SIZE = 0x400;
        const send = loader.checkCommand.bind(loader);
        loader.checkCommand = (what, op, data, ...rest) => send(what, op, op === loader.ESP_FLASH_BEGIN && loader.chip.CHIP_NAME === "ESP32" ? data.slice(0, 16) : data, ...rest);
        await loader.flashSpiAttach(0);
      }
      const found = loader.chip.CHIP_NAME;
      if (plain(found) !== plain(p.chip)) throw new globalThis.LoadError("This board has an " + found + ", and the firmware is for an " + p.chip + ". Nothing was written.");
      await loader.writeFlash({
        fileArray: [{ data: image, address: p.at }], flashMode: p.mode, flashFreq: p.freq, flashSize: p.size, eraseAll: false, compress: helper,
        reportProgress: (_, done, total) => say("write", done / total),
      });
      say("start", 1);
      await loader.after("hard_reset");
      return { checked: true };
    } catch (e) {
      if (on || e instanceof globalThis.LoadError) throw e;
      log("not connected: " + ((e && e.message) || e));
      if (!asked && tries < 4) continue;
      if (!asked) throw new globalThis.LoadError("The board did not answer. Hold its BOOT button, tap RESET (EN), let go of BOOT, then press Load again. Close any other program that has the board's port open, such as a serial monitor.");
      helper = false;
    } finally { try { await transport.disconnect(); } catch { /* already gone */ } }
  }
};
