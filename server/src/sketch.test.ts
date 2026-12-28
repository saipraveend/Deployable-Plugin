import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { codeOnly, drawnBy, makeSketch, numbersOf, pinsOf, sketchCpp, sketchOf, toChannels, toSketchNames, variantOf } from "./sketch.js";

const folder = async (files: Record<string, string>, name = "lamp") => {
  const dir = path.join(await mkdtemp(path.join(os.tmpdir(), "sketch-")), name);
  for (const [f, text] of Object.entries(files)) { await mkdir(path.dirname(path.join(dir, f)), { recursive: true }); await writeFile(path.join(dir, f), text); }
  return dir;
};
const LAMP = `// #define GHOST 7
#define POT A0
const int ledPin = 13;
const int buttonPin = 2, lampPin = 9;
int rows[] = {3, 4, 5};
void setup() {
  Serial.begin(9600);
  pinMode(ledPin, OUTPUT); pinMode(buttonPin, INPUT_PULLUP);
  for (int i = 0; i < 3; i++) pinMode(rows[i], OUTPUT);
  say("pinMode(12, OUTPUT)", 1);
}
void loop() { analogWrite(lampPin, analogRead(POT) / 4); if (digitalRead(buttonPin) == LOW) digitalWrite(ledPin, HIGH); }
void say(const char *what, int n) { Serial.println(what); }
`;

describe("an Arduino sketch", () => {
  const uno = variantOf("uno");
  it("is found by its .ino file, or as a PlatformIO project whose framework is Arduino", async () => {
    expect((await sketchOf(await folder({ "lamp.ino": LAMP, "more.ino": "" })))?.inos).toEqual(["lamp.ino", "more.ino"]);
    expect((await sketchOf(await folder({ "platformio.ini": "[env:a]\nboard = esp32dev\nframework = arduino\n", "src/main.cpp": "" })))?.board).toBe("esp32dev");
    expect(await sketchOf(await folder({ "platformio.ini": "[env:a]\nframework = espidf\n", "src/main.c": "" }))).toBeUndefined();
    expect(await sketchOf(await folder({ "src/main.c": "" }))).toBeUndefined();
  });
  it("has its pins read from its own constants, not from comments or strings", () => {
    const { pins, unread } = pinsOf(codeOnly(LAMP), uno);
    expect(unread).toBe(false);
    expect(pins.map((p) => `${p.name} ${p.called ?? ""}${p.pullup ? " pullup" : ""}`)).toEqual(["D2 buttonPin pullup", "D3 rows_0", "D4 rows_1", "D5 rows_2", "D9 lampPin", "D13 ledPin", "A0 POT"]);
  });
  it("says when a pin cannot be worked out from the text", () => {
    expect(pinsOf("void f(int p) { pinMode(p, OUTPUT); }", uno).unread).toBe(true);
  });
  it("numbers its pins as the board does", () => {
    expect(variantOf("esp32dev").led).toBe(2);
    expect(variantOf("rpi pico").analog[0]).toBe(26);
    expect(numbersOf("#define LED LED_BUILTIN\n", variantOf("pico")).get("LED")).toEqual([25]);
    expect(pinsOf("void loop() { analogRead(34); }", variantOf("esp32")).pins[0]!.name).toBe("D34");
    expect(pinsOf("void loop() { analogRead(0); }", uno).pins[0]!.name).toBe("A0");
  });
  it("gets a prototype for each function before the first, and keeps the person's line numbers", () => {
    const cpp = sketchCpp([{ file: "/x/lamp.ino", text: LAMP }]);
    expect(cpp).toContain("void say(const char *what, int n);");
    expect(cpp.indexOf("void say(const char *what, int n);")).toBeLessThan(cpp.indexOf("void setup() {"));
    // Line 6 of the file is where setup starts.
    expect(cpp).toContain('#line 6 "/x/lamp.ino"\nvoid setup() {');
    expect(cpp).not.toMatch(/if \([^)]*\);/);
  });
  it("gives no second default argument, and leaves control statements and class members alone", () => {
    const cpp = sketchCpp([{ file: "a.ino", text: "struct P { int x; int get() { return x; } };\nint twice(int a, int b = 2) { return a * b; }\nvoid setup() { if (twice(1)) { } }\nvoid loop() {}\n" }]);
    expect(cpp.match(/^.*\);$/gm)).toEqual(["void setup();", "void loop();"]);
  });
  it("tells its screen, its character display and its LED count to the pretend parts", () => {
    expect(drawnBy("#define W 128\n#define H 32\nAdafruit_SSD1306 display(W, H, &Wire, -1);", uno).screen).toMatchObject({ width: 128, height: 32, mono: true });
    expect(drawnBy("LiquidCrystal_I2C lcd(0x27, 20, 4);", uno)).toMatchObject({ lcd: true, screen: { width: 200, height: 64 } });
    expect(drawnBy("LiquidCrystal lcd(12, 11, 5, 4, 3, 2); void setup() { lcd.begin(16, 2); }", uno).screen).toMatchObject({ width: 160, height: 32 });
    expect(drawnBy("#define N 24\nAdafruit_NeoPixel ring(N, 6, NEO_GRB);", uno).leds).toBe(24);
    expect(drawnBy("FastLED.addLeds<WS2812B, 5, GRB>(leds, 60);", uno).leds).toBe(60);
  });
  it("is made into a program beside the project, without a change to the person's file", async () => {
    const dir = await folder({ "lamp.ino": LAMP });
    const m = await makeSketch(dir, "uno");
    if ("problem" in m) throw new Error(m.problem);
    expect(m.app).toBe(path.join(dir, ".deployable", "sketch"));
    expect(await readFile(path.join(dir, "lamp.ino"), "utf8")).toBe(LAMP);
    expect(m.overlay).toContain("D2: buttonPin { gpios = <&gpio0 2 GPIO_ACTIVE_LOW>");
    expect(await readFile(path.join(m.app, "prj.conf"), "utf8")).not.toMatch(/DISPLAY|LED_STRIP/);
    expect(toChannels(m, [{ name: "POT", atMs: 0, millivolts: 100 }, { name: "D2", atMs: 5, active: true }])).toEqual([{ name: "ain0", atMs: 0, millivolts: 100 }, { name: "D2", atMs: 5, active: true }]);
    const board = { pins: [{ name: "D9", also: ["lampPin"], port: "gpio0", device: "g", pin: 9, activeLow: false }], buses: [] };
    const run = toSketchNames(m, { seconds: 1, pins: [], inputs: [], lines: [], pwm: [{ name: "pwm_led9", ms: 1, periodUs: 2, pulseUs: 1 }], analog: [{ name: "ain0", ms: 0, mv: 5 }] }, board);
    expect([run.pwm![0]!.name, run.analog![0]!.name]).toEqual(["D9", "A0"]);
  });
  it("uses the project's own library, and says which header no library has", async () => {
    const dir = await folder({ "lamp.ino": '#include "Knob.h"\nvoid setup() {}\nvoid loop() {}\n', "lib/Knob/src/Knob.h": "", "lib/Knob/src/Knob.cpp": "", "lib/Knob/examples/x/x.cpp": "" });
    const m = await makeSketch(dir);
    if ("problem" in m) throw new Error(m.problem);
    const cmake = await readFile(path.join(m.app, "CMakeLists.txt"), "utf8");
    expect(cmake).toContain("lib/Knob/src/Knob.cpp");
    expect(cmake).not.toContain("examples");
    expect(await makeSketch(await folder({ "lamp.ino": "// #include <Old.h>\n#include <WiFi.h>\nvoid setup() {}\nvoid loop() {}\n" }))).toMatchObject({ notSupported: true, problem: expect.stringContaining("<WiFi.h>") });
  });
  it("needs setup() and loop()", async () => {
    expect(await makeSketch(await folder({ "lamp.ino": "int x;" }))).toMatchObject({ problem: expect.stringContaining("setup()") });
  });
});
