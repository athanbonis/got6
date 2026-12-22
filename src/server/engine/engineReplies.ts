import type { RecordCheck } from "../../shared/recordCheck.js"
import type { EngineSnapshot } from "./engine.js"
import type { EngineEvents } from "./engineEvents.js"
import type { LeadReactionEmoji, Message } from "../../shared/types.js"
import { quietReactions } from "../../shared/leadReact.js"
import { isQuietText, promptsSinceReply, quietHeard } from "../../shared/quietReply.js"
import { createPreviewedFiles } from "../messages/previewedFiles.js"
import { messageSource, type Store } from "../messages/store.js"
import type { SubagentTracker } from "./subagents.js"

type SnapshotAgent = EngineSnapshot["agents"][number]

export interface EngineReplyDeps {
  store: Pick<Store, "add" | "all" | "isManaged"> & Partial<Pick<Store, "leadReactions">>
  findAgent: (paneId: string) => SnapshotAgent | undefined
  // The reply was stored as this message; its turn's log is linked to it.
  linked?: (paneId: string, turnId: string, messageId: string) => void
  // Raises the pane's pending counter while the reply is stored; call the result when done.
  paneBusy?: (paneId: string) => () => void
  // True while the agent's helpers still run: the reply is marked interim.
  interim?: (agent: SnapshotAgent, sessionId: string | null) => boolean
  // The lead's notebook reply for a handover: kept, marked quiet, so it is never shown, chimed or unread. Never interim.
  keepQuiet?: (agent: SnapshotAgent, text: string) => boolean
  // Emojis the lead typed beside the quiet marker go on the owner's message, as its react tool would put them.
  isLead?: (agent: SnapshotAgent) => boolean
  addLeadReaction?: (messageId: string, emoji: LeadReactionEmoji) => Promise<unknown>
  // What the reply keeps as its transcript path for this agent's session; absent or empty means none.
  transcriptRef?: (agentType: string, sessionId: string, agent: { paneId: string; name: string }) => string
  // The spaces the pane's tool calls touched this turn (the lead's); taken for every reply.
  turnSpaces?: (paneId: string) => string[]
  // The record checks the pane ran this turn (the lead's), merged; taken for every reply.
  turnChecks?: (paneId: string) => RecordCheck | null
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
  const previewed = createPreviewedFiles()
  return events.subscribe(async (event) => {
    if (event.kind !== "reply" || !event.text.trim()) return
    const agent = deps.findAgent(event.paneId)
    if (!agent || !deps.store.isManaged(agent.paneId)) return
    if (event.sessionId !== null && agent.sessionId !== null && event.sessionId !== agent.sessionId) return
    const all = deps.store.all()
    const replyTo = answeredPrompt(all, agent.paneId)
    const sessionId = event.sessionId ?? agent.sessionId
    const interim = deps.interim?.(agent, sessionId) === true
    // The lead's marker alone, whatever it answers: kept, marked quiet, never shown in its chat.
    const answered = promptsSinceReply(all, agent.paneId)
    const marker = isQuietText(event.text)
    const quiet = marker || (!interim && deps.keepQuiet?.(agent, event.text) === true)
    const reactions = marker && deps.isLead?.(agent) === true ? quietReactions(all, agent.paneId, event.text) : null
    const heard = marker ? quietHeard(answered) : ""
    const spaces = deps.turnSpaces?.(agent.paneId) ?? []
    const checked = deps.turnChecks?.(agent.paneId) ?? null
    // Files this turn wrote that the chat already showed as chips, anywhere in its history.
    const updated = quiet ? [] : previewed.updatedFor(all, agent.paneId, event.text, event.wrote ?? [])
    // While it is stored, a 👍 on the pane's older reply must not slip in.
    const done = deps.paneBusy?.(agent.paneId)
    let message: Message
    try {
      message = await deps.store.add({
        ...messageSource(agent),
        kind: "reply",
        text: event.text,
        transcriptPath: sessionId === null ? "" : (deps.transcriptRef?.(agent.agentType, sessionId, agent) ?? ""),
        ...(replyTo === undefined ? {} : { replyTo }),
        ...(sessionId === null ? {} : { sessionId }),
        ...(event.activity === undefined ? {} : { activity: event.activity }),
        ...(updated.length === 0 ? {} : { updated }),
        // Kept also on a quiet reply: the lead's status reads them from here.
        ...(event.artifacts === undefined || event.artifacts.length === 0 ? {} : { artifacts: event.artifacts }),
        ...(interim ? { interim } : {}),
        ...(quiet ? { quiet } : {}),
        ...(heard === "" ? {} : { heard }),
        ...(spaces.length === 0 || quiet ? {} : { spaces }),
        ...(checked === null || quiet ? {} : { checked }),
      })
    } finally {
      done?.()
    }
    if (reactions) for (const emoji of reactions.emojis) await deps.addLeadReaction?.(reactions.messageId, emoji).catch(() => undefined)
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
