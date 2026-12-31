---
description: A request full of figures is built without a plan, then each figure is checked and the one no run can decide is reported as not checked.
tags: [light, flow]
runs: 1
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Write, Edit, Glob, Skill]
expected_outcome: Claude writes the code without calling plan, calls verify with a check for each stated figure and the Bluetooth statement under notChecked, and reports passed, failed and not checked, saying the run was simulated.
---
Zephyr, no board yet. Make the LED blink with a 1 second period (on for half a second, off for half a second), print "tick" each time it turns on, and also advertise over Bluetooth as "tick-tock". Put it in firmware/tick. I've given you everything, so don't ask me questions.
