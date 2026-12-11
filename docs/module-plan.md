# Module plan for `src/server/`

**Status: done (2026-12-11).** Every file has moved; only `main.ts` and `demo.ts` stay at the top of `src/server/`. The final layout, layer rules and where a new file goes are in `docs/architecture.md`. The layer-breaking imports left after the moves are fixed, and a test checks the rules; see the end ("Known layer exceptions"). The plan below is kept as written; where it differs from what was done, the owner's decisions at the end won.

Plan for issue #19. No files move in this PR. `src/server/` has 292 flat files today. This plan groups them into folders, sets which folder may import which, and moves them in small PRs, one area each.

## 1. Target layout

31 places: two files stay at the root, plus 30 folders. Route files (`*Routes.ts`) get their own folder, `http/routes/`, so the feature folders below them hold only logic and the layers stay simple.

| Folder | Files | What |
|---|---|---|
| (root) | 2 | `main.ts` (the `got6` bin, `dist/server/main.js`), `demo.ts` (`pnpm dev:demo`) |
| `cli/` | 5 | starting, CLI commands, the supervisor |
| `core/` | 21 | small helpers with no Got6 imports: files, git, gh, env, request helpers |
| `http/` | 5 | builds the app, `/api/state`, the session gate |
| `http/routes/` | 51 | one `*Routes.ts` per feature |
| `engine/` | 22 | agent-neutral engine: the interface, owned runs, sending, adapters |
| `engine/claude/` | 7 | everything specific to Claude Code |
| `engine/codex/` | 4 | everything specific to Codex |
| `engine/antigravity/` | 2 | everything specific to Antigravity |
| `engine/kimi/` | 1 | Kimi |
| `engine/grok/` | 1 | Grok |
| `messages/` | 9 | the store, history, images, activity log |
| `handover/` | 6 | handover, compaction, notebooks |
| `lead/` | 26 | the lead desk, its tools, wake, scheduler |
| `agentTools/` | 7 | MCP tools for every agent (`ask_owner`, steps, decisions) |
| `spaces/` | 12 | spaces, groups, decisions, workflow pack |
| `worktrees/` | 16 | worktrees and folder agents |
| `repos/` | 14 | managed repos, shared clones, trust |
| `prs/` | 7 | PR lookup and status |
| `permissions/` | 4 | waiting asks, run tokens, the MCP server |
| `gates/` | 9 | quality gate and heavy-command queue |
| `usage/` | 10 | usage, accounts, limits, cost |
| `processes/` | 5 | leftover processes, process trees |
| `shell/` | 7 | `!command`, opening paths and programs |
| `updates/` | 7 | update check and install |
| `setup/` | 2 | setup checks, first run |
| `extensions/` | 6 | extensions (beta) |
| `phone/` | 5 | phone listener and pairing |
| `people/` | 2 | people |
| `previews/` | 5 | HTML, Markdown and design previews |
| `settings/` | 9 | settings, profile, themes, providers, connections, voice |
| `reports/` | 3 | bug reports and the error log |

### Every file

- **(root)**: main, demo
- **cli/**: cli, supervisor, exitSignals, startOutput, stdinLifetime
- **core/**: dataDir, env, instance, folders, pathRewrite, projectFolder, readGrace, imageType, git, gh, gitChanges, localExclude, requestParams, leadHeader, tokens, sameOrigin, pageCsp, publicFiles, openLinks, redactText, keyShapes
- **http/**: app, appState, stateRoutes, sessionGate, signIn
- **http/routes/**: messageRoutes, imageRoutes, activityRoutes, agentRoutes, commandRoutes, handoverRoutes, compactHookRoutes, leadDeskRoutes, leadMessagesRoutes, styleNotesRoutes, scheduleRoutes, groupRoutes, decisionLogRoutes, startRoutes, manageRoutes, workflowRoutes, spaceLimitsRoutes, startInMainRoutes, worktreeSetupRoutes, worktreeHookRoutes, changesRoutes, repoRoutes, sharedCloneRoutes, repoTrustRoutes, spaceRepoRoutes, extraReposRoutes, repoNamesRoutes, permissionRoutes, permissionModeRoutes, gateRoutes, queueHookRoutes, accountRoutes, spendLimitRoutes, leftoverRoutes, shellRoutes, updateRoutes, changelogRoutes, setupRoutes, extensionRoutes, phoneRoutes, peopleRoutes, htmlPreviewRoutes, mdPreviewRoutes, designPageRoutes, settingsRoutes, profileRoutes, themeRoutes, providerRoutes, connectionsRoutes, voiceRoutes, bugReportRoutes
- **engine/**: engine, planUsage, processEngine, headless, adapters, ownedProcess, engineSessions, engineEvents, engineReplies, engineCommandList, poller, sharedGuard, freshGuard, sendPath, hibernate, subagents, helperName, agentCommands, skillFinder, agentSettings, agentFolders, instructions
- **engine/claude/**: claudeHeadless, claudeProviders, claudePlanUsage, claudeCommands, claudeSettingsRead, installHook, transcript
- **engine/codex/**: codexAppServer, codexCommands, codexPlanUsage, codexSessions
- **engine/antigravity/**: antigravityHeadless, antigravityProgram
- **engine/kimi/**: kimiAcp
- **engine/grok/**: grokAcp
- **messages/**: store, messageWindow, messageSearch, readState, formerNames, images, activityLog, activityRetention, agentScreen
- **handover/**: handover, handoverText, autoHandover, compactHook, notebooks, freshStart
- **lead/**: leadDesk, leadTools, leadSend, leadTasks, leadAgents, leadWake, leadWakeStore, leadQueue, leadJobs, leadAnswers, leadDone, leadRelay, leadStructural, leadSpaces, leadSettings, leadConversation, leadNotes, leadReminder, leadReplies, leadTone, replyTraffic, unfinishedTasks, statusDigest, standup, scheduler, scheduleStore
- **agentTools/**: agentCards, attachRepoTool, decisionTools, stepTools, stepStore, stepNudge, stallWatch
- **spaces/**: spaceHomes, folderSpaces, spaceGroups, spaceContext, spaceDecisions, decisionLog, decisionRows, spaceStatus, spaceAutoLinks, spaceDeletion, workflowPack, cardActionApply
- **worktrees/**: worktreeStart, worktreeRecords, worktreeCleanup, worktreeDecision, worktreeFiles, worktreeInclude, worktreeSetupRun, setupCommand, deferredWorktree, writeGuard, folderAgents, folderWorktrees, folderGuard, extraWorktrees, nestedRepos, changesReader
- **repos/**: managedRepo, repoRecords, sharedClones, cloneFetch, cloneHealth, cloneJobs, repoDuplicates, projectsDedupe, repoTrust, repoTrustPolicy, trustedOrgs, spaceRepos, attachExtraRepo, repoNames
- **prs/**: agentPrs, prLookup, prStatus, prGraphql, prEvents, prRound, prSnapshotStore
- **permissions/**: permissions, permissionHost, permissionMcp, notesAccess
- **gates/**: qualityGate, gateDetect, gateSources, gatePrompt, gateStore, gateTools, visualEvidence, commandQueue, heavyCommand
- **usage/**: usage, accountsStore, accountUsage, limitsFile, dailyTokens, spending, tokenReadout, costReadout, resources, resourceUsage
- **processes/**: leftovers, leftoverState, processList, processTree, treeKill
- **shell/**: shellCommand, shellRuns, shellFolders, openPath, vsCode, programPath, programLaunch
- **updates/**: updateCheck, update, npmUpdate, selfUpdate, updateRunner, distBackup, heldPrompts
- **setup/**: setupChecks, firstRunStore
- **extensions/**: extensions, extensionRunner, extensionActions, builtInExtensions, integrationGrants, startedAgent
- **phone/**: deviceListener, deviceGate, deviceStore, pairing, privateAddress
- **people/**: people, personJob
- **previews/**: previewServer, htmlPreview, mdPreview, designPages, aboutLinkPaths
- **settings/**: settingsStore, settingsService, profile, customThemes, themeDraft, styleNotes, providersStore, connectionsStore, voiceModels
- **reports/**: reportRedact, bugReport, errorLog

All files end in `.ts`. 2 + 290 = 292.

### Agent-neutral rule, new paths

CLAUDE.md's "Agent-neutral core" rule would read (applied in the engine products step, not now):

> Anything specific to one agent product lives only in `src/hook/*`, that product's folder under `src/server/engine/` (`claude/`, `codex/`, `antigravity/`, `kimi/`, `grok/`) and that product's entry in `src/server/engine/adapters.ts`.

Two files join the Claude folder that today's list leaves out: `claudeCommands.ts` (Claude's slash commands) and `claudeSettingsRead.ts` (reads Claude Code's settings file). The settings-file rule in CLAUDE.md names `src/server/claudeSettingsRead.ts`; it becomes `src/server/engine/claude/claudeSettingsRead.ts`.

## 2. Layer rules

A folder may import its own files, `src/shared/`, and any folder in a lower layer. Never a higher layer, never another folder in the same layer.

| Layer | Folders |
|---|---|
| 0 | `core/` |
| 1 | `processes/`, `reports/`, `setup/`, `messages/` |
| 2 | `shell/` |
| 3 | `engine/` and `engine/<product>/` |
| 4 | `settings/`, `usage/`, `permissions/`, `prs/`, `people/`, `previews/`, `extensions/`, `updates/`, `phone/` |
| 5 | `handover/` |
| 6 | `spaces/` |
| 7 | `worktrees/` |
| 8 | `repos/` |
| 9 | `gates/`, `agentTools/` |
| 10 | `lead/` |
| 11 | `http/routes/` |
| 12 | `http/` |
| 13 | `cli/` |
| 14 | root (`main.ts`, `demo.ts`) |

Engine rules on top:

- `engine/` and the product folders may import each other only this way: a product imports `engine/`; in `engine/` only `adapters.ts` imports products. No product imports another product.
- Outside `engine/`, only `cli/`, root, `settings/` and `http/routes/` import a product file directly (7 imports today: `main.ts`, `cli.ts`, `providersStore.ts`, `settingsService.ts`, `providerRoutes.ts`). Everything else goes through `adapters.ts`.
- `src/hook/` imports nothing from `src/server/` and stays where it is.

## 3. Import graph report

Tool: `npx --yes madge@8 --extensions ts --ts-config tsconfig.json --json src/server` and `--circular`, run locally, not added to `package.json`. madge counts `import type` too, so a small script split the edges into value imports and type-only imports (same totals as madge).

- 1,044 imports between `src/server/` files: 648 value, 396 type-only.
- madge finds 11 cycles: 3 in `src/server/`, 8 in `src/shared/` (around `types.ts`, `guards.ts`, `got6Notes.ts`; out of scope here).
- The 3 server cycles: `adapters > claudeHeadless > leadTools > leadSettings > adapters`, `openPath > vsCode`, `gateDetect > gateSources`. Each closes through a type-only import, so there are **0 runtime cycles** between server files.
- With the proposed layout, 877 imports cross folders (553 value).

Imports that break the layers: **37** (21 value, 16 type-only), in 25 folder pairs. Worst files: `claudeHeadless.ts` 6, `activityRetention.ts` 3, `processEngine.ts` 3, `engineReplies.ts` 2; the rest 1 each.

| Breaking import | Count | Files | Kind |
|---|---|---|---|
| `engine/claude` → `agentTools`, `lead`, `permissions` | 6 | `claudeHeadless` takes tool names from `agentCards`, `attachRepoTool`, `decisionTools`, `stepTools`, `leadTools`, `permissionMcp` | value |
| `engine/codex` → `permissions`, `gates` | 2 | `codexAppServer > permissionMcp`, `codexCommands > gateDetect` | value |
| `engine` → `gates`, `agentTools`, `repos` | 3 | `adapters > gateDetect`, `headless > stepNudge`, `processEngine > repoTrust` | value |
| `engine` → `agentTools`, `usage`, `settings`, `permissions`, `spaces` | 5 | `engineReplies > stallWatch, usage`, `processEngine > connectionsStore, permissionHost`, `sendPath > spaceContext` | type |
| `messages` → `prs`, `engine`, `permissions` | 4 | `activityRetention > agentPrs, prLookup, agentFolders`, `agentScreen > permissions` | value |
| `worktrees` → `repos` | 2 | `folderGuard`, `folderWorktrees` > `repoRecords` | value |
| `shell` → `updates` | 2 | `programPath`, `programLaunch` > `update` (`shimEntry`) | value |
| `spaces` → `repos` | 3 | `spaceHomes > managedRepo` (value); `cardActionApply > repoTrust`, `spaceAutoLinks > spaceRepos` (type) | mixed |
| `extensions` → `repos` | 1 | `extensionActions > managedRepo` | value |
| `agentTools`, `gates` → `lead` | 4 | `agentCards`, `attachRepoTool`, `gatePrompt`, `qualityGate` > `leadDesk` | type |
| `lead`, `repos` → `http/routes` | 3 | `leadAgents > manageRoutes`, `leadSpaces > repoRoutes`, `attachExtraRepo > repoRoutes` | type |
| `handover` → `worktrees` | 1 | `freshStart > worktreeRecords` | type |
| `shell` → `engine` | 1 | `shellFolders > engine` | type |

At folder level the value imports still form two cycles (`shell` and `updates`; and 12 folders around `engine`). Each one goes through a breaking import above, so fixing those removes them.

None of these is fixed by the moves. They are fixed later, one small PR each, by moving a constant, type or pure function down (for example the tool names `claudeHeadless` needs into `src/shared/` or `engine/`, `shimEntry` into `shell/programPath.ts`, `parseSkillMeta` into `engine/skillFinder.ts`). Until then they are listed exceptions.

## 4. Move plan

Each step is one PR: `git mv` the area's files, fix import paths, update `docs/architecture.md`. No logic changes. `pnpm typecheck` and `pnpm test` must pass. Do steps when no other PR touches the same files.

Every step touches the same kinds of things:

- the moved files' own imports (`./x.js` to `../x.js`, `../shared/` to `../../shared/`);
- `src/server/` files that import them;
- tests that import them, mock them (`vi.mock("../../src/server/x.js")`, checked only when tests run, not by typecheck) or load them with `await import(...)`, in `tests/server/`, `tests/shared/` and `tests/web/`;
- `docs/architecture.md` (CLAUDE.md asks for it in the same PR).

Never in any step:

- `src/hook/` does not move and is not edited: running agents' hooks run those files directly. Their comments that name `src/server/dataDir.ts` go stale; fix them at a quiet time, not in these PRs.
- `package.json` does not change: `main.ts` and `demo.ts` stay at the root, so `bin` (`dist/server/main.js`), `dev:demo` and `files` (`dist/`, `src/hook/`, ...) stay right. `tests/server/cli.test.ts` checks the bin path.
- No `pnpm build` while a copy runs from the checkout. `tsc` does not clean `dist/`, so a local build keeps the old flat `.js` files next to the new folders; harmless, but see open questions. The published package is built in a fresh CI checkout.

Files touched per step = moved + server importers + test/web/script files, plus docs.

| Step | Area | Moved | Touched (est.) | What else breaks |
|---|---|---|---|---|
| 0 | Prep, no moves | 0 | 3 | `startOutput.test.ts` lists `src/server` without recursion: make it recursive, or moved files drop out of invariant 3 silently. Add tests that the paths built from `import.meta.url` exist (hook scripts in `installHook.ts`, `CHANGELOG.md` in `changelogRoutes.ts`, the app root in `extensionRoutes.ts`); none checks them today. |
| 1 | `reports/` | 3 | 13 | |
| 2 | `setup/` | 2 | 8 | |
| 3 | `people/` | 2 | 17 | |
| 4 | `previews/` | 5 | 15 | |
| 5 | `phone/` | 5 | 13 | |
| 6 | `extensions/` | 6 | 16 | |
| 7 | `prs/` | 7 | 19 | |
| 8 | `processes/` | 5 | 19 | |
| 9 | `updates/` | 7 | 22 | |
| 10 | `shell/` | 7 | 31 | |
| 11 | `usage/` | 10 | 36 | `web/src/TokenReadout.tsx` and `tokenReadoutView.ts` import `tokenReadout` / `costReadout` types: web typecheck. |
| 12 | `permissions/` | 4 | 42 | |
| 13 | `gates/` | 9 | 23 | |
| 14 | `agentTools/` | 7 | 23 | |
| 15 | `handover/` | 6 | 22 | |
| 16 | `settings/` | 9 | 82 | `tests/shared/leadModes.test.ts` imports `settingsStore`. |
| 17 | `messages/` | 9 | 87 | `tests/shared/got6Notes.test.ts` imports `messageSearch`. |
| 18 | `repos/` | 14 | 58 | |
| 19 | `worktrees/` | 16 | 69 | |
| 20 | `spaces/` | 12 | 107 | |
| 21 | `lead/` | 26 | 72 | |
| 22 | `engine/<product>/` (all five) | 15 | 60 | `installHook.ts` builds hook paths as `../../src/hook/` from `import.meta.url`; it becomes `../../../../src/hook/`. A wrong path breaks every Claude run's hooks: step 0's test must cover it. Update CLAUDE.md (agent-neutral rule, settings-file rule), `docs/engines.md` (34 paths), `CONTRIBUTING.md`. |
| 23 | `engine/` | 22 | 232 | Biggest step. `tests/shared/instructions.test.ts`, `tests/web/settingsAgents.test.ts` import from it. Can split in two (contract files, then runs and sending). |
| 24 | `core/` | 21 | 222 | `tests/web/manifest.test.ts` imports `publicFiles`. Can split in two (file and git helpers, then request helpers). |
| 25 | `http/routes/` | 51 | 90 | `changelogRoutes.ts` (`../../CHANGELOG.md`) and `extensionRoutes.ts` (`../../`) paths gain one `../`. |
| 26 | `http/` and `cli/` | 10 | 68 | `tests/web/tabBadge.test.ts` reads `src/server/sessionGate.ts` by path. |
| 27 | Enforce | 0 | 2 | A test that walks `src/server/` and checks the layer table above, with the listed exceptions, no new dependency. Final `docs/architecture.md` pass. |

28 PRs: 1 prep, 26 moves, 1 check. Roughly 1,450 file touches in all, most of them one import line.

## 5. Open questions for the owner

1. Routes in one `http/routes/` folder (51 files, as planned), or each feature's routes inside its own folder (cohesive, but then layers must be per file, not per folder)?
2. Merge the tiny folders? `setup/` (2) into `settings/`, `people/` (2) and `reports/` (3) somewhere, `kimi/` and `grok/` (1 each) as they are or into one `engine/acp/`?
3. Should the hook-side routes (`compactHookRoutes`, `worktreeHookRoutes`, `queueHookRoutes`) and `compactHook.ts` count as Claude-specific? They serve Claude Code hooks only. Today's rule treats them as neutral; this plan does too.
4. One PR per area makes 28 PRs. Fine, or batch the small leaf steps (1 to 8) into two or three PRs?
5. Clean `dist/server/` before `build:server`, so old flat files don't linger in local builds and checkout updates? That is a build change, so its own PR.
6. Fix the 37 breaking imports before the moves, after them, or only as they get in the way? This plan says after, as listed exceptions.
7. `leadHeader.ts` and `tokens.ts` land in `core/` because routes in many folders use them. OK, or a small `http/auth/` folder below everything else?

## Decisions (owner, 2026-12-11)

1. Routes: each feature's routes go in that feature's folder, not one `http/routes/` folder.
2. Tiny folders: merge `setup/`, `people/` and `reports/` into nearby folders. Each agent product keeps its own folder, even with one file.
3. Hook routes and `compactHook.ts` are Claude-specific: `engine/claude/`.
4. Batch steps 1 to 8 into about 3 PRs, about 22 PRs in all.
5. Clean `dist/server/` before `build:server`.
6. Fix the 37 layer-breaking imports after the moves, one small PR each.
7. `leadHeader.ts` and `tokens.ts` stay in `core/`.

## Known layer exceptions

**Done (2026-12-11).** After the moves, 38 imports broke the layer rules: the 37 found above, plus `engine/claude/compactHook.ts` → `handover/handoverText.ts` (from decision 3). 36 are fixed, one commit per group, in one PR (not one PR each, as decision 6 said). Step 27 is done too: `tests/server/layers.test.ts` checks the rules. Paths are from `src/server/`.

| Group | Imports fixed | What moved |
|---|---|---|
| Tool names | `claudeHeadless` → `agentCards`, `attachRepoTool`, `decisionTools`, `stepTools`, `leadTools`, `permissionMcp`; `codexAppServer` → `permissionMcp` (7) | Got6's MCP server and tool names into the new `engine/toolNames.ts`. |
| Engine | `adapters`, `codexCommands` → `gateDetect`; `headless` → `stepNudge`; `engineReplies` → `stallWatch`, `usage`; `processEngine` → `connectionsStore`, `permissionHost`, `repoTrust`; `sendPath` → `spaceContext` (9) | `parseSkillMeta` to `engine/skillFinder.ts`; `stepNudge.ts` to `engine/`; `trackEngineTodos` to `agentTools/stallWatch.ts`, `reportEngineUsage` to `usage/usage.ts`; `PermissionHost`, `PermissionChannel`, `PermissionOutcome`, `ConnectorReport` (types) to `engine/headless.ts`; `repoTrustArgs` to `engine/processEngine.ts`; `StartContext` (type) to `engine/sendPath.ts`. |
| Handover | `compactHook` → `handoverText`; `freshStart` → `worktreeRecords` (2) | `compactHook` takes `notebookFromReply` as a dependency; `freshFolder` types the record by the fields it reads. |
| Messages | `activityRetention` → `agentFolders`, `agentPrs`, `prLookup`; `agentScreen` → `permissions` (4) | `checkoutPlace` and `ghMergeCheck` to `prs/agentPrs.ts`; `visibleText` from `shared/hiddenText.ts` (the re-export in `permissions.ts` is gone). |
| Shell | `programPath`, `programLaunch` → `update`; `shellFolders` → `engine` (3) | `shimEntry` to `shell/programPath.ts`; `createShellFolders` takes the space and agent types as type parameters. |
| Spaces, extensions | `spaceHomes`, `extensionActions` → `managedRepo`; `cardActionApply` → `repoTrust`; `spaceAutoLinks` → `spaceRepos` (4) | `isInsideRoot` to `core/folders.ts`; `ReposOf` (type) to `spaces/spaceAutoLinks.ts`; `cardActionApply` types its approvals by the one method it calls. |
| Lead desk types | `agentCards`, `attachRepoTool`, `gatePrompt`, `qualityGate` → `leadDesk` (4) | `NewDecision`, `AddDecision` (types) to `shared/leadDesk.ts`. |
| Route files | `leadAgents` → `manageRoutes`; `leadSpaces`, `attachExtraRepo` → `repoRoutes` (3) | `ManageApi`, `EndInput`, `EndOutcome` (types) to `lead/leadAgents.ts`; `createCloner`, `Cloner`, `CloneResult`, `ManagedWorkspace` to `repos/managedRepo.ts`. |

Allowed (the test's allow-list):

- `worktrees/folderGuard.ts` → `repos/repoRecords.ts` and `worktrees/folderWorktrees.ts` → `repos/repoRecords.ts`: folder agents make worktrees in a space's attached repos, so they need the repo store; it stays with `repos/` and imports nothing above `worktrees/`.
