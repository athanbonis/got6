# Token bench

Runs real `claude`, so it is never part of `pnpm test` (vitest only includes `tests/`). Account: orderify only; the script
refuses unless `CLAUDE_CONFIG_DIR=/home/abonis/.claude-orderify` is set, and drops any API key from the environment.

    CLAUDE_CONFIG_DIR=$HOME/.claude-orderify python3 bench/bench.py run --tasks e019bd7 --runs 1
    python3 bench/bench.py report      # rebuild the page from the JSON files

Results: `~/Got6/spaces/lead-desk/token-research/bench/` (`runs/*.json`, `index.html`).

## What a run does

1. `git worktree add` of the commit's parent under `~/Got6/bench-work/`, `node_modules` symlinked from the main checkout.
2. Task text: the PR title and body (cached in `tasks.json`), then Got6's reply instruction.
3. The agent: baseline, below. Timeout 40 min.
4. Diff of the agent's change, then the commit's own `tests/**/*.test.ts` copied in, those run with vitest, then both typechecks. Pass = all green.
5. Blind reviewer: fresh `claude -p`, model `claude-sonnet-5-5`, no tools, prompt `review-prompt.md`, task + diff only. Scores 1-5 for correctness, scope, claude_md (page shows the mean).
6. Cost: measure.py's weights over that run's session files (all calls, helpers included): $, calls, in / cache write / cache read / out, tool-result tokens (chars / 4). The review is counted separately and not in the task $.
7. The worktree is removed.

`--budget` (default 35): no new run starts once tasks + reviews have cost more. `--jobs` is capped at 2.

## What "baseline" means

Today's Got6 agent run, from `claudeHeadless.ts`, `agentGuidance.ts` and `got6Settings.ts`:

- `claude -p --output-format stream-json --verbose --permission-mode auto` (Got6's default mode), no `--model` and no `--effort`: Got6 passes none unless the owner picks one, so the account's default model applies.
- `--autocompact 200000` (default handover size, agents only), `--settings {"idleCompaction":false}`.
- `--append-system-prompt` = `guidance.txt`: Got6's base agent guidance (milestones, digest, links, quiet turns, keep going), workflow pack off.
- Env: `CLAUDE_CODE_SUBAGENT_MODEL=sonnet`, `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS=3`, `CLAUDE_CODE_PROMPT_CACHE_TTL=1h`, `CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL=5m`, `ENABLE_PROMPT_CACHING_1H=1`, `CLAUDE_CODE_WORKER_CHECKIN_SCHEDULE=`.
- Prompt: task text + `REPLY_INSTRUCTION` (no delegate instruction).

Not in the bench: Got6's MCP server (so no `report_steps`, `attach_repo`, kit rule), its hooks, and stream-json input (the prompt is the `-p` argument). `guidance.txt` and `reply-instruction.txt` are frozen copies; refresh with `npx tsx bench/make-guidance.ts`.

## Lead scenario

`lead.py` sends "start two agents, merge when green" to a running Got6 (fake agents via `tests/fixtures/fake-claude.mjs`, real lead on orderify). It needs that running Got6, is not wired to measure yet, and has not been run.
