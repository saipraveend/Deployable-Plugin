# Changelog

## 0.11.1 (2026-12-31)

A shorter, clearer chat.

- The report is one short block and nothing after it: what it does, **Load it** with the one file and the one action, the checks, what
  is good to know before loading, and the zip to keep. A table appears only for three or more files.
- Loading is explained in one place, the page. If you get stuck, Claude gives the next step, not the whole guide.
- In the browser the files come last, right above the summary.
- Claude no longer asks which computer you have, what you see, or whether a board is plugged in, and no longer opens every chat with a
  line about settings. Say "change settings" when you want them.
- In a Claude cloud session you are not asked about tool downloads: they go to a temporary machine. On your own computer you are still
  asked once, and the question now says what it is for and how large it is. The tool that asks is called `download_tools` (was `setup`).
- While the file for your board is still being built, Claude waits for it by itself. It no longer says "not working yet".
- Everyday names: "Red blink", not red_blink.
- Our own test cases are no longer in the plugin folder.

## 0.11.0 (2026-12-31)

- Reports end with one block made from the recorded results: version, status, files, checks and the next step. It says "confirmed on
  your board" only for what was shown there.
- Files carry a version (`blink-v1.0.html`), and the next chat carries on from it.
- A hook asks Claude once for that block when it is missing. A failed check cannot be left behind a question.
- Deployable knows where Claude Code runs (browser, SSH, WSL, Mac, Windows, Linux) and says what can be tested there.
- `/deployable:start` for a first example.
- **You are asked before large downloads**, once for each computer.
- Python packages for Zephyr are one version each, held to a SHA-256. Adafruit's libraries are checked against their commits.
- The server ships as readable files instead of one minified file.
- The bench over HTTP, its model relay and its shared pages are no longer in the plugin: it talks only to the Claude Code that started it.
  Whoever ran them from the plugin folder builds them from this repository with `npm run bench`.
- Tools have titles. `plugin.json` names the servers contacted, support and privacy.
- Tried on a real board: Arduino GIGA R1 with the GIGA Display Shield, loaded from the page on Windows 11 in Chrome.

## 0.10.1 and earlier

See the [history on GitHub](https://github.com/saipraveend/deployable-plugin/commits/main).
