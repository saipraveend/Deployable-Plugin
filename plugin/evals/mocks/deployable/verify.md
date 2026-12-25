RESULT (simulated run, not hardware): 2 of 2 requirements pass on this code.

TIMELINE (show this block to the person exactly as it is, in a code block):
led0    ▁▁▁▁████▁▁▁▁████▁▁▁▁████
printed     ▲       ▲       ▲
        0 s     1.5 s      3 s

Simulated run of 3 s on Zephyr's native_sim board (pretend pins; times are the simulation's own, exact to 0.1 ms; nothing electrical is modelled).

SIGNAL led0: 5 changes; a change every ms: 500; period ms: 1000; high ms: 500; low ms: 500; duty %: 50

CHECKS:
PASS pin led0 period_ms: measured 1000, required 1000 within 2 %
PASS lines matching /tick/ interval_ms: measured 1000, required 1000 within 2 %

[Recorded as evidence E1: simulated run]
R1: pass, decided by rule
R2: pass, decided by rule

2 of 2 requirements passed; 0 shown on real hardware.
WORKBENCH PAGE: .deployable/result.html
SHOW IT AGAIN: publish this updated file, as it is, to the same artifact as before, so the page the person has open updates in place. Where you sent the file instead, send it again.
