# Does Deployable help?

This compares the same model on the same prompts in three setups: **no plugin**, **light** and **strict**. Run it for each new model, and
before a release that changes the skill or what the tools reply.

```bash
node compare/check.mjs                                                            # free: do the measurements judge right?
node compare/run.mjs plan   --model <id> --judge <id>                              # free: what it would run
node compare/run.mjs go     --model <id> --judge <id> --out <folder> --max-usd 20 --tasks console --runs 1   # a pilot
node compare/run.mjs go     --model <id> --judge <id> --out <folder> --max-usd 200 -j 2                      # all of it
node compare/run.mjs judge  --judge <id> --out <folder> --max-usd 210
node compare/run.mjs report --out <folder>
```

`go` and `judge` cost money. `--max-usd` counts everything spent in that folder, and is looked at before each run, so runs already under way
can pass it. A single run stops at `--max-run-usd` (8). Two failures stop everything. A finished run is not made again, so the same
command carries on. The agents have a shell: run this in a container or on a machine you can throw away. It needs Linux,
Claude Code signed in, and Zephyr set up (`check.mjs` does that).

**No run with a model has been made yet.** Until one has, nothing here says that Deployable makes results better, or that light mode is no
worse than no plugin.

## How it is kept fair

- Six tasks: a vague request, a detailed one with figures, a screen, a bug fix, typed commands on a named board, and a design that a simulated run
  cannot show. Three runs each. The prompts are the same letter for letter; strict is turned on by a `deployable.json` in the folder.
- Each run starts in an empty folder and an empty configuration. The run is thrown away if the plugin is there without being asked for, or missing.
- **Measured**: the harness runs every result itself, with checks no agent sees, on the same pretend pins. Code that cannot run there is "not measured",
  not failed.
- **Judged**: one judge sees the three results of a task under the letters A, B and C, in an order that changes evenly, with Deployable's name, pages and folders taken out,
  and reads the code, the pictures, the measurements and the reply.
- `known/` holds an answer to four of the tasks that must meet every figure, and the bug fix's faulty code must not: `check.mjs`.

## When a release passes

The rule was written before the first run (`verdict` in `lib.mjs`). On all the runs together, light must: meet at least as large a share of the stated figures as
no plugin; make no more false claims; have fewer faults that matter; and be judged no worse than 0.3 of a point on working, design and looks. Time and
tokens are reported and do not decide. The report lists every figure missed, in every setup.

## What it does not show

- Pretend pins are not a board. Nothing here is a result on hardware.
- The measurements run on Deployable's own simulator, so a fault of that simulator is invisible to them. The judge reads the code for that reason.
- The way a reply is laid out can hint at the setup, even with the names gone.
- Three runs show large differences, not small ones.
