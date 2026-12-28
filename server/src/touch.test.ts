import { describe, expect, it } from "vitest";
import { followsFingers, screenOverlay, usesTouch } from "./screen.js";
import { parseRun, stimuliFor, TOUCH, type BoardPins, type Stimulus } from "./signals.js";

// A touch screen of 480 by 800 on the pretend board, and what a person's fingers do on it.
const board: BoardPins = { pins: [{ name: "touch", also: ["screen"], device: TOUCH, pin: 0, activeLow: false, over: [480, 800] }], sensors: [] } as unknown as BoardPins;
const steps = (...asked: Stimulus[]) => {
  const p = stimuliFor(board, "", asked);
  if ("problem" in p) throw new Error(p.problem);
  return p.steps.filter((s) => s.device === TOUCH).map((s) => ({ ms: s.atMs, finger: s.pin, down: s.value, x: Math.floor(s.extra! / 65536), y: s.extra! % 65536 }));
};
const problem = (...asked: Stimulus[]) => (stimuliFor(board, "", asked) as { problem?: string }).problem;

describe("fingers on the pretend touch screen", () => {
  it("a tap goes down and up where it was put", () => {
    expect(steps({ name: "touch", atMs: 1000, x: 100, y: 700 })).toEqual([{ ms: 1000, finger: 0, down: 1, x: 100, y: 700 }, { ms: 1080, finger: 0, down: 0, x: 100, y: 700 }]);
    expect(steps({ name: "screen", atMs: 0 })[0]).toMatchObject({ x: 240, y: 400 });
  });
  it("a long press stays down for as long as was said, and two taps make a double tap", () => {
    expect(steps({ name: "touch", atMs: 500, forMs: 1000 }).at(-1)).toMatchObject({ ms: 1500, down: 0 });
    expect(steps({ name: "touch", atMs: 500 }, { name: "touch", atMs: 700 }).map((s) => s.down)).toEqual([1, 0, 1, 0]);
  });
  it("a swipe passes through the points between, in order, and lifts at its end", () => {
    const s = steps({ name: "touch", atMs: 1000, x: 400, y: 400, toX: 80 });
    expect(s.length).toBeGreaterThan(10);
    expect(s.map((p) => p.x)).toEqual([...s.map((p) => p.x)].sort((a, b) => b - a));
    expect(s.map((p) => p.ms)).toEqual([...s.map((p) => p.ms)].sort((a, b) => a - b));
    expect(s.every((p) => p.y === 400)).toBe(true);
    expect(s.at(-1)).toEqual({ ms: 1200, finger: 0, down: 0, x: 80, y: 400 });
  });
  it("two fingers move at the same time", () => {
    const s = steps({ name: "touch", atMs: 0, finger: 0, x: 220, y: 400, toX: 100, forMs: 300 }, { name: "touch", atMs: 0, finger: 1, x: 260, y: 400, toX: 380, forMs: 300 });
    expect([0, 1].map((f) => s.filter((p) => p.finger === f).at(-1))).toEqual([{ ms: 300, finger: 0, down: 0, x: 100, y: 400 }, { ms: 300, finger: 1, down: 0, x: 380, y: 400 }]);
  });
  it("says what is wrong with one that cannot be made", () => {
    expect(problem({ name: "touch", atMs: 5, x: 480, y: 10 })).toMatch(/off the screen: x goes from 0 to 479/);
    expect(problem({ name: "touch", atMs: 0, forMs: 500 }, { name: "touch", atMs: 200 })).toMatch(/still down/);
    expect(problem({ name: "touch", atMs: 0, finger: 7 })).toMatch(/fingers 0 to 4/);
    expect(problem({ name: "touch", atMs: 0, active: true, toX: 5 })).toMatch(/either active/);
    expect((stimuliFor({ ...board, pins: [] }, "", [{ name: "touch", atMs: 0 }]) as { problem: string }).problem).toMatch(/does not listen to a touch panel/);
  });
  it("a run keeps where each finger was, and one press for the whole of a drag", () => {
    const line = (us: number, finger: number, down: number, x: number, y: number) => `[00:00:00.000,000] @in ${TOUCH} ${finger} ${us} ${down} 1 ${x} ${y}`;
    const text = [line(1000000, 0, 1, 10, 20), line(1010000, 0, 1, 30, 20), line(1010000, 1, 1, 90, 20), line(1020000, 0, 0, 30, 20), line(1030000, 1, 0, 90, 20)].join("\n");
    const plain = parseRun(text.replace(/^\[[^\]]*\] /gm, ""), board, 5);
    expect(plain.touches).toEqual([[1000, 0, 1, 10, 20], [1010, 0, 1, 30, 20], [1010, 1, 1, 90, 20], [1020, 0, 0, 30, 20], [1030, 1, 0, 90, 20]]);
    expect(plain.inputs.map((i) => [i.name, i.ms, i.level])).toEqual([["touch", 1000, 1], ["touch2", 1010, 1], ["touch", 1020, 0], ["touch2", 1030, 0]]);
  });
});

describe("whether a program listens to a touch panel", () => {
  it("by Zephyr's events, or by LVGL's controls once input is on", () => {
    expect(usesTouch("INPUT_CALLBACK_DEFINE(DEVICE_DT_GET(DT_CHOSEN(zephyr_touch)), cb, NULL);", "CONFIG_INPUT=y")).toBe(true);
    expect(usesTouch("lv_obj_add_event_cb(b, f, LV_EVENT_CLICKED, NULL);", "CONFIG_LVGL=y\nCONFIG_INPUT=y")).toBe(true);
    expect(usesTouch("lv_label_create(scr);", "CONFIG_LVGL=y")).toBe(false);
    expect(usesTouch("gpio_pin_get_dt(&button);", "CONFIG_GPIO=y")).toBe(false);
  });
  it("follows several fingers only where the program tells them apart", () => {
    expect(followsFingers("if (e->code == INPUT_ABS_MT_SLOT)")).toBe(true);
    expect(followsFingers("if (e->code == INPUT_ABS_X)")).toBe(false);
  });
  it("puts the panel over the pretend screen only then", () => {
    const spec = { width: 480, height: 800, mono: false } as Parameters<typeof screenOverlay>[0];
    expect(screenOverlay(spec, [], 8, [], true)).toContain("zephyr,touch = &deployable_touch;");
    expect(screenOverlay(spec, [], 8, [])).not.toContain("touch");
  });
});
