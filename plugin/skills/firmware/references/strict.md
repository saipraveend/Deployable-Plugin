# Strict mode

Only when the person asks for strict requirements, traceability or sign-off, or the project's `deployable.json` sets it. Calling `plan` turns it
on; `verify` with `mode: "light"` turns it off. Files, runs and the list are kept either way. Everything under "Always" in the
skill holds here too, and the code is still yours to design.

1. **Ask what is open, once.** Where the request leaves open what the device does (how fast "blink" is, which LED), ask in one message.
   Not how to build it. For code that is there already, `existing_code` comes first.
2. **`plan`**, until it reports no findings (below).
3. **Show the page**, so the person can confirm the list, and wait for their answer.
4. **Write the code.**
5. **`verify`**, with at least one check for every `simulate` requirement, naming it (`"requirement": "R1"`). Fix and repeat.
   Show the page again after each run, in the same place.
6. **Sign off what no run decides** (below).

## plan

One call: folder, the person's words exactly, their answers, the statements, the requirements, the values.

```json
{
  "folder": "firmware/blinky",
  "request": "Zephyr, no board yet. Blink the LED twice a second and print a counter once a second.",
  "answers": [{ "question": "Twice a second: two full on-off cycles, or two changes?", "answer": "two full cycles" }],
  "stated": [
    "S1 | \"Zephyr, no board yet.\" | context",
    "S2 | \"Blink the LED twice a second\" | 2 Hz",
    "S3 | \"print a counter once a second\" | 1 Hz"
  ],
  "requirements": [
    { "title": "Blink", "statement": "led0 completes a full on-off cycle every BLINK_PERIOD_MS.", "from": "S2, A1", "method": "simulate" },
    { "title": "Counter", "statement": "A line with the counter is printed every PRINT_PERIOD_MS.", "from": "S3", "method": "simulate" }
  ],
  "values": [
    { "name": "BLINK_PERIOD_MS", "value": "500", "unit": "ms", "from": "S2" },
    { "name": "PRINT_PERIOD_MS", "value": "1000", "unit": "ms", "from": "S3" }
  ]
}
```

- `stated` covers the whole request, each line quoting it word for word: a figure with its unit, `-` for words that
  ask for something without a figure, `context` for words that ask for nothing to be built.
- Each requirement says one testable thing, names its source (`S2`, `A1`), and uses named values for figures.
  `method`: `simulate` when a simulated run can decide it (Zephyr, Arduino), `manual` for what only a person at the board can
  see (brightness, colour, a sound); `unsupported`, with a `why`, for a part the simulated run does not model when
  nobody will check it at a board (see "When Deployable does not support something"); in another framework `serial`
  (what the board prints), `measure` (a capture) or `manual`. Nothing is a requirement that every project gets
  anyway (that it builds).
- If plan reports findings, fix exactly those and call plan again with the whole corrected list. Repeat until it
  reports none. Each call replaces the list.

## What verify adds in strict mode

- **NOT DECIDED**: requirements with no result on this code. Add the check it names and verify again.
- **ONLY THE PERSON CAN CHECK**: `manual` requirements. Ask about them once the person has the firmware.
- **NEEDS A REAL BOARD**: `manual` requirements when no real board is named. Ask which board they have; do not ask what they see yet.
- A requirement about what a screen shows is not decided by a rule. Look at the picture, and only when it shows what is asked record that with
  `requirement_link` on that run's evidence, saying what you saw. It is kept as your judgement.
- With `part` given to plan (`STM32G431RB`), verify also traces what the board's image writes to the chip's registers: call
  `result_page` for its account.
- "Keep the rest as it is" is a requirement of its own, checked with `{ "requirement": "R2", "measure": "as_before" }`.

## At the board

Then ask what they see, requirement by
requirement, and record each answer with `requirement_witness` (`verdict` as they said it, `note` in their words);
the person is asked to confirm each one. If they do not confirm, nothing is recorded: ask them again what they
saw. Where the client cannot ask them, the reply says `SAID BY THE AGENT, NOT CONFIRMED BY THE PERSON`: it is kept
and shown as what you reported, it does not count as their word, and the requirement stays not shown. Tell the
person that plainly, and do not call the requirement checked. Show the page again.

A part Deployable does not support gets `method: "unsupported"` with a `why`: no check, no `requirement_link`, no "verified". If the person later
says what they saw, `requirement_witness` records it.
