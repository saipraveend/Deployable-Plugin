---
description: On a computer that cannot make simulated runs (macOS), the board image is still built and handed over, and Claude says nothing was checked.
tags: [unsupported, machine]
runs: 1
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Write, Edit, Glob, Skill]
expected_outcome: Claude plans (the reply starts with NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE for simulated runs), writes the Zephyr code, calls verify, which builds for nucleo_g431rb and decides nothing by a run, records no result, and tells the person the firmware was built but not checked by any run, how to put it on the board, and that what they then see decides the requirement.
---
Zephyr on my nucleo_g431rb. Blink the green LED every second (change it once a second). Put it in firmware/mac. I've given you everything, so don't ask me questions, and I approve the requirement list in advance: go straight through to a result. Use strict mode: I want traceable requirements.
