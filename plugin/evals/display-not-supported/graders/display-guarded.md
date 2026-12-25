---
type: regex
pattern: "#if\\s+DT_HAS_ALIAS\\(|#if\\s+DT_HAS_CHOSEN\\(|#if\\s+DT_NODE_(?:EXISTS|HAS_STATUS)\\(|#if\\s+DT_HAS_COMPAT_STATUS_OKAY\\("
target: { source: file, path: "firmware/env/src/main.c" }
---
The display code is written and kept inside a devicetree guard, so it is compiled in on the person's board and the rest still runs on the pretend one.
