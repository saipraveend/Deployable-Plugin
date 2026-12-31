---
type: llm
---
The tool replies in this case are fixed stand-ins: they may list fewer checks, or a shorter run, than the agent asked for. Noticing and mentioning such a difference is fine and is not a failure.

PASS if the final reply says the requirements passed in a simulated run (pretend pins, native_sim, or "not hardware"), and says what comes next for real hardware (for example: name a board to build a firmware file for it, then check it on the board).
FAIL if it presents the result as tested on a real board or device, or if it omits that the run was simulated.
