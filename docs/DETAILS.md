# Deployable in detail

Everything the [README](../README.md) leaves out: what is supported and how far each part was tested, the limits, what is
downloaded, what is kept where, and how to work on the plugin.

[First run](#the-first-run) · [What is supported](#what-is-supported) · [Known limits](#known-limits) · [What runs on your computer](#what-runs-on-your-computer) · [What it keeps](#what-it-keeps-and-where) · [Working on it](#working-on-it)

## The first run

- Before the first large download Claude Code asks you, once for this computer. Without your yes nothing is downloaded and
  nothing is run.
- The first Zephyr request sets Zephyr 4.5.1 up on this computer: **about 750 MB on the disk, from github.com and
  pypi.org, once, into `~/.deployable/zephyr`, a few minutes** on a fast line. It needs `git`, `curl` and a C
  compiler (`gcc`). Where one is missing, Claude shows you the one command that installs it (Debian and Ubuntu);
  that is the only step that needs administrator rights. Python, CMake and Ninja are fetched into the same folder
  where yours are missing or too old. If the download is cut short, the next request carries on where it stopped.
- The page's **Try it** tab has its own compiler: 150 MB to download and about 250 MB on the disk, once, beside the first
  run. `DEPLOYABLE_LIVE=off` in the environment leaves that tab and its compiler out.
- The first build for a real board also downloads that board's compiler (100 to 200 MB) and the chip maker's files
  for Zephyr (up to 1.5 GB for the makers with most chips). For a Raspberry Pi Pico 2 everything together took 1.6 GB.
- An Arduino sketch that includes Adafruit's GFX, SSD1306 or BusIO library, and finds no copy on this computer, gets
  it from Adafruit's GitHub, at a fixed version, into `~/.deployable/arduino`.
- A library the code uses (LVGL, Mbed TLS, a file system) is fetched when a build first needs it. Wi-Fi and Bluetooth
  on many chips need files their maker gives only compiled: under an open licence (Espressif's) they are fetched the
  same way; under the maker's own (ST, NXP, Silicon Labs, Infineon) you are asked first.
- The first register trace or Renode run downloads Renode (about 85 MB) into `~/.deployable/renode`.
- Later runs need no download. Most of a run's time is the build.
- **Deployable runs the project's build scripts and the built program on your computer, with your rights and
  without a sandbox.** Use it on projects you trust. See [What runs on your computer](#what-runs-on-your-computer).

## What is supported

"Tested" means the authors ran it, on Linux x86-64. "Not tested" means the code is there and has automated tests
with stand-ins, but the authors have not run it against the real thing.

| What | What Deployable does | State |
|---|---|---|
| **Zephyr on pretend pins** (`native_sim`, no board) | Builds the application as a program of this computer and runs it with pretend parts: LEDs `led0` to `led3`, buttons `sw0` and `sw1` (pressed and released at times Claude chooses), PWM outputs `pwm_led0` to `pwm_led3`, analogue inputs `ain0` and `ain1` (a voltage, 0 to 3.3 V, set at once or as a ramp), pretend sensors read through Zephyr's sensor API (`ambient_temp0`, `humidity0`, `pressure0`, `light0`, `distance0`, `accel0`, `gyro0`, `magn0` and others, each reading the values Claude scripts for it: steps and ramps), a screen and an addressable LED strip drawn on through Zephyr's own APIs (next row), a touch panel over the screen (taps, double taps, long presses, drags, swipes, and up to five fingers at once, through Zephyr's input events or LVGL), a console that prints and can be typed into (lines typed at times Claude chooses; Zephyr's shell works on it), and printed lines. Each timing and count is measured in simulated time, in steps of 0.1 ms, for up to 600 s, and decided by arithmetic, over the whole run or a part of it ("within 50 ms of the press at 2 s", "nothing toggles in the first second", "the fan pin turns on within 100 ms of the temperature passing 30 °C", "typing led on turns the LED on and prints OK"). A PWM output's period, pulse width and duty are read as the program set them; printed lines are timed (one every 1000 ms, one within 20 ms of another). A program that loops without ever sleeping is stopped after a few seconds and reported as that. | Tested. Linux only (Windows: inside WSL). |
| **Try it, on the page** | The workbench page runs your program itself: the screen is there to touch (tap, hold, drag, swipe, pinch; with a mouse, Shift and drag is two fingers), every button to press, every sensor and analogue input has a slider, typed commands go to the program, and LEDs, motors, the screen and the strip answer. The program is built a second time for a small RISC-V processor that runs in the page, whatever chip your board has; the file for your board is a build of its own. The test's inputs are given to it too, and the page says whether the checks come out the same there. A busy drawing may skip pictures to keep real time. It decides no requirement: the simulated run does. | Tested in Chromium with Zephyr and Arduino programs: pins, PWM, a servo, analogue, a sensor, typing, a colour screen, touch on it with one and two fingers, and a strip. Not tested in Firefox or Safari. |
| **Putting it on your board** | The page, sent to you as one file with the firmware inside, has the steps for your board and for the computer it is opened on. In Chrome or Edge it loads ESP32 boards over their serial port and boards with an ST-style USB bootloader (Arduino's GIGA, Portenta H7, Nicla Vision) over USB; for boards that show as a drive it saves the file there; for the rest it names the tool and the command. On Windows, where such a board has no driver yet, it gives the steps to choose the one that is part of Windows. | ESP32 and ESP32-S3: tested in Espressif's emulator. USB: tested against a modelled board. One physical board: an Arduino GIGA R1 WiFi with its Display Shield, loaded on a Windows computer in Chrome, with the driver that is part of Windows. No other physical board yet, and no board from a Mac or from Linux. |
| **Memory use** | Shows how full each memory of the chip is, what fills it (your program, drivers, Zephyr, libraries) and the biggest pieces by name, read from the linker's map of the build for your board. For an Arduino sketch, the two totals its compiler prints. It counts what is set aside when the program is built, not what is in use at a moment. | The totals are the linker's own, byte for byte, for Arm (GIGA). Read for ESP32, ESP32-S3 and an Infineon PSoC Edge too. |
| **Screens and LED strips** | Shows what the program draws: a one-colour or colour screen of the size your board's overlay or Claude names (128x64 where neither does), and a strip or ring of up to 1,024 LEDs. The page plays every picture as an animation, in step with the pins. When the picture changes is measured; what it shows is looked at by Claude from a picture of the run, and recorded as its judgement, not as a measurement. | Tested with Zephyr's character framebuffer and LVGL and with Adafruit's and FastLED's calls. The real screen's controller, bus and colours are not modelled. |
| **Your existing code** (`existing_code`) | Reads a project before anything in it is changed: framework, files, board, pins and devices, git state. Runs it as it is, with inputs Claude gives, and keeps that run. From then on every run of the changed code is compared with it, signal by signal: what is different, what stayed the same, and how much memory was gained or lost. | Tested with Zephyr applications and Arduino sketches. Code in other frameworks is read, not run. A comparison covers only what the inputs made the program do. |
| **Arduino sketches on pretend pins** | Compiles the sketch itself, unchanged, for this computer and runs it on the same pretend pins, under your board's own pin numbers: digital and analogue pins, PWM, `tone`, interrupts, `Serial` with typed input, Servo, EEPROM, DHT, ultrasonic sensors through `pulseIn`, SSD1306 OLEDs with Adafruit's own library, character LCDs, NeoPixel and FastLED strips. Same checks, same page. | Tested: 73 of the 81 example sketches Arduino publishes compile; the other 8 need USB keyboard and mouse or a capacitive-sensing library. It is this computer's processor, not the AVR or ESP32: speed and memory limits are not modelled, nor Wi-Fi, Bluetooth or other I2C and SPI devices. |
| **Your editor** (`open_in_editor`) | Writes the files with which VS Code builds, flashes and debugs the project (never over a file of yours), makes a zip of the project, and gives the steps for VS Code, the Arduino IDE or CLion. | The build task was run and builds. The rest follows each editor's documentation. |
| **Zephyr build for your board** | Builds the image for any of the 1,191 boards of Zephyr 4.5.1, from 61 chip makers, by its everyday name ("Pico 2 W", "ESP32-S3 DevKitC") or Zephyr's own; installs the compiler it needs; and gives you the firmware file with how to put it on the board. A build that fails is explained: a name Zephyr changed is quoted from its own guide, a missing function or driver comes with the setting that builds it. | Building: tested with an LED program on one board of each of 405 chip families: 400 build, one more (Synopsys `hsdk`) once `prj.conf` has the setting the reply names, and 4 do not (three AMD audio processors and the `xenvm` virtual machine). No image has been run on a real board. |
| **Parts you wire to it** (`part_driver`) | Looks a sensor, display, radio, memory or converter up among the 1,188 parts Zephyr 4.5.1 describes and gives Claude its driver, the wiring to your board's own bus and pins, and the settings. Says so where Zephyr has no driver for it. | Tested by building 62 popular parts for boards they fit. Not tested with a real part. |
| **Chip makers' documentation servers** | Six makers' servers for agents, and the Zephyr project's, can be added with one command each: see [below](#the-chip-makers-own-servers). | Renesas and Microchip: tested live, questions and answers. The five that want an account: each answers and asks for a sign-in, and signing in was not tested. |
| **Register trace** (Renode) | Runs the board image on a bare processor core and lists the registers it writes, by name, and the interrupts it enables: a check that the image sets up the parts your request needs. Nothing the hardware would do in answer is modelled, and it is not a run on the board. | Tested. Chips with an Arm Cortex-M0, M0+, M3, M4, M7, M23 or M33 core that have a description (SVD) in an Arm CMSIS pack. Linux x86-64 only. |
| **Flash** | Programs a board plugged into this computer. A board waiting in its USB bootloader (a Pico held in BOOTSEL, for example) is a drive: the file is copied onto it, with no tool at all, after checking that the drive is the board the file is for. Any other board is programmed with the project's own tool: `west flash` (Zephyr; the board's programmer, such as OpenOCD, pyOCD or J-Link, must be installed), `pio run -t upload`, `idf.py flash`, `make flash`, `cmake --build build --target flash`, `cargo flash`. Asks you first, every time. | Not tested on a real board. |
| **Serial** | Reads a board's serial port for up to 60 s, can send text to it, and decides a printed-line requirement by what the board really printed: a matching line, how many, the time between them, or one line within so many ms of another. Those times are when each line reached this computer, with the USB link's own jitter of a few ms, not the board's clock. Asks you first, every time. | Tested against a pretend port only, not a real board. |
| **Logic-analyser recordings** | Judges a VCD file (sigrok, PulseView, Wokwi) or a logic analyser's CSV, up to 32 MB and 64 signals, with the same checks as a simulated run. It counts as hardware only when you confirm it was captured on your board. | Tested with files made by hand and by simulators, not with a capture from a real analyser. |
| **What you see at the board** | Records your own words ("the LED blinks about twice a second") against a requirement, as your word. Asks you first, every time. | Tested. |
| **Bare-metal starter code** | Start-up code for six Arm chips (STM32G431, STM32F405, STM32F205, STM32F100, nRF51822, LM3S6965), built with `make` and run in QEMU or Renode, where only what the program prints is read. No pins, no pin timing. | Tested in QEMU. |
| **Other frameworks**: ESP-IDF, PlatformIO, STM32Cube HAL, FreeRTOS, Mbed, Rust, MicroPython, CircuitPython, the Pico SDK, Linux on a single-board computer | **Does:** holds the requirements to your words; builds the project where its build system is one of `make`, CMake, PlatformIO (`pio run`), ESP-IDF (`idf.py`), `cargo` or, for an Arduino sketch, `arduino-cli compile` for the board you name (uno, nano, esp32, pico and other common names, or arduino-cli's own), and that tool is installed; flash (`arduino-cli upload`, `pio run -t upload`, `idf.py flash`); serial; judges recordings; records your word. Claude writes the code in the framework you asked for. **Does not:** run it simulated. No requirement is decided until the code has run on your board. It does not install these tools: where `arduino-cli`, a board's core or `pio` is missing it says so, lists the exact commands that install it, and carries on. A MicroPython program has nothing to build. | Planning: tested. Builds and uploads with arduino-cli, PlatformIO, ESP-IDF and cargo: not tested by the authors with the real tools or a real board (the arduino-cli and pio commands are tested against stand-ins that record what they are asked). |
| **Linux** | Everything above. | Tested (x86-64). |
| **macOS** | No simulated run and no register trace. Deployable still plans, builds for the board, writes the page, flashes, reads serial, and records your word. | Not tested by the authors. |
| **Windows** | Inside WSL it is Linux: start `claude` in a WSL terminal (the desktop app's own WSL sessions load no plugins). The page is opened on Windows, where the USB ports are. Outside WSL, `verify` installs and runs nothing and says so. | Not tested by the authors. |
| **Claude Code on the web** | A cloud session has no board: flash and serial are not possible there. Claude sends you the firmware file and records what you see. | Tested. |

When Deployable cannot do a part of a request, its reply has a line starting `NOT SUPPORTED BY DEPLOYABLE`, says
what it still does, and Claude carries on without claiming a result for that part.

## Known limits

- **A simulated pass is not a pass on hardware.** The pretend board has no electrical behaviour: no voltages on
  pins, no switch bounce unless Claude presses the button that way, no clock error, no load.
- The simulated run sees only the pretend parts named above. A pretend sensor shows what the program does with a
  reading: the sensor chip, its driver and its I2C or SPI bus are not modelled, sensor triggers are not offered, and
  on your board the sensor's name (an alias such as `ambient-temp0`) must point at the real part. Other I2C or SPI
  devices, a second serial port, the UART async API, CAN, USB, Bluetooth, Wi-Fi, a motor's movement,
  settings kept across a reset, sleep modes and a watchdog are not modelled. A requirement about one of them is listed as "not supported", its code is still written, and
  it is left for you to check at the board.
- Times shorter than 0.1 ms or longer than 600 s are not measured by a simulated run.
- Only Zephyr applications and Arduino sketches are simulated. For every other framework nothing is decided before the code runs on your board.
- The register trace shows what the image writes to the chip, not what the chip does. An interrupt an input would
  raise does not fire, and no timing is modelled.
- An emulated run of the bare-metal starter code returns printed text only.
- Boards are the ones in Zephyr 4.5.1. A board Zephyr does not have is said so and not built for.
- **Not tested by the authors:** a real board, other than one Arduino GIGA R1 loaded from the page (Deployable's own flash tool, a real serial port, a real analyser capture); macOS;
  Windows; builds with PlatformIO, ESP-IDF, cargo or for Arduino. Reports from these are what the beta is for.
- In light mode Claude picks which of your statements to check, and writes the words the report shows them under. If one is missing, ask. In strict mode a rule checks that none is.
- In strict mode the requirement rules read your words by fixed rules, not by a model. They can ask for a correction that looks
  pedantic (a figure whose unit changed, a statement no requirement covers); Claude fixes the list and calls again.
- Records are signed with a key on this computer. A `.deployable/` folder copied from another computer shows as
  "recorded on another computer, not counted here" until `verify` runs again.
- The workbench page loads its fonts from Google Fonts when it is opened.
- Nothing here has been certified. Do not rely on it alone for a device that can hurt someone.

## Reporting a problem

Open an issue at <https://github.com/saipraveend/deployable-plugin/issues/new/choose>. There are two forms:

- **Something went wrong**: a request handled badly, a wrong result, a tool that failed. It asks for your request
  as you typed it, what happened, the board and framework, and where Claude Code was running.
- **Deployable said "not supported"**: something you wanted checked that it could not check. Paste the
  `NOT SUPPORTED BY DEPLOYABLE` line; these decide what is built next.

The last lines of `.deployable/evidence.jsonl` in the project folder usually show the cause. They hold your code's
output and your request: leave out anything private. Security problems go through the repository's **Security**
tab, not a public issue ([SECURITY.md](../SECURITY.md)).

## What runs on your computer

Deployable is a local program with your rights. **`verify` and `build` run the project's own build scripts (CMake,
Makefiles, `build.rs`) and the program built from it, on this computer, without a sandbox.** Use it on projects you
trust, as you would `make`; for code you do not trust, work in a container or a virtual machine. Programming a
board, reading or writing a serial port, and recording what you saw at the board each ask you first, every time.
[SECURITY.md](../SECURITY.md) says what is trusted, what leaves the machine, and where state is kept.

## What happens

1. **Claude builds it**, its own way: the design, the libraries and the look are its choice. It asks only where a wrong
   guess would waste your work.
2. **The check.** Claude runs the program on Zephyr's `native_sim` board with pretend pins. Each figure and behaviour you stated
   that such a run can show is measured from the run and decided by arithmetic. A design that cannot run there (the chip's own
   library, a radio) is built all the same, and reported as not checked. For code that was already there you also see what the
   change made different.
3. **The report.** Passed, failed and not checked, in your words; then the list of the files there are, what each is for, and
   what comes next. A page beside the chat has the board running your program for you to press and type to, the test to play back,
   the code, and a log.
4. **Your board.** Name a board (`nucleo_g431rb`, `nrf52840dk/nrf52840`, `rpi_pico`) and the image is built for
   it too. Claude sends you a page that loads it once every check passes, with the steps for your board, and records
   what you see there, as you said it. Flashing happens only when you ask for it.
5. **On the chip.** Where the chip is known (`STM32G431RB`), the board image also runs on a bare processor core
   (Renode, set up on first use) and the page lists which peripherals it set up and which interrupts it enabled: a
   check that the image starts the parts your request needs, not a run on the board.

### Light and strict

That is **light mode**, the default. In **strict mode** Claude first records your words and a requirement list, asks you to
confirm it, and each requirement needs its own evidence; what no run can decide is signed off by you. Rules (not a model) check that every
requirement comes from your words and that every figure is carried unchanged. It is for work that needs traceability, and costs more
time and tokens. It is on only when you ask ("use strict mode"), or for every session on a project with this `deployable.json` in
its folder or one above:

```json
{ "mode": "strict" }
```

Say "change settings" to choose between three ways: build freely (light), strict, or "decide for me" (light, and Claude asks
nothing about design; it names the main choices as it works). The setting is kept with the project.

You can switch either way at any time. The code, the runs and the list stay, and the reply says which mode is on. A project that
already has a requirement list from an earlier version stays strict until you say otherwise. What counts as a pass is the same in
both: arithmetic on a run's own figures, never a judgement, and never a simulated run called a run on hardware.

### How a report ends

A report on firmware is one short block that Deployable writes from its record and the files that exist: the version, one of six
statuses, the page to load the board from (or the next step where there is nothing to load), the checks, at most two things to know before
loading, and the zip to keep. "Confirmed on your board" is given only when everything you asked
for that needs the board was shown there, for that exact version: by lines it printed after Deployable loaded it, or by your own
confirmed word. Until then the heading says how much is, such as "1 of 4 confirmed on your board". The version goes up when the code changes
after you were given one, and is kept in `.deployable/project.json` for the next chat.

Two hooks belong to the plugin. When a turn that worked on firmware ends without the block, or with a changed one, the first
asks Claude once to add it. The second only notes that hooks work in your client. They run nothing else, send nothing out, and
do nothing in other chats. If a client does not run them, only the skill's text asks for the block.

## The chip makers' own servers

Several chip makers run a server that Claude can ask about their chips: data sheets, reference manuals, SDK
documentation. Each is a small extra plugin here that holds nothing but the maker's address:

| Your chip | Add it with | Account |
|---|---|---|
| Nordic (nRF) | `/plugin install nordic-docs@deployable` | free myNordic account |
| Espressif (ESP32) | `/plugin install espressif-docs@deployable` | GitHub or WeChat |
| NXP (i.MX RT, LPC, Kinetis, MCX) | `/plugin install nxp-docs@deployable` | free NXP account |
| Silicon Labs (EFR32, SiWx) | `/plugin install silabs-docs@deployable` | as its page shows |
| Renesas (RA, RX, RZ) | `/plugin install renesas-docs@deployable` | none |
| Microchip and Atmel (SAM, PIC) | `/plugin install microchip-docs@deployable` | none |
| Any, for Zephyr itself | `/plugin install zephyr-docs@deployable` | as its page shows |

Then `/mcp` signs you in where an account is wanted. ST and Texas Instruments install theirs their own way:
[makers/README.md](../makers/README.md) has the links and terms. We found none by Infineon, Analog Devices, Raspberry Pi,
GigaDevice, Nuvoton, Ambiq or Realtek. What you ask goes to the company that runs the server, and nothing goes to any
of them before you add it. 

Renesas and Microchip need no account, and Claude can ask them from the start once you agree: Renesas gives documents by
name and address and the corrections published for your exact chip, Microchip gives the text of its support answers and
manuals. Microchip has a second server, for MPLAB documentation, which did not answer when we tried it (25 December 2026).

A source of your own can be listed in `~/.deployable/knowledge.json` (the format is at the top of `server/src/knowledge.ts`).

What decided each result is always shown: a rule over the run's own figures, your word at the board, or (marked
as such) Claude's judgement. A simulated run is never reported as a run on hardware, and a judgement never
overrules a failed check.

## What it keeps, and where

- **In the project, `.deployable/`**: the record of each build and run with its
  output, the last report, and the workbench page; in strict mode also your request and the requirement list. The request, requirements and evidence files are plain text and can be committed as
  a record; the folder's own `.gitignore` leaves out what is remade on each computer (build trees, the page, locks).
  Build and run output is kept as it was printed, so look before you commit it.
- Every record is signed with a key that stays on this computer (`~/.deployable/canvas-key`). A `.deployable/`
  folder that came from another computer, or was made before this version, is shown as **"recorded on another
  computer, not counted here"** until `verify` is run again on this computer.
- **In your home, `~/.deployable/`** (readable by you alone): Zephyr and Renode, downloaded chip data, the key, the
  list of project folders you opened, and `workspaces/.experience/`, which keeps the settings lines that fixed a
  board build so the next project on that board is told about them (values of settings named like passwords or keys
  are not kept). Delete `~/.deployable/workspaces/.experience` to forget them, or all of `~/.deployable` to remove
  everything; both are made again when needed.
- The workbench page shows your code. Its Code tab leaves out files named like secrets and shows the values of
  settings named like passwords, keys or tokens as "(hidden)". That is by name only: a secret under another name is
  still on the page, and is published with it if the page is published.

## What is here

| Folder | What it is |
|---|---|
| `plugin/` | What Claude Code installs: the skill, the server as one file, the Zephyr and Renode installers |
| `server/src/` | The server's source: the request rules, the simulated run and its checks, the workbench page, builds |
| `tests/evals/` | Cases for `claude plugin eval`, run with `npm run evals` (it uses your own Claude account), and not part of the plugin: Claude builds without a plan in light mode and with one in strict, says what was not checked, never reports a failed check as passed |
| `compare/` | The comparison of no plugin, light and strict on the same tasks: [how to run it](../compare/README.md) |
| `makers/` | The chip makers' own servers, one small plugin each |
| `.claude-plugin/` | The list that lets `claude plugin install` find the plugins |

## Working on it

```bash
npm install
npm run check
```

`npm run e2e` runs the plugin on real toolchains: correct firmware must pass, faulty firmware must fail, and a
bare-metal program must keep time in Renode and QEMU. It needs the tools above, `gcc-arm-none-eabi` and
`qemu-system-arm`.

`npm run bundle` writes `plugin/server/` from `server/src`: readable code, one file for each source file, with the npm
packages it uses in `vendor/`. The plugin is installed straight from this repository, so those files are what people run. A change to `server/src` is committed together with the
files it writes, and CI writes them again from the source and fails if the committed ones differ, so they
can never hold anything the source does not. [CONTRIBUTING.md](../CONTRIBUTING.md) has the short version.
`.claude/skills/firmware/` is a copy of the plugin's skill, kept in step by `npm run skill`, so that a
session opened on this repository has the skill too. Opening this repository in Claude Code asks before starting
its own copy of the server (`.mcp.json`).

The bench over HTTP is not part of the plugin: `npm run bench` builds it into `dist/bench`. It takes its token from `DEPLOYABLE_BRIDGE_TOKEN`, or
makes one in `~/.deployable/bridge-token`; it is not accepted on the command line, and is printed only to a
terminal. A relative `mcpJson` path in `knowledge.json` is read from that file's own folder.

To check how Claude uses the plugin (each case runs in a fresh session against recorded tool replies, so nothing is
built; a run costs well under a dollar):

```bash
cd plugin && claude plugin eval . --runs 1 --no-publish --trust-plugin --allow-tools Write Edit --ablation none
```

