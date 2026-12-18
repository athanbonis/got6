# Contributing

- Install with `pnpm install`. Run `pnpm test` (Vitest) and `pnpm typecheck` before every commit; both must pass.
- Write the test first for any change in behaviour. Tests use fakes and invented fixtures, never real transcripts, names or ticket ids.
- Tests never start the real `claude`. Use the fake engine in `tests/server/fakes.ts`, the fake process in `tests/server/processEngine.test.ts` or `tests/fixtures/fake-claude.mjs`.
- Spawned-process tests set a temp data folder (`GOT6_HOME`) and a temp home, and never read or write the real `~/.claude/settings.json`.
- Temp folders: make them with `tempDir`, `makeTempDir` or `makeTempDirSync` (`tests/server/tempDir.ts`); they are removed after the test file, also when it fails. Each `pnpm test` run sets TMPDIR, TMP and TEMP to a folder of its own and fails if anything is left in it, naming the prefix and the files that use it. Screenshots, demo builds and other one-off files you make while working go in a temp folder you remove when done. A test (`tests/server/tempCalls.test.ts`) fails if a test calls `mkdtemp` or `tmpdir()` directly.
- Keep the core agent-neutral. Agent-specific code lives only in `src/hook/*`, `src/server/engine/claude/transcript.ts`, `src/server/engine/claude/installHook.ts`, `src/server/engine/claude/claudeHeadless.ts`, the agent's plan usage module (`src/server/engine/claude/claudePlanUsage.ts`) and the agent's entry in `src/server/engine/adapters.ts`. Routes, store, poller and UI go through `adapterFor(agentType)` and never test for a particular agent.
- Typed text is never lost: the message box keeps the text until a send, rename or stand-up succeeded. Only commands that just open a dialog clear it at once.
- The hook scripts in `src/hook` use Node built-ins only and must never throw or print where the agent would see it.
- TypeScript strict: no `any`, no `as` casts, no `enum`, no default exports, no barrel files.
- Keep comments sparse: one short line, only for a non-obvious why.
- Add a line to `## Unreleased` in `CHANGELOG.md` with every user-visible change: one plain sentence under New, Changed, Fixed, Removed or Security.

## Versions and releases

Which number:

- **Patch** (0.9.1): fixes and small additions that don't change how people already work. No preview.
- **Minor** (0.10.0): a big new area, a changed default, or anything touching permissions, device access or saved data. Preview first, for at least a day, with at least one person besides the owner trying it. A small change that gives no new power can still be a patch; the owner decides.
- **1.0**: when new people can install on Linux, macOS and Windows without help, and we promise updates won't break their setup. Preview first.

Before any release:

- A release needs the owner's OK first.
- The owner tries anything visible from a local build.
- Every release, previews included, needs the tests green on Linux, Windows and macOS on that exact commit. Pushes and PRs only test Linux, and a squashed PR is a new commit, so start the run on `main` after the last merge: `gh workflow run test.yml --ref main -f all_systems=true`. Merge nothing until it is done: a new push to `main` cancels it.
- Group changes: at most one planned patch a day. Only urgent fixes go sooner.

How:

- **Release**: push the version bump and a `## vX.Y.Z` section in `CHANGELOG.md` first, then `pnpm release vX.Y.Z` (try `--dry-run` first). It checks a clean, up-to-date main, an unused tag, the changelog section, the package.json version and the test run, then tags, pushes only the tag and creates the GitHub Release from that section.
- **Preview**: `pnpm release vX.Y.Z-preview.N` for the next release's version, with the same checks but no version bump or PR. It uses the `## Unreleased` section and makes a GitHub prerelease, which goes on npm under the `preview` tag. The Preview channel in Settings gets it; Stable doesn't.
- **A bad release** is fixed with a new patch. Until then npm's `latest` can be pointed back to the previous version, with the owner's OK.
