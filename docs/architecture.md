# Architecture

How Got6's code fits together. Written from the code; update it in the same PR when a module area, a process or a state file moves, is added or goes away.

## Module map

`src/server/` (Node, Fastify). One line per area, main files first. Paths are from `src/server/`; files are moving into folders one area at a time (`docs/module-plan.md`).

- **Start and CLI**: `main.ts` (wires everything, listens), `cli.ts` (`got6 setup`, `status`, `uninstall`, `open`), `supervisor.ts`, `exitSignals.ts` (stop signals and exit steps), `startOutput.ts` (the start line), `stdinLifetime.ts`, `instance.ts` (`server.json`), `dataDir.ts`, `demo.ts`.
- **Web API and sign-in**: `app.ts` (builds the app, registers every route), `sessionGate.ts`, `sameOrigin.ts`, `pageCsp.ts`, `publicFiles.ts`, `tokens.ts`, `openLinks.ts`, `signIn.ts`; one `*Routes.ts` per feature (`stateRoutes.ts`, `messages/messageRoutes.ts`, `agentRoutes.ts`, `settings/settingsRoutes.ts`, ...); `appState.ts` builds what `/api/state` returns.
- **Engine and adapters**: `engine.ts` (the interface), `processEngine.ts` (runs agents as owned processes), `headless.ts`, `adapters.ts`, `ownedProcess.ts`, `engineSessions.ts`, `engineEvents.ts`, `engineReplies.ts`, `poller.ts`, `sharedGuard.ts`, `freshGuard.ts`, `sendPath.ts`, `hibernate.ts`. Per product: `claudeHeadless.ts`, `claudeProviders.ts`, `antigravityHeadless.ts`, `antigravityProgram.ts`, `codexAppServer.ts`, `codexCommands.ts`, `codexSessions.ts`, `kimiAcp.ts`, `grokAcp.ts`.
- **Messages and history**: `messages/store.ts`, `messages/messageWindow.ts`, `messages/messageSearch.ts`, `messages/readState.ts`, `messages/formerNames.ts`, `messages/images.ts`, `messages/activityLog.ts`, `messages/activityRetention.ts`, `messages/agentScreen.ts`, `messages/messageRoutes.ts`, `messages/imageRoutes.ts`, `messages/activityRoutes.ts`, `transcript.ts`.
- **Handover and compaction**: `handover/handover.ts`, `handover/handoverText.ts`, `handover/autoHandover.ts`, `compactHook.ts`, `compactHookRoutes.ts`, `handover/notebooks.ts`, `handover/freshStart.ts`, `handover/handoverRoutes.ts`.
- **Lead**: `leadDesk.ts` (state), `leadDeskRoutes.ts` (wiring), `leadTools.ts` (its MCP tools), `leadSend.ts` / `leadTasks.ts` (`send_task`, `ask_review`), `leadAgents.ts` (`start_agent`, `end_agent`), `leadWake.ts` / `leadWakeStore.ts`, `leadQueue.ts`, `leadJobs.ts`, `leadAnswers.ts`, `leadDone.ts`, `leadRelay.ts`, `leadStructural.ts`, `leadSpaces.ts`, `leadSettings.ts`, `leadHeader.ts`, `statusDigest.ts`, `scheduler.ts`, `standup.ts`.
- **Agent tools** (on Got6's MCP endpoint): `agentTools/agentCards.ts` (`ask_owner`), `agentTools/attachRepoTool.ts`, `agentTools/decisionTools.ts`, `agentTools/stepTools.ts`, `agentTools/stepStore.ts`, `agentTools/stepNudge.ts`, `agentTools/stallWatch.ts`.
- **Spaces**: `spaces/spaceHomes.ts`, `spaces/folderSpaces.ts` (plain folders with `SPACE.md`), `spaces/spaceGroups.ts`, `spaces/spaceContext.ts`, `spaces/spaceDecisions.ts`, `spaces/decisionLog.ts`, `spaces/spaceStatus.ts`, `spaces/spaceAutoLinks.ts`, `spaces/spaceDeletion.ts`, `spaces/decisionRows.ts`, `spaces/cardActionApply.ts`, `spaces/startRoutes.ts`, `spaces/startInMainRoutes.ts`, `spaces/manageRoutes.ts`, `spaces/groupRoutes.ts`, `spaces/decisionLogRoutes.ts`, `spaces/spaceLimitsRoutes.ts`; the workflow pack switch in `spaces/workflowPack.ts` and `spaces/workflowRoutes.ts` (what agents are told comes from `src/shared/agentGuidance.ts`).
- **Worktrees**: `worktrees/worktreeStart.ts`, `worktrees/worktreeRecords.ts`, `worktrees/worktreeCleanup.ts`, `worktrees/worktreeDecision.ts`, `worktrees/worktreeFiles.ts`, `worktrees/worktreeInclude.ts`, `worktrees/worktreeSetupRun.ts`, `worktrees/setupCommand.ts`, `worktrees/deferredWorktree.ts`, `worktrees/writeGuard.ts`, `worktrees/folderAgents.ts`, `worktrees/folderWorktrees.ts`, `worktrees/folderGuard.ts`, `worktrees/extraWorktrees.ts`, `worktrees/nestedRepos.ts`, `worktrees/changesReader.ts`, `worktrees/worktreeSetupRoutes.ts`, `worktrees/changesRoutes.ts`, `worktreeHookRoutes.ts`.
- **Repos and clones**: `repos/managedRepo.ts`, `repos/repoRoutes.ts`, `repos/repoRecords.ts`, `repos/sharedClones.ts`, `repos/cloneFetch.ts`, `repos/cloneHealth.ts`, `repos/cloneJobs.ts`, `repos/repoDuplicates.ts`, `repos/projectsDedupe.ts`, `repos/repoTrust.ts`, `repos/repoTrustPolicy.ts`, `repos/trustedOrgs.ts`, `repos/spaceRepos.ts`, `repos/attachExtraRepo.ts`, `repos/repoNames.ts`, `repos/sharedCloneRoutes.ts`, `repos/repoTrustRoutes.ts`, `repos/spaceRepoRoutes.ts`, `repos/extraReposRoutes.ts`, `repos/repoNamesRoutes.ts`, `git.ts`, `gh.ts`.
- **PRs**: `prs/agentPrs.ts`, `prs/prLookup.ts`, `prs/prStatus.ts`, `prs/prGraphql.ts`, `prs/prEvents.ts`, `prs/prRound.ts`, `prs/prSnapshotStore.ts`.
- **Gates and permissions**: `permissions/permissions.ts` (waiting asks), `permissions/permissionHost.ts` (run tokens), `permissions/permissionMcp.ts`, `permissions/permissionRoutes.ts`, `permissions/permissionModeRoutes.ts`, `permissions/notesAccess.ts`; quality gate in `gates/qualityGate.ts`, `gates/gateDetect.ts`, `gates/gateSources.ts`, `gates/gatePrompt.ts`, `gates/gateStore.ts`, `gates/gateTools.ts`, `gates/visualEvidence.ts`, `gates/gateRoutes.ts`; heavy-command queue in `gates/commandQueue.ts`, `gates/heavyCommand.ts`, `queueHookRoutes.ts`.
- **Usage and cost**: `usage/usage.ts`, `planUsage.ts`, `claudePlanUsage.ts`, `codexPlanUsage.ts`, `usage/accountsStore.ts`, `usage/accountUsage.ts`, `usage/limitsFile.ts`, `usage/dailyTokens.ts`, `usage/spending.ts`, `usage/tokenReadout.ts`, `usage/costReadout.ts`, `usage/resources.ts`, `usage/resourceUsage.ts`, `usage/accountRoutes.ts`, `usage/spendLimitRoutes.ts`.
- **Leftover processes**: `processes/leftovers.ts`, `processes/leftoverState.ts`, `processes/processList.ts`, `processes/processTree.ts`, `processes/treeKill.ts`, `processes/leftoverRoutes.ts`.
- **Shell and launching**: `shell/shellCommand.ts` (`!command`), `shell/shellRoutes.ts`, `shell/shellRuns.ts`, `shell/shellFolders.ts`, `shell/openPath.ts`, `shell/vsCode.ts`, `shell/programPath.ts`, `shell/programLaunch.ts`.
- **Updates**: `updates/updateCheck.ts`, `updates/update.ts` (checkout), `updates/npmUpdate.ts` (`npm i -g` install), `updates/selfUpdate.ts` (update when idle), `updates/updateRunner.ts`, `updates/updateRoutes.ts`, `updates/distBackup.ts`, `updates/heldPrompts.ts`, `updates/changelogRoutes.ts`.
- **Setup**: `settings/setupChecks.ts`, `settings/miseShim.ts` (mise shims with no tool installed), `settings/setupRoutes.ts`, `settings/firstRunStore.ts`, `installHook.ts` (removes old hook entries), `claudeSettingsRead.ts` (read only).
- **Extensions (beta)**: `extensions/extensions.ts`, `extensions/extensionRoutes.ts`, `extensions/extensionRunner.ts`, `extensions/extensionActions.ts`, `extensions/builtInExtensions.ts`, `extensions/integrationGrants.ts`, `extensions/startedAgent.ts`.
- **Phone**: `phone/deviceListener.ts`, `phone/deviceGate.ts`, `phone/deviceStore.ts`, `phone/pairing.ts`, `phone/phoneRoutes.ts`, `phone/privateAddress.ts`.
- **People**: `lead/people.ts`, `lead/peopleRoutes.ts`, `lead/personJob.ts`.
- **Previews**: `previews/previewServer.ts`, `previews/htmlPreview.ts`, `previews/mdPreview.ts`, `previews/designPages.ts`, `previews/aboutLinkPaths.ts`, `previews/htmlPreviewRoutes.ts`, `previews/mdPreviewRoutes.ts`, `previews/designPageRoutes.ts`.
- **Settings and look**: `settings/settingsStore.ts`, `settings/settingsService.ts`, `settings/profile.ts`, `settings/customThemes.ts`, `settings/themeDraft.ts`, `settings/styleNotes.ts`, `settings/providersStore.ts`, `settings/connectionsStore.ts`, `settings/voiceModels.ts`; routes `settings/settingsRoutes.ts`, `settings/profileRoutes.ts`, `settings/themeRoutes.ts`, `settings/providerRoutes.ts`, `settings/connectionsRoutes.ts`, `settings/voiceRoutes.ts`, `settings/styleNotesRoutes.ts`.
- **Redaction and reports**: `redactText.ts`, `keyShapes.ts`, `core/reportRedact.ts`, `core/bugReport.ts`, `core/bugReportRoutes.ts`, `core/errorLog.ts`.

Elsewhere:

- `src/shared/`: pure types and logic used by both server and page (`types.ts`, `digest.ts`, `agentGuidance.ts`, `wakeDecision.ts`, `permissionMode.ts`, ...).
- `src/hook/`: Claude Code hook scripts, Node built-ins only. Live: `guard-hook.mjs`, `worktree-hook.mjs`, `queue-hook.mjs`, `compact-hook.mjs`. The others are no-ops kept for old settings.
- `web/src/`: the React page (`main.tsx`, `App.tsx`, `PhoneApp.tsx`); it polls `/api/state` (`useServerState.ts`) and calls `/api/*` (`api.ts`).
- `scripts/`: `release.ts` / `releaseLogic.ts` (`pnpm release`, releases and preview builds), `publishPlan.ts` (the npm version and tag for the publish workflow) and `screenshots/` (README shots from the demo).

## Processes

- **Supervisor** (`got6` from a terminal, `supervisor.ts`): a tiny parent that forks the server in the same console and hands it the session key and old port over IPC. It starts the server again when it exits with code 75 (after an update), at most 3 times a minute; any other exit ends it.
- **Server** (`main.ts` `start`): one Node process on `127.0.0.1`, first free port from 4517. It writes `server.json`, polls the engine every 2 s, and owns every agent. A parent that passes `--exit-with-stdin` gets no supervisor; the server stops when its stdin closes.
- **Engine runs**: one child process per agent, lead included (`claude -p` with stream-json, `codex app-server`, `agy`, `kimi acp`, `grok agent stdio`), started by `processEngine.ts` with an argument array, no shell. A run lives across turns. It stops when the owner ends or switches the agent, when it hibernates after 60 idle minutes, or when the server exits (`engine.stopAll()` in an exit handler). Its session stays; the next message resumes it.
- **Hooks**: Claude Code starts them as children of a run, from inline `--settings` given per run. Each reads `server.json` (in `GOT6_HOOK_HOME`) and posts to `/api/hook/*` with the hook token. Got6 down means allow (except folder-space guards).
- **Other children**: `!command` shells, worktree setup commands, extension commands, `git`, `gh`, update steps. Leftovers from agents' own commands are tracked in `processes.json` and stopped by rule (`processes/leftovers.ts`).

## Where state lives

- **Data folder** (`GOT6_HOME`, default `~/.got6`): `server.json` (port and hook token, mode 600, removed on exit), `messages.jsonl`, `managed.json`, `engine-sessions.json`, `engine-spaces.json`, `spaces.json` (also each space's workflow pack and a one-time seed marker), `groups.json`, `read-state.json`, `agents.json`, `worktrees.json`, `folder-agents.json`, `repos.json`, `settings.json`, `profile.json`, `lead-desk.json`, `lead-wake.json`, `lead-done.jsonl`, `agent-steps.json`, `schedule.json`, `held-prompts.json`, `gate.json`, `pr-snapshots.json`, `limits.json`, `accounts.json`, `providers.json`, `trusted-orgs.json`, `phone-access.json`, `people.json`, `themes.json`, `style-notes.txt`, `processes.json`, `first-run.json`, `decision-hashes.json`; folders `activity/`, `notebooks/`, `images/`, `engine-runs/`, `shell/`, `decisions/`, `people/`, `accounts/`, `extensions/`, `extension-data/`, `voice-models/`.
- **Workspace** (`GOT6_WORKSPACE`, default `~/Got6`): one shared clone per GitHub repo at `<org>/<repo>`; plain spaces at `spaces/<slug>` with `SPACE.md` and `DECISIONS.md` (the lead's desk is one).
- **Worktrees**: inside the repo's main checkout at `.claude/worktrees/<name>` on a new branch, recorded in `worktrees.json` and removed when the agent ends and nothing would be lost.
- **In memory only**: session key, run tokens, one-time sign-in keys, pairing code, the lead's held sends (`leadQueue.ts`), today's token counts.

## One task, end to end

1. The owner types to the lead. `messages/messageRoutes.ts` → `sendPath.ts` stores the prompt and, under the shared guard on a fresh snapshot, `engine.prompt()` writes one stream-json line to the lead's run.
2. The lead calls `start_agent` or `send_task` on Got6's MCP endpoint (`permissions/permissionRoutes.ts`, tools from `leadTools.ts`). `leadAgents.ts` calls the owner's own start route in-process (`app.ts` `ownRoute`, marked with the lead header); `leadSend.ts` sends once through the normal send path, marked as from the lead.
3. The agent's run starts in its worktree (`worktrees/worktreeStart.ts`), or in the main checkout and enters one before its first write. For Claude runs, hooks hold writes until then (`guard-hook.mjs`), set the worktree up (`worktree-hook.mjs`) and, when the Settings switch is on, queue heavy commands (`queue-hook.mjs`).
4. A tool call that needs approval goes to the permission prompt tool; `permissions/permissions.ts` holds it and the page shows a card (`PermissionAsks.tsx`). Only the owner's page answers (`/api/permissions/:id`); timeout or a stopped agent means deny.
5. At a milestone the agent ends its reply with a five-line `Digest:` block (asked for in `src/shared/agentGuidance.ts`, given to Claude runs with `--append-system-prompt`, parsed in `src/shared/digest.ts`). `engineReplies.ts` stores the reply.
6. On the next poll `leadWake.ts` sees a reply to the lead's task and, when the lead is idle, types one nudge that carries each reply's digest inline (else the first 500 characters), so no `read_reply` is needed. At most one nudge a minute and 20 an hour.
7. The lead answers the owner in its own chat.

## Trust boundaries

- **Browser and session gate** (`sessionGate.ts`): every request needs Host `127.0.0.1`/`localhost`, same origin, the `x-standup` header on `/api/*`, and the session cookie. The key comes from a one-time link (60 s) printed to the starting terminal or opened by `got6 open`. Settings, permissions, updates, trust and providers refuse the lead's in-process calls (`leadHeader.ts`).
- **Hook token**: random per start, in `server.json` (agents can read it). It only opens `/api/hook/*` and `/api/open-request`, which never return a key.
- **Permission MCP** (`permissions/permissionMcp.ts`, `permissions/permissionHost.ts`): a token per run, in memory and that run's environment only; the config file in `engine-runs/` holds a `${GOT6_MCP_TOKEN}` reference. The pane comes from the token, so an agent can only ask for itself. A request with an `Origin` header is refused.
- **Phone listener** (`phone/deviceListener.ts`, `phone/deviceGate.ts`): opt-in second server on a private address only. A request counts as a phone's by the socket it arrived on. Before pairing only the page and the pair call; after, a short allow-list (messages to the lead, jobs, Decision answers). Device tokens are stored as SHA-256 hashes.

See `docs/security.md` for the threat model and `docs/engines.md` for each engine.

## Open questions

- Only Claude runs are told Got6's guidance (`src/shared/agentGuidance.ts`), so only they are asked for the `Digest:` block. Codex gets the base text on its session start but does not send it until its `developerInstructions` field is confirmed (TODO in `codexAppServer.ts`); Kimi, Grok and Antigravity have no system-prompt channel. The lead gets none.
- `docs/engines.md` names Antigravity, Codex and Kimi but not Grok.
