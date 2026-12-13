# Architecture

How Got6's code fits together. Written from the code; update it in the same PR when a module area, a process or a state file moves, is added or goes away.

## Module map

`src/server/` (Node, Fastify): `main.ts` (the `got6` bin) and `demo.ts` at the top, every other file in one folder per area. A feature's routes (`*Routes.ts`) sit in its folder. Paths below are from `src/server/`.

### Folders and layers

A file may import its own folder, `src/shared/`, and any folder in a lower layer; never a higher layer or another folder in the same layer. A `*Routes.ts` file counts as layer 11 wherever it sits (`http/stateRoutes.ts` as 12), so routes may import any feature.

| Layer | Folders | What |
|---|---|---|
| 0 | `core/` | files, git, gh, env, data folder, request helpers, sign-in tokens, the lead header, redaction, bug reports |
| 1 | `processes/`, `messages/` | leftover processes; the store, history, images, activity log |
| 2 | `shell/` | `!command`, opening paths and programs |
| 3 | `engine/`, `engine/<product>/` | the agent-neutral engine; one folder per product (`claude/`, `codex/`, `antigravity/`, `kimi/`, `grok/`) |
| 4 | `settings/`, `usage/`, `permissions/`, `prs/`, `previews/`, `extensions/`, `updates/`, `phone/` | settings and setup, usage and cost, permission asks, PR status, previews, extensions, updates, phone |
| 5 | `handover/` | handover and notebooks |
| 6 | `spaces/` | spaces, groups, decisions, workflow pack |
| 7 | `worktrees/` | worktrees and folder agents |
| 8 | `repos/` | managed repos, shared clones, trust |
| 9 | `gates/`, `agentTools/` | quality gate and heavy-command queue; MCP tools for every agent |
| 10 | `lead/` | the lead desk, its tools, wake, scheduler, people |
| 11 | any `*Routes.ts` | one per feature, in that feature's folder |
| 12 | `http/` | builds the app, `/api/state`, the session gate, sign-in |
| 13 | `cli/` | CLI commands, supervisor, start output |
| 14 | `main.ts`, `demo.ts` | |

Engine rules on top: a product folder imports `engine/` but no other product; in `engine/` only `adapters.ts` imports products. Outside `engine/`, only `cli/`, `http/`, `settings/`, route files and the root import a product file; the rest go through `adapters.ts`. `src/hook/` imports nothing from `src/server/`.

`tests/server/layers.test.ts` checks these rules on every import in `src/server/` (type-only imports too) and that `src/hook/` imports nothing from it. Its allow-list holds the two imports that break a rule on purpose: `worktrees/folderGuard.ts` and `worktrees/folderWorktrees.ts` use the repo store, `repos/repoRecords.ts`, as folder agents make worktrees in a space's attached repos. When an import breaks a rule, move the constant, type or function down a layer, or pass it in, rather than add to that list.

### Where to put a new file

- Logic for one feature: that feature's folder; its routes next to it as `<name>Routes.ts`, registered in `http/app.ts`.
- Anything specific to one agent product: `engine/<product>/`, plus that product's entry in `engine/adapters.ts`.
- A small helper with no Got6 imports, used by many folders: `core/`.
- Types or pure logic the page uses too: `src/shared/`.
- A new area: a new folder; add it to the table above at the layer its imports allow.

### Areas

One line per area, main files first.

- **Start and CLI**: `main.ts` (wires everything, listens), `cli/cli.ts` (`got6 setup`, `status`, `uninstall`, `open`), `cli/supervisor.ts`, `cli/exitSignals.ts` (stop signals and exit steps), `cli/startOutput.ts` (the start line), `cli/stdinLifetime.ts`, `core/instance.ts` (`server.json`), `core/dataDir.ts`, `demo.ts`.
- **Web API and sign-in**: `http/app.ts` (builds the app, registers every route), `http/sessionGate.ts`, `core/sameOrigin.ts`, `core/pageCsp.ts`, `core/publicFiles.ts`, `core/tokens.ts`, `core/openLinks.ts`, `http/signIn.ts`; one `*Routes.ts` per feature (`http/stateRoutes.ts`, `messages/messageRoutes.ts`, `engine/agentRoutes.ts`, `settings/settingsRoutes.ts`, ...); `http/appState.ts` builds what `/api/state` returns.
- **Engine and adapters**: `engine/engine.ts` (the interface), `engine/processEngine.ts` (runs agents as owned processes), `engine/headless.ts`, `engine/adapters.ts`, `engine/ownedProcess.ts`, `engine/engineSessions.ts`, `engine/engineEvents.ts`, `engine/engineReplies.ts`, `engine/poller.ts`, `engine/sharedGuard.ts`, `engine/freshGuard.ts`, `engine/sendPath.ts`, `engine/hibernate.ts`, `engine/engineCommandList.ts`, `engine/subagents.ts`, `engine/helperName.ts`, `engine/agentCommands.ts`, `engine/skillFinder.ts`, `engine/toolNames.ts` (Got6's MCP tool names), `engine/stepNudge.ts`, `engine/agentSettings.ts`, `engine/agentFolders.ts`, `engine/instructions.ts`, `engine/agentRoutes.ts`, `engine/commandRoutes.ts`. Per product (`engine/<product>/`): `engine/claude/claudeHeadless.ts`, `engine/claude/claudeProviders.ts`, `engine/antigravity/antigravityHeadless.ts`, `engine/antigravity/antigravityProgram.ts`, `engine/codex/codexAppServer.ts`, `engine/codex/codexCommands.ts`, `engine/codex/codexSessions.ts`, `engine/kimi/kimiAcp.ts`, `engine/grok/grokAcp.ts`.
- **Messages and history**: `messages/store.ts`, `messages/messageWindow.ts`, `messages/messageSearch.ts`, `messages/readState.ts`, `messages/formerNames.ts`, `messages/images.ts`, `messages/activityLog.ts`, `messages/activityRetention.ts`, `messages/agentScreen.ts`, `messages/messageRoutes.ts`, `messages/imageRoutes.ts`, `messages/activityRoutes.ts`, `engine/claude/transcript.ts`.
- **Handover and compaction**: `handover/handover.ts`, `handover/handoverText.ts`, `handover/autoHandover.ts`, `engine/claude/compactHook.ts`, `engine/claude/compactHookRoutes.ts`, `handover/notebooks.ts`, `handover/freshStart.ts`, `handover/handoverRoutes.ts`.
- **Lead**: `lead/leadDesk.ts` (state), `lead/leadDeskRoutes.ts` (wiring), `lead/leadTools.ts` (its MCP tools), `lead/leadSend.ts` / `lead/leadTasks.ts` (`send_task`, `ask_review`), `lead/leadAgents.ts` (`start_agent`, `end_agent`), `lead/leadWake.ts` / `lead/leadWakeStore.ts`, `lead/leadQueue.ts`, `lead/leadJobs.ts`, `lead/leadAnswers.ts`, `lead/leadDone.ts`, `lead/leadStructural.ts`, `lead/leadSpaces.ts`, `lead/leadSettings.ts`, `core/leadHeader.ts`, `lead/statusDigest.ts`, `lead/scheduler.ts`, `lead/scheduleStore.ts`, `lead/scheduleRoutes.ts`, `lead/standup.ts`, `lead/leadConversation.ts`, `lead/leadNotes.ts`, `lead/leadReminder.ts`, `lead/leadReplies.ts`, `lead/leadTone.ts`, `lead/leadMessagesRoutes.ts`, `lead/replyTraffic.ts`, `lead/unfinishedTasks.ts`, `lead/talkRoutes.ts` (Talk mode's poll: the lead's draft and reply).
- **Agent tools** (on Got6's MCP endpoint): `agentTools/agentCards.ts` (`ask_owner`), `agentTools/attachRepoTool.ts`, `agentTools/decisionTools.ts`, `agentTools/stepTools.ts`, `agentTools/stepStore.ts`, `agentTools/stallWatch.ts`.
- **Spaces**: `spaces/spaceHomes.ts`, `spaces/folderSpaces.ts` (plain folders with `SPACE.md`), `spaces/spaceGroups.ts`, `spaces/spaceContext.ts`, `spaces/spaceDecisions.ts`, `spaces/decisionLog.ts`, `spaces/spaceStatus.ts`, `spaces/spaceAutoLinks.ts`, `spaces/spaceDeletion.ts`, `spaces/decisionRows.ts`, `spaces/cardActionApply.ts`, `spaces/startRoutes.ts`, `spaces/startInMainRoutes.ts`, `spaces/manageRoutes.ts`, `spaces/groupRoutes.ts`, `spaces/decisionLogRoutes.ts`, `spaces/spaceLimitsRoutes.ts`; the workflow pack switch in `spaces/workflowPack.ts` and `spaces/workflowRoutes.ts` (what agents are told comes from `src/shared/agentGuidance.ts`).
- **Worktrees**: `worktrees/worktreeStart.ts`, `worktrees/worktreeRecords.ts`, `worktrees/worktreeCleanup.ts`, `worktrees/worktreeDecision.ts`, `worktrees/worktreeFiles.ts`, `worktrees/worktreeInclude.ts`, `worktrees/worktreeSetupRun.ts`, `worktrees/setupCommand.ts`, `worktrees/deferredWorktree.ts`, `worktrees/writeGuard.ts`, `worktrees/folderAgents.ts`, `worktrees/folderWorktrees.ts`, `worktrees/folderGuard.ts`, `worktrees/extraWorktrees.ts`, `worktrees/nestedRepos.ts`, `worktrees/changesReader.ts`, `worktrees/worktreeSetupRoutes.ts`, `worktrees/changesRoutes.ts`, `engine/claude/worktreeHookRoutes.ts`.
- **Repos and clones**: `repos/managedRepo.ts`, `repos/repoRoutes.ts`, `repos/repoRecords.ts`, `repos/sharedClones.ts`, `repos/cloneFetch.ts`, `repos/cloneHealth.ts`, `repos/cloneJobs.ts`, `repos/repoDuplicates.ts`, `repos/projectsDedupe.ts`, `repos/repoTrust.ts`, `repos/repoTrustPolicy.ts`, `repos/trustedOrgs.ts`, `repos/spaceRepos.ts`, `repos/attachExtraRepo.ts`, `repos/repoNames.ts`, `repos/sharedCloneRoutes.ts`, `repos/repoTrustRoutes.ts`, `repos/spaceRepoRoutes.ts`, `repos/extraReposRoutes.ts`, `repos/repoNamesRoutes.ts`, `core/git.ts`, `core/gh.ts`.
- **PRs**: `prs/agentPrs.ts`, `prs/prLookup.ts`, `prs/prStatus.ts`, `prs/prGraphql.ts`, `prs/prEvents.ts`, `prs/prRound.ts`, `prs/prSnapshotStore.ts`.
- **Gates and permissions**: `permissions/permissions.ts` (waiting asks), `permissions/permissionHost.ts` (run tokens), `permissions/permissionMcp.ts`, `permissions/permissionRoutes.ts`, `permissions/permissionModeRoutes.ts`, `permissions/notesAccess.ts`; quality gate in `gates/qualityGate.ts`, `gates/gateDetect.ts`, `gates/gateSources.ts`, `gates/gatePrompt.ts`, `gates/gateStore.ts`, `gates/gateTools.ts`, `gates/visualEvidence.ts`, `gates/gateRoutes.ts`; heavy-command queue in `gates/commandQueue.ts`, `gates/heavyCommand.ts`, `engine/claude/queueHookRoutes.ts`.
- **Usage and cost**: `usage/usage.ts`, `engine/planUsage.ts`, `engine/claude/claudePlanUsage.ts`, `engine/codex/codexPlanUsage.ts`, `usage/accountsStore.ts`, `usage/accountFolder.ts` (checks an existing login folder added by path), `usage/accountLogin.ts` (browser sign-in and the read-only status command, run with no window), `usage/signInUrl.ts` (the sign-in link a login prints), `usage/accountStatus.ts` (who is signed in, in memory only), `usage/foundFolders.ts` (login folders in the home folder, by name only), `engine/claude/claudeAuth.ts` (`claude auth login` and `claude auth status --json`), `usage/accountUsage.ts`, `usage/limitsFile.ts`, `usage/dailyTokens.ts`, `usage/spending.ts`, `usage/tokenReadout.ts`, `usage/costReadout.ts`, `usage/resources.ts`, `usage/resourceUsage.ts`, `usage/accountRoutes.ts`, `usage/spendLimitRoutes.ts`.
- **Leftover processes**: `processes/leftovers.ts`, `processes/leftoverState.ts`, `processes/processList.ts`, `processes/processTree.ts`, `processes/treeKill.ts`, `processes/leftoverRoutes.ts`.
- **Shell and launching**: `shell/shellCommand.ts` (`!command`), `shell/shellRoutes.ts`, `shell/shellRuns.ts`, `shell/shellFolders.ts`, `shell/openPath.ts`, `shell/vsCode.ts`, `shell/programPath.ts`, `shell/programLaunch.ts`, `shell/terminalWindow.ts` (opens a terminal window for an account's "Sign in").
- **Updates**: `updates/updateCheck.ts`, `updates/update.ts` (checkout), `updates/npmUpdate.ts` (`npm i -g` install), `updates/selfUpdate.ts` (update when idle), `updates/updateRunner.ts`, `updates/updateRoutes.ts`, `updates/distBackup.ts`, `updates/heldPrompts.ts`, `updates/changelogRoutes.ts`.
- **Setup**: `settings/setupChecks.ts`, `settings/miseShim.ts` (mise shims with no tool installed), `settings/setupRoutes.ts`, `settings/firstRunStore.ts`, `engine/claude/installHook.ts` (removes old hook entries), `engine/claude/claudeSettingsRead.ts` (read only).
- **Extensions (beta)**: `extensions/extensions.ts`, `extensions/extensionRoutes.ts`, `extensions/extensionRunner.ts`, `extensions/extensionActions.ts`, `extensions/builtInExtensions.ts`, `extensions/integrationGrants.ts`, `extensions/startedAgent.ts`.
- **Phone**: `phone/deviceListener.ts`, `phone/deviceGate.ts`, `phone/deviceStore.ts`, `phone/pairing.ts`, `phone/phoneRoutes.ts`, `phone/privateAddress.ts`.
- **People**: `lead/people.ts`, `lead/peopleRoutes.ts`, `lead/personJob.ts`.
- **Previews**: `previews/previewServer.ts`, `previews/htmlPreview.ts`, `previews/mdPreview.ts`, `previews/designPages.ts`, `previews/aboutLinkPaths.ts`, `previews/htmlPreviewRoutes.ts`, `previews/mdPreviewRoutes.ts`, `previews/designPageRoutes.ts`.
- **Settings and look**: `settings/settingsStore.ts`, `settings/settingsService.ts`, `settings/profile.ts`, `settings/customThemes.ts`, `settings/themeDraft.ts`, `settings/styleNotes.ts`, `settings/providersStore.ts`, `settings/connectionsStore.ts`, `settings/voiceModels.ts`; routes `settings/settingsRoutes.ts`, `settings/profileRoutes.ts`, `settings/themeRoutes.ts`, `settings/providerRoutes.ts`, `settings/connectionsRoutes.ts`, `settings/voiceRoutes.ts`, `settings/styleNotesRoutes.ts`.
- **Redaction and reports**: `core/redactText.ts`, `core/keyShapes.ts`, `core/reportRedact.ts`, `core/bugReport.ts`, `core/bugReportRoutes.ts`, `core/errorLog.ts`.

Elsewhere:

- `src/shared/`: pure types and logic used by both server and page (`types.ts`, `digest.ts`, `agentGuidance.ts`, `wakeDecision.ts`, `permissionMode.ts`, ...).
- `src/hook/`: Claude Code hook scripts, Node built-ins only. Live: `guard-hook.mjs`, `worktree-hook.mjs`, `queue-hook.mjs`, `compact-hook.mjs`. The others are no-ops kept for old settings.
- `web/src/`: the React page (`main.tsx`, `App.tsx`, `PhoneApp.tsx`); it polls `/api/state` (`useServerState.ts`) and calls `/api/*` (`api.ts`).
- Voice, in the page: two Web Workers on the same transformers.js and `/ort/` runtime files. `voiceWorker.ts` (Whisper, voice input, page side `voiceEngine.ts`) and `ttsWorker.ts` (Kokoro, reads the lead's replies aloud, page side `speech.ts`; started only on a Read aloud click with the Kokoro voice chosen). The browser's own voice (`speechSynthesis`) needs no worker. Speech text, word list and voice choice are pure: `src/shared/spokenText.ts`, `src/shared/voiceWords.ts`, `web/src/speechText.ts`, `web/src/speechChoice.ts`. The misaki dictionaries for Kokoro ship in the package (`web/public/voice/`, built into `dist/web/voice/`).
- Talk mode (beta), in the page: `useTalk.ts` (one session for the Lead page, kept by `App.tsx` so it goes on when the first message turns the empty page into the chat) carries out the pure loop in `talkLoop.ts` (listening, transcribing, sending, waiting, speaking); `TalkButton.tsx` shows it in the chat's box and on the empty Lead page. Pause detection on the mic's loudness is `pauseDetect.ts`; what to say of the answer is `talkSpeech.ts` and `talkAnswer.ts` (polls `GET /api/lead/talk` every 300 ms, `lead/talkRoutes.ts`); the voice reads a `sentenceFeed.ts` as it fills (`speakFeed` in `speech.ts`); turn times stay in this browser (`talkTimes.ts`). A talk message is a normal send with `talk: true`: `engine/sendPath.ts` adds the note from `src/shared/talk.ts` on the wire and stores the owner's words marked talk. The engine's `prompt` returns which turn answers it (`TurnTicket`). Where the adapter has `answersById` (Claude: each message goes with a uuid that Claude Code echoes as `user_message_uuid(s)` on the turn that answers it, including a message picked up mid-turn), it is matched by id; otherwise turns are counted, and a run that stays quiet after a turn while something still waits settles (`SETTLE_MS`, 8 s), so a folded message gets nothing rather than a later reply. The last 5 ended turns are kept; `talkRoutes.ts` keeps it per talk message in memory, and `engine.turnSaid()` gives that turn's draft, then its reply, never an earlier turn's. With Talk on, the lead's runs start with the adapter's `draftArgs` where it has them (Claude: `--include-partial-messages`); the run state keeps the running turn's text so far (`draft`). The stored reply still comes whole at turn end.
- `scripts/`: `release.ts` / `releaseLogic.ts` (`pnpm release`, releases and preview builds), `publishPlan.ts` (the npm version and tag for the publish workflow), `screenshots/` (README shots from the demo) and `misakiData.ts` (writes the compacted misaki dictionaries into `web/public/voice/`), `kokoroSpike/` (dev only, voice mode phase 0: downloads Kokoro into a folder outside the repo and measures it on `web/dev/kokoro-spike.html`, which the app never loads; the pure parts are `src/shared/kokoro*.ts` and `spokenText.ts`).

## Processes

- **Supervisor** (`got6` from a terminal, `cli/supervisor.ts`): a tiny parent that forks the server in the same console and hands it the session key and old port over IPC. It starts the server again when it exits with code 75 (after an update), at most 3 times a minute; any other exit ends it.
- **Server** (`main.ts` `start`): one Node process on `127.0.0.1`, first free port from 4517. It writes `server.json`, polls the engine every 2 s, and owns every agent. A parent that passes `--exit-with-stdin` gets no supervisor; the server stops when its stdin closes.
- **Engine runs**: one child process per agent, lead included (`claude -p` with stream-json, `codex app-server`, `agy`, `kimi acp`, `grok agent stdio`), started by `engine/processEngine.ts` with an argument array, no shell. A run lives across turns. It stops when the owner ends or switches the agent, when it hibernates after 60 idle minutes, or when the server exits (`engine.stopAll()` in an exit handler). Its session stays; the next message resumes it.
- **Hooks**: Claude Code starts them as children of a run, from inline `--settings` given per run. Each reads `server.json` (in `GOT6_HOOK_HOME`) and posts to `/api/hook/*` with the hook token. Got6 down means allow (except folder-space guards).
- **Account sign-in** (multiple accounts, beta): Settings > Accounts' "Sign in" runs the adapter's `login` command (`claude auth login`) with the account's env, no window, input closed, output piped and read only for the sign-in link; one per account, stopped after 5 minutes, when the account is removed, or when Got6 exits. "Who is signed in" runs the adapter's `authStatus` command (`claude auth status --json`), at most once a minute per folder. Both from `usage/accountLogin.ts`.
- **Other children**: `!command` shells, worktree setup commands, extension commands, `git`, `gh`, update steps. Leftovers from agents' own commands are tracked in `processes.json` and stopped by rule (`processes/leftovers.ts`).

## Where state lives

- **Data folder** (`GOT6_HOME`, default `~/.got6`): `server.json` (port and hook token, mode 600, removed on exit), `messages.jsonl`, `managed.json`, `engine-sessions.json`, `engine-spaces.json`, `spaces.json` (also each space's workflow pack and a one-time seed marker), `groups.json`, `read-state.json`, `agents.json`, `worktrees.json`, `folder-agents.json`, `repos.json`, `settings.json`, `profile.json`, `lead-desk.json`, `lead-wake.json`, `lead-done.jsonl`, `agent-steps.json`, `schedule.json`, `held-prompts.json`, `gate.json`, `pr-snapshots.json`, `limits.json`, `accounts.json`, `providers.json`, `trusted-orgs.json`, `phone-access.json`, `people.json`, `themes.json`, `style-notes.txt`, `processes.json`, `first-run.json`, `decision-hashes.json`; folders `activity/`, `notebooks/`, `images/`, `engine-runs/`, `shell/`, `decisions/`, `people/`, `accounts/`, `extensions/`, `extension-data/`, `voice-models/` (Whisper and Kokoro files by `<repo>/<revision>/`, from `src/shared/voiceManifest.ts`).
- **Workspace** (`GOT6_WORKSPACE`, default `~/Got6`): one shared clone per GitHub repo at `<org>/<repo>`; plain spaces at `spaces/<slug>` with `SPACE.md` and `DECISIONS.md` (the lead's desk is one).
- **Worktrees**: inside the repo's main checkout at `.claude/worktrees/<name>` on a new branch, recorded in `worktrees.json` and removed when the agent ends and nothing would be lost.
- **In memory only**: who is signed in to each account (email, plan, expiry; never the org or the raw output), the state of a running account sign-in (never its link or output), session key, run tokens, one-time sign-in keys, pairing code, the lead's held sends (`lead/leadQueue.ts`), today's token counts, each run's draft and the turn each recent talk message waits for (Talk mode).
- **In the browser** (localStorage): voice and read-aloud picks, and the last 10 talk turns' times (`got6.talkTimes`).

## One task, end to end

1. The owner types to the lead. `messages/messageRoutes.ts` → `engine/sendPath.ts` stores the prompt and, under the shared guard on a fresh snapshot, `engine.prompt()` writes one stream-json line to the lead's run.
2. The lead calls `start_agent` or `send_task` on Got6's MCP endpoint (`permissions/permissionRoutes.ts`, tools from `lead/leadTools.ts`). `lead/leadAgents.ts` calls the owner's own start route in-process (`http/app.ts` `ownRoute`, marked with the lead header); `lead/leadSend.ts` sends once through the normal send path, marked as from the lead.
3. The agent's run starts in its worktree (`worktrees/worktreeStart.ts`), or in the main checkout and enters one before its first write. For Claude runs, hooks hold writes until then (`guard-hook.mjs`), set the worktree up (`worktree-hook.mjs`) and, when the Settings switch is on, queue heavy commands (`queue-hook.mjs`).
4. A tool call that needs approval goes to the permission prompt tool; `permissions/permissions.ts` holds it and the page shows a card (`PermissionAsks.tsx`). Only the owner's page answers (`/api/permissions/:id`); timeout or a stopped agent means deny.
5. At a milestone the agent ends its reply with a five-line `Digest:` block (asked for in `src/shared/agentGuidance.ts`, given to Claude runs with `--append-system-prompt`, parsed in `src/shared/digest.ts`). `engine/engineReplies.ts` stores the reply.
6. On the next poll `lead/leadWake.ts` sees a reply to the lead's task and, when the lead is idle, types one nudge that carries each reply's digest inline (else the first 500 characters), so no `read_reply` is needed. At most one nudge a minute and 20 an hour.
7. The lead answers the owner in its own chat.

## Trust boundaries

- **Browser and session gate** (`http/sessionGate.ts`): every request needs Host `127.0.0.1`/`localhost`, same origin, the `x-standup` header on `/api/*`, and the session cookie. The key comes from a one-time link (60 s) printed to the starting terminal or opened by `got6 open`. Settings, permissions, updates, trust and providers refuse the lead's in-process calls (`core/leadHeader.ts`).
- **Hook token**: random per start, in `server.json` (agents can read it). It only opens `/api/hook/*` and `/api/open-request`, which never return a key.
- **Permission MCP** (`permissions/permissionMcp.ts`, `permissions/permissionHost.ts`): a token per run, in memory and that run's environment only; the config file in `engine-runs/` holds a `${GOT6_MCP_TOKEN}` reference. The pane comes from the token, so an agent can only ask for itself. A request with an `Origin` header is refused.
- **Phone listener** (`phone/deviceListener.ts`, `phone/deviceGate.ts`): opt-in second server on a private address only. A request counts as a phone's by the socket it arrived on. Before pairing only the page and the pair call; after, a short allow-list (messages to the lead, jobs, Decision answers). Device tokens are stored as SHA-256 hashes.

See `docs/security.md` for the threat model and `docs/engines.md` for each engine.

## Open questions

- Only Claude runs are told Got6's guidance (`src/shared/agentGuidance.ts`), so only they are asked for the `Digest:` block. Codex gets the base text on its session start but does not send it until its `developerInstructions` field is confirmed (TODO in `engine/codex/codexAppServer.ts`); Kimi, Grok and Antigravity have no system-prompt channel. The lead gets none.
- `docs/engines.md` names Antigravity, Codex and Kimi but not Grok.
