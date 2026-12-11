import { describe, expect, it } from "vitest";
import { parseCsv, parseVcd, readRecording } from "./recording.js";
import { checkSignals } from "./signals.js";

// A capture in the form sigrok and PulseView export: two channels, a 1 MHz sample clock.
const VCD = `$date Wed Dec  9 12:00:00 2026 $end
$version libsigrok 0.5.2 $end
$comment
  Acquisition with 2/8 channels at 1 MHz
$end
$timescale 1 us $end
$scope module libsigrok $end
$var wire 1 ! D0 $end
$var wire 1 " D1 $end
$var wire 8 # bus [7:0] $end
$upscope $end
$enddefinitions $end
#0
0!
1"
b00000000 #
#250000
1!
#500000
0!
#750000
1!
0"
#1000000
0!
#1250000
1!
#1500000
0!
#2000000
`;

describe("a recording from a logic analyser", () => {
  it("is read from VCD: one-bit signals, times in milliseconds, initial levels not counted as changes", () => {
    const run = parseVcd(VCD);
    expect(run.seconds).toBe(2);
    expect(run.pins.filter((p) => p.name === "D0").map((p) => [p.ms, p.level])).toEqual([[250, 1], [500, 0], [750, 1], [1000, 0], [1250, 1], [1500, 0]]);
    expect(run.pins.filter((p) => p.name === "D1")).toEqual([{ name: "D1", ms: 0, level: 1 }, { name: "D1", ms: 750, level: 0 }]);
    expect(run.pins.some((p) => p.name === "bus")).toBe(false);
  });
  it("is read from CSV with or without a heading row", () => {
    const run = parseCsv("Time [s],LED,BTN\n0.0,0,1\n0.25,1,1\n0.5,0,1\n0.75,1,0\n");
    expect(run.pins).toEqual([{ name: "BTN", ms: 0, level: 1 }, { name: "LED", ms: 250, level: 1 }, { name: "LED", ms: 500, level: 0 }, { name: "LED", ms: 750, level: 1 }, { name: "BTN", ms: 750, level: 0 }]);
    expect(parseCsv("0,0\n0.1,1\n").pins).toEqual([{ name: "channel0", ms: 100, level: 1 }]);
  });
  it("is judged by the same checks as a simulated run, under the project's own names", () => {
    const run = readRecording(VCD, { D0: "led0" });
    const r = checkSignals(run, [{ pin: "led0", measure: "period_ms", expect: 500 }, { pin: "led0", measure: "high_ms", expect: 250 }, { pin: "led0", measure: "period_ms", expect: 1000 }]);
    expect(r.map((x) => x.pass)).toEqual([true, true, false]);
  });
});

describe("a capture put in the project folder", () => {
  // From the QA run: saving a logic analyser's file beside the code made every earlier result out of date.
  it("does not change the fingerprint of the source", async () => {
    const { mkdtemp, writeFile } = await import("node:fs/promises");
    const os = await import("node:os"); const path = await import("node:path");
    const { fingerprint } = await import("./canvas.js");
    const dir = await mkdtemp(path.join(os.tmpdir(), "cap-"));
    await writeFile(path.join(dir, "main.c"), "int main(void){return 0;}\n");
    const before = await fingerprint(dir);
    await writeFile(path.join(dir, "cap.vcd"), "$timescale 1ms $end\n");
    await writeFile(path.join(dir, "capture.csv"), "Time [s],Channel 0\n0,0\n");
    expect(await fingerprint(dir)).toBe(before);
    await writeFile(path.join(dir, "main.c"), "int main(void){return 1;}\n");
    expect(await fingerprint(dir)).not.toBe(before);
  });
});
