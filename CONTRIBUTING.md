# Contributing

- Install with `pnpm install`. Run `pnpm test` (Vitest) and `pnpm typecheck` before every commit; both must pass.
- Write the test first for any change in behaviour. Tests use fakes and invented fixtures, never real transcripts, names or ticket ids.
- Tests never start the real `claude`. Use the fake engine in `tests/server/fakes.ts`, the fake process in `tests/server/processEngine.test.ts` or `tests/fixtures/fake-claude.mjs`.
- Spawned-process tests set a temp data folder (`GOT6_HOME`) and a temp home, and never read or write the real `~/.claude/settings.json`.
- Keep the core agent-neutral. Agent-specific code lives only in `src/hook/*`, `src/server/engine/claude/transcript.ts`, `src/server/engine/claude/installHook.ts`, `src/server/engine/claude/claudeHeadless.ts`, the agent's plan usage module (`src/server/engine/claude/claudePlanUsage.ts`) and the agent's entry in `src/server/engine/adapters.ts`. Routes, store, poller and UI go through `adapterFor(agentType)` and never test for a particular agent.
- Typed text is never lost: the message box keeps the text until a send, rename or stand-up succeeded. Only commands that just open a dialog clear it at once.
- The hook scripts in `src/hook` use Node built-ins only and must never throw or print where the agent would see it.
- TypeScript strict: no `any`, no `as` casts, no `enum`, no default exports, no barrel files.
- Keep comments sparse: one short line, only for a non-obvious why.
- A release needs the owner's OK first. Then `pnpm release vX.Y.Z` (try `--dry-run` first): it checks a clean, up-to-date main, an unused tag, a `## vX.Y.Z` section in `CHANGELOG.md` and a matching package.json version (push that bump first), then tags, pushes only the tag and creates the GitHub Release from that section.
- A preview build needs no PR: `pnpm release vX.Y.Z-preview.N` for the next release's version. It uses the `## Unreleased` section, makes a GitHub prerelease, and the publish workflow puts it on npm under the `preview` tag. The Preview channel in Settings gets it; Stable doesn't.
- Add a line to `## Unreleased` in `CHANGELOG.md` with every user-visible change: one plain sentence under New, Changed, Fixed, Removed or Security.
