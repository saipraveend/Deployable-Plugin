# Deployable for Claude Code

You say what a device should do. Claude writes the firmware. Deployable holds it to what you asked, builds it,
runs it on pretend pins, and tells you which requirements were shown to work and which were not.

## Install

You need Linux on x86-64, or Windows with WSL 2, and Node 20 or later. On Ubuntu or Debian:

```bash
sudo apt-get install -y python3-venv git cmake ninja-build gcc g++ gcc-arm-none-eabi libnewlib-arm-none-eabi qemu-system-arm cppcheck
```

The last four are for real boards, bare-metal projects and static analysis; a simulated Zephyr run does without
them. Then:

```bash
claude plugin install deployable --marketplace saipraveend/deployable-plugin
```

Then, in any folder:

> Zephyr, no board yet. Blink the LED twice a second and print a counter once a second.

The first Zephyr request sets Zephyr up on the machine (about 500 MB, once), and the first one that needs the
Renode emulator installs that (about 85 MB, once). Both go in `~/.deployable`; delete that folder to remove them.
A real board also needs its chip maker's Zephyr module, fetched on the first build for it.

## Check it works

```bash
npm install && npm run e2e
```

This runs the plugin as Claude Code does: correct firmware must pass, faulty firmware must fail, and a bare-metal
program must keep the same time in Renode and QEMU.

## What is here

| Folder | What it is |
|---|---|
| `plugin/` | What Claude Code installs: the skill, the server as one file, the Zephyr installer |
| `server/src/` | The server's source: the request rules, the simulated run and its checks, the workbench page, builds |
| `.claude-plugin/` | The list that lets `claude plugin install` find the plugin |

## Working on it

```bash
npm install
```

```bash
npm run check
```

`npm run bundle` rebuilds `plugin/deployable-connector.cjs` from `server/src`. Commit the rebuilt file: the
plugin is installed straight from this repository. `.claude/skills/firmware/SKILL.md` is a copy of the plugin's
skill, kept in step by `npm run skill`, so that a session opened on this repository has the skill too.

Nothing here has been certified, and a simulated run is not a run on hardware.
