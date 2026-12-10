# Changelog

## Unreleased

### New

- Setup asks how your lead works: Ask first or Auto. Before, the lead always started in Ask and the switch was only in Settings.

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
