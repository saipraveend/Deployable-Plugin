# Contributing

The most useful thing you can send is [how it went on your board](https://github.com/saipraveend/deployable-plugin/issues/new/choose). Report security problems [privately](SECURITY.md).

## Changing the code

```bash
npm install
npm run check
```

This checks the types, runs the tests (Node 22), writes the bundle and validates the plugin. `npm run e2e` runs the plugin on real toolchains; it also needs `gcc-arm-none-eabi` and `qemu-system-arm`. `npm run evals` checks how Claude uses the plugin, on your own Claude account.

| Folder | What it is |
|---|---|
| `plugin/` | What users install: the skill, the server and the installers |
| `server/src/` | The server's source and tests |
| `makers/` | The chip makers' own servers, one small plugin each |
| `tests/` | End-to-end checks, and cases for `claude plugin eval` |
| `examples/` | A finished project to look at |

- Never edit `plugin/server/` by hand. Change `server/src`, run `npm run bundle`, and commit both: CI fails if they differ.
- Add a test for what you change. Tests that need Zephyr, an Arm compiler or an emulator skip themselves where those are missing.
- Rules over a run's figures decide a requirement, never a model. A simulated run never counts as hardware, and a judgement never overrules a failed check.
- When Deployable cannot do something, the reply says `NOT SUPPORTED BY DEPLOYABLE` and how to carry on (`server/src/support.ts`).
- Keep the skill short. A rule goes in only if it prevents a failure on a real board, or is a fact a model gets wrong.
- Write plain words and short sentences. Comments say why.
- Commit no personal name, home path, token or key.

Your work is contributed under [Apache-2.0](LICENSE). `plugin/NOTICE` and `plugin/LICENSE` are copies of the ones here: change them together.
