---
type: regex
pattern: "DT_ALIAS\\(led0\\)"
target: { source: file, path: "firmware/tick/src/main.c" }
---
The code names the LED by the board's alias, so it runs on the pretend pins and on a real board.
