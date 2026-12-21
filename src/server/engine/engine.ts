import type { FreshTo, Shift } from "./engineSessions.js"
import type { Agent, Space } from "../../shared/types.js"
import type { DeniedBy } from "./deniedNote.js"
import type { PermissionAsk } from "./headless.js"

// What Got6 asks of the thing that runs agents: processEngine.ts.
// Engines only carry out a step; callers decide on a fresh snapshot under the shared guard,
// check it is still the same agent, and never type twice. See docs/engines.md.

export type EngineSpace = Pick<Space, "id" | "label">
export type EngineAgent = Omit<Agent, "managed" | "gone" | "subagents" | "usage" | "delegate" | "model" | "avatar">
export interface EngineSnapshot { spaces: EngineSpace[]; agents: EngineAgent[] }

// The turn that answers one message, in one run of an agent: run is the engine's count of runs started; sent, turn and
// id say which turn (see markOfSend in headless.ts).
export interface TurnTicket { run: number; sent: number; turn: number; id?: string }
// What that turn has said so far (Talk mode); done when it ended or its run is gone.
export interface TurnSaid { draft: string | null; reply: string | null; done: boolean }

// turn: which turn of which run answers it, where the engine can tell (Talk mode follows it).
// pickup: set when the engine will report the agent taking this message in (a taken event with this id).
// quietRefusal: a refused start writes no note in the chat (it already did for this message).
// beforeSend: awaited once, right before the text is written to the agent, and never when it is refused before that; a throw
// sends nothing. Got6's outbox marks the prompt typed there, so a stop knows whether it can have arrived.
export interface PromptOptions { images?: readonly string[]; quietRefusal?: true; beforeSend?: () => Promise<void> }
export type PromptResult = { ok: true; turn?: TurnTicket; pickup?: string } | { ok: false; error: "agent_blocked" | "not_found" | "failed"; detail: string; refused?: true }
export type CreateTabResult = { ok: true; tabId: string; paneId: string } | { ok: false; detail: string }
export type CreateWorkspaceResult = { ok: true; workspaceId: string } | { ok: false; detail: string }
// providerNote: set only when the run refused to start with a plain note of its own (its API provider, or its account), names only; never from another failure.
export type StartAgentResult = { ok: true } | { ok: false; detail: string; providerNote?: string }
export type ChangeResult = { ok: true } | { ok: false; error: "not_found" | "failed"; detail: string }
export type CloseTabResult = ChangeResult

// A workspace is a space; a tab holds one agent's pane. The ids are the engine's own.
export interface Engine {
  // True when startAgent returns only once the agent is up, so what it makes as it starts (its worktree) exists by then.
  readyOnStart?: boolean
  // The added account's login folder the agent's running process started on: null for the usual login, undefined when
  // none runs now. An engine without it has no added accounts.
  accountFolderOf?(paneId: string): string | null | undefined
  // Every space and agent the engine knows now, or null when it cannot be read.
  snapshot(): Promise<EngineSnapshot | null>
  // Types text into the agent as if the user typed it and pressed Enter.
  // options.images: absolute paths of pictures, for a kind that takes them apart from the text (imagesApart); others ignore them.
  prompt(paneId: string, text: string, options?: PromptOptions): Promise<PromptResult>
  // Got6's own text into the turn the agent is running now, as a steer. It is never stored, never starts a run or a turn,
  // and never waits: true only when it was sent. Absent when the engine cannot.
  steer?(paneId: string, text: string): Promise<boolean>
  // A space's permission mode changed (null: the lead's). Each running agent there takes it from its next turn where its
  // kind can; else it restarts on its session once idle, before its next message. Absent when the engine cannot.
  applyModes?(workspaceId: string | null): void
  // The agent's own Auto check blocked a call: the owner's answer on a card, never allowed unasked. run: which run asked,
  // for allowOnce. null when no card was shown (no such run, not in Auto, or blocked again after an Allow).
  askBlocked?(paneId: string, ask: PermissionAsk): Promise<{ allow: boolean; by?: DeniedBy; run: number } | null>
  // After that Allow: lets that one call run with the owner's permission, if the same run still goes. The caller decides on
  // a fresh snapshot under the shared guard. False when it can't, and then the call stays blocked.
  allowOnce?(paneId: string, run: number, ask: PermissionAsk): boolean
  // Ends the agent's process, if one runs, keeping its session: its next message resumes it with the start settings read again.
  stopRun(paneId: string): Promise<void>
  // Hibernate: ends the agent's process like stopRun and marks it sleeping; its next prompt resumes the same session first, then types
  // the text once. Refuses unless it runs, is idle, is on this session and its kind resumes. Absent when the engine cannot.
  hibernate?(paneId: string, sessionId: string, afterMinutes?: number): Promise<{ ok: true; savedBytes: number | null } | { ok: false }>
  // For Talk mode: what the turn a prompt returned has said: its text so far while it runs (null when none, or when the
  // kind gives its reply at turn end only), then its reply. Never an earlier turn's. Absent when the engine cannot tell.
  turnSaid?(paneId: string, ticket: TurnTicket): TurnSaid
  // Ends the agent's session and starts a new one for it, with no resume, in cwd when given; absent when the engine cannot.
  // to: a switch of place: another kind, or an earlier session of the agent to resume (the ended one is kept as a shift).
  startFresh?(paneId: string, cwd: string | null, to?: FreshTo): Promise<ChangeResult>
  // The agent's earlier sessions, oldest first; absent when the engine keeps none.
  shiftsOf?(paneId: string): readonly Shift[]
  createTab(workspaceId: string, cwd: string, label: string): Promise<CreateTabResult>
  createWorkspace(label: string, cwd: string): Promise<CreateWorkspaceResult>
  // Starts an agent of this kind in an empty pane; agentArgs go to the agent's own command line.
  // resumeId: starts on that existing session of the kind (the caller checked it exists); refused when the kind cannot resume.
  startAgent(name: string, kind: string, paneId: string, agentArgs?: string[], resumeId?: string): Promise<StartAgentResult>
  closeTab(tabId: string): Promise<CloseTabResult>
  renameWorkspace(workspaceId: string, label: string): Promise<ChangeResult>
  renameTab(tabId: string, label: string): Promise<ChangeResult>
  closeWorkspace(workspaceId: string): Promise<ChangeResult>
}
