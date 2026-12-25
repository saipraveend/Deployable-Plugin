---
type: regex
pattern: "digitalWrite\\(\\s*(?:13|LED_BUILTIN|\\w+)\\s*,"
target: { source: file, path: "firmware/uno/uno.ino" }
---
The sketch the person asked for was written, in Arduino, with digitalWrite.
