RESULT (simulated run, not hardware): 2 of 2 checks passed.
MODE: light.

PASSED (2)
- 1 second period: pin led0 period_ms: measured 1000, required 1000 within 2 %
- print "tick" each time it turns on: lines matching /tick/ interval_ms: measured 1000, required 1000 within 2 %
FAILED (0)
NOT CHECKED (1)
- advertise over Bluetooth as "tick-tock": Bluetooth is not simulated

[Recorded as evidence E1: simulated run]

2 of 2 checks passed.
WORKBENCH PAGE: firmware/tick/.deployable/result.html

END BLOCK (this is your whole final message, unchanged, with nothing before or after it; no version of your own. What else the person needs before loading goes in through goodToKnow; the rest belongs in a progress line):
## Tick v1.0: ready to try
Tested in simulation, not on a real board.

**Next:** open `firmware/tick/.deployable/tick-v1.0.html`, and try it. To put it on a board, tell me which one you have.  
**Checks:** 2 passed · 0 failed · 1 needs a real board (advertise over Bluetooth as "tick-tock")  
**Keep:** `firmware/tick`: your code.
