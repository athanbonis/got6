import { deniedNote, deniedToolNames, type DeniedBy, type DeniedCall, type DeniedWho } from "./deniedNote.js"
import type { ActivityStep } from "../../shared/activity.js"
import type { PermissionMode } from "../../shared/permissionMode.js"
import type { AgentStatus, BlockedBy, StepItem } from "../../shared/types.js"
import type { Found } from "../../shared/connections.js"
import type { AccountStatus } from "../../shared/accounts.js"
import { TOOL_CALLS_BEFORE_NUDGE } from "./stepNudge.js"
import { addTurnWrites } from "../../shared/turnWrites.js"
import { addArtifactLink, type ArtifactLink } from "../../shared/artifactLinks.js"

// What an agent run without a terminal reports, read from its own output. Agent-neutral; each agent's adapter maps its stream to this.
export type HeadlessEvent =
  | { kind: "session"; sessionId: string; model: string | null }
  // The slash commands the agent says it supports here, from its start-up report; model: the one it started with.
  | { kind: "commands"; model: string | null; names: string[] }
  // Which of Jira, Slack, Calendar and Gmail the agent says it has connected, from its start-up report. Sources only, never
  // server names; own: only the ones that also work through an API provider.
  | { kind: "connectors"; all: Found[]; own: Found[] }
  // Text the agent wrote in its main conversation (not a helper's).
  | { kind: "text"; text: string }
  // Reply text while it is being written (only from a run started with draftArgs): fresh starts a new message, text is
  // added to the end. Read only by Talk mode; the stored reply still comes whole at turnEnd.
  | { kind: "draft"; text: string; fresh: boolean }
  // Tokens the latest model call read and wrote: how full the context is now.
  | { kind: "context"; inputTokens: number; outputTokens: number }
  // The same, while a turn runs: tokens in the context now, the window, and the size where the agent compacts on its own
  // (windowSize and compactAt in tokens). Only kinds that save their notebook before compacting report it.
  | { kind: "contextLive"; tokens: number; windowSize: number; compactAt: number }
  // The agent's own compaction of its context began or ended.
  | { kind: "compaction"; phase: "started" | "ended" }
  // A tool call the agent was not allowed to make, and nobody could approve.
  | ({ kind: "denied"; toolUseId: string } & DeniedCall)
  // What is known about a refused call. Only evidence: it counts when the call is also reported as denied.
  | { kind: "refused"; toolUseId: string; by?: DeniedBy; nothingRan: boolean }
  // A helper (subagent) started; toolUseId is the call that started it, when known.
  | { kind: "helperStart"; helperId: string; toolUseId: string | null; name: string; background: boolean; task?: string; model?: string; type?: string }
  // A helper moved to the background (background set), or ended.
  | { kind: "helperUpdate"; helperId: string; background: boolean | null; ended: boolean }
  // Results of the main conversation's tool calls came back.
  | { kind: "toolResults"; toolUseIds: string[] }
  // A file tool call (the agent's or a helper's) wrote these files and succeeded; full paths.
  | { kind: "wrote"; paths: string[] }
  // A claude.ai artifact call (the agent's or a helper's) came back with its link (artifacts runs only).
  | { kind: "artifact"; link: ArtifactLink }
  // The start-up report says whether the claude.ai artifacts server is there (on) or not.
  | { kind: "artifactsServer"; on: boolean }
  // The agent's own step list (such as a todo list) now has this many steps not done.
  | { kind: "todos"; open: number; done: number; total: number; now?: string; items?: StepItem[] }
  // The plan's usage limit: fine, close to it, or reached.
  // resetsAt (epoch ms) and window: when the agent says which window is full and when it resets.
  | { kind: "rateLimit"; status: "allowed" | "warning" | "rejected"; resetsAt?: number; window?: LimitWindow }
  // The plan's usage windows, when the agent reports them in its stream; passed on with the turn's usage.
  | { kind: "limits"; limits: RunLimits }
  // Got6's guidance as a new session was really told it; null when it was left out (guidanceAtStartOnly agents).
  | { kind: "guidance"; text: string | null }
  // Something the owner should read, said by the agent outside its conversation (such as a sign-in error).
  | { kind: "notice"; text: string }
  // The running turn answers these messages from now on (ids Got6 gave them; answersById agents only).
  | { kind: "answering"; ids: string[] }
  // The agent took these messages in (ids Got6 gave them; reportsPickup agents only).
  | { kind: "taken"; ids: string[] }
  // The agent's answer to a live permission mode change (modeLine): took is false when it refused or named another mode.
  | { kind: "modeAnswer"; took: boolean }
  | {
      kind: "turnEnd"
      replyId: string | null
      sessionId: string | null
      ok: boolean
      // The turn's final text, when the agent gives it.
      text: string | null
      denied: ({ toolUseId: string } & DeniedCall)[]
      costUsd: number | null
      // Tokens this turn used, as the owner counts them: input, output and cache writes, not cache reads. Absent or null when unknown.
      spentTokens?: number | null
      // Context window size by model id, when reported.
      contextWindows: Record<string, number>
      // The message ids this turn answered, when the agent reports them (answersById).
      answered?: string[]
      // Message ids this end gives up on: the agent refused them, so nothing answers them and they were never taken in.
      dropped?: string[]
    }

// What Got6 shows for a permission request: the tool and a short description of the call.
export interface PermissionAsk {
  toolName: string
  description: string
  // Files the call would write, when the adapter knows it (a file edit); absent otherwise.
  writes?: string[]
  // The agent's own Auto check blocked it and the owner is asked to let it run once; never allowed unasked.
  blocked?: BlockedBy
  // The allow rule "Don't ask again" would save for this call, only when the adapter surely recognises it as safe.
  rule?: string
}

// The owner's Settings that shape a run's token use. Defaults (shared/got6Settings) when a run is given none.
export interface TokenSettings {
  subagentModel: string
  helperCap: number
  cacheTtl: string
  // The context size, in tokens, an agent run hands over (and compacts) at.
  contextTokens: number
  // The lead's runs leave out the owner's skills, commands and project settings (Settings, on by default); absent is on.
  leadTrimmed?: boolean
  // A trimmed lead keeps the owner's claude.ai connectors and MCP servers (Settings, on by default); absent is on.
  leadConnectors?: boolean
  // Agent runs get claude.ai artifacts where the kind and login allow (Settings, on by default); absent is on.
  agentArtifacts?: boolean
}

// Which of the plan's windows is full.
export type LimitWindow = "fiveHour" | "sevenDay"

// A usage window as the agent reports it: percent used and the reset time in Unix seconds.
export interface RunLimitWindow {
  usedPercentage: number
  resetsAt: number
}
export interface RunLimits {
  fiveHour: RunLimitWindow | null
  sevenDay: RunLimitWindow | null
}

// How the agent asks Got6 for permission: an MCP tool on Got6's local endpoint.
export interface HeadlessPermissions {
  // MCP config (JSON text) pointing at Got6's endpoint; it holds the run's token, so it goes in a private file.
  config(url: string, token: string, timeoutMs: number): string
  // Start arguments that load that config file and use its tool for permission prompts.
  args(configFile: string): string[]
  // The tool call's arguments to what Got6 shows; null when unreadable.
  parse(args: unknown): PermissionAsk | null
  // The tool's result text for an answer.
  answer(allow: boolean, reason: string, by?: DeniedBy): string
}

// Got6's MCP tools (such as the worktree tool) for an agent that asks for permission another way (no prompt tool).
// The run's token is passed in the environment variable named tokenEnv, never in an argument.
export interface HeadlessMcp {
  // tools: given when the run reaches the agent tools; shown is all it may see, preApproved the ones that never ask.
  // toolTimeoutSec: how long the agent waits for one tool call, for a kind whose default is shorter than an owner's answer.
  args(url: string, tokenEnv: string, tools?: { shown: readonly string[]; preApproved: readonly string[]; toolTimeoutSec?: number }): string[]
  // Every run of this kind reaches the agent tools (ask_owner and the rest) with no prompt tool. The kind must ask for the others itself.
  agentTools?: boolean
}

// The environment variable that carries the run's MCP token for HeadlessMcp.
export const GOT6_MCP_TOKEN_ENV = "GOT6_MCP_TOKEN"

// The owner's answer to a permission request.
export interface PermissionOutcome {
  allow: boolean
  reason: string
  // Who denied it; absent on an allow.
  by?: DeniedBy
}

// A run's way to ask the owner, opened by the permission host (permissions/permissionHost.ts).
export interface PermissionChannel {
  // The config file to give the agent; it holds the token. Empty when the run has no prompt tool (no file is written).
  configFile: string
  // Got6's MCP endpoint and this run's token, for an agent that reaches the endpoint without a config file.
  url?: string
  token?: string
  // Asks the owner directly, for an agent that asks in its own protocol; denies once the channel is closed.
  ask?(ask: PermissionAsk): Promise<PermissionOutcome>
  // Lets the next prompt-tool request for exactly this call through without a card, once; used is told when it is.
  grantOnce?(ask: PermissionAsk, used: () => void): void
  // Drops grants not used yet.
  dropGrants?(): void
  // Denies what is waiting and refuses the token from now on.
  close(): void
}

export interface PermissionHost {
  // null when Got6 cannot take requests yet (not listening) or the file cannot be written.
  // permissions: the agent's MCP prompt tool; null when it asks another way (through ask) and only uses Got6's other MCP tools.
  open(paneId: string, permissions: HeadlessPermissions | null, onChange: (waiting: number) => void): PermissionChannel | null
}

// What the latest run of an agent kind reported about its connectors (settings/connectionsStore.ts keeps it).
export interface ConnectorReport {
  // Every matched server.
  all: readonly Found[]
  // What counts for a run through a provider (the agent's own rule decides; the adapter's stream reader builds it).
  own: readonly Found[]
}

// How a run reaches Got6 while it lives, for a session that speaks a protocol (see HeadlessSession).
export interface HeadlessIo {
  // Writes once to the agent's input; false when it is closed, so nothing was written.
  write(text: string): boolean
  // Asks the owner on a permission card; resolves once, with a deny when Got6 cannot ask or the run stops.
  ask(ask: PermissionAsk): Promise<PermissionOutcome>
  // What the session found outside a line it read (after an answer came back); ignored once the run is over.
  emit(line: HeadlessLine): void
  // Ends the run now with this note (such as settings the agent did not take); the session is kept for a later resume.
  stop(note: string): void
}

// One run of an agent that speaks a long-lived protocol on its input and output (requests, answers, its own
// requests to Got6), in place of userLine and readLine. Made once per process, right after it starts.
export interface HeadlessSession {
  // images: absolute paths of attached pictures, for an agent that takes them apart from the text (imagesApart); line sessions ignore them.
  // Sends the owner's message once, now or when the agent is ready for it; false when it cannot be taken.
  send(text: string, messageId?: string, images?: readonly string[]): boolean
  // One line of the agent's output; may write answers through HeadlessIo.
  readLine(line: string): HeadlessLine
  // Got6's own text into the turn now running, never stored and never its own turn. True only when it was sent; false
  // when nothing was (no turn it can go into, or a message of the owner still waits), and then nothing is kept.
  steerNow?(text: string): boolean
  // Changes the permission mode from the next turn on; false when this session can't (then it keeps its mode).
  setMode?(mode: PermissionMode): boolean
}

export interface HeadlessSessionStart {
  // The session to continue; null starts a new one.
  resumeId: string | null
  cwd: string
  // The agent's name, for a kind that scopes its writes by agent (Codex's branch folder).
  name?: string
  // The permission mode this run starts with (a job's own, else the space's); null when none is set. The session may
  // send it in its protocol too, and must check the agent took it.
  mode: PermissionMode | null
  // The lead: read-only.
  readOnly: boolean
  // Got6's base guidance for the run (src/shared/agentGuidance.ts); absent or "" for none (the lead).
  instructions?: string
  // This run is the Lead desk's lead. A kind with heldLeadArgs must then hold it: no commands, no edits, reads only
  // through Got6's read tool.
  lead?: boolean
  // The lead keeps the owner's MCP servers (Settings "Lead uses my connectors"); absent is on.
  leadConnectors?: boolean
  // The agent's extra folders (the ones dirArgs would add): its worktrees in other repos, or in a plain space folder its repos'
  // main checkouts. For a kind that limits its own writes (Codex's sandbox) to open the right ones.
  dirs?: readonly string[]
}

// How to start a program without a shell: the file and the arguments before the agent's own.
export interface HeadlessLaunch {
  file: string
  prefix: string[]
}

// How Got6 runs one kind of agent as a process it owns.
export interface HeadlessAgent {
  command: string
  // The product's name, for a line that says its own rules blocked something; absent: "the agent's own program".
  productName?: string
  // A stopped run can be resumed on the same session with nothing lost, so Got6 may stop it when idle (hibernate). Absent: never stopped for that.
  resumes?: true
  // Where the command is found; absent runs command as is. Null: not found, so the run cannot start.
  launch?(): HeadlessLaunch | null
  // What to do when the command cannot be found, e.g. how to install it; absent: a plain "install it".
  installHint?(platform: NodeJS.Platform): string
  // resumeId continues an earlier session; extra are the adapter's own start arguments.
  args(resumeId: string | null, extra: readonly string[]): string[]
  // Start arguments for a space's permission mode; absent means the agent's own settings decide.
  modeArgs?(mode: PermissionMode): string[]
  // Start arguments for the space's saved "Don't ask again" rules; the adapter drops any it would not make itself. Absent: none.
  allowRuleArgs?(rules: readonly string[]): string[]
  // Got6 only runs this kind read-only (no edits, no commands). Setup reads this to say so; lifting the limit removes it.
  readOnly?: true
  // Start arguments that take away the agent's file-editing tools; absent means read-only cannot be asked for.
  // run: for the lead, the one place it may still write (its own memory folder) is allowed by the kind when it can be
  // held to that; configDir is the login folder the run uses (an account's, else the kind's default).
  readOnlyArgs?(run?: { lead: boolean; cwd?: string | undefined; configDir?: string | undefined }): string[]
  // Start arguments for a space whose repo isn't trusted: none of the repo's own agent settings or MCP servers, only
  // the user's and Got6's. Absent means the kind ignores trust.
  untrustedArgs?(): string[]
  // Start arguments giving access to other folders (the agent's extra worktrees); absent means it cannot have them.
  dirArgs?(folders: readonly string[]): string[]
  // The extra folders a list of start arguments names (the ones dirArgs made); for a kind whose own session needs them.
  dirsIn?(args: readonly string[]): string[]
  // Start arguments adding the hooks that guard and set up a worktree the agent enters later; absent means it cannot start in the main checkout.
  worktreeHookArgs?(): string[]
  // Start arguments adding the hooks every run gets: the one that saves the agent's notebook when it compacts, and the
  // one that asks the owner when the agent's own Auto check blocks a call. Absent means the kind has no such hooks.
  compactHookArgs?(): string[]
  // Start arguments adding the hook that queues heavy commands (test runs, builds, installs); absent means the kind cannot be queued.
  queueHookArgs?(): string[]
  // For an agent in a plain space folder (Spaces as folders): start arguments that pre-allow Got6's worktree tool,
  // and environment that loads each added folder's instructions. Absent means none.
  folderSpaceArgs?(): string[]
  folderSpaceEnv?: Readonly<Record<string, string>>
  // For the Lead desk's lead (beta): start arguments that pre-allow its tools on Got6's MCP server. Absent means the kind can't lead.
  leadArgs?(): string[]
  // For a kind whose lead is held (no prompt tool): the start arguments that switch off its commands and keep it from
  // editing files. The run reaches Got6's lead tools and read tool through mcp, shown and pre-approved; its session is
  // told it is the lead (HeadlessSessionStart.lead) and must refuse to start unless the lead is held. A read-only lead
  // job is allowed for such a kind. Absent: the kind can lead only through leadArgs.
  // mode: the one this run starts with, null when none is known (then the strictest).
  heldLeadArgs?(mode: PermissionMode | null): string[]
  // One web search in a process of its own, for a held lead's web_search; absent: the kind's lead has no such tool.
  search?: HeadlessSearch
  // Run before each start of the lead desk's lead, with its folder: sets up what that folder needs (Claude: its notes permission). Must not throw.
  prepareLeadFolder?(folder: string): void
  // Start arguments that make the run also report its reply text while it writes it (draft events), for Talk mode.
  // Output only: what the model is sent stays the same. Absent means the text comes at turn end only.
  draftArgs?(): string[]
  // userLine takes a message id and the agent reports which ids each turn answers (answering events, turnEnd.answered),
  // so Talk mode follows the right turn even when the agent folds a message into a running turn. Absent: counted.
  answersById?: boolean
  // send (or userLine) takes a message id and the agent reports when it takes that message in (taken events), which may
  // be long after it was sent. Absent: the chat's check marks go by the agent's status and replies.
  reportsPickup?: true
  // Token-saving start arguments and environment for a run (the lead or another agent); absent means none. The environment
  // is a default: the owner's own value for a name wins.
  // guidance: what Got6 tells this run (src/shared/agentGuidance.ts); "" for the lead.
  tokenArgs?(run: { lead: boolean; settings?: TokenSettings; guidance?: string; cwd?: string }): string[]
  // The run is told Got6's guidance at start (tokenArgs or its session's instructions); absent means it is not delivered.
  takesGuidance?: true
  // Only a new session is told it, and says so with a guidance event; a resumed one keeps what it was first told.
  guidanceAtStartOnly?: true
  tokenEnv?(run: { lead: boolean; settings?: TokenSettings }): Record<string, string>
  // A stdin line asking the agent for a fresh connector report (count: 1, 2, ...), answered on stdout as a connectors
  // event. Sent while a report still has sources connecting. Absent: only the start-up report counts.
  connectorCheckLine?(count: number): string
  // A stdin line that changes the running session's permission mode (count: 1, 2, ...), answered on stdout as a
  // modeAnswer event. Absent: a line session takes a new mode only when it starts or resumes.
  modeLine?(mode: PermissionMode, count: number): string
  // tokenArgs and tokenEnv trim the lead when TokenSettings.leadTrimmed is on (and drop its connectors when
  // leadConnectors is off); absent means the kind's lead always loads everything.
  trimsLead?: true
  // The kind can run against an API provider by environment alone (API providers, beta); absent means it cannot.
  apiProviders?: true
  // claude.ai artifacts for agent runs (not the lead, not read-only jobs) on the kind's own login: args and env turn
  // them on; offReason says in plain words why they stay off with this environment (an API key, a gateway, a switch),
  // null when nothing does. missingNote: said once when a run that asked for them reports no artifacts server.
  artifacts?: { args(): string[]; env: Readonly<Record<string, string>>; offReason(env: Readonly<Record<string, string | undefined>>): string | null; missingNote: string }
  // Environment that points a run at one account's own login folder; absent means the kind has one account only.
  accountEnv?(folder: string): Record<string, string>
  // The login folder the kind uses without accountEnv (its default account); absent when not known.
  defaultAccountFolder?(env: Readonly<Record<string, string | undefined>>, homedir: string): string
  // Browser sign-in into an account's folder (with accountEnv): the agent's own login command, run with no window and
  // its input closed. It prints a sign-in page link, opens the browser itself, and exits 0 once signed in.
  // hosts: the only hosts a printed link may point at (https only). Absent: sign-in is in a terminal only.
  login?: { command: string; args: readonly string[]; hosts: readonly string[]; exclusive?: string }
  // Who is signed in to a folder: the agent's own read-only status command, and a parser that keeps only
  // AccountStatus's fields (null when the output is not understood). Absent: not shown.
  // stderr: the answer is on the error stream (read instead of stdout); parse also gets the exit code (null: unknown).
  authStatus?: { command: string; args: readonly string[]; stderr?: true; parse(output: string, code: number | null): AccountStatus | null }
  // A short line shown once where an account of the kind is added (what a new account starts without, and what the environment
  // may override); absent: none.
  accountNote?(env: Readonly<Record<string, string | undefined>>): string
  // The kind cannot start on an existing session, so a run that resumes one belongs to an agent that already ran: it stays on
  // the account it started on (or the usual login if it began before accounts), and is refused if that login data is gone.
  accountFollowsSession?: true
  // For a home folder entry's name: the account name it suggests when it looks like one of the kind's login folders
  // (".claude-smt" gives "smt"), else null. Only names are looked at. Absent: nothing is suggested.
  accountFolderLabel?(name: string): string | null
  // The context size, in tokens, at which the run compacts on its own; null when it does not or is not known.
  compactionPoint?(run: { lead: boolean; settings?: TokenSettings }): number | null
  // Start arguments that let a run read one folder (Got6's attachments) without asking: read only, nothing else.
  // Absent means the kind asks as usual.
  readFolderArgs?(folder: string): string[]
  // The whole start argument list, with flags the agent takes once (given by several sources) merged; absent keeps it as is.
  mergeArgs?(args: readonly string[]): string[]
  // A line-based agent: one line for its input that sends text as the user's message, and its output lines.
  userLine?(text: string, messageId?: string): string
  parseLine?(line: string): HeadlessEvent[]
  // One line the agent wrote to stderr; absent means stderr is not read.
  parseErrorLine?(line: string): HeadlessEvent[]
  // The same line parsed once, with the steps for the "What it did" log; without it, nothing is logged.
  readLine?(line: string): HeadlessLine
  // A protocol agent: its session per run, in place of userLine and readLine.
  session?(start: HeadlessSessionStart, io: HeadlessIo): HeadlessSession
  // Asks for permission through Got6's MCP prompt tool.
  permissions?: HeadlessPermissions
  // Reaches Got6's MCP tools without the prompt tool; used only when the run has such tools.
  mcp?: HeadlessMcp
  // The kind compacts mid-turn with no gap, so Got6 asks for the notebook earlier, through save_notebook (it reports
  // contextLive and compaction events and takes steerNow). Absent: Got6 does nothing of this.
  savesNotebookBeforeCompaction?: true
}

export interface SearchSource {
  title: string
  url: string
}

// What a search found, as the agent told it (untrusted); queries: what it really searched for. Or why there is no answer.
export type SearchFound = { ok: true; text: string; sources: SearchSource[]; queries: string[] } | { ok: false; note: string }

export interface HeadlessSearchStart {
  query: string
  // A fresh empty folder.
  cwd: string
  // The process's environment.
  env: Readonly<Record<string, string>>
}
export interface HeadlessSearchIo {
  write(text: string): boolean
  // Called once; the process is ended then.
  done(found: SearchFound): void
}
export interface HeadlessSearchSession {
  readLine(line: string): void
}

// A kind that can run one web search and nothing else. The session sends the query only once the agent confirmed the run
// can do nothing but search, and ends it when it tries to.
export interface HeadlessSearch {
  // The whole argument list; lead: the lead's own start arguments (its model).
  args(lead: readonly string[]): string[]
  session(start: HeadlessSearchStart, io: HeadlessSearchIo): HeadlessSearchSession
}

// A line-based agent as a session: each message is one userLine, each output line is read on its own.
export function lineSession(agent: HeadlessAgent, io: Pick<HeadlessIo, "write">): HeadlessSession {
  return {
    send: (text, messageId, _images) => (agent.userLine ? io.write(agent.userLine(text, messageId)) : false),
    readLine: (line) => (agent.readLine ? agent.readLine(line) : { events: agent.parseLine?.(line) ?? [], steps: [] }),
  }
}

export interface HeadlessLine {
  events: HeadlessEvent[]
  steps: ActivityStep[]
}

export const BLOCKED_NOTE_TAIL = "Got6 could not ask you about them."
export const RATE_WARNING_NOTE = "Close to the plan's usage limit."
export const RATE_REJECTED_NOTE = "The plan's usage limit is reached; the agent can't go on until it resets."
export const PROVIDER_LIMIT_NOTE = "The API provider refused: its limit is reached. The agent does not go on by itself."

export type RunOutput =
  | { kind: "status"; status: AgentStatus }
  | { kind: "session"; sessionId: string }
  | { kind: "commands"; model: string | null; names: string[] }
  | { kind: "connectors"; all: Found[]; own: Found[] }
  // wrote: the previewable files the turn wrote (shared/turnWrites.ts), when any.
  // artifacts: the claude.ai artifacts the turn created or updated, when any.
  | { kind: "reply"; replyId: string; text: string; sessionId: string | null; wrote?: string[]; artifacts?: ArtifactLink[] }
  | { kind: "artifactsServer"; on: boolean }
  | { kind: "note"; text: string }
  // The turn ended because the plan's usage limit is reached; resetsAt in epoch ms, null when not told.
  | { kind: "limit"; sessionId: string | null; resetsAt: number | null; window: LimitWindow | null }
  // limits: only when the agent reported its plan's windows in its stream.
  | { kind: "usage"; sessionId: string | null; modelId: string | null; inputTokens: number | null; outputTokens: number | null; contextWindow: number | null; costUsd: number | null; spentTokens?: number; limits?: RunLimits }
  | { kind: "helper"; helperId: string; name: string; running: boolean; task?: string; model?: string; type?: string }
  | { kind: "todos"; open: number; done: number; total: number; now?: string; items?: StepItem[] }
  // The turn's main-conversation tool calls reached the nudge threshold; given once a turn.
  | { kind: "toolCalls"; count: number }
  | { kind: "guidance"; text: string | null }
  // The agent took these messages in.
  | { kind: "taken"; ids: string[] }
  | { kind: "contextLive"; tokens: number; windowSize: number; compactAt: number }
  | { kind: "compaction"; phase: "started" | "ended" }
  // The running turn's latest text written before a tool call; null once the turn ends. Never a reply.
  | { kind: "update"; text: string | null }

type Helper = { toolUseId: string | null; background: boolean }

export interface RunState {
  sessionId: string | null
  model: string | null
  lastText: string | null
  // The previewable files this turn wrote so far; the reply takes them.
  wrote: string[]
  // The claude.ai artifacts this turn created or updated so far; the reply takes them.
  artifacts: ArtifactLink[]
  context: { inputTokens: number; outputTokens: number } | null
  denied: ReadonlyMap<string, DeniedCall>
  // This turn's refused calls by tool use id; read only at the turn's end.
  refusals: ReadonlyMap<string, { by?: DeniedBy; nothingRan: boolean }>
  // How the chat's line about denied calls names the agent.
  who: DeniedWho
  turns: number
  // Got6 answers this run's permission prompts, so a denial was the owner's answer or a timeout.
  askHost: boolean
  helpers: ReadonlyMap<string, Helper>
  // Main-conversation tool results seen since the last send.
  toolCalls: number
  rateLimit: "allowed" | "warning" | "rejected"
  // What the last "rejected" said about its reset; null when it said nothing.
  rejected: { resetsAt: number | null; window: LimitWindow | null } | null
  // The plan's windows the agent last reported; null when it reports none.
  limits: RunLimits | null
  // The reply text written so far in this turn's latest message (draft events); null when none. It belongs to turn
  // turns + 1, the one running now.
  draft: string | null
  // The running turn's latest text that a tool call followed (see "toolStart"); null when none.
  update: string | null
  // A turn is running (a send, or the agent's own output since the last turn end).
  open: boolean
  // Messages sent in this run, and how many had been sent when it last settled (see "settled").
  sends: number
  settledSends: number
  // Turns ended when it last settled: a counted send from before then, for a later turn, will get no turn of its own.
  settledTurns: number
  // Counted (agents without message ids): turns still to end for what was sent, counting the one running now; send n
  // is answered by turn turns + waiting.
  waiting: number
  // By message id (answersById): "yes" once the agent has reported an id; "no" when a turn ended without one while
  // ids were waiting (an older version); until then, counted.
  byId: "unknown" | "yes" | "no"
  // The agent has reported a message as taken in, so it can be trusted to for the next ones.
  pickupSeen: boolean
  // The ids the running turn answers now, and ids sent and not answered yet.
  answering: readonly string[]
  unanswered: readonly string[]
  // The last few ended turns: number, the ids they answered, and their reply (null when they wrote none).
  ended: readonly EndedTurn[]
}

export interface EndedTurn {
  turn: number
  ids: readonly string[]
  reply: string | null
}

// Ended turns kept per run, so a slow poll still finds its reply after the next turn ends.
export const KEPT_TURNS = 5
// Ids kept waiting per run.
const MAX_UNANSWERED = 64

// The turn that answers a send: in one run, its count (sent), the turn number counted, and its id when it has one.
export interface SendMark {
  sent: number
  turn: number
  id?: string
}

export function markOfSend(state: RunState, id?: string): SendMark {
  return { sent: state.sends, turn: state.turns + state.waiting, ...(id === undefined ? {} : { id }) }
}

// What the turn that answers a send has said: its draft while it runs, then its reply. done: that turn ended, or it
// is known that none will (the agent settled without it). Never an earlier turn's draft or reply: better nothing than
// the wrong answer.
export interface TurnView {
  draft: string | null
  reply: string | null
  done: boolean
}

const NOTHING_MORE: TurnView = { draft: null, reply: null, done: true }
const NOT_YET: TurnView = { draft: null, reply: null, done: false }

export function turnView(state: RunState, mark: SendMark): TurnView {
  const given = mark.sent <= state.settledSends
  if (mark.id !== undefined && state.byId === "yes") {
    const id = mark.id
    const ended = state.ended.find((entry) => entry.ids.includes(id))
    if (ended) return { draft: null, reply: ended.reply, done: true }
    if (state.answering.includes(id)) return { draft: state.draft, reply: null, done: false }
    return given ? NOTHING_MORE : NOT_YET
  }
  // Counted: settled before its turn came, so the count for it was off (folded or dropped). Never a later turn's reply.
  if (given && mark.turn > state.settledTurns) return NOTHING_MORE
  if (state.turns >= mark.turn) {
    const ended = state.ended.find((entry) => entry.turn === mark.turn)
    // Gone from the kept turns: say nothing rather than guess.
    return { draft: null, reply: ended?.reply ?? null, done: true }
  }
  // An earlier turn is still running: what it writes is not this turn's.
  return { draft: state.turns + 1 === mark.turn ? state.draft : null, reply: null, done: false }
}

// After a turn ends, how long the agent may stay quiet while something sent still waits before Got6 takes it that
// nothing more comes for it (the agent folded it into the turn that ended, or dropped it). Counted, a send folded
// into a running turn would otherwise shift every later count by one. By id a late answer still has its id, so the
// wait is long; it only ends a wait that would never end.
export const SETTLE_MS = 8_000
export const SETTLE_BY_ID_MS = 60_000

// Whether the run should settle after quiet, and how long to wait: null when nothing waits.
export function settleAfter(state: RunState): number | null {
  if (state.open) return null
  // By id only the ids count (the turn count may be off by folded sends, and is not used).
  if (state.byId === "yes") return state.unanswered.length > 0 ? SETTLE_BY_ID_MS : null
  return state.waiting > 0 ? SETTLE_MS : null
}

// sent: id when the message went with one. settled: the agent stayed quiet after a turn (see SETTLE_MS).
// toolStart: a line started a tool call of the main conversation, so the text before it was not the reply.
export type RunInput = HeadlessEvent | { kind: "sent"; id?: string } | { kind: "exited" } | { kind: "settled" } | { kind: "toolStart" }

// Helpers kept per run; the oldest go first.
export const MAX_HELPERS = 50

export function newRunState(sessionId: string | null = null, askHost = false, who: DeniedWho = { lead: false }): RunState {
  return { sessionId, model: null, lastText: null, wrote: [], artifacts: [], context: null, denied: new Map(), refusals: new Map(), who, turns: 0, askHost, helpers: new Map(), toolCalls: 0, rateLimit: "allowed", rejected: null, limits: null, draft: null, update: null, open: false, sends: 0, settledSends: 0, settledTurns: 0, waiting: 0, byId: "unknown", pickupSeen: false, answering: [], unanswered: [], ended: [] }
}

// A draft longer than this stops growing; Talk mode only needs its first sentences.
export const MAX_DRAFT = 20_000

function grownDraft(draft: string | null, input: Extract<HeadlessEvent, { kind: "draft" }>): string {
  const base = input.fresh ? "" : (draft ?? "")
  return base.length >= MAX_DRAFT ? base : (base + input.text).slice(0, MAX_DRAFT)
}

function contextWindowOf(windows: Record<string, number>, model: string | null): number | null {
  if (model !== null && windows[model] !== undefined) return windows[model]
  const sizes = Object.values(windows)
  return sizes.length > 0 ? Math.max(...sizes) : null
}

// Kept refusals per turn; the oldest go first.
const MAX_REFUSALS = 200

function blockedNote(denied: readonly DeniedCall[]): string {
  const calls = denied.length === 1 ? "a tool call" : `${denied.length} tool calls`
  return `Blocked, needs you: ${calls} (${deniedToolNames(denied)}) needed your approval and were denied. ${BLOCKED_NOTE_TAIL}`
}

function endHelpers(state: RunState, ids: readonly string[]): { state: RunState; out: RunOutput[] } {
  const helpers = new Map(state.helpers)
  const out: RunOutput[] = []
  for (const id of ids) if (helpers.delete(id)) out.push({ kind: "helper", helperId: id, name: "", running: false })
  return { state: out.length === 0 ? state : { ...state, helpers }, out }
}

function startHelper(state: RunState, input: Extract<HeadlessEvent, { kind: "helperStart" }>): { state: RunState; out: RunOutput[] } {
  const helpers = new Map(state.helpers)
  const out: RunOutput[] = []
  if (!helpers.has(input.helperId) && helpers.size >= MAX_HELPERS) {
    const oldest = helpers.keys().next()
    if (!oldest.done) {
      helpers.delete(oldest.value)
      out.push({ kind: "helper", helperId: oldest.value, name: "", running: false })
    }
  }
  helpers.set(input.helperId, { toolUseId: input.toolUseId, background: input.background })
  out.push({ kind: "helper", helperId: input.helperId, name: input.name, running: true, ...(input.task ? { task: input.task } : {}), ...(input.model ? { model: input.model } : {}), ...(input.type ? { type: input.type } : {}) })
  return { state: { ...state, helpers }, out }
}

function updateHelper(state: RunState, input: Extract<HeadlessEvent, { kind: "helperUpdate" }>): { state: RunState; out: RunOutput[] } {
  const helper = state.helpers.get(input.helperId)
  if (!helper) return { state, out: [] }
  if (input.ended) return endHelpers(state, [input.helperId])
  if (input.background === null) return { state, out: [] }
  const helpers = new Map(state.helpers)
  helpers.set(input.helperId, { ...helper, background: input.background })
  return { state: { ...state, helpers }, out: [] }
}

// When the limit that stopped the turn resets: as the refusal said, else from the plan's full windows (the later one).
function limitReset(state: RunState): { resetsAt: number | null; window: LimitWindow | null } {
  const said = state.rejected
  if (said !== null && said.resetsAt !== null) return { resetsAt: said.resetsAt, window: said.window }
  const names = ["fiveHour", "sevenDay"] as const
  const full = names.flatMap((name) => {
    const window = state.limits?.[name] ?? null
    return window !== null && window.usedPercentage >= 100 ? [{ window: name, resetsAt: window.resetsAt * 1000 }] : []
  })
  const last = full.sort((a, b) => b.resetsAt - a.resetsAt)[0]
  return last ?? { resetsAt: null, window: said?.window ?? null }
}

// One step of a run: what changed and what to tell Got6.
export function stepRun(state: RunState, input: RunInput): { state: RunState; out: RunOutput[] } {
  switch (input.kind) {
    case "sent": {
      // Sent while a turn runs: that turn (and any sent before) ends first, and its draft stays its own.
      const ahead = state.waiting > 0 ? state.waiting : state.open ? 1 : 0
      const unanswered = input.id === undefined ? state.unanswered : [...state.unanswered, input.id].slice(-MAX_UNANSWERED)
      return { state: { ...state, toolCalls: 0, draft: ahead > 0 ? state.draft : null, open: true, sends: state.sends + 1, waiting: ahead + 1, unanswered }, out: [{ kind: "status", status: "working" }] }
    }
    case "answering": {
      // A new message being answered: what was written before was for another one.
      const same = input.ids.length === state.answering.length && input.ids.every((id) => state.answering.includes(id))
      // Answering a message proves it was taken in, also where no pickup was reported. Said once for each id.
      const fresh = input.ids.filter((id) => !state.answering.includes(id))
      return { state: { ...state, answering: input.ids, byId: "yes", draft: same ? state.draft : null, open: true }, out: fresh.length === 0 ? [] : [{ kind: "taken", ids: fresh }] }
    }
    case "taken":
      return { state: { ...state, pickupSeen: true }, out: [{ kind: "taken", ids: input.ids }] }
    case "modeAnswer":
      // The engine reads it itself; nothing about the turn changes.
      return { state, out: [] }
    case "settled":
      // Quiet after a turn: nothing more comes for what still waited.
      return state.open ? { state, out: [] } : { state: { ...state, waiting: 0, unanswered: [], settledSends: state.sends, settledTurns: state.turns }, out: [] }
    case "session": {
      const next = { ...state, sessionId: input.sessionId, model: input.model ?? state.model }
      return { state: next, out: input.sessionId === state.sessionId ? [] : [{ kind: "session", sessionId: input.sessionId }] }
    }
    case "commands":
      return { state, out: [{ kind: "commands", model: input.model ?? state.model, names: input.names }] }
    case "connectors":
      return { state, out: [{ kind: "connectors", all: input.all, own: input.own }] }
    case "text":
      return { state: { ...state, lastText: input.text, open: true }, out: [{ kind: "status", status: "working" }] }
    case "draft":
      return { state: { ...state, draft: grownDraft(state.draft, input), open: true }, out: [] }
    case "toolStart": {
      const text = state.lastText?.trim() ?? ""
      if (text === "" || text === state.update) return { state: { ...state, open: true }, out: [] }
      return { state: { ...state, update: text, open: true }, out: [{ kind: "update", text }] }
    }
    case "context":
      return { state: { ...state, context: { inputTokens: input.inputTokens, outputTokens: input.outputTokens } }, out: [] }
    case "contextLive":
      return { state, out: [{ kind: "contextLive", tokens: input.tokens, windowSize: input.windowSize, compactAt: input.compactAt }] }
    case "compaction":
      return { state, out: [{ kind: "compaction", phase: input.phase }] }
    case "denied": {
      const denied = new Map(state.denied)
      denied.set(input.toolUseId, { toolName: input.toolName, by: input.by, action: input.action, nothingRan: input.nothingRan, ...(input.auto === true ? { auto: true } : {}) })
      return { state: { ...state, denied }, out: [] }
    }
    case "refused": {
      const refusals = new Map(state.refusals)
      refusals.set(input.toolUseId, { ...(input.by === undefined ? {} : { by: input.by }), nothingRan: input.nothingRan })
      if (refusals.size > MAX_REFUSALS) for (const oldest of [...refusals.keys()].slice(0, refusals.size - MAX_REFUSALS)) refusals.delete(oldest)
      return { state: { ...state, refusals }, out: [] }
    }
    case "helperStart":
      return startHelper(state, input)
    case "helperUpdate":
      return updateHelper(state, input)
    case "wrote":
      return { state: { ...state, wrote: addTurnWrites(state.wrote, input.paths) }, out: [] }
    case "artifact":
      return { state: { ...state, artifacts: addArtifactLink(state.artifacts, input.link) }, out: [] }
    case "artifactsServer":
      return { state, out: [{ kind: "artifactsServer", on: input.on }] }
    case "toolResults": {
      // A helper in the foreground is done when the call that started it has its result.
      const done = [...state.helpers].filter(([, helper]) => !helper.background && helper.toolUseId !== null && input.toolUseIds.includes(helper.toolUseId)).map(([id]) => id)
      const ended = endHelpers(state, done)
      const toolCalls = state.toolCalls + input.toolUseIds.length
      const crossed = state.toolCalls < TOOL_CALLS_BEFORE_NUDGE && toolCalls >= TOOL_CALLS_BEFORE_NUDGE
      return { state: { ...ended.state, toolCalls, open: true }, out: crossed ? [...ended.out, { kind: "toolCalls", count: toolCalls }] : ended.out }
    }
    case "exited": {
      const ended = endHelpers(state, [...state.helpers.keys()])
      if (state.update !== null) ended.out.push({ kind: "update", text: null })
      return { state: { ...ended.state, draft: null, update: null, open: false, waiting: 0, answering: [], unanswered: [], settledSends: state.sends, settledTurns: state.turns }, out: ended.out }
    }
    case "notice":
      return { state, out: [{ kind: "note", text: input.text }] }
    case "rateLimit": {
      // A refusal shows at the turn's end, and only if the turn stopped on it.
      if (input.status === "rejected") return { state: { ...state, rateLimit: "rejected", rejected: { resetsAt: input.resetsAt ?? null, window: input.window ?? null } }, out: [] }
      const next = { ...state, rateLimit: input.status, rejected: null }
      return { state: next, out: input.status === "warning" && state.rateLimit !== "warning" ? [{ kind: "note", text: RATE_WARNING_NOTE }] : [] }
    }
    case "guidance":
      return { state, out: [{ kind: "guidance", text: input.text }] }
    case "limits":
      return { state: { ...state, limits: input.limits }, out: [] }
    case "todos":
      return { state, out: [{ kind: "todos", open: input.open, done: input.done, total: input.total, ...(input.now === undefined ? {} : { now: input.now }), ...(input.items === undefined ? {} : { items: input.items }) }] }
    case "turnEnd": {
      // The updates go first, so the reply never shows next to them.
      const out: RunOutput[] = state.update === null ? [] : [{ kind: "update", text: null }]
      const sessionId = input.sessionId ?? state.sessionId
      if (sessionId !== null && sessionId !== state.sessionId) out.push({ kind: "session", sessionId })
      const denied = new Map(state.denied)
      for (const { toolUseId, ...call } of input.denied) denied.set(toolUseId, call)
      const calls = [...denied].map(([id, call]): DeniedCall => ({ ...call, ...state.refusals.get(id) }))
      const turns = state.turns + 1
      const text = (input.text?.trim() ? input.text : state.lastText) ?? ""
      const answered = (input.answered ?? []).filter((id) => !state.answering.includes(id))
      if (answered.length > 0) out.push({ kind: "taken", ids: answered })
      if (text.trim()) out.push({ kind: "reply", replyId: input.replyId ?? `${sessionId ?? "run"}:${turns}`, text, sessionId, ...(state.wrote.length > 0 ? { wrote: state.wrote } : {}), ...(state.artifacts.length > 0 ? { artifacts: state.artifacts } : {}) })
      const limited = !input.ok && state.rateLimit === "rejected"
      if (!input.ok && !limited) out.push({ kind: "note", text: "The agent's turn ended with an error." })
      if (denied.size > 0) out.push({ kind: "note", text: state.askHost ? deniedNote(calls, state.who) : blockedNote(calls) })
      // A helper in the foreground cannot outlive the turn that started it; background ones stay until their notice or the run's exit.
      const left = endHelpers(state, [...state.helpers].filter(([, helper]) => !helper.background).map(([id]) => id))
      out.push(...left.out)
      out.push({
        kind: "usage",
        sessionId,
        modelId: state.model,
        inputTokens: state.context?.inputTokens ?? null,
        outputTokens: state.context?.outputTokens ?? null,
        contextWindow: contextWindowOf(input.contextWindows, state.model),
        costUsd: input.costUsd,
        ...(typeof input.spentTokens === "number" ? { spentTokens: input.spentTokens } : {}),
        ...(state.limits === null ? {} : { limits: state.limits }),
      })
      // Before the idle status, so whoever keeps the wait knows it before the agent looks free.
      if (limited) out.push({ kind: "limit", sessionId, ...limitReset(state) })
      out.push({ kind: "status", status: denied.size > 0 && !state.askHost ? "blocked" : "idle" })
      // The ids it answered: from the turn's end, else from its replies; none when the agent reports none.
      const ids = input.answered && input.answered.length > 0 ? input.answered : state.answering
      const dropped = input.dropped ?? []
      const unanswered = state.unanswered.filter((id) => !ids.includes(id) && !dropped.includes(id))
      const byId = ids.length > 0 ? "yes" : state.byId === "unknown" && unanswered.length > 0 ? "no" : state.byId
      const ended = [...state.ended, { turn: turns, ids, reply: text.trim() ? text : null }].slice(-KEPT_TURNS)
      return { state: { ...left.state, ...(input.ok ? { rateLimit: state.rateLimit === "rejected" ? ("allowed" as const) : state.rateLimit, rejected: null } : {}), sessionId, lastText: null, wrote: [], artifacts: [], denied: new Map(), refusals: new Map(), turns, draft: null, update: null, open: false, waiting: Math.max(0, state.waiting - 1), byId, answering: [], unanswered, ended }, out }
    }
  }
}

// What a failed start can be explained by: the program, its folder and whether that folder is still there.
export interface StartContext {
  program: string
  folder: string
  folderMissing: boolean
  installHint: string | null
}

// The note when the command is not found: what is missing and how to fix it.
export function notFoundNote(program: string, installHint: string | null): string {
  return `${program} was not found on PATH. ${installHint ?? `Install ${program}, then try again.`}`
}

// The note for a process that ended without being asked to. ENOENT names what is missing: the folder or the program.
export function exitNote(code: number | null, error: string | null, start?: StartContext): string {
  if (error === "ENOENT" && start) {
    if (start.folderMissing) return `Its process could not start: its folder ${start.folder} does not exist.`
    return `Its process could not start: ${notFoundNote(start.program, start.installHint)} A message resumes its session.`
  }
  const why = error !== null ? `could not run (${error})` : `stopped${code === null ? "" : ` (exit code ${code})`}`
  return `Its process ${why}. A message resumes its session.`
}

// Splits a stream into lines; a line longer than maxLength is skipped whole.
export function createLineSplitter(maxLength: number): (chunk: string) => string[] {
  let pending = ""
  let skipping = false
  return (chunk) => {
    const lines: string[] = []
    let rest = chunk
    for (let at = rest.indexOf("\n"); at !== -1; at = rest.indexOf("\n")) {
      const part = rest.slice(0, at)
      rest = rest.slice(at + 1)
      if (!skipping && pending.length + part.length <= maxLength) lines.push((pending + part).replace(/\r$/, ""))
      pending = ""
      skipping = false
    }
    if (skipping) return lines
    if (pending.length + rest.length > maxLength) {
      pending = ""
      skipping = true
    } else pending += rest
    return lines
  }
}
