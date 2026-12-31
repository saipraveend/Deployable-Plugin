# Phase 1: the chat, and where Claude is running

## What changed

| Part | Now |
|---|---|
| End of a report | `verify`, `result_page`, `serial_capture` and the light form of `requirement_witness` return an END block made from the signed record and real files: version, status, files, checks, next step. There is a short form for small changes and a plain-text form (`result_page` with `plain`) |
| Hook | A Stop hook asks Claude once for the block if it is missing, changed or out of date. Questions, running background work and chats without firmware pass |
| Versions | `<project>-v1.0.html` and, in the cloud, a zip with the code, firmware and state. The version goes up when code changes after one was given. The block says whether the board needs loading again, by comparing the firmware itself |
| Next chat | `.deployable/project.json` keeps status, open question, choices and open checks; `existing_code` returns them |
| Where it runs | Cloud, SSH or hosted workspace, WSL, Mac, Windows, Linux: told to Claude at the start, with what can be tested there |
| WSL | Pages are opened on Windows, with a Windows path |
| Settings | Build freely, strict, or decide for me; kept with the project |
| The board | A light-mode board result is recorded for one exact version. Where Deployable did not load the board itself, it confirms no version |
| Replies | Pin changes only on failure, 12 printed lines, and the path of the full log |
| Page | On phones and tablets it says loading comes later. Inside another page it says to download the file |
| Skill | Chat format added, other text removed: SKILL.md is 6754 bytes (was 6775) |

## Guarantee or guidance

- **Guaranteed by tools:** what the block says, its status, and that a simulated run is never shown as a board result.
  One sentence, `about`, is Claude's own; while it is not shown to be true it is introduced with "Meant to do this".
- **Asked for once by the hook:** that the block is there, unchanged. Claude can still ignore it. A report that ends in a question
  passes without it, and so does firmware work in which no Deployable tool was called.
- **Guidance only (skill text):** the start lines, the progress lines, when to ask, question cards, sending the files.

## Tested

"Real client" means the `claude` command in this cloud container.

| What | Result |
|---|---|
| Unit tests | 1224 passed, 5 skipped (16 were skipped before the Arm compiler and QEMU were installed) |
| End to end with real toolchains | 18 of 18 passed (three needed `arm-none-eabi-gcc` and QEMU, installed in the container first) |
| Pico 2, Arduino GIGA, ESP32-C3: run in simulation, built, page and block | Right for each way of loading (drive, USB, serial) |
| Arduino sketch without a board; a `make` project that is not simulated | Right block; "Only built, not tested" |
| Hook in the real client, small model | Sent the report back once, the block came back exact, no loop. Silent in a chat about something else |
| Page as Android, iPhone, iPad, desktop and framed | Emulated in Chromium: right message, load button off where it cannot work |
| Board results | With a stand-in for the serial port, not a board |

## Not tested

- Any real board: loading, serial, and "confirm, load, read, compare" as a whole.
- Mac, Windows, WSL (only its paths and settings were imitated), the desktop app, VS Code, JetBrains, real phones.
- Whether a page opened from a `\\wsl.localhost` address may use USB on Windows.
- The hook in the browser, with the plugin installed from an account.
- How well Claude follows the chat format in long, real chats. The planned small comparison would measure this; it was not run.
