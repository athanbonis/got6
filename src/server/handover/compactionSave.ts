import type { NoteHandover } from "../../shared/types.js"
import type { EngineEvent } from "../engine/engineEvents.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { RunFresh } from "../engine/freshGuard.js"
import { notebookSaveAsk, RESTORE_TAIL, savedBeforeCompactNoteText, unsavedCompactNoteText } from "./handoverText.js"
import type { Notebooks } from "./notebooks.js"

// A kind that compacts mid-turn with no gap (Codex) has no moment for a handover ask: a message sent after its limit
// arrives too late (measured). So Got6 asks once, mid-turn, at a mark below that limit; the agent saves its notebook with
// save_notebook and works on. When the compaction ends it gets the notebook back once. Agent-neutral: the kind only
// reports its context while a turn runs (contextLive), its compaction (compaction) and takes Got6's own steer.

// How far below the agent's own compaction point the ask comes, in percent of that point. It covers three things: a steer
// that cancels the model call in flight, the notebook itself (up to 8 KB, about 2 to 2.5k tokens, written as one more
// call) and one large tool result arriving before the agent answers. About 24k tokens at a point of 245k.
export const ASK_MARGIN_PERCENT = 10

// The context size, in tokens, at which to ask: the agent's handover mark, but never closer to the compaction than the margin.
export function askMarkTokens(handoverMark: number, compactAt: number): number {
  return Math.min(handoverMark, Math.floor((compactAt * (100 - ASK_MARGIN_PERCENT)) / 100))
}

const READINGS_TO_READ = 2

type SnapshotAgent = EngineSnapshot["agents"][number]
type NoteSource = { workspaceId: string; paneId: string; name: string }

interface PaneState {
  sessionId: string
  // Asked in this context window.
  asked: boolean
  // Readings still to come before the agent has surely read the ask; 0 when it has, or none was sent. The first one after
  // it can be of the call it cancelled, which never saw it.
  askUnread: number
  // The agent is compacting; a reading now is the compaction's own.
  compacting: boolean
  // The agent saved its notebook in this window.
  saved: boolean
  // The context size at the last reading before the compaction, for the note.
  tokens: number | null
  // Text for the agent, kept until it went in (a steer, or the next message): what its compaction owes it, or an ask the usage limit cut off.
  restore: string | null
  // That text is the ask from before the compaction.
  restoreAsks: boolean
  // Got6's last steer until the agent has surely read it, with the readings still to come: a usage limit may stop the turn first.
  steered: { text: string; asks: boolean; unread: number } | null
  // A reading is being decided on.
  deciding: boolean
}

export interface CompactionSaveDeps {
  run: RunFresh
  // The kind saves its notebook before compacting, and the owner's switches (space and Settings) allow it.
  on: (agent: SnapshotAgent, snapshot: EngineSnapshot) => boolean
  // Tokens at which the agent hands over between turns, for this window size; null when there is none.
  handoverMark: (agent: SnapshotAgent, windowSize: number) => number | null
  // The same for the pane as the last poll saw it, to skip the guard for a reading that is far below the mark.
  quickMark: (paneId: string, windowSize: number) => number | null
  // A handover or a model switch of the agent is under way.
  busy: (agent: SnapshotAgent) => boolean
  // Got6's own text into the running turn (Engine.steer); true only when it was sent.
  steer: (paneId: string, text: string) => Promise<boolean>
  notebooks: Pick<Notebooks, "read" | "write">
  decisionsFileOf: (agent: SnapshotAgent) => string | null
  // What the agent is told when its notebook comes back (the kind's compaction wording).
  restoreContext: (notebook: string | null, decisionsFile: string | null) => string | null
  addNote: (source: NoteSource, text: string, shift?: boolean, leadAction?: boolean, handover?: NoteHandover) => Promise<void>
}

export interface CompactionSave {
  // Listens to the engine's events (contextLive, compaction and limit); others are ignored.
  event(event: EngineEvent): Promise<void>
  // save_notebook was called in this session and the notebook is written.
  save(agent: { paneId: string; workspaceId: string; name: string }, sessionId: string, text: string): Promise<boolean>
  // The text to put before the agent's next message; null when none. Taken once.
  takeRestore(agent: { paneId: string; sessionId: string | null }): string | null
  // The engine refused the message that carried it.
  giveBackRestore(agent: { paneId: string; sessionId: string | null }, text: string): void
}

export function createCompactionSave(deps: CompactionSaveDeps): CompactionSave {
  const panes = new Map<string, PaneState>()
  const stateOf = (paneId: string, sessionId: string): PaneState => {
    const known = panes.get(paneId)
    if (known !== undefined && known.sessionId === sessionId) return known
    const fresh: PaneState = { sessionId, asked: false, askUnread: 0, compacting: false, saved: false, tokens: null, restore: null, restoreAsks: false, steered: null, deciding: false }
    panes.set(paneId, fresh)
    return fresh
  }
  const mine = (fresh: EngineSnapshot, paneId: string, sessionId: string | null): SnapshotAgent | undefined => {
    const agent = fresh.agents.find((candidate) => candidate.paneId === paneId)
    return agent !== undefined && agent.sessionId === sessionId && sessionId !== null ? agent : undefined
  }

  const reading = async (event: Extract<EngineEvent, { kind: "contextLive" }>): Promise<void> => {
    if (event.sessionId === null) return
    const state = stateOf(event.paneId, event.sessionId)
    if (!state.compacting) {
      state.tokens = event.tokens
      if (state.askUnread > 0) state.askUnread--
      if (state.steered !== null && --state.steered.unread <= 0) state.steered = null
    }
    if (state.asked || state.deciding) return
    const quick = deps.quickMark(event.paneId, event.windowSize)
    if (quick === null || event.tokens < askMarkTokens(quick, event.compactAt)) return
    state.deciding = true
    try {
      // Decided on a fresh snapshot under the shared guard; a busy guard is tried again at the next reading.
      await deps.run(async (fresh) => {
        const agent = mine(fresh, event.paneId, event.sessionId)
        if (agent === undefined || agent.status !== "working" || state.asked || panes.get(event.paneId) !== state) return
        if (!deps.on(agent, fresh) || deps.busy(agent)) return
        const handover = deps.handoverMark(agent, event.windowSize)
        if (handover === null || event.tokens < askMarkTokens(handover, event.compactAt)) return
        // Only when it was sent does the window count as asked; a refusal is not tried again (the handover between turns covers it).
        // A save from before the ask is old by the compaction, so only one after it counts.
        const early = state.saved
        state.saved = false
        const ask = notebookSaveAsk(deps.decisionsFileOf(agent), true)
        state.asked = await deps.steer(agent.paneId, ask)
        state.askUnread = state.asked ? READINGS_TO_READ : 0
        if (state.asked) state.steered = { text: ask, asks: true, unread: READINGS_TO_READ }
        if (!state.asked && early) state.saved = true
      })
    } finally {
      state.deciding = false
    }
  }

  const compacted = async (event: Extract<EngineEvent, { kind: "compaction" }>): Promise<void> => {
    if (event.sessionId === null) return
    const state = stateOf(event.paneId, event.sessionId)
    state.compacting = event.phase === "started"
    if (state.compacting) return
    // Codex gives a waiting steer to the model right after the compaction (seen with the real CLI): a second ask would double it.
    const askWaits = state.askUnread > 0
    state.askUnread = 0
    const wasSaved = state.saved
    const tokens = state.tokens
    // A new context window: asked again when it fills, and nothing is saved in it yet.
    state.asked = false
    state.saved = false
    state.tokens = null
    state.steered = null
    if (state.restoreAsks) {
      state.restore = null
      state.restoreAsks = false
    }
    // The agent as the last fresh look has it: the note names it, the text names its decisions file.
    // Switched off: no note and no text.
    const looked = await deps.run(async (fresh) => {
      const found = mine(fresh, event.paneId, event.sessionId)
      return found !== undefined && deps.on(found, fresh) ? found : undefined
    })
    const agent = looked.ok ? looked.value : undefined
    if (agent === undefined || panes.get(event.paneId) !== state) return
    const file = deps.decisionsFileOf(agent)
    let text: string | null
    if (wasSaved) {
      const notebook = await deps.notebooks.read(agent.paneId).catch(() => null)
      const context = deps.restoreContext(notebook, file)
      text = context === null ? null : `${context}${RESTORE_TAIL}`
    } else {
      text = notebookSaveAsk(file, false)
    }
    const sent = (!wasSaved && askWaits) || (text !== null && (await giveNow(event, state, text)))
    // The note comes last, so it says what really happened.
    if (wasSaved) await deps.addNote(agent, savedBeforeCompactNoteText(agent.name), false, false, { kind: "compact", tokens })
    else await deps.addNote(agent, unsavedCompactNoteText(agent.name, sent))
  }

  // True when the text went into the running turn; else it is kept for the next message.
  const giveNow = async (event: Extract<EngineEvent, { kind: "compaction" }>, state: PaneState, text: string): Promise<boolean> => {
    // In the turn still running if it can go in; else it waits for the agent's next message. Held by no one while it is
    // being steered, so it can go once only; a refusal puts it back.
    const sent = await deps.run(async (fresh) => {
      const again = mine(fresh, event.paneId, event.sessionId)
      return again !== undefined && panes.get(event.paneId) === state && !deps.busy(again) && (await deps.steer(again.paneId, text))
    })
    if (sent.ok && sent.value) {
      if (panes.get(event.paneId) === state) state.steered = { text, asks: false, unread: READINGS_TO_READ }
      return true
    }
    if (panes.get(event.paneId) === state && state.restore === null) state.restore = text
    return false
  }

  // The usage limit stopped the turn. A steer the agent may not have read goes once more, with the message that makes it go
  // on: in that one message, so it is acted on once even if the agent kept the first. A saved notebook still counts.
  const limited = (event: Extract<EngineEvent, { kind: "limit" }>): void => {
    const state = panes.get(event.paneId)
    if (state === undefined || state.sessionId !== event.sessionId) return
    // A compaction the limit cut off never says it ended.
    state.compacting = false
    const steered = state.steered
    state.steered = null
    if (steered === null || state.restore !== null) return
    state.restore = steered.text
    state.restoreAsks = steered.asks
    if (steered.asks) state.askUnread = 0
  }

  return {
    async event(event) {
      if (event.kind === "contextLive") await reading(event)
      else if (event.kind === "compaction") await compacted(event)
      else if (event.kind === "limit") limited(event)
    },
    async save(agent, sessionId, text) {
      const written = await deps.notebooks.write(agent.paneId, text).then(() => true, () => false)
      if (!written) return false
      const state = stateOf(agent.paneId, sessionId)
      state.saved = true
      if (state.steered?.asks === true) state.steered = null
      if (state.restoreAsks) {
        state.restore = null
        state.restoreAsks = false
      }
      return true
    },
    takeRestore(agent) {
      const state = panes.get(agent.paneId)
      if (state === undefined || agent.sessionId === null || state.sessionId !== agent.sessionId || state.restore === null) return null
      const text = state.restore
      state.restore = null
      // Now the ask is on its way again, so a compaction that comes before it is read doesn't ask twice.
      if (state.restoreAsks) state.askUnread = READINGS_TO_READ
      state.restoreAsks = false
      return text
    },
    giveBackRestore(agent, text) {
      const state = panes.get(agent.paneId)
      if (state !== undefined && agent.sessionId === state.sessionId && state.restore === null) state.restore = text
    },
  }
}
