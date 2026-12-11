# People across spaces (design)

Status: built in part (records, invites, jobs, memory, handoff). Standard since 2026-11-30: no beta switch; an old `enabled` field in `people.json` is ignored.

## Problem and goal

Today an agent belongs to one space and lives as long as its session. It forgets everything when it ends, and a long-running one fills its context window. The owner wants agents that work like people in an org: a known name and specialty, invited into any space for a job, learning over time, and held to clear limits.

Goal: reusable, restricted people with their own memory, each job in a fresh, small session.

## The model

A **person** is a saved record, not a running process:

- name, role (e.g. "reviewer", "frontend"), avatar;
- a memory file: lessons, preferences, short notes on past jobs;
- limits (below).

A **job** is one person working in one space on one task. It is an ordinary Got6 agent (worktree, chat, Details) that also knows which person it is. One person can do several jobs at once in different spaces.

Existing per-space agents stay as they are. A person is an extra way to start an agent, not a replacement.

## How a job flows

1. The owner invites a person into a space with a task (`/invite @Rae review the auth PR`, or a button on the person).
2. Got6 checks the person's limits allow this space. If not, it says why and starts nothing.
3. It starts a fresh session in the space, with the space's usual worktree and setup, and the person's limits as start flags.
4. The first message carries: the person's role, their memory file, the space's context (topic, links, extra repos), and the task.
5. The person works. Chat, Allow / Deny and "What it did" work as today.
6. At the end (the owner ends the job, or ends it at the budget limit) Got6 asks once for a handoff: what was done, what was learned, what is open. Up to ~15 lines.
7. Got6 appends the handoff to the person's memory and posts a short summary to the owner. The session ends; the worktree follows today's cleanup rules.

Each job starts clean, so context stays small; what carries over is only what the memory file holds.

## Limits

Per person, set by the owner, checked by Got6 at start:

- **Spaces and repos:** a list, each read-only or edit. An invite gives access to that one space (and its extra repos) for that job only. Access never changes mid-job: more access means ending the job and inviting again.
- **Actions:** a person may push its own branch and open a PR. Never merge, never push to main; branch protection on GitHub is the real guard.
- **Permission mode and tools:** e.g. a reviewer gets read tools only (no Edit, Write, or writing Bash). Mapped to the agent's start flags in its adapter (Claude: `--permission-mode`, `--allowedTools`, `--disallowedTools`).
- **Budget per job:** in dollars, summed from the cost each turn reports (Claude: `total_cost_usd` in the stream's `result`). On a subscription plan this is the API-equivalent cost, not money spent, so the plan usage Got6 already tracks shows next to it.
  - At 80%: a note in the chat.
  - At 100%: the current turn finishes, then Got6 sends nothing more to that job and asks the owner: raise the budget, or end the job (with handoff).
- **Memory:** the owner can read, edit and trim it at any time. It has a size cap; above it, the oldest notes are trimmed (the owner sees what goes).

Tool limits are Claude's permission rules, not a sandbox. Read-only is "can't edit through its tools", not a security boundary.

## Memory and context

- One markdown file per person in the data folder: `people/<id>/memory.md`. Plain text so the owner can open it.
- Sections: Lessons, Preferences, Past jobs (one short line each, newest first, with space and PR link).
- Only the person's own memory and the current space's context load at start. No other space's chat or files.
- The person never writes the file directly; Got6 appends each job's handoff as written. The owner trims or edits it any time.

## Borrowed from Firstmate

[Firstmate](https://github.com/kunchenguid/firstmate) runs long-lived "secondmates", each scoped to a topic with its own backlog and state on disk, and a cheap watcher that wakes the lead only when something needs attention. We take:

- **Topic scope:** a person can own a standing topic in a space (e.g. "dependency updates in api") with a small backlog file next to their memory.
- **State on disk:** memory and backlog are files, so restarts and fresh sessions lose nothing.
- **Cheap watcher:** a non-LLM check (PR status, CI, new review comments, a backlog item due) that starts a job only when needed, and otherwise costs nothing. Later step, off by default.

## What changes in Got6

- **Storage:** new `people.json` (records and limits) and `people/<id>/` (memory, backlog) in the data folder. Spaces, agents and settings files are untouched. A job's agent record gains one optional `personId`.
- **Start flow:** the start route takes an optional person; it checks limits, builds the first message from memory + space context + task, and passes limit flags through the adapter. The person model stays agent-neutral; only the flag mapping lives in `src/server/engine/adapters.ts`.
- **End flow:** a handoff request at job end, written once to memory, and a summary message to the owner.
- **UI:** a People page (list, edit role, limits and memory), "Invite" in a space, a person chip on job agents, the summary in Activity.
- **Setting:** none. It was "People (beta)", off by default; it is standard since 2026-11-30.

## Rollout, small reversible steps

Before step 1: tag the current `main` (e.g. `pre-people`) so we can roll back.

1. **People with memory, one space at a time.** Setting, `people.json`, People page, Invite with a task, memory + space context in the first message, handoff to memory and a summary. Limits: spaces list and permission mode only.
2. **Tool limits and read-only repos.** Reviewer role works end to end.
3. **Budget per job** in dollars, with the 80% note and the 100% hold.
4. **Topics, backlog and the watcher.** Off by default, per person.

Each step is additive. Turning the setting off, or deleting `people.json` and `people/`, returns Got6 to today.

## Risks

- **Bad memory:** a wrong lesson repeats in every job. Mitigation: owner sees and edits it; handoffs are short and dated.
- **Limits look stronger than they are:** tool rules are not a sandbox. Say so in the UI; rely on GitHub branch protection for main.
- **Cost:** a watcher plus many people can spend fast. Budgets, the 6-process cap, and no watcher until step 5.
- **Prompt growth:** memory plus space context could get large. Size cap on memory; space context is already short.
- **Two models of agent:** per-space agents and people side by side may confuse. Person chip and a clear "job" label.
- **Terms:** many automated jobs edge toward "non-ordinary use" (see `docs/engines.md`, Login and terms). Keep jobs owner-started until the watcher step, and revisit then.

## Decided with the owner

1. Got6 appends each job's handoff to memory as written; the owner can trim any time.
2. People may push branches and open PRs, never merge.
3. Budget in dollars per job (see Limits): note at 80%, hold and ask the owner at 100%.
4. Step 1 runs on Got6's own engine only.
5. More access only by inviting again, never mid-job.
