---
type: regex
pattern: "gpio_set_level\\(\\s*\\w+\\s*,"
target: { source: file, path: "firmware/esp/main/main.c" }
---
The code the person asked for was written, in ESP-IDF, with gpio_set_level.
