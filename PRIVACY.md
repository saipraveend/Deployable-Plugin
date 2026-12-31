# Privacy

This is about the Deployable plugin for Claude Code. Last changed: 31 December 2026.

**The makers of Deployable collect nothing.** There is no account, no telemetry, no analytics and no server of ours: the one the plugin starts runs on your computer and listens on no port. Nothing you type, no code and no result is sent to us.

## What it keeps

Everything stays on the computer where Claude Code runs, until you delete it.

| Where | What |
|---|---|
| `.deployable/` in your project | Your request in your words, requirements, results with the output of builds and runs, and the page |
| `~/.deployable/` | Downloaded tools and chip data, chip makers' answers, the key records are signed with, the folders last opened, settings that fixed a build, and your yes to downloads |

A Claude Code session in a browser runs on a computer of Anthropic's, and what is there goes with that session.

## What leaves your computer

- **Downloads.** The servers are [listed in the security notes](SECURITY.md#what-leaves-your-computer). Each sees your network address and what is asked for, such as a chip's name. Their own privacy terms apply.
- **Questions to a chip maker's documentation server,** only if you agree.
- **Google Fonts,** when you open a page Deployable made while online.
- **Your conversation with Claude.** What you type and what the tools answer is part of it, under [Anthropic's terms](https://www.anthropic.com/legal/privacy).

A page or zip you share holds your request, code and results. Read it first: a secret under an ordinary name is not hidden.

## Questions

[Open an issue](https://github.com/saipraveend/deployable-plugin/issues). For something private, use **Report a vulnerability** on the [Security tab](https://github.com/saipraveend/deployable-plugin/security).
