# What Deployable does not do, and what to do then

A reply line that starts `NOT SUPPORTED BY DEPLOYABLE` is not an error, and nothing in your call needs fixing. Do that part
yourself, as its `CARRY ON:` line says, claim no result for it, and tell the person in one line that it was not checked and why.
Everything else in the reply stands. `ON THIS MACHINE` means this computer lacks something; `YET`, that a named step would fix it.

**Another framework** (ESP-IDF, STM32Cube, FreeRTOS, Mbed, Rust, MicroPython, the Pico SDK, bare metal, Linux boards, PlatformIO with one of these). Write
the code in the framework they asked for and do not convert it. Nothing runs here: `build` where its tool is installed, `flash`,
`serial_capture`, `recording` and what the person sees are the way on. Say that nothing is decided until it has run on their board.

**Bare metal on a chip with a starter**: `starter` lists the start-up code Deployable has checked; `starter` with an id writes it. Then `build`, and
`simulate` runs it in an emulator, where only what it prints is seen.

**A board Zephyr does not have**: the reply suggests near names. Ask if theirs is one. If not, the run still decides what it can, and the image is
theirs to build with their own board files.

**This computer**
- The first Zephyr or Arduino run installs Zephyr: about 750 MB, once. Without the network or a tool it needs, do not run the
  installer by hand: say what the reply says it takes, and verify again when it is there.
- Simulated runs need Linux (on Windows, inside WSL). On macOS the board's file is still built, with nothing checked: say so.
- A board build with no compiler is no fault of the code. Tell the person what it takes and carry on.
- Where a chip maker's own licence is to be agreed to (some Wi-Fi and Bluetooth chips), ask the person, with the link, and pass
  `maker_files` to `build` only after their yes.
- "Recorded on another computer, not counted here": run `verify` again on this one.

**The page is published with the code in it.** Files named like secrets are left out and values of settings named like passwords, keys or tokens
are hidden, by name only. Tell the person before you publish the page of a project that holds one under another name.

Any other refusal names the step that fixes it: do that.
