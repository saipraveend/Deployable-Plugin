# Deployable for Claude Code

**Tell Claude what your device should do, or give it the code you already have. Watch it run, screen and lights included, before you touch a board.**

![A temperature lamp running on the Deployable workbench: an OLED shows the temperature rising, a ring of 12 LEDs turns from blue to red, a button switches Celsius to Fahrenheit, and every requirement is ticked](docs/images/lamp.gif)

<sub>**Simulated run**, replayed: an Arduino sketch with Adafruit's own display library, on simulated pins. Request: "A room temperature lamp for my Arduino Uno. Show the temperature on a small OLED and as a colour on a ring of 12 LEDs, blue when cold and red when hot. A button switches between Celsius and Fahrenheit."</sub>

**On a real board:** an Arduino GIGA R1 with its Display Shield, loaded from the page Deployable made, on Windows 11 in Chrome. The light, the screen, touch and restarting after unplugging all worked. It is the only board tried so far.

Beta 0.11.1 · in your browser, or on Linux and Windows with WSL · free and open source, [Apache-2.0](LICENSE)

## Start

### In your browser

Nothing to install. You do steps 1 and 2 once:

1. Open [claude.ai/customize/plugins](https://claude.ai/customize/plugins), signed in with your own Claude account. Choose **Add**, then **Add marketplace**, and paste `saipraveend/deployable-plugin`.
2. Select **deployable**, then **Add**.
3. [Open the example](https://claude.ai/code?prompt=Use%20the%20Deployable%20plugin%20%28if%20you%20don%27t%20have%20it%2C%20stop%20and%20tell%20me%29.%20Write%20firmware%20that%20blinks%20an%20LED%20twice%20a%20second%20and%20prints%20a%20counter%20once%20a%20second.%20I%20don%27t%20have%20a%20board%20yet%2C%20so%20run%20it%20on%20simulated%20pins.), or start a new session at [claude.ai/code](https://claude.ai/code) and say what your device should do. Where it asks for a repository, choose **Start from scratch** to try it, or your own GitHub repository to keep the work there.

When you start from scratch, ask Claude to send you the files before you leave: nothing else keeps them. This needs a Claude plan that includes Claude Code on the web (Pro, Max, Ultra, Team or Enterprise). In a team, an owner may have to allow the plugin.

### On your computer

Paste this into a terminal, in the folder where you keep your projects. It installs the plugin, then starts with an example:

```bash
claude plugin install deployable --marketplace saipraveend/deployable-plugin && claude "Write firmware that blinks an LED twice a second and prints a counter once a second. I don't have a board yet, so run it on simulated pins."
```

You need [Claude Code](https://code.claude.com/docs/en/setup) 2.1.292 or newer, [Node.js](https://nodejs.org) 20 or newer, `git`, `curl` and a C compiler (`gcc`). No board, no Zephyr, no Arduino IDE. The first run asks before it downloads, then sets up about 1 GB on your disk, once (more for some boards).

<details>
<summary><b>Install from inside Claude Code</b></summary>

Paste these one at a time:

```
/plugin install deployable --marketplace saipraveend/deployable-plugin
```

```
/reload-plugins
```

`/mcp` then lists `deployable` as connected.

Not sure what to ask? Type `/deployable:start`. You can also just say what you want to build.

</details>

<details>
<summary><b>Using VS Code, the desktop app, the web, or an older Claude Code?</b></summary>

| Where you use Claude Code | How to add Deployable |
|---|---|
| **Terminal** (also inside JetBrains) | The commands above. |
| **Terminal, before version 2.1.275** | In your shell, not in Claude: `claude plugin marketplace add saipraveend/deployable-plugin`, then `claude plugin install deployable@deployable`. |
| **VS Code extension** | Paste `vscode://anthropic.claude-code/install-plugin?plugin=deployable&marketplace=saipraveend/deployable-plugin` into your browser's address bar, or type `/plugins`. On the **Marketplaces** tab add `saipraveend/deployable-plugin`, then install **deployable** on the **Plugins** tab. |
| **Desktop app**, Code tab | Not in its WSL sessions: they do not load plugins. Otherwise add it to your account with the browser steps under [Start](#start), or once in a terminal as above. |
| **Claude Code on the web** | The browser steps under [Start](#start). A plugin installed only on your computer is not in your browser sessions. |

We ran the terminal steps. The other rows follow [Claude Code's own guide](https://code.claude.com/docs/en/discover-plugins).

</details>

## What you can ask for

**There is no command to learn.** Say what the device should do, and Claude uses Deployable by itself. To call it by name, start your request with `/deployable:firmware`. Name your board or say you have none, name the parts, and give numbers ("twice a second", "above 28 °C"): the simulated run is measured against them.

These three were typed into Claude Code with the plugin and passed their checks in simulation: the blinking LED under [Start](#start), **New firmware**, and **A screen or lights** below.

| You want | Say something like |
|---|---|
| **New firmware** | Write firmware that toggles an LED each time I press a button, and ignores switch bounce shorter than 20 ms. I don't have a board yet, so run it on simulated pins. |
| **A change to your own code** | Look at the sketch in `greenhouse/`. Tell me what it does, then make the fan start at 28 °C instead of 30, and keep everything else as it is. |
| **A bug found** | My pump sometimes runs twice when I press the button once. The code is in `pump/`. Find out why and fix it. |
| **A screen or lights** | Write an Arduino sketch that shows a countdown from 10 on a 128x64 OLED and lights a ring of 12 LEDs one by one as it runs. |
| **A file for your board** | Write firmware for my Raspberry Pi Pico 2 that blinks the on-board LED 4 times a second, and give me the file to load onto it. |
| **Your own editor** | Open this in VS Code so I can carry on there. |

## What happens

1. **Claude builds it**, with the design, libraries and look it thinks best. It asks only where a wrong guess would waste your work.
2. **It runs it** on simulated pins with the buttons pressed, the sensors warmed and the commands typed.
3. **You play with it** on a page beside the chat. Your program runs there: touch its screen (tap, swipe, pinch), press its buttons, move its sensors, type to it, and watch the screen, the lights and the motors answer. What was tested is there too, to play back.
4. **Every timing is measured.** Arithmetic on the run decides what passed, not Claude's opinion of its own code. A wrong one is fixed and run again. You are told what passed, what failed and what was not checked.
5. **You get one short summary**: what was checked, and the one page to open. It puts the program on your board and shows how full its memory is.

**Want it another way?** Claude builds freely and asks only when it matters. Say "change settings" to choose strict requirements, or to leave every design choice to Claude.

**Need sign-off or traceability?** Say "use strict mode". Claude then turns your words into a requirement list, asks you to confirm it, and holds each one to evidence. You can switch at any time: [light and strict](docs/DETAILS.md#light-and-strict).

![The page beside the chat: a thermostat running on the drawing of an Arduino GIGA. A finger drags the slider on its screen to 25 C, the heater button is on, and the LED and the printed lines follow.](docs/images/try-it.png)

### It shows what a change did to your code

Before it edits a project of yours, Claude runs it and keeps that run. After each change you see what is different, and that the rest is not:

![A table of four signals. D13 was on 503 ms and off 503 ms and is now on 262 ms and off 262 ms. D6, D9 and the printed lines are the same.](docs/images/before-after.png)

## What works with what

| | Runs on simulated pins | File for your board |
|---|---|---|
| **Arduino sketches** | ✅ With OLED and character displays, NeoPixel and FastLED strips, servos, DHT and ultrasonic sensors | With `arduino-cli`, or press Upload in the Arduino IDE |
| **Zephyr** | ✅ With displays, LED strips and sensors | ✅ For the 1,191 boards Zephyr 4.5.1 describes, compiler included. [Which we built for](docs/DETAILS.md#what-is-supported); one was tried for real |
| **ESP-IDF, STM32Cube, PlatformIO, MicroPython, Rust and others** | Not yet. Claude writes the code, and you check it on the board | With the tools you have installed |

Name your board the way you would say it: "Pico 2", "ESP32-S3 DevKitC", "Nucleo G431RB". The page has a button that puts the program on it.

How each kind is loaded, from the makers' guides. Only the GIGA on Windows was tried:

| Your board | How it is loaded | Windows | Mac | Linux |
|---|---|---|---|---|
| Raspberry Pi Pico, most Nucleo and Discovery boards, and others that show up as a USB drive | Save the file onto the drive | Nothing to install | Nothing to install | Nothing to install |
| ESP32 family | From the page, in Chrome or Edge | Usually nothing | Usually nothing | One command, once |
| Arduino GIGA, Portenta H7, Nicla Vision, and STM32 boards loaded over USB | From the page, in Chrome or Edge | One setting, once | Nothing to install | One command, once |
| The rest | With the maker's tool, which the page names | The tool | The tool | The tool |

The page sees which computer it is on and shows the steps for that one.

![How full each memory of the board is. A coin toss on an Arduino GIGA fills 34 % of its program memory, 57 % of its working memory and 27 % of its extra memory, with the biggest pieces of each named.](docs/images/inside.png)

**Not simulated:** Wi-Fi, Bluetooth, USB, CAN, motors under load, and anything electrical. The code for them is still written, and Claude says it was not checked.

**Not tried by us yet:** any physical board but the GIGA, Deployable's own tools for flashing and reading a serial port with a real board, macOS, and running Claude Code in WSL. macOS has no simulated run. A pass in simulation is not a pass on hardware, so do not rely on it alone for a device that can hurt someone. [How far each part was tested](docs/DETAILS.md#what-is-supported).

## Good to know

- **Cost:** about 350 tokens are added to each session, and about 9,000 more when you make a firmware request, before the code itself (strict mode: about 11,000).
- **Safety:** Deployable runs your project's build scripts and program on your computer with your rights, so use it on projects you trust. Programming a board and using its serial port ask you first, every time. More in [SECURITY.md](SECURITY.md).
- **Downloads:** on your own computer you are asked before the first large one, once. In your browser nothing is asked: the tools go to a temporary machine of Claude's, not to your computer.
- **Privacy:** no telemetry, and we collect nothing: [privacy](PRIVACY.md). [What leaves your computer](SECURITY.md#what-leaves-your-machine).

<details>
<summary><b>Let Claude ask your chip's maker</b></summary>

These makers run documentation servers that Claude can question. Add the one for your chip. What you ask then goes to that company.

| Your chip | Paste into Claude Code | Account |
|---|---|---|
| Renesas (RA, RX, RZ) | `/plugin install renesas-docs@deployable` | none |
| Microchip, Atmel (SAM, PIC) | `/plugin install microchip-docs@deployable` | none |
| Nordic (nRF) | `/plugin install nordic-docs@deployable` | free myNordic account |
| Espressif (ESP32) | `/plugin install espressif-docs@deployable` | GitHub or WeChat |
| NXP (i.MX RT, LPC, Kinetis, MCX) | `/plugin install nxp-docs@deployable` | free NXP account |
| Silicon Labs (EFR32, SiWx) | `/plugin install silabs-docs@deployable` | as its page shows |
| Any chip: Zephyr's own | `/plugin install zephyr-docs@deployable` | as its page shows |

Then `/reload-plugins`, and `/mcp` to sign in where an account is wanted. **In your browser** `/plugin install` is not the way: [makers/README.md](makers/README.md#in-claude-code-on-the-web) has the steps. None of these is needed, so Deployable does not install them for you. ST and Texas Instruments have their own installers: [makers/README.md](makers/README.md).

</details>

<details>
<summary><b>Share it with a friend or a team</b></summary>

**With a friend**, copy and send this:

```text
Try Deployable, a Claude Code plugin that writes firmware and measures whether it does what you asked.
You don't need a board.

In your browser, with nothing to install: follow the three steps at https://deployable.tech/#browser

On your computer:
1. In Claude Code, paste:  /plugin install deployable --marketplace saipraveend/deployable-plugin
2. Then paste:             /reload-plugins
3. Then ask:               Write firmware that blinks an LED twice a second and prints a counter once a second. I don't have a board yet, so run it on simulated pins.

On your computer it needs Linux, or Windows with WSL, and Node.js 20 or newer.
The first run sets up about 1 GB on your disk, once.
Guide and pictures: https://github.com/saipraveend/deployable-plugin
```

**With your team**, turn it on for a project everyone works in. In your shell, in that project's folder:

```bash
claude plugin marketplace add saipraveend/deployable-plugin --scope project
```

```bash
claude plugin install deployable@deployable --scope project
```

Commit the `.claude/settings.json` this writes. Each teammate then runs these once, in their own copy of the project:

```bash
claude plugin marketplace add saipraveend/deployable-plugin
```

```bash
claude plugin install deployable@deployable --scope project
```

</details>

## Something wrong?

| You see | Do this |
|---|---|
| Claude says it does not have Deployable | Add it with the steps under [Start](#start), then start a **new** session: one that was already open does not get it. |
| `/plugin` or `--marketplace` is not understood | Update Claude Code with `claude update`. |
| `deployable` is not in `/mcp`, or failed | Run `node --version` in the shell you start Claude Code from. It must say 20 or higher. Then restart Claude Code. |
| `SETUP NEEDED` | Say yes when Claude Code asks about downloads. Without it nothing is run. |
| It asks for a compiler or another tool | Run the one command Claude shows, then say "carry on". |
| The first run is slow or was cut short | Ask again: the download carries on where it stopped. |
| `NOT SUPPORTED BY DEPLOYABLE` | Not an error. It names what cannot be checked, and Claude carries on without claiming a result. |
| Anything else | [Open an issue](https://github.com/saipraveend/deployable-plugin/issues/new/choose) with your request as you typed it. |

## Updates

**On your computer it does not update by itself** until you turn that on, once: type `/plugin` in Claude Code, open the **Marketplaces** tab, select **deployable** and turn auto-update on. New versions are then fetched when you start Claude Code. To update by hand:

```bash
claude plugin marketplace update deployable && claude plugin update deployable@deployable
```

**In your browser**, new versions reach your Claude account after they sync from GitHub. To get one now, open [your plugins](https://claude.ai/customize/plugins) and choose **Check for updates** for the marketplace. **Sync automatically** can be turned on there too.

Either way, start a new session afterwards: an open one keeps the version it began with.

**Remove it** with `claude plugin uninstall deployable@deployable`, and delete `~/.deployable` to free the disk space.

**More:** [everything in detail](docs/DETAILS.md) · [what changed](CHANGELOG.md) · [the chip makers' servers](makers/README.md) · [security and privacy](SECURITY.md) · [working on the plugin](CONTRIBUTING.md)

## Licence and credit

Deployable is made by [Saipraveen](https://github.com/saipraveend), under the [Apache License 2.0](LICENSE). You may use, change and share it, at work too. If you pass on a copy, or something built from it, keep the licence and the [NOTICE](NOTICE) that names its author.

If you only use it, credit is not required, but it is welcome: "Made with [Deployable](https://deployable.tech) by Saipraveen". To cite it, use **Cite this repository** on GitHub.

---

<sub>**Disclaimer.** Deployable is a personal project, made to experiment with generating firmware with Claude. It is not connected to my professional work, and it does not represent the views of, and is not sponsored or endorsed by, any employer of mine, past or present. It is also not affiliated with Anthropic or with the chip makers named here. The software is provided "as is", without warranty, under the [Apache License 2.0](LICENSE): check all firmware yourself before you use it on real hardware.</sub>
