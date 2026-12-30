# Checks and inputs of `verify`

Give each check the person's own words in `says`. In strict mode it also names its `requirement` (`"R1"`). `recording` and
`serial_capture` take the same checks (a serial port shows printed lines only).

## Checks

- Pins: `period_ms`, `toggle_ms`, `high_ms`, `low_ms`, `duty_percent`, `changes`, `first_high_ms`, `first_low_ms`,
  `level` (with `atMs`), `pattern_ms` (with `pattern`), `delay_ms` (with `after`: the input's name; `edge`: `press`,
  `release` or `any`; `to`: `1` or `0`, the level the pin must go to; for `=` and `>=` it leaves out presses released
  before the expected delay with no answer, as bounces, and says how many). Give `to` whenever the words say which
  way the pin goes ("turns on", "goes low"): without it any change of the pin counts, a pin that turns off where on
  was asked included. With `to`, a pin that goes the other way fails. After `above` or `below` a pin check must
  give `to`: without it the check is NOT JUDGED. For a repeating sequence, `pattern_ms` needs the whole cycle, its pause included.
  `delay_ms` also runs from a scripted value or a typed line: `after` an analogue input or a pretend sensor with
  `above` or `below` (from the moment its value passes that figure, worked out from the inputs, along a ramp too;
  without either, from each change the inputs make), or `after: "console"` (from each typed line).
- Printed lines (`line` is a regular expression): `count`, `interval_ms` (time between matching lines), `first_ms`,
  `delay_ms` (from each press of `after`, or from each line matching `afterLine`, to the next matching line).
- PWM outputs (`pwm`: `pwm_led0` to `pwm_led3`), over every setting the program gave the output: `period_ms` or
  `pwm_period_us`, `pulse_ms` or `pulse_us` (the pulse width), `duty_percent`, `duty_min_percent`,
  `duty_max_percent`, `duty_sweep_ms`, `duty_at_percent` (with `atMs`).
- `expect` is the person's figure; `op` `>=` or `<=` for limits. `tolerancePercent` is only for where
  the person's words allow slack: an exact figure (`=`) gets 2 % by default, a limit gets none unless you give it
  (only the simulation's own 0.1 ms step). For a range the person gave, use `min` and `max` in place of `expect`
  (either one alone is a limit); no tolerance is added to a range.
- A screen or strip (`"screen": "display"` or `"strip"`): `changes`, `first_ms`, `interval_ms`, `delay_ms` (after an
  input) decide **when** the picture changed. **What** it shows no rule decides: verify returns a picture of it. Look
  at it. Cut-off or overlapping text, a wrong value or an empty screen is a fault to fix. Only when it shows what the

- An Arduino sketch: pins are `D13`, `A0` or the sketch's own names; `analogWrite`, `tone` and `Servo` are checked
  with `pwm` (`duty_percent`, `pwm_period_us`, `pulse_us`); a button on `INPUT_PULLUP` is pressed by `active: true`.
- `as_before`, after `existing_code`: this pin, `pwm`, `screen` or `line` does what it did before. Needs no `expect`.
- **A part of the run**: any check takes `fromMs` and `toMs` and then judges only what happens from `fromMs` up to
  `toMs`. `first_high_ms`, `first_low_ms` and `first_ms` are then counted from `fromMs`. The reply and the page show
  the part beside the check. Use it when the words are about a moment or a stretch, not the whole run:

  | The person's words | The check |
  | --- | --- |
  | after the press at 2 s the LED is on within 50 ms | `{ "pin": "led0", "measure": "first_high_ms", "fromMs": 2000, "op": "<=", "expect": 50 }` with the press in `inputs` at 2000 |
  | for the first second nothing toggles | `{ "pin": "led0", "measure": "changes", "toMs": 1000, "expect": 0 }` |
  | duty between 24 % and 26 % | `{ "pwm": "pwm_led0", "measure": "duty_percent", "min": 24, "max": 26 }` |
  | period 20 ms, within 1 % | `{ "pwm": "pwm_led0", "measure": "period_ms", "expect": 20, "tolerancePercent": 1 }` |
  | a servo pulse from 1.0 to 2.0 ms | `{ "pwm": "pwm_led0", "measure": "pulse_ms", "min": 1.0, "max": 2.0 }` |
  | after the press at 2 s the fan runs at 75 % | `{ "pwm": "pwm_led0", "measure": "duty_percent", "fromMs": 2050, "expect": 75 }` (a part that begins once the answer is due: the setting the output still holds as the part begins counts in it) |
  | a line "tick" every 1000 ms, within 5 % | `{ "line": "^tick", "measure": "interval_ms", "expect": 1000, "tolerancePercent": 5 }` |
  | "done" within 100 ms of "start" | `{ "line": "^done", "afterLine": "^start", "measure": "delay_ms", "op": "<=", "expect": 100 }` |
  | "pressed" within 20 ms of each press | `{ "line": "^pressed", "after": "sw0", "measure": "delay_ms", "op": "<=", "expect": 20 }` |
  | above 30 °C the fan pin turns on within 100 ms | `{ "pin": "led1", "to": 1, "after": "ambient_temp0", "above": 30, "measure": "delay_ms", "op": "<=", "expect": 100 }` with the temperature in `inputs` (and the same with `"to": 0`, `"below": 30` for "below it the fan turns off") |
  | typing "led on" turns the LED on and prints OK | `{ "pin": "led0", "to": 1, "after": "console", "measure": "delay_ms", "op": "<=", "expect": 50 }` and `{ "line": "OK", "after": "console", "measure": "delay_ms", "op": "<=", "expect": 50 }` with the line in `inputs`; `level` with `atMs` shows it stays on |
  | three lines "retry" between 1 s and 4 s | `{ "line": "^retry", "measure": "count", "fromMs": 1000, "toMs": 4000, "expect": 3 }` |

  A window that reaches past the end of the run, or whose `fromMs` is not before its `toMs`, is NOT JUDGED: that is
  a fault of the check, and decides nothing. Fix the check (run for longer with `seconds`, or swap
  the two), not the code.
- Buttons and analogue inputs: `inputs: [{ "name": "sw0", "atMs": 1000, "active": true }, { "name": "sw0", "atMs":
  1200, "active": false }]`, `{ "name": "ain0", "atMs": 0, "millivolts": 1650 }` (with `rampMs`, the voltage is
  reached in a straight line over that long). Run long enough to see each behaviour more than once.
- Fingers on the screen, in the screen's own pixels, for a program that listens to a touch panel:

  | What the person does | The input |
  | --- | --- |
  | a tap | `{ "name": "touch", "atMs": 1000, "x": 240, "y": 400 }` (down for 80 ms) |
  | a double tap | two taps, 200 ms apart |
  | a long press | the tap with `"forMs": 1000` |
  | a swipe or a drag | `{ "name": "touch", "atMs": 1000, "x": 400, "y": 400, "toX": 80, "toY": 400, "forMs": 200 }` (a slider: 600 ms) |
  | a pinch | two of those at the same `atMs`, with `"finger": 0` and `"finger": 1`, moving apart or together |

  `after: "touch"` runs from the moment the finger goes down. Give each gesture the program knows, and one it must
  not take for another (a swipe that is too short, a slow double tap). The person does the same on the page with the
  mouse or their fingers.
- Sensor readings, in the unit Zephyr's sensor API uses (°C, %, kPa, lux, m, m/s², rad/s, gauss): `{ "name":
  "ambient_temp0", "atMs": 0, "value": 25 }`, `{ "name": "ambient_temp0", "atMs": 2000, "value": 31 }` (a step),
  `{ "name": "ambient_temp0", "atMs": 4000, "value": 20, "rampMs": 2000 }` (a ramp). Give every sensor the program
  reads its starting value at `atMs` 0: a channel given none reads 0. A name stands for one channel
  (`ambient_temp0`: `ambient_temp`; `accel0`: `accel_x`); for another, add `"channel": "accel_z"` (Zephyr's name
  without `SENSOR_CHAN_`). The reply says whether the program read each scripted channel. Cross each threshold the
  person names in both directions where it says what happens on the way back.
- Typed lines: `{ "name": "console", "atMs": 1000, "text": "led on" }`. Enter is added (a carriage return;
  `"enter": "lf"`, `"crlf"` or `"none"` for another). The whole line arrives at that moment. What the program prints
  back is in the printed lines; with the shell, the prompt and the echo share lines with the answer, so do not
  anchor a `line` pattern to the start of the line. Type a wrong command too where the request says what happens
  then.

## Reading the reply

- **PASSED, FAILED, NOT CHECKED**: your report, in the person's words.
- **TIMELINE**: a picture of the run in text. Show it as it is, in a code block, where it helps the person.
- **CHECKS**: each `PASS` or `FAIL` with the measured figure. On a `FAIL`, fix the code and call verify again with
  the same checks. Do not loosen a check to make it pass.
- **RESULT**, the first line, says what happened. "did not build": fix the first error it shows. "built but its
  simulated run did not finish": there is no compiler error to look for; read the reason. "Simulated time stopped
  advancing" means the program loops without sleeping: make it sleep until its next deadline (`k_sleep`, a timer),
  do not shorten the run. "NOT RUN here" means it built for
  the board and not for the pretend one: right where the design needs it so, a slip otherwise. "Could not be made on this machine" is no fault of the code: change nothing in it.
- **BUILD for <board>**: on `FAILED`, the reply says what kind of fault it is. A part the board lacks (an LED alias,
  a button) is declared in the overlay file the reply names, on a pin the person agrees to; a setting the board
  rejects is fixed in `prj.conf`; a compiler error is fixed in the code. Where it says the chip maker's own licence is
  to be agreed to (some Wi-Fi and Bluetooth chips), ask the person, with the link it gives, and pass `maker_files` to
  `build` only after their yes. `not possible on this machine yet` is no
  fault of the code: tell the person what it takes and carry on. `still running` means the first board build is
  slow: call verify again with the same arguments.
