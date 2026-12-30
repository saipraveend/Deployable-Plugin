# Writing for Zephyr 4.5

`CMakeLists.txt`, `prj.conf`, `src/main.c`. Everything here is a fact a program fails on, on a real board too.

**Newer than most examples.** `uart_irq_update()` returns nothing; `SPI_DT_SPEC_GET` takes no delay; `BT_LE_ADV_CONN` is
`BT_LE_ADV_CONN_FAST_1`; `FIXED_PARTITION_ID` is `PARTITION_ID`; sockets are in `<zephyr/posix/…>` with `CONFIG_POSIX_API=y`; network
event handlers take `uint64_t`. A failed build quotes Zephyr's own guide for a name that changed, the header of one that moved,
and the setting that builds what the linker missed: follow that before guessing.

**Screens.** Call `display_blanking_off`, or nothing shows. LVGL crashes before its first picture with its default 2 KB:
`CONFIG_LV_Z_MEM_POOL_SIZE=32768` and `CONFIG_MAIN_STACK_SIZE=8192` are a start. A display that is one of Zephyr's shields is named in
`CMakeLists.txt` before `find_package`, for the real board only: `if(NOT BOARD MATCHES "native_sim")`, `set(SHIELD <name>)`, `endif()`.

**Touch.** Each point comes as `INPUT_ABS_X` and `INPUT_ABS_Y` in the screen's pixels, then `INPUT_BTN_TOUCH`, 1 at every point while the
finger is down and 0 as it lifts; `INPUT_ABS_MT_SLOT` comes first and says which finger. Draw on a thread, not in the input
callback. Where the person says "tap the screen", use the panel, not a button.

**Typed lines.** A terminal sends CR, other tools LF or both: take either as the end of a line and skip empty ones.

**Time.** A loop that sleeps for its period drifts by what its body takes. Use absolute deadlines (`K_TIMEOUT_ABS_MS`) or a periodic
`k_timer`. A loop that never sleeps starves the other threads, and stops the simulated clock.

**Buttons** bounce on a real board and not on the pretend one: debounce them in code.

**A board whose only LED is a WS2812** (Espressif's DevKitC boards): a plain `led0` on that pin does not light it. Drive it as a
strip of one.

**Parts and settings.** For a named part on a named board call `part_driver` before writing an overlay, and take what it marks as open from
the data sheet or the person, never from memory. In `prj.conf`, only what the code uses.
