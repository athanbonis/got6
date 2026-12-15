# How Got6 works

Short answers to common questions. The app shows this same page under the profile menu, "How Got6 works".

## What Got6 is

### What is Got6?

A chat-style desk for coding agents. You manage them the way a lead manages a small team: hand out work, get a short reply back, answer a question, move on. No terminals to watch.

### What is Lead home?

The first page. The lead is one agent that talks to the other agents for you, so you talk to one voice. Tell it what you want; it sets up spaces, hands out tasks and reports back in short messages. It shows each space as one line: Permission, Decision, Working or Idle. A space counts as Working while any of its agents' background helpers still run. The lead wakes when an agent it tasked replies, and on an agent's first reply after you answered one of its decision cards.

The lead also keeps short style notes (Settings, Lead) from your corrections, such as tone and length. They are read at session start together with the mode, change style only, and you can edit or reset them.

### What are decisions?

Choices that need you, shown as a deck of cards, one at a time. Pick an option or type an answer; the agent that raised it gets your answer. Permission asks are the same kind of card, with Allow or Deny. Agents can't approve anything themselves.

### What is the panel drawer?

A drawer on the right that opens beside the current view, one tab per panel (such as changes, decisions and search). Chat for a space can open there too.

### Can I preview a design page?

Yes. When a reply links an HTML file in a space folder or an agent's folder, it opens as a preview. The page can load files from its own folder and below, never from parent folders and never dotfiles such as `.env`. The page runs in a sandbox with no access to Got6 and no network, so it works offline.

### What was removed?

The Board, chat popups, the bell and New job. Lead home and the decisions deck replace them.

### Who is in charge?

You are. Agents do the work; you decide what they work on, answer their questions, allow or deny what they ask to run, and review and merge their work. Got6 never merges anything.

### Where do agents work?

Each agent gets its own git worktree and branch (`worktree-<name>`), so agents don't step on each other or on your own checkout.

### Does anything leave my machine?

Got6 has no server of its own, no accounts and no telemetry. Agents talk to their own provider, as they would in a terminal. Got6 itself only reaches out for: your plan usage (Anthropic, with Claude Code's saved login), GitHub through your own `git` and `gh` (clones, PR status), and `got6 update`.

### Is it tied to one agent?

The core is agent-neutral: spaces, chat, worktrees, permissions and people know nothing about a specific product. Everything specific to one product sits in its adapter. It runs Claude Code, and Google Antigravity CLI (`agy`) as a beta: built from its docs, untested with the real CLI. An Antigravity agent gets no Allow / Deny cards: the space's permission mode decides what it may do, and anything that would need your approval is refused and shows as "Blocked, needs you". OpenAI Codex is a beta too, built from its docs and source and untested with the real CLI: it runs `codex app-server`, and its approvals show as Allow / Deny cards.

## How it works behind the scenes

### How does Got6 run an agent?

One `claude` process per agent, owned by Got6: `claude -p` with stream-json in and out. Each message is one line in; status, replies, tool calls and cost come back as structured events. No terminal, no typing into windows. At most 6 agents run at once.

### What happens when Got6 restarts?

Agent processes stop with Got6. Sessions and chat stay: after the next start the agents are listed again, and your next message resumes each one with `claude --resume <session id>`.

### What is a space?

A channel for one project: a folder, usually a git repo. A new space takes a name, an optional emoji and an optional GitHub repo. With a repo, Got6 clones it with your own git sign-in into `~/Got6/<org>/<repo>` (or reuses that clone); without one, it makes an empty git project under `~/Got6/projects`.

### What happens to an agent's worktree when it ends?

It is removed only when nothing would be lost: no uncommitted changes and no commits that aren't on a remote. Otherwise Got6 asks first. The branch is deleted only if git says it is fully merged; otherwise it stays.

### Can an agent work across several repos?

Yes. In a space's Settings tab you can add up to 5 extra repos. An agent that starts in its own worktree gets one in each extra repo too, on the same branch, and Claude is given access to those folders.

### Can an agent start in the main checkout?

Yes, with the space's "Start in main checkout" setting. The agent starts in the repo itself and makes its own worktree before its first edit. Until then, Got6 denies edits and shell commands that would write there. The hooks for this are passed per run with `--settings`.

### Can a new worktree get my `.env` or run a setup command?

Both are opt-in per space, in the Settings tab. You tick git-ignored files to copy (such as `.env`) and can set one setup command (like `pnpm install`) that runs once in each new worktree.

### What are the permission modes?

Per space, in the Settings tab: Auto (the default, Claude decides what is safe), Ask (anything not already allowed is asked) and Edits (file edits run, the rest is asked). Your own Claude Code permission rules still apply. Got6 never uses `--dangerously-skip-permissions`.

### What are the Allow and Deny cards?

When an agent needs permission, Claude asks Got6 through a small local tool, and the agent's channel shows a card with the tool and what it wants to do. Allow or Deny answers it once. No answer within 10 minutes counts as Deny, and so does ending the agent or quitting Got6.

### How does Got6 keep token use down?

Defaults, not settings. Sub-agents use Sonnet, or Haiku for simple work, and at most 3 run at once. Agents hand over to a fresh session at about 200k tokens of context. The prompt cache lasts 1 hour for the conversation and 5 minutes for sub-agents.

### Why are replies so short?

Each message from Got6 asks the agent to reply like a teammate on Slack: a few plain sentences, links to what it made, what it assumed and what it needs, eight short lines at most. Each reply has "What it did" to see every step behind it.

### What do the usage and context meters show?

The context meter shows how full an agent's context window is. The usage meters show your plan's 5-hour and weekly limits, read every 5 minutes with Claude Code's own saved login. That token is used for that one request only and never stored or sent to the browser. On macOS (login in the Keychain) this is skipped.

### What are extensions (beta)?

Folders with an `extension.json` that add panels and actions to Today. Turn on Extensions (beta) in the profile menu, then add a folder; Got6 shows everything it runs before you say yes. An action prepares a folder and a prompt (or names a skill); Got6 checks the folder (inside `~/Got6` or a folder you allowed in the extension's settings, a git checkout, or a plain folder in the extension's own data folder), opens a space there, starts an agent and sends the prompt once.

### What are People?

Saved agents with a name, a role, a memory file and the spaces they may work in (read or edit). You invite one into a space with a task (`$invite @name task`); each job is a fresh session that starts with the newest part of the person's memory. At the end Got6 asks for a short handoff and adds it to the memory, which you can read and edit (profile menu, People). Budgets per job are not built yet.

### Where is my data?

In a folder in your home; `got6 status` shows which and `GOT6_HOME` picks another. It holds chat messages, spaces and agents, sessions, settings, the "What it did" logs (kept at least 30 days, and until the agent's branch is merged), pasted images (kept 30 days) and People's memory files and the lead's style notes (`style-notes.txt`). Projects live in `~/Got6`.

### How is the local server protected?

It listens on `127.0.0.1` only and refuses any other Host. Sign-in links work once and expire within a minute; the browser then keeps an HttpOnly cookie, and a new key is made on every start. Cloned repos are treated as untrusted: an agent in one ignores the repo's own Claude settings and MCP servers. Requests must come from the app's own page (same origin plus a custom header). The permission tool uses a separate random token per run.

### How do I update Got6?

Use **Check for updates** in What's new or Settings; when one is found, Got6 updates itself once no agent is working and restarts. Pick the channel in Settings: Stable (releases, the default) or Preview (preview builds of the next release on npm, `main` in a git checkout). By hand with npm: `npm i -g @got6/cli@preview`. By hand: stop Got6 and run `got6 update`. It refuses with local changes and says why.

## Safety and limits

### Is read-only a sandbox?

No. A read-only job can't use Claude's editing tools, but shell commands can still change files. Permission modes, read-only and tool limits are Claude's own permission rules, not a security boundary.

### What actually protects `main`?

Branch protection on GitHub. Got6 never pushes or merges, but an agent runs with your git and `gh` sign-in and can push if its permissions allow. Protect `main` so only reviewed PRs get in.

### What does Got6 never do?

- Push, merge or approve anything on its own.
- Read, store or pass on your Claude login, except the read-only plan usage request above.
- Add anything to your Claude Code settings file. `got6 setup` (or "Yes, remove" in Setup) only removes entries older versions added, after you confirm.
- Copy `.env` files or run setup commands unless you turned that on for the space.
- Delete a worktree with work in it without asking.

### Can a website or another app use Got6?

Not through the browser: requests need the session cookie, the app's own origin and a custom header. A local program that grabbed the cookie could replay it until the next start, so treat the start link like a password.

## Troubleshooting

### The page says "Not signed in".

The session key changes on every start. Run `got6 open` (or `got6` if it isn't running), then reload.

### How do I use Got6 over SSH, with no browser on that machine?

Got6 listens on 127.0.0.1 only, so forward its port: `ssh -L 4517:127.0.0.1:4517 you@host` (4517 is the default; use the port Got6 prints). Start it in that SSH session with `got6 --no-open`: it prints a one-time sign-in link, good for a minute. Open it in your local browser. After a restart, start it the same way. `got6 open` can't print a link: agents can run it too, so it never hands out a sign-in key.

### An agent won't start: "at most 6 agents at once".

Wait for one to finish or end one, then try again.

### An agent stopped on its own.

Its process ended; the channel shows a note. Send it a message and Got6 resumes its session in a new process. No other agent is affected.

### My message to a new agent was refused.

Its worktree setup command is still running. Messages to it are refused until the command ends; the chat shows the result.

### Got6 can't start `claude` on Windows.

`claude` must be on `PATH` as a real program (`claude.exe`). An npm `claude.cmd` shim can't start without a shell, and Got6 never uses one.

### Usage meters are empty.

Sign in to Claude Code in a terminal. On macOS the saved login is in the Keychain, which Got6 doesn't read.
