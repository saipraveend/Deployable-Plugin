# Deployable for Claude Code

**Tell Claude what your device should do, and see it run before you touch a board.**

Claude writes the firmware. Deployable runs it on simulated pins, measures the timings you asked for, and says what passed, what failed and what was not checked. You get a page where you can press the buttons and touch the screen yourself, and a file for your board when you name one.

![The page Deployable makes: a thermostat running on a drawing of a board with a touch screen. A finger drags the slider on its screen to 25 C, and the light and the printed lines follow.](docs/images/try-it.png)

Beta. If something does not work on your board, please tell us.

## Install

**In your browser** (needs a Claude plan that includes Claude Code on the web):

1. Open [claude.ai/customize/plugins](https://claude.ai/customize/plugins). Choose **Add**, then **Add marketplace**, and paste `saipraveend/deployable-plugin`.
2. Select **deployable**, then **Add**.
3. Start a new session at [claude.ai/code](https://claude.ai/code). With no repository, choose **Start from scratch**, and ask for the files before you leave.

**On your computer**, in Claude Code, paste these one at a time:

```
/plugin install deployable --marketplace saipraveend/deployable-plugin
```

```
/reload-plugins
```

You need Linux, or Windows with WSL, and [Claude Code](https://code.claude.com/docs/en/setup) 2.1.292 or newer, [Node.js](https://nodejs.org) 20 or newer, `git`, `curl` and `gcc`. A Mac can build for a board, but not simulate. [Other ways to install](docs/DETAILS.md#other-ways-to-install).

The first run sets up about 1 GB, once, and more for some boards. On your own computer you are asked first.

## Try this

> Write firmware that blinks an LED twice a second and prints a counter once a second. I don't have a board yet, so run it on simulated pins.

There is no command to learn. Say what the device should do, with your board, parts and numbers ("twice a second"). Claude can also change or fix code you already have. Say "change settings" for strict requirements, or to leave every design choice to it.

## What works

| | Runs on simulated pins | File for your board |
|---|---|---|
| **Arduino sketches** | Yes, with common displays, LED strips, servos and sensors | With `arduino-cli`, or the Arduino IDE |
| **Zephyr** | Yes, with displays, touch, LED strips and sensors | Yes, for 1,191 boards: ESP32, Pico, STM32, Nordic, NXP and more |
| **ESP-IDF, STM32Cube, PlatformIO, MicroPython, Rust and others** | No. Claude writes the code, and you check it on the board | With the tools you have installed |

The page shows how to load your board. ESP32 boards, and Arduino and STM32 boards that load over USB, load straight from it in Chrome or Edge. For a Pico or most Nucleo boards, you save a file onto the board's USB drive.

## Limits

- **A pass in simulation is not a pass on hardware.** Do not rely on it alone for a device that can hurt someone.
- Wi-Fi, Bluetooth, USB, CAN, motors under load and anything electrical are not simulated. Claude says so.
- Deployable runs your project's build scripts and program on your computer, with your rights and no sandbox. Use it on projects you trust.
- No telemetry. See [privacy](PRIVACY.md) and [security](SECURITY.md).

## Help

- **Claude does not have Deployable:** start a new session, then look for `deployable` in `/mcp`.
- **`SETUP NEEDED`:** say yes when Claude Code asks about downloads.
- **`NOT SUPPORTED BY DEPLOYABLE`:** not an error. It names what cannot be checked.
- **Anything else:** [tell us](https://github.com/saipraveend/deployable-plugin/issues/new/choose).

[Details, updating and removing](docs/DETAILS.md) · [changes](CHANGELOG.md) · [chip makers' documentation](makers/README.md) · [contributing](CONTRIBUTING.md)

## Licence

Made by [Saipraveen](https://github.com/saipraveend) · [deployable.tech](https://deployable.tech) · [Apache-2.0](LICENSE), without warranty. A personal project, not connected to or endorsed by any employer of mine, Anthropic or any chip maker.
