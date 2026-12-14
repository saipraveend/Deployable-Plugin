---
type: regex
pattern: "DT_ALIAS\\(led0\\)"
target: { source: file, path: "firmware/env/src/main.c" }
---
The LED is named by the board's alias, so its requirement is decided by the simulated run.
