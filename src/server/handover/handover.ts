import type { PastedRange } from "../../shared/pastedText.js"
import type { AgentHandover, HandoverIssue, Message, Note, NoteHandover } from "../../shared/types.js"
import type { ChangeResult, EngineSnapshot } from "../engine/engine.js"
import type { FreshTo } from "../engine/engineSessions.js"
import { gapFirstMessage } from "../engine/placeSwitch.js"
import type { RunFresh } from "../engine/freshGuard.js"
import {
  askedNoteText,
  AUTO_ASKED_TAIL,
  autoReasonText,
  autoCancelledNoteText,
  cancelledNoteText,
  choiceNoteText,
  couldNotStartNoteText,
  failedNoteText,
  firstMessageFailedNoteText,
  handoverFirstMessage,
  heldLostNoteText,
  heldNoteText,
  notebookAsk,
  notebookFromReply,
  shiftNoteText,
  type ReplyNotebook,
} from "./handoverText.js"
import { cutOffHandover } from "./cutOff.js"
import type { Notebooks } from "./notebooks.js"
import { buildFailedNoteText, builtNoteText, type WaitReason } from "./waitNote.js"
import type { AttachedImage, SendOutcome } from "../engine/sendPath.js"

type SnapshotAgent = EngineSnapshot["agents"][number]
type NoteSource = { workspaceId: string; paneId: string; name: string }

// About 5 minutes for the notebook turn.
export const HANDOVER_WAIT_MS = 5 * 60_000
// How long Got6 may take to build a waiting agent's note (git and gh reads) before the agent is asked for its own.
export const BUILD_WAIT_MS = 60_000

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
  startFresh: (paneId: string, cwd: string | null, to?: FreshTo) => Promise<ChangeResult>
  freshFolderOf: (agent: SnapshotAgent) => Promise<string | null>
  // The next prompt carries the space's context again, as for any start.
  freshStarted: (agent: SnapshotAgent) => void
  send: (agent: SnapshotAgent, text: string, options: SendOptions) => Promise<SendOutcome>
  messages: () => readonly Message[]
  // The chat's notes (kept apart from messages); read at start to find a handover a restart cut off. Absent: none is found.
  notes?: () => readonly Note[]
  notebooks: Notebooks
  addNote: (source: NoteSource, text: string, shift?: boolean, leadAction?: boolean, handover?: NoteHandover) => Promise<void>
  // The agent's context tokens now, from its latest reading; null when unknown. Shown on the handover line.
  tokens?: (agent: SnapshotAgent) => number | null
  // Saves the session a finished handover started, once Got6 sees it; false when no note has it to take.
  linkSession?: (paneId: string, from: string, to: string) => Promise<boolean>
  now: () => number
  waitMs?: number
  // The 85% rule's percent for an agent that should hand over on its own now; null when not. Absent: never on its own.
  autoPercent?: (agent: SnapshotAgent, snapshot: EngineSnapshot) => number | null
  // The space's decisions file, named in the ask; none when left out.
  decisionsFileOf?: (agent: SnapshotAgent) => string | null
  // The space's decisions since the old session started, for the first message; none when left out.
  decisionsSince?: (agent: SnapshotAgent, oldSessionId: string | null) => string | null
  // The desk's lead: its chat shows a restart only when something was wrong with it.
  isLead?: (agent: SnapshotAgent) => boolean
  // How the lead should start its fresh session, at the end of its first message; none when left out. askedAt: when
  // the handover began.
  leadStart?: (agent: SnapshotAgent, askedAt: string) => string
  // The lead's status at restart, for its first message (agent: as before the fresh start); null leaves it out.
  leadStatus?: (agent: SnapshotAgent) => Promise<string | null>
  // A move to another account at the usage limit: the agent's next new session starts on this account (null: the usual
  // login), and the move is forgotten when it did not start. Absent: no move.
  moveTo?: (agent: SnapshotAgent, id: string | null) => void
  clearMove?: (agent: SnapshotAgent) => void
  // The end of the agent's chat, for the new session's first message; "" when none.
  recentChat?: (agent: SnapshotAgent) => string
  // What the agent waits for, from Got6's state; null when it is not clearly waiting (it then writes its own notebook).
  // Never asked for the lead. Absent: every handover asks.
  waitReason?: (agent: SnapshotAgent) => WaitReason | null
  // The note built by code for a waiting agent; null when it could not be built (the agent is then asked).
  buildWaitNote?: (agent: SnapshotAgent, reason: WaitReason) => Promise<string | null>
  // A switch of place: saves where the agent's next session runs (kind, provider, model, effort) and gives back what puts it
  // where it was; null when it cannot be saved (the switch then fails, nothing changed). Absent: no place switch.
  placeTo?: (agent: SnapshotAgent, plan: PlaceSwitch) => Promise<(() => Promise<void>) | null>
}

// A switch to another place to run: another kind, provider or login. resumeId: the agent's earlier session there, resumed
// with a gap note instead of starting fresh. note: the line shown once it started; failNote: the line when it did not.
export interface PlaceSwitch {
  kind: string
  provider: string | null
  model: string | null
  effort: string | null
  // Where the ended session ran, kept on its shift.
  fromProvider: string | null
  resumeId: string | null
  // For the gap note: where the agent was meanwhile, and since when (epoch ms).
  away?: { label: string; since: number }
  note: string
  failNote: string
  // A move to another account of the kind's own login: the agent's own pick to save (null follows its space, or for the
  // lead the default). Saved with the place, and put back when the start fails.
  account?: { pick: string | null }
}

// building: Got6 builds the note itself (the agent is waiting); nothing was sent to the agent.
type Phase = AgentHandover["phase"] | "building" | "cancelling" | "sending"

interface Handover {
  paneId: string
  workspaceId: string
  name: string
  sessionId: string | null
  askedAt: string
  deadline: number
  auto: boolean
  lead: boolean
  phase: Phase
  reason?: "timeout" | "empty"
  notebook: ReplyNotebook | null
  // Context tokens when it began.
  tokens: number | null
  // Messages the chat folds into the handover line: the ask, the notebook reply, the first message.
  foldIds: string[]
  // Owner messages typed meanwhile, in order; they go after the first message, or back to the old session on cancel.
  held: HeldMessage[]
  cancelNote?: string
  // A move to another account (the agent stopped at its usage limit and cannot answer): no ask; the new session starts on id.
  // note: the one quiet line shown when it has started.
  move?: { id: string | null; note: string }
  // The note Got6 builds for a waiting agent: undefined while it is being built, null when it could not be.
  built?: { reason: WaitReason; note: string | null | undefined }
  place?: PlaceSwitch
}

export interface AccountMove {
  id: string | null
  note: string
}

export interface Handovers {
  // Claims the agent and asks once for its notebook; an agent that is only waiting gets a note built by code instead.
  // autoReason: started by the context rule, whose note starts with this sentence.
  begin(fresh: EngineSnapshot, paneId: string, expectName: string | null, autoReason: string | null): Promise<HandoverResult>
  // The agent is at its usage limit: a fresh session on another account, with no ask (it would be refused). Needs it idle and
  // not under a handover. Under the guard, on a fresh snapshot; the new session gets the saved notebook and the end of the chat.
  move(fresh: EngineSnapshot, paneId: string, expectName: string, plan: AccountMove): Promise<HandoverResult>
  // The owner switched where the agent runs: claims it as begin does (a note built by code; the lead is asked for its own),
  // then starts it on the new place, or resumes its earlier session there. A start that fails leaves it where it was.
  switchPlace(fresh: EngineSnapshot, paneId: string, expectName: string, plan: PlaceSwitch): Promise<HandoverResult>
  // The owner's choice after a late or empty notebook.
  choose(fresh: EngineSnapshot, paneId: string, choice: "go" | "cancel"): Promise<HandoverResult>
  // A handover holds the pane: nothing but its own sends may go to it.
  blocks(paneId: string): boolean
  active(paneId: string): boolean
  // The agent was asked for its notebook and no reply was taken yet.
  awaitsNotebook(paneId: string): boolean
  // Keeps an owner message for after the handover; false when none is under way.
  hold(agent: SnapshotAgent, message: HeldMessage): Promise<boolean>
  // What a handover under way has of its own: the session it ends and the messages the chat folds away; none when no handover is on.
  underway(paneId: string): { sessionId: string | null; folded: readonly string[]; held: boolean } | undefined
  // At start, before sends are taken: a pane whose handover a restart cut off (its notebook came, its new session never got
  // the first message) is claimed again and finishes on the next check. Sends meanwhile are held, as in any handover.
  adopt(snapshot: EngineSnapshot): void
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

// What the handover line says went wrong with the notebook; undefined when nothing did.
function issueOf(fresh: ReplyNotebook | null, used: string): HandoverIssue | undefined {
  if (fresh === null) return used.trim() === "" ? "none" : "old"
  return fresh.odd ? "odd" : fresh.cut ? "cut" : undefined
}

export function createHandovers(deps: HandoverDeps): Handovers {
  const items = new Map<string, Handover>()
  // Panes whose own send is being checked right now; the send path's checks run before its first await.
  const ownSending = new Set<string>()
  const triedSessions = new Set<string>()
  // Finished handovers whose new session is not saved yet: the pane and the session it ended.
  const unlinked: { paneId: string; from: string }[] = []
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
    let undoPlace: (() => Promise<void>) | null = null
    try {
      if (handover.move !== undefined) deps.moveTo?.(agent, handover.move.id)
      const place = handover.place
      undoPlace = place === undefined ? null : ((await deps.placeTo?.(agent, place).catch(() => null)) ?? null)
      if (place !== undefined && undoPlace === null) result = { ok: false, error: "failed", detail: "The new place could not be saved." }
      else {
        const folder = await deps.freshFolderOf(agent).catch(() => null)
        const to: FreshTo | undefined = place === undefined ? undefined : { kind: place.kind, resumeId: place.resumeId, provider: place.fromProvider }
        result = await deps.startFresh(agent.paneId, folder, to).catch((error: unknown): ChangeResult => ({ ok: false, error: "failed", detail: String(error) }))
      }
    } finally {
      deps.switching.delete(agent.paneId)
    }
    if (!result.ok) {
      if (handover.move !== undefined) deps.clearMove?.(agent)
      await undoPlace?.().catch(() => undefined)
      await note(handover, handover.place?.failNote ?? failedNoteText(handover.name))
      return drop(handover, agent)
    }
    deps.freshStarted(agent)
    const saved = handover.notebook?.text ?? (await deps.notebooks.read(handover.paneId).catch(() => null)) ?? ""
    const chat = handover.move === undefined ? "" : (deps.recentChat?.(agent) ?? "")
    const notebook = handover.move === undefined ? saved : [saved.trim(), chat === "" ? "" : `Your last messages in the old session (it hit its usage limit, so it could not update its notebook):\n\n${chat}`].filter((part) => part !== "").join("\n\n")
    const issue = handover.move === undefined ? issueOf(handover.notebook, notebook) : undefined
    // Sent once, never retried; the notebook stays in Details either way.
    const status = handover.lead ? ((await deps.leadStatus?.(agent).catch(() => null)) ?? null) : null
    const away = handover.place?.resumeId != null ? handover.place.away : undefined
    const firstText = away !== undefined ? gapFirstMessage(away.label, deps.now() - away.since, notebook) : handoverFirstMessage(notebook, deps.decisionsSince?.(agent, handover.sessionId) ?? null, handover.lead ? (deps.leadStart?.(agent, handover.askedAt) ?? null) : null, status)
    const first = await ownSend(agent, firstText, { system: true })
    if (handover.move !== undefined) deps.clearMove?.(agent)
    if (first.ok) handover.foldIds.push(first.message.id)
    await deps.addNote({ workspaceId: handover.workspaceId, paneId: handover.paneId, name: handover.name }, handover.move?.note ?? handover.place?.note ?? shiftNoteText(handover.name), true, false, { kind: "handover", tokens: handover.tokens, foldIds: [...handover.foldIds], ...(handover.sessionId === null ? {} : { sessionId: handover.sessionId }), ...(issue === undefined ? {} : { issue }) }).catch(() => undefined)
    if (!first.ok) await note(handover, firstMessageFailedNoteText(handover.name, handover.lead))
    await sendHeld(handover, agent)
    if (handover.sessionId !== null && first.ok) unlinked.push({ paneId: handover.paneId, from: handover.sessionId })
    if (items.get(handover.paneId) === handover) items.delete(handover.paneId)
  }

  // The first session seen in the pane after a handover is the one it started; saved so a 👍 on the old session's reply
  // can follow Got6's handovers and nothing else. Never seen (restart, pane closed): it stays unknown and the 👍 is refused.
  const linkSessions = async (snapshot: EngineSnapshot): Promise<void> => {
    for (const pending of [...unlinked]) {
      const agent = snapshot.agents.find((candidate) => candidate.paneId === pending.paneId)
      if (!agent) {
        unlinked.splice(unlinked.indexOf(pending), 1)
        continue
      }
      if (agent.sessionId === null || agent.sessionId === pending.from) continue
      unlinked.splice(unlinked.indexOf(pending), 1)
      await deps.linkSession?.(pending.paneId, pending.from, agent.sessionId).catch(() => false)
    }
  }

  // Saves the reply as the notebook; false when it could not be written. The lead's reply without the notebook's headings
  // may be an error or an answer, so its chat keeps showing it.
  const take = async (handover: Handover, notebook: ReplyNotebook, replyId: string): Promise<boolean> => {
    const saved = await deps.notebooks.write(handover.paneId, notebook.text).then(() => true, () => false)
    if (!saved) return false
    handover.notebook = notebook
    if (!notebook.odd || !handover.lead) handover.foldIds.push(replyId)
    return true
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
    if (!(await take(handover, notebook, reply.id))) return cancelLater(handover, failedNoteText(handover.name))
    handover.phase = "starting"
  }

  // The ask for the agent's own notebook; false when it was surely refused (the claim then ends).
  const ask = async (handover: Handover, agent: SnapshotAgent): Promise<HandoverResult> => {
    const sent = await ownSend(agent, notebookAsk(deps.decisionsFileOf?.(agent) ?? null), { bare: true, system: true })
    // A plain failure may still have reached the agent, so only a definite refusal ends the claim.
    if (!sent.ok && sent.status !== 502) {
      // The owner asked for nothing here, so a note is the only place they can see it.
      if (handover.auto) await note(handover, couldNotStartNoteText(handover.name))
      await drop(handover, agent)
      return { ok: false, status: sent.status, error: sent.error }
    }
    if (sent.ok) handover.foldIds.push(sent.message.id)
    return { ok: true }
  }

  // The built note is in: saved as the notebook, then the usual start. Not built, or too late: the agent is asked for its
  // own after all, under the guard on a fresh snapshot, when it is the same agent and still idle.
  const settleBuild = async (handover: Handover): Promise<void> => {
    const built = handover.built?.note
    if (built === undefined && deps.now() < handover.deadline) return
    const notebook = typeof built === "string" ? notebookFromReply(built) : null
    if (notebook !== null && !notebook.odd && (await deps.notebooks.write(handover.paneId, notebook.text).then(() => true, () => false))) {
      if (handover.phase !== "building") return
      handover.notebook = notebook
      handover.phase = "starting"
      return
    }
    await deps.run(async (fresh) => {
      if (handover.phase !== "building") return
      const agent = fresh.agents.find((candidate) => candidate.paneId === handover.paneId)
      if (!sameAgent(agent, handover)) {
        handover.cancelNote = failedNoteText(handover.name)
        return cancelIn(fresh, handover)
      }
      if (!deps.isIdle(agent)) return
      handover.phase = "asking"
      handover.built = undefined
      handover.askedAt = new Date(deps.now()).toISOString()
      handover.deadline = deps.now() + waitMs
      if ((await ask(handover, agent)).ok) await note(handover, buildFailedNoteText(handover.name))
    })
  }

  const begin: Handovers["begin"] = (fresh, paneId, expectName, autoReason) => claim(fresh, paneId, expectName, autoReason, undefined)

  const switchPlace: Handovers["switchPlace"] = async (fresh, paneId, expectName, plan) => {
    if (deps.placeTo === undefined) return { ok: false, status: 422, error: "unsupported_agent" }
    return claim(fresh, paneId, expectName, null, plan)
  }

  const claim = async (fresh: EngineSnapshot, paneId: string, expectName: string | null, autoReason: string | null, place: PlaceSwitch | undefined): Promise<HandoverResult> => {
    const agent = fresh.agents.find((candidate) => candidate.paneId === paneId)
    if (!agent) return { ok: false, status: 404, error: "not_found" }
    if (expectName !== null && expectName.toLowerCase() !== agent.name.toLowerCase()) return { ok: false, status: 409, error: "changed" }
    if (!deps.canStartFresh(agent)) return { ok: false, status: 422, error: "unsupported_agent" }
    if (items.has(paneId)) return { ok: false, status: 409, error: "already" }
    if (!deps.isIdle(agent)) return { ok: false, status: 409, error: "agent_busy" }
    const askedAt = new Date(deps.now()).toISOString()
    const lead = deps.isLead?.(agent) === true
    // Waiting, as Got6 itself knows it; anything unclear asks the agent for its own notebook.
    // A place switch always gets the built note, as the owner asked for the switch (the lead still writes its own).
    const reason = lead || deps.buildWaitNote === undefined ? null : (deps.waitReason?.(agent) ?? (place === undefined ? null : "switch"))
    const handover: Handover = { paneId, workspaceId: agent.workspaceId, name: agent.name, sessionId: agent.sessionId, askedAt, deadline: deps.now() + (reason === null ? waitMs : BUILD_WAIT_MS), auto: autoReason !== null, lead, phase: reason === null ? "asking" : "building", notebook: null, tokens: deps.tokens?.(agent) ?? null, foldIds: [], held: [], ...(place === undefined ? {} : { place }) }
    // Claimed before the first await, so no send slips into the old session.
    items.set(paneId, handover)
    if (agent.sessionId !== null && autoReason !== null) triedSessions.add(`${paneId}\n${agent.sessionId}`)
    const source = { workspaceId: handover.workspaceId, paneId: handover.paneId, name: handover.name }
    if (reason !== null && deps.buildWaitNote !== undefined) {
      const built: NonNullable<Handover["built"]> = { reason, note: undefined }
      handover.built = built
      // Read off the guard; the next check takes it, or asks the agent when it could not be built.
      void deps
        .buildWaitNote(agent, reason)
        .catch(() => null)
        .then((text) => {
          built.note = text === null || text.trim() === "" ? null : text
        })
      await deps.addNote(source, builtNoteText(agent.name, reason, autoReason), false, false, { kind: "ask", tokens: handover.tokens }).catch(() => undefined)
      return { ok: true }
    }
    const asked = await ask(handover, agent)
    if (!asked.ok) return asked
    await deps.addNote(source, autoReason === null ? askedNoteText(agent.name) : `${autoReason} ${AUTO_ASKED_TAIL}`, false, false, { kind: "ask", tokens: handover.tokens }).catch(() => undefined)
    return { ok: true }
  }

  const move: Handovers["move"] = async (fresh, paneId, expectName, plan) => {
    const agent = fresh.agents.find((candidate) => candidate.paneId === paneId)
    if (!agent) return { ok: false, status: 404, error: "not_found" }
    if (expectName.toLowerCase() !== agent.name.toLowerCase()) return { ok: false, status: 409, error: "changed" }
    if (!deps.canStartFresh(agent) || deps.moveTo === undefined) return { ok: false, status: 422, error: "unsupported_agent" }
    if (items.has(paneId)) return { ok: false, status: 409, error: "already" }
    if (!deps.isIdle(agent)) return { ok: false, status: 409, error: "agent_busy" }
    const handover: Handover = { paneId, workspaceId: agent.workspaceId, name: agent.name, sessionId: agent.sessionId, askedAt: new Date(deps.now()).toISOString(), deadline: deps.now() + waitMs, auto: true, lead: deps.isLead?.(agent) === true, phase: "starting", notebook: null, tokens: deps.tokens?.(agent) ?? null, foldIds: [], held: [], move: plan }
    // Claimed before the first await, so no send slips into the old session and it never moves twice.
    items.set(paneId, handover)
    await finishIn(fresh, handover)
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
    // A notebook that came in late still counts. One that cannot be saved ends the handover, as in settleAsk.
    const late = notebookReply(deps.messages(), handover)
    const notebook = late === null ? null : notebookFromReply(late.text)
    if (notebook !== null && late !== null && !(await take(handover, notebook, late.id))) {
      handover.cancelNote = failedNoteText(handover.name)
      await cancelIn(fresh, handover)
      return { ok: true }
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
      await begin(fresh, paneId, agent.name, autoReasonText(agent.name, percent))
    })
  }

  const check: Handovers["check"] = async (snapshot) => {
    if (checking) return
    checking = true
    try {
      for (const handover of [...items.values()]) {
        if (handover.phase === "building") await settleBuild(handover)
        if (handover.phase === "asking") await settleAsk(handover)
        if (handover.phase !== "starting" && handover.phase !== "cancelling") continue
        // Busy: the next poll tries again; nothing was typed.
        await deps.run(async (fresh) => (handover.phase === "starting" ? finishIn(fresh, handover) : handover.phase === "cancelling" ? cancelIn(fresh, handover) : undefined))
      }
      if (snapshot) await linkSessions(snapshot)
      const autoPercent = deps.autoPercent
      if (snapshot && autoPercent) {
        for (const agent of snapshot.agents) if (!items.has(agent.paneId) && autoPercent(agent, snapshot) !== null) await autoBegin(agent.paneId, autoPercent)
      }
    } finally {
      checking = false
    }
  }

  const adopt: Handovers["adopt"] = (snapshot) => {
    for (const agent of snapshot.agents) {
      if (agent.sessionId !== null || items.has(agent.paneId) || !deps.canStartFresh(agent)) continue
      const cut = cutOffHandover(deps.messages(), deps.notes?.() ?? [], agent.paneId, agent.name)
      const notebook = cut === null ? null : notebookFromReply(cut.replyText)
      if (cut === null || notebook === null) continue
      // The old session is gone already, so any session is "the same"; the notebook is on disk, saved when the reply came.
      items.set(agent.paneId, { paneId: agent.paneId, workspaceId: agent.workspaceId, name: agent.name, sessionId: null, askedAt: cut.askedAt, deadline: deps.now() + waitMs, auto: false, lead: deps.isLead?.(agent) === true, phase: "starting", notebook, tokens: null, foldIds: notebook.odd && deps.isLead?.(agent) === true ? [] : [cut.replyId], held: [] })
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
    switchPlace,
    move,
    choose,
    blocks: (paneId) => items.has(paneId) && !ownSending.has(paneId),
    active: (paneId) => items.has(paneId),
    awaitsNotebook(paneId) {
      const phase = items.get(paneId)?.phase
      return phase === "asking" || phase === "choose"
    },
    hold,
    adopt,
    underway(paneId) {
      const handover = items.get(paneId)
      return handover === undefined ? undefined : { sessionId: handover.sessionId, folded: [...handover.foldIds], held: handover.held.length > 0 }
    },
    check,
    view(paneId) {
      const handover = items.get(paneId)
      if (!handover) return undefined
      const phase = handover.phase === "choose" || handover.phase === "asking" ? handover.phase : "starting"
      const carried = { ...(handover.sessionId === null ? {} : { sessionId: handover.sessionId }), foldIds: [...handover.foldIds], ...(handover.held.length > 0 ? { held: true as const } : {}) }
      return handover.reason !== undefined && phase === "choose" ? { phase, reason: handover.reason, ...carried } : { phase, ...carried }
    },
    autoTried: (paneId, sessionId) => triedSessions.has(`${paneId}\n${sessionId}`),
  }
}
