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

The first Zephyr request sets Zephyr up on the machine (about 500 MB, once). Simulated runs need Linux, or
Windows with WSL.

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

`npm run bundle` rebuilds `plugin/deployable-connector.cjs` from `server/src`. Commit the rebuilt file: the
plugin is installed straight from this repository. `.claude/skills/firmware/SKILL.md` is a copy of the plugin's
skill, kept in step by `npm run skill`, so that a session opened on this repository has the skill too.

To check how Claude uses the plugin (each case runs in a fresh session against recorded tool replies, so nothing is
built; a run costs well under a dollar):

```bash
cd plugin && claude plugin eval . --runs 1 --no-publish --trust-plugin --allow-tools Write Edit --ablation none
```

Nothing here has been certified, and a simulated run is not a run on hardware.
