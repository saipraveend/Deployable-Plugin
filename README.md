# Deployable for Claude Code

You say what a device should do. Claude writes the firmware. Deployable holds it to what you asked, builds it,
runs it on pretend pins, and tells you which requirements were shown to work, by what, and which were not.

## Install

```bash
claude plugin marketplace add saipraveend/deployable-plugin
claude plugin install deployable@deployable
```

Then, in any folder:

> Zephyr, no board yet. Blink the LED twice a second and print a counter once a second.

The first Zephyr request sets Zephyr up on the machine (about 500 MB from github.com and pypi.org, once, into
`~/.deployable/zephyr`). Simulated runs need Linux, or Windows with WSL.

## What it does, and what it does not

- **Zephyr applications** are planned, run on pretend pins, checked, and built for your board.
- **Other frameworks** (Arduino, ESP-IDF, PlatformIO, STM32Cube HAL, FreeRTOS, Mbed, Rust, MicroPython, the Pico SDK,
  bare metal, Linux on a single-board computer) are planned and held to your words in the same way, but **not
  simulated**. For those, Deployable builds the project where its build tool knows the build system (make, CMake,
  PlatformIO, ESP-IDF, cargo), programs a board plugged into this computer when you allow it, reads the board's
  serial port, judges a logic-analyser capture, and records what you see at the board. Claude writes the code in the
  framework you asked for.
- **Bare-metal starter code** for a few Arm chips is included; it runs in QEMU or Renode, where only what the
  program prints is read (no pins).
- When Deployable cannot do a part of a request, its reply says `NOT SUPPORTED BY DEPLOYABLE`, says what it still
  does, and Claude carries on without claiming a result for that part.

## What runs on your computer

Deployable is a local program with your rights. **`verify` and `build` run the project's own build scripts (CMake,
Makefiles, `build.rs`) and the program built from it, on this computer, without a sandbox.** Use it on projects you
trust, as you would `make`; for code you do not trust, work in a container or a virtual machine. Programming a
board, reading or writing a serial port, and recording what you saw at the board each ask you first, every time.
[SECURITY.md](SECURITY.md) says what is trusted, what leaves the machine, and where state is kept.

## What happens

1. **Plan.** Claude asks about anything your request leaves open, then records your words, your answers and a
   requirement list. Rules (not a model) check that every requirement comes from your words and that every figure
   is carried unchanged.
2. **The workbench.** A page opens beside the chat: your request, each requirement with the words it came from, the
   board drawn with its LEDs and buttons, the code, and a log. It updates after every step, in the same place.
3. **Code and verify.** Claude writes the code and runs it on Zephyr's `native_sim` board with pretend pins. Each
   timing and count a requirement asks for is measured from the run and decided by arithmetic. The page replays
   the run on the drawn board and shows the timeline.
4. **Your board.** Name a board (`nucleo_g431rb`, `nrf52840dk/nrf52840`, `rpi_pico`) and the image is built for
   it too. Claude sends you the file once every check passes, tells you how to put it on the board, and records
   what you see there, as you said it. Flashing happens only when you ask for it.
5. **On the chip.** Where the chip is known (`STM32G431RB`), the board image also runs on a bare processor core
   (Renode, set up on first use) and the page lists which peripherals it set up and which interrupts it enabled: a
   check that the image starts the parts your request needs, not a run on the board.

Where a chip maker's documentation server is set up in `~/.deployable/knowledge.json` (the format is at the top of
`server/src/knowledge.ts`), Claude can also check the chip's known errata and search the maker's own documentation.

What decided each result is always shown: a rule over the run's own figures, your word at the board, or (marked
as such) Claude's judgement. A simulated run is never reported as a run on hardware, and a judgement never
overrules a failed check.

## What it keeps, and where

- **In the project, `.deployable/`**: your request, the requirement list, the record of each build and run with its
  output, and the workbench page. The request, requirements and evidence files are plain text and can be committed as
  a record; the folder's own `.gitignore` leaves out what is remade on each computer (build trees, the page, locks).
  Build and run output is kept as it was printed, so look before you commit it.
- Every record is signed with a key that stays on this computer (`~/.deployable/canvas-key`). A `.deployable/`
  folder that came from another computer, or was made before this version, is shown as **"recorded on another
  computer, not counted here"** until `verify` is run again on this computer.
- **In your home, `~/.deployable/`** (readable by you alone): Zephyr and Renode, downloaded chip data, the key, the
  list of project folders you opened, and `workspaces/.experience/`, which keeps the settings lines that fixed a
  board build so the next project on that board is told about them (values of settings named like passwords or keys
  are not kept). Delete `~/.deployable/workspaces/.experience` to forget them, or all of `~/.deployable` to remove
  everything; both are made again when needed.
- The workbench page shows your code. Its Code tab leaves out files named like secrets and shows the values of
  settings named like passwords, keys or tokens as "(hidden)". That is by name only: a secret under another name is
  still on the page, and is published with it if the page is published.

## What is here

| Folder | What it is |
|---|---|
| `plugin/` | What Claude Code installs: the skill, the server as one file, the Zephyr and Renode installers |
| `server/src/` | The server's source: the request rules, the simulated run and its checks, the workbench page, builds |
| `plugin/evals/` | Cases for `claude plugin eval`: Claude plans before coding, asks about what is left open, never reports a failed check as passed |
| `.claude-plugin/` | The list that lets `claude plugin install` find the plugin |

## Working on it

```bash
npm install
npm run check
```

`npm run bundle` rebuilds `plugin/deployable-connector.cjs` from `server/src`; the plugin is installed straight
from this repository, so that file is what people run. **A pull request does not edit the bundle**: change
`server/src`, and a maintainer rebuilds it with `npm run bundle` after review (a change to the bundle in a pull
request is not reviewable and is not merged). `.claude/skills/firmware/SKILL.md` is a copy of the plugin's skill,
kept in step by `npm run skill`, so that a session opened on this repository has the skill too. Opening this
repository in Claude Code asks before starting its own copy of the server (`.mcp.json`).

The self-hosted bridge mode (the same file without `--stdio`) takes its token from `DEPLOYABLE_BRIDGE_TOKEN`, or
makes one in `~/.deployable/bridge-token`; it is not accepted on the command line, and is printed only to a
terminal. A relative `mcpJson` path in `knowledge.json` is read from that file's own folder.

To check how Claude uses the plugin (each case runs in a fresh session against recorded tool replies, so nothing is
built; a run costs well under a dollar):

```bash
cd plugin && claude plugin eval . --runs 1 --no-publish --trust-plugin --allow-tools Write Edit --ablation none
```

Nothing here has been certified, and a simulated run is not a run on hardware.
