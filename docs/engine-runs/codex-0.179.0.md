# Codex 0.179.0: real runs

Run on 2026-12-20, Linux, Codex 0.179.0 signed in with ChatGPT, Got6 started from source (`tsx src/server/main.ts`, own data and workspace folders, port 4518). Two throwaway repos, each with `sum.js` (`a - b`), a `node --test` test and one commit. Model shown by Codex: `gpt-6.3-astra`. Both spaces in Edits mode. Repeat these two runs for each release.

Task, one message each: fix the bug, run `npm test`, commit, end with the Got6 Digest block.

## Repo space (agent started with a worktree)

- Codex called `report_steps` (3 steps), read `sum.js`, fixed it, ran `npm test` (1 of 1 passed) and committed `9c32653` ("Fix sum to add its arguments") on `worktree-builder` in `<repo>/.claude/worktrees/builder`. Tree clean.
- No Allow card. The commit printed `Unable to create .../.git/packed-refs.lock: Read-only file system` and then succeeded.
- Digest arrived and parsed: status done, PR none, tests passed (1/1), changed sum.js, open question none.
- Usage step for the turn: 5199 input, 374 output, 97174 cache-read tokens, no cost. Context 5.8% of 258,400. The Codex plan bars (5-hour 0%, weekly 0%) showed beside Claude's.

## Plain-folder space with one attached repo

- Codex read `SPACE.md`, called `report_steps`, then Got6's `worktree` tool (`repo: tiny2, type: fix, shortName: sum`), got `<repo>/.claude/worktrees/builder2` on `fix/sum`, fixed, ran `npm test` (passed), committed `ddf8bc3`. Main checkout untouched.
- No Allow card; same `packed-refs.lock` warning; commit succeeded.
- Digest arrived and parsed (status done, tests passed).
- Usage step: 6058 input, 484 output, 100576 cache-read tokens.

## Also seen on 0.179.0

- `codex sandbox` (no model call): a commit in a worktree fails under `workspace-write` unless the worktree's git folder and the shared `objects`, `refs` and `logs` are writable roots; with them it works; writes to `hooks` and `config` are refused; roots that do not exist are accepted.
- The handshake, `thread/start` and `turn/start` with `sandboxPolicy.writableRoots`, `thread/tokenUsage/updated` (`total` and `last`) and `account/rateLimits` shapes matched what Got6 reads.

## Not run

Deny, Auto mode and a long session with compaction were not run for real (fake tests only); Codex as the lead was not re-run on 0.179.0; macOS and Windows.
