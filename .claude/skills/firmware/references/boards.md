# Boards: known traps, loading, reading

## Facts, with where they come from

Each is marked: **on hardware** (seen on a real board), **from a source** (read in the maker's code or document, named here, not seen on
a board by us), or **unknown** (do not guess: say so, or find out on the board). `device_facts` and `part_driver` answer for
other chips and boards.

### Arduino GIGA R1 WiFi (STM32H747)

| Fact | Known |
|---|---|
| The bootloader reads the chip's reset flags and then clears them, so a program that reads `RCC->RSR` (or Zephyr's `hwinfo_get_reset_cause`) does not see why the board restarted. The bootloader leaves the reason in RTC backup register 8 (`RTC->BKP8R`) as Mbed's code: 0 power on, 1 reset pin, 2 brown-out, 3 software, 4 watchdog, 6 low-power wake, 11 unknown. | From a source: the machine code of `bootloaders/GIGA/bootloader.elf` in arduino/ArduinoCore-mbed, commit a7b3f94. A board with an older bootloader may differ. |
| Backup register 0 is the bootloader's: `0xDF59` in it means "stay in the bootloader", and it is written for half a second after a press of reset (that is how a double press works). It also reads registers 1 to 3 and 7. Keep your own saved values out of 0 to 3, 7 and 8. | From a source: the same file; `variants/GIGA/variant.cpp`. |
| The first 256 KB of program memory (`0x08000000` to `0x0803FFFF`) hold the bootloader. A program starts at `0x08040000`; Zephyr's board file does so by itself. | From a source: Zephyr 4.5.1, `arduino_giga_r1_stm32h747xx_m7.dts`. |
| Loading a Zephyr program over USB works from the page, in Chrome on Windows. | On hardware. |
| The Display Shield is 480 wide and 800 high as Zephyr draws on it, one shield name: `arduino_giga_display_shield`. Arduino's own library takes it as 800x480 and turns the picture. | From a source: the shield's overlay; `Arduino_H7_Video.h`. A tap on it: on hardware. |
| Which way the Display Shield's motion sensor (BMI270) is mounted: which axis points along the screen, and its sign. | Unknown. Print the three axes, have the person hold the board upright, and go by that. |
| Memory shared with DMA or the display goes through the data cache on the M7: what the program wrote may not be what the display reads until the cache is cleaned. Zephyr's display driver sees to its own buffers. | Unknown for a buffer of your own: clean it, or place it in uncached memory. |

## Putting it on the board

When every check has passed and the board's file is built, `verify` gives **FIRMWARE FOR THE PERSON**: one page, `<project>.html`, with the program to
try, the firmware and the button that loads it. Send that file as an attachment, also where you published the page: inside Claude a
page cannot reach a USB port.

- Give the person the reply's line for the computer the board is plugged into (Windows, Mac or Linux), and only that one. If
  you do not know which, ask in one line as you send the file.
- If loading stops, ask them to press "Copy the details for Claude" on the page and go by what it says. A board that was found and then
  does not answer on Windows is waiting for its driver: the steps for Windows are the cure. Never tell them to turn a
  protection of Windows off.
- Where the board is plugged into this machine, `flash` programs it. The person is asked each time.

## Reading the board

`serial_capture` reads the port and decides line checks by rule, on hardware:

```json
{ "port": "/dev/ttyACM0", "seconds": 10,
  "checks": [ { "says": "a counter every second", "line": "^count \\d+$", "measure": "interval_ms", "expect": 1000, "tolerancePercent": 5 } ] }
```

Times are when each line reached this computer, with the USB link's jitter of a few ms, at times tens: allow for it, do not use
`first_ms` as time since start, and tell the person it was not the board's clock. It takes `count`, `interval_ms`, `first_ms` and
`delay_ms` with `afterLine`. If a figure is off, fix the code, `flash` and read again.

`recording` judges a logic analyser's VCD or CSV from the project folder with the same checks (`source: "real board"` only when the person says it
is). It counts as hardware only when they confirm it themselves; otherwise tell them it does not.
