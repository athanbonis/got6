# Got6

[![npm](https://img.shields.io/npm/v/@got6/cli)](https://www.npmjs.com/package/@got6/cli)

*I've got your six.*

Got6 is a chat-style desk for managing coding agents. It runs them itself. Website: [got6.dev](https://got6.dev).

![Lead: your chat with the lead agent, a card waiting in the deck above the message box, and your projects and scheduled jobs on the right](docs/screenshots/lead-dark.png)

## The idea

Running several coding agents means watching several terminals. Got6 lets you work like a team lead instead: hand out work, get a short reply, answer a question, move on.

You talk to one lead agent. It sets up spaces (one per project), starts agents in them, and reports back in short messages. Anything that needs you shows as a card. Agents never approve anything themselves.

Got6 is early and changing fast. Expect rough edges.

Desktop app coming soon.

## What you need

- Windows 11, Linux (tested on Omarchy) or macOS (beta).
- Node 22 or later (and pnpm, to run from source)
- git and the GitHub CLI (`gh`): needed for repo spaces only. A plain space works without them. `gh` also adds PR and CI status, the PR checks and bug reports.
- One coding agent that works: Claude Code (`claude`), Codex (`codex`) or, in beta, Antigravity (`agy`) or Grok (`grok`), signed in with your own account. OpenRouter and your own API (beta) run the Claude Code program with your key. Setup can install some of them. The lead runs on Claude Code, one of those keys or, in beta, Codex, which as the lead asks you before most commands and can't edit files yet. See [docs/engines.md](docs/engines.md).

## Getting started

    npm i -g @got6/cli

Or from source:

    git clone https://github.com/athanbonis/got6
    cd got6
    git checkout $(git describe --tags --abbrev=0)
    pnpm install
    pnpm build
    npm link --force

Then, from anywhere:

    got6

Got6 starts on `127.0.0.1` and opens your browser with a sign-in link. The link works once, within a minute. `got6 --no-open` prints it instead. If you skip `npm link`, use `node dist/server/main.js`.

The first time, a short setup opens on the Lead page. It asks which agents you use (one that works is enough), says what each still needs, checks git and `gh`, lists the projects you already worked in so you can make them spaces in one go, and lets you set your name and look. It is one page, and "Not now" closes it with the defaults; it is also under the profile menu, "Setup...".

Other commands: `got6 open` (a fresh sign-in link for the running app), `got6 status` (`--json` for scripts and agents), `got6 setup`, `got6 uninstall`, `got6 update`, `got6 service on|off|status` (Linux with systemd: start Got6 on login as a user service).

For a window of its own, use the browser's install icon in the address bar. After a restart it asks you to sign in again: run `got6 open` and reload.

Data lives in `~/.got6` (`GOT6_HOME` picks another folder). Projects live in `~/Got6` (`GOT6_WORKSPACE` picks another).

## Updates

Installed with npm: Got6 checks npm for a newer version and updates from the app, like a source install: it waits until no agent is working, runs `npm i -g @got6/cli@latest` and restarts. Auto update in Settings does it without asking. By hand, with Got6 stopped: `got6 update`, or `npm i -g @got6/cli@latest`.

It only updates a Got6 in npm's own global folder. One installed through nvm, Volta or pnpm, or a global folder you can't write to without `sudo`, is left alone; update it the way you installed it. If the update fails, you stay on the old version.

From source, there are two channels. Pick one in Settings.

- **stable** (the default): the newest `vX.Y.Z` release tag.
- **latest**: the tip of `main`.

Source updates use plain git and your own git sign-in. Nothing goes through another server.

- **Check for updates** (in What's new and in Settings) fetches the tags and tells you if there is something newer.
- When one is found, update from the app: Got6 waits until no agent is working, holds new messages, pulls, installs, builds and restarts. If it fails, you stay on the old version. Turn on auto update in Settings to do this without asking.
- By hand, with Got6 stopped: `got6 update`. Stable checks out the newest release tag (detached); latest pulls `main`. It refuses if the checkout has local changes or Got6 is running.
- Started with plain `got6`, a small supervisor restarts the server after an update.

## What you can do

- **Lead**: chat with one agent that manages the rest. It creates and renames spaces, attaches repos, starts and ends agents (up to 6 at once), and wakes when they reply. Changes it makes are logged with an undo hint.
- **Decisions**: questions and permission asks show as a deck of cards over the message box. Pick an option, or Allow / Deny. Your answer goes straight to the agent that asked.
- **Spaces**: one per project, each with its agents. Every agent gets its own git worktree and branch. Use `@name` to send work (not needed with one agent).
- **Panels**: a drawer with changes, decisions and extension panels. A red dot shows only when one needs you.
- **Settings**: theme, autocomplete, lead notes, update channel and tokens used today.
- **Extras**: usage and context meters, notifications, `!command` to run one terminal command, and design previews that open safely offline.
- **Extensions (beta)**: optional panels and actions, such as a morning brief and code health. See the [FAQ](docs/faq.md#what-are-extensions-beta).

The full list is in [CHANGELOG.md](CHANGELOG.md).

## Screenshots

A project (a space): its agents' messages, and a card when one needs you. On desktop your projects sit in a sidebar next to the Lead chat.

![A space: the agents' messages, with two permission cards waiting for Allow or Deny](docs/screenshots/space-dark.png)

Lead character modes (Settings, Lead): they change only how the lead sounds. A new install starts with Straight shooter.

![Settings, Lead: the character mode picker with Wingman selected](docs/screenshots/character-light.png)

Themes (Settings, Appearance): built-in, a gallery, and your own.

![Settings, Appearance: the built-in and gallery themes](docs/screenshots/themes-dark.png)

Voice input (Settings): off by default, runs on this computer.

![Settings, Voice: talk mode and voice input, both off by default](docs/screenshots/settings-light.png)

Setup: your agents and your projects, on one page.

![Setup on one page](docs/screenshots/welcome-light.png)

All shots, in light and dark, are in [docs/screenshots](docs/screenshots).

## How agents run

Each agent is the official `claude` binary in print mode, started by Got6 in the space's folder with your own login. Its messages, replies, usage and permission asks go through Got6. When Got6 exits, its agents stop; their sessions stay, and the next message resumes each one. See [docs/engines.md](docs/engines.md).

A new space takes a name and an optional GitHub repo. With a repo, Got6 clones it into `~/Got6/<org>/<repo>`; without one it makes a plain folder with a `SPACE.md` for notes. Each new agent gets its own worktree and branch (`worktree-<name>`), removed on end when nothing would be lost.

One repo, one clone: a repo already in `~/Got6` is shared. A second space that adds it gets a worktree from the same clone in seconds, and one fetch updates every space that uses it. In a shared repo each space has its own branch prefix, so spaces never collide on branch names. Clones made before this (one per space) show a banner with a merge button; the old copies are kept on disk, never deleted, with a reminder after 7 days.

Got6 never pushes, merges, copies `.env` files or installs dependencies in your projects.

## What it changes on your machine

Nothing in your Claude Code settings. An agent that starts in a main checkout gets two hooks for its own run only (passed with `--settings`): one holds writes until it enters its worktree, one sets that worktree up.

Older versions added hooks to `~/.claude/settings.json`. `got6 setup` lists any that are left and removes them when you say yes; the Setup page does the same.

To undo everything:

1. `got6 uninstall` removes any old entries from your Claude Code settings.
2. Delete the data folder (`~/.got6`; `got6 status` shows which).
3. Remove the `got6` command: `npm uninstall -g @got6/cli` if you installed with npm, or `npm unlink -g got6` from a source checkout.

## Known limits

- Antigravity (beta, untested with the real CLI): no Allow / Deny cards, no model choice or plan usage.
- Codex (fully supported, tried with 0.179.0): reports no cost, only tokens and your plan's usage bars; as the lead it is held (asks before most commands, no file edits).
- No terminal view: you can't watch or take over an agent live. Interactive commands such as `/login` don't work.
- One person, one machine: no accounts, nothing synced.
- The browser shares the session cookie with every other port on 127.0.0.1.

## Security model

- The server listens on `127.0.0.1` only and refuses any other Host header.
- The browser needs the session key from the start URL (then kept in an HttpOnly cookie); a new key is made on every start.
- Browser requests must come from the app's own page (same origin plus a custom header).
- Hooks and permission asks use separate random tokens, kept in private files.
- Got6 never stores or passes on your Claude login. Only the plan usage check reads it.
- Plan usage: every 5 minutes the server reads Claude Code's saved login (`~/.claude/.credentials.json`) read-only and asks `api.anthropic.com` for your 5-hour and weekly usage. The token is used for that one request: never stored, logged or sent to the browser. This endpoint is not documented by Anthropic and may change.

More in [docs/security.md](docs/security.md).

## More help

Short answers to common questions are in [docs/faq.md](docs/faq.md). The app shows the same page under the profile menu, "How Got6 works".

How the code fits together (modules, processes, state, trust boundaries): [docs/architecture.md](docs/architecture.md).

## Licence

Apache License 2.0, see [LICENSE](LICENSE). Originally developed at Signal Ocean.

To work on Got6, see `CONTRIBUTING.md`.
