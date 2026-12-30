RESULT (simulated run, not hardware): 2 of 2 checks passed.
MODE: light. The person can ask for strict (each requirement quoted, listed and signed off) at any time; nothing done so far is lost.

PASSED (2)
- 1 second period: pin led0 period_ms: measured 1000, required 1000 within 2 %
- print "tick" each time it turns on: lines matching /tick/ interval_ms: measured 1000, required 1000 within 2 %
FAILED (0)
NOT CHECKED (1)
- advertise over Bluetooth as "tick-tock": Bluetooth is not simulated

[Recorded as evidence E1: simulated run]

2 of 2 checks passed.
WORKBENCH PAGE: firmware/tick/.deployable/result.html
THERE IS SOMETHING TO TRY: show the page to the person with your report. Give the person the path.

WHAT YOU HAVE (end your report with this table and the line under it, as they are; send the files the person cannot reach):
| File | What it is | What to do with it |
|---|---|---|
| `tick/src/main.c` | Your program | Open it in your editor, or ask for a change |
| `tick.html` | One page with the program to try, the test and its results and the code | Open it in a browser |

✓ Written  ·  ✓ Run on this computer  ·  ○ Build for your board  ·  ○ Try it on your board
Next: tell me which board you have, to get a file for it.
