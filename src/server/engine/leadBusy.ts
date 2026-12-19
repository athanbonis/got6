// The busy guard for the Lead desk's lead: an owner message waits on a working lead, and after the set time Got6 sends
// the lead one system line mid-turn, once per owner message. Pure decisions and a small state; the wiring is in app.ts.
// Agent-neutral: it only reads stored messages and the lead's status.

export const LEAD_BUSY_NUDGE_TEXT = (seconds: number): string => `Got6: the owner has waited ${seconds} s. After this step, hand the rest to a helper (start_agent) and answer the owner.`

const MAX_STEP = 80

interface WaitMessage {
  kind: string
  paneId: string
  id: string
  at: string
  text?: string
  system?: boolean
  watchdog?: boolean
  command?: boolean
  source?: string
  lead?: string
  quiet?: boolean
  interim?: boolean
}

export interface OwnerWait {
  id: string
  // Epoch ms the owner sent it.
  at: number
}

// The owner's message to the lead that no reply has answered yet (the first of them), or null. Got6's own notes,
// the lead's messages to agents, commands and quiet or interim replies do not count.
export function ownerWaiting(messages: readonly WaitMessage[], paneId: string): OwnerWait | null {
  let waiting: OwnerWait | null = null
  for (const message of messages) {
    if (message.paneId !== paneId) continue
    if (message.kind === "reply") {
      if (message.quiet !== true && message.interim !== true) waiting = null
      continue
    }
    if (message.kind !== "prompt" || message.system === true || message.watchdog === true || message.command === true || message.source === "got6" || message.lead !== undefined) continue
    const at = Date.parse(message.at)
    if (waiting === null && Number.isFinite(at)) waiting = { id: message.id, at }
  }
  return waiting
}

export interface BusyView {
  // The lead's current tool call, short; null when not known.
  step: string | null
  // ISO time the owner's message began to wait.
  since: string
  nudged: boolean
}

export interface BusyGuard {
  // True once per owner message: the lead is working, the message has waited waitMs and no reply came.
  due(paneId: string, wait: OwnerWait | null, working: boolean, now: number, waitMs: number): boolean
  // Records that the nudge was sent (or tried): it is never offered again for this message.
  sent(paneId: string, id: string): void
  nudged(paneId: string, id: string): boolean
  // The lead's current step, from the tool call it started; null when the turn ended.
  step(paneId: string, text: string | null): void
  stepOf(paneId: string): string | null
  view(paneId: string, wait: OwnerWait | null, working: boolean): BusyView | null
}

export function createBusyGuard(): BusyGuard {
  const nudgedFor = new Map<string, string>()
  const steps = new Map<string, string>()
  const nudged = (paneId: string, id: string): boolean => nudgedFor.get(paneId) === id
  return {
    due: (paneId, wait, working, now, waitMs) => wait !== null && working && now - wait.at >= waitMs && !nudged(paneId, wait.id),
    sent: (paneId, id) => void nudgedFor.set(paneId, id),
    nudged,
    step: (paneId, text) => {
      if (text === null) steps.delete(paneId)
      else steps.set(paneId, text)
    },
    stepOf: (paneId) => steps.get(paneId) ?? null,
    view: (paneId, wait, working) => (wait === null || !working ? null : { step: steps.get(paneId) ?? null, since: new Date(wait.at).toISOString(), nudged: nudged(paneId, wait.id) }),
  }
}

export interface BusyAgent {
  paneId: string
  sessionId: string | null
  status: string
  agentType: string
}

export interface BusyCheckDeps<A extends BusyAgent> {
  guard: BusyGuard
  leadPaneId: () => string | null
  // The lead in the last poll, and in a fresh snapshot.
  current: (paneId: string) => A | undefined
  messages: () => readonly WaitMessage[]
  runFresh: <T>(change: (fresh: { agents: readonly A[] }) => Promise<T>) => Promise<unknown>
  takesMidTurn: (agent: A) => boolean
  send: (agent: A, text: string) => Promise<unknown>
  waitMs: () => number
  now: () => number
}

// One timer pass. Decides on the cheap view first; the send decides again on a fresh snapshot, for the same agent and
// the same owner message, and marks the message before sending so it is never sent twice.
export function createBusyCheck<A extends BusyAgent>(deps: BusyCheckDeps<A>): () => Promise<void> {
  return async () => {
    const paneId = deps.leadPaneId()
    const lead = paneId === null ? undefined : deps.current(paneId)
    if (lead === undefined || lead.status !== "working" || !deps.takesMidTurn(lead)) return
    const waitMs = deps.waitMs()
    const wait = ownerWaiting(deps.messages(), lead.paneId)
    if (wait === null || !deps.guard.due(lead.paneId, wait, true, deps.now(), waitMs)) return
    await deps.runFresh(async (fresh) => {
      const again = fresh.agents.find((candidate) => candidate.paneId === lead.paneId && candidate.sessionId === lead.sessionId)
      if (again === undefined || again.status !== "working" || deps.leadPaneId() !== again.paneId) return
      const now = ownerWaiting(deps.messages(), again.paneId)
      if (now === null || now.id !== wait.id || !deps.guard.due(again.paneId, now, true, deps.now(), waitMs)) return
      deps.guard.sent(again.paneId, now.id)
      await deps.send(again, LEAD_BUSY_NUDGE_TEXT(Math.round(waitMs / 1000)))
    })
  }
}

// A tool call as one short line for the strip: the command for a shell call, else the tool's name and input.
export function stepLabel(step: { name: string; category: string; input: string }): string {
  const input = step.input.replace(/\s+/g, " ").trim()
  const text = step.category === "command" || input === "" ? (input === "" ? step.name : input) : `${step.name} ${input}`
  return text.length > MAX_STEP ? `${text.slice(0, MAX_STEP - 1)}…` : text
}
