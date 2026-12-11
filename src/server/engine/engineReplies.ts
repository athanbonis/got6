import type { EngineSnapshot } from "./engine.js"
import type { EngineEvents } from "./engineEvents.js"
import type { Message } from "../../shared/types.js"
import { messageSource, type Store } from "../messages/store.js"
import type { OpenSteps } from "../agentTools/stallWatch.js"
import type { SubagentTracker } from "./subagents.js"
import type { UsageTracker } from "../usage/usage.js"

type SnapshotAgent = EngineSnapshot["agents"][number]

export interface EngineReplyDeps {
  store: Pick<Store, "add" | "all" | "isManaged">
  findAgent: (paneId: string) => SnapshotAgent | undefined
  // The reply was stored as this message; its turn's log is linked to it.
  linked?: (paneId: string, turnId: string, messageId: string) => void
  // Raises the pane's pending counter while the reply is stored; call the result when done.
  paneBusy?: (paneId: string) => () => void
  // True while the agent's helpers still run: the reply is marked interim.
  interim?: (agent: SnapshotAgent, sessionId: string | null) => boolean
  // What the reply keeps as its transcript path for this agent's session; absent or empty means none.
  transcriptRef?: (agentType: string, sessionId: string) => string
  // After the reply is stored; must not throw.
  stored?: (message: Message) => void
}

// The prompt a new reply from this pane answers: the latest one since the pane's previous reply.
export function answeredPrompt(messages: readonly Message[], paneId: string): string | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message.paneId !== paneId) continue
    if (message.kind === "reply") return undefined
    if (message.kind === "prompt") return message.id
  }
  return undefined
}

// Stores the replies an engine pushes: managed agents only, same session only. Returns unsubscribe.
export function storeEngineReplies(events: Pick<EngineEvents, "subscribe">, deps: EngineReplyDeps): () => void {
  return events.subscribe(async (event) => {
    if (event.kind !== "reply" || !event.text.trim()) return
    const agent = deps.findAgent(event.paneId)
    if (!agent || !deps.store.isManaged(agent.paneId)) return
    if (event.sessionId !== null && agent.sessionId !== null && event.sessionId !== agent.sessionId) return
    const all = deps.store.all()
    const replyTo = answeredPrompt(all, agent.paneId)
    const sessionId = event.sessionId ?? agent.sessionId
    const interim = deps.interim?.(agent, sessionId) === true
    // While it is stored, a 👍 on the pane's older reply must not slip in.
    const done = deps.paneBusy?.(agent.paneId)
    let message: Message
    try {
      message = await deps.store.add({
        ...messageSource(agent),
        kind: "reply",
        text: event.text,
        transcriptPath: sessionId === null ? "" : (deps.transcriptRef?.(agent.agentType, sessionId) ?? ""),
        ...(replyTo === undefined ? {} : { replyTo }),
        ...(sessionId === null ? {} : { sessionId }),
        ...(event.activity === undefined ? {} : { activity: event.activity }),
        ...(interim ? { interim } : {}),
      })
    } finally {
      done?.()
    }
    if (event.activity !== undefined) deps.linked?.(agent.paneId, event.activity, message.id)
    deps.stored?.(message)
  })
}

// Stores the notes an engine pushes as quiet lines in the agent's channel. Returns unsubscribe.
export function storeEngineNotes(events: Pick<EngineEvents, "subscribe">, store: Pick<Store, "addNote">): () => void {
  return events.subscribe(async (event) => {
    if (event.kind !== "note" || !event.text.trim()) return
    await store.addNote({ workspaceId: event.workspaceId, paneId: event.paneId, agentName: event.agentName, text: event.text })
  })
}

// Passes helper starts and stops to the subagent tracker. Returns unsubscribe.
export function trackEngineHelpers(events: Pick<EngineEvents, "subscribe">, subagents: Pick<SubagentTracker, "started" | "stopped" | "touch">, now: () => number = Date.now): () => void {
  return events.subscribe((event) => {
    // Any event from the run is a sign of life for its helpers.
    if (event.kind !== "helper") {
      subagents.touch(event.paneId, now())
      return
    }
    if (event.running) subagents.started(event.paneId, event.sessionId, event.helperId, event.name, now(), { task: event.task, model: event.model, type: event.type })
    else subagents.stopped(event.paneId, event.helperId)
  })
}

// Keeps each agent's open step count the engine pushes. Returns unsubscribe.
export function trackEngineTodos(events: Pick<EngineEvents, "subscribe">, steps: Pick<OpenSteps, "set">): () => void {
  return events.subscribe((event) => {
    if (event.kind === "todos") steps.set(event.paneId, event.sessionId, event.open, event.total === undefined ? undefined : { done: event.done ?? 0, total: event.total, ...(event.now === undefined ? {} : { now: event.now }) })
  })
}

// Passes the usage an engine pushes to the usage tracker. Returns unsubscribe.
export function reportEngineUsage(events: Pick<EngineEvents, "subscribe">, usage: Pick<UsageTracker, "report">, findAgent: EngineReplyDeps["findAgent"], now: () => number = Date.now): () => void {
  return events.subscribe((event) => {
    if (event.kind !== "usage") return
    const agent = findAgent(event.paneId)
    if (!agent) return
    const body = { paneId: agent.paneId, sessionId: event.sessionId, modelId: event.modelId, context: event.context, limits: event.limits ?? { fiveHour: null, sevenDay: null }, costUsd: event.costUsd }
    usage.report(agent, body, now())
  })
}
