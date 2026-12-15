# Extensions (design)

Status: rollout steps 1 and 2 are built behind "Extensions (beta)" in the profile menu, off by default. The rest is a proposal.

As built: `extensions/extensions.json` in the data folder holds the setting, the linked folders and the owner's settings for each (kept there, not in the extension's data folder, so a command cannot change them; setup may only fill settings that are still empty); `extension-data/<name>/` is passed to commands as `GOT6_EXTENSION_DATA`. Manifests need `"api": 1`; a bare program must be listed in `needs.programs`. Remove never touches a linked folder. Panels, actions (with a skill instead of a prompt, and a plain working folder in the extension's data folder), setup and `folder` / `text` settings are built; slash commands and jobs are not.


The code-health extension (`extensions/code-health/`, Node only, read-only, see its README) shows, per branch in a git folder and its worktrees, file health before and after, hotspots, new import cycles, coverage from an existing report and a risk tier.

## Goal

Anything team-specific becomes an extension; Got6's core stays generic.

## The model

An **extension** is a folder with an `extension.json` and the programs it runs. It lives in the data folder (`extensions/<name>/`), with its own data folder (`extension-data/<name>/`) that survives updates.

```json
{ "name": "example", "version": "0.3.0", "description": "A panel and an action",
  "needs": { "programs": ["gh"], "skills": ["my-skill"] },
  "commands": { "prs": ["node", "bin/prs.mjs"], "prepare": ["node", "bin/prepare.mjs"] },
  "contributes": { "panels": [], "actions": [], "slash": [], "jobs": [], "settings": [] } }
```

- **Out of process only.** No extension code runs inside Got6's server or page. A command is an argument array, never a shell line: the first entry is a program on PATH (resolved to an absolute file), a file inside the extension folder, or `node` (Got6's own Node). Windows `.cmd` / `.bat` are refused; an npm shim is run through its script.
- **JSON in, JSON out.** Got6 writes one JSON object to stdin (`{ "api": 1, "settings": {...}, "input": {...} }`, plus `action` and `agent` for actions) and reads one from stdout. Caps: 30 s by default (up to 3 min where declared), 1 MB out, the extension folder as working folder. Errors: `{ "error": "sign_in" | "setup" | "failed", "message": "..." }`, one short line shown as is.
- **Agent-neutral.** Contributions say what to do, not which agent does it. Anything agent-specific sits under `agents.<kind>` and goes through that kind's adapter allow-list (today `claudeIntegrationArgs`). A kind without an entry gets the plain prompt and no extra flags.
- **Nothing ships with it.** No install scripts, no `npm install`: an extension carries what it runs, or uses programs already on PATH (`needs.programs`, checked and shown, not installed).

## Contribution points

**1. Today panels.** A command returns items in a fixed shape; Got6 renders them itself (no extension HTML). Polled at most every `refreshSeconds` (minimum 60).

```json
{ "id": "prs", "title": "PRs", "command": "prs", "refreshSeconds": 60 }
→ { "api": 1, "note": "These lists may be a few minutes old.",
    "groups": [{ "id": "mine", "title": "Mine", "empty": "No open PRs." }],
    "items": [{ "title": "api#412 Fix login", "link": "https://github.com/org/api/pull/412", "group": "mine",
      "chips": [{ "text": "CI failing", "tone": "bad" }], "lines": ["Failing: lint"],
      "actions": [{ "action": "fix", "input": { "pr": "api#412" } }] }] }
```

Links must be `https://`; chip tones are a fixed list (ok, warn, bad, info, muted); text is plain and capped (6 chips, 3 lines, 6 groups, 4 actions per item). Up to 50 items. An item action must name an action the manifest declares; its label defaults to the declared one; its input is a JSON object of at most 2 KB, passed back as is.

Optional fields for a richer panel (each checked and capped; a panel without them looks as before, see `src/shared/panelFields.ts`):

- **Group:** `emphasis` (`high` cards, `normal` rows, `low` folded), `count` (words after the number in the counts strip), `more` (items left out, shown as "+N more"), `fold` (folded when it has more items than this).
- **Item:** `ref` (short label, linked like the title), `links` (up to 3 `{ text, url }`), `tone` (the colour bar), `kind` (small label above the title), `age`, `quotes` (up to 3 `{ who, where, text }`), `open` (label of a filled button that opens the item's link, e.g. "Open incident"). Chips may have a `label` ("CI" in "CI failing"); item actions may be `primary` (drawn filled).
- **Panel:** `subtitle`, `strip` (`{ label, entries: [{ lead, text, flag }] }`, up to 8), `counts` (up to 4 `{ n, text, high, group }`), `actions` (up to 2 buttons in its head).

A panel may declare `"refresh": "Recompute"`: a button in its head that runs it again now (waits for the run; ignored within 10 s of the last one; never two runs at once).

Without `counts`, a panel with emphasis gets one count per group, worked out by Got6. "Start here" marks the first item of the high group.

Panels open in a drawer from the top bar's "Panels" button (shown only when Extensions are on and a panel exists), one tab per panel, beside the current view. The button has a dot per panel with something: red when its `high` counts are above zero (needs you), amber when only other counts are (a `low` group's count is not counted); a panel without counts or emphasis is amber when it lists anything. Each tab shows the same number. See `web/src/panelsDrawer.ts`.

A panel can read the result of one of its own actions: `"reads": "brief"`. Its command then also gets `{ "reply": { "text", "at" } }` on stdin: the last full reply (not an interim one) of the agent that action last started, read from Got6's message store. Which agent that is stays in Got6's `extensions.json`, not the extension's data folder, so a command cannot point a panel at another agent. A new reply runs the panel again at once, and the panel offers "Open chat". The confirm screen says the panel reads it.

**2. Actions.** "Prepare a folder, then start an agent there with this prompt and these limits." Clicking runs the declared command; Got6 checks what it prepared, issues an integration grant, and the page opens or reuses the space, starts the agent and sends the prompt once (each through the normal routes, under the shared guard).

```json
{ "id": "fix", "label": "Fix", "command": "prepare", "timeoutSeconds": 180 }
stdin → { "api": 1, "settings": { "clones-root": "C:/src" }, "action": "fix", "agent": "claude", "input": { "pr": "api#412" } }
stdout → { "api": 1, "folder": "C:/src/api/.worktrees/pr-412-fix", "space": "api PR 412", "prompt": "Fix the failing checks on ...",
    "origin": "org/api", "notes": ["Reused an existing worktree."],
    "agents": { "claude": { "args": ["--setting-sources", "user", "--disallowedTools", "Bash(git push:*)"] } } }
```

Got6 checks the folder: real path, inside `~/Got6` or a `folder` setting the owner set, the top of a git checkout, and a GitHub clone of `origin` when given. Only `agents.<kind>` for the kind being started is used; its args go through that adapter's allow-list and the action is refused if they are not all allowed (only options that tighten a session: for Claude `--disallowedTools`, `--permission-mode plan|default`, `--setting-sources user`; Codex takes none yet). The options applied are shown in the result, and the confirm screen lists what each kind may take. Prompt capped at 16 KB; the space name must be a valid space name. A new space can only be made from the returned folder, via a grant that lasts 10 minutes, is used up by the start, works only in the space whose home is its folder, and is dropped when the extension is turned off or changed; the space name never picks an existing space (a clash gets "-2"); the args stay on the space as its limits (shown as "<extension> <action>", cleared on the space's Settings tab). At most 4 actions of one extension prepare at once; turning it off or removing it stops them.

An action can name a skill instead of a prompt, and can work in a plain folder of its own:

```json
stdout → { "api": 1, "folder": "<GOT6_EXTENSION_DATA>/work", "space": "my space", "skill": "my-skill",
    "skillMissing": "The my-skill skill is not installed. Install it from ..." }
```

- **Skill.** Got6 asks the adapter of the kind being started for the skill's own command, read-only (Claude: `/<plugin>:<skill>` or `/<skill>`; Codex: `/<skill>`). Found: that command is the prompt, typed alone (nothing added) and sent once; the page starts that same kind, even in a space of another kind. Not found, or a kind with no skills: the action fails with `setup` and the `skillMissing` line (or "The <skill> skill is not installed for <kind>."), and nothing is granted or started. There is no fallback to a prompt; `prompt` may be left out.
- **Own folder.** A folder inside the extension's own data folder (`GOT6_EXTENSION_DATA`) needs no folder setting and no git checkout, for answers without `origin`. The extension makes it itself.

**3. Slash commands.** Expand to a prompt in the message box; the owner reads it and sends it through the normal send path. Nothing is typed into an agent by the extension.

```json
{ "name": "team:handover", "hint": "[ticket]", "prompt": "Write a handover for {args}: what changed, what is open." }
```

Core commands (`/new`, `/end`, `/standup`, ...) always win. Extension names carry the extension's prefix; a clash with an agent's own command is shown in the menu, and the extension one wins only when picked there.

**4. Scheduled jobs (not built).** At a time on chosen days: run one of the extension's actions, show its agent's first full reply, close it when done (the old built-in brief's rules: kept if you talk to it, left open if stalled after 15 min).

```json
{ "id": "brief", "action": "brief", "time": "08:30", "days": [1,2,3,4,5] }
```

`time` and `days` are defaults the owner can change. A skill follows the action rules above: no prompt fallback. Off until the owner turns it on (see open questions).

**5. Settings.** Declared by the extension, edited on the Extensions page, stored in Got6's `extensions.json` (not the extension's data folder), sent to each command on stdin. `folder` settings must be full paths and are also the roots an action's folder may be in.

```json
{ "id": "clones-root", "label": "Folder the tool clones into", "type": "folder" }
```

Built: text, folder. Later: boolean, choice, time, days. No secret type: extensions sign in with their own tools (`gh auth login` and the like), never through Got6.

**6. Setup (built).** One command the owner clicks: "Set up" on the Extensions page, and on a panel that answered `setup` or `sign_in`. Never run on install or by itself. Up to 10 minutes (it may install a tool or wait for a sign-in in the browser); one at a time per extension; turning the extension off stops it.

```json
"contributes": { "setup": { "label": "Set up", "command": "setup", "timeoutSeconds": 600 } }
stdin → { "api": 1, "settings": {...}, "setup": { "confirmed": [] }, "workspace": "C:/Users/me/Got6" }
stdout → { "api": 1, "confirm": { "id": "install-tool", "title": "Install the tool", "steps": ["git clone https://...", "npm install"] } }
      or { "api": 1, "settings": { "clones-root": "C:/Users/me/Got6/org" }, "message": "Signed in." }
      or { "error": "setup", "message": "..." }
```

- **Confirm.** Before steps that need a yes (installing something), setup answers `confirm` and runs nothing. The page shows the title and steps as the extension wrote them, with "Yes, run" and "Cancel". On yes it runs setup again with that id in `confirmed`. The steps are the extension's own words; Got6 cannot check them.
- **Settings.** Values it answers are checked like the settings form (declared ids only, plain text, folders as full paths), then merged into the owner's. One bad value and nothing is saved.
- **`workspace`** is the folder Got6 clones GitHub repos into (`<workspace>/<org>/<repo>`), so an extension can point its tool there.

## Install, update, trust

- **Install:** `got6 extension add <git-url | folder>`, or the Extensions page. From git: cloned with your own git sign-in, pinned to the commit. From a folder: linked as is and marked "local" (for writing one).
- **Confirm:** before anything runs, Got6 shows name, source and commit, every command line in full, each contribution (panels, actions, jobs and when they run), what it needs and what is missing. Nothing runs without "Yes, install".
- **Update:** fetch, then show what changed (commands, contributions, files changed since the pinned commit) and ask again. Got6 also re-asks when a local extension's `extension.json` changes.
- **Off / remove:** per extension. Off stops polls, actions, jobs and slash commands at once. Remove deletes the extension folder; its data folder is asked about.
- **What Got6 checks:** manifest shape, argument arrays, folders (real path, inside allowed roots, a git top), `https` links, adapter allow-lists, size and time caps, one run per command at a time, the shared guard and a fresh snapshot for anything that starts an agent or types.
- **What it can't check:** what the command itself does. It runs as you, with your files, network and sign-ins. Installing an extension means trusting its repo like any script you run. The confirm screen says so.
- **No secrets** in `extension.json` or settings. A pinned git checkout that no longer matches its commit is turned off until re-confirmed.

## Relation to Claude plugins and skills

Claude plugins and skills extend the agent; Got6 extensions extend the desk. An extension can name a skill (`agents.claude.skill`) and list it under `needs`, but never installs it or touches Claude's settings. That stays with the owner (`/plugin`), as the CLAUDE.md rule on the settings file requires.

## Rollout, small reversible steps

Before step 1: tag `main` (e.g. `pre-extensions`).

1. **Local extension with one read-only panel.** Done (tag `pre-extensions`).
2. **Actions and folder settings.** Done.
3. **Scheduled jobs and the other setting types.**
4. **Install from git** with pinning and the update diff.
5. **Slash commands.**

Each step is additive until its "remove built-in" part, which is one revert.

## Risks

- **Running code from a repo.** One bad push to a shared extensions repo runs on every desk that updates. Mitigation: pinned commits, update shows the diff and asks, few people can push.
- **Limits look stronger than they are.** Path and arg checks catch mistakes and bad data, not a hostile extension (it already runs as you).
- **Process cost.** Panels spawn a process each poll. Minimum 60 s, one run at a time, cached answer between.
- **Windows spawning.** No shell means `.cmd` tools need the shim path; `node` scripts are the safe default.
- **Shape lock-in.** The panel and action JSON become a contract. Version it (`"api": 1`) from day one.
- **Unattended runs.** Scheduled jobs edge toward "non-ordinary use" (see `docs/engines.md`, Login and terms). Owner turns each on.

## Open questions for the owner

1. Who can push to a shared extensions repo, and is "pinned commit + confirm on update" enough, or do we want signed tags?
2. Scheduled jobs: off until turned on (proposed), or on by default as the old built-in brief was?
3. On remove: delete the extension's data folder, keep it, or ask (proposed: ask)?
