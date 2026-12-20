# Codex 0.179.0: real runs

Run on 2026-12-20, Linux, Codex 0.179.0 signed in with ChatGPT, Got6 started from source (`tsx src/server/main.ts`, own data and workspace folders, port 4518). Throwaway repos, each with `sum.js` (`a - b`), a `node --test` test and one commit. Model shown by Codex: `gpt-6.3-astra`. Both spaces in Edits mode. Repeat the runs below (builder runs 1 and 2, Deny, handover, lead, branch-folder check) for each release.

Task, one message each: fix the bug, run `npm test`, commit, end with the Got6 Digest block.

## Repo space (agent started with a worktree)

- Codex called `report_steps` (3 steps), read `sum.js`, fixed it, ran `npm test` (1 of 1 passed) and committed `9c32653` ("Fix sum to add its arguments") on `worktree-builder` (before the per-agent branch folder; now `got6/builder/worktree`) in `<repo>/.claude/worktrees/builder`. Tree clean.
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

## Plain-folder space, after the branch folder change

- Space with one attached repo (`tiny3`), Edits, agent `builder3`. Codex called Got6's `worktree` tool, then fixed, ran `npm test` (1 of 1) and committed `eddc5a6` on `got6/builder3/fix/sum` in `<repo>/.claude/worktrees/builder3`. Tree clean. The only roots opened were that worktree, its git folder, `objects`, and the agent's two branch folders.
- No Allow card. Digest arrived (status done, tests passed 1/1, open question none).
- Usage: context 6.1% of 258,400.

## Deny (criterion 4)

- Ask-mode repo space, agent `asker`. Message: create `denied.txt` with `touch denied.txt`. Exactly one card showed (`Command`, `bash -lc 'touch denied.txt'`, why: the sandbox is read-only); the agent was `blocked`.
- Deny pressed through `POST /api/permissions/<id>` with `{"decision":"deny"}`. Codex replied it was denied and made no file. The worktree held only `README.md`, `git status` was empty, no cards left, the agent went idle.

## Notebook and handover (criterion 6)

- Edits-mode repo space with a committed `.codex/config.toml` (`model_auto_compact_token_limit = 12000`), agent `keeper`. It ran five shell commands and answered.
- The "Hand over to a fresh session" action (`POST /api/agents/<pane>/handover`) made the old session write its notebook (Goal, Decisions and so on, naming the repo `tiny`). The new session (a different Codex thread) got the notebook in its first prompt; asked what its earlier session found, it said: repo named `tiny`, two commits, clean tree, README with only `# tiny`, a 12,000-token compaction limit.
- Not shown for real: the steer that asks for `save_notebook` just before compaction. The project-level `.codex/config.toml` limit was not honoured (`contextCompactAt` stayed null), and Codex's own limit is 90% of 258,400 tokens, too costly to reach on the owner's plan. That path is covered by the fake tests only (`tests/server/fakeCodexCompaction.test.ts`, `fakeCodexSteer.test.ts`). Accepted by the lead (2026-12-20): criterion 6 counts as met on the fake tests; the rc week of daily use will exercise it for real.

## Lead (criterion 7)

- Codex chosen as the lead engine (`PUT /api/lead-desk/engine`), lead started. Asked to run `echo hello-from-shell` and to read a README with its Got6 read tool. Reply: it cannot run shell commands, and the README's first line was `# tiny`. The only tool call was `got6.read_file`. No cards. So the lead has Got6's read tools and no shell: still held (see engines.md).

## Branch folder check (`codex sandbox`, no model call)

Roots are what `codexWritableRoots` returns for the worktree of agent `ana` on `got6/ana/fix/sum` (home shortened to `~`):

```
roots: [".../r/.git/worktrees/ana", ".../r/.git/objects", ".../r/.git/refs/heads/got6/ana", ".../r/.git/logs/refs/heads/got6/ana"]
commit on own branch:           (only the packed-refs.lock warning)  77e9110 own
move main:                      fatal: ... cannot lock ref 'refs/heads/main': Unable to create '.../refs/heads/main.lock': Read-only file system   exit=128
move got6/bob/work:             fatal: ... Unable to create '.../refs/heads/got6/bob/work.lock': Read-only file system   exit=128
move got6/ana-2/other:          fatal: ... Unable to create '.../refs/heads/got6/ana-2/other.lock': Read-only file system   exit=128
git pack-refs --all:            fatal: Unable to create '.../packed-refs.lock': Read-only file system   exit=128
```

Also refused in the same set-up: `git branch -f main` (main is checked out elsewhere), a branch outside `got6/` and a write to `hooks`. A new branch under `got6/ana/` is allowed. A single ref file cannot be a root (`bwrap: Not a directory`), which is why the folder is per agent.

## Not run

Auto mode, the pre-compaction steer on a real long session, Codex as lead doing anything beyond reading; macOS and Windows. The run 1 and 2 branch names above predate the branch folder.
