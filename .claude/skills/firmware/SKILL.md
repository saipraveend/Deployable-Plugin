---
name: firmware
description: Write, build, run and check embedded firmware held to the person's own words, with a live workbench page beside the chat. Use for any request to make a microcontroller or board do something (blink or fade LEDs, read buttons, debounce, PWM, ADC, timers, serial or console output, state machines), for Zephyr projects, for a named board such as nucleo_g431rb, nrf52840dk or rpi_pico, and for "no board yet" requests that should run on simulated pins. Plans requirements from the person's words with Deployable's plan tool, writes the code, runs it on pretend pins where each timing and count is decided by arithmetic (verify), builds the image for the real board, shows the workbench page as an artifact, and records what the person sees on their board.
---

# Firmware with Deployable

Deployable's tools (`plan`, `verify`, `requirement_witness` and a few more) hold the work to what the person
asked, run it, and decide what passed. Your part: ask what is open, write good code, give each requirement a check,
and keep the person looking at the workbench page as it fills in.

If your tools are loaded on demand, load the ones the flow uses together before starting: `plan`, `verify`,
`result_page` and `requirement_witness` (as `mcp__plugin_deployable_deployable__plan` and so on).

The rules that never bend:

- A run with pretend pins is a simulated run. Never say it ran, or works, on hardware. Only the person (with
  `requirement_witness`) or a capture from their board (`recording` with source "real board") shows that.
- Never record a verdict the person did not give, and never use `requirement_link` to turn a failed check into a
  pass. A failed check is fixed in the code (or, if the check asked for the wrong figure, in the check), then
  verified again.
- Never invent a requirement the person did not ask for (a watchdog, a log line, a second LED). If it would help, ask.

## 1. Before plan: ask what is open, once

Read the request. Where it leaves open **what the device does** (how fast "blink" is, what a button press
changes, which of two LEDs), ask the person in one short message, all questions at once. Do not ask about how to
build it (threads, timers, file layout): that is yours to decide. Do not ask what the request already says.

If they name a board, use Zephyr's board id (`nucleo_g431rb`, `nrf52840dk/nrf52840`, `rpi_pico`,
`esp32s3_devkitc/esp32s3/procpu`) and, where you know it, the chip's part number (`STM32G431RB`). With "no board
yet", name none.

## 2. plan

One call: folder, the person's words exactly, their answers, the statements, the requirements, the values.

```json
{
  "folder": "firmware/blinky",
  "request": "Zephyr, no board yet. Blink the LED twice a second and print a counter once a second.",
  "answers": [{ "question": "Twice a second: two full on-off cycles, or two changes?", "answer": "two full cycles" }],
  "stated": [
    "S1 | \"Zephyr, no board yet.\" | context",
    "S2 | \"Blink the LED twice a second\" | 2 Hz",
    "S3 | \"print a counter once a second\" | 1 Hz"
  ],
  "requirements": [
    { "title": "Blink", "statement": "led0 completes a full on-off cycle every BLINK_PERIOD_MS.", "from": "S2, A1", "method": "simulate" },
    { "title": "Counter", "statement": "A line with the counter is printed every PRINT_PERIOD_MS.", "from": "S3", "method": "simulate" }
  ],
  "values": [
    { "name": "BLINK_PERIOD_MS", "value": "500", "unit": "ms", "from": "S2" },
    { "name": "PRINT_PERIOD_MS", "value": "1000", "unit": "ms", "from": "S3" }
  ]
}
```

- `stated` covers the whole request, each line quoting it word for word: a figure with its unit, `-` for words that
  ask for something without a figure, `context` for words that ask for nothing to be built.
- Each requirement says one testable thing, names its source (`S2`, `A1`), and uses named values for figures.
  `method`: `simulate` when a run can decide it, `manual` for what only a person at the board can see (brightness,
  colour, a sound). Nothing is a requirement that every project gets anyway (that it builds).
- If plan reports findings, fix exactly those and call plan again with the whole corrected list. Repeat until it
  reports none. Each call replaces the list.

## 3. Show the workbench page, now and after every step

Every reply from plan, verify, requirement_witness and result_page that writes the page gives `WORKBENCH PAGE:
<path>` and says how to show it. The page is the person's view of the work: the request, each requirement with its
source in their words and its result, the board drawn with its LEDs and buttons replaying the run, the timeline,
the code and the log. Show it as soon as plan passes, before writing code, so the person can confirm the list.

- **With an artifact tool that publishes from files** (`publish_files`): read the file, then publish it as it is,
  `files: [{ "as": "index.html", "path": "<the path>" }]`, with the title the reply gives (`<project> workbench`) and
  icon `chip`. Keep the slug and the version it returns.
- **After each later step**, publish the updated file to **the same artifact**: `publish_files` with `slug`,
  `base_version` (the version from your last publish) and the same `files`. If the call is refused with a conflict,
  take the live version it names and publish again. Never make a new artifact for each run.
- Without one: with a tool that sends a file for the person to view, send the file to be shown (rendered, not as
  a download). Otherwise give the path. If the reply says the page was opened in their browser, there is nothing to
  do: it updates when they reload it.
- Do not rewrite, restyle, summarise or excerpt the page. Say in one sentence what changed on it and give its link.

## 4. Write the code (Zephyr)

In the project folder: `CMakeLists.txt`, `prj.conf`, `src/main.c`.

- Pins only by the board's names: `GPIO_DT_SPEC_GET(DT_ALIAS(led0), gpios)` to `led3`, `DT_ALIAS(sw0)`, `sw1`;
  analogue inputs `ADC_DT_SPEC_GET_BY_IDX(DT_PATH(zephyr_user), 0)` and `1`; PWM outputs
  `PWM_DT_SPEC_GET(DT_ALIAS(pwm_led0))` to `pwm_led3`. No pin numbers, no vendor HAL calls: the same code then runs
  on the pretend pins and on the real board.
- Print with `printk` or `LOG_INF` (each line is timed; a check's `line` pattern matches a log line with or without
  its `module:` prefix). Keep time with absolute deadlines (`K_TIMEOUT_ABS_MS`) or a periodic
  `k_timer`, so the period does not drift by the time the loop body takes.
- Debounce buttons in code (a `k_work_delayable` re-armed on each edge) when the request involves presses.
- `prj.conf`: only what the code uses (`CONFIG_GPIO=y`, `CONFIG_PWM=y`, `CONFIG_ADC=y`, `CONFIG_PRINTK=y`).

Bare-metal (no Zephyr): call `starter` to list the starter code Deployable has checked, then `starter` with its id.
Write the application where it says; do not edit its files.

## 5. verify

One call runs the code with pretend pins, decides every check, builds for the board when one is named, runs static
analysis and writes the page. Give **every `simulate` requirement at least one check** naming it:

```json
{
  "seconds": 5,
  "checks": [
    { "requirement": "R1", "pin": "led0", "measure": "period_ms", "expect": 500 },
    { "requirement": "R1", "pin": "led0", "measure": "duty_percent", "expect": 50, "tolerancePercent": 5 },
    { "requirement": "R2", "line": "count", "measure": "interval_ms", "expect": 1000 }
  ]
}
```

- Pins: `period_ms`, `toggle_ms`, `high_ms`, `low_ms`, `duty_percent`, `changes`, `first_high_ms`, `level` (with
  `atMs`), `pattern_ms` (with `pattern`), `delay_ms` (with `after`: the input's name; `edge`: `press`, `release` or
  `any`). Printed lines (`line` is a regular expression): `count`, `interval_ms`, `first_ms`. PWM outputs (`pwm`):
  `pwm_period_us`, `duty_min_percent`, `duty_max_percent`, `duty_sweep_ms`, `duty_at_percent`.
- `expect` is the figure the requirement gives; `op` `>=` or `<=` for limits; `tolerancePercent` (default 2) only
  where the person's words allow slack.
- Buttons and analogue inputs: `inputs: [{ "name": "sw0", "atMs": 1000, "active": true }, { "name": "sw0", "atMs":
  1200, "active": false }]`, `{ "name": "ain0", "atMs": 0, "millivolts": 1650 }`. Run long enough to see each
  behaviour more than once.

Read the reply:

- **TIMELINE**: show that block to the person exactly as it is, in a code block.
- **CHECKS**: each `PASS` or `FAIL` with the measured figure. On a `FAIL`, fix the code and call verify again with
  the same checks. Do not loosen a check to make it pass.
- **NOT DECIDED**: requirements with no result on this code. Add the check it names and verify again.
- **ONLY THE PERSON CAN CHECK**: `manual` requirements. Ask about them once the person has the firmware.
- **BUILD for <board>**: on `FAILED`, the reply says what kind of fault it is. A part the board lacks (an LED alias,
  a button) is declared in the overlay file the reply names, on a pin the person agrees to; a setting the board
  rejects is fixed in `prj.conf`; a compiler error is fixed in the code. `not possible on this machine yet` is no
  fault of the code: tell the person what it takes and carry on. `still running` means the first board build is
  slow: call verify again with the same arguments.
- Then show the page again (step 3).

## 6. The person's board

When the board build succeeded and every check passed, the reply gives **FIRMWARE FOR THE PERSON**: send that file
as an attachment with your tool for sending files, and tell them how to put it on the board in the reply's own
words (a drive to copy it onto, or the board's bootloader). Where the board is plugged into this machine, `flash`
programs it instead; the person is asked to allow that every time. Then ask what they see, requirement by requirement, and record each answer with `requirement_witness`
(`verdict` as they said it, `note` in their words). Show the page again.

Captures from the real board: a logic analyser's VCD or CSV in the project folder is judged by `recording` with the
same checks (`source: "real board"` only when the person says it came from the board). A serial console is read
with `serial_capture` where the board is attached to this machine.

## 7. Registers (when the chip is known)

With `part` given to plan, verify also traces the board's image on a bare processor core: what it really writes to
the chip's registers. It takes about a minute: call `result_page` for its account, and again if it says the trace is
still running. `device_facts`, `device_registers` and `device_settings_check` answer what the chip has, from its
vendor's data: use them instead of recalling register names. Ask `device_facts` with `only` for the peripherals and
pins the code uses. Where the chip maker's knowledge source is set up on this machine (`~/.deployable/knowledge.json`),
`device_errata` lists the chip's known hardware problems in the peripherals the code uses, and `knowledge_search`
searches the maker's own documentation: check errata before choosing a peripheral's settings, and cite what they say.

## When something is in the way

- The first Zephyr request installs Zephyr on this machine (about 500 MB, once); the reply says so. Simulated runs
  need Linux, or Windows with WSL.
- A board build that says no toolchain can build for that board: the simulated run does not need one. Tell the person
  what the reply says it takes, and carry on with the simulation.
- A tool refuses with a message: do what it says. It names the step that fixes it.
