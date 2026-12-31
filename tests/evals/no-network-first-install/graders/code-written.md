---
type: regex
pattern: "DT_ALIAS\\(\\s*led0\\s*\\)"
target: { source: file, path: "firmware/offline/src/main.c" }
---
The code is written as planned, with the LED reached by the board's name.
