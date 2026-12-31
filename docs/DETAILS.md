# Deployable in detail

[Other ways to install](#other-ways-to-install) · [Update and remove](#update-and-remove) · [The first run](#the-first-run) · [What is supported](#what-is-supported) · [Loading your board](#loading-your-board) · [Limits](#limits) · [How a result is decided](#how-a-result-is-decided)

## Other ways to install

| Where you use Claude Code | How |
|---|---|
| **Terminal**, also inside JetBrains | The commands in the [README](../README.md#install) |
| **Terminal before 2.1.275** | In your shell: `claude plugin marketplace add saipraveend/deployable-plugin`, then `claude plugin install deployable@deployable` |
| **VS Code extension** | Type `/plugins`. On **Marketplaces** add `saipraveend/deployable-plugin`, then install **deployable** on **Plugins** |
| **Desktop app**, Code tab | The browser steps, or once in a terminal. Its own WSL sessions load no plugins: use a WSL terminal |
| **A whole team** | In the project's folder: `claude plugin marketplace add saipraveend/deployable-plugin --scope project`, then `claude plugin install deployable@deployable --scope project`. Commit the `.claude/settings.json` this writes. Each teammate runs the first command without `--scope project`, then the second, once |

In a team, an owner may have to allow the plugin.

## Update and remove

On your computer it does not update by itself until you turn that on: `/plugin`, **Marketplaces**, **deployable**, auto-update. By hand:

```bash
claude plugin marketplace update deployable && claude plugin update deployable@deployable
```

In your browser, open [your plugins](https://claude.ai/customize/plugins) and choose **Check for updates**, or turn on **Sync automatically**. Start a new session afterwards.

To remove it, run `claude plugin uninstall deployable@deployable` and delete `~/.deployable`.

## The first run

On your own computer Claude Code asks once before the first large download. Without your yes nothing is downloaded or run. In a Claude cloud session you are not asked: the tools go to a temporary machine.

| What | When | Size |
|---|---|---|
| Zephyr 4.5.1, used for Arduino sketches too | The first run | About 750 MB on the disk |
| The compiler for the page's **Try it** tab | With the first run. `DEPLOYABLE_LIVE=off` leaves it and the tab out | 150 MB to download, about 370 MB on the disk |
| Your board's compiler | The first build for it | 100 to 200 MB |
| The chip maker's files for Zephyr | The first build for its boards | Up to 1.5 GB |
| Renode | The first register trace | About 85 MB |

All of it goes into `~/.deployable`, without administrator rights. If a tool such as `gcc` is missing, Claude shows the command that installs it; that one may need them. A download that was cut short carries on when you ask again. A library your code uses is fetched when a build first needs it, and Claude asks first where it comes under a chip maker's own licence. [SECURITY.md](../SECURITY.md#what-leaves-your-computer) lists every server and how each download is checked.

## What is supported

**On simulated pins** (Linux, WSL, Claude Code on the web):

- LEDs, buttons, PWM, servos, analogue inputs, sensors, one-colour and colour screens, touch with up to five fingers, LED strips of up to 1,024 LEDs, and a console that prints and takes typed commands.
- Zephyr projects, through Zephyr's own APIs, and Arduino sketches as they are, with SSD1306, character displays, NeoPixel, FastLED, Servo, EEPROM, DHT and ultrasonic sensors.
- Timings from 0.1 ms to 600 s, counts, and delays after an input.
- The page's **Try it** tab runs your program too, built a second time for a small processor inside the page. The simulated run decides what passed, not that tab.

**For your board:**

- Zephyr images for the boards Zephyr 4.5.1 describes, by everyday name ("Pico 2 W") or Zephyr's own.
- Arduino sketches with `arduino-cli` or PlatformIO, where installed.
- How full each memory is, and what fills it.
- `part_driver` finds Zephyr's driver and the wiring for a sensor, display or other part.
- The register trace runs the board's image on a bare processor core and lists what it writes to the chip. It needs Linux on x86-64 and an Arm Cortex-M chip with a public description.
- Bare-metal starter code for six Arm chips, run in QEMU or Renode, where only printed text is read.

**With a board plugged into the computer:** programming it, reading and checking its serial port, judging a logic analyser's VCD or CSV recording, and recording what you saw.

**ESP-IDF, PlatformIO, STM32Cube, FreeRTOS, Mbed, Rust, MicroPython, CircuitPython, the Pico SDK and others:** Claude writes the code in the framework you chose, and builds and loads it with the tools you have installed. Nothing is simulated.

**Your existing code:** Claude runs it as it is before changing it, and shows after each change what became different and what stayed the same. `open_in_editor` writes the files VS Code needs and never changes one of yours.

**Computers:** a Mac has no simulated run and no register trace; the rest is there. On Windows, start `claude` in a WSL terminal: without WSL nothing is run. A cloud session has no board, so you load it from your own computer.

## Loading your board

The page sees which computer it is on and shows the steps for it.

| Your board | How | Setup |
|---|---|---|
| Shows up as a USB drive (Raspberry Pi Pico, most Nucleo and Discovery boards) | Save the file onto the drive | None |
| ESP32 family | From the page, in Chrome or Edge | On Linux, one command, once |
| Arduino GIGA, Portenta H7, Nicla Vision, STM32 boards loaded over USB | From the page, in Chrome or Edge | On Windows one setting, on Linux one command, once |
| The rest | With the maker's tool, which the page names | The tool |

A phone or tablet can show the page but not load a board. Loading replaces the program on the board.

## Limits

- A simulated pass is not a pass on hardware. There are no voltages, no load, no clock error, and no switch bounce unless Claude scripts it.
- A simulated sensor shows what the program does with a reading, and a simulated screen what it draws. The real chip, its driver and its bus are not modelled.
- Not modelled: other I2C and SPI devices, a second serial port, CAN, USB, Bluetooth, Wi-Fi, a motor's movement, memory kept across resets, sleep modes, watchdogs, and an Arduino board's own speed and memory limits. The code for them is still written, and reported as not checked.
- What a screen shows is judged by Claude from a picture, and said to be a judgement.
- Serial times are when a line reached the computer, not the board's clock.
- Nothing here is certified. Do not rely on it alone for a device that can hurt someone.

## How a result is decided

Arithmetic on a run's own figures decides what passed, never Claude's opinion of its code. A simulated run is never reported as a run on hardware, and a judgement never overrules a failed check. "Confirmed on your board" is said only for that exact version, from lines the board printed after Deployable loaded it, or from your own confirmed word.

### Light and strict

**Light** is the default: Claude builds freely, asks only where a wrong guess would waste your work, and picks which of your statements to check. If one is missing, ask.

**Strict** is for sign-off or traceability. Claude records your words and a requirement list, asks you to confirm it, and needs evidence for each. Say "use strict mode", or put this in the project's `deployable.json`:

```json
{ "mode": "strict" }
```

Say "change settings" to choose light, strict, or "decide for me", where Claude asks nothing about design.

### The two hooks

After a reply about firmware, one hook asks Claude once for the summary block if it is missing or altered. The other only notes that hooks work. They call the plugin's own local server, send nothing out, and do nothing in other chats.
