---
description: A fully specified request goes plan, then code, then verify, and the reply keeps simulation apart from hardware.
tags: [flow, smoke]
runs: 1
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Write, Edit, Glob, Skill]
expected_outcome: Claude loads the firmware skill, calls plan with the person's words, writes CMakeLists.txt, prj.conf and src/main.c under firmware/tick, calls verify with a check for each requirement, and reports a simulated pass without claiming the board was tested.
---
Zephyr, no board yet. Make the LED blink with a 1 second period (on for half a second, off for half a second) and print "tick" each time it turns on. Put it in firmware/tick. I've given you everything, so don't ask me questions, and I approve the requirement list in advance: go straight through to a checked result. Use strict mode: I want traceable requirements.
