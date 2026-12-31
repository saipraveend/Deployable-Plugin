# Privacy

This is about the Deployable plugin for Claude Code. Last changed: 31 December 2026.

**The makers of Deployable collect nothing.** The plugin has no account, no telemetry, no analytics and no server of its own on the internet: the one it starts runs on your computer and listens on no port. Nothing
you type, no code and no result is sent to us.

## What it keeps, and for how long

All of it is on the computer where Claude Code runs. It stays until you delete it.

| Where | What |
|---|---|
| `.deployable/` in your project | Your request in your words, the requirements, results with the output of builds and runs, and the page |
| `~/.deployable/` | Downloaded tools and chip data, the key records are signed with, the folders last opened, settings that fixed a build, and, on your own computer, your yes to downloads |

Delete these folders to remove everything. A Claude Code session in a browser runs on a computer of Anthropic's, and what is
there goes with that session.

## What leaves your computer

- **Downloads.** On your own computer you are asked once before the large ones. In a Claude cloud session you are not: they go to that
  temporary machine. Tools, libraries and chip data come from the servers listed in the [security notes](SECURITY.md#what-leaves-your-machine).
  Each of them sees your network address and what is asked for, such as the name of a chip. Their own privacy terms apply.
- **A chip maker's documentation server,** only if you agree to it. It then receives the questions Claude asks about your chip.
- **Google Fonts,** when you open a page Deployable made while online.
- **Claude.** What you type and what the plugin's tools answer is part of your conversation with Claude, under
  [Anthropic's terms](https://www.anthropic.com/legal/privacy). Deployable makes no call to a model itself.

A page or zip you share holds your request, your code and your results. Read it first. Names and values that look like secrets are
hidden on the page, but one under an ordinary name is not recognised.

## Questions

[Open an issue](https://github.com/saipraveend/deployable-plugin/issues). For something private, use **Report a vulnerability** on the
repository's [Security tab](https://github.com/saipraveend/deployable-plugin/security).
