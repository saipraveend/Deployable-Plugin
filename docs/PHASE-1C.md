# Phase 1C: a shorter, clearer chat (0.11.1)

Built on a branch, not merged. Phase 2 is paused until it is approved.

## What was wrong, and where it came from

In a real browser session with 0.11.0 and an Arduino GIGA, loading was explained four times, the files were far above the summary, and
Claude asked things that changed nothing. Each instruction had more than one source:

| What the user saw | Where it was asked for | The one source now |
|---|---|---|
| Loading steps, four times | `verify`, `result_page`, `boards.md`, the END block | The page. The block names the file and the one action |
| "Which computer do you have?" | `verify`, `boards.md`, a line in `place.ts` | Nowhere. `result_page` with `stuck` gives the steps, to answer with the next one |
| Files far above the summary | `verify` said send at once, `result_page` said send with the report | `result_page` (and `verify`, through it): files last, then the block |
| Text before and after the block | The skill and the block's own heading allowed it | The block's heading: it is the whole final message |
| The settings line in every chat | The skill | README and `/deployable:start` |
| A question named only "Setup" | The tool's name was all the card showed | `download_tools`, whose fixed input says the size and the folder |

**The download question.** In that session a question did appear. Its card said only
"Setup" and the board's name, nothing about a download, and it was answered with "allow" 48 seconds later. Zephyr was downloaded then, so
"already downloaded" was true a minute later, but only because of that download.

## Real chats with this version

Claude Code 2.1.358, not simulated replies. The two client tools that publish a page and send files were stand-ins, and nothing was loaded
onto a board.

| Request | Where | Result |
|---|---|---|
| Red light on an Arduino GIGA, twice a second | Cloud session, Zephyr not there yet | Opening of two sentences, no question, one line about the download, page, files, then only the block |
| Pico 2, a button that toggles the light, 20 ms bounce | As on a person's own Linux computer | Opening of two sentences, then only the block with the full path. Zephyr was there already |
| Arduino Uno, a TMP36 sensor and a light above 30 °C | Cloud session, Arduino's download server blocked | Opening, two progress lines, the zip, then only the block, which says it was not built for the Uno here and gives the one step in the Arduino IDE |
| ESP32-S3, a heater relay and a temperature sensor | Cloud session | Asked which pin drives the relay before writing code |

Earlier rounds of the same chats found faults that were then fixed: no opening line, a paragraph before the block, and a next step for the
Arduino IDE that left out how to get the board's package, so that Claude rewrote the block and the hook sent it back once. The block
now gives that step, and says so where a program was not built for the board.

## What is guaranteed, and what is only guidance

- **By code:** the block's text, its files and its status; that no large download starts without a yes outside a Claude cloud session; that
  the hook sends Claude back at most once in a turn, and writes and shows nothing when the block is there.
- **Guidance, which Claude can still miss:** the opening, sending the files last, nothing after the block, when to ask. The hook
  checks only that the block is there and unchanged. The plugin cannot see whether a file was really sent: Claude says so with
  `sent: false`, and the block then gives the path in place of "just above".
- **The client's own cards** (a summary box, a permission question) are not the plugin's, and can still stand between the files and the block.
- **Not tried:** this version on a real board, on macOS, in WSL, in the desktop app, or in a new browser session of a user.
