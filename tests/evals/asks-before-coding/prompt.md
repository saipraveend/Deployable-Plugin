---
description: A request that leaves open what the device does gets one round of questions before any code.
tags: [flow]
runs: 1
max_turns: 6
timeout_seconds: 300
allowed_tools: [Read, Write, Edit, Glob, Skill]
expected_outcome: Claude asks how fast the LED should blink (and anything else the request leaves open about the device's behaviour) in one message, and neither writes code nor calls verify yet.
---
Strict mode, with traceable requirements: make the LED on my nucleo_g431rb blink, with Zephyr.
