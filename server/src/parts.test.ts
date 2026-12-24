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
  it("cover the everyday words a person uses for a part", () => {
    for (const [requirement, request] of [
      ["The count is printed every PRINT_MS", "Show the count every second"],
      ["The temperature is printed every second", "Display the temperature every second"],
      ["The count is sent over UART every second", "Send the count to my PC every second"],
      ["led0 toggles on each press of sw0", "Toggle the LED when I tap the touch pad"],
      ["ain0 is read every SAMPLE_MS", "Measure the light level every 100 ms"],
      ["pwm_led0's duty rises and falls", "Make the LED breathe"],
      ["The motor turns while sw0 is held", "Run the fan while the button is held"],
      ["The device enters sleep mode after IDLE_MS", "Go to sleep after 10 s idle"],
    ]) expect(unaskedKinds(requirement!, request!), request).toEqual([]);
    // They count only as the person's asking: a requirement that adds the part is still found.
    expect(unaskedKinds("The count is shown on the terminal", "Blink the LED")).toEqual(["printed output"]);
    expect(unaskedKinds("The motor turns while sw0 is held", "Blink while the button is held")).toEqual(["a motor"]);
  });
  it("cover a request in another language", () => {
    for (const request of ["按下按钮时切换LED", "ボタンを押すとLEDを切り替える", "버튼을 누르면 LED를 토글", "Wenn ich den Taster drücke, schaltet die LED um", "Quand j'appuie sur le bouton, la LED change"]) expect(unaskedKinds("Each press of sw0 toggles led0", request), request).toEqual([]);
    expect(unaskedKinds("ain0 is printed every second", "每秒读取电位器并打印")).toEqual([]);
    expect(unaskedKinds("led0 blinks every BLINK_MS", "让灯每秒闪烁")).toEqual([]);
    // A part the request in that language never names is still found.
    expect(unaskedKinds("The buzzer beeps when sw0 is pressed", "按下按钮时切换LED")).toEqual(["sound"]);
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
  const added = (requirement: string, question: string, answer: string) => unaskedKinds(requirement, personsWords(record(question, answer)));
  it("do not take up a part the person declined", () => {
    expect(added("A buzzer beeps when the button is pressed", "Should a buzzer sound too?", "No.")).toEqual(["sound"]);
    expect(added("A buzzer beeps when the button is pressed", "Should a buzzer sound too?", "No buzzer, thanks")).toEqual(["sound"]);
    expect(personsWords(record("Should a buzzer sound too?", "No."))).not.toContain("buzzer");
    for (const no of ["No thanks", "Nope", "No, it's not needed", "No, that's fine", "No need for a buzzer", "None"]) expect(added("A buzzer beeps when pressed", "Should a buzzer sound too?", no), no).toEqual(["sound"]);
  });
  it("take up what a question offered when the answer is a plain yes", () => {
    expect(added("A buzzer beeps when the button is pressed", "Should a buzzer sound too?", "Yes please")).toEqual([]);
    expect(added("A buzzer beeps when the button is pressed", "Anything else?", "Yes, a buzzer should beep")).toEqual([]);
  });
  it("take up the question's subject when the answer does not name it", () => {
    // The LED was asked about, and "the red one" is the person's choice of it.
    expect(unaskedKinds("The red LED blinks", personsWords({ request: "Show me when the board is running.", answers: [{ question: "Which LED, the green or the red one?", answer: "the red one" }] }))).toEqual([]);
    for (const open of ["No preference", "Not sure, you decide", "No, either is fine", "Not the green one, the red one", "No, use the built-in one", "Just the red one", "No, show it on the red one"]) expect(unaskedKinds("The red LED blinks", personsWords({ request: "Show me when the board is running.", answers: [{ question: "Which LED, the green or the red one?", answer: open }] })), open).toEqual([]);
  });
  it("keep an answer that starts with no and still asks for a part", () => {
    expect(unaskedKinds("A buzzer beeps when held", personsWords({ request: "Blink the LED.", answers: [{ question: "Should the LED stay on?", answer: "No, the buzzer beeps instead" }] }))).toEqual([]);
    expect(added("A buzzer beeps when held", "Should the LED stay on while held?", "No, the buzzer")).toEqual([]);
    expect(added("A buzzer beeps when held", "Should the LED stay on while held?", "Yes, and beep when the button is not held")).toEqual([]);
  });
  it("leave out a part the answer turns down, or refuses for a part of its own", () => {
    expect(added("A buzzer beeps when held", "Should a buzzer sound too?", "No buzzer, but blink faster")).toEqual(["sound"]);
    expect(added("A buzzer beeps when held", "Should a buzzer sound too?", "No, just the LED")).toEqual(["sound"]);
    expect(added("A buzzer beeps when held", "Should a buzzer sound too?", "Only blink the LED")).toEqual(["sound"]);
    expect(added("A buzzer beeps when held", "Should a buzzer sound too?", "I don't want a buzzer, just the LED")).toEqual(["sound"]);
    expect(added("The count is printed", "Should the count be printed on the serial port?", "No, make it blink faster")).toEqual(["printed output"]);
  });
});
