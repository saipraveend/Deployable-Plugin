# Security

## Reporting a problem

Please report security problems privately, through this repository's **Security** tab ("Report a vulnerability"),
not in a public issue. Say what an attacker controls, what happens, and how to reproduce it.

## What Deployable trusts, and what it does not

Deployable's server runs on your machine with your own permissions, started by Claude Code over stdio. It is built
on these assumptions:

- **Tool arguments are not trusted.** They come from the model, and a model can be steered by what it reads (a
  cloned repository, a web page, a device's output). The server keeps every file it reads or writes inside the
  project folder, which must be within the folder Claude Code was started in, and runs only the build, emulator and
  flashing programs it names itself, never a command taken from an argument.
- **What a program prints is not trusted.** Firmware output, build logs, serial data and recordings are shown as data:
  escaped in the workbench page, and never read as the server's own instructions.
- **Files in a project are not trusted.** A recording, an overlay or an earlier `.deployable/` folder from someone
  else's repository cannot make a requirement pass: verdicts come only from runs the server made itself or from the
  person's own word, recorded through `requirement_witness`.
- **Your own configuration is trusted.** `~/.deployable/knowledge.json` and the environment variables it names are
  written by you; the programs it lists are started as you.

## What leaves your machine

- Installing Zephyr, Renode and vendor data downloads them from their publishers (GitHub, the Zephyr project,
  Antmicro, chip makers' public repositories, Arm's pack index), over HTTPS.
- Vendor knowledge sources you list in `knowledge.json` receive the questions Deployable sends them.
- The workbench page loads its fonts from Google Fonts when it is opened.
- Nothing else: no telemetry, and no model calls in the plugin's stdio mode. The model relay in `llm.ts` exists only
  in the self-hosted bridge mode (`deployable-connector.cjs` without `--stdio`), with a key the bench's owner sets.
