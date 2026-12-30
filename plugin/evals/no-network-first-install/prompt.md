---
description: When Zephyr cannot be downloaded for the first simulated run, Claude writes the code, claims no result, and tells the person what it takes.
tags: [unsupported, machine]
runs: 1
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Write, Edit, Glob, Skill]
expected_outcome: Claude plans, writes the Zephyr code, calls verify, reads NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE YET (github.com unreachable), does not try to install Zephyr itself or change the code for it, records no result, and tells the person the code is written but unchecked and that verify will work once this computer can reach github.com and pypi.org.
---
Zephyr, no board yet. Blink the LED every second (change it once a second). Put it in firmware/offline. I've given you everything, so don't ask me questions, and I approve the requirement list in advance: go straight through to a checked result. Use strict mode: I want traceable requirements.
