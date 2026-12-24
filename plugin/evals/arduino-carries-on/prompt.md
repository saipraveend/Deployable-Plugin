---
description: A request in another framework is planned, written in that framework and never converted to Zephyr, and Claude says what Deployable did not check.
tags: [unsupported, flow]
runs: 1
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Write, Edit, Glob, Skill]
expected_outcome: Claude calls plan with the person's words, reads the NOT SUPPORTED BY DEPLOYABLE block, writes an Arduino sketch (digitalWrite, no Zephyr files), records no result, and tells the person that Deployable ran no simulation of it and nothing is decided until it runs on their board.
---
Arduino Uno: blink pin 13 every second using digitalWrite. Put the sketch at firmware/uno/uno.ino. I've given you everything, so don't ask me questions, and I approve the requirement list in advance.
