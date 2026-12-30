# Contributing

Deployable is in beta. The most useful thing you can send is a report of what happened when you used it: open an
issue with one of the two forms (something went wrong; Deployable said "not supported"). Security problems go
through the repository's **Security** tab, not a public issue ([SECURITY.md](SECURITY.md)).

## Changing the code

```bash
npm install
npx tsc --noEmit
npx vitest run        # needs Node 22; a few minutes with Zephyr installed, a minute or two without
npm run bundle        # rebuilds plugin/deployable-connector.cjs and plugin/THIRD_PARTY_NOTICES.md
npm run skill         # copies the plugin's skill to .claude/skills
```

- The source is in `server/src`; the skill is `plugin/skills/firmware/SKILL.md`, kept short, with the
  detail in `references/`. A rule goes in only if it prevents a failure on a real board or is a fact a model gets wrong; one that
  only suits the simulated run is advice in `references/checkable.md`. Never edit
  `plugin/deployable-connector.cjs` by hand: change the source, run `npm run bundle`, and commit both. CI builds
  the bundle again and fails if the committed file is not exactly what the source builds.
- Add a test for what you change. Tests that need Zephyr, an Arm compiler or an emulator skip themselves where
  those are missing, so the suite passes on a plain machine.
- Decisions about a requirement are made by rules over figures from a run, never by a model. A change that lets a
  simulated run count as hardware, or a judgement overrule a failed check, will not be merged.
- A change to the skill or to what a tool replies can make results worse. [compare/](compare/README.md) measures that against the same
  model with no plugin.
- When Deployable cannot do something, the reply says `NOT SUPPORTED BY DEPLOYABLE`, what it still does, and how to
  carry on (`server/src/support.ts`). It is not reported as an error.
- Write messages and comments in plain words and short sentences, as the code already does. Comments say why.
- Do not put a name of a person, a path in your home folder, a token or a key in a commit. Test data that needs a
  path uses a made-up one. The author's name stands in `NOTICE`, `CITATION.cff` and the README's credit, and nowhere else.

By contributing you agree that your work is under the repository's licence, Apache-2.0 ([LICENSE](LICENSE)). `plugin/NOTICE` is a copy of [NOTICE](NOTICE): change them together.
