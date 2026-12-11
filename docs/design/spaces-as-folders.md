# Spaces as folders (design)

Status: approved. Owner decisions are in "Decisions" below. Standard since 2026-11-30: no beta switch; a new space without a repo is always a plain folder with `SPACE.md`, and attach / detach is always on. An old `folder-spaces.json` is ignored. Existing spaces of any kind keep working.

## Goal

"A space is just a folder; repos are attached and detached on the go, all equal, no main repo."

Today a space's home is one repo (a clone, or an empty `git init` project), with up to 5 "extra repos" bolted on. Settings that belong to a repo (setup command) sit on the space, and two code paths (worktree at start, worktree on first edit) handle the main repo and the extras differently. Goal: one model where a space is a place to work, repos come and go, and every repo is treated the same.

## The model

- **Space:** a plain folder, `~/Got6/spaces/<slug>/`, not a git repo. It holds `SPACE.md` (topic, links, notes for agents; plain text only the owner edits, agents may suggest changes) and whatever the agents write there (notes, research). Id, name, emoji, topic, links, permission mode and limits stay where they are today.
- **Repo:** a record of its own, `repos.json` in the data folder: id, local path, GitHub `org/repo` when known, and its settings: setup command. Files to copy already live in each repo's `.worktreeinclude`, so they are per repo today. A repo is a clone Got6 made (`~/Got6/<org>/<repo>`, same cloner and reuse rules as now) or an existing local clone anywhere on disk, attached after a confirm.
- **Attachment:** a space lists repo ids. One clone can be attached to several spaces. No repo is "main"; no limit of 5 is needed (keep a cap, e.g. 20).
- **No repos is fine.** A research or docs space is just the folder.

## How an agent's work flows

1. The agent starts in the space folder. It gets `--add-dir <repo top>` per attached repo, and its first message lists the repos and points at `SPACE.md`.
2. It reads freely. Got6's guard (the PreToolUse hook used for "Start in main checkout" today) denies writes and writing commands in any attached repo's main checkout, and in other agents' worktrees. Writes in the space folder are allowed.
3. Before its first edit in a repo it calls Got6's **worktree** operation with that repo. The agent proposes the branch type and short name (it knows the task; see "Branch names"). Got6 makes `<repo top>/.claude/worktrees/<agent>` on that branch, copies that repo's `.worktreeinclude` matches, runs that repo's setup command (the chat shows it, as today), records it and answers with the folder. The guard's deny message says exactly which call to make.
4. The agent edits there. Because the worktree sits under a folder it was already given, no restart or new flag is needed. More repos, more worktrees, same call.
5. A repo attached mid-session reaches the agent on its next turn (each turn is a resume, and `--add-dir` is re-read then). A detached repo stays for agents that already have a worktree in it, until they end.
6. At the end, each worktree is judged on its own with today's rules (clean: removed; work in it: ask; in use or unknown: kept). "Remove anyway" is offered per worktree.

**Why not Claude's EnterWorktree?** It needs the session to start in a git repo, binds one worktree at a time and moves the session's working folder into it. With N repos the agent would bounce between repos and lose the space folder. A `WorktreeCreate` hook replaces how one worktree is made, not that limit. So Got6 makes the worktrees itself (it already does when a setup command is set, and for extras) and the agent stays put. Claude's own isolation checks then do not apply (it did not start in a repo); Got6's guard is the only one, as it already is for extra repos.

For Claude the operation is a second tool on Got6's existing MCP server (`got6`, next to `approve`), pre-allowed for the run. An agent kind without the guard or the tool falls back to today's behaviour: a worktree in every attached repo at start.

## What happens to today's features

- **Extra repos:** become the normal case; the separate code path goes.
- **Start in main checkout:** goes. Starting in the space folder with worktrees on demand is the only mode (for kinds with the guard).
- **Setup command:** moves from the space to the repo record. Files to copy: unchanged (per repo `.worktreeinclude`), edited from the repo, not the space.
- **Permission mode, integration limits:** stay per space; they are about how agents behave there.
- **People:** a person's limits list spaces, and per repo read or edit. The worktree operation refuses a repo the person may only read; reading stays allowed. This fits better than today's one-repo check.
- **Extension actions** (such as a PR Review or Fix): the prepared PR folder (already a worktree on the PR branch) is attached as a **checkout**: a second attachment kind the agent edits directly. Got6 makes no worktree in it and never cleans it up (the extension owns it). The grant rules stay.
- **PR links:** looked up per (worktree, branch), so an agent shows one PR chip per repo it touched.
- **Space folder edits by several agents:** not isolated. Fine for notes; code belongs in repos.

## What changes in Got6

- **Storage.** `spaces.json` entries get `folder` and `repos: [{ id, kind: "repo" | "checkout" }]`; `setup`, `repos` (paths) and `main` are read for migration only. New `repos.json`. `engine-spaces.json` (id, label) is unchanged. Worktree records become `worktrees: [{ repo, folder, branch, base, keepBranch? }]`; old records (`repo`, `branch`, `extras`, `deferred`) are read into that shape.
- **Start flow.** `startRoutes.ts` loses the three branches (worktree at start, Got6-made worktree for setup, deferred). One path: check name, create tab in the space folder, pass dir args, limits and model, start. No git work at start.
- **Worktree operation.** New `POST /api/agents/:paneId/worktrees { repo, type, name }`, from the hook token or the MCP tool. One in flight per agent and repo; returns the existing folder when already made. Reuses `worktreeFiles.ts`, `extraWorktrees.ts` (made per repo, not as a batch), `worktreeSetupRun.ts` and the setup gate.
- **Guard.** `deferredWorktree.ts` already checks N checkouts; its record lookup changes from "one deferred repo plus addDirs" to "all attached repos, with the worktrees made so far". `writeGuard.ts` is unchanged.
- **Cleanup.** `worktreeCleanup.ts` loops over the record's worktrees; the "never anyway for extras" rule goes.
- **UI.** New space: name, emoji, optional topic; repos optional (attach now or later). About panel: a Repos list with attach (GitHub `org/repo` or local folder), detach, and per-repo settings. Agent details: one line per worktree. First-run setup: "Your first space" becomes the same dialog.

## Operations (for a later manager agent)

Every change is one small route, under the shared guard and a fresh snapshot, with plain error codes, logged in activity:
`createSpace`, `renameSpace`, `attachRepo` (clone or local), `detachRepo`, `setRepoSettings`, `startAgent`, `endAgent`, `makeWorktree`.
Each checks who asks: the owner (session key), or an agent (hook token + pane id) with an explicit grant per operation and space. Attach of the same repo twice is a no-op. Destructive steps (detach with live worktrees, remove anyway, delete a space) stay owner-only with a confirm. The manager agent itself is not designed here.

## Links and topic keep themselves up to date (owner, 2026-12-01)

- **Where links come from.** Only stored, final agent replies; never prompts, notes or the lead desk chat. A link counts only with a "made" verb on its line (opened, created, pushed, committed, posted, sent, drafted, filed, raised, updated, merged, wrote, published), never in code, quotes or tables, or after "see / per / from / as in". The PR the agent's own chip shows counts without a verb. Known shapes only: PRs, commits (only when no PR for that repo is in Links), GitHub / Jira / Linear issues, Slack messages, Google / Confluence / Claude docs. Pure logic: `src/shared/replyLinks.ts`, `src/shared/linkKinds.ts`.
- **Storing.** Auto links sit next to the owner's 12 as `{label, url, auto: {paneId, agentName, messageId, at}}`: at most 8 shown, 3 per reply; overflow and merged or closed PRs older than 7 days fold into "More" (30 kept, 30 days). Deduped by a normalised key. One quiet note per reply ("Added PR #83 · widgets to Links"). `src/server/spaces/spaceAutoLinks.ts`, through the spaces store's serial write.
- **Owner wins.** A removed link (auto or the owner's) is tombstoned (200 kept) and never comes back. Editing an auto link's label makes it the owner's. The owner's save sends the auto ids it showed and kept; auto links it never saw stay.
- **Topic.** Got6 writes PR states into the topic from a fixed template (at most 3 PRs, e.g. "PR #83 · widgets: open, approved, checks pass"), using bounded `gh pr view <url> --json state,reviewDecision,mergeStateStatus,statusCheckRollup` (no shell; a PR at most every 2 minutes, 3 at once, a space at most every 5 minutes). No Jira or Linear state. Every topic change, owner or auto, keeps the version it replaces (last 10, who and when); About shows "Updated automatically <time>" and "Restore previous". Got6 writes only when its text changes, so a restored topic stays until the PR state moves. New agents' first prompt gets the owner's newest topic, never the status text.

## Decisions file (owner, 2026-12-01)

- **Where:** `DECISIONS.md` in a plain space folder. A space with no plain folder (a repo home, or none) uses `decisions/<space id>.md` in the data folder.
- **Line:** `- 2026-12-01 14:05 · <question> → <answer> · <reason> · <who> · <link>`. Newlines become spaces, each field is capped, a line is at most 400 characters.
- **Writers:** Got6 only appends, one write at a time; the owner may edit by hand. Every answered Decision card about the space (lead's or agent's; who `owner`, link `card <id>`; dismissed and withdrawn are not recorded), and `record_decision { space, question, answer, reason? }` for decisions made in chat: the lead for any space (who `lead`), an agent for its own space only (who its name, at most 10 an hour). No automatic detection in chats. Pre-allowed for Claude runs.
- **Readers:** an agent's first prompt gets the last 20 entries (about 4 KB) and where the full list is. Handover: see long-running-agents.md.

## Agent-neutral boundaries

Core: space folder, `SPACE.md`, repo records, attachments, the worktree operation, guard decisions, cleanup, PR lookup. Claude adapter only: `--add-dir`, the MCP tool name and its pre-allow, `.claude/worktrees/<name>` and `worktree-<name>`, `.worktreeinclude`, hook wiring in `src/hook/*`, and loading each repo's `CLAUDE.md` from added dirs (`CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1`, checked below).

## Migration

Per space, keeping its id, chat, agents and history:
- Home is a repo: make the space folder, write `SPACE.md` from topic and links, attach the home repo and every extra repo, move the setup command to the home repo's record.
- Home is an empty Got6 project (`projects/<slug>`): attached as a repo like any other (it is one).
- No home: space folder, no repos.
- Home outside `~/Got6`: attached as a local clone.
- Live agents keep their folder and record; only new agents start in the space folder. Old records keep working through the read-time conversion.

Per space, from a dry-run list: Got6 lists per space what would happen, the owner picks which spaces to move, then it applies to those only. Never all at once on update. Old fields stay in `spaces.json` for one release, so going back is a revert.

## Rollout, small reversible steps

Before step 1: tag `main` (`pre-spaces-as-folders`).

1. **Plain-folder spaces, no repos.** Behind "Spaces as folders (beta)", off by default: a new space without a repo is `~/Got6/spaces/<slug>/` with `SPACE.md`, no `git init`; agents start there. Repo spaces unchanged. Off: today's flow.
2. **Attach repos, read-only.** Repo records and attach / detach in About; agents get `--add-dir` per repo and the guard denies every write in them.
3. **Worktree on first edit, N repos.** The operation, the MCP tool, per-repo setup, per-worktree cleanup and PR chips.
4. **New space and first-run setup** use folder spaces when the beta is on.
5. **Migration** with dry run, per space.
6. **Remove the old paths** (extras, start in main, worktree at start) once migrated spaces have run for a while. One revert each.

## Risks

- **Repo config does not follow.** With the space folder as working folder, a repo's `.claude/settings.json`, hooks, skills and `.mcp.json` do not load. Accepted by the owner. Its `CLAUDE.md` loads with the env switch.
- **Guard only.** Writes into a main checkout by `cp` or a shell redirect are not caught (same limit as Claude's own checks). The guard is a rail, not a sandbox.
- **Branch clashes.** Two spaces sharing a clone may want the same branch name. Solved by `-2`, `-3` per repo (see "Branch names").
- **Long setup in a tool call.** A 10-minute setup command blocks the agent's turn; the call needs the same 11-minute timeout as the worktree hook.
- **Agents forget the call.** They will hit the guard first; the deny text must be short and exact.

## Decisions (owner, 2026-11-27)

1. **Branch names.** Not `worktree-<agent>` or `got6/<space>/<agent>`. Use `<type>/<short-name>`, e.g. `feat/news-feed-panel`, `fix/login-timeout`, `chore/...`, `docs/...`. When the task has a ticket key, it goes in front of the name: `feat/ABC-123-news-feed`. The agent proposes type and short name in the worktree call. Got6 checks: type from a small list (`feat`, `fix`, `hotfix`, `chore`, `docs`, `refactor`, `test`), name lowercase `a-z0-9` and dashes (a ticket key may keep its capitals), whole branch at most 50 characters. On a clash in that repo it adds `-2`, `-3`. No space name or "got6" in the branch.
2. **Local clones** outside `~/Got6` can be attached after a confirm.
3. **Repo-level Claude setup** (settings, hooks, skills, `.mcp.json`) does not load when the agent starts in the space folder. Accepted. Each repo's `CLAUDE.md` loads via `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1`. Checked in the docs (memory and env-vars pages): the variable exists; set to `1`, it loads `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md` and `.claude/rules/*.md` from `--add-dir` folders, except rules with a `paths` field. A repo's `AGENTS.md` does not load that way.
4. **`SPACE.md`:** only the owner edits it. Agents may suggest changes (in chat); the guard denies their writes to it.
5. **Migration:** per space, from a dry-run list.
