# Deployable for Claude Code

**Tell Claude what your device should do. Claude writes the firmware, and Deployable measures whether it really does it.**

![The Deployable workbench replaying a run: an LED blinks on a drawn board, and both requirements are measured and passed](docs/images/workbench.gif)

<sub>A real run, replayed. Request: "Blink the LED twice a second and print a counter once a second. My board is a Raspberry Pi Pico 2."</sub>

Beta, version 0.6.1 · Linux, or Windows with WSL · free, [Apache-2.0](LICENSE)

**[Start](#start-in-one-click-or-one-line) · [Install](#install-in-3-steps) · [First request](#your-first-request) · [How it works](#how-it-works) · [Put it on your board](#put-it-on-your-board) · [Share it](#share-it) · [Something wrong?](#something-wrong)**

---

## Start in one click, or one line

**In your browser, nothing to install:** **[Try it in Claude Code on the web](https://claude.ai/code?repositories=saipraveend/Deployable-Plugin&prompt=Use%20the%20Deployable%20plugin%20from%20github.com%2Fsaipraveend%2FDeployable-Plugin.%20Write%20firmware%20that%20blinks%20an%20LED%20twice%20a%20second%20and%20prints%20a%20counter%20once%20a%20second.%20I%20don%27t%20have%20a%20board%20yet%2C%20so%20run%20it%20on%20simulated%20pins.)**. The first request is already typed: read it and send it. If the page says "Start from scratch", choose `saipraveend/Deployable-Plugin` there before you send, or the plugin is not loaded. This needs a Claude plan with Claude Code on the web, and GitHub connected to it.

**On your computer, one line.** Paste this into a terminal, not into Claude. It adds the plugin and starts Claude Code with the first request:

```bash
claude plugin install deployable --marketplace saipraveend/deployable-plugin && claude "Write firmware that blinks an LED twice a second and prints a counter once a second. I don't have a board yet, so run it on simulated pins."
```

**You need** [Claude Code](https://code.claude.com/docs/en/setup) 2.1.292 or newer and [Node.js](https://nodejs.org) 20 or newer, plus `git`, `curl` and a C compiler (`gcc`). You do not need a board, Zephyr, Python or CMake.

## Install in 3 steps

For when Claude Code is already open.

### 1. Add the plugin

Open Claude Code in any folder and paste this:

```
/plugin install deployable --marketplace saipraveend/deployable-plugin
```

### 2. Load it

```
/reload-plugins
```

### 3. Check it is there

```
/mcp
```

`deployable` is in the list and connected. That is all.

<details>
<summary><b>Using VS Code, the desktop app, the web, or an older Claude Code?</b></summary>

| Where you use Claude Code | How to add Deployable |
|---|---|
| **Terminal** (also inside JetBrains) | The three steps above. |
| **Terminal, before version 2.1.275** | In your shell, not in Claude: `claude plugin marketplace add saipraveend/deployable-plugin`, then `claude plugin install deployable@deployable`. |
| **VS Code extension** | Paste `vscode://anthropic.claude-code/install-plugin?plugin=deployable&marketplace=saipraveend/deployable-plugin` into your browser's address bar, or type `/plugins`. On the **Marketplaces** tab add `saipraveend/deployable-plugin`, then install **deployable** on the **Plugins** tab. |
| **Desktop app**, Code tab | Add it once in a terminal as above. It then shows under **+** → **Plugins**. |
| **Claude Code on the web** | Open [claude.ai/customize/plugins](https://claude.ai/customize/plugins), add the marketplace `saipraveend/deployable-plugin`, turn **deployable** on, and start a new session. |

We ran the terminal steps. The other rows follow [Claude Code's own guide](https://code.claude.com/docs/en/discover-plugins).

</details>

---

## Your first request

Paste this into Claude Code. It needs no board:

```text
Write firmware that blinks an LED twice a second and prints a counter once a second. I don't have a board yet, so run it on simulated pins.
```

What you will see:

1. **A short list of requirements**, each with the words of yours it came from. Say yes, or change it.
2. **Permission questions** the first time Claude uses each tool. The first run also downloads Zephyr: about 750 MB, once, a few minutes.
3. **The workbench page**, with your board drawn, the run replayed and every requirement marked passed or failed.

Then try one of these:

| Try | Say to Claude |
|---|---|
| **A button** | Write firmware that toggles an LED each time I press a button, and ignores switch bounce shorter than 20 ms. I don't have a board yet, so run it on simulated pins. |
| **A sensor and a fan** | Write firmware that reads a temperature sensor every 50 ms, turns a fan on within 100 ms when it goes above 30 °C, and turns it off again when it drops below 30 °C. I don't have a board yet, so run it on simulated pins. |
| **Fading** | Write firmware that fades an LED in and out every 2 seconds using PWM. I don't have a board yet, so run it on simulated pins. |
| **A knob** | Write firmware that reads a potentiometer, keeps an LED on while it is above half scale, and prints the voltage in millivolts every 500 ms. I don't have a board yet, so run it on simulated pins. |
| **Typed commands** | Write firmware with a serial console: "led on" turns an LED on and replies OK, "led off" turns it off and replies OK, and anything else replies ERR. I don't have a board yet, so run it on simulated pins. |
| **Your own board** | Write firmware for my Raspberry Pi Pico 2 that blinks the on-board LED 4 times a second, and give me the file to load onto it. |

---

## How it works

![Five steps: you ask, you agree the requirements, Claude writes the code, Deployable measures it, you try it on your board](docs/images/how-it-works.png)

The verdict is arithmetic on a recorded run, not Claude's opinion of its own code:

![A planted bug: the LED blinks once a second where the request said twice, and the requirement is marked failed](docs/images/caught-bug.png)

---

## Put it on your board

Name your board the way you would say it: "Pico 2", "ESP32-S3 DevKitC", "Nucleo G431RB". Deployable knows **1,191 boards from 61 chip makers**, fetches the right compiler, and hands you the firmware file with the steps for your board. For a Pico 2 those are:

1. Unplug it, then plug it back in while holding **BOOTSEL**. A USB drive named `RP2350` appears.
2. Copy the `.uf2` file onto that drive. The board restarts with your firmware.
3. Tell Claude what you see. It is recorded as your word, next to the measured results.

Adding a sensor, display or radio? Name the part, and Claude looks up its driver and wiring for your board among 1,188 that Zephyr describes.

<details>
<summary><b>Let Claude ask your chip's maker (optional)</b></summary>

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

Then `/reload-plugins`, and `/mcp` to sign in where an account is wanted. ST and Texas Instruments have their own installers: [makers/README.md](makers/README.md).

</details>

---

## Share it

**With a friend or tester**, copy and send this:

```text
Try Deployable, a Claude Code plugin that writes firmware and measures whether it does what you asked.
You don't need a board.

1. In Claude Code, paste:  /plugin install deployable --marketplace saipraveend/deployable-plugin
2. Then paste:             /reload-plugins
3. Then ask:               Write firmware that blinks an LED twice a second and prints a counter once a second. I don't have a board yet, so run it on simulated pins.

It needs Linux, or Windows with WSL, and Node.js 20 or newer.
The first run downloads about 750 MB, once.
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

---

## What to expect

| How far it goes | For what |
|---|---|
| ✅ **Measured for you** | LEDs and other outputs, buttons, PWM, analogue inputs, sensor readings, printed lines, typed commands, and the timing between them |
| 🔨 **Built, for you to check at the board** | Displays, Wi-Fi, Bluetooth, USB, CAN, motors, low power |
| 📝 **Planned and recorded only** | Arduino, ESP-IDF, PlatformIO, STM32Cube, MicroPython and other frameworks: Claude writes the code, but nothing is simulated |
| ⚠️ **Not tried by us yet** | A physical board, macOS, Windows. macOS has no simulated run |

A pass in simulation is not a pass on hardware: nothing electrical is modelled. Do not rely on this alone for a device that can hurt someone.

**Tokens:** about 345 are added to each session, and about 12,000 more when you make a firmware request, before the code itself.

**Safety:** Deployable runs your project's build scripts and program on your computer with your rights, so use it on projects you trust. Flashing a board and using its serial port ask you first, every time. More in [SECURITY.md](SECURITY.md).

---

## Something wrong?

| You see | Do this |
|---|---|
| `/plugin` or `--marketplace` is not understood | Update Claude Code with `claude update`, or use the two shell commands under [Install](#install-in-3-steps). |
| `deployable` is not in `/mcp`, or failed | Run `node --version` in the shell you start Claude Code from. It must say 20 or higher. Then restart Claude Code. |
| It asks for a compiler or another tool | Run the one command Claude shows, then say "carry on". |
| The first run is slow or was cut short | Ask again: the download carries on where it stopped. |
| `NOT SUPPORTED BY DEPLOYABLE` | Not an error. It names what cannot be checked, and Claude carries on without claiming a result. |
| Anything else | [Open an issue](https://github.com/saipraveend/deployable-plugin/issues/new/choose) with your request as you typed it. |

**Update:** `claude plugin marketplace update deployable`, then `claude plugin update deployable@deployable`.
**Remove:** `claude plugin uninstall deployable@deployable`, and delete `~/.deployable` to free the disk space.

---

## More

- [Deployable in detail](docs/DETAILS.md): everything supported and how far it was tested, limits, what is stored where
- [The chip makers' servers](makers/README.md)
- [Security and privacy](SECURITY.md)
- [Working on the plugin](CONTRIBUTING.md)

---

<sub>**Disclaimer.** Deployable is a personal project, made to experiment with generating firmware with Claude. It is not connected to my professional work, and it does not represent the views of, and is not sponsored or endorsed by, any employer of mine, past or present. It is also not affiliated with Anthropic or with the chip makers named here. The software is provided "as is", without warranty, under the [Apache License 2.0](LICENSE): check all firmware yourself before you use it on real hardware.</sub>
