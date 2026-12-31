# Phase 1B: ready for the plugin directory

Rules read on 31 December 2026: [submit](https://claude.com/docs/plugins/submit), the
[checklist](https://claude.com/docs/plugins/pre-submission-checklist.md), [publishing](https://claude.com/docs/directory/publish.md), the
[Policy](https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy) and
[Terms](https://support.claude.com/en/articles/13145338-anthropic-software-directory-terms).

## Packaging

| | Before | Now |
|---|---|---|
| Server | One minified file, 2.1 MB | `plugin/server/`: one readable file for each source file (63 now), with comments; npm packages unminified in `vendor/`; the ESP32 page's script in `esp/` |
| Largest file | 2.1 MB | 251 KB (the limit is 256 KB; the build stops above it) |
| Files in the plugin | 102 | 195 (limit 512) |
| Start | `deployable-connector.cjs` | The same path, now a few lines that load `server/` |

Still not readable as text: 6.6 KB of WebAssembly (the page's processor; its source ships as `server/live/cpu.c`), and Espressif's helper
programs for each ESP32, which are chip code from their own npm package.

**Same behaviour.** The packaging was compared with the old file before anything else changed:

- Every tool definition in three modes (19, 48 and 46 tools), and 25 or more replies to the same calls: identical, but for clock times
  and the order in which Ninja compiles.
- Workbench pages: identical, but for times. HTTP mode: replies identical.
- Loading an ESP32, both ways, against a pretend chip: every byte sent is identical, and both end "checked".
- Start-up time: no measurable difference. It starts on Node 20, and Node 20 and 22 build the same files.

**Changed on purpose afterwards:** the bench over HTTP and its model relay left the plugin (they are built outside it with `npm run bench`), the `setup` tool, two or three descriptions that mention it, titles for all tools, and checks on downloads.

**0.11.0, without the bench.** Compared once more with the commit before: every tool definition (20, 49 and 47 tools), the replies, the
hook's reply and the pages are the same, but for the version number, times and compile order. Four server files left the plugin
(`bridge`, `llm`, `session`, `share`). `--port`, `--host` and the other bench options are refused there.

An ESP32 page is now about 160 KB larger, because its script is readable.

## Asking before large downloads

| | |
|---|---|
| Guaranteed by the server | No installer and no chip pack download starts without the recorded yes or `DEPLOYABLE_DOWNLOADS=yes` |
| Done by Claude Code | Putting the question to the person: the tool is marked so. Another client could ignore the mark |
| Not asked about | Small downloads: chip data, Adafruit's libraries, and what the project's own build fetches |

Everything downloaded, run or contacted, with versions, is in the [plugin's README](../plugin/README.md#what-it-runs-downloads-and-contacts);
the reasons and limits are in [SECURITY.md](../SECURITY.md#what-leaves-your-machine). The hosts are declared in `plugin.json`, except
chip makers' own pack servers: the list at keil.com names them, and it changes.

## The directory checker

`claude plugin validate plugin --profile directory --strict`: passed, nothing to report. It says itself that the directory also runs a
safety scan and a policy review, which cannot be run from here.

**What a reviewer may still question**

1. **The installers fetch code** (`git clone`, `pip`, `curl` in `install-zephyr.sh` and `install-renode.sh`). The checklist's advice is to
   remove such commands, ship the code, or have people install it themselves. Zephyr is too large to ship. For a publisher with Verified
   status the scan refuses this; for others the page does not say what happens. This is the largest risk.
2. The server is a Node program, which the validator does not read through, so a person will review it.
3. It runs the project's own build scripts and program without a sandbox.
4. The WebAssembly and chip code named above.
5. The policy asks for a testing account with sample data. Deployable has no accounts; the example prompts need none.
6. The privacy, support and documentation links work once this branch is on `main`.

The seven chip makers' documentation plugins in the marketplace file are separate folders. The directory reads one folder for each
submission, so they are not part of this one.

## Draft listing

| Field | Text |
|---|---|
| Name | Deployable |
| Description | Tell Claude what your device should do, and see it run before you touch a board. Deployable runs Zephyr projects and Arduino sketches on simulated pins, measures the timings you named, and says what passed, what failed and what was not checked. You get a page to try the program on, and a firmware file for your board when you name one. |
| Example prompts | The three in the [plugin's README](../plugin/README.md#try-one-of-these) |
| Support | https://github.com/saipraveend/deployable-plugin/issues |
| Privacy | https://github.com/saipraveend/deployable-plugin/blob/main/PRIVACY.md |

### Note for the reviewer

> **Why it downloads Zephyr.** Deployable checks firmware by building it and running it on simulated pins. The simulator and the drivers
> come from Zephyr, an open-source operating system for small devices. Zephyr is about 700 MB, so it cannot be shipped inside a plugin.
> The compiler for a person's board is fetched the same way, only when they name a board.
>
> **On the user's own computer, the user is asked first.** Before the first large download, Claude Code shows the user a question (the
> `download_tools` tool, marked as needing the user), with the size and the folder in it. This also holds over SSH and whenever the plugin
> is unsure. In a Claude cloud session it does not ask, because the tools go to a temporary machine and not to the user's computer; Claude
> says so in one line. Elsewhere: until they say yes (or set
> `DEPLOYABLE_DOWNLOADS=yes` themselves), the plugin's server does not start an installer. Everything goes into `~/.deployable`, with no
> administrator rights, and deleting that folder removes it.
>
> **What is verified.** Zephyr is checked against one exact commit, and its modules are fetched at the commits that release names. The
> Python packages Zephyr builds with are fixed versions checked by SHA-256. So are the compilers, the Renode emulator and uv.
> Adafruit's libraries are checked against fixed commits.
>
> **What is not verified.** Python packages that a chip maker's Zephyr module asks for (such as Espressif's image tool), the build tools
> pip fetches for the few packages that come only as source, chip description files and packs from keil.com, the chip makers and
> Renode's maker, and the fonts on the page. The description files are read as data and never run.
>
> **To try it.** Use Linux, WSL or a browser session. No board, account or key is needed: type any of the three example prompts. The
> first one takes some minutes, because of the download. The plugin runs the project's own build and program with the user's rights and
> without a sandbox, as `make` would. One real board was tried (Arduino GIGA R1 with its Display Shield); every other result is a
> simulation and is labelled so. It is an independent project, not affiliated with Anthropic.

## Draft data handling answers

| Question | Answer |
|---|---|
| Reads or stores personal data? | It is not built to, and its makers receive none. It stores the person's request, code, results and folder names on the computer where Claude Code runs. |
| Sends data to services other than its declared connectors? | It downloads tools and chip data, so those servers see a network address and what is asked for, such as a chip's name. Questions to a chip maker's documentation server only after the person agrees. No telemetry. |
| How long is data kept? | Until the person deletes `.deployable` in the project and `~/.deployable`. Its makers keep nothing. |
| Intended for people under 18? | No. |

The form also asks for a contact email and four acknowledgements, which only the owner can give.

## Tested

- 1248 tests passed and 5 skipped; 18 of 18 end-to-end checks.
- A clean install by the terminal commands, in an empty home folder on Linux: refused without a yes, then Zephyr with the checked Python
  packages in about a minute on a fast line, a passing simulated run, 1.6 GB on the disk with a Pico 2's compiler.
- The three example prompts in Claude Code with this plugin: all checks passed in simulation. Before those runs, one round had a wrong test
  setting that kept the tools away; Claude then started the server by hand, and those runs do not count.

## Not tested

- Clean installs in the browser and in the desktop app: they need a person's account and computer.
- The question before downloads on a real screen. That the tool carries the mark was tested, and that nothing starts without the yes.
- Mac, Windows, WSL and Arm computers with the new installer lists.
- The new packaging with a real board. The GIGA test was made with the version before it.
- The directory's own scan and policy review.
- A download from a chip maker's pack server. The index of those servers could not be read from here either, so they are not listed
  by name.
