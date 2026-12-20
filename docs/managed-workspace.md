# Managed workspace (design note)

Status: clone on demand, empty projects and a worktree per agent are built (see "What is built"). The rest is a proposal.

## What is built

There is no folder picking in the app. Got6 owns `~/Got6` (`GOT6_WORKSPACE` overrides it).

- **New space:** a name, an optional emoji and an optional GitHub repo. With a repo, `POST /api/repos/clone` clones `https://github.com/<org>/<repo>.git` into `~/Got6/<org>/<repo>`; an existing clone of the same repo is reused, a folder holding anything else is refused. Without a repo, `POST /api/spaces` with no folder makes a plain folder `~/Got6/spaces/<slug>` with `SPACE.md` (a new folder every time: `-2`, `-3` when taken); see `docs/design/spaces-as-folders.md`. Older empty projects in `~/Got6/projects` keep working. A plain space's Repos list also has **New repo**: `git init` and an empty first commit in a new folder `~/Got6/repos/<slug>`, attached like any repo (the space stays a plain folder). It needs git: without it, it says so and nothing else changes. A folder that is already there is never written to; if it holds a repo, Got6 offers to attach it instead. The lead's `attach_repo` does the same with `new: true`. A repo space's Extra repos has the same New repo; the new folder is added to its list.
- **New agent:** no folder choice. A space is "managed" when its home is inside `~/Got6`; every new agent there gets its own worktree and branch (`worktree-<name>`) with the usual cleanup record.
- **Older spaces:** a space whose home is outside `~/Got6` starts new agents in its home, with "Own worktree" as an option. A space with no home starts them where its agents already work; with no agents at all it can't start one.
- `POST /api/spaces` only takes a folder inside `~/Got6` (a clone); links and junctions are followed.
- **Repo trust.** A space made from a clone, or given a GitHub repo in Extra repos or attached repos, starts with "Trust this repo's agent settings" off: its Claude agents run with `--setting-sources user`, so the repo's own hooks, env and `.mcp.json` don't load; Got6's MCP config (`--mcp-config`), its `--settings` hooks, the user's own settings and MCP servers, and their claude.ai connectors still do. No `--strict-mcp-config`: it also drops claude.ai connectors. Checked against claude 2.1.346: a repo `.mcp.json` server is gone and a user-scope one stays. Only the owner's page turns it on (the lead is refused). Other spaces are trusted when unset. The lead clones only after the owner picks a `clone` option on a Decision card.
- **New worktree setup (opt-in, per space, Settings tab only).** Both off until set.
  - *Files to copy:* Got6 suggests git-ignored dotfiles at the home's top and `.env*` one level under `apps/`, `packages/`, `services/`; the owner ticks them. Each must be an ignored regular file inside the home (no links out, max 1 MB, max 20). Ticked files become lines in a `# got6: start` / `# got6: end` block of the home's `.worktreeinclude`; the owner's own lines stay as they are. A file Got6 creates is added to `.git/info/exclude`. Claude copies the matches when it makes the worktree.
  - *Setup command:* one line (max 500 chars), run once with the user's shell in each new worktree, 10 min limit. The chat shows "Setting up worktree…" and then the result (last output lines, Got6's secrets hidden). Messages to the agent are refused until it ends; a failure still leaves the agent working.
  - *Who makes the worktree:* Claude, with `--worktree <name>`. Got6's engine starts `claude -p` before any turn, when the worktree may not exist yet; so when a setup command is set, Got6 makes it itself (`git worktree add --no-track -b worktree-<name> <top>/.claude/worktrees/<name>` from `origin/HEAD`, else `HEAD`), copies the `.worktreeinclude` matches (never overwriting) and starts Claude in it. Same branch and folder, so cleanup is unchanged; copied files are ignored files, so `git worktree remove` takes them with the folder.
- **Extra repos (per space, Settings tab only).** Up to 5 other repos (absolute path, exists, a git repo, not the space's own repo, each once). A GitHub `org/repo` or URL is cloned into the managed folder on save (same cloner as the clone route, before the shared guard is taken, so other requests are not held up) and its folder stored; without a managed folder it is refused. An agent that starts in its own worktree also gets one in each, made by Got6 the same way (same branch, `<repo top>/.claude/worktrees/<name>`, that repo's own `.worktreeinclude` copied; the setup command runs only in the main one). Claude gets `--add-dir <folder>` per extra worktree at start and again on each resume and its first message lists them. If the branch already exists in an extra repo it is reused (never deleted later); if it is checked out in another worktree, or anything else fails, that repo is skipped with a note and the agent still starts. When the agent ends, each extra worktree follows the same cleanup rules, but "remove anyway" never covers them. Worktree isolation only blocks git in the space's own main checkout, so git in the extra worktrees works. An agent or the lead can also ask for one: `attach_repo` puts an "Add org/repo to X's Extra repos" card on Decisions; on Add, Got6 clones it in the background, adds it, untrusts the space and notes the result in the space.

## The idea

With a managed workspace, Got6 owns one folder and does the git work for you.

- **One folder.** Default `~/Got6` (open question), changeable in settings. Inside: `repos/<org>/<repo>` for clones and `worktrees/<repo>/<agent>` for agents.
- **Clone on demand.** A space names the repos it needs, as a GitHub URL or `org/repo`. Got6 clones a repo the first time a space needs it and fetches it after that. It uses your own git and `gh` login; Got6 stores no tokens.
- **A worktree per agent.** Every new agent gets its own worktree and branch (`got6/<space>/<agent>`), made from the repo's default branch. No more "Own worktree" checkbox for managed spaces.
- **Cleanup as today.** When an agent ends, its worktree goes only if it has no uncommitted changes and no unpushed commits; otherwise Got6 asks, and "remove anyway" never covers a worktree in use. The branch always stays.
- **No escape hatch in the dialogs.** Spaces that already live in your own folders keep working; new ones are Got6's.

## What breaks

- **Local `.env` and secrets.** A fresh clone or worktree has none. Option: a per-repo list of files Got6 copies from a folder you choose (never from git, never uploaded). Copying secrets around is a risk; keep it opt-in.
- **Installed dependencies.** Each worktree needs its own `node_modules`, venv and so on. First start is slow. Option: a per-repo setup command run once per worktree, shown in the channel.
- **Disk use.** One clone per repo plus one worktree per agent. pnpm and git share most of it, but large repos add up. Show the size in Manage and clean up ended agents.
- **Existing personal setups.** Your own checkouts, IDE settings, local branches and stashes are not in Got6's folder. They stay where they are; spaces already pointing at them keep working.
- **Other git hosts.** Clone by URL works anywhere, but PRs and cloud sessions need GitHub.

## GitHub as the shared record

Branches and PRs are the part others can already see. If every agent works on a pushed branch, then:

- **A colleague** can check out the branch, read the PR and its review comments, and carry on.
- **A Claude Code cloud session** can join: it clones from GitHub at a branch, pushes back to a branch and can open a PR. A local terminal can pull a cloud session in with `claude --teleport`, which needs the branch pushed. See [Claude Code in the cloud](https://code.claude.com/docs/en/claude-code-on-the-web).

For that, Got6 would need to push agent branches (today it never pushes; this needs the owner's yes, see below) and show each agent's branch and PR in the space.

## What would sync, what stays local

Sync (later, only for shared spaces):
- The space: name, topic, links, the repos it uses.
- Messages in the channel, so a colleague sees the same conversation.
- Agent list: name, branch, PR link, status.

Stays local:
- Agent processes and anything sent to them.
- Clones, worktrees, `.env` files and installed dependencies.
- Settings, profile, the session key and hook token.
- Usage and limits.

Where synced messages would live (a small service, a GitHub issue or PR thread, or a shared folder) is open.

## Open questions for the owner

1. Where should the managed folder live by default, and is one folder per machine enough?
2. May Got6 push agent branches? Today the rule is "never push". Sharing needs at least that.
3. ~~Copy `.env` files into worktrees?~~ Opt-in per space, see above.
4. ~~Setup command?~~ Opt-in per space, see above.
5. Branch naming: `got6/<space>/<agent>` or the current `worktree-<agent>`?
6. Where should shared messages live, and who may read a shared space?
7. Clone over HTTPS with `gh` auth, or SSH?
