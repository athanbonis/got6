import type { PastedRange } from "../../shared/pastedText.js"
import type { AgentHandover, Message, NoteHandover } from "../../shared/types.js"
import type { ChangeResult, EngineSnapshot } from "../engine/engine.js"
import type { RunFresh } from "../engine/freshGuard.js"
import {
  askedNoteText,
  autoAskedNoteText,
  autoCancelledNoteText,
  cancelledNoteText,
  choiceNoteText,
  failedNoteText,
  firstMessageFailedNoteText,
  handoverFirstMessage,
  heldLostNoteText,
  heldNoteText,
  notebookAsk,
  notebookFromReply,
  shiftNoteText,
} from "./handoverText.js"
import type { Notebooks } from "./notebooks.js"
import type { AttachedImage, SendOutcome } from "../engine/sendPath.js"

type SnapshotAgent = EngineSnapshot["agents"][number]
type NoteSource = { workspaceId: string; paneId: string; name: string }

// About 5 minutes for the notebook turn.
export const HANDOVER_WAIT_MS = 5 * 60_000

export type HeldMessage = { text: string; replyTo?: string; context?: string; images: readonly AttachedImage[]; pastes?: readonly PastedRange[] }
// system: text the app wrote (the ask, the takeover line), not the owner's.
export type SendOptions = { system?: boolean; bare?: boolean; replyTo?: string; context?: string; images?: readonly AttachedImage[]; pastes?: readonly PastedRange[] }
export type HandoverResult = { ok: true } | { ok: false; status: number; error: string }

export interface HandoverDeps {
  // The shared guard with a fresh snapshot, for decisions made off a route.
  run: RunFresh
  // Idle as the send path knows it and not switching; the handover's own claim is not counted.
  isIdle: (agent: SnapshotAgent) => boolean
  // Panes the fresh start is changing; the send path refuses them meanwhile.
  switching: Set<string>
  // The kind has an adapter and the engine can start fresh.
  canStartFresh: (agent: SnapshotAgent) => boolean
  startFresh: (paneId: string, cwd: string | null) => Promise<ChangeResult>
  freshFolderOf: (agent: SnapshotAgent) => Promise<string | null>
  // The next prompt carries the space's context again, as for any start.
  freshStarted: (agent: SnapshotAgent) => void
  send: (agent: SnapshotAgent, text: string, options: SendOptions) => Promise<SendOutcome>
  messages: () => readonly Message[]
  notebooks: Notebooks
  addNote: (source: NoteSource, text: string, shift?: boolean, leadAction?: boolean, handover?: NoteHandover) => Promise<void>
  // The agent's context tokens now, from its latest reading; null when unknown. Shown on the handover line.
  tokens?: (agent: SnapshotAgent) => number | null
  now: () => number
  waitMs?: number
  // The 85% rule's percent for an agent that should hand over on its own now; null when not. Absent: never on its own.
  autoPercent?: (agent: SnapshotAgent, snapshot: EngineSnapshot) => number | null
  // The space's decisions file, named in the ask; none when left out.
  decisionsFileOf?: (agent: SnapshotAgent) => string | null
  // The space's decisions since the old session started, for the first message; none when left out.
  decisionsSince?: (agent: SnapshotAgent, oldSessionId: string | null) => string | null
}

type Phase = AgentHandover["phase"] | "cancelling" | "sending"

interface Handover {
  paneId: string
  workspaceId: string
  name: string
  sessionId: string | null
  askedAt: string
  deadline: number
  auto: boolean
  phase: Phase
  reason?: "timeout" | "empty"
  notebook: string | null
  // Context tokens when it began.
  tokens: number | null
  // Messages the chat folds into the handover line: the ask, the notebook reply, the first message.
  foldIds: string[]
  // Owner messages typed meanwhile, in order; they go after the first message, or back to the old session on cancel.
  held: HeldMessage[]
  cancelNote?: string
}

export interface Handovers {
  // Claims the agent and asks once for its notebook. autoNote: started by the context rule, which says so in this note.
  begin(fresh: EngineSnapshot, paneId: string, expectName: string | null, autoNote: string | null): Promise<HandoverResult>
  // The owner's choice after a late or empty notebook.
  choose(fresh: EngineSnapshot, paneId: string, choice: "go" | "cancel"): Promise<HandoverResult>
  // A handover holds the pane: nothing but its own sends may go to it.
  blocks(paneId: string): boolean
  active(paneId: string): boolean
  // Keeps an owner message for after the handover; false when none is under way.
  hold(agent: SnapshotAgent, message: HeldMessage): Promise<boolean>
  // Each poll: picks up the notebook reply, times out, finishes or cancels when the guard is free, and applies the 85% rule.
  check(snapshot?: EngineSnapshot): Promise<void>
  view(paneId: string): AgentHandover | undefined
  // Started by the context rule for this session already.
  autoTried(paneId: string, sessionId: string): boolean
}

function sameAgent(agent: SnapshotAgent | undefined, handover: Handover): agent is SnapshotAgent {
  if (!agent || agent.name.toLowerCase() !== handover.name.toLowerCase() || agent.workspaceId !== handover.workspaceId) return false
  return handover.sessionId === null || agent.sessionId === handover.sessionId
}

// The notebook reply: the first full reply in the old session at or after the ask.
function notebookReply(messages: readonly Message[], handover: Handover): Extract<Message, { kind: "reply" }> | null {
  for (const message of messages) {
    if (message.kind !== "reply" || message.paneId !== handover.paneId || message.interim === true || message.at < handover.askedAt) continue
    if (message.sessionId !== undefined && handover.sessionId !== null && message.sessionId !== handover.sessionId) continue
    return message
  }
  return null
}

export function createHandovers(deps: HandoverDeps): Handovers {
  const items = new Map<string, Handover>()
  // Panes whose own send is being checked right now; the send path's checks run before its first await.
  const ownSending = new Set<string>()
  const triedSessions = new Set<string>()
  const waitMs = deps.waitMs ?? HANDOVER_WAIT_MS
  let checking = false

  const ownSend = (agent: SnapshotAgent, text: string, options: SendOptions): Promise<SendOutcome> => {
    ownSending.add(agent.paneId)
    try {
      return deps.send(agent, text, options).catch((): SendOutcome => ({ ok: false, status: 502, error: "engine_failed" }))
    } finally {
      ownSending.delete(agent.paneId)
    }
  }
  const note = (handover: Handover, text: string, shift = false): Promise<void> =>
    deps.addNote({ workspaceId: handover.workspaceId, paneId: handover.paneId, name: handover.name }, text, shift).catch(() => undefined)

  // Sends what the owner typed meanwhile, each once; text that cannot go is shown in a note, so it is never lost.
  const sendHeld = async (handover: Handover, agent: SnapshotAgent | null): Promise<void> => {
    for (let next = handover.held.shift(); next !== undefined; next = handover.held.shift()) {
      const sent = agent ? await ownSend(agent, next.text, { replyTo: next.replyTo, context: next.context, images: next.images, pastes: next.pastes }) : null
      if (!sent?.ok) await note(handover, heldLostNoteText(handover.name, next.text))
    }
  }
  // Ends the claim; held messages go to the agent as it is now.
  const drop = async (handover: Handover, agent: SnapshotAgent | null): Promise<void> => {
    handover.phase = "cancelling"
    await sendHeld(handover, agent)
    if (items.get(handover.paneId) === handover) items.delete(handover.paneId)
  }
  const cancelIn = async (fresh: EngineSnapshot, handover: Handover): Promise<void> => {
    const agent = fresh.agents.find((candidate) => candidate.paneId === handover.paneId)
    const live = agent && agent.workspaceId === handover.workspaceId && agent.name.toLowerCase() === handover.name.toLowerCase() ? agent : null
    if (handover.cancelNote !== undefined) await note(handover, handover.cancelNote)
    handover.cancelNote = undefined
    await drop(handover, live)
  }
  const cancelLater = (handover: Handover, text: string): void => {
    handover.phase = "cancelling"
    handover.cancelNote = text
  }

  // Under the guard: the same agent and session, idle; ends the old session, then the first message, then held messages.
  const finishIn = async (fresh: EngineSnapshot, handover: Handover): Promise<void> => {
    if (handover.phase !== "starting") return
    const agent = fresh.agents.find((candidate) => candidate.paneId === handover.paneId)
    if (!sameAgent(agent, handover)) {
      handover.cancelNote = failedNoteText(handover.name)
      return cancelIn(fresh, handover)
    }
    if (!deps.isIdle(agent)) return
    // Marked before the first await, so a second check never starts it twice.
    handover.phase = "sending"
    deps.switching.add(agent.paneId)
    let result: ChangeResult
    try {
      const folder = await deps.freshFolderOf(agent).catch(() => null)
      result = await deps.startFresh(agent.paneId, folder).catch((error: unknown): ChangeResult => ({ ok: false, error: "failed", detail: String(error) }))
    } finally {
      deps.switching.delete(agent.paneId)
    }
    if (!result.ok) {
      await note(handover, failedNoteText(handover.name))
      return drop(handover, agent)
    }
    deps.freshStarted(agent)
    const notebook = handover.notebook ?? (await deps.notebooks.read(handover.paneId).catch(() => null)) ?? ""
    // Sent once, never retried; the notebook stays in Details either way.
    const first = await ownSend(agent, handoverFirstMessage(notebook, deps.decisionsSince?.(agent, handover.sessionId) ?? null), { system: true })
    if (first.ok) handover.foldIds.push(first.message.id)
    await deps.addNote({ workspaceId: handover.workspaceId, paneId: handover.paneId, name: handover.name }, shiftNoteText(handover.name), true, false, { kind: "handover", tokens: handover.tokens, foldIds: [...handover.foldIds] }).catch(() => undefined)
    if (!first.ok) await note(handover, firstMessageFailedNoteText(handover.name))
    await sendHeld(handover, agent)
    if (items.get(handover.paneId) === handover) items.delete(handover.paneId)
  }

  // Reads the store for the notebook reply; no guard needed, nothing is typed here.
  const settleAsk = async (handover: Handover): Promise<void> => {
    const reply = notebookReply(deps.messages(), handover)
    if (reply === null) {
      if (deps.now() < handover.deadline) return
      if (handover.auto) return cancelLater(handover, autoCancelledNoteText(handover.name, "timeout"))
      handover.phase = "choose"
      handover.reason = "timeout"
      return note(handover, choiceNoteText(handover.name, "timeout"))
    }
    const notebook = notebookFromReply(reply.text)
    if (notebook === null) {
      if (handover.auto) return cancelLater(handover, autoCancelledNoteText(handover.name, "empty"))
      handover.phase = "choose"
      handover.reason = "empty"
      return note(handover, choiceNoteText(handover.name, "empty"))
    }
    try {
      await deps.notebooks.write(handover.paneId, notebook)
    } catch {
      return cancelLater(handover, failedNoteText(handover.name))
    }
    handover.notebook = notebook
    handover.foldIds.push(reply.id)
    handover.phase = "starting"
  }

  const begin: Handovers["begin"] = async (fresh, paneId, expectName, autoNote) => {
    const agent = fresh.agents.find((candidate) => candidate.paneId === paneId)
    if (!agent) return { ok: false, status: 404, error: "not_found" }
    if (expectName !== null && expectName.toLowerCase() !== agent.name.toLowerCase()) return { ok: false, status: 409, error: "changed" }
    if (!deps.canStartFresh(agent)) return { ok: false, status: 422, error: "unsupported_agent" }
    if (items.has(paneId)) return { ok: false, status: 409, error: "already" }
    if (!deps.isIdle(agent)) return { ok: false, status: 409, error: "agent_busy" }
    const askedAt = new Date(deps.now()).toISOString()
    const handover: Handover = { paneId, workspaceId: agent.workspaceId, name: agent.name, sessionId: agent.sessionId, askedAt, deadline: deps.now() + waitMs, auto: autoNote !== null, phase: "asking", notebook: null, tokens: deps.tokens?.(agent) ?? null, foldIds: [], held: [] }
    // Claimed before the first await, so no send slips into the old session.
    items.set(paneId, handover)
    if (agent.sessionId !== null && autoNote !== null) triedSessions.add(`${paneId}\n${agent.sessionId}`)
    const sent = await ownSend(agent, notebookAsk(deps.decisionsFileOf?.(agent) ?? null), { bare: true, system: true })
    // A plain failure may still have reached the agent, so only a definite refusal ends the claim.
    if (!sent.ok && sent.status !== 502) {
      await drop(handover, agent)
      return { ok: false, status: sent.status, error: sent.error }
    }
    if (sent.ok) handover.foldIds.push(sent.message.id)
    await deps.addNote({ workspaceId: handover.workspaceId, paneId: handover.paneId, name: handover.name }, autoNote ?? askedNoteText(agent.name), false, false, { kind: "ask", tokens: handover.tokens }).catch(() => undefined)
    return { ok: true }
  }

  const choose: Handovers["choose"] = async (fresh, paneId, choice) => {
    const handover = items.get(paneId)
    if (!handover || handover.phase !== "choose") return { ok: false, status: 409, error: "not_waiting" }
    if (choice === "cancel") {
      handover.cancelNote = cancelledNoteText(handover.name)
      await cancelIn(fresh, handover)
      return { ok: true }
    }
    // A notebook that came in late still counts.
    const late = notebookReply(deps.messages(), handover)
    const notebook = late === null ? null : notebookFromReply(late.text)
    if (notebook !== null && late !== null && (await deps.notebooks.write(handover.paneId, notebook).then(() => true, () => false))) {
      handover.notebook = notebook
      handover.foldIds.push(late.id)
    }
    handover.phase = "starting"
    await finishIn(fresh, handover)
    return { ok: true }
  }

  // Decided again on the fresh snapshot under the guard; begin marks the session tried before it sends.
  const autoBegin = async (paneId: string, autoPercent: NonNullable<HandoverDeps["autoPercent"]>): Promise<void> => {
    await deps.run(async (fresh) => {
      const agent = fresh.agents.find((candidate) => candidate.paneId === paneId)
      const percent = agent ? autoPercent(agent, fresh) : null
      if (!agent || percent === null) return
      await begin(fresh, paneId, agent.name, autoAskedNoteText(agent.name, percent))
    })
  }

  const check: Handovers["check"] = async (snapshot) => {
    if (checking) return
    checking = true
    try {
      for (const handover of [...items.values()]) {
        if (handover.phase === "asking") await settleAsk(handover)
        if (handover.phase !== "starting" && handover.phase !== "cancelling") continue
        // Busy: the next poll tries again; nothing was typed.
        await deps.run(async (fresh) => (handover.phase === "starting" ? finishIn(fresh, handover) : handover.phase === "cancelling" ? cancelIn(fresh, handover) : undefined))
      }
      const autoPercent = deps.autoPercent
      if (snapshot && autoPercent) {
        for (const agent of snapshot.agents) if (!items.has(agent.paneId) && autoPercent(agent, snapshot) !== null) await autoBegin(agent.paneId, autoPercent)
      }
    } finally {
      checking = false
    }
  }

  const hold: Handovers["hold"] = async (agent, message) => {
    const handover = items.get(agent.paneId)
    if (!handover) return false
    handover.held.push(message)
    await note(handover, heldNoteText(handover.name))
    return true
  }

  return {
    begin,
    choose,
    blocks: (paneId) => items.has(paneId) && !ownSending.has(paneId),
    active: (paneId) => items.has(paneId),
    hold,
    check,
    view(paneId) {
      const handover = items.get(paneId)
      if (!handover) return undefined
      const phase = handover.phase === "choose" || handover.phase === "asking" ? handover.phase : "starting"
      return handover.reason !== undefined && phase === "choose" ? { phase, reason: handover.reason } : { phase }
    },
    autoTried: (paneId, sessionId) => triedSessions.has(`${paneId}\n${sessionId}`),
  }
}
