# Plan: improve Deployable in phases

Any session can continue from here: read the progress table, then do only the phase marked next. The request below is the
owner's message, word for word. Do not edit it; agreed changes go under "Changes agreed".

## Progress

| Phase | State | Where |
|---|---|---|
| 0: look and plan | Approved | [PHASE-0.md](PHASE-0.md) |
| 1: the chat, and where Claude is running | Approved | [PHASE-1.md](PHASE-1.md) |
| 1B: ready for the plugin directory | Approved | [PHASE-1B.md](PHASE-1B.md) |
| 1C: a shorter, clearer chat (0.11.1) | Built, waiting for approval | [PHASE-1C.md](PHASE-1C.md) |
| 2: the page and every board | Paused until 0.11.1 is approved | |
| 3: schematics, custom boards, existing code | Not started | |
| 4: phones and tablets | Not started | |
| 5: prove it and trim it | Not started | |

## Changes agreed

- The [suggested changes of Phase 0](PHASE-0.md#suggested-changes-to-the-plan) are approved, except the first: the comparison before
  Phase 1 was skipped. Version 0.10.1 stays in git (commit 14c2672), so it can still be compared later.

**All phases**

- One lean skill, few hooks, nothing added to every prompt, no telemetry. Never collect user data without clear consent.
- Keep the core separate from anything specific to Claude.
- Never make an existing free feature paid.

**Version 0.11.1** (it replaces what Phase 1 says about the chat, where they differ)

- Opening: one or two sentences. No settings line. Final message: the END block and nothing else.
- END block: "Load it", "Checks", "Good to know" and "Keep" for one page and a zip; a table only for three or more files.
- Questions only when the answer changes what is built, or an action could be unsafe, permanent, public or costly.
- No question about tool downloads in a Claude cloud session. Everywhere else, once.
- Nothing made for our own testing goes into the released plugin.

**Phase 1**

- "Confirmed on your board" only when everything asked for that needs the board was shown there, for that exact version, and nothing
  asked for is undecided. Otherwise "ready to try on your board", with how much is confirmed.
- The hook lets a question through only when the work waits for it, by recorded state where possible. It sends Claude back at most once.
- "Nothing measured" and "only built, not tested" are in the heading, and the next step offers to test first where that is possible.
- The sixth status, "ready to try", is accepted for when no board is named.
- One simple starting command for new users. Normal requests work without it.
- The plugin author is "Saipraveen (Deployable)". Keep NOTICE and CITATION.cff correct with it.
- Tool replies are checked against the design principles of
  [chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/design-principles.md).
- Shorten the skill description only if tests show that it still starts when it should.
- The first real load is on an Arduino GIGA R1 with the GIGA Display Shield. The paid comparison is not run now: ask again after it.

**Phase 1B: ready for the plugin directory** (after Phase 1 is approved; no feature changes)

- Read the current rules at claude.com/docs/plugins/submit, its pre-submission checklist, and the Software Directory Policy and Terms.
- Ship readable code instead of the 2.1 MB minified connector, in files under the size limit where practical, with the same behaviour.
- List everything downloaded, run or contacted, with versions and reasons, and declare the hosts. Pin versions and verify downloads
  where possible. Ask the user before large downloads or system changes.
- Check whether the other plugins in the marketplace file affect the submission.
- Add `displayName` and a privacy link to `plugin.json` if the format supports them.
- README: one real result first, three tested example prompts, what works on each computer, limits, troubleshooting, support contact
  and privacy. Say that desktop app WSL sessions do not load plugins. Add a CHANGELOG.
- Label every result as simulated or run on a board. List a board as working only if it was tried.
- Run `claude plugin validate` and all tests. Test a clean install in the browser, the terminal and the desktop app, and say which
  could not be done.
- Draft the listing text and the data handling answers. The owner submits it. Do not claim to be official or endorsed.
- Stop for approval at the end.

**Phase 2**

- Propose the smallest set of boards that covers each loading method, with a test sheet for each.
- Add a small "Made with Deployable" link to generated pages that the user can turn off. Never in their firmware or source code.

**Phase 3**

- Stop and ask the owner about scope before any design or code is committed.

**Phase 5**

- Extend `plugin/evals` to test that Deployable starts for firmware requests, stays quiet for others, gives a correct END block, and
  never claims a board result without a board.

## The request

Improve the Deployable plugin in phases. First save this whole message as docs/PLAN.md on a working branch and track progress there, so any later session can continue from it. Do one phase at a time and stop for my approval after each.

GOAL
The easiest way inside a Claude chat to go from an idea, a schematic or existing code to a working device, for any board, framework and application.

RULES FOR EVERY PHASE
- Claude decides how to design, write, debug and explain. Deployable supplies facts: board data, measurements, files, versions, status, loading and what the real board did. Better models must be able to do more with no plugin change.
- Check what exists first. Keep what works and reproduce problems before fixing them.
- Put behaviour in tools and their replies. The skill text must not grow. Remove instructions that a strong model does not need.
- Never call a simulated result a board result. Show every failure and everything not checked.
- Do not write fixes for one example or board. Test with varied boards, frameworks and projects.
- Tell me what a tool or hook guarantees, what is only guidance and what was not tried on real hardware.
- Do not publish, merge or release without my approval.

PHASE 0: LOOK AND PLAN (no code changes)
- Make a table of where Claude can run: browser/cloud, terminal, desktop app, code editor, Mac, Windows with WSL, remote computer, phone. For each: what the plugin does today, whether plugin hooks run there, how you know, and what is missing.
- Write short sample chats, using the format in Phase 1, for the browser, a local terminal and Windows with WSL. Show every message the user would see, including cards, files and the END block.
- Suggest changes to this plan if you see a better way.
Stop.

PHASE 1: THE CHAT, AND WHERE CLAUDE IS RUNNING
Chat format (the main work of this phase):
- START: two lines. What is being built and for which board; what can and cannot be tested here. Then begin with sensible defaults, without a settings card.
- DURING: one short line when the stage changes or something important happens: **Stage** · result so far. Show the first working proof early, such as a picture or a measured result. No logs, tool names or internal methods. Report a problem that affects the user at once.
- QUESTION: use the client's question card, only when the answer changes the result or an action could be unsafe, permanent, public or costly. Recommended choice first. Without cards, use a short numbered list.
- END: always this block, in this order:
  1. Heading: project, version and one status: needs your answer / not working yet / works, with known problems / ready to try on your board / confirmed on your board.
  2. One or two sentences: what it does and how that was shown (simulation, only built, or real board).
  3. File table: file, what to do with it. Exactly one marked "start here".
  4. Checks: passed, failed, need the board. Name every failure.
  5. Next: one step, correct for where the user is working.
- Small fixes get a shorter end: status, what changed, whether to load the board again, and next. Questions get a plain answer with no block.

Example of the END block (the format, not the content, is fixed):

## Plant monitor v1.0: ready to try on your board
The light comes on 2 seconds after the soil gets dry. Tested in simulation.

| File | What to do with it |
|---|---|
| **plant-monitor-v1.0.html** (start here) | Open it to load your board |
| plant-monitor-v1.0.zip | Keep it: code, tests and firmware |

**Checks:** 7 passed · 0 failed · 2 need your board
**Next:** download the page, open it in Chrome or Edge, and press Load.

Enforce it:
- Extend the existing WHAT YOU HAVE reply so that a tool creates the whole END block from recorded results and real files. Claude may add a short explanation before it, but must include the block unchanged.
- Add a hook that runs before Claude finishes a turn in which firmware was built or changed. If the current block is missing, altered or out of date, send Claude back once with the correct block. It must never loop, block a question to the user, or run in chats that do not use Deployable.
- Test the hook in the browser, desktop app and terminal. Where hooks do not run, rely on the tool reply and tell me.
- Give the block a plain-text form for clients that do not show tables.
- Claude stays free in how it designs, codes, debugs and explains. Only the facts and the END block are fixed.

Settings:
- The defaults are: build freely, and ask only when it matters. The other choices are: follow strict requirements, and decide for me.
- Say once per project, in one line: "Building freely. I'll only ask when it matters. Say 'change settings' to change that."
- Show the settings card first only for formal or safety work, or when the user asks. Save the choices with the project.
- With "decide for me", do not ask about design or trade-offs. Record the choices and name the most important ones just before the END block.
- With strict requirements, the user always approves the requirement list first.
- In every setting, stop before anything that could hurt people or hardware, change a chip permanently, erase data, publish, spend money, or drop something the user asked for. The client's own permission prompts and the confirmation before loading a board always stay.

Where Claude is running:
- A tool detects where commands run, what the client can show and whether the board can be reached. If unsure, ask. Never guess that a board is or is not connected.
- Board reachable: confirm, load, read its output, compare, fix and repeat in the chat.
- Browser/cloud: show the result beside the chat, and give one downloadable page to open in Chrome or Edge, plus a zip. A page inside Claude cannot reach USB, so say that it must be downloaded. Say plainly when a new version must be downloaded, and avoid repeated downloads.
- Windows with WSL: a USB board normally belongs to Windows and is not visible in WSL. Open the page in the Windows browser.
- Mac: say early that there is no simulated run, and never describe a successful build as tested.
- Terminal: everything must be clear as text, with full file paths.
- Phone or tablet: for now, say that loading from it comes later and that this chat can be opened on a computer.
- Edit the user's own files in place when Claude works on their computer. Give a zip there only when asked, and leave it out of the END block otherwise.

Saving context:
- Tools return the outcome, key figures, the first real error and the path of the full log. Never hide a failure to save space, and never run fewer checks.
- Save settings, versions, results and open problems with the project, so "continue my project" works in a new chat.
Stop.

PHASE 2: THE PAGE AND EVERY BOARD
- Keep the existing HTML page and its format. Improve only what is missing or broken, and do not redesign it.
- If a section has nothing to show, say why instead of leaving it out. Results of the project's own tests appear too, including failures.
- After loading, show the board's live output where possible, ask at most three things only the user can see, and copy one report for Claude. Show the version, and detect a report from an old one.
- Three ways to load: from the page, as a USB drive, or with the maker's program. If a board cannot be loaded from the page, say so and why, then give exact steps for that board and computer, how to know it worked, and the likely fix if not. Use the maker's documentation and never guess.
- Make one board of each kind work very well on real hardware before adding more. Publish which boards were tried.
Stop.

PHASE 3: SCHEMATICS, CUSTOM BOARDS AND EXISTING CODE
- Accept schematics, netlists, code, parts lists, datasheets and photos. Reply first with what was understood and what is unclear. Keep the user's files private, and leave the originals unchanged except for code edits they asked for.
- Read netlists and KiCad files with a tool; then support PDFs and pictures. Make a hardware map of pins, parts, buses, voltages and programming connector, with the source of each entry and whether it was read exactly, read from a picture or assumed.
- Check the map against the chip maker's data, and against the user's code. Show mismatches and never silently choose. Ask about unclear pins that drive power, motors, heaters or batteries.
- Record how existing code builds and behaves before editing, and compare afterwards. Keep its framework, structure and style.
- Create board files for custom boards. Offer a small bring-up program that tests one thing at a time, with risky outputs off.
- Never show an uncertain pin as certain, and never call this a hardware approval.
Stop.

PHASE 4: PHONES AND TABLETS
- For boards that appear as a USB drive, send the firmware file itself and guide the user to copy it with the Files app. Test on Android, iPhone and iPad.
- A 2016 report says that connecting a Nucleo to Android erased its program. Test this, and warn users until it is settled.
- Test the USB loader in Android Chrome, starting with the Arduino GIGA. First check that a downloaded page is allowed to use USB there. Show a Load button only where it really works.
Stop.

PHASE 5: PROVE IT AND TRIM IT
- Compare with Claude without the plugin: same prompts and model, judged without knowing which is which. Include simple and complex projects, new and existing code, and boards that cannot be simulated.
- Measure firmware quality, wrong claims of success, steps from idea to running board, questions asked, time and tokens. Report where Claude alone wins.
- Remove whatever does not help. Then prepare the release for my approval.

At the end of Phases 1 to 4, run a small version of this comparison. For each phase report: what changed, what was tested, what was not, and what you need from me, such as trying a board.

Start with Phase 0 now.
