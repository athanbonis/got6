# Changelog

## Unreleased

### New

- The Tokens list shows each agent's cache hit rate ("cache 92%") for engines that report cached input.

### Changed

- Fewer tokens: the lead's wake note carries each reply's digest, so it no longer needs read_reply to see it.
- Sub-agents use a 5 minute prompt cache; the conversation keeps your Cache TTL setting.
- Agents update their step list only when a step is done; Progress shows the next open step as in progress.
- After a handover the fresh session gets each decision once, not twice.

## v0.5.3

### New

- An npm install updates itself: Update in the app (or Auto update) runs `npm i -g @got6/cli@latest` once no agent is working, then restarts. `got6 update` does the same with Got6 stopped. It only touches a Got6 in npm's own global folder, and a failure leaves the old version.

## v0.5.2

### New

- Setup asks how your lead works: Ask first or Auto. Before, the lead always started in Ask and the switch was only in Settings.
- `got6 --version` (or `-v`) prints the version, and `got6 status` starts with it.
- Website: https://got6.dev.

### Fixed

- Markdown preview: nested and ordered sub-lists show as lists, headings have clear sizes, and long lines and code wrap instead of scrolling sideways.
- Code never draws `--` as a dash.
- A Decision card pick that needs a second OK, such as deleting a space, now outlines the picked option and shows the question in a marked box with Yes focused.

## v0.5.1

### New

- Install with npm: `npm i -g @got6/cli`. An npm install checks npm for updates and says to run `npm i -g @got6/cli@latest`.

### Changed

- The build keeps one copy of the voice runtime instead of two, which halves the download.

## 0.5.0

First public release.

- A local, chat-style desk for managing coding agents: Claude Code, Codex, Antigravity, Kimi and Grok.
- Spaces, a lead desk with decisions, a decisions log, and "Where we stand".
- Managed workspace in `~/Got6`: one shared clone per repo, a worktree per agent.
- Permission cards, plan and spending limits, notes and handovers across compaction.
- Extensions (beta), with a code-health example.
- Terminal command `got6`.
