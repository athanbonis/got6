import type { ArtifactLink } from "../../shared/artifactLinks.js"
import type { ContextReading } from "../../shared/contextMeter.js"
import type { AgentStatus, StepItem } from "../../shared/types.js"
import type { LimitWindow, RunLimits } from "./headless.js"

// What an engine that owns its agents reports itself, in place of the agents' hooks.
// replyId is the engine's own id for that reply; the same id is passed on once only.
export type EngineEvent =
  | { kind: "status"; paneId: string; status: AgentStatus }
  // activity: the id of the turn's "What it did" log, when the engine keeps one.
  // wrote: the previewable files the turn wrote, when any.
  // artifacts: the claude.ai artifacts the turn created or updated, when any.
  | { kind: "reply"; paneId: string; replyId: string; text: string; sessionId: string | null; activity?: string; wrote?: string[]; artifacts?: ArtifactLink[] }
  // A quiet line in the agent's channel; it names the space and agent since the agent may be gone already.
  | { kind: "note"; paneId: string; workspaceId: string; agentName: string; text: string }
  // The agent's turn stopped at its plan's usage limit; pushed before its idle status. resetsAt in epoch ms.
  | { kind: "limit"; paneId: string; workspaceId: string; agentName: string; sessionId: string | null; resetsAt: number | null; window: LimitWindow | null }
  // limits: the plan's windows, when the agent reports them in its own stream (Unix seconds for resetsAt).
  | { kind: "usage"; paneId: string; sessionId: string | null; modelId: string | null; context: ContextReading; costUsd: number | null; spentTokens?: number; limits?: RunLimits }
  // A helper (subagent) of the agent started or stopped; name is what it does, empty on a stop.
  | { kind: "helper"; paneId: string; sessionId: string | null; helperId: string; name: string; running: boolean; task?: string; model?: string; type?: string }
  // The agent's own step list now has this many steps not done; only kinds that keep one report it.
  | { kind: "todos"; paneId: string; sessionId: string | null; open: number; done?: number; total?: number; now?: string; items?: StepItem[] }
  // The agent's turn has made this many tool calls (sent once, at the nudge threshold).
  | { kind: "toolCalls"; paneId: string; sessionId: string | null; count: number }
  // The agent took these messages in (PromptResult.pickup ids).
  | { kind: "taken"; paneId: string; ids: string[] }
  // While a turn runs: the tokens in the agent's context, its window and where it compacts on its own. Not stored.
  | { kind: "contextLive"; paneId: string; sessionId: string | null; tokens: number; windowSize: number; compactAt: number }
  // The agent's own compaction began or ended.
  | { kind: "compaction"; paneId: string; sessionId: string | null; phase: "started" | "ended" }
  // The running turn's latest text written before a tool call; null when the turn ended. Not stored, never a reply.
  | { kind: "update"; paneId: string; text: string | null }

export type EngineEventListener = (event: EngineEvent) => void | Promise<void>

export interface EngineEvents {
  // Engines call this. Returns false when the event was dropped (a reply seen before).
  push(event: EngineEvent): boolean
  // Returns a function that stops listening.
  subscribe(listener: EngineEventListener): () => void
  // The last status pushed for the pane, or null when none.
  status(paneId: string): AgentStatus | null
  // Drops what is kept for panes that are gone.
  forget(paneIds: readonly string[]): void
}

// Bounds the reply ids kept for de-duplication; the oldest go first.
export const MAX_SEEN_REPLIES = 1000

export function createMemoryEngineEvents(onListenerError: (error: unknown) => void = () => undefined): EngineEvents {
  const statuses = new Map<string, AgentStatus>()
  const seenReplies = new Set<string>()
  const listeners = new Set<EngineEventListener>()

  const deliver = (event: EngineEvent): void => {
    for (const listener of listeners) {
      try {
        void Promise.resolve(listener(event)).catch(onListenerError)
      } catch (error) {
        onListenerError(error)
      }
    }
  }

  return {
    push(event) {
      if (event.kind === "status") statuses.set(event.paneId, event.status)
      else if (event.kind === "reply") {
        const key = `${event.paneId}\n${event.replyId}`
        if (seenReplies.has(key)) return false
        seenReplies.add(key)
        if (seenReplies.size > MAX_SEEN_REPLIES) {
          const oldest = seenReplies.values().next()
          if (!oldest.done) seenReplies.delete(oldest.value)
        }
      }
      deliver(event)
      return true
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    status: (paneId) => statuses.get(paneId) ?? null,
    forget(paneIds) {
      for (const paneId of paneIds) statuses.delete(paneId)
    },
  }
}
