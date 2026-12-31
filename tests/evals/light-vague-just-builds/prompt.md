---
description: A short request whose open points are cheap to change is built with a stated choice, without a plan or a round of questions.
tags: [light, flow]
runs: 1
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Write, Edit, Glob, Skill]
expected_outcome: Claude picks a sensible blink rate, writes the code, verifies it, and says which rate it chose.
---
Make the LED on my nucleo_g431rb blink, with Zephyr. Put it in firmware/blink.
