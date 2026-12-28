import { inflateRawSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { contactSheet, parseScreen, partsDrawnOn, shieldInTheWay, shieldsNamed, lvglInColour, SCREEN_LIMIT_BYTES, SCREEN_LVGL, screenLines, screenOverlay, screenRun, type Drawn } from "./screen.js";
import { benchData } from "./page.js";
import { checkSignals, type SignalRun } from "./signals.js";

/** The recorder's file, as the run writes it: a 4x2 screen on which whole pictures of one colour are drawn. */
const file = (pictures: [us: number, colour: [number, number, number], on?: 0 | 1][], extra = ""): Buffer =>
  Buffer.concat([Buffer.from("@size 0 4 2\n"), ...pictures.map(([us, c, on = 1]) => Buffer.concat([Buffer.from(`@s 0 ${us} 0 0 4 2 ${on}\n`), Buffer.from(Array.from({ length: 8 }, () => c).flat())])), Buffer.from(extra)]);
const RED: [number, number, number] = [255, 0, 0], BLUE: [number, number, number] = [0, 0, 255], BLACK: [number, number, number] = [0, 0, 0];
const drawn = (f: Buffer, seconds = 5): Drawn => parseScreen(f, seconds)[0]!;
const runOf = (d: Drawn, more: Partial<SignalRun> = {}): SignalRun => ({ seconds: 5, pins: [], inputs: [], lines: [], screens: [screenRun(d)!], ...more });

describe("what a program draws", () => {
  it("is read back as pictures with their times, and a file cut short gives what is whole in it", () => {
    const f = file([[0, RED], [1_000_000, BLUE]]);
    expect(drawn(f).changes.map((c) => c.ms)).toEqual([0, 1000]);
    expect(drawn(f.subarray(0, f.length - 5)).changes).toHaveLength(1);
    // A rectangle that does not fit the screen is no picture: nothing after it is trusted.
    expect(drawn(Buffer.concat([f, Buffer.from("@s 0 2000000 3 0 4 2 1\n"), Buffer.alloc(24)])).changes).toHaveLength(2);
  });
  it("counts a picture only when what a person would see changed", () => {
    const s = screenRun(drawn(file([[0, BLACK], [100_000, RED], [200_000, RED], [300_000, BLUE]])))!;
    expect(s).toMatchObject({ at: [100, 300], drawn: 4, firstMs: 100 });
  });
  it("says a panel that was drawn on and never turned on is dark", () => {
    const s = screenRun(drawn(file([[0, RED, 0], [1000, BLUE, 0]])))!;
    expect(s).toMatchObject({ at: [], dark: true });
    expect(screenLines([s])[0]).toMatch(/DARK for the whole run.*display_blanking_off/);
  });
  it("is packed so that the page puts each picture together from the one before", () => {
    const { frames } = screenRun(drawn(file([[0, RED], [1000, BLUE], [2000, RED]])))!;
    expect(frames!.palette).toBe("ff00000000ff");
    const raw = inflateRawSync(Buffer.from(frames!.data, "base64"));
    const cur = Buffer.alloc(8); const seen: number[] = [];
    for (let i = 0; i < 3; i++) { for (let k = 0; k < 8; k++) cur[k]! ^= raw[8 * i + k]!; seen.push(cur[7]!); }
    expect(seen).toEqual([0, 1, 0]);
  });
  it("is laid out in one picture for the agent to look at", () => {
    const c = contactSheet(drawn(file([[0, RED], [1_000_000, BLUE]])))!;
    expect(c.at).toEqual([0, 1000]);
    expect(c.png.subarray(1, 4).toString()).toBe("PNG");
    const width = c.png.readUInt32BE(16), idat = c.png.indexOf("IDAT");
    const rows = inflateSync(c.png.subarray(idat + 4, idat + 4 + c.png.readUInt32BE(idat - 4)));
    expect([...rows.subarray((3 * width + 1) * 10 + 1 + 3 * 10, (3 * width + 1) * 10 + 1 + 3 * 11)]).toEqual(RED);
    expect(contactSheet(drawn(file([[0, BLACK]])))).toBeUndefined();
  });
});

describe("the size of the screen a run pretends to have", () => {
  const overlay = `/ { chosen { zephyr,display = &oled; }; aliases { led-strip = &ring; }; };
&i2c0 { oled: ssd1306@3c { compatible = "solomon,ssd1306fb"; reg = <0x3c>; width = <128>; height = <32>; }; };
&spi0 { ring: ws2812@0 { compatible = "worldsemi,ws2812-spi"; chain-length = <12>; }; };`;
  it("is what the project's overlay for the person's board says, under the names it uses", () => {
    const on = partsDrawnOn([{ name: "boards/rpi_pico.overlay", text: overlay }]);
    expect(on.screen).toMatchObject({ width: 128, height: 32, mono: true });
    expect(on.strip).toMatchObject({ length: 12 });
    const text = screenOverlay(on.screen!, on.screenLabels, on.strip!.length, on.stripLabels);
    expect(text).toMatch(/oled:/);
    expect(text).toContain("chain-length = <12>");
  });
  it("is that of the display shield its CMakeLists.txt names, on whatever condition", () => {
    expect(shieldsNamed('# set(SHIELD old_one)\nif(NOT BOARD MATCHES "native_sim")\n  set(SHIELD arduino_giga_display_shield)\nendif()\nfind_package(Zephyr)')).toEqual(["arduino_giga_display_shield"]);
    expect(shieldsNamed('list(APPEND SHIELD "tft_a" relay_b)\nset(SHIELD ../../etc)')).toEqual(["tft_a", "relay_b", "etc"]);
    expect(shieldsNamed("find_package(Zephyr)")).toEqual([]);
    const said = shieldInTheWay("-- Board: native_sim\n-- Shield(s): arduino_giga_display_shield\ndevicetree error: undefined node label");
    expect(said).toContain("set(SHIELD arduino_giga_display_shield)");
    expect(shieldInTheWay("devicetree error: undefined node label")).toBeUndefined();
  });
  it("is in colour for LVGL drawing in colour", () => {
    expect(lvglInColour("CONFIG_DISPLAY=y\nCONFIG_LVGL=y\n")).toBe(true);
    expect([lvglInColour("CONFIG_LVGL=y\nCONFIG_LV_COLOR_DEPTH_1=y\n"), lvglInColour("CONFIG_LVGL=y\nCONFIG_LV_Z_BITS_PER_PIXEL=1\n"), lvglInColour("# CONFIG_LVGL=y\n"), lvglInColour("")]).toEqual([false, false, false, false]);
    expect(SCREEN_LVGL.mono).toBe(false);
  });
  it("is nothing where no file names a screen", () => expect(partsDrawnOn([{ name: "boards/x.overlay", text: "&uart0 { status = \"okay\"; };" }]).screen).toBeUndefined());
});

describe("checks of the screen", () => {
  const run = runOf(drawn(file([[0, RED], [1_000_000, BLUE], [2_000_000, RED], [3_000_000, BLUE]])), { inputs: [{ name: "sw0", ms: 0, level: 0 }, { name: "sw0", ms: 1950, level: 1 }, { name: "sw0", ms: 2500, level: 0 }] });
  const one = (c: object, r = run) => checkSignals(r, [c as never])[0]!;
  it("measure when the picture changed", () => {
    expect(one({ screen: "display", measure: "interval_ms", expect: 1000 })).toMatchObject({ pass: true, measured: { mean: 1000 } });
    expect(one({ screen: "display", measure: "interval_ms", expect: 500 }).pass).toBe(false);
    expect(one({ screen: "display", measure: "changes", expect: 4 }).pass).toBe(true);
    expect(one({ screen: "display", measure: "changes", fromMs: 500, toMs: 2500, expect: 2 }).pass).toBe(true);
    expect(one({ screen: "display", measure: "first_ms", op: "<=", expect: 100 }).pass).toBe(true);
    expect(one({ screen: "display", measure: "delay_ms", after: "sw0", op: "<=", expect: 100 })).toMatchObject({ pass: true, measured: { mean: 50 } });
  });
  it("find nothing to measure where nothing was drawn, and do not judge past what was recorded", () => {
    expect(one({ screen: "strip", measure: "first_ms", expect: 0 }).text).toMatch(/^FAIL .*drew nothing on the pretend LED strip/);
    expect(one({ screen: "display", measure: "duty_percent", expect: 5 }).text).toMatch(/not a measure of the screen/);
    const full = runOf(drawn(file([[0, RED], [1_000_000, BLUE]], "@full 1500000\n")));
    expect(one({ screen: "display", measure: "changes", expect: 2 }, full)).toMatchObject({ pass: false, notJudged: true });
    expect(one({ screen: "display", measure: "changes", toMs: 1500, expect: 2 }, full).pass).toBe(true);
  });
  it("go into the page with the pictures the run kept", () => {
    const d = benchData({ evidence: "E1", run, checks: [] }, "");
    expect(d.v).toMatchObject([{ n: "screen", w: 4, h: 2, at: [0, 1000, 2000, 3000], p: "ff00000000ff" }]);
  });
});

describe("what the recorder keeps", () => {
  it("holds three seconds of a full 480x800 screen redrawn 60 times a second", () => {
    expect(SCREEN_LIMIT_BYTES).toBeGreaterThanOrEqual(3 * 60 * 480 * 800 * 3);
  });
});
