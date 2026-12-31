# Deployable

Tell Claude what your device should do. Deployable runs the firmware Claude writes on simulated pins, measures every timing you named,
and gives you a page to try it on. You need no board to start.

Beta. If something does not work on your board, please [tell us](https://github.com/saipraveend/deployable-plugin/issues/new/choose).

## Install

```
/plugin install deployable --marketplace saipraveend/deployable-plugin
```

Then `/reload-plugins`.

## Try one of these

1. *Write firmware that blinks an LED twice a second and prints a counter once a second. I don't have a board yet, so run it on
   simulated pins.*
2. *Write firmware that toggles an LED each time I press a button, and ignores switch bounce shorter than 20 ms. I don't have a board
   yet, so run it on simulated pins.*
3. *Write an Arduino sketch that shows a countdown from 10 on a 128x64 OLED and lights a ring of 12 LEDs one by one as it runs.*

There is no command to learn. `/deployable:start` gives you a first example. Claude builds freely and asks only when it matters; say
"change settings" for strict requirements, or to leave every design choice to it.

## What works where

| Where Claude Code runs | Simulated run | Build for a board |
|---|---|---|
| In your browser | Yes | Yes; the page loads the board from your own computer |
| Linux, or a WSL terminal on Windows | Yes | Yes |
| Windows without WSL | No | No |
| macOS | No | Yes |

The desktop app's own WSL sessions do not load plugins. Use a WSL terminal, or the browser. Loading a board from the page needs Chrome
or Edge on a computer. A phone or tablet can show the page but not load a board.

You need Node.js 20 or newer, `git`, `curl` and a C compiler (`gcc`).

## Limits

- Zephyr projects and Arduino sketches are simulated. Other frameworks are written, and checked only on your board.
- Not simulated: Wi-Fi, Bluetooth, USB, CAN, motors under load, anything electrical. Deployable says so each time.
- A pass in simulation is not a pass on hardware. Do not rely on it for a device that can hurt someone.

## What it runs, downloads and contacts

- A local server (`server/`, readable JavaScript, started with Node.js). It listens on no port and talks only to the Claude Code that
  started it. It runs your project's build scripts and program **on your
  computer, with your rights and no sandbox**. Use it on projects you trust.
- **On your computer, large downloads only after you say yes**, once, into `~/.deployable`. No administrator rights. In a Claude cloud
  session you are not asked: they go to a temporary machine, not to your computer.

| What | From | Version, and how it is checked |
|---|---|---|
| Zephyr and the modules a board needs | github.com | 4.5.1, by commit |
| Python packages Zephyr builds with | pypi.org, files.pythonhosted.org | Listed in `zephyr-python.txt` and `zephyr-tools.txt`, by SHA-256. Not pinned: what a chip maker's module adds, and build tools for packages that come only as source |
| Python itself, only where yours is too old | releases.astral.sh, github.com | By uv 0.14.0, whose SHA-256 is pinned |
| Compiler for your board (Zephyr SDK) | github.com | 1.0.1, by SHA-256 |
| Renode, for the register trace | github.com; chip descriptions from dl.antmicro.com | 1.15.3, by SHA-256; the descriptions are not checked |
| Libraries and makers' files a build needs | Where Zephyr's list says, mostly github.com | By that list's checksum; under a maker's own licence only after your yes |
| Adafruit GFX, SSD1306, BusIO, if a sketch uses them | github.com | 2.0.1, 2.5.18, 1.17.4, by commit |
| Data about your chip | www.keil.com (which sends on to sadevicepacksdqaus.blob.core.windows.net), chip makers' servers it names, github.com | Newest; read as data, never run |
| Fonts on the page | fonts.googleapis.com, fonts.gstatic.com | Not checked |
| Chip questions, only if you agree | api.renesas.com, ai.microchip.com, api.microchip.com | - |

- Two hooks call the plugin's own local server: one after its tools, one when Claude ends a reply about firmware, so that the summary
  matches the recorded results. They do nothing in other chats.
- Programming a board and reading its serial port ask you every time.

## If something goes wrong

| You see | Do this |
|---|---|
| Claude does not have Deployable | Start a new session. Check `/plugin`, and `/mcp` for `deployable` |
| `deployable` failed in `/mcp` | `node --version` must say 20 or higher in the shell Claude Code starts from |
| `SETUP NEEDED` | Say yes when Claude Code asks about downloads |
| `NOT SUPPORTED BY DEPLOYABLE` | Not an error: it names what cannot be checked |
| A download was cut short | Ask again. It carries on where it stopped |

## Support, security and privacy

[Ask or report a problem](https://github.com/saipraveend/deployable-plugin/issues) ·
[report a security problem privately](https://github.com/saipraveend/deployable-plugin/security) ·
[privacy](https://github.com/saipraveend/deployable-plugin/blob/main/PRIVACY.md) ·
[details](https://github.com/saipraveend/deployable-plugin/blob/main/docs/DETAILS.md)

No telemetry. An independent project by [Saipraveen](https://github.com/saipraveend), not affiliated with Anthropic or any chip maker.
Apache-2.0. The packages it includes are in `THIRD_PARTY_NOTICES.md`.
