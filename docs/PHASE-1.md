# Phase 1: the chat, and where Claude is running

## What changed

| Part | Now |
|---|---|
| End of a report | `verify`, `result_page`, `serial_capture` and the light form of `requirement_witness` return an END block made from the signed record and real files: version, status, files, checks, next step. There is a short form for small changes and a plain-text form (`result_page` with `plain`) |
| Hook | A Stop hook asks Claude once for the block if it is missing, changed or out of date. A question the work waits for, running background work and chats without firmware pass |
| Versions | `<project>-v1.0.html` and, in the cloud, a zip with the code, firmware and state. The version goes up when code changes after one was given. The block says whether the board needs loading again, by comparing the firmware itself |
| Next chat | `.deployable/project.json` keeps status, open question, choices and open checks; `existing_code` returns them |
| Where it runs | Cloud, SSH or hosted workspace, WSL, Mac, Windows, Linux: told to Claude at the start, with what can be tested there |
| WSL | Pages are opened on Windows, with a Windows path |
| Settings | Build freely, strict, or decide for me; kept with the project |
| The board | A light-mode board result is recorded for one exact version. Where Deployable did not load the board itself, it confirms no version |
| Replies | Pin changes only on failure, 12 printed lines, and the path of the full log |
| Page | On phones and tablets it says loading comes later. Inside another page it says to download the file |
| Starting command | `/deployable:start`, for a first try. Claude cannot call it itself, so it adds nothing to prompts. Normal requests do not need it |
| Author | "Saipraveen (Deployable)" in `plugin.json`. NOTICE and CITATION.cff already name Saipraveen and stay as they are |
| Core and Claude | How Claude Code marks the cloud, answers hooks and records a chat is in one file, `server/src/claude.ts` |
| Skill | Chat format added, other text removed: SKILL.md is 6754 bytes (was 6775) |

## Guarantee or guidance

- **Guaranteed by tools:** what the block says, its status, and that a simulated run is never shown as a board result.
  One sentence, `about`, is Claude's own; while it is not shown to be true it is introduced with "Meant to do this".
- **Asked for once by the hook:** that the block is there, unchanged. Claude can still ignore it. A report that ends in a question
  the work waits for passes without it, and so does firmware work in which no Deployable tool was called.
- **Guidance only (skill text):** the start lines, the progress lines, when to ask, question cards, sending the files.

## Tested

"Real client" means the `claude` command in this cloud container.

| What | Result |
|---|---|
| Unit tests | 1238 passed, 5 skipped (16 were skipped before the Arm compiler and QEMU were installed) |
| End to end with real toolchains | 18 of 18 passed (three needed `arm-none-eabi-gcc` and QEMU, installed in the container first) |
| Pico 2, Arduino GIGA, ESP32-C3: run in simulation, built, page and block | Right for each way of loading (drive, USB, serial) |
| Arduino sketch without a board; a `make` project that is not simulated | Right block; "Only built, not tested" |
| Hook in the real client, small model | Sent the report back once, the block came back exact, no loop. Silent in a chat about something else |
| Page as Android, iPhone, iPad, desktop and framed | Emulated in Chromium: right message, load button off where it cannot work |
| Board results | With a stand-in for the serial port, not a board |

## Corrected after review

Each began with a failing test.

| Problem | Now |
|---|---|
| One line from the board was enough for "confirmed on your board" | It takes everything asked for that needs the board, for that version. Board results that match nothing asked for confirm nothing. If what was asked was never recorded, the block says so. In strict mode, printed lines count only if this version was loaded from here |
| Any closing question got past the hook | A question kept with the project passes. With a result of this version, only a message that is nothing but a question passes. While work is open, an offer ("Want me to…") or a claim to be finished does not |
| "Nothing measured" and "only built" were only in the sentence | They are in the heading, and Next offers a test first where one can be made |
| A failed check could be left out of a message that ended in a question | The message has to tell of it, by the measured figure or by saying that it fails. Otherwise it is sent back once, also when the question is a recorded one, unless the message is only that question. An edit nobody checked does not clear a failure |
| Two tests of the lock file failed under load | The tests were wrong, not the lock: they ran at once and took each other's stand-in for the file functions. They now run apart, and overlap is an error. This was reproduced for "a lock another user made". "Is refreshed by its holder" replaces nothing and expects no refusal, and its failure could not be reproduced |
| Found on the way: the same statement with a full stop did not match itself | It matches |
| Found on the way: after a shield was limited to the real board, as Deployable itself advises, the simulated build kept the old one and failed for ever | The build folder is set up anew |

The hook judges unrecorded questions partly by English words. A real question that was not recorded can be sent back once; Claude is then
told how to record it. A turn that already goes on because of a hook always ends.

## Tool replies against the design principles

Read from [chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/design-principles.md).

| Principle | Result |
|---|---|
| Agent-agnostic | Mostly. Standard MCP; hooks are separate. Some page and reply texts still say "Claude" |
| Token-optimized | Improved: long failed-build logs are cut in light mode, with the path of the whole log. Still long: how to load a board on each computer, and the short and full END block together |
| Small, deterministic blocks | Partly, on purpose: `verify` runs, measures and builds in one call. `build`, `simulate`, `flash` and `serial_capture` are separate too |
| Self-healing errors | Improved: an empty folder and a wrong serial port now say what to do. Missing arguments still give the library's own message, which names the field |
| Human and agent | Yes: figures and the block come from the same record |
| Progressive complexity | Yes: `verify` works with a folder and one check |
| Reference over value | Yes: pages, programs and logs are paths. Screen pictures are sent as images, so that they can be looked at |

## Tried on a real board

| Board | Computer and browser | What the owner saw work |
|---|---|---|
| Arduino GIGA R1 with the GIGA Display Shield | Windows 11, Chrome | Loading from the page, the red light, the screen, touch, and starting again after unplugging |

One program, one time, by the [test sheet](BOARD-TEST-GIGA.md). It did not cover the `flash` and `serial_capture` tools, or any other board.

## Not tested

- Deployable's own `flash` and `serial_capture` tools on a real board, and "confirm, load, read, compare" as a whole.
- Every board other than the one under "Tried on a real board".
- Mac, WSL and Windows for Deployable itself (WSL: only its paths and settings were imitated), the desktop app, VS Code, JetBrains, real phones.
- Whether a page opened from a `\\wsl.localhost` address may use USB on Windows.
- The hook in the browser, with the plugin installed from an account.
- How well Claude follows the chat format in long, real chats. The planned small comparison would measure this; it was not run.
