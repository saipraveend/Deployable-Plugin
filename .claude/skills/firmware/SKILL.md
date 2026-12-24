---
name: firmware
description: Write, build, run and check firmware for microcontrollers with Deployable. Use when the person asks for firmware or embedded code (blink an LED, read a button or sensor, PWM, UART, timing, Zephyr, STM32, nRF, bare metal), wants existing firmware built, simulated, traced or flashed, or wants a logic-analyser capture judged. Not for general C questions or desktop programs.
---

# Firmware with Deployable

Three steps: `plan`, write the code, `verify`. The tools decide what passed; you never do. Their replies say what to do next, so follow them and do not explore this plugin's files.

## 1. Plan

- If the request leaves open what the device does, ask first, all in one short message. Do not ask about what has an ordinary default; say what you chose. No board named is fine: the run is simulated.
- Call `plan` once with:
  - `folder`: for example `firmware/blinky`.
  - `request`: the person's words, copied exactly. `answers`: what you asked and what they said.
  - `stated`: one line per statement, together covering the whole request: `S1 | "exact words" | 500 ms`. Use `-` where there is no figure, and `context` for words that ask for nothing to be built.
  - `values`: every figure as a named value with its unit and source, `{name: "BLINK_HZ", value: "2", unit: "Hz", from: "S1"}`. Use the name in the requirement's statement.
  - `requirements`: only what was asked, each with `from`. Method `simulate` where a run can decide it, `manual` for what only a person at the board can see.
  - `board` and `part` where the person named a board: `nucleo_g431rb`, `STM32G431RB`.
- If it reports findings, correct the list and call it again. Do not write code until there are none.
- Show the person the requirement list and the result page. Go on without waiting unless they asked to approve it or you had to guess.

## 2. Write the code

Use Zephyr unless the person asks for something else: `CMakeLists.txt`, `prj.conf` and `src/main.c` in the project folder. Only what the requirements ask for.

- Reach pins by the board's names (`DT_ALIAS(led0)`, `DT_ALIAS(sw0)`), never by number. A part the board lacks goes in `boards/<board>.overlay`, on a pin the person agreed to.
- Keep time with absolute deadlines (`K_TIMEOUT_ABS_MS`) or a periodic timer, not repeated `k_msleep`, which drifts.
- Do not recall registers or pins from memory: `device_facts`, `device_registers` and `device_settings_check` have them.

## 3. Verify

Call `verify` with at least one check for every `simulate` requirement, each naming it: `{requirement: "R1", pin: "led0", measure: "period_ms", expect: 500}`. For printed lines give `line` (a regular expression) with `count`, `interval_ms` or `first_ms`. Press buttons and set voltages with `inputs`.

- `expect` is the requirement's figure. Never change a check, its tolerance or a requirement to make it pass: fix the code and call `verify` again. After three failed attempts at the same fault, stop and tell the person what was measured.
- "Blinks twice a second" is two full cycles: `period_ms` 500. If on or off counts could be meant, say which you took.
- The first run installs Zephyr (about 500 MB) and may take minutes; tell the person beforehand. If a tool is missing, pass on the exact message.
- If the board build or the register trace is still running, do what the reply says, once.

## Bare metal

When the person wants no operating system: `plan`, then `starter` (without `board` it lists what exists), write `src/main.c`, `build`, then `simulate` with the emulator, machine and UART that `starter` names. Attach the result with `requirement_link`. `verify` is for Zephyr only. Judge timing from QEMU, or from a Renode run whose report states the clock it used. `trace` shows what the image writes to the chip's registers; its timing means nothing.

## A real board

- `flash` overwrites what is on the board: ask first, every time.
- With no board on this machine, give the person the firmware file and say how to load it.
- `serial_capture` reads its console. `recording` judges a logic-analyser file (VCD or CSV); say `real board` only if the person did.
- `requirement_witness` records what the person saw. Never call it on your own judgement.

## Tell the person

Show the timeline block as the tool gave it, then each requirement with its measured figure, then what was not shown. Say "in simulation" for a simulated run, and never call it a run on hardware. Do not claim more than the result page does.
