# The engine

Got6 runs every agent itself: the official `claude` binary in print mode, one process per agent, owned by Got6. Google Antigravity CLI (`agy`) and OpenAI Codex (`codex app-server`) and Kimi Code (`kimi acp`) run the same way, as betas (see [Antigravity (beta)](#antigravity-beta), [Codex (beta)](#codex-beta) and [Kimi Code (beta)](#kimi-code-beta)). There is no terminal and no other engine.

## The interface

`src/server/engine/engine.ts` defines `Engine`, everything the core asks of the thing that runs agents. `src/server/engine/processEngine.ts` implements it.

| Method | What it does |
| - | - |
| `snapshot()` | Every space and agent now (ids, name, kind, status, session id, folder), or null |
| `prompt(paneId, text)` | Writes one user message to the agent; starts or resumes its process when none runs |
| `stopRun(paneId)` | Ends the agent's process, keeping its session; its next message resumes it |
| `createWorkspace(label, cwd)` | New space (a record only) |
| `createTab(workspaceId, cwd, label)` | New empty slot for an agent |
| `startAgent(name, kind, paneId, args?)` | Starts an agent in that slot |
| `renameWorkspace`, `renameTab` | Rename a space or an agent |
| `closeTab`, `closeWorkspace` | End an agent or a space |

The ids are still called `paneId`, `tabId` and `workspaceId`; they are Got6's own.

The engine only carries out a step. The rules stay in the core: every change decides on a fresh `snapshot()` under the shared guard, checks it is still the same agent, and never types twice.

Status, replies, usage, sub-agents and notes come back through `EngineEvents` (`src/server/engine/engineEvents.ts`) and are stored by `src/server/engine/engineReplies.ts`. No Claude Code hook reports them.

## How it runs Claude

```
claude -p --input-format stream-json --output-format stream-json --verbose [--resume <session id>] --permission-mode <mode>
  --mcp-config <data folder>/engine-runs/<random>.json --permission-prompt-tool mcp__got6__approve [--model <model id>] [--effort <level>]
```

- Flags, from the [CLI reference](https://code.claude.com/docs/en/cli-reference): `-p` (non-interactive), stream-json both ways (`--verbose` is needed with stream-json output), `--resume <id>`, `--mcp-config` and `--permission-prompt-tool` (see Allow and Deny). See also [Run Claude Code programmatically](https://code.claude.com/docs/en/headless).
- `--permission-mode` from the space's setting (Settings tab, "Permissions"): Auto (`auto`, the default), Ask (`default`) or Edits (`acceptEdits`). Read at each start and resume. Never `--dangerously-skip-permissions`.
- `--model`: the model picked at start, or switched to since (see Model switch). Passed at start and again on each resume. The flag mapping lives in the Claude adapter (`models.startArgs`).
- `--effort`: the effort level picked at start, or switched to since (low, medium, high, xhigh, max; none means Claude's default). Passed like `--model` (`efforts.startArgs`).
- Attached images (2026-12-01): an image sent to an agent is copied into that agent's own folder, `<data folder>/images/agents/<key>/` (`<key>` is its pane id in lower-case hex: no separators, no `..`, no two agents differing only in case), and the prompt names that copy. Each run gets one read-only rule in `--allowedTools`: the lead for the whole attachments folder (`<data folder>/images`, every agent's folder and the older flat images, since it reads all of the owner's chats), any other agent only for its own folder, e.g. `Read(//c/Users/<user>/.got6/images/agents/77313a7031/**)`. The folder is made before the run starts (the rule is fixed then). Older images stay in the flat folder: only the lead reads them without asking. `GOT6_HOME` is respected. Rule form, e.g. `Read(//c/Users/<user>/.got6/images/**)` on Windows or `Read(//home/<user>/.got6/images/**)` elsewhere ([permission rules](https://code.claude.com/docs/en/permissions): gitignore syntax, `//` for an absolute path, Windows paths in POSIX form with a lower-case drive). Read only and that folder only: no Edit or Write rule, no `--add-dir`. A path it can't write safely (relative, or with a comma) gets no rule, and reading an image then asks as before (`claudeReadFolderRule`).
- Started with `spawn` and an argument array, no shell, in the space's home folder. The environment is inherited, minus any variable that holds Got6's own keys: Got6 never stores, logs or sends a login token anywhere but Anthropic (it reads each account's login read-only to fetch its usage from Anthropic's usage endpoint). An API provider key (beta, see "API providers") is a different thing: it goes only into the environment of that provider's agent process, and is never stored, logged or shown. Not `--bare`, so the owner's login, hooks, skills and `CLAUDE.md` load as in a terminal.
- Trimmed lead (Settings, on by default): the lead's runs also get `--setting-sources user` (no project or local settings) and `--disable-slash-commands` (no skills or commands), so each turn carries less. It keeps the owner's claude.ai connectors and MCP servers, and its helpers share them. "Lead uses my connectors" off adds `--strict-mcp-config` and `ENABLE_CLAUDEAI_MCP_SERVERS=false`: only Got6's own MCP server, nothing for its helpers either; it then sends connector work to an agent. Read at the lead's next start. Only a Claude lead reads the switch, and only while Trimmed lead is on: on a provider there are no claude.ai connectors (assumed) and it still drops the MCP servers of the Claude Code config; a Codex lead ignores it (its own MCP servers are always off). Settings shows the note for what runs the lead now (`leadConnectorsNote` in each adapter, sent as `connectors` by `GET /api/lead-desk/engine`). A trimmed lead's command list is not kept for its kind.
- Each message is one stream-json user line on stdin, written once, never retried. Every message carries Got6's short reply instruction in its text; a bare `/command` goes exactly as typed. `/model`, `/effort`, `/rename` and `/clear` never go: Got6 does them itself (the switch, its rename, and `/clear` ends the session and starts a new run without `--resume`, in the agent's worktree when it has one).
- Talk mode (beta): while it is on, the lead's run also gets `--include-partial-messages`. Its `stream_event` lines only grow the running turn's draft (main conversation only); replies, usage and "What it did" come from the same lines as without it. Each message goes with a `uuid` (Got6 makes one per send); Claude Code names the messages a turn answers as `user_message_uuid` / `user_message_uuids` on the turn's first reply and on the result ([docs](https://code.claude.com/docs/en/agent-sdk/typescript#user_message_uuid)), so Talk follows the right turn. A message picked up mid-turn is documented to be named on the next reply too; in real runs of 2.1.348 only the result named it. A version that echoes nothing is counted instead (turns still to end per run, settled after 8 s of quiet).
- Taken in (2026-12-16): for each message sent with a `uuid`, Claude Code also prints `{"type":"command_lifecycle","command_uuid":"<uuid>","state":"queued|started|completed"}`, with no extra flag. `started` comes when it takes the message in: at once when idle, between tool calls when busy (one real run on 2.1.348: sent at 3.5 s into a turn, started at 7.1 s, result at 25.1 s). That sets the chat's ✓✓ (`reportsPickup`, see "Check marks"). We have not found it documented, so a version may drop it: ✓✓ then comes with the result that names the message, and a version that echoes nothing either keeps the older rule from its first finished turn on.
- Stdout is read line by line (a line over 8 MB is skipped; unknown types are ignored). `system/init` gives the session id (stored in `engine-sessions.json` for `--resume`) and model; main-conversation `assistant` text and its `usage` (context in use); `result` ends the turn: its text becomes the reply (stored once, by the result's `uuid`), `total_cost_usd` and `modelUsage[model].contextWindow` go to the usage tracker, and status goes back to idle.
- Connectors: `system/init`'s `mcp_servers` give the sources an agent has (names never kept), kept per agent: Settings > Agents > Advanced > Connections shows each source at its best over a kind's agents, and the lead's `status` shows each agent's own. A server still `pending` counts as connecting; while any is, Got6 asks again after 15 s, at most 3 times per run, with the `mcp_status` control request the Agent SDK's `mcpServerStatus()` sends (`{"type":"control_request","request_id":"got6-mcp-status-<n>","request":{"subtype":"mcp_status"}}`), and reads only the `control_response` to its own ids. An agent that never answers keeps its last report. If Got6 itself was started with `ENABLE_CLAUDEAI_MCP_SERVERS` off, Settings > Agents > Advanced > Connections and the lead's status say so.
- Sub-agents come from the task events: `system/task_started` with `task_type: "local_agent"` starts one, named by the `description` of the Agent call; it ends on `task_notification`, a `task_updated` with status `completed`/`failed`/`killed`, or the `tool_result` of a foreground call. A reply written while sub-agents still run is marked interim.
- `rate_limit_event` leaves one note when its `status` turns `allowed_warning`. `rejected` counts when the turn ends with an error: the agent then waits and goes on by itself after the reset (below). The reset comes from `resetsAt` (read as seconds, or ms when that large) and `rateLimitType`; both are undocumented and not yet seen on a real refusal, so without them Got6 looks at the plan usage now and then. `isUsingOverage` means it goes on, so that is only a warning. The 5-hour and weekly windows come from the plan usage poller (`src/server/engine/claude/claudePlanUsage.ts`).
- Going on after a usage limit (`engine/limitWait.ts`, on by default in Settings): a minute after the reset the agent gets what was held for it, else one short carry-on message; agents go 20 seconds apart. Refused again: the new reset, or a wait that grows from 15 minutes to 4 hours. Only Claude and Codex report their limit. Antigravity, Kimi and Grok don't, so they stop with an error as before. An agent on an API provider gets a note and does not go on by itself.
- Ending an agent closes stdin and kills the process tree (`taskkill /T /F` on Windows, the process group elsewhere). A process that ends on its own leaves a note; the agent stays listed (status unknown) and its next message resumes its session in a new process.
- When Got6 exits, every agent process it started is stopped with its tree. Sessions and chat stay; after the next start a message resumes each with `--resume`. A hard kill of Got6 itself can still leave them running.
- Start on an existing session: the start route's `resume: { sessionId }` runs `claude --resume <id>` for a new agent, only for Claude (the adapter's `resumeSession`; the other kinds answer `422 no_resume_support`, Codex later). The id must match Claude's id shape, be held by no agent in the fresh snapshot (`409 session_in_use`) and exist as `<id>.jsonl` under some folder of `projects/` in the agent's account folder (the account the new agent would get; on the usual login its own folder, also when an added account is the default); otherwise `422 session_not_found`. Checked on 2.1.347: `--resume` finds the id across project folders from any cwd and appends to the original file, and a missing id prints "No conversation found with session ID: ...", so nothing is copied. A start on a session never moves accounts (no fallback). Unconfirmed: when `system/init` arrives with no first message; the id is stored from the start.
- Up to 6 agents run at once (`MAX_RUNNING`). A seventh start or resume is refused with a note.
- Spaces are Got6's own records (`engine-spaces.json`).

`claude` must be on `PATH`. Got6 starts it with no shell, so on Windows it looks for `claude.exe` first, then for an npm `claude.cmd` shim and runs the program the shim names (`bin/claude.exe`, or an older `cli.js` with Got6's Node). A `.cmd` it cannot read that way is never run (`engine/claude/claudeLaunch.ts`). Setup's claude check uses the same lookup, so it only passes when Got6 can start claude. A start that fails with ENOENT says whether the agent's folder or the program is missing, and how to install it.

## Antigravity (beta)

Built from Google's docs (read 2026-11-29); not yet run against the real CLI. Code: `src/server/engine/antigravity/antigravityHeadless.ts`, `src/server/engine/antigravity/antigravityProgram.ts`, the `antigravity` entry in `src/server/engine/adapters.ts`. Tests use `tests/fixtures/fake-agy.mjs`.

```
agy --input-format stream-json --output-format stream-json --disable-slash-commands [--conversation <id>]
  --mode <mode> [--sandbox] [--add-dir <folder>]... [--effort <level>]
```

- Docs: [headless](https://antigravity.google/docs/cli/headless), [CLI reference](https://antigravity.google/docs/cli/reference), [modes](https://antigravity.google/docs/cli/modes), [install](https://antigravity.google/docs/install?tab=cli), [getting started](https://antigravity.google/docs/getting-started?tab=cli), [MCP](https://antigravity.google/docs/mcp).
- One process per agent takes many user lines on stdin (`{"event":"user","message":{"content":"..."}}`), one `result` per turn. No `-p`: its prompt is dropped in this mode. No control requests: they end the session.
- Read from stdout: `init` (conversation id), `step_update` (tool steps for "What it did", logged when `DONE`; sub-agents from `subagent_info`), `result` (the reply is `response`; `status` other than `SUCCESS` is an error; usage is cumulative per process, so each turn logs its own share). No cost and no context window are reported.
- Permission mode: Ask → `--mode default`, Edits → `--mode accept-edits`, Auto → `--mode auto`. The read-only lead → `--mode plan --sandbox`. Never `--dangerously-skip-permissions`.
- No Allow / Deny cards. Headless `agy` soft-denies anything that needs approval and goes on; its stderr notice becomes Got6's "Blocked, needs you" note. A stderr "authentication required" becomes a note on how to sign in.
- Auto needs `agy`'s terminal sandbox and a personal account. On Windows that means Windows 11 24H2 with the August 2026 update or later; elsewhere `agy` warns and runs in default mode.
- Worktree: `agy` has no worktree flag, so Got6 makes the agent's worktree itself before the start (branch `worktree-<name>` in `.claude/worktrees/<name>`, `.worktreeinclude` files copied, the space's setup command run) and starts `agy` in it. It is recorded and cleaned up like any other. If Got6 can't make it, the agent does not start; it never starts in a managed space's main checkout. "Start in main checkout" does not apply to it.
- Spaces as folders: it starts in the space folder like Claude, but gets no repos there yet: asking for a worktree needs Got6's MCP tool.
- If `agy` refuses `--mode default`, an Ask agent doesn't start and the note says "Antigravity refused the Ask mode; pick Edits or Auto for this space."
- Found on `PATH`, else in its install folder (`%LOCALAPPDATA%\agy\bin` on Windows, `~/.local/bin` elsewhere); started without a shell. "Antigravity" shows in New agent only when `agy` is found.
- Sign-in is `agy`'s own (OAuth in the OS keyring, or `AGY_ADC_AUTH=true`, or `GEMINI_API_KEY` with `modelProvider` `gemini`). Got6 never reads it; the setup check says "sign-in can't be checked" unless one of those variables is set.
- Left out for now: models (`agy models` lists them; none is passed, so `agy`'s default applies), plan usage (headless reports only tokens), images, slash commands, Got6's MCP tools (the docs only read MCP servers from the user's or the workspace's `mcp_config.json`, which Got6 doesn't write).

To check on a real install:

- `--mode default` is accepted (the reference lists only `accept-edits`, `auto` and `plan`). If not, Ask agents fail to start with the note above, and Ask needs another way to pin default mode.
- The wording of the soft-deny stderr notice, and that it comes before the turn's `result`.
- `--conversation <id>` with stream-json input resumes the conversation, and `init` carries the same id.
- `--disable-slash-commands` makes a typed `/command` plain text instead of ending the session.
- `step_update` and `result` fields as read above (`tool_info`, `usage`, `error`), and whether sub-agents' own steps appear in the stream.
- A worktree the workspace has not trusted yet does not stop a headless run.
- `--mode plan` really keeps a read-only job from editing.

## Codex

Fully supported. Built from OpenAI's docs and the `codex` source (read 2026-11-29), then run against the real CLI (0.178.0, and 0.179.0 for the builder runs in [engine-runs/codex-0.179.0.md](engine-runs/codex-0.179.0.md); the criteria table is at the end of this section). Code: `src/server/engine/codex/codexAppServer.ts` (arguments and the protocol session), `src/server/engine/codex/codexCommands.ts` (skills as `/` commands), `src/server/engine/codex/codexPlanUsage.ts` (sign-in and plan windows), `src/server/engine/codex/codexSessions.ts` (history from its own session file), the `codex` entry in `src/server/engine/adapters.ts`. Tests use `tests/fixtures/fake-codex.mjs`.

```
codex -c sandbox_mode="read-only" -c approval_policy="<policy>" [-c model="<id>"] [-c model_reasoning_effort="<level>"]
  [-c sandbox_workspace_write.writable_roots=[] -c sandbox_workspace_write.exclude_tmpdir_env_var=true -c sandbox_workspace_write.exclude_slash_tmp=true] app-server
```

- Docs: [app-server](https://learn.chatgpt.com/docs/app-server), [models](https://learn.chatgpt.com/docs/models). Method names and shapes from `codex-rs/app-server-protocol/src/protocol/common.rs` and `v2/*.rs` in [openai/codex](https://github.com/openai/codex). app-server is marked experimental by OpenAI.
- A protocol agent: JSON-RPC over stdio, one object per line, no `jsonrpc` field (as the docs show). `initialize` → `initialized` → `thread/start {cwd}` (or `thread/resume {threadId}` with the saved thread id) → `turn/start {threadId, input:[{type:"text"}]}` per message. A message sent before the thread is there, or while a turn runs, waits and goes once.
- Settings go as root `-c` config overrides before `app-server` (app-server loads them). Never `danger-full-access`, never `--dangerously-bypass-approvals-and-sandbox` or `--yolo`; the merge drops any other sandbox value and keeps the strictest one given.

| Space mode | each turn's sandbox | approval_policy |
| - | - | - |
| Auto | workspace-write | on-request (Codex asks when it needs more than the sandbox) |
| Edits | workspace-write | on-request (`untrusted` is on the wire, but the docs call it unsupported for app-server) |
| Ask | read-only | on-request |

- The owner's own Codex rules (`$CODEX_HOME/rules/*.rules`) with `decision="allow"` count as the owner's permission in every mode: such a command runs outside the sandbox with no card, also in Ask (seen with 0.178.0; there is no switch for one run). So a read-only run stays refused for Codex.
- Folder trust: a thread that may write makes Codex save the repo (a worktree's main checkout) as `trusted` in the owner's `config.toml`, which also turns on that repo's own `.codex` settings, MCP servers and hooks. Got6 doesn't decide that for the owner, so every thread starts and resumes `read-only`, and in Auto and Edits each `turn/start` carries a `sandboxPolicy`: `workspaceWrite`, no other writable root, temp folders off, and the owner's own `network_access`. Codex then saves nothing, the repo's `AGENTS.md` is still read, and its `.codex` settings load only if the owner trusted the repo in Codex. Checked with the real CLI (0.178.0, a fake model server, Linux) on a start, a resume and for a sub-agent: writes worked in the worktree and were refused in the main checkout and the temp folders.
- The approval policy also goes in `thread/start` and `thread/resume`. The reply must show a `readOnly` sandbox, an `approvalPolicy` at least as strict as asked, and in Auto and Edits the agent's own folder as `cwd`; if not, or if one is missing, Got6 sends nothing and ends the run with a note saying what Codex reported.
- The read-only lead doesn't start for Codex: it can't turn off the owner's own MCP servers for one run. (The engine now refuses a read-only run for any kind without read-only arguments.)
- Integration start limits are all refused for Codex; config overrides, sandbox, approval, profile and bypass flags are named so a later allow-list can't let them through.
- Got6's base guidance goes in `thread/start` as `developerInstructions`. Checked with the real CLI (0.178.0, a fake model server): it reaches the model once and stays after a resume; on `thread/resume` the field is ignored, so Got6 doesn't send it there, and threads made before this never get it. It replaces the owner's `developer_instructions`, so Got6 first asks Codex for that one value (`config/read`) and puts it before its own text. If Codex won't say, Got6's text is left out and "What it did" notes it.
- Approvals: `item/commandExecution/requestApproval`, `item/fileChange/requestApproval` and `item/permissions/requestApproval` show Got6's usual Allow / Deny card. Everything Allow grants comes first, in plain words: a network host, extra permissions (network, read and write paths), and a file change's `grantRoot` ("Allow also lets it write anything in ... for the rest of this session"); then the command, its folder and reason, or the files. Allow answers `{"decision":"accept"}` for this call only, never `acceptForSession` (or the asked permissions, for this turn only); Deny, a timeout or a stop answers `decline` (or no permissions) and the turn goes on.
- A request with a field Got6 doesn't know (every field of each request is listed from `v2/item.rs` and `v2/permissions.rs`), an unknown command kind, or no one-time `accept` among its decisions is declined without asking, with a note. Other server requests get an error answer.
- Card text (every kind, not just Codex) shows bidi, zero-width and control characters as `[U+XXXX]`.
- Read from notifications:

| Codex | Got6 |
| - | - |
| `thread/start` / `thread/resume` reply: `thread.id`, `model` | session id (for resume) and model |
| `item/completed` `agentMessage` | text; the last one is the reply |
| `item/started` / `item/completed` `commandExecution`, `fileChange`, `mcpToolCall`, `dynamicToolCall`, `webSearch`, `imageView` | "What it did" tool steps and results |
| `collabAgentToolCall` `spawnAgent` / `agentsStates` | sub-agents start and end (any still listed end with the turn) |
| `subAgentActivity` `started` / `completed` / `interrupted` (0.178.0), the sub-agent's own `turn/completed` | a sub-agent starts (once per `agentThreadId`, with either form) and ends; a new `turn/started` on its own thread counts it again; it can outlive the agent's turn, so it is left running at the turn's end and ended by these or by the process's exit |
| `thread/tokenUsage/updated` `last.inputTokens`, `modelContextWindow` | context in use |
| `account/rateLimits/updated` `primary` / `secondary` | 5-hour and weekly usage bars (by window length), and the reset time when the limit stops a turn |
| `thread/tokenUsage/updated` `total` | the turn's tokens: the change in `total` over the turn, so a turn with several model calls counts them all (input minus cache reads, output, cache reads); `last` is the fallback |
| `turn/completed` `status`, `error` | turn end, reply, usage step; no cost is reported |
| `error` | an error step; `unauthorized` says to run `codex login`, `usageLimitExceeded` marks the limit reached, and the agent goes on by itself after the reset; `willRetry` errors are not shown |
| `account/rateLimits/read` reply (sent once the thread is there) | the usage bars before the first turn; a refusal is ignored |

- Worktree: Codex has no worktree flag, so Got6 makes it (as for Antigravity) and starts Codex in it.
- Models: the ones the docs list for `-m` (gpt-6.2-astra, gpt-6.2-sol, gpt-6.1-sol, gpt-6.1-terra, gpt-6-luna); effort low to max (`model_reasoning_effort`).
- `/` commands: skills in `.agents/skills` (working folder up to the repo's top) and `~/.agents/skills`; a typed `/name` goes to Codex as `$name`. `/model` and `/new` (or `/clear`) are Got6's own.
- Got6's MCP tools: every Codex agent run gets the agent tools (`ask_owner`, `attach_repo`, `record_decision`, `report_steps`, `report_gate`), never the lead's. They go as `-c mcp_servers.got6.url=...` and `bearer_token_env_var=GOT6_MCP_TOKEN`: the token is only in Codex's environment, never in an argument, and it is kept from Codex's commands and its sub-agents'. `shell_environment_policy.set.GOT6_MCP_TOKEN=""` blanks it for the whole process. Each thread start and resume also excludes every `GOT6_*` variable: an exclude would replace the owner's own list, so Got6 first reads theirs (`config/read`) and sends both, in the style they use (`exclude` or `filters`; Codex refuses a mix). If theirs can't be read, it is left as it is and only the blank token stands. Checked with the real CLI (0.178.0). `enabled_tools` shows the model only those five; the endpoint serves lead tools to the lead's pane alone, whatever the token. The four tools Claude agents also have without an ask (`ask_owner`, `attach_repo`, `record_decision`, `report_steps`) are set `approval_mode="approve"`; `default_tools_approval_mode="prompt"` makes every other one (today `report_gate`) ask, on the card below, as it does for Claude. The tools come with each process, so a resumed thread has them too; but it ignores new `developerInstructions`, so a thread made before this has the tools and not the text about them. Codex still can't work in a plain space folder (no guard hooks), so no worktree tool. A Codex lead is the held lead below.
- **Codex as the lead (held, by design).** Held is the supported way for Codex to lead, and the 1.0 answer to "can it lead?": it can't run a shell or edit files itself, because it can't turn off the owner's own tools and MCP servers for one run (`leadIsHeld`, `heldLeadArgs` and `canLead` in `adapters.ts`; `codex/codexLead.ts`). Checked again in `tests/server/codexLead.test.ts`, not re-run with the real CLI on 0.179.0. Codex can lead, but held: no shell, no file edits, and project files only through Got6's `read_file`, `list_files` and `search_files`. Tried signed in with Codex 0.178.0 on Linux (GPT-6 Luna, low effort): it starts, resumes after a restart, reads through `read_file`, uses `status`, and gets ✓✓ per message; asked to run a command it had no tool for it, and three patches were refused with nothing written. With `run_command`, Allow ran git and Deny ran nothing; it also started an agent, sent it a task once and was told when it was done. Its sub-agents, signed in too: a sub-agent had no command tool (called by name, each was missing), its patch was declined with nothing written, its `run_command` showed the same card (nothing ran before the answer, Deny ran nothing, Allow ran it once), and a stand-in MCP server in the config was off for it as for the lead. Tried with the real CLI and a fake model only: an owner `allow` rule (it runs a command unasked for an ordinary agent, and does nothing for the lead, on start and resume). Not tried: a sub-agent's own sub-agent, macOS and Windows.
  - Start flags, before `app-server`: `--disable shell_tool`, `--disable view_image`, the features that could run code or bring other tools set to false (`js_repl`, `apps`, `plugins`, computer and browser use, `image_generation`), web search by the lead's mode (see Web search below), sandbox `read-only`, approval `on-request`; thread start and resume send the same sandbox and policy, whatever the space's mode.
  - Start check: before any thread starts or resumes, Got6 asks `experimentalFeature/list` (`{limit:300}`). It goes on only if `shell_tool` is listed with `enabled: false` and none of those features is on. Shell on, entry missing, an error, any other answer or no answer in 10 s: the lead does not start, no thread is made, and the chat gets a plain note.
  - The owner's own MCP servers follow the one switch "Lead uses my connectors" (Claude's too). Off (today's way): their names come from `config/read` and `mcp_servers.<name>.enabled=false` goes in the `config` of thread start and resume; if they can't be read or named, the lead does not start. On (the default): they stay on, and the lead's thread config closes four gaps seen with 0.178.0: a tool marked `readOnlyHint` runs with no ask, so `default_tools_approval_mode="prompt"` is set for every owner server; an owner `approval_mode="approve"` on one tool beats that, so `tools.<tool>.approval_mode="prompt"` is set for every tool `config/read` lists (a tool the owner never configured falls under the server default, which covers one that appears after the start); owner `PermissionRequest` hooks are off (`features.hooks=false`); and the owner's `approvals_reviewer="auto_review"` would send asks to Codex's reviewer, so `approvalsReviewer: "user"` goes in thread start and resume (and `approvals_reviewer="user"` in config). If the thread reply leaves out `approvalsReviewer` (one naming another stops the run, see below), or a tool name can't be written, the lead starts with the servers off, the chat says why, and the lead's first message of that run carries a short `[Got6: ...]` line saying it has none (its role text says otherwise), on a new thread. On a resume Codex (0.178.0) ignores new config for a thread it already loaded, so Got6 does not resume twice: it stops the lead, closes that process, and says so (the chat is kept; send again or start a new chat). Ask: a card on every call, a sub-agent's too, never "always" or "session". Auto: a call whose tool has `readOnlyHint: true` and not also `destructiveHint: true` runs with no card; missing or contradictory marks get a card. The mark is the server's own claim. Codex's reviewer (`auto_review`) is not used for Auto: `approvalsReviewer` applies to the whole thread, so it would also take Got6's own cards. The owner's saved approve settings and hooks never loosen Ask. Calls that run unasked still show in "What it did" (the tool step), and an owner-server call that completes with no card or rule behind it stops the lead. Names with dots stay refused. Pure parts are in `codex/codexLeadMcp.ts`.
  - Never a card: a command approval is declined and stops the run; a patch (`apply_patch` stays, and asks in read-only, so a decline writes nothing), a permissions request and an MCP approval for any server but `got6` are declined with a note. A command item on a lead run stops it.
  - Tools: the lead's tools plus `read_file`, `list_files`, `search_files`, `run_command` and `record_decision`, shown and approved without a card to the lead only (the endpoint checks the pane). Guidance goes as `developerInstructions` at thread start only, after the owner's own text. A held lead's role text has its own files line: `read_file`, `list_files`, `search_files`, `run_command`, web search, no shell.
  - `read_file`: an absolute path of a text file, inside the folders previews may show (a space's folder, every agent's folder and extra folders, the managed root), judged after links are resolved. No dotfile or dot folder anywhere below the root, regular files only, up to 200,000 bytes, no binary. A path outside answers "not allowed" whether it exists or not. The lead can use approved folders, never approve one.
  - `list_files {folder, pattern?}` and `search_files {folder, query, files?}`: how a held lead finds a file by name or by text, with no card. The path rules are `read_file`'s (`lead/leadPaths.ts`); the folder may be an approved folder itself. `pattern` and `files` know `*`, `?` and `**`, any case; `query` is plain text on one line, any case. No regular expressions: one can hang the server, and there is no guard for that. Hidden names are left out and never mentioned; a link or junction below the folder is named but not followed; each folder and file is checked again after it is opened, so one swapped for a link gives nothing. `node_modules`, `bower_components`, `site-packages`, `__pycache__` and `venv` are not entered unless named as the folder. Binary files and files over 200,000 bytes are not searched, and counted. Caps: 10 seconds, 50,000 files and folders, 20 levels, 300 names or 100 matches (20 a file, 200 characters a line), 30,000 characters; the answer says which one cut it. It goes one disk step at a time, nearest levels first, and stops when Codex gives up or the lead is paused, stopped or replaced; then nothing found is handed over. Text is shown as it is in the file, as `read_file` does, between markers that say it is data. No other program is used. A lead whose thread was made before these tools has them but keeps its old guidance until a fresh session.
  - `run_command {program, args[], folder}`: the only way a held lead runs gh or git (it has no shell). It is shown and set `approval_mode="approve"` at Codex's side, so Codex asks nothing: Got6 alone decides. Plain git and gh reads run with no card, in a repo with husky too (hooks are off for them); in Auto so do everyday git and gh changes in a repo Got6's records trust, except where the repo sets its own hooks folder (the list and its checks: [invariant 25](invariants.md)). Tests and builds get a card in both modes for now. Codex's own reviewer is not used: every thread and turn is sent `approvalsReviewer` "user" (it works for a whole thread, and can refuse but not ask the owner), and a reply naming another stops the run. Every other call gets a card with the program (and the real path of the file that runs), each argument on its own line and the real folder, for a sub-agent's call too; no "always"; no answer is a no. Only the owner's page answers. A command with a control or bidi/invisible character, or too long to show in full (6000 characters, 100 arguments), is refused with no card; for a text with line breaks the refusal and the guidance name the way round: `write_note`, then its absolute path (`gh pr create --body-file`). The refusal says who refused: the owner, nobody within 10 minutes, or a call that ended. A session id that becomes known while the card waits is taken once, only while the call's run token is still valid. A bare program name is looked up on Got6's PATH, never in the working folder; a relative path is refused; on Windows a .cmd or .bat runs only as an npm shim, by its script. The folder must be an approved one (as for `read_file`, the folder itself allowed), checked before the card and again after Allow with the program and the lead. One command at a time, no shell, input closed, no git or gh prompts or pager, no `GOT6_*` variable or API key in its environment, 2 minutes, 30,000 characters of output (redacted, marked as data), and the whole process tree ends on a timeout, a stop, a pause or when Got6 closes. Not reached: a program that moves itself to a session of its own (`setsid`, a daemon) and lets go of the output, or one left behind that way by a command that ended normally. The real file runs, but it is told the name it was found by, so tools started through a link (mise, a Python venv) work. The folder is where it starts, not a sandbox: the command can do what the owner's account can.
  - The card's wait and Codex's limit: Codex gives up on a tool call after `tool_timeout_sec` (60 s by default), so Got6 sets it for a held lead run to 780 s: more than the card's wait (10 min) plus the run (2 min). If Codex gives up anyway, it sends a cancel message or drops the connection (both are handled): the card goes away and a late Allow finds nothing, so the command never runs. The same when the lead is stopped or paused. The limit is for every Got6 tool of that run.
  - Tried with the real CLI (0.178.0, Linux, a fake model): an Allow after 75 seconds ran the command; at its own limit Codex sends the cancel message, the card went away and a late Allow did nothing; Codex killed at the card or while the command ran: the same, and the command ended. Signed in: one Allow and one Deny; and, in a fresh session, a pull request text with line breaks written with `write_note` and passed to a fake `gh` by `--body-file`: the text arrived unchanged. The rules, signed in on Linux with a fake `gh` and a fake `ssh` in front of a local repo: in Ask, `git status` and `gh pr list` ran with no card and `git add` got one; in Auto, `git add` in an untrusted repo got a card, and in a trusted one a new branch, add, commit, push and `gh pr create --draft` ran with no card while a force push got one (denied, not run). Not tried: a push to the real GitHub, and macOS or Windows with the real Codex. A lead whose thread was made before `run_command` keeps its old guidance (Codex reads it only when a thread is made) and says it cannot run commands, until a fresh session.
  - Web search: the lead's mode decides, when its run starts (a changed mode counts from the next run, also for a resumed thread).
    - Auto: Codex's own web search, with no card (`web_search="indexed"`, in the flags and the thread's `config`). `indexed` looks in OpenAI's index and does not fetch live pages; Codex has no check of its own on what it fetches, so Got6 does not use `live`.
    - Ask, Edits or no known mode: Codex's own is off (`disabled`; a search it reports anyway stops the run) and the lead gets Got6's `web_search {query}`. Every call shows the Allow / Deny card with the exact query; no "always", and no answer is a no. One line, at most 1000 characters, no hidden characters, else refused with no card. One at a time.
    - After Allow, Got6 starts a second `codex app-server` for that one query, with the lead's own Codex login (its account's `CODEX_HOME`, else the usual login; a missing account folder means no search, never another login) and the lead's model at low effort: the lead's own hold (no shell, read-only), no Got6 tools, a thread that is not saved, and a new empty folder that is removed after. The query is the only message. It is sent only once Codex has confirmed that the shell and the owner's MCP servers are off, the sandbox is read-only and no instruction file is read but the owner's global `AGENTS.md` or `AGENTS.override.md`, directly in the Codex folder in use (compared by real path; any other means no search, with a note). A run that does anything but search and answer is stopped. It may reword the query and open pages it finds. 2 minutes; it also ends on a stop, a pause or when Got6 closes.
    - The lead gets the answer (20,000 characters at most), the http(s) addresses and what was really searched for, redacted, between markers and marked as data.
    - Tried signed in (0.178.0, Linux, GPT-6 Luna, low effort), through a whole Got6 with its own data folder: in Ask, Allow searched and answered with links, Deny searched nothing and the lead said so, and the search folder was gone after; in Auto it searched and opened a page with no card, and both show in "What it did". The index can be a little behind: one answer was a release old, and one had a wrong date. Not tried: macOS and Windows.
    - Not checked, because Codex does not report it: the owner's own skills (also one named as `$name` in a query) and Codex hooks may load in that run. A lead thread made before this keeps its old guidance (no web search) until a fresh session.
  - Code mode: a signed-in model also gets `functions.exec`, Codex's own JavaScript runner. It is not a shell: tried with 0.178.0, it has no `require`, `process`, `fetch` or WebAssembly, imports of `node:fs` and `node:child_process` are refused, and the tools it can call are the ones the lead already has.
  - What is left, and not claimed off: sub-agents (`spawn_agent`; they keep the lead's limits); `request_user_input`, the clock and goals; the owner's own Codex hooks; no Talk draft text.
- An MCP tool call Codex wants approved arrives as `mcpServer/elicitation/request` (mode `form`, `_meta.codex_approval_kind` `mcp_tool_call`); it shows the usual Allow / Deny card with the server's and the tool's name, its description and its arguments. The owner's own MCP servers ask the same way and get the same card. Allow answers `accept` and Deny `decline`, each with `content` and `_meta` null: for that call only, never the "session" or "always" choices it offers. An elicitation of another kind or mode, with a form to fill in (`requestedSchema` with properties), or with a field Got6 doesn't know, is declined with the note. Under approval policy `never` a tool that needs approval fails without asking; Got6 never uses it.
- Found on `PATH` without a shell (an npm `codex.cmd` shim runs its script with Got6's Node). "Codex" shows in New agent only when found.
- Accounts (multiple accounts, beta): an account is a `CODEX_HOME` folder. Got6 makes it empty (`<data>/accounts/codex/<id>`, mode 0700), with no links or copies from `~/.codex`; an added existing folder is used as it is and never deleted. Sign in runs `codex login` (browser flow) and reads only an https link on `auth.openai.com`; one sign-in at a time, because it listens on port 1455. "Who is signed in" runs `codex login status` (it prints to stderr) and keeps only signed in, signed out or unknown. `CODEX_API_KEY` or `OPENAI_API_KEY` in Got6's environment may be used instead of an account's login. A resume stays on the account the agent ran on; if that login data is deleted, or the setting is off, it is refused (a fresh session decides again). History reads `sessions` in the account's folder (`codex:<thread>@<account id>`). Setup's check and the lead choice ask whether the default account (else the usual login) is signed in, from its login file's presence (`cli/accountEnvNow.ts`). Skills, slash commands and "Your projects" read only the default folder, not an account's.
- Sign-in: `OPENAI_API_KEY` or `CODEX_API_KEY`, else `$CODEX_HOME/auth.json` (`~/.codex`) exists. The file is never opened. Got6 reads under `~/.codex` (or `$CODEX_HOME`) only an agent's own session file, to show its history on the card, as it does for Claude: read-only, local, found by the agent's thread id, newest 4 MB at most, lines it does not know skipped. Nothing else there is read (never `auth.json`) and nothing is written. No plan usage endpoint is polled while idle: the bars fill from `account/rateLimits/read` at each start and from runs.
- History: a reply keeps `codex:<thread id>` as its transcript reference; the card reads that thread's `sessions/YYYY/MM/DD/rollout-<time>-<thread id>.jsonl` (user and agent messages, tool names). A compressed (`.zst`) or missing file shows nothing. "What it did" stays Got6's own log.
- Repo spaces: each Codex agent runs in its own worktree that Got6 makes, never the repo's main checkout, even if the dialog did not ask for one. Its sandbox is `workspace-write` rooted at that worktree, with no other writable root and the temp folders off, so it can write only there, plus the git folders a commit needs (see Git commits below). Extra folders go the same way (`--got6-dir`, never passed to Codex): each repo's worktrees folder and git folders become writable roots on every turn (`codex/codexRoots.ts`). Both `thread/start` and `thread/resume` carry `cwd`, and the reply must show it (see folder trust above). A plain-folder space gets its repos too, with the sandbox as the guard in place of Claude's hooks (`guardedBySandbox` in the adapter): the agent calls Got6's `worktree` tool (pre-approved, shown to folder agents only), which makes `<repo>/.claude/worktrees/<name>`; the turn's `writableRoots` are that repo's worktrees folder and git folders, never the main checkout. Tried 0.179.0: it called `worktree`, fixed, tested and committed there with no card.
- A resume that fails because the thread is gone (invalid request, "no rollout found") starts a fresh thread and the chat shows "Codex lost its earlier context." once; the waiting message goes to the new thread, once. Any other resume error ends the run as before.

Seen with the real CLI (0.178.0, Linux, not signed in, a fake model server):

- The handshake works as above without `experimentalApi` and without a `jsonrpc` field.
- Root `-c` overrides for sandbox, approval policy, model and effort reach a new thread. A resumed thread keeps its saved sandbox and policy whatever `-c` says, so Got6 sends both on every resume.
- `thread/resume` works in a new process; a missing thread gives `no rollout found for thread id ...`.
- The thread reply's `writableRoots` lists only extra folders, never the agent's own.
- `decline` works on commands and file changes, also when it is not in `availableDecisions`. An allowed file change is written even in a read-only sandbox, and an allowed command may run outside the sandbox.
- MCP servers given through `-c` work in app-server; the token must be in Codex's environment (`bearer_token_env_var`). `tools.<name>.approval_mode` (`approve` never asks, `prompt` always asks), `default_tools_approval_mode`, `enabled_tools` and `tool_timeout_sec` work; an approval is the server request above.
- Git commits (0.179.0, `codex sandbox` and real runs): `.git` is read-only in a `workspace-write` sandbox, so a commit in a worktree failed on `.git/worktrees/<n>/index.lock`. Naming the worktree's own git folder and the shared `objects`, `refs` and `logs` as writable roots makes the commit work with no Allow; `hooks` and `config` stay read-only, and a write to `packed-refs` is still refused (git prints `Unable to create packed-refs.lock`, then commits anyway). A root that does not exist yet is accepted. The cost: an agent can move branches of the repos it works in, as any agent in a worktree can.

To check on a real install, signed in:

- Turn ids and whether they repeat across processes (Got6 adds its own nonce to reply ids).
- `item/permissions/requestApproval` is answered right; whether `accept` on a file change with `grantRoot` really grants the root for the session.
- `last.inputTokens` includes cached tokens (context percent); `resetsAt` is in seconds.
- Sub-agent threads' notifications and requests come on the same connection (seen). 0.178.0 reports sub-agents as `subAgentActivity` items (`started`, `interacted`, `interrupted`, `completed`; `agentThreadId`, `agentPath`), on `item/started` and `item/completed` of the parent's thread, with `agentsStates` empty. Seen signed in (GPT-6 Luna, Linux, ordinary agent): a sub-agent keeps running after the parent's turn ends, and `completed` and its own `turn/completed` come later. Not seen: a failed sub-agent (the kinds have no "failed"; its own turn ending ends it here), a sub-agent given more work after it ended (it counts again when its own thread sends `turn/started`; a repeated `started` does not bring it back), the lead signed in.
- `$name` in text runs a skill. An image path in the text does not attach the image (seen); Codex needs a `localImage` input.
- Pictures: each goes as `{type: "localImage", path}` beside the text input, in `turn/start` and in `turn/steer` (`UserInput`, checked in the generated types), with the plain text and no path in it. `path` is the agent's own copy in Got6's images folder. Got6 checks the file is there when the message is sent (refused with `image_missing`) and again when its turn starts or it is steered: a message whose file is gone then is not sent and the chat gets a note. A message with a picture is not steered when its file is gone. Held prompts (update, handover) keep the picture paths. The app-server reads the file itself, outside the shell sandbox (tried with the real CLI 0.178.0: no card in read-only, and a file that is not a picture becomes a plain note to the model). The lead's `view_image` stays off: it gets only what the owner attached. Session files show `[a picture]` for a message with pictures. In 0.178.0 a session file has its messages as `item_completed` events (`UserMessage`, `AgentMessage`), not `user_message` and `agent_message`; both are read. Tried signed in: a picture sent mid-turn was read right.
- `account/rateLimits/read` (reply with `rateLimitsByLimitId.codex`) and `codexErrorInfo` (`unauthorized`, `usageLimitExceeded`, string or one-key object) as read here.
- Session files' tool call lines.
- Windows: the npm shim's script path, and the sandbox on Windows.
- Notebook before compaction: Codex compacts in the middle of a long turn with no gap, and a message sent after its limit arrives too late (measured), so the between-turns handover cannot save a notebook in time. Instead, while a turn runs and its context passes the mark, Got6 sends one steer a context window (`engine/steer`, not an owner message: not stored, no ✓✓, no pickup) asking the agent to save its notebook with `save_notebook {text}` and go on. The tool is on Got6's own MCP server for Codex agents and the held Codex lead only, pre-approved (no card); it writes only the caller's own notebook for the session running now, cuts one over 8 KB and says so, and refuses empty text without touching the old notebook. Mark = `min(the agent's handover mark, 90% of Codex's compaction point)`. Codex's point is the owner's `model_auto_compact_token_limit` (read with `config/read`, never changed), or 90% of the window when unset. The 10% margin (`ASK_MARGIN_PERCENT`, about 24k tokens at 245k) covers the steer cancelling the call in flight, the notebook (about 2.5k tokens) and one large tool result. The reading is `last.totalTokens` of `thread/tokenUsage/updated`; a `contextCompaction` item ends the window. After the compaction the agent gets its notebook back once (by steer if the turn still runs, else with its next message) and the chat shows one short note, saying whether the notebook was saved first. If none was saved since the ask, the note says so and Got6 asks for one after the compaction (with the next message when no turn can take it), but not a second time when the first ask was still unread: Codex gives it to the model right after the compaction. A refused ask is dropped for that turn and the owner's messages still go in. Off with the space's or Settings' auto handover switch, and while a handover or model switch runs. Tried with the real CLI 0.178.0 and a fake model: a `contextCompaction` item starts and completes when `last.totalTokens` reaches the limit; a steer is accepted and is in the model's next request and in the compaction request. Tried signed in (2026-12-16, 0.178.0, GPT-6 Luna at low effort, a lower limit for those runs only). Limit 80k: one ask at 73k, the model called `save_notebook` and worked on, Codex compacted at 81k, the notebook came back once in the same turn and the answer was right. Limits 24k, 45k and 52k, where one or two 3k steps used up the margin: Codex compacted before the ask was read, the note said so, the model saved right after and the answers were right. A steer cancels the model call in flight, which still reports its tokens, so the ask needs about two steps of room. Not tried: whether the signed-in summary is encrypted. Known gap: if `config/read` fails, or the owner set a lower limit Got6 cannot read, the 90% fallback is used.

### Codex: the eight criteria (0.179.0)

| # | Criterion | Status |
|---|---|---|
| 1 | Real run, repo space and plain-folder space | Met: [engine-runs/codex-0.179.0.md](engine-runs/codex-0.179.0.md) |
| 2 | Got6 rules and Digest | Met: guidance at thread start (`tests/server/fakeCodex.test.ts`), the Digest asked for and parsed (`tests/server/codexFullSupport.test.ts`); both real runs ended with a parsed Digest |
| 3 | Got6 agent tools | Met: `report_steps` and `worktree` called in both real runs; the rest through the same pre-approved MCP server (`tests/server/codexAppServer.test.ts`) |
| 4 | Allow/Deny in Ask and Edits; Auto within the limits | Met: `tests/server/fakeCodex.test.ts` (cards, Allow, Deny); Auto and Edits give `workspace-write` with `on-request`, Ask `read-only` (`turnSandbox`) |
| 5 | Usage counted | Met: tokens per turn over all model calls (`tests/server/codexFullSupport.test.ts`); real runs showed input, output and cache tokens; plan bars read (5-hour and weekly); no cost (Codex reports none) |
| 6 | Long sessions | Met: notebook saved by a steer before compaction, `tests/server/fakeCodexCompaction.test.ts`, `fakeCodexSteer.test.ts`; the between-sessions handover is Got6's shared one (fake only; no long real session was run) |
| 7 | Lead, or why not | Met by the docs: held, as above |
| 8 | Fake tests in CI, a real run per release | Fake tests in CI. Real runs: this one; repeat the two runs in `engine-runs/codex-0.179.0.md` for each release |

## Kimi Code (beta)

Built from the docs (read 2026-12-05); not tried on a real install, and `kimi` was never started while building it. Code: `src/server/engine/kimi/kimiAcp.ts` (arguments and the protocol session), the `kimi` entry in `src/server/engine/adapters.ts`. Tests use `tests/fixtures/fake-kimi.mjs`.

```
kimi acp
```

- Docs: ACP [overview](https://agentclientprotocol.com/protocol/overview), [initialization](https://agentclientprotocol.com/protocol/initialization), [session setup](https://agentclientprotocol.com/protocol/session-setup), [session modes](https://agentclientprotocol.com/protocol/session-modes), [prompt turn](https://agentclientprotocol.com/protocol/prompt-turn), [tool calls](https://agentclientprotocol.com/protocol/tool-calls); Kimi's [`kimi acp` page](https://www.kimi.com/code/docs/en/kimi-code-cli/reference/kimi-acp.html).
- JSON-RPC 2.0 over stdio, one object per line. Flow: `initialize` (no client capabilities: no fs, no terminal) then `session/new {cwd, mcpServers: []}`, then `session/prompt` per message.
- Messages sent early or mid-turn wait; each goes once, after the turn before it ends.

| Kimi (ACP) | Got6 |
| --- | --- |
| `session/update` `agent_message_chunk` | text; chunks with one `messageId` join; the last message is the reply |
| `tool_call` / `tool_call_update` (`completed`, `failed`) | "What it did" tool step and one result |
| `session/prompt` reply `stopReason` | `end_turn` is a good turn; any other value ends it as not ok |
| `session/request_permission` | the usual Allow / Deny card |
| `current_mode_update` | checked (see Safe defaults) |
| `usage_update` `used`, `size` | context in use (unconfirmed for Kimi) |

Permissions:

- Allow answers `selected` with the `allow_once` option, never `allow_always`. Deny answers with `reject_once`, else `cancelled`. A request with no `allow_once` option is declined without a card, with a note. Each request is answered once; deny on timeout, stop or exit (the ask resolves as a deny).
- The card shows the tool call's title, files, content and raw input, cut only past 8000 characters, and says so.
- Kimi also uses `session/request_permission` for its own questions to the user; those have no `allow_once`, so they are declined with the note above (unconfirmed what Kimi then does).

Safe defaults:

- All three Got6 permission modes start Kimi in an asking mode (every tool call asks the card). Kimi's own mode ids are **unconfirmed**: only `default` and `ask` count as asking, `plan` as stricter. The `session/new` (or load/resume) reply's `modes.currentModeId` must be one of those. If it is another one and the reply offers `default` or `ask`, Got6 sends `session/set_mode` once and goes on only if that succeeds. Otherwise (a looser mode, or no `modes` in the reply) Got6 sends nothing and ends the run with a note. A later `current_mode_update` to any other mode also stops the run.
- No read-only lead: Kimi has no known way to turn off its own tools for one run.
- Integration start limits are all refused. No extra start arguments are passed.
- Worktree: Kimi has no guard hooks and no worktree flag, so Got6 makes its worktree (as for Antigravity and Codex) and starts it there; it never works in a repo's main checkout. No extra folders and no Got6 MCP tools.

Sign-in: Got6 never reads Kimi's credential files and never calls `authenticate`. Not signed in shows when Kimi answers `session/new`, `session/load` or `session/prompt` with `authRequired` (-32000, per Kimi's docs): the run stops with "Run kimi login in a terminal", and the next message tries again. There is no setup-page row yet.

Resume: `session/resume` if the agent reports `agentCapabilities.sessionCapabilities.resume` (field name unconfirmed), else `session/load` if `loadSession` is true (the replayed history is not shown), else a new session with a note.

Stop: Got6 ends the process, as for the other kinds; it does not send `session/cancel`.

Found on `PATH` without a shell (an npm or pip shim on Windows runs through its script when it is an npm `.cmd`). "Kimi" shows in New agent only when found. No models, effort levels, `/` commands or plan usage bars.

To check on a real install:

- `kimi acp` starts without arguments and the handshake works with `clientCapabilities: {}` and `mcpServers: []`.
- The mode ids and `modes` in the reply; whether `default` really asks before each tool call.
- The permission options Kimi offers (`allow_once` and `reject_once` present?), and what a declined or cancelled request does.
- `session/resume` and its capability name; `session/load` after a restart and its replay.
- The `authRequired` error on a signed-out machine, and that `kimi login` fixes it without a restart.
- `usage_update`; whether Kimi sends it at all.
- What a stopped (killed) run leaves in Kimi's own session.

## Grok (beta, read-only)

Built from xAI's docs (read 2026-12-05); not yet run against the real CLI. Got6 only runs Grok read-only (owner decision): it shows replies and what Grok read, gives it no write or shell permission, and shows no Allow / Deny card. Code: `src/server/engine/grok/grokAcp.ts`, the `grok` entry in `src/server/engine/adapters.ts`. Tests use `tests/fixtures/fake-grok.mjs`. Shown in New agent only when `grok` is found on PATH.

```
grok agent stdio
```

- Docs: [headless and ACP](https://docs.grok.com/build/cli/headless-scripting), [modes](https://docs.grok.com/build/modes-and-commands), [CLI reference](https://docs.grok.com/build/cli/reference), [authentication](https://docs.grok.com/build/enterprise).
- Route: ACP (JSON-RPC over stdio, one process per agent), not `grok -p --output-format streaming-json`. Print mode is one process per message and its event shapes are not documented; a run here keeps one process and feeds it lines. ACP also lets Got6 set and check the mode.
- Flow: `initialize` → `authenticate` → `session/new {cwd, mcpServers: []}` (or `session/load` to resume) → `session/set_mode` to ask → `session/prompt` per message. Text comes from `session/update` chunks.
- The docs list no flag that starts Grok in a mode, so read-only comes from Ask mode, which the docs say refuses file edits, deletes and shell commands. Layers:
  1. The session must offer an `ask` mode and take it, else Got6 refuses to run and says why.
  2. No file writing or terminal is offered in `clientCapabilities`; `fs/` and `terminal/` requests get an error.
  3. Every `session/request_permission` is rejected without a card (the note says Got6 blocked it and names the kind of call, never its title). `--always-approve` is never passed.
  4. A tool call whose kind is not read, search or think stops the run with a note. An MCP tool counts as `other`, so it stops too. Web reads (`fetch`) are off: a URL could carry repo content out.
- Resume: `session/load`, only when `initialize` reports `loadSession`; else Got6 stops with a note rather than start a new session. The replay a load sends is not shown.
- Sign-in: whether signed in only, from the handshake. `XAI_API_KEY` is used only when it is in Got6's environment and offered (`xai.api_key`), else the cached login (`cached_token`); neither means a note to run `grok login`. Got6 never reads Grok's login files or the key's value, never logs or writes it, and the key reaches only the Grok process through its environment.
- Worktrees: Got6 makes them (same place and branch pattern as Claude's) and starts Grok in it.
- Not offered: models, effort, images, commands, plan usage, mid-turn messages, integration start options (all refused).

Unconfirmed (the docs do not say; taken from the public ACP spec or guessed):
- The Ask mode's id (`ask`), that `session/set_mode` works in `grok agent stdio`, and `session/load`.
- The `session/update` shapes (`agent_message_chunk`, `tool_call` kinds) and `current_mode_update`.
- That Ask also holds for tools Grok runs itself. MCP tools in the user's own Grok config are not restricted by Ask (the docs say so); a write through one that reports a read kind would not be caught.
- That `--no-auto-update` is accepted by `agent stdio` (not passed). Exit codes, and what Grok does on a permission request in headless use.

## Model switch

An agent's model can be switched whenever it is not running a turn (no turn, no sub-agents, nothing being written). Got6 saves the chosen model and ends the idle agent's process; its next message resumes the session with `--model`. Nothing is typed into the agent. While a turn runs the switch is disabled: "Switch when it's idle". A message sent while the switch is being applied is refused, never written to the old process. The agent's tag shows the chosen model until the agent reports it.

The effort level switches the same way, in the same dialog, with `--effort`. The stream does not report effort, so the tag shows the level Got6 set ("Opus · high"); none is shown for the default.

Models by role: a space's settings hold a model and an effort for each role (lead, builder, reviewer, quiet pass), saved in `spaces.json` (`roles`). A start names its role (`role` in the start body and in `start_agent`; builder when none). What the start names wins; else the space's choice for the role, if the kind that starts has that model or level (the kind's own lists, `modelOption` and `effortOption`); else the kind's default. A stored id the kind lacks is skipped, never an error. Agents already running keep theirs. Code: `src/server/engine/roleModels.ts`.

## Mode switch

A space's new permission mode (or the lead's, from Setup) reaches its running agents without a restart where the kind can:

- Claude: a `set_permission_mode` control request on stdin, sent once. Claude reads its input in order, so the next message runs in the new mode; a tool call already running keeps its answer. An error, or an answer naming another mode, counts as not taken.
- Codex: the next turn's `sandboxPolicy` (the approval policy is the same in every mode). A turn already running keeps its sandbox. After a turn that could write, an Ask turn sends `{type:"readOnly"}`. A write mode needs the thread's folder confirmed at start; the lead's turns stay held as before.
- Not taken, or a kind that can't: the chat gets a note, and before the agent's next message Got6 ends its idle process and resumes the same session with the new mode, then sends the message once. Not while a turn, sub-agent or background work runs. A kind that can't resume (Antigravity) keeps the mode until it next starts.

## Auto block card

In Auto, Claude Code's own check can block a call. Each run gets a `PermissionDenied` hook (`src/hook/denied-hook.mjs`, inline `--settings` with the compaction hook) that posts the exact call to `/api/hook/denied` with the hook token. Got6 then shows the owner an Allow / Deny card with the call and the reason ("Claude Code's Auto check blocked this: ..."). It never auto-allows: Got6's own Auto rules are skipped for such a card.

- Allow: on a fresh snapshot under the guard, Got6 switches the run to Ask with a `set_permission_mode` request, gives that one call (same tool, same input) a one-time grant at the prompt tool, and the hook answers `retry: true`. Claude retries; the grant allows it once; the run goes back to Auto when the grant is used or the turn ends. If another call reaches the prompt tool first, the grant is dropped and the run goes back to Auto at once; that call is denied with "make this call again", so it reruns under Auto's own check instead of getting a card. Claude Code says "Exited Auto Mode" to the model for that one call, then shows Auto again. A second block in the same turn is not asked again.
- Deny, no answer in 10 minutes, or the run gone: no retry, the call stays blocked, as before. The chat line says Claude Code's Auto check blocked it and whether the owner said no or nobody answered.
- Not tried with the real CLI: the retry after `set_permission_mode` sent while the hook waits, whether the retried call reaches the prompt tool with the same input, and whether `permission_denials` still lists it. The fake (`tests/fixtures/fake-claude.mjs`) follows the [hooks docs](https://code.claude.com/docs/en/hooks).
- Codex: no such hook; its Auto asks already come as cards.

## Worktree hooks

An agent that starts in the main checkout gets two hooks for its run only, passed with `--settings`: a PreToolUse guard that denies writes until it has entered its worktree (`src/hook/guard-hook.mjs`) and a PostToolUse hook on `EnterWorktree` that sets the worktree up (`src/hook/worktree-hook.mjs`). Each run gets `GOT6_PANE_ID` and `GOT6_HOOK_HOME` in its environment, so the hooks find Got6. Nothing is written to the user's Claude Code settings.

Older versions added hooks and a status line wrapper to `~/.claude/settings.json`. `got6 setup` and the Setup page list those old entries and remove them only after a yes; `got6 uninstall` removes them too. Start never changes the settings; it only says when old entries are there.

## Allow and Deny

The documented way for `claude -p` to ask another program for permission is an MCP tool named with `--permission-prompt-tool` ([CLI reference](https://code.claude.com/docs/en/cli-reference#cli-flags), [headless](https://code.claude.com/docs/en/headless#auto-approve-tools)).

- Got6 serves a small MCP server (Streamable HTTP, JSON replies only) at `POST /api/engine/permission-mcp` on its own 127.0.0.1 port, with one tool, `approve`. The server is named `got6` in the config (`mcp__got6__*`). The session gate's host check applies; the route skips the cookie check and instead needs `Authorization: Bearer <run token>`. A request with an `Origin` header (a browser) is refused.
- Each run gets a fresh random token, only in Got6's memory and in that run's environment (`GOT6_MCP_TOKEN`). The run's config file in `<data folder>/engine-runs/` (mode 0600, removed when the run ends, the folder cleared at start) holds `Bearer ${GOT6_MCP_TOKEN}`, which Claude Code expands from the environment, never the token. Runs do not outlive Got6, so nothing needs the token after a restart. The token is Got6's own; it is not the Claude login.
- Got6 shows "needs you" with the tool and one line from the input (command, file or URL) and the agent's status goes to blocked.
- The page answers with `POST /api/permissions/<id>` and `{"decision":"allow"|"deny"}`, behind the session gate. Only a request that is still waiting can be answered, once.
- The tool returns `{"behavior":"allow"}` or `{"behavior":"deny","message":"..."}` ([format](https://code.claude.com/docs/en/errors#permission-prompt-tool-returned-an-invalid-result)).
- Deny is the default: no answer within 10 minutes, the agent stopped, its process ended, or Got6 exits. The server entry sets `timeout` above Got6's own wait so Got6's deny always comes first.
- When a turn ends with denied calls, the chat gets one plain line (`engine/deniedNote.ts`): who denied them (Claude Code, Got6, the owner, a hook, or nobody in time), else only that they were denied. Calls come from the result's `permission_denials`; who and "Nothing ran" from `tool_result_meta` (`non_execution_kind`, `refused_by`) on the call's result line, seen in 2.1.348 and not found in the docs. A version without it gives no "Nothing ran". Got6's own answers and hooks are known by their text (`engine/claude/refusals.ts`). The other agents report no proof, so they never get "Nothing ran".
- "Don't ask again" (Claude only): a card for a simple Bash command Got6 surely recognises (tests, builds, type checks such as `npm test`, `npm run <script>`, `npx vitest`, `cargo test`, `pytest`, `git status`) shows a third button with the exact rule, e.g. `Bash(npm test:*)` ([rule syntax](https://code.claude.com/docs/en/permissions)). `{"decision":"always"}` allows the call and saves the rule for the agent's space (`spaces.json`, `allowRules`), found on a fresh snapshot under the guard. Never offered for shell syntax, quotes, an unknown command, or anything with push, delete/rm, merge, release, publish, deploy, force, reset, or a secret-like word: those are Allow once only. Never bare `Bash` or `Bash(*)`. Each start passes the space's rules with `--allowedTools` (only rules Got6 would make itself: a hand-edited one is dropped; none for a read-only job or a held lead). Claude has no documented way to change allowed tools in a running process, so a new or removed rule restarts the agent on the same session before its next message, as for a mode it can't take live. The space's Settings list the rules with Remove (`GET`/`DELETE /api/spaces/<id>/allow-rules`). Codex is left out: its "always" answer lasts one session, and a lasting rule would mean writing the owner's own Codex rules.
- The line never shows the command. Only a plain `git push` or `gh pr merge` is named, by its remote, branch, PR number and repo (`engine/deniedAction.ts`); quotes, several commands, unknown options, URLs or anything like a key give the tool's name instead.

## What it did

Each reply has a "What it did" action that opens its steps.

- From the stream, per turn: tool calls (name and whole input), their results, sub-agent starts and ends, Allow / Deny asks with the answer, errors, and the turn's cost, tokens and time. Input and output are cut at 64 KB each.
- Stored in `<data folder>/activity/<agent>.jsonl`, append-only, mode 0600. A `space` line names the agent's space at the start of a turn (written again only when it changed), so the Usage page can group a closed agent's tokens under its space; old logs without one fall under "Closed agents". Got6's own secrets and any `Bearer` token are replaced with `[hidden]` before writing, and again when read.
- `GET /api/messages/<id>/activity?from=N`, behind the session gate, 100 steps (or about 1 MB) a page.
- Kept 30 days, or until the agent's branch is merged, whichever is later.
- Code: `src/shared/activity.ts`, `src/server/messages/activityLog.ts`, `src/server/messages/activityRetention.ts`, `src/server/messages/activityRoutes.ts`, `web/src/activityTimeline.ts`, `web/src/WhatItDid.tsx`.

## Check marks

Under a sent message: ✓ sent (or waiting), ✓✓ "Read". Where a kind can report that it took a message in, ✓✓ waits for that report, so a message sent to a busy agent stays at ✓ until then (`reportsPickup` on the adapter, `src/server/engine/pickups.ts`).

| Kind | ✓✓ comes when |
|---|---|
| Claude | it reports the message `started`, also in the middle of a turn |
| Codex | Codex accepts it: the answer to its own `turn/start`, or to a `turn/steer` into the running turn |
| Kimi, Grok | the message's own turn starts (Got6 sends `session/prompt`; its answer comes only at the end) |
| Antigravity | no report: goes by the agent's status and replies, as before |

- Codex: a message sent while a turn runs is sent at once with `turn/steer` (the head of the queue only, one at a time, once the turn id is known). If Codex refuses it, or the turn id is not known yet, it stays in the queue in its place and goes as its own turn; later steers wait until the turn ends. Plain text only: a `/skill` command always gets its own turn. A steered message is answered by the turn it joined. Tried with the real CLI (0.178.0, Linux, a fake model): a steer is taken while a permission card is open, and of 240 messages sent around the end of a turn each reached the model once (5 were refused by Codex and went as their own turn). Signed in, for an agent and for the lead: a text and a picture sent mid-turn were answered in the same turn (for the lead, the text while a `run_command` card was open). Not tried: `$skill` text.
- Each tracked prompt is stored with `pickup: true`, and the report as its own `pickup` line in `messages.jsonl`, so it survives a reload and a restart.
- A reply also counts as read when nothing was ahead of the message. Behind a running turn a reply proves nothing, since it may answer the earlier message.
- An older Claude Code that reports neither pickups nor ids uses the status and reply rule from its first finished turn on. A message sent to it during that first turn can stay at ✓.
- Prompts Got6 held (an update, a wake, a handover) use the status and reply rule too.

## Other agent kinds

Each kind's `headless` entry in `src/server/engine/adapters.ts` (a `HeadlessAgent`, `src/server/engine/headless.ts`) says how Got6 runs it. The engine is the same for all; only the adapter knows the product.

- **Line agents** (Claude) give `userLine` (one stdin line per message) and `readLine` (one stdout line to events and "What it did" steps).
- **Protocol agents** (Codex and Kimi, beta) give `session(start, io)` instead: one object per process that owns a long-lived protocol, such as JSON-RPC over stdio. It writes its own handshake, keeps the owner's message until the agent is ready, sends it once, reads each stdout line, and answers the agent's own requests through `io.write`. Its permission requests go to `io.ask`, which shows the usual Allow / Deny card and resolves once (deny on timeout, stop or exit). Events it finds after a line (an answer came back) go to `io.emit`; nothing counts once the run has ended.

- **Protocol agents** (Codex and Grok, beta) give `session(start, io)` instead: one object per process that owns a long-lived protocol, such as JSON-RPC over stdio. It writes its own handshake, keeps the owner's message until the agent is ready, sends it once, reads each stdout line, and answers the agent's own requests through `io.write`. Its permission requests go to `io.ask`, which shows the usual Allow / Deny card and resolves once (deny on timeout, stop or exit). Events it finds after a line (an answer came back) go to `io.emit`; nothing counts once the run has ended.
- **Permission prompting and Got6's MCP tools are separate.** `permissions` is the MCP prompt-tool route (a private config file with the run's token). `mcp` gives an agent without a prompt tool Got6's other MCP tools (the worktree tool in a plain space folder): Got6 passes the endpoint URL in its arguments and the run's token only in the environment (`GOT6_MCP_TOKEN`). The endpoint then lists only those tools for that token.
- `launch()` finds the program without a shell (an npm `.cmd` shim on Windows runs its script with Got6's Node); null refuses the start.
- A `limits` event carries plan windows reported in the agent's own stream; they go out with the turn's usage to the usage bars.

## What each agent can't do

Settings shows only the settings an installed agent has. This table says what the rest can't do; a test checks it against the adapters.

| What | Claude | Antigravity | Codex | Kimi | Grok |
|---|---|---|---|---|---|
| Choose a model | yes | no | yes | no | no |
| Choose an effort | yes | yes | yes | no | no |
| Plan usage | yes | no | yes | no | no |
| Skills and slash commands | yes | no | yes | no | no |
| Images | yes | no | yes | no | no |
| Got6 tools (`ask_owner`) | yes | no | yes | no | no |
| Auto handover | yes | no | yes | no | no |
| Autocompact at the threshold | yes | no | no | no | no |
| Keep-going rule in its prompt | yes | no | no | no | no |
| Step list for Progress | yes | no | no | no | no |
| Sub-agent model, helper cap, cache time, Chrome | yes | no | no | no | no |

Without a model choice the agent uses its own default. Without Got6 tools it asks you in its replies. Without a context size there is no auto handover; a manual handover still works. Without a step list Progress shows "No step list yet". Claude makes its own worktree; Got6 makes one for the others.

## Code and tests

`src/server/engine/processEngine.ts` (engine), `src/server/engine/headless.ts` (agent-neutral run state, sessions and line splitter), `src/server/engine/claude/claudeHeadless.ts` (Claude's args, stream parser and permission tool format, the `headless` entry of the Claude adapter), `src/server/engine/ownedProcess.ts` (the real spawner), `src/server/processes/treeKill.ts`, `src/server/permissions/permissions.ts`, `src/server/permissions/permissionHost.ts`, `src/server/permissions/permissionMcp.ts`, `src/server/permissions/permissionRoutes.ts`, `src/server/engine/engineEvents.ts` and `src/server/engine/engineReplies.ts`.

Tests never start the real `claude`. They use the fake engine in `tests/server/fakes.ts`, a fake process fed with hand-written lines (`tests/fixtures/claude-stream.jsonl`) and a fake `claude` script (`tests/fixtures/fake-claude.mjs`) that speaks stream-json and calls the permission tool.

Not yet: a terminal view, images in the stream.

## Login and terms

Checked 2026-11-26 against Anthropic's public docs and terms. Not legal advice.

What the docs say:

- Agent SDK overview ([link](https://code.claude.com/docs/en/agent-sdk/overview)): "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK. Use the API key authentication methods described in the Quickstart instead." Also: "Use of the Claude Agent SDK is governed by Anthropic's Commercial Terms of Service".
- Claude Code legal and compliance ([link](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use)):
  - "OAuth authentication is intended exclusively for purchasers of Claude Free, Pro, Max, Ultra, Team, and Enterprise subscription plans and is designed to support ordinary use of Claude Code and other native Anthropic applications."
  - "Developers building products or services that interact with Claude's capabilities, including those using the Agent SDK, should use API key authentication [...]. Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users. Moreover, developers may not collect, store, or intermediate Claude.ai credentials or session tokens".
  - "Nor does it prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription".
  - "Advertised usage limits for Pro, Max, and Ultra plans assume ordinary, individual usage of Claude Code and the Agent SDK."
  - Free, Pro, Max and Ultra use falls under the [Consumer Terms](https://www.anthropic.com/legal/consumer-terms).
- Consumer Terms (effective Oct 8, 2025), you may not: "Except when you are accessing our Services via an Anthropic API Key or where we otherwise explicitly permit it, [...] access the Services through automated or non-human means, whether through a bot, script, or otherwise."
- Authentication ([link](https://code.claude.com/docs/en/authentication#generate-a-long-lived-token)) does permit scripted subscription use: `claude setup-token` is "For CI pipelines, scripts, or other environments where interactive browser login isn't available" and "authenticates with your Claude subscription".

Conclusion:

- **(a) Got6, run by the owner for their own use, spawning the official `claude` in `-p` mode with their own login: allowed, as far as the docs say.** The binary is unmodified, the owner signs in through Anthropic's own flow, and Anthropic documents scripted use of a subscription. Conditions: Got6 never stores, logs or sends the login or tokens anywhere but Anthropic (it reads them read-only only to fetch usage from Anthropic's usage endpoint). A provider key for OpenRouter, Bedrock or a custom address is not a Claude login: it goes only to that provider's agent process, and is never stored or logged; usage stays ordinary and individual (no 24/7 fleets); no `--bare` (it needs an API key anyway).
- **(b) The same through the Agent SDK: unclear.** The SDK falls under the Commercial Terms, and its docs tell developers to use an API key. Use an API key there, or ask Anthropic first.
- **Shared with colleagues** (each on their own login): (a) is likely still fine under the "unmodified Claude Code binary with their own Claude subscription" sentence, but Got6 then counts as a third-party product; (b) is not allowed without an API key or Anthropic's approval. Ask Anthropic sales before sharing.

So Got6 uses the headless CLI, not the SDK, and keeps the login entirely inside `claude`.

## API providers (beta)

Not tried on a real install. Claude agents can run on a list of named entries the owner adds: OpenRouter, Amazon Bedrock, an Anthropic-compatible address, or a local server (Ollama, LM Studio, llama.cpp server). Several of one type are fine, each with its own key. It is the same `claude -p` run with different environment variables, not a new agent kind. Code: `src/server/engine/claude/claudeProviders.ts` (pure env and checks), `providersStore.ts`, `providerSecrets.ts` (pasted keys), `providerProbe.ts` (the Test button), `providerRoutes.ts`.

- **Entries.** An entry has a generated id (`p-...`), a label the owner edits, a type and its settings. The old three kept their ids (`openrouter`, `bedrock`, `custom`, which is now an Anthropic-compatible entry named "Your own API"), so pins keep working. `openrouter` and `custom` are always kept, even empty; only an empty, unpinned Bedrock is dropped, and a removed id is never reused. A first start (no file) begins with those two, off. A removed entry stays removed. The old file is copied once to `providers.json.before-list-<hash>` first, and a broken file is kept once as `.broken-<hash>`, not at every start. Adding or removing an entry saves or deletes its key first; a key with no entry is deleted at the next clean read. Two entries with one label show as "Name" and "Name (2)" in every list.
- **Off by default.** Each provider is turned on in Settings. A space, or a new agent, picks one; the default is the normal Claude login. The lead follows its own setting, `lead-engine.json` (see "Lead engine" below): automatic by default, or a kind with an optional provider and model.
- **Pinned on the first run.** An agent keeps what it started on, also on resume. An agent that started on the normal login stays on it. A pinned provider that is later turned off refuses to start; it never falls back to the owner's login.
- **Key.** Pasted in a password box in Settings, or named as an environment variable ("Advanced"). A pasted key wins over the variable. Pasted keys are kept in `provider-secrets.json` in the data folder, mode 600, never in `providers.json`. No API returns one: Settings shows only "key set" and the last 4 characters (not for keys under 12 characters). A file, not the OS keyring: a keyring can be locked when Got6 runs in the background, and the macOS command takes the key as a process argument. A key is saved for one type and address; changing either removes it. A removed entry deletes its key.
- **Local.** The address starts as Ollama's (`http://127.0.0.1:11434`); LM Studio is `:1234` and llama.cpp server `:8080`. No key is needed, a model name is. With no key, a placeholder token is sent (Claude Code wants one, and without it would use the saved login). **Test** asks `GET <address>/v1/models` with the saved key if any, never follows a redirect, waits 5 seconds, reads at most 256 KB, and shows one line plus up to a few model names. It never shows the answer. Bedrock has no Test.
- **Key flow.** `providersStore.startFor` (called by the engine in `startRun`) reads the variable at spawn. `ownedSpawn` drops that variable from every agent's inherited environment, then adds the provider's variables last, for that run only. The engine redacts the key from every output line of the run before parsing; the list is every pasted key (also of entries that are off), every key replaced or removed since Got6 started, and the values of all named variables. Errors name the variable, never the value. Keys of 16 characters or more are also dropped by `shellEnv`; shorter ones rely on the engine's redaction.
- **Your own API:** the address is https, or plain http for this computer and home networks only (`localhost`, `::1`, 127.x, 10.x, 172.16-31.x, 192.168.x, Tailscale's 100.64/10, `*.local`; `src/shared/homeNetwork.ts`); no user info, query or fragment. Settings shows one warning line when a key would go over plain http to another machine.
- **No plan bars.** Cost comes only from the run's own total, a local list-price estimate.

| Provider | Environment for the run |
|---|---|
| OpenRouter | `ANTHROPIC_BASE_URL=https://openrouter.ai/api`, `ANTHROPIC_AUTH_TOKEN=<key>`, `ANTHROPIC_API_KEY=""`, `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1` |
| Bedrock | `CLAUDE_CODE_USE_BEDROCK=1`, `AWS_REGION`, optional `AWS_PROFILE`, optional `AWS_BEARER_TOKEN_BEDROCK=<key>`; the AWS credential chain applies without a key |
| Your own API | `ANTHROPIC_BASE_URL=<address>`, `ANTHROPIC_AUTH_TOKEN=<key>`, `ANTHROPIC_API_KEY=""`, `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1` |

An optional model per provider sets `ANTHROPIC_DEFAULT_OPUS_MODEL`, `_SONNET_`, `_HAIKU_` and `CLAUDE_CODE_SUBAGENT_MODEL`. Got6 never reads or edits the owner's Claude Code settings file and does not use `/setup-bedrock`.

Unconfirmed: stream-json and tool calls through each provider; that empty `ANTHROPIC_*` values act as intended; Bedrock SSO refresh in headless mode; the betas switch for Claude models behind OpenRouter.

Sources: https://openrouter.ai/docs/guides/guides/claude-code-integration, https://code.claude.com/docs/en/amazon-bedrock, https://code.claude.com/docs/en/llm-gateway-connect.

## Lead engine

What runs the lead is one setting: `lead-engine.json` in the data folder holds a choice (`kind`, `provider` or null, `model` or null; names only) or nothing, which is automatic. Code: `src/server/settings/leadEngine.ts` (pure rules), `leadEngineStore.ts`, `leadEngineRoutes.ts` (`GET`/`PUT /api/lead-desk/engine`), `leadFacts.ts` (what this computer can do, from the adapters). The Settings row is `web/src/LeadEngineChoice.tsx` over the pure `leadEngineRow.ts` (every status word comes from the view) and `leadEngineApi.ts`.

- **Automatic** picks the first kind that can lead, is installed and whose own login is not known to be missing. If none, the first installed kind (its start then shows the sign-in problem), as before. If none is installed, the start is refused (`no_lead_kind`: "No agent that can lead is installed. Install one in Setup."); a login check that fails counts as not known. Automatic never picks a provider: an API key is used only when the owner chooses it (Setup saves that choice, with its main button, when the picked agent that will lead is a provider). A saved file that cannot be read, or names a kind that cannot lead, refuses the start with a plain note; it is never read as automatic. An install from before the setting gets what it had.
- **A choice** is used as it is. A provider that is off or has no key refuses the start; it never falls back to another login or provider.
- **Codex can lead** (held, see Codex above). Automatic still picks Claude first.
- **Claude counts as installed only when its program is found** (`claudeFound` in `claudeLaunch.ts`: PATH, then `~/.local/bin`, the same rules as its start; a found one is remembered 30 s, a missing one is looked for each time). OpenRouter and your own API run the same program, so they need it too. Tests put a harmless stand-in on PATH: `tests/tempGuard.ts` makes it once per run, `tests/setupClaudeStub.ts` puts it first on each file's PATH.
- **A refused start says why.** `POST /api/lead-desk/start` answers `provider_off` (409, before anything is created) or `start_failed` with a plain `note` when a provider's run could not start (for example its key variable is empty). The note holds names only, never a key. A normal-login failure keeps only the generic code.
- **The kind matters.** The saved choice applies only to the lead of the kind it names; a lead of another kind keeps what it started on. The provider is checked before anything is created, so a refused start leaves no tab.
- **Fresh starts decide.** A new lead start and a fresh session of the same lead (handover) read the setting; a resume keeps what the lead started on. For automatic, a fresh session of a running lead keeps what it started on.
- **The view** (`choices`) says per row whether it could lead and is ready, and for each own login `login`: true, false, or null when it cannot be told (macOS keeps Claude's login in the Keychain, so it reads null there, never signed out).
- **A model** is only saved with a provider; a model without one is refused (its own id, for example `anthropic/claude-sonnet-4.5`); it replaces the provider's saved model for the lead.
- **What a provider run drops.** Its status-line limits never reach the Claude plan bars (`onProvider` in the usage tracker); the saved effort stays, and a saved model alias (for example `sonnet`) stays because the provider's own model answers to it. A full Claude id is left out on OpenRouter and Bedrock, which do not know it, and on your own API when a model is set for it (that one wins, for the lead the one chosen for it); your own API with no model set may be a gateway that takes plain ids, so it keeps the id. One rule (`savedRunArgs`) serves a first start and a resume; the lead's role text does not send the owner to claude.ai connector settings (both texts are kept at the start; the one for the login the session runs on now is sent, so a handover that changes login gets the right one).
- **Owner only on this computer.** The lead's calls get 403; a paired device may read it but not change it. Replies hold names and flags, never a key.
