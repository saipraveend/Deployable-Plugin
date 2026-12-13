import { describe, expect, it } from "vitest";
import { personsWords, unaskedKinds } from "./parts.js";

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

describe("the person's own names for a part (REQ-8)", () => {
  it("cover the board's name for it in a requirement", () => {
    expect(unaskedKinds("led0 is on while sw0 is active", "Light the LED while the switch is closed")).toEqual([]);
    expect(unaskedKinds("ain0 millivolts are printed", "Read the battery voltage and print it")).toEqual([]);
    expect(unaskedKinds("led0 (the relay output) toggles every RELAY_MS", "Switch the relay every 2 seconds")).toEqual([]);
    expect(unaskedKinds("led0 toggles every TOGGLE_MS", "Toggle GPIO pin PA5 every second")).toEqual([]);
    expect(unaskedKinds("ain0 is read every second", "Read the temperature from the knob")).toEqual([]);
  });
  it("are not found in a verb that only looks like a part", () => {
    expect(unaskedKinds("The console displays the count", "Print the count")).toEqual([]);
    expect(unaskedKinds("The blink persists while the button is held", "Blink while the button is held")).toEqual([]);
    expect(unaskedKinds("led0 switches on and off every BLINK_HALF_MS", "Blink the LED twice a second")).toEqual([]);
    expect(unaskedKinds("After flashing the board, the count is printed", "Print the count every second")).toEqual([]);
  });
  it("still leave a part nobody mentioned named", () => {
    expect(unaskedKinds("led0 is on while the switch is closed", "Blink the LED twice a second")).toEqual(["a button"]);
    expect(unaskedKinds("Pressing sw0 stops it", "Toggle a GPIO pin every second")).toEqual(["a button"]);
    expect(unaskedKinds("led0 toggles every second", "Print the count every second")).toEqual(["a light or LED"]);
    expect(unaskedKinds("The count is kept in flash memory across resets", "Blink the LED twice a second")).toEqual(["stored settings"]);
    expect(unaskedKinds("The count is shown on the LCD display", "Print the count")).toEqual(["a display"]);
  });
});

describe("the person's words (REQ-7)", () => {
  const request = "Blink the LED while the button is held.";
  const record = (question: string, answer: string) => ({ request, answers: [{ question, answer }] });
  it("are the request and the answers, not the agent's questions", () => {
    expect(unaskedKinds("A buzzer beeps when the button is pressed", personsWords(record("Should a buzzer sound too?", "No.")))).toEqual(["sound"]);
    expect(unaskedKinds("A buzzer beeps when the button is pressed", personsWords(record("Should a buzzer sound too?", "No buzzer, thanks")))).toEqual(["sound"]);
    expect(unaskedKinds("The count is printed", personsWords(record("Should the count be printed on the serial port?", "Make it blink faster")))).toEqual(["printed output"]);
    expect(personsWords(record("Should a buzzer sound too?", "No."))).not.toContain("buzzer");
  });
  it("take up what a question offered when the answer is a plain yes", () => {
    expect(unaskedKinds("A buzzer beeps when the button is pressed", personsWords(record("Should a buzzer sound too?", "Yes please")))).toEqual([]);
    expect(unaskedKinds("A buzzer beeps when the button is pressed", personsWords(record("Anything else?", "Yes, a buzzer should beep")))).toEqual([]);
  });
  it("keep an answer that starts with no and still asks for a part", () => {
    expect(unaskedKinds("A buzzer beeps when held", personsWords({ request: "Blink the LED.", answers: [{ question: "Should the LED stay on?", answer: "No, the buzzer beeps instead" }] }))).toEqual([]);
  });
});
