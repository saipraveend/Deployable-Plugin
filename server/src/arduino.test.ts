import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { arduinoBoard, arduinoInstallCommands, arduinoMissing, coreListed, detectBuildSystem, planBuild, planFlash, saysCoreMissing, sketchFile } from "./build.js";
import { catalogue } from "./boards.js";
import { readEvidence } from "./canvas.js";
import { Engine } from "./engine.js";
import { buildMcp, type BridgeOptions } from "./server.js";
import { writeTarget } from "./target.js";

/**
 * Arduino sketches, built and uploaded with arduino-cli. No real arduino-cli is used here: a stand-in on the PATH
 * writes down the arguments it was given, so these tests show what Deployable asks of the tool and what it says when
 * the tool or a board's core is not there. Nothing here has built a real sketch or programmed a real board.
 */

const tmp = (name: string) => mkdtempSync(path.join(os.tmpdir(), `deployable-${name}-`));
const script = (file: string, body: string) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`); chmodSync(file, 0o755); return file; };
const saved = { ...process.env };
// A PATH without any arduino-cli this computer may have.
const cleanPath = (saved.PATH ?? "").split(path.delimiter).filter((d) => !existsSync(path.join(d, "arduino-cli")) && !existsSync(path.join(d, "pio"))).join(path.delimiter);
let home: string;
beforeEach(() => { home = tmp("arduino-home"); process.env.PATH = cleanPath; });
afterEach(() => { for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env, saved); });

/** A sketch folder named blink, holding blink.ino. */
const sketch = (name = "blink", file = `${name}.ino`) => {
  const dir = path.join(tmp("sketch"), name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, file), "void setup() { pinMode(LED_BUILTIN, OUTPUT); }\nvoid loop() { digitalWrite(LED_BUILTIN, !digitalRead(LED_BUILTIN)); delay(500); }\n");
  return dir;
};
/** The stand-in: every call's arguments go to a log; `core list` prints the cores given; compile writes a firmware file where the real one does. */
const fakeCli = (cores: string[], compile = 'mkdir -p "${@: -1}/build/arduino.avr.uno" && echo hex > "${@: -1}/build/arduino.avr.uno/blink.ino.hex"; echo "Sketch uses 924 bytes (2%) of program storage space."') => {
  const log = path.join(home, "calls.log");
  script(path.join(home, "bin", "arduino-cli"), `printf '%s\\n' "$*" >> "${log}"
case "$1 $2" in
  "core list") printf 'ID          Installed Latest Name\\n'; ${cores.map((c) => `printf '${c}  1.8.6     1.8.6  Boards\\n'`).join("; ") || "true"};;
  "compile "*) ${compile};;
  "upload "*) echo "avrdude done.  Thank you.";;
  "version "*|"version") echo "arduino-cli  Version: 1.0.0";;
esac`);
  process.env.PATH = `${path.join(home, "bin")}${path.delimiter}${process.env.PATH}`;
  // Asking the tool for its version (kept with a recorded build) is not part of what a build or an upload asks of it.
  return () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter((l) => l !== "version") : []);
};
const engine = () => new Engine({ instruments: [], allowFlash: true, allowScpiWrite: false });

describe("a board, as arduino-cli names it", () => {
  it.each([
    ["uno", "arduino:avr:uno"], ["Arduino Uno", "arduino:avr:uno"], ["Arduino_Uno_R3", "arduino:avr:uno"], ["nano", "arduino:avr:nano"], ["Mega 2560", "arduino:avr:mega"],
    ["Arduino Uno R4 WiFi", "arduino:renesas_uno:unor4wifi"], ["uno r4", "arduino:renesas_uno:minima"], ["Nano Every", "arduino:megaavr:nona4809"], ["nano 33 ble", "arduino:mbed_nano:nano33ble"],
    ["leonardo", "arduino:avr:leonardo"], ["ESP32", "esp32:esp32:esp32"], ["esp32-s3", "esp32:esp32:esp32s3"], ["ESP32 DevKit", "esp32:esp32:esp32"], ["esp8266", "esp8266:esp8266:nodemcuv2"],
    ["Raspberry Pi Pico W", "rp2040:rp2040:rpipicow"], ["pico", "rp2040:rp2040:rpipico"], ["Teensy 4.1", "teensy:avr:teensy41"], ["arduino:samd:mkrwifi1010", "arduino:samd:mkrwifi1010"],
  ])("%s is %s", (name, fqbn) => expect(arduinoBoard(name)?.fqbn).toBe(fqbn));
  it("carries the core to install, and the index to get it from where Arduino's own does not list it", () => {
    expect(arduinoBoard("uno")).toEqual({ fqbn: "arduino:avr:uno", core: "arduino:avr" });
    expect(arduinoBoard("esp32")).toMatchObject({ core: "esp32:esp32", url: expect.stringMatching(/^https:\/\/espressif\.github\.io\/.*package_esp32_index\.json$/) });
    expect(arduinoInstallCommands(arduinoBoard("esp32"), false)).toEqual([expect.stringMatching(/^arduino-cli core update-index --additional-urls https:/), expect.stringMatching(/^arduino-cli core install esp32:esp32 --additional-urls https:/)]);
  });
  it("is not guessed for a name that is not known, or one that could be read as an option", () => {
    expect(arduinoBoard("my custom board")).toBeUndefined();
    expect(arduinoBoard("--config-file=/etc/passwd")).toBeUndefined();
    expect(arduinoBoard(undefined)).toBeUndefined();
  });
});

describe("the commands for a sketch", () => {
  it("a folder with a .ino file is an Arduino sketch, unless PlatformIO has it", () => {
    const dir = sketch();
    expect(sketchFile(dir)).toBe("blink.ino");
    expect(detectBuildSystem(dir)).toBe("arduino-cli");
    writeFileSync(path.join(dir, "platformio.ini"), "[env:uno]\n");
    expect(detectBuildSystem(dir)).toBe("platformio");
    expect(detectBuildSystem(tmp("empty"))).toBeUndefined();
  });
  it("build is arduino-cli compile for the board, with the firmware kept in the sketch's build folder", () => {
    const dir = sketch();
    expect(planBuild("build", { system: "arduino-cli", board: "Arduino Uno" }, dir)).toEqual([{ cmd: "arduino-cli", args: ["compile", "--fqbn", "arduino:avr:uno", "--export-binaries", dir] }]);
    expect(planBuild("build", { system: "arduino-cli", board: "esp32" }, dir)[0]).toMatchObject({ args: ["compile", "--fqbn", "esp32:esp32:esp32", "--export-binaries", "--additional-urls", expect.stringContaining("package_esp32_index.json"), dir] });
    expect(planBuild("clean", { system: "arduino-cli" }, dir)).toEqual([{ removeDir: "build" }]);
  });
  it("flash is arduino-cli upload of that build, to the port given", () => {
    const dir = sketch();
    expect(planFlash({ system: "arduino-cli", board: "uno", port: "/dev/ttyACM0" }, dir)).toEqual([{ cmd: "arduino-cli", args: ["upload", "--fqbn", "arduino:avr:uno", "-p", "/dev/ttyACM0", "--input-dir", path.join(dir, "build", "arduino.avr.uno"), dir] }]);
    expect(() => planFlash({ system: "arduino-cli", board: "uno", port: "--flag" }, dir)).toThrow(/Invalid port/);
  });
  it("says what is missing: a board, a sketch, or a sketch file named after its folder", () => {
    expect(() => planBuild("build", { system: "arduino-cli" }, sketch())).toThrow(/built for one board, and none was named.*Pass board: a common name \(uno, nano/s);
    expect(() => planBuild("build", { system: "arduino-cli", board: "frobnicator 9" }, sketch())).toThrow(/"frobnicator 9" is not a board name/);
    const empty = path.join(tmp("sketch"), "blink");
    mkdirSync(empty);
    expect(() => planBuild("build", { system: "arduino-cli", board: "uno" }, empty)).toThrow(/There is no sketch in .* Write it as blink\.ino/);
    expect(() => planBuild("build", { system: "arduino-cli", board: "uno" }, sketch("blink", "main.ino"))).toThrow(/Rename the file to blink\.ino/);
    expect(() => planBuild("test", { system: "arduino-cli", board: "uno" }, sketch())).toThrow(/^NOT SUPPORTED BY DEPLOYABLE: running tests of an Arduino sketch/);
  });
  it("reads what arduino-cli says about its cores", () => {
    expect(coreListed("ID          Installed Latest Name\narduino:avr 1.8.6     1.8.6  Arduino AVR Boards\n", "arduino:avr")).toBe(true);
    expect(coreListed("ID          Installed Latest Name\narduino:avr 1.8.6     1.8.6  Arduino AVR Boards\n", "arduino:samd")).toBe(false);
    expect(coreListed("No platforms installed.\n", "arduino:avr")).toBe(false);
    expect(saysCoreMissing("Error during build: Platform 'arduino:avr' not found: platform not installed")).toBe(true);
    expect(saysCoreMissing("sketch.ino:3:1: error: expected ';' before '}' token")).toBe(false);
  });
});

describe("building and uploading a sketch through the engine, with a stand-in arduino-cli", () => {
  it("without arduino-cli: NOT SUPPORTED ON THIS MACHINE YET, with the exact commands, a way on, and nothing recorded", async () => {
    const dir = sketch();
    const r = await engine().build(dir, { system: "arduino-cli", board: "uno" });
    expect(r.ok).toBe(false);
    expect(r.evidence).toBeUndefined();
    expect(r.report).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE YET: building this Arduino sketch with arduino-cli \(it needs arduino-cli, which is not installed on this computer or not on its PATH\)\./);
    expect(r.report).toContain("  curl -fsSL https://raw.githubusercontent.com/arduino/arduino-cli/master/install.sh | BINDIR=$HOME/.local/bin sh");
    expect(r.report).toContain("  arduino-cli core update-index\n  arduino-cli core install arduino:avr");
    expect(r.report).toMatch(/\nCARRY ON: write the sketch as planned\. To run those commands: ask before installing anything/);
    expect(await readEvidence(dir)).toEqual([]);
    // Where Zephyr has the board, there is a way to a file for it on this machine.
    expect(r.report).not.toContain("written for Zephyr");
    if (catalogue()) expect((await engine().build(dir, { system: "arduino-cli", board: "arduino_giga_r1" })).report).toContain("the same program written for Zephyr builds here");
    const f = await engine().flash(dir, { system: "arduino-cli", board: "uno", port: "/dev/ttyACM0" });
    expect(f.report).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE YET: uploading this Arduino sketch with arduino-cli/);
    // What was not done is said by its own name: an upload that did not happen is not "did not build it".
    expect(f.report).toMatch(/tell the person Deployable did not upload it\.$/);
    expect(r.report).toMatch(/tell the person Deployable did not build it\.$/);
    expect(await readEvidence(dir)).toEqual([]);
  });
  it("with arduino-cli but not the board's core: the same form, naming the core, and no compile is tried", async () => {
    const calls = fakeCli(["arduino:avr"]);
    const dir = sketch();
    const r = await engine().build(dir, { system: "arduino-cli", board: "esp32" });
    expect(r.report).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE YET: building this Arduino sketch with arduino-cli \(the core esp32:esp32 for esp32:esp32:esp32 is not installed in arduino-cli here\)\./);
    expect(r.report).toMatch(/ {2}arduino-cli core install esp32:esp32 --additional-urls https:\/\/espressif\.github\.io/);
    expect(r.report).not.toContain("install.sh");
    expect(calls()).toEqual(["core list"]);
    expect(await readEvidence(dir)).toEqual([]);
  });
  it("with both: compiles for the board the plan named, lists the firmware file, and records a build (never a run on hardware)", async () => {
    const calls = fakeCli(["arduino:avr"]);
    const dir = sketch();
    await writeTarget(dir, { board: "Arduino_Uno", framework: "arduino" });
    const r = await engine().build(dir, {});
    expect(r.ok, r.report).toBe(true);
    expect(calls()).toEqual(["core list", `compile --fqbn arduino:avr:uno --export-binaries ${dir}`]);
    expect(r.report).toContain("Sketch uses 924 bytes");
    expect(r.report).toMatch(/Artifacts:\n {2}build\/arduino\.avr\.uno\/blink\.ino\.hex/);
    expect(r.evidence).toMatchObject({ kind: "build", level: "host", ok: true, detail: { system: "arduino-cli", board: "Arduino_Uno" } });
    expect(r.report).not.toMatch(/hardware|real board/i);
  });
  it("upload goes to the port given, for the plan's board, from the build folder", async () => {
    const calls = fakeCli(["arduino:avr"]);
    const dir = sketch();
    await writeTarget(dir, { board: "uno", framework: "arduino" });
    const r = await engine().flash(dir, { port: "/dev/ttyACM0" });
    expect(r.ok, r.report).toBe(true);
    expect(calls()).toEqual(["core list", `upload --fqbn arduino:avr:uno -p /dev/ttyACM0 --input-dir ${path.join(dir, "build", "arduino.avr.uno")} ${dir}`]);
  });
  it("a sketch that does not compile is a failed build, recorded, with the compiler's lines", async () => {
    fakeCli(["arduino:avr"], `echo "blink.ino:2:1: error: expected ';' before '}' token" >&2; exit 1`);
    const dir = sketch();
    const r = await engine().build(dir, { board: "uno" });
    expect(r.ok).toBe(false);
    expect(r.report).toContain("error: expected ';'");
    expect(r.evidence).toMatchObject({ kind: "build", ok: false });
  });
  it("arduino-cli saying at compile time that the core is missing is the same limit, not a failed build", async () => {
    fakeCli([], `echo "Error during build: Platform 'arduino:avr' not found: platform not installed" >&2; exit 1`);
    // The list could not be read (an old arduino-cli): the compile is tried, and its answer is read.
    script(path.join(home, "bin", "arduino-cli"), `case "$1" in core) exit 3;; compile) echo "Error during build: Platform 'arduino:avr' not found: platform not installed" >&2; exit 1;; esac`);
    const dir = sketch();
    const r = await engine().build(dir, { board: "uno" });
    expect(r.report).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE YET: .*the core arduino:avr for arduino:avr:uno is not installed/);
    expect(r.evidence).toBeUndefined();
  });
  it("a project planned as Arduino with no sketch written yet is still arduino-cli's, and says what to write", async () => {
    fakeCli(["arduino:avr"]);
    const dir = path.join(tmp("sketch"), "blink");
    mkdirSync(dir);
    await writeTarget(dir, { board: "uno", framework: "arduino" });
    await expect(engine().build(dir, {})).rejects.toThrow(/There is no sketch in .* Write it as blink\.ino/);
  });
});

describe("a PlatformIO project where pio is not installed", () => {
  it("is not built or uploaded, says how pio is installed, and records nothing", async () => {
    const dir = tmp("pio");
    writeFileSync(path.join(dir, "platformio.ini"), "[env:uno]\nplatform = atmelavr\nboard = uno\nframework = arduino\n");
    for (const r of [await engine().build(dir, {}), await engine().flash(dir, { port: "/dev/ttyACM0" })]) {
      expect(r.ok).toBe(false);
      expect(r.report).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE: .* this platformio project \(it needs pio, which is not installed on this computer or not on its PATH\)\./);
      expect(r.report).toContain("It is installed with: python3 -m pip install --user platformio");
      expect(r.report).toMatch(/\nCARRY ON: /);
      expect(r.evidence).toBeUndefined();
    }
    expect(await readEvidence(dir)).toEqual([]);
  });
  it("with pio there, build is pio run and upload is pio run -t upload to the port", async () => {
    const log = path.join(home, "pio.log");
    script(path.join(home, "bin", "pio"), `printf '%s\\n' "$*" >> "${log}"`);
    process.env.PATH = `${path.join(home, "bin")}${path.delimiter}${process.env.PATH}`;
    const dir = tmp("pio");
    writeFileSync(path.join(dir, "platformio.ini"), "[env:uno]\nplatform = atmelavr\nboard = uno\nframework = arduino\n");
    expect((await engine().build(dir, { environment: "uno" })).ok).toBe(true);
    expect((await engine().flash(dir, { environment: "uno", port: "/dev/ttyACM0" })).ok).toBe(true);
    expect(readFileSync(log, "utf8").trim().split("\n").filter((l) => l !== "--version")).toEqual(["run -e uno", "run -t upload -e uno --upload-port /dev/ttyACM0"]);
  });
});

describe("through the plugin's tools", () => {
  const base = (root: string, mount: string): BridgeOptions => ({ host: "127.0.0.1", port: 0, token: "test-token-123456", origins: [], workspaceDir: path.join(root, ".home", "workspaces"), instruments: [], allowFlash: true, allowScpiWrite: false, mounts: { default: mount }, defaultProject: "default", connector: true, lean: true, noSync: true });
  const bench = async () => {
    const root = tmp("arduino-bench");
    const dir = path.join(root, "blink");
    mkdirSync(dir, { recursive: true });
    const server = buildMcp(base(root, dir));
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: "test", version: "1" }, { capabilities: { elicitation: {} } });
    client.setRequestHandler(ElicitRequestSchema, async () => ({ action: "accept", content: { confirm: true } }));
    await client.connect(b);
    const call = async (name: string, args: Record<string, unknown>) => {
      const r = (await client.callTool({ name, arguments: args })) as { content: { type: string; text: string }[]; isError?: boolean };
      return { text: r.content.map((c) => c.text).join("\n"), isError: Boolean(r.isError) };
    };
    return { dir, call };
  };
  const PLAN = { request: "Arduino Uno sketch: blink the built-in LED every 500 ms.", stated: ['S1 | "Arduino Uno sketch: blink the built-in LED every 500 ms." | 500 ms'], values: [{ name: "BLINK_MS", value: "500", unit: "ms", from: "S1" }], requirements: [{ title: "Blink", statement: "The built-in LED changes level every BLINK_MS.", from: "S1", method: "manual" }], board: "Arduino Uno" };

  it("plan says arduino-cli builds the sketch; build without it is not an error and carries on; with it, the sketch is compiled", async () => {
    const { dir, call } = await bench();
    const p = await call("plan", PLAN);
    expect(p.isError, p.text).toBe(false);
    expect(p.text).toMatch(/verify runs the sketch on pretend pins, with this board's pin numbers, and builds it for the board where its Arduino tools are installed/);
    writeFileSync(path.join(dir, "blink.ino"), "void setup() {}\nvoid loop() {}\n");
    const none = await call("build", {});
    expect(none.isError, none.text).toBe(false);
    expect(none.text).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE YET: building this Arduino sketch with arduino-cli/);
    expect(none.text).toMatch(/\nCARRY ON: /);
    const noFlash = await call("flash", { port: "/dev/ttyACM0" });
    expect(noFlash.isError, noFlash.text).toBe(false);
    expect(noFlash.text).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE YET: uploading this Arduino sketch/);
    expect(noFlash.text).not.toContain("plan with board, then verify");
    const calls = fakeCli(["arduino:avr"]);
    const built = await call("build", {});
    expect(built.isError, built.text).toBe(false);
    expect(calls()).toContain(`compile --fqbn arduino:avr:uno --export-binaries ${dir}`);
    expect(built.text).toMatch(/\[Recorded as evidence E\d+: build, passed\]/);
  });
});
