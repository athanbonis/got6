import { randomUUID } from "node:crypto"
import { fullWindows, type AccountReading } from "../../shared/accounts.js"
import { inTurn } from "../../shared/agentIdle.js"
import { isRecord } from "../../shared/guards.js"
import type { AgentStatus } from "../../shared/types.js"
import type { EngineSnapshot } from "./engine.js"
import type { EngineEvent } from "./engineEvents.js"
import type { RunFresh } from "./freshGuard.js"
import { RATE_REJECTED_NOTE, type LimitWindow } from "./headless.js"
import type { SendOutcome } from "./sendPath.js"

// An agent whose turn stopped at its plan's usage limit goes on by itself once the limit resets: after the reset it
// gets what was held for it, else one short carry-on message. Saved, so a restart keeps it. Agent-neutral: any kind
// whose stream says its limit is reached.

type SnapshotAgent = EngineSnapshot["agents"][number]
type LimitEvent = Extract<EngineEvent, { kind: "limit" }>

const MINUTE = 60_000
// After the reset, so the provider's clock has passed it too.
export const RESET_GRACE_MS = MINUTE
// Between two agents going on.
export const RESUME_GAP_MS = 20_000
// With no known reset, and after another refusal: the first wait, doubled each time up to the most.
export const LOOK_MS = 15 * MINUTE
export const MAX_LOOK_MS = 4 * 60 * MINUTE
// Held messages get this long to go first; then the carry-on message goes.
export const HELD_FIRST_MS = 2 * MINUTE
// No window is longer than a week, so a later reset is not believed.
const MAX_RESET_AHEAD_MS = 8 * 24 * 60 * MINUTE
// How long a new session id may take to show, and a message to show as a running turn.
const SETTLE_MS = MINUTE

export const CARRY_ON_TEXT = "Your usage limit has reset. Go on with what you were doing, and answer any message you have not answered yet."
export const LIMIT_CANCELLED_NOTE = "It won't go on by itself after the usage limit resets."

export interface LimitWait {
  id: string
  paneId: string
  workspaceId: string
  agentName: string
  sessionId: string | null
  // The login it ran on, as the usage bars name it; null when not known.
  account: string | null
  window: LimitWindow | null
  // Epoch ms; null when the agent did not say.
  resetsAt: number | null
  // When to go on, or to look again.
  due: number
  // Refusals in a row after Got6 made it go on.
  tries: number
  // When it stopped, then when its phase last changed.
  at: number
  // waiting: nothing but the owner's own messages goes to it. released: held messages may go. going: it works again,
  // or a message was just typed; saved before typing, so it is never typed twice.
  phase: "waiting" | "released" | "going"
  // Got6 made it go on (the carry-on message, or letting held ones go), not a message typed meanwhile.
  own?: true
  // The owner cancelled: no carry-on message, and no nudge until someone writes to it.
  cancelled?: true
}

export interface LimitWaitStore {
  initial: readonly LimitWait[]
  save: (waits: readonly LimitWait[]) => Promise<void>
}

export interface LimitWaitsDeps {
  run: RunFresh
  store?: LimitWaitStore
  // The Settings switch.
  on: () => boolean
  // It can be typed to now, apart from this wait.
  takes: (agent: SnapshotAgent) => boolean
  // Messages wait for it that go by themselves once it may have them.
  held: (agent: SnapshotAgent) => boolean
  // The owner paused it (the lead): it waits until resumed.
  paused: (paneId: string) => boolean
  accountOf: (agent: { paneId: string; name: string }) => string | null
  reading: (agent: SnapshotAgent) => AccountReading | undefined
  send: (agent: SnapshotAgent, text: string) => Promise<SendOutcome>
  // limitId: the note offers Cancel while that wait is still there.
  note: (source: { workspaceId: string; paneId: string; name: string }, text: string, limitId?: string) => Promise<void>
  now: () => number
  // Handing it over to another account that has room (the Settings fallback), instead of waiting. Absent: it only waits.
  // plan: there is such an account now (cheap, on the poll). go: under the guard, on a fresh snapshot, starts the handover;
  // true when it started, and the wait is then over. Once per wait: a false answer leaves it waiting.
  move?: { plan: (agent: SnapshotAgent) => boolean; go: (agent: SnapshotAgent, fresh: EngineSnapshot) => Promise<boolean> }
}

export interface LimitWaits {
  // The engine's events, in order.
  event(event: EngineEvent): void
  // It stopped at the limit and has not gone on: never nudged, never handed over.
  has(paneId: string): boolean
  // Got6's and the lead's messages are held for it.
  holds(paneId: string): boolean
  // Shown while it will go on by itself; at null when the reset is not known.
  view(paneId: string): { id: string; at: string | null } | null
  cancel(id: string): Promise<boolean>
  check(snapshot: EngineSnapshot): Promise<void>
}

function lookAfter(tries: number): number {
  return Math.min(LOOK_MS * 2 ** tries, MAX_LOOK_MS)
}

// When to go on: after the reset; with none known, or after another refusal, never sooner than the slow look.
export function dueAt(resetsAt: number | null, tries: number, now: number): number {
  const known = resetsAt !== null && resetsAt > now && resetsAt - now <= MAX_RESET_AHEAD_MS
  if (!known) return now + lookAfter(tries)
  return tries === 0 ? resetsAt + RESET_GRACE_MS : Math.max(resetsAt + RESET_GRACE_MS, now + lookAfter(tries - 1))
}

// Whether a wait covers a new refusal. Not when Got6 made it go on, or someone wrote to it after a cancel: that is a new stop.
function stillStands(wait: LimitWait, event: LimitEvent, resetsAt: number | null, now: number): boolean {
  if (wait.phase === "released" || wait.due <= now || wait.sessionId !== event.sessionId) return false
  if (wait.phase === "going" && (wait.own === true || wait.cancelled === true)) return false
  return wait.resetsAt === null || resetsAt === null ? wait.resetsAt === resetsAt : Math.abs(wait.resetsAt - resetsAt) < MINUTE
}

const two = (n: number): string => String(n).padStart(2, "0")
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

export function limitNote(due: number | null, now: number): string {
  if (due === null) return "Usage limit reached. Goes on by itself once it resets."
  const at = new Date(due)
  const day = at.toDateString() === new Date(now).toDateString() ? "" : `on ${DAYS[at.getDay()]} ${at.getDate()} ${MONTHS[at.getMonth()]} `
  return `Usage limit reached. Goes on by itself ${day}at ${two(at.getHours())}:${two(at.getMinutes())}.`
}

const isText = (value: unknown): value is string => typeof value === "string"
const isTextOrNull = (value: unknown): value is string | null => value === null || isText(value)
const isTime = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value)

// Each bad entry is left out. One that was going is dropped: its message may have arrived.
export function parseLimitWaits(value: unknown): LimitWait[] {
  if (!isRecord(value) || !Array.isArray(value.waits)) return []
  return value.waits.flatMap((raw): LimitWait[] => {
    if (!isRecord(raw)) return []
    const { id, paneId, workspaceId, agentName, sessionId, account, window, resetsAt, due, tries, at, phase } = raw
    if (!isText(id) || !isText(paneId) || !isText(workspaceId) || !isText(agentName) || !isTextOrNull(sessionId) || !isTextOrNull(account)) return []
    if (!isTime(due) || !isTime(tries) || !isTime(at) || !(resetsAt === null || isTime(resetsAt))) return []
    if (phase !== "waiting" && phase !== "released") return []
    return [{ id, paneId, workspaceId, agentName, sessionId, account, window: window === "fiveHour" || window === "sevenDay" ? window : null, resetsAt, due, tries, at, phase, ...(raw.cancelled === true ? { cancelled: true as const } : {}) }]
  })
}

export function createLimitWaits(deps: LimitWaitsDeps): LimitWaits {
  const waits = new Map<string, LimitWait>((deps.store?.initial ?? []).map((wait) => [wait.paneId, wait]))
  let lastWent = Number.NEGATIVE_INFINITY
  let checking = false
  // Waits already offered a move, by id: asked once, so one limit hit never moves an agent twice.
  const moveAsked = new Set<string>()

  const save = async (): Promise<void> => deps.store?.save([...waits.values()]).catch(() => undefined)
  const put = (wait: LimitWait): Promise<void> => {
    waits.set(wait.paneId, wait)
    return save()
  }
  const drop = (paneId: string): void => {
    if (waits.delete(paneId)) void save()
  }

  const stopped = (event: LimitEvent): void => {
    const before = waits.get(event.paneId)
    const now = deps.now()
    const tries = before === undefined ? 0 : before.tries + (before.phase === "going" && before.own === true ? 1 : 0)
    const due = dueAt(event.resetsAt, tries, now)
    const known = event.resetsAt !== null && event.resetsAt > now && due >= event.resetsAt
    // Refused again before the same reset, as when two queued turns are refused in a row: the wait and its note still stand.
    if (before !== undefined && stillStands(before, event, known ? event.resetsAt : null, now)) {
      if (before.phase === "going") void put({ ...before, phase: "waiting", at: now })
      return
    }
    const wait: LimitWait = { id: randomUUID(), paneId: event.paneId, workspaceId: event.workspaceId, agentName: event.agentName, sessionId: event.sessionId, account: deps.accountOf({ paneId: event.paneId, name: event.agentName }), window: event.window, resetsAt: known ? event.resetsAt : null, due, tries, at: now, phase: "waiting" }
    void put(wait)
    const source = { workspaceId: event.workspaceId, paneId: event.paneId, name: event.agentName }
    void (deps.on() && !deps.paused(event.paneId) ? deps.note(source, limitNote(known ? due : null, now), wait.id) : deps.note(source, RATE_REJECTED_NOTE)).catch(() => undefined)
  }

  const statusChanged = (paneId: string, status: AgentStatus): void => {
    const wait = waits.get(paneId)
    if (wait === undefined) return
    // Someone wrote to it, or a held message went: it goes on from there. A new refusal starts the wait again.
    if (status === "working") {
      if (wait.phase !== "going") void put({ ...wait, phase: "going", at: deps.now() })
    } else if (wait.phase === "going") drop(paneId)
  }

  // The agent as it is in this snapshot; "gone" when the wait is over for it, null to look again later.
  const agentOf = (wait: LimitWait, snapshot: EngineSnapshot): SnapshotAgent | "gone" | null => {
    const agent = snapshot.agents.find((candidate) => candidate.paneId === wait.paneId)
    if (agent === undefined || agent.workspaceId !== wait.workspaceId) return "gone"
    if (wait.sessionId !== null && agent.sessionId !== wait.sessionId) return deps.now() - wait.at < SETTLE_MS ? null : "gone"
    return agent
  }

  // What is due for it now. Decided on the poll first, and again on the fresh snapshot under the guard.
  const stepFor = (wait: LimitWait, agent: SnapshotAgent): { act: "none" | "drop" | "release" | "send" } | { act: "later"; due: number } => {
    const now = deps.now()
    if (wait.phase === "going") return { act: !inTurn(agent.status) && now - wait.at >= SETTLE_MS ? "drop" : "none" }
    if (wait.phase === "waiting") {
      if (now < wait.due) return { act: "none" }
      const full = fullWindows(deps.reading(agent), now)
      const due = Math.max(0, ...full.map((window) => window.resetsAt)) + RESET_GRACE_MS
      if (full.length > 0 && due > now) return { act: "later", due }
      if (wait.cancelled === true) return { act: "release" }
      if (!deps.on()) return { act: "drop" }
    } else if (wait.cancelled === true || now - wait.at < HELD_FIRST_MS) return { act: "none" }
    else if (!deps.on()) return { act: "drop" }
    // After a restart its process is not running and its status is unknown: the message starts it.
    if (deps.paused(wait.paneId) || !deps.takes(agent)) return { act: "none" }
    if (now - lastWent < RESUME_GAP_MS) return { act: "none" }
    return { act: wait.phase === "waiting" && deps.held(agent) ? "release" : "send" }
  }

  const carryOn = async (wait: LimitWait, agent: SnapshotAgent): Promise<void> => {
    lastWent = deps.now()
    // Saved before it is typed, so a restart in between never types it again.
    await put({ ...wait, phase: "going", own: true, at: deps.now() })
    const sent = await deps.send(agent, CARRY_ON_TEXT)
    // A 502 may have reached the agent, so it counts as sent.
    if (sent.ok || sent.status === 502) return
    if (sent.status === 404) return drop(wait.paneId)
    const tries = wait.tries + 1
    await put({ ...wait, phase: "waiting", tries, due: deps.now() + lookAfter(tries - 1) })
  }

  // Whether the move may be tried for this wait now.
  const movable = (wait: LimitWait): boolean => deps.move !== undefined && wait.phase === "waiting" && wait.cancelled !== true && !moveAsked.has(wait.id) && deps.on() && !deps.paused(wait.paneId)

  const look = async (wait: LimitWait, snapshot: EngineSnapshot): Promise<void> => {
    const seen = agentOf(wait, snapshot)
    if (seen === null) return
    const move = deps.move
    if (move !== undefined && seen !== "gone" && movable(wait) && deps.takes(seen) && move.plan(seen)) {
      let moved = false
      await deps.run(async (fresh) => {
        if (waits.get(wait.paneId) !== wait || !movable(wait)) return
        const agent = agentOf(wait, fresh)
        if (agent === null || agent === "gone" || !deps.takes(agent) || !move.plan(agent)) return
        // Marked before it starts, so a second look never starts it twice.
        moveAsked.add(wait.id)
        if (await move.go(agent, fresh).catch(() => false)) {
          moved = true
          drop(wait.paneId)
        }
      })
      if (moved) return
    }
    if (seen !== "gone" && stepFor(wait, seen).act === "none") return
    await deps.run(async (fresh) => {
      // Cancelled, gone on or stopped again meanwhile: the next look decides on that.
      if (waits.get(wait.paneId) !== wait) return
      const agent = agentOf(wait, fresh)
      if (agent === null) return
      if (agent === "gone") return drop(wait.paneId)
      const step = stepFor(wait, agent)
      if (step.act === "drop") drop(wait.paneId)
      else if (step.act === "later") await put({ ...wait, due: step.due, resetsAt: step.due - RESET_GRACE_MS })
      else if (step.act === "release") {
        if (wait.cancelled !== true) lastWent = deps.now()
        await put({ ...wait, phase: "released", own: true, at: deps.now() })
      } else if (step.act === "send") await carryOn(wait, agent)
    })
  }

  return {
    event: (event) => {
      if (event.kind === "limit") stopped(event)
      else if (event.kind === "status") statusChanged(event.paneId, event.status)
    },
    has: (paneId) => waits.has(paneId),
    holds: (paneId) => waits.get(paneId)?.phase === "waiting",
    view: (paneId) => {
      const wait = waits.get(paneId)
      if (wait === undefined || wait.phase === "going" || wait.cancelled === true || !deps.on() || deps.paused(paneId)) return null
      return { id: wait.id, at: wait.resetsAt === null ? null : new Date(wait.due).toISOString() }
    },
    cancel: async (id) => {
      const wait = [...waits.values()].find((candidate) => candidate.id === id)
      if (wait === undefined || wait.phase === "going" || wait.cancelled === true) return false
      await put({ ...wait, cancelled: true })
      await deps.note({ workspaceId: wait.workspaceId, paneId: wait.paneId, name: wait.agentName }, LIMIT_CANCELLED_NOTE).catch(() => undefined)
      return true
    },
    check: async (snapshot) => {
      if (checking) return
      checking = true
      try {
        for (const wait of [...waits.values()].sort((a, b) => a.due - b.due)) await look(wait, snapshot)
      } finally {
        checking = false
      }
    },
  }
}
