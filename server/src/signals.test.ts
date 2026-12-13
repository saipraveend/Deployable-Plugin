import { describe, expect, it } from "vitest";
import { summarize } from "./build.js";
import { timelineText, checkSignals, measurePin, measurePwm, parseRun, pinsOfDts, pinsText, probeSource, runText, timelineSvg } from "./signals.js";

// Taken from a real build for Zephyr's native_sim board with Deployable's extra pins (7 December 2026).
const DTS = `
/ {
	aliases {
		eeprom-0 = &eeprom0;
		led0 = &led0;
		sw0 = &deployable_sw0;
	};
	chosen {
		zephyr,console = &uart0;
	};
	leds {
		compatible = "gpio-leds";
		led0: led_0 {
			gpios = < &gpio0 0x0 0x0 >;
			label = "Green LED";
		};
	};
	deployable_keys {
		compatible = "gpio-keys";
		deployable_sw0: button_0 {
			gpios = < &gpio0 0x8 0x11 >;
			label = "Button 0";
		};
	};
	gpio0: gpio_emul {
		status = "okay";
		compatible = "zephyr,gpio-emul";
		gpio-controller;
	};
	usart2: serial@40004400 {
		status = "okay";
		pinctrl-0 = < &usart2_tx_pa2 &usart2_rx_pa3 >;
	};
};`;

// The recorder's output of a real run: a blink every 250 ms, a counter each second, a button pressed at 1.5 s.
const OUTPUT = `*** Booting Zephyr OS build v4.1.0 ***
@t 0 @pin gpio_emul 0 0 1
@t 0 @in gpio_emul 8 0 1
@t 0 count=0 btn=0
@t 250000 @pin gpio_emul 0 250000 0
@t 500000 @pin gpio_emul 0 500000 1
@t 750000 @pin gpio_emul 0 750000 0
@t 1000000 @pin gpio_emul 0 1000000 1
@t 1000000 count=1 btn=0
@t 1250000 @pin gpio_emul 0 1250000 0
@t 1500000 @in gpio_emul 8 1500000 0
@t 1500000 @pin gpio_emul 0 1500000 1
@t 1750000 @pin gpio_emul 0 1750000 0
@t 2000000 @pin gpio_emul 0 2000000 1
@t 2000000 count=2 btn=1
plain line with no time

Stopped at 2.001s
`;

describe("pins by name from a generated board description", () => {
  const board = pinsOfDts(DTS);
  it("names each pin as the application does, with its port, number and active level", () => {
    expect(board.pins).toEqual([
      { name: "led0", also: ["led_0"], label: "Green LED", port: "gpio0", device: "gpio_emul", pin: 0, activeLow: false },
      { name: "sw0", also: ["deployable_sw0", "button_0"], label: "Button 0", port: "gpio0", device: "gpio_emul", pin: 8, activeLow: true },
    ]);
  });
  it("lists the pins the board gives each peripheral, and the console", () => {
    expect(board.buses).toEqual([{ peripheral: "usart2", pins: ["usart2_tx_pa2", "usart2_rx_pa3"] }]);
    expect(board.console).toBe("uart0");
    expect(pinsText(board)).toContain('sw0: gpio0 pin 8, active low ("Button 0")');
  });
});

describe("a project that points a board name at its own pin", () => {
  it("gives the name to the pin the alias points at, not to the board's node that still carries it as a label", () => {
    const dts = `/ {
	aliases {
		led0 = &red_led;
	};
	leds {
		led0: led_0 {
			gpios = < &gpio0 0x0 0x0 >;
		};
	};
	traffic_leds {
		red_led: red_led {
			gpios = < &gpio0 0x1 0x0 >;
		};
	};
	gpio0: gpio_emul {
	};
};`;
    expect(pinsOfDts(dts).pins.map((p) => [p.name, p.pin])).toEqual([["led_0", 0], ["led0", 1]]);
  });
});

describe("reading a simulated run", () => {
  const run = parseRun(OUTPUT, pinsOfDts(DTS), 2);
  it("separates pin changes, inputs and printed lines, each with its time", () => {
    expect(run.pins).toHaveLength(8);
    expect(run.pins[1]).toEqual({ name: "led0", ms: 250, level: 0 });
    expect(run.inputs).toEqual([{ name: "sw0", ms: 0, level: 0 }, { name: "sw0", ms: 1500, level: 1 }]);
    expect(run.lines).toEqual([{ ms: 0, text: "count=0 btn=0" }, { ms: 1000, text: "count=1 btn=0" }, { text: "plain line with no time" }]);
  });
  it("measures a pin", () => {
    const m = measurePin(run, "led0");
    expect(m.changes?.mean).toBe(8);
    expect(m.toggle_ms).toEqual({ mean: 250, min: 250, max: 250 });
    expect(m.period_ms?.mean).toBe(500);
    expect(m.duty_percent?.mean).toBe(50);
  });
  it("decides each check by arithmetic", () => {
    const r = checkSignals(run, [
      { pin: "led0", measure: "period_ms", expect: 500 },
      { pin: "led0", measure: "period_ms", expect: 1000 },
      { pin: "led0", measure: "toggle_ms", expect: 255 },
      { pin: "led0", measure: "toggle_ms", expect: 260, tolerancePercent: 5 },
      { line: "^count=", measure: "interval_ms", expect: 1000 },
      { line: "^count=", measure: "count", expect: 2 },
      { pin: "led0", measure: "changes", expect: 5, op: ">=" },
      { pin: "led0", measure: "delay_ms", after: "sw0", expect: 10, op: "<=" },
      { pin: "led0", measure: "first_low_ms", expect: 250 },
      { pin: "led0", measure: "first_high_ms", expect: 0, op: "<=" },
      { line: "^count=1", measure: "first_ms", expect: 1000 },
      { pin: "led9", measure: "period_ms", expect: 500 },
      { line: "(", measure: "count", expect: 1 },
    ]);
    expect(r.map((x) => x.pass)).toEqual([true, false, true, true, true, true, true, true, true, true, true, false, false]);
    expect(r[0]!.text).toBe("PASS pin led0 period_ms: measured 500, required 500 within 2 %");
    expect(r[1]!.text).toContain("FAIL");
    expect(r[11]!.text).toContain("nothing to measure");
  });
  it("is put into words and into a picture without losing a pin", () => {
    expect(runText(run)).toContain("SIGNAL led0: 8 changes; a change every ms: 250; period ms: 500");
    const svg = timelineSvg(run);
    expect(svg).toContain(">led0<");
    expect(svg).toContain(">sw0<");
    expect(svg).toContain("count=1 btn=0");
  });
});

describe("the timeline as text", () => {
  it("draws one row per pin, a row for printed lines and a time scale, equal times as equal widths", () => {
    const run = parseRun(OUTPUT, pinsOfDts(DTS), 2);
    // The LED holds each level for 250 ms: a slice is 125 ms, so 2 s is 16 columns and each level 2 of them.
    expect(timelineText(run).split("\n")).toEqual([
      "sw0     ▁▁▁▁▁▁▁▁▁▁▁▁████",
      "led0    ██▁▁██▁▁██▁▁██▁▁",
      "printed ▲       ▲       ",
      "        0 s    1 s   2 s",
    ]);
    expect(timelineText({ seconds: 1, pins: [], inputs: [], lines: [] })).toBe("");
  });
  it("draws a signal that starts a millisecond late as evenly as one that starts on time", () => {
    const pins = Array.from({ length: 16 }, (_, i) => ({ name: "led0", ms: 1 + i * 250, level: (i % 2 ? 0 : 1) as 0 | 1 }));
    expect(timelineText({ seconds: 4, pins, inputs: [], lines: [] }).split("\n")[0]).toBe(`led0    ${"██▁▁".repeat(8)}`);
  });
  it("still draws a pulse that is shorter than a slice", () => {
    const pins = Array.from({ length: 1200 }, (_, i) => ({ name: "led0", ms: Math.floor(i / 2) * 1000 + (i % 2 ? 100 : 0), level: (i % 2 ? 0 : 1) as 0 | 1 }));
    expect(timelineText({ seconds: 600, pins, inputs: [], lines: [] }).split("\n")[0]).toContain("█");
  });
  it("shows the start of a run that is too long for the page at that scale, and says so", () => {
    const pins = Array.from({ length: 80 }, (_, i) => ({ name: "led0", ms: i * 250, level: (i % 2 ? 0 : 1) as 0 | 1 }));
    const rows = timelineText({ seconds: 20, pins, inputs: [], lines: [] }).split("\n");
    expect(rows[0]).toBe(`led0    ${"██▁▁".repeat(14)}`);
    expect(rows.at(-1)).toBe("(the first 7 s of 20 s)");
  });
});

describe("a sequence of different durations", () => {
  // Durations as a real run of Morse code gave them: each sleep one tick long (201 for 200, 601 for 600).
  const times = [0, 201, 402, 603, 804, 1005, 1606, 2207, 2408, 3009, 3210];
  const run = { seconds: 4, inputs: [], lines: [], pins: times.map((ms, i) => ({ name: "led0", ms, level: (i % 2 ? 0 : 1) as 0 | 1 })) };
  it("passes when every duration follows the pattern, and names the first that does not", () => {
    const pattern = [200, 200, 200, 200, 200, 600, 600, 200, 600, 200];
    const [ok, short, wrong, odd] = checkSignals(run, [
      { pin: "led0", measure: "pattern_ms", pattern, expect: 1 },
      { pin: "led0", measure: "pattern_ms", pattern, expect: 2 },
      { pin: "led0", measure: "pattern_ms", pattern: [200, 200, 200, 200, 200, 200, 600, 200, 600, 200], expect: 1 },
      // An odd number of steps cannot repeat (it would start its second round on an off step).
      { pin: "led0", measure: "pattern_ms", pattern: [200, 200, 200], expect: 2 },
    ]);
    expect(ok!.pass).toBe(true);
    expect(short!.pass).toBe(false);
    expect(wrong!.text).toContain("duration 6 was 601 ms where the pattern has 200");
    expect(odd!.text).toBe("FAIL pin led0 pattern_ms: a pattern that repeats needs an even number of durations: on, off, on, off…");
  });
});

describe("analogue inputs and PWM outputs", () => {
  // The recorder's lines from a real run: a voltage stepped up every 500 ms and a PWM duty that follows it.
  const out = `@t 0 @ain adc 0 0 0
@t 0 @pwm deployable_pwm 0 0 20000 0
@t 100000 @pwm deployable_pwm 0 100000 20000 0
@t 501000 @ain adc 0 501000 1100
@t 600000 @pwm deployable_pwm 0 600000 20000 6660
@t 1002000 @ain adc 0 1002000 2200
@t 1100000 @pwm deployable_pwm 0 1100000 20000 13327
@t 1100000 mv=2199
`;
  const run = parseRun(out, pinsOfDts(DTS), 2);
  it("are read with their names, times and values", () => {
    expect(run.analog).toEqual([{ name: "ain0", ms: 0, mv: 0 }, { name: "ain0", ms: 501, mv: 1100 }, { name: "ain0", ms: 1002, mv: 2200 }]);
    expect(run.pwm?.[2]).toEqual({ name: "pwm_led0", ms: 600, periodUs: 20000, pulseUs: 6660 });
    expect(run.lines).toEqual([{ ms: 1100, text: "mv=2199" }]);
  });
  it("are measured and checked: the period, the range of the duty and the duty at a moment", () => {
    const r = checkSignals(run, [
      { pwm: "pwm_led0", measure: "pwm_period_us", expect: 20000 },
      { pwm: "pwm_led0", measure: "duty_min_percent", expect: 0 },
      { pwm: "pwm_led0", measure: "duty_max_percent", expect: 66.7 },
      { pwm: "pwm_led0", measure: "duty_at_percent", atMs: 700, expect: 33.3 },
      { pwm: "pwm_led0", measure: "duty_at_percent", atMs: 700, expect: 50 },
      { pwm: "pwm_led1", measure: "pwm_period_us", expect: 20000 },
    ]);
    expect(r.map((x) => x.pass)).toEqual([true, true, true, true, false, false]);
    expect(r[3]!.text).toBe("PASS PWM pwm_led0 duty_at_percent at 700 ms: measured 33.3, required 33.3 within 2 % points");
    expect(r[5]!.text).toContain("never set this PWM output");
  });
  it("find the time of one full fade from a duty that sweeps up and down", () => {
    const pwm = Array.from({ length: 80 }, (_, i) => ({ name: "pwm_led0", ms: i * 100, periodUs: 20000, pulseUs: Math.round(10000 * (1 - Math.cos((2 * Math.PI * i) / 20))) }));
    const sweep = measurePwm({ seconds: 8, pins: [], inputs: [], lines: [], pwm }, "pwm_led0").duty_sweep_ms;
    expect(sweep).toEqual({ mean: 2000, min: 2000, max: 2000 });
  });
  it("are drawn as bars in the text timeline and named in the words", () => {
    const rows = timelineText(run, 8).split("\n");
    expect(rows.find((x) => x.startsWith("ain0"))).toBe("ain0       ▄▄████");
    expect(rows.find((x) => x.startsWith("pwm_led0"))).toBe("pwm_led0   ▄▄████");
    expect(runText(run)).toContain("PWM pwm_led0: 4 settings; period us: 20000; duty %: from 0 to 66.6");
  });
  it("tell the level of a pin at a moment", () => {
    const pins = [{ name: "led0", ms: 1000, level: 1 as const }, { name: "led0", ms: 3000, level: 0 as const }];
    const r = checkSignals({ seconds: 5, pins, inputs: [], lines: [] }, [{ pin: "led0", measure: "level", atMs: 500, expect: 0 }, { pin: "led0", measure: "level", atMs: 2000, expect: 1 }, { pin: "led0", measure: "level", atMs: 4000, expect: 1 }]);
    expect(r.map((x) => x.pass)).toEqual([true, true, false]);
  });
});

describe("the recorder", () => {
  it("carries the inputs asked for, in order, as data", () => {
    const c = probeSource([{ kind: 0, device: "gpio_emul", pin: 8, atMs: 0, value: 1 }, { kind: 0, device: "gpio_emul", pin: 8, atMs: 1500, value: 0 }, { kind: 1, device: "adc", pin: 0, atMs: 2000, value: 1650 }]);
    expect(c).toContain('{ 0, 0, "gpio_emul", 8, 1 },\n\t{ 1500, 0, "gpio_emul", 8, 0 },\n\t{ 2000, 1, "adc", 0, 1650 },');
    expect(probeSource([])).toContain("{ 0, 0, NULL, 0, 0 },");
  });
});

describe("a failed build's summary", () => {
  it("shortens an echoed compiler command and does not take its -Werror for an error", () => {
    const command = `/usr/bin/arm-none-eabi-gcc ${"-Werror=implicit-int -I/some/include/path ".repeat(60)}-c main.c`;
    const out = summarize([...Array.from({ length: 80 }, (_, i) => `[${i}/90] Building C object zephyr/x${i}.obj`), "FAILED: CMakeFiles/app.dir/src/main.c.obj", command, "src/main.c:3:44: error: '__device_dts_ord_DT_N_ALIAS_led0_P_gpios_IDX_0_PH_ORD' undeclared here", "ninja: build stopped: subcommand failed."].join("\n"), false);
    expect(out).toContain("error: '__device_dts_ord_DT_N_ALIAS_led0");
    expect(out).toContain("more characters of this command]");
    expect(out.length).toBeLessThan(1500);
  });
});

describe("an interval a person's hand cut short", () => {
  // From a real run: a blink of 100 ms on and off while a button is held, let go at 3000 ms. The program saw the
  // release 97 ms into the last interval, and that interval failed a timing the program had kept.
  const pins: { name: string; ms: number; level: 0 | 1 }[] = [];
  for (let i = 0; i < 25; i++) pins.push({ name: "led0", ms: 506 + i * 100, level: i % 2 ? 0 : 1 });
  pins.push({ name: "led0", ms: 3003, level: 0 });
  pins[24] = { name: "led0", ms: 2906, level: 1 };
  const run = { seconds: 4, pins, inputs: [{ name: "sw0", ms: 500, level: 1 as const }, { name: "sw0", ms: 3000, level: 0 as const }], lines: [] };
  it("is left out of the timing of the program's own blink", () => {
    const [toggle, pattern] = checkSignals(run, [{ pin: "led0", measure: "toggle_ms", expect: 100 }, { pin: "led0", measure: "pattern_ms", pattern: [100, 100], expect: 12 }]);
    expect(toggle!.pass).toBe(true);
    expect(pattern!.pass).toBe(true);
    expect(pattern!.text).toContain("counted up to the change of an input");
  });
  it("is still measured when every interval is one", () => {
    const r = { seconds: 2, pins: [{ name: "led0", ms: 105, level: 1 as const }, { name: "led0", ms: 605, level: 0 as const }], inputs: [{ name: "sw0", ms: 100, level: 1 as const }, { name: "sw0", ms: 600, level: 0 as const }], lines: [] };
    expect(measurePin(r, "led0").toggle_ms!.mean).toBe(500);
  });
});

describe("a run in which the program did nothing", () => {
  // From a real run: a read that failed every time and was skipped without a word, so nothing printed or changed.
  it("says so, and how to find where it stops", () => {
    expect(runText({ seconds: 5, pins: [], inputs: [], lines: [], analog: [{ name: "ain0", ms: 0, mv: 150 }] })).toContain("printed nothing and drove no output");
    expect(runText({ seconds: 5, pins: [], inputs: [], lines: [{ ms: 3, text: "hello" }] })).not.toContain("printed nothing");
  });
});
