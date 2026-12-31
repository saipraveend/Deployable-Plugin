# Phase 0: what there is, and what should change

Version looked at: 0.10.1. No code was changed. How each thing is known: **tried** (run on 31 December 2026, in a Claude Code
cloud session), **docs** (Claude Code's own documentation), **code** (read in this repository, not run), **not known**.

## Where Claude can run

The plugin has **no hooks today**. "Hooks" below means: would a hook in the plugin run there?

| Where | What the plugin does today | Would plugin hooks run? | How that is known | What is missing |
|---|---|---|---|---|
| **Browser / cloud** (claude.ai/code) | Loads from the person's account. Simulated run, page and builds work; no USB. Asks Claude to publish the page and to send it as a file | **Very likely** | Tried: a throwaway plugin's Stop hook ran in this container, in a session started from the command line. Docs: hooks run in cloud sessions. **Not tried:** a plugin added to the account, in the browser itself | Does not know it is in the cloud, though the system says so. The page inside the chat does not say up front that it must be downloaded. The zip is made only by the editor tool |
| **Terminal, Linux** | Everything, including load and serial | **Yes** | Docs. The same program was tried in the container | The table gives `result.html`, not its full path. Load and serial were never tried on a real board |
| **Desktop app** | Local session: as the computer it runs on | **Yes** | Docs only: hooks run in the desktop app. Not tried | Nobody has run the plugin there |
| **Desktop app, WSL session** | **Nothing: the app does not load plugins there** | **No** | Docs: "Plugins aren't available in WSL sessions" | The README does not say it. The way round is a terminal inside WSL |
| **Code editor** | VS Code: installs from its own plugin window. JetBrains: runs in its terminal | **Yes** | Docs only. Not tried | What each can show (tables, cards) was not checked |
| **Mac** | Builds for the board, page, load, serial. No simulated run | **Yes** | Docs. Not tried | Says there is no simulated run only once `verify` is called, not at the start. No Mac was ever used |
| **Windows with WSL, terminal** | Works as Linux | **Yes** | Docs. Not tried in WSL | WSL is not recognised anywhere in the code. The page would open in a Linux browser, if there is one, and that cannot see the board. Windows without WSL: nothing runs, and it says so |
| **Remote computer** (SSH, Remote Control) | Works as the remote computer | SSH: **likely**. Remote Control: **likely**, it is a local process | Docs say where commands run, not whether plugin hooks do | Does not notice that the person sits elsewhere, so a board on their desk looks "not connected" |
| **Phone** | The app shows a cloud session, or a computer's through Remote Control | As that session | Docs do not say | The plugin cannot tell that a phone is in use. The page picks the wrong steps: see below |

## Problems found

Reproduced:

1. **A phone gets a computer's steps.** Given an Android phone's name, the page's own rule picks "Linux"; given an iPhone's, "Mac".
2. **The page inside the chat cannot use USB.** In a sandboxed frame Chromium answers "disallowed by permissions policy", although
   the browser offers USB. The same page opened as a file on a computer may use USB and serial. So "download it" is right.
3. **A short reply is long.** A five-line blink sketch gave 3,200 characters: every pin change, plus an instruction to show the
   timeline in the chat. The planned chat needs neither.
4. **There is no version, status or "start here"** in the WHAT YOU HAVE table.

Read in the code, not reproduced: the WSL browser problem above.

Never measured: whether the plugin helps. `compare/` is ready, but no run with a model was ever made.

## What a hook can and cannot promise

Tried with the throwaway plugin:

- It gets Claude's last message, so it can compare the block letter for letter. It sent Claude back once and then stopped.
- **The first message stays on screen.** A wrong block would be followed by a right one. So the hook should ask for the block alone.
- The plugin's own process and the hook both get the session's number, so they can share "this chat built firmware".

Cannot be promised: that Claude copies the block exactly the second time; that a hook runs where the person or their company has
switched hooks off; that a question written as plain text is always recognised. A question card is safe: the turn has not ended.

## Sample chats

These show the **planned** chat. The projects, figures and results are invented. `▸` marks what the client draws, not Claude.

### 1. Browser: a new project, Raspberry Pi Pico 2

> **You:** Make an egg timer for my Pico 2. One button: each press adds a minute. Beep for 3 seconds at the end.

An egg timer for the Raspberry Pi Pico 2: one button, one buzzer.
I can test the timing and the button here in simulation. The buzzer's sound needs your board.
Building freely. I'll only ask when it matters. Say 'change settings' to change that.

**Setting up** · the first project needs a one-time download, a few minutes

**First run** · one press counts down 60.0 seconds, then beeps for 3.0 seconds

**Testing** · fast double presses counted once; fixing that

**Testing** · all 6 checks pass

**Building for the Pico 2** · done, uses 4 % of its memory

▸ *Page beside the chat: Egg timer v1.0, with the button to press and the timeline*
▸ *File: egg-timer-v1.0.html*
▸ *File: egg-timer-v1.0.zip*

The buzzer is on GP15 and the button on GP14; the page shows the wiring.

## Egg timer v1.0: ready to try on your board
Each press adds a minute, and it beeps for 3 seconds at the end. Tested in simulation.

| File | What to do with it |
|---|---|
| **egg-timer-v1.0.html** (start here) | Download it and open it to load your board |
| egg-timer-v1.0.zip | Keep it: code, tests and firmware |

**Checks:** 6 passed · 0 failed · 1 needs your board (the buzzer's sound)
**Next:** download the page, open it on the computer with your Pico, and follow its three steps. The page beside this chat cannot reach USB.

> **You:** The beep is too long, make it 1 second.

**Egg timer v1.1: ready to try on your board**
The beep is now 1 second, measured in simulation; the other 5 checks still pass.
**Load again:** yes. Download egg-timer-v1.1.html; v1.0 has the old beep.
**Next:** load v1.1 and tell me how it sounds.

### 2. Terminal on Linux, board plugged in: existing Zephyr code, Nucleo-G431RB

> **You:** The fan in ~/work/fan should start at 28 °C, not 30. The board is plugged in.

Changing the fan's start temperature in /home/ana/work/fan, for the Nucleo-G431RB.
I can test it in simulation and on your board. The fan's real speed is for you to see.
Building freely. I'll only ask when it matters. Say 'change settings' to change that.

**Before the change** · the fan starts at 30.0 °C, as you said

**Changed** · it now starts at 28.0 °C; everything else measured the same

▸ *Question from Deployable: Load fan v1.1 onto the Nucleo-G431RB at /dev/ttyACM0? This replaces its program. Yes / No* → **Yes**

**On your board** · loaded; it printed "fan on" at 28.1 °C

```
FAN v1.1: CONFIRMED ON YOUR BOARD
The fan starts at 28 °C. The board itself printed this.

START HERE  /home/ana/work/fan/src/main.c
            Changed in place, one line
PAGE        /home/ana/work/fan/fan-v1.1.html
            Open it to see before and after

CHECKS      5 passed, 0 failed, 1 needs you (the fan turns)
NEXT        Warm the sensor and check that the fan turns.
```

This is the plain-text form. A terminal that draws tables gets the same block as in chat 1.

### 3. Windows with WSL: garage door, ESP32-S3

> **You:** Open my garage door over Wi-Fi with an ESP32-S3 and a relay. A press moves the door.

A garage door switch for the ESP32-S3 DevKitC: a relay, switched over Wi-Fi.
I can test the relay's timing here. Wi-Fi, and the door, need your board.
Building freely. I'll only ask when it matters. Say 'change settings' to change that.

▸ *Question card: After a power cut, what should the relay do?*
▸ *1. Stay off, so the door never moves by itself (recommended)*
▸ *2. Finish the last movement*
→ **1**

**First run** · one command closes the relay for 0.5 seconds; it stays off after a restart

**Building for the ESP32-S3** · done

**Problem** · nothing stops a stranger on your Wi-Fi from opening the door; adding a password

**Testing** · 7 checks pass; a wrong password does nothing

▸ *The page opens in Chrome on Windows*

## Garage door v1.0: ready to try on your board
A command with the right password closes the relay for half a second. The relay was tested in simulation; Wi-Fi was only built.

| File | What to do with it |
|---|---|
| **garage-door-v1.0.html** (start here)<br>`\\wsl.localhost\Ubuntu\home\ana\garage\garage-door-v1.0.html` | Open it in Chrome or Edge on Windows to load your board |
| `/home/ana/garage/src/main.c` | Your program |

**Checks:** 7 passed · 0 failed · 2 need your board (joining Wi-Fi, the real relay)
**Next:** leave the door disconnected, plug the board into Windows, and press Load on the page that just opened.

## Suggested changes to the plan

1. **Measure before changing (most important).** Run a small comparison of today's plugin against no plugin *before* Phase 1.
   Afterwards there is no "before" to compare with. It costs money, so it needs a limit from you.
2. **Say how WSL is supported.** Phase 1 should tell desktop app users that WSL sessions load no plugins, and to use a terminal.
3. **Do not detect phones in a tool.** The cloud session looks the same from a phone. Let the page recognise the phone, and let
   Claude say the phone line when the person mentions one. Move the fix for problem 1 from Phase 4 to Phase 1.
4. **When the hook sends Claude back, ask for the block alone,** so the person does not read the report twice. Also try letting the hook
   show the block itself: it would be exact and use no tokens, but it is not known which clients display it.
5. **Let a turn that ends in a question pass.** The cost: a report that ends in a question can miss its block.
6. **Fix what each status means,** decided by the tool, the first that fits:
   needs your answer (a recorded question is open) → not working yet (it does not build, or a stated behaviour fails) →
   works, with known problems (a lesser check fails, each named) → confirmed on your board (this exact version, by the board's own
   output or your word) → ready to try on your board. A program that was only built says "only built, not tested" in the sentence.
   With no board named, the last one reads "ready to try", and Next asks for the board. That is a sixth status: please confirm it.
7. **Phase 4: add ESP32 on Android.** Search results citing Chrome's notes say Chrome 148 added USB serial on Android, which is how the page loads
   an ESP32. iPhone and iPad browsers have neither USB nor serial, so only the Files way is left there. The 2016 Nucleo report
   exists ([Mbed forum](https://os.mbed.com/questions/61964/Android-erases-Nucleo-Flash-Is-this-an-S/), a Nucleo-F303RE); no confirmed fix was found.
8. **Phase 1 needs a real board** for "confirm, load, read, compare". Deployable's own load and serial tools were never tried on one.

## Not checked

- No Mac, Windows, WSL, desktop app, editor, phone or real board was available. Those rows rest on documentation or code.
- Whether a downloaded page may use USB on Android: no source found. It has to be tried.
- Whether a page opened from a `\\wsl.localhost` address may use USB in Chrome on Windows. If not, it must be copied to a Windows folder first.
- Browser support for USB and serial on phones comes from search results; the original pages could not be opened from here.
- The simulated run was tried with one Arduino sketch, only to see today's reply.

Sources: [hooks](https://code.claude.com/docs/en/hooks) · [WSL sessions in the desktop app](https://code.claude.com/docs/en/desktop-wsl) ·
[VS Code](https://code.claude.com/docs/en/vs-code) · [Remote Control](https://code.claude.com/docs/en/remote-control) ·
[USB in WSL](https://learn.microsoft.com/en-us/windows/wsl/connect-usb) · [Chrome 148](https://developer.chrome.com/release-notes/148) ·
[Web Serial support](https://caniuse.com/web-serial)
