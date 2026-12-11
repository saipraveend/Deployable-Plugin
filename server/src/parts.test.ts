import { describe, expect, it } from "vitest";
import { unaskedKinds } from "./parts.js";

describe("a part the person never mentioned", () => {
  const request = "Zephyr firmware for my NUCLEO-G431RB. Blink the LED twice a second. Print 'tick' once a second.";
  it("is named when a requirement adds it", () => {
    // From the QA of the plan step: this requirement cited the blink statement as its source and passed.
    expect(unaskedKinds("Button Pressing sw0 stops the blink.", request)).toEqual(["a button"]);
    expect(unaskedKinds("Fault tone: a buzzer sounds when the sensor fails", request)).toEqual(["an analogue input or sensor", "sound"]);
  });
  it("is not named when the person used another word for the same kind of part", () => {
    expect(unaskedKinds("led0 completes two on-off cycles every second", request)).toEqual([]);
    expect(unaskedKinds("The line tick appears on the console every TICK_MS", request)).toEqual([]);
    expect(unaskedKinds("lamp at full brightness", "fade the lamp up with PWM")).toEqual([]);
  });
  it("takes an answer as the person's words", () => {
    expect(unaskedKinds("Pressing sw0 pauses the blink", `${request} Should anything pause it? Yes, the button pauses it.`)).toEqual([]);
  });
  it("does not take an even blink's duty for a PWM output", () => {
    // The one false finding over 249 saved requirements, before the word was narrowed.
    expect(unaskedKinds("Even blink duty: While sw0 is held, led0 is on for BLINK_ON_MS and off for BLINK_OFF_MS", "While the button is held, blink the LED 5 times a second.")).toEqual([]);
  });
});
