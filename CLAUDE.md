# CLAUDE.md

Got6 is a local, chat-style desk for managing coding agents; it runs them itself (`claude` in print mode, see `docs/engines.md`). See `README.md` for what it is and `CONTRIBUTING.md` for how to work on it.

## Commands

```bash
pnpm install
pnpm test        # Vitest, server and web
pnpm typecheck   # server and web
pnpm build       # writes dist/ (see the warning below)
```

## Rules that matter here

- The app starts and stops real `claude` processes. Never start real `claude`, `agy`, `codex`, `kimi` or `grok` from tests; use the fake engine (`tests/server/fakes.ts`) or the fakes in `tests/fixtures/` (`fake-claude.mjs`, `fake-agy.mjs`, `fake-codex.mjs`, `fake-kimi.mjs`, `fake-grok.mjs`).
- If a copy of the app is running from this checkout, do not run `pnpm build` or write into `dist/` until its owner says so, and treat every change under `src/hook/` as live: running agents' hooks run those files directly.
- Never read or edit the user's Claude Code settings file. Only `got6 setup`, `got6 uninstall`, `got6 status`, the start note, the Setup page's clean-up step (same code) and the Settings page's read-only source check (`src/server/claudeSettingsRead.ts`) read it, and only `got6 setup`, `got6 uninstall` and the Setup page's confirmed "Yes, remove" change it: they remove entries older versions added, never add any.
- Agent-neutral core: anything specific to one agent product lives only in `src/hook/*`, `src/server/installHook.ts`, `src/server/transcript.ts`, `src/server/claudeHeadless.ts`, its plan usage module (`src/server/claudePlanUsage.ts`), the Antigravity files (`src/server/antigravityHeadless.ts`, `src/server/antigravityProgram.ts`), the Codex files (`src/server/codexAppServer.ts`, `src/server/codexCommands.ts`, `src/server/codexPlanUsage.ts`, `src/server/codexSessions.ts`), the Kimi file (`src/server/kimiAcp.ts`), the Grok file (`src/server/grokAcp.ts`), the Claude API providers file (`src/server/claudeProviders.ts`) and that product's entry in `src/server/adapters.ts`.
- Typed text is never lost or duplicated.
- Anything that sends to an agent or changes one decides on a fresh snapshot under the shared guard, checks it is still the same agent, and never sends twice.
- Pure logic goes in small tested helper modules; components stay thin.
- Keep text short and plain: replies, comments, commit messages, docs.
- A change that moves, adds or removes a module area, a process or a state file updates `docs/architecture.md` in the same PR.
- The guarantees are listed in `docs/invariants.md`; keep it current when one changes.

## Local notes

If `.superpowers/sdd/2026-11-25-manager-chat/HANDOFF.md` exists in this checkout (it is git-ignored), read it before starting: it holds the current state, open problems and the owner's working preferences.
