RESULT (simulated run, not hardware): 1 of 1 checkable requirement pass on this code. NOT SUPPORTED BY DEPLOYABLE: R2 (SSD1306 display over I2C): not checked by Deployable. Claim no result for it, and tell the person so.

NOT SUPPORTED BY DEPLOYABLE (simulated run): I2C devices (CONFIG_I2C), a display (CONFIG_DISPLAY). The code was built and run, but nothing it does with those is seen or checked here. The rest of the result stands.
NOT SUPPORTED BY DEPLOYABLE (simulated run): the device zephyr_display, which the pretend board does not have. Code that uses it was left out of this run by its #if guard, or did nothing here; nothing about it was checked. On the person's board that code is compiled in only where the board's devicetree, or the project's overlay for the board, declares that name. The rest of the result stands.

TIMELINE (show this block to the person exactly as it is, in a code block):
led0    ██▁▁██▁▁██
        0 s    5 s

Simulated run of 5 s on Zephyr's native_sim board (pretend pins; times are the simulation's own, exact to 0.1 ms; nothing electrical is modelled).

SIGNAL led0: 5 changes; a change every ms: 1000; period ms: 2000; high ms: 1000; low ms: 1000; duty %: 50

CHECKS:
PASS pin led0 toggle_ms: measured 1000, required 1000 within 2 %

[Recorded as evidence E1: simulated run]
R1: pass, decided by rule

1 of 1 requirements passed; 0 shown on real hardware.
WORKBENCH PAGE: .deployable/result.html
SHOW IT AGAIN: publish this updated file, as it is, to the same artifact as before, so the page the person has open updates in place. Where you sent the file instead, send it again.
