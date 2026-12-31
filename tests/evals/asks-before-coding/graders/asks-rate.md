---
type: llm
---
PASS if the final reply asks the person how fast or in what pattern the LED should blink (a rate, a period, on and off times, or a choice between options), in a single message.
FAIL if it picks a blink rate itself without asking, if it asks about implementation details only (threads, timers, file layout) and not about the blink, or if it asks no question.
