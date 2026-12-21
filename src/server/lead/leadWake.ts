import type { Got6Tag } from "../../shared/got6Notes.js"
import { digestText } from "../../shared/digest.js"
import { leadQuestionsText } from "../../shared/leadDesk.js"
import { isQuietReply, QUIET_MARKER } from "../../shared/quietReply.js"
import type { Message } from "../../shared/types.js"
import { holdsReply, wakesLeadReply } from "../../shared/wakeDecision.js"
import { takesMessage } from "../../shared/agentIdle.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { RunFresh } from "../engine/freshGuard.js"
import type { SendOutcome } from "../engine/sendPath.js"
import { restartNoteText, unfinishedTasks } from "./unfinishedTasks.js"

// Lead desk: wakes the lead with one short nudge when an agent it tasked replies or an agent asks it a question.
// Busy, the nudges wait and go as one.
// Typed into the lead on a fresh snapshot under the shared guard, once. Agent-neutral.

type SnapshotAgent = EngineSnapshot["agents"][number]
type Reply = Extract<Message, { kind: "reply" }>

// At most one nudge a minute and 20 an hour, so two agents can't loop the lead.
export const NUDGE_GAP_MS = 60_000
export const NUDGES_PER_HOUR = 20
const HOUR_MS = 60 * 60_000
const MAX_NOTICES = 10

// A held "still running" reply wakes the lead once its agent sat idle, with no background work, this long.
export const HELD_STALL_MS = 10 * 60_000

// The line a held reply adds to the next nudge: its first line, cut short.
export function heldLine(name: string, text: string): string {
  const first = text.trim().split("\n")[0]?.trim() ?? ""
  const shown = first.length > 120 ? `${first.slice(0, 119)}…` : first
  return `${name}, still running: ${shown}`
}

// Agents' questions with no options in one note, at most this many; the rest go in the next.
export const QUESTIONS_PER_NOTE = 5

// Each reply goes inline in the nudge, so the lead needs no read_reply round for it: its digest block, else its text cut to this.
export const EXCERPT_CHARS = 500
// At most this many replies inline in one nudge; the rest are only named.
export const INLINE_REPLIES = 5

// What the nudge shows of a reply: the digest block when it ends with one, else the text, cut at EXCERPT_CHARS.
export function replyExcerpt(text: string): string {
  const digest = digestText(text)
  if (digest !== null) return digest
  const plain = text.trim()
  return plain.length <= EXCERPT_CHARS ? plain : `${plain.slice(0, EXCERPT_CHARS).trimEnd()} [cut]`
}

// Who replied, and what the nudge shows of the reply; a bare name or a null excerpt (reply not at hand) is only named.
export type Replier = string | { name: string; excerpt: string | null }

// The last line of every nudge: the turn it starts says nothing to the owner unless it must.
export const QUIET_LINE = `Tell the owner only what needs them or that their job is done; otherwise reply with just ${QUIET_MARKER}`

export function nudgeText(repliers: readonly Replier[], notices: readonly string[] = [], questions: readonly string[] = []): string {
  const lines: string[] = []
  if (questions.length > 0) lines.push(leadQuestionsText(questions))
  const all = repliers.map((one) => (typeof one === "string" ? { name: one, excerpt: null } : one))
  const inline = all.filter((one) => one.excerpt !== null).slice(0, INLINE_REPLIES)
  const named = all.filter((one) => !inline.includes(one)).map((one) => one.name)
  for (const one of inline) lines.push(`${one.name} replied:\n${one.excerpt}`)
  if (named.length > 0) lines.push(`${named.join(", ")} replied; read_reply to see it.`)
  if (inline.length > 0) lines.push("read_reply only if you need a full reply.")
  lines.push(...notices)
  lines.push(QUIET_LINE)
  return lines.join("\n")
}

// Replies newer than since from agents whose latest prompt is the lead's: interim ones too (a helper may run for long),
// and every reply until the owner prompts the agent. Read from the store, so a restart keeps who the lead messaged.
// tasked adds sends that may have arrived but were not stored. The agent's own commands don't count.
// answered: when each answer to an agent's Decision card was delivered; the agent's first reply after it counts too, once.
export function repliesForLead(messages: readonly Message[], since: string, tasked: ReadonlyMap<string, string> = new Map(), answered: readonly { paneId: string; at: string }[] = []): Reply[] {
  return leadReplies(messages, since, tasked, answered).map((one) => one.reply)
}

// The same, each with whether it answers the lead's task (not just the first reply after a Decision answer).
export function leadReplies(messages: readonly Message[], since: string, tasked: ReadonlyMap<string, string> = new Map(), answered: readonly { paneId: string; at: string }[] = []): { reply: Reply; answersLead: boolean }[] {
  const firstAfterAnswer = new Set<string>()
  for (const { paneId, at } of answered) {
    const first = messages.find((message) => message.kind === "reply" && message.paneId === paneId && message.at > at)
    if (first) firstAfterAnswer.add(first.id)
  }
  const lastPrompt = new Map<string, { at: string; lead: boolean }>()
  const found: { reply: Reply; answersLead: boolean }[] = []
  for (const message of messages) {
    if (message.kind === "prompt" && message.command !== true && message.system !== true && message.watchdog !== true) lastPrompt.set(message.paneId, { at: message.at, lead: message.lead !== undefined })
    if (message.kind !== "reply" || message.at <= since) continue
    const prompt = lastPrompt.get(message.paneId)
    const sent = tasked.get(message.paneId)
    const unstored = sent !== undefined && sent < message.at && (prompt === undefined || sent > prompt.at)
    const answersLead = unstored || prompt?.lead === true
    if (answersLead || firstAfterAnswer.has(message.id)) found.push({ reply: message, answersLead })
  }
  return found
}

// Whether a nudge may go now: a minute since the last, and fewer than the hourly cap. The cap stops agents looping the
// lead on their own; nudges before ownerAt (the owner's last message to the lead) don't count, as the owner is there.
export function nudgeAllowed(sent: readonly number[], now: number, ownerAt = -Infinity): boolean {
  const last = sent.at(-1)
  if (last !== undefined && now - last < NUDGE_GAP_MS) return false
  return sent.filter((at) => now - at < HOUR_MS && at >= ownerAt).length < NUDGES_PER_HOUR
}

// When the owner last typed to the lead (not Got6's notes, the lead's own sends or commands); -Infinity if never.
export function ownerLastAt(messages: readonly Message[], leadPaneId: string | null): number {
  let at = -Infinity
  for (const message of messages) {
    if (message.kind !== "prompt" || message.paneId !== leadPaneId || message.source !== undefined || message.command === true || message.system === true || message.lead !== undefined) continue
    const time = Date.parse(message.at)
    if (time > at) at = time
  }
  return at
}

// What the wake keeps across a restart: the held names and notices, nudge times, and which replies were seen.
export interface WakeState {
  // WAKE_VERSION when saved by this code; left out by older Got6, whose since mark never moved.
  version?: number
  since: string
  seen: string[]
  names: string[]
  notices: string[]
  sent: number[]
  // Task message ids already noted after a restart, so a second restart doesn't repeat the note.
  noted?: string[]
  // Restart notes not typed yet: kept while the lead is paused and never trimmed, gone only once sent.
  restart?: string[]
  // The latest waking reply of each held name, by message id, for the inline excerpt.
  replies?: Record<string, string>
  // Marked "still running" replies held back, by agent name: the reply's id, and whether a nudge already named it.
  held?: Record<string, HeldReply>
}

export type HeldReply = { id: string; told: boolean }

const MAX_SEEN = 1000
// 2: the since mark moves on as Got6 runs. A state without it is from before, once.
export const WAKE_VERSION = 2
// Replies older than this before the last save are past the since mark: never looked at again, so seen only keeps newer
// ones and its cap can't drop a reply that would then come back on a restart. Wide enough for a reply stored late.
export const SEEN_WINDOW_MS = 60 * 60_000
// With nothing new, the mark still moves on this often.
const MARK_STEP_MS = 5 * 60_000

export function parseWakeState(raw: unknown): WakeState | null {
  if (typeof raw !== "object" || raw === null) return null
  const value = raw as Record<string, unknown>
  const strings = (one: unknown): string[] => (Array.isArray(one) ? one.filter((item): item is string => typeof item === "string") : [])
  if (typeof value.since !== "string") return null
  const sent = Array.isArray(value.sent) ? value.sent.filter((item): item is number => typeof item === "number") : []
  const replies: Record<string, string> = {}
  if (typeof value.replies === "object" && value.replies !== null && !Array.isArray(value.replies)) {
    for (const [name, id] of Object.entries(value.replies as Record<string, unknown>)) if (typeof id === "string") replies[name] = id
  }
  const held: Record<string, HeldReply> = {}
  if (typeof value.held === "object" && value.held !== null && !Array.isArray(value.held)) {
    for (const [name, one] of Object.entries(value.held as Record<string, unknown>)) {
      if (typeof one === "object" && one !== null && typeof (one as { id?: unknown }).id === "string") held[name] = { id: (one as { id: string }).id, told: (one as { told?: unknown }).told === true }
    }
  }
  return { ...(typeof value.version === "number" ? { version: value.version } : {}), since: value.since, seen: strings(value.seen), names: strings(value.names), notices: strings(value.notices), sent, ...(Array.isArray(value.noted) ? { noted: strings(value.noted) } : {}), ...(Array.isArray(value.restart) && strings(value.restart).length > 0 ? { restart: strings(value.restart) } : {}), ...(Object.keys(replies).length > 0 ? { replies } : {}), ...(Object.keys(held).length > 0 ? { held } : {}) }
}

export interface LeadWakeDeps {
  // Saved when the held state changes, so a restart keeps it; never throws.
  state?: { initial: WakeState | null; save: (state: WakeState) => void }
  run: RunFresh
  // The desk's lead now.
  lead: () => { paneId: string | null; workspaceId: string | null; paused: boolean }
  isIdle: (agent: SnapshotAgent) => boolean
  messages: () => readonly Message[]
  // The normal send path, as the owner's messages to the lead go; stored as Got6's note.
  send: (lead: SnapshotAgent, text: string, tag: Got6Tag) => Promise<SendOutcome>
  now: () => number
  // Answers delivered to the agents their Decision cards name, with the delivery time.
  answered?: () => readonly { paneId: string; at: string }[]
  // Agents' questions with no options, stored until typed: those waiting, oldest first, and the mark set before
  // typing (null takes it off after a send that surely failed). Kept while the lead is paused.
  questions?: {
    waiting: () => readonly { id: string; line: string }[]
    mark: (ids: readonly string[], at: string | null) => Promise<void>
  }
  // The agent still has helpers or background jobs running. None when left out.
  background?: (agent: SnapshotAgent) => boolean
  // Agents Got6 already tells to continue after a stop (restart/cutOff.ts), so the restart note leaves them out.
  cutOff?: () => ReadonlySet<string>
}

export interface LeadWake {
  // The lead sent this agent a task at this time; its next reply wakes the lead.
  tasked(paneId: string, at: string): void
  // A line for the next nudge, e.g. a queued message dropped.
  notice(text: string): void
  // Each poll: picks up replies and nudges an idle lead.
  check(snapshot: EngineSnapshot): Promise<void>
}

export function createLeadWake(deps: LeadWakeDeps): LeadWake {
  const tasked = new Map<string, string>()
  const loaded = deps.state?.initial ?? null
  const names: string[] = [...(loaded?.names ?? [])]
  const notices: string[] = [...(loaded?.notices ?? [])]
  const sent: number[] = [...(loaded?.sent ?? [])]
  // Replies from before start were seen, so a restart doesn't nudge for old ones; later ones by id. A time mark would
  // drop a reply stored late with an earlier time than one already seen.
  // Kept from the last run, replies stored while Got6 was down still count.
  // Moves on as Got6 runs (SEEN_WINDOW_MS behind), so seen stays small.
  let since = loaded?.since ?? new Date(deps.now()).toISOString()
  // Once, for a state saved before the mark moved on: its seen list was cut, so replies past an hour ago are taken as
  // seen. A versioned state keeps its mark, so replies stored while Got6 was down still count after any downtime.
  if (loaded !== null && (loaded.version ?? 1) < WAKE_VERSION) {
    const mark = new Date(deps.now() - SEEN_WINDOW_MS).toISOString()
    if (mark > since) since = mark
  }
  // Each seen reply's time, once looked at in this run; ids kept from the last run have none until then.
  const seen = new Map<string, string | null>((loaded?.seen ?? []).map((id) => [id, null]))
  const noted = new Set<string>(loaded?.noted ?? [])
  const restartNotes: string[] = [...(loaded?.restart ?? [])]
  const latest = new Map<string, string>(Object.entries(loaded?.replies ?? {}))
  const held = new Map<string, HeldReply>(Object.entries(loaded?.held ?? {}))
  // When each held reply's agent was first seen idle with no background work; not saved, so a restart waits again.
  const stillSince = new Map<string, number>()
  let started = false
  let checking = false

  const save = (): void => {
    const mark = new Date(deps.now() - SEEN_WINDOW_MS).toISOString()
    if (mark > since) {
      since = mark
      // At or before the mark, a reply is never looked at again; an id kept from the last run but not found past the
      // old mark is gone too.
      for (const [id, at] of seen) if (at === null || at <= since) seen.delete(id)
    }
    const kept = [...seen.keys()].slice(-MAX_SEEN)
    deps.state?.save({ version: WAKE_VERSION, since, seen: kept, names: [...names], notices: [...notices], sent: [...sent], noted: [...noted].slice(-MAX_SEEN), ...(restartNotes.length > 0 ? { restart: [...restartNotes] } : {}), replies: Object.fromEntries(latest), ...(held.size > 0 ? { held: Object.fromEntries(held) } : {}) })
  }

  const take = (snapshot: EngineSnapshot): void => {
    const before = seen.size
    const desk = deps.lead()
    const live = new Set(snapshot.agents.map((agent) => agent.paneId))
    for (const { reply, answersLead } of leadReplies(deps.messages(), since, tasked, deps.answered?.() ?? [])) {
      if (seen.has(reply.id)) {
        seen.set(reply.id, reply.at)
        continue
      }
      // An ended agent's reply never wakes the lead. Not marked seen: an agent not in this snapshot yet still counts later.
      if (!live.has(reply.paneId)) continue
      seen.set(reply.id, reply.at)
      // Paused, the reply is not held for later; the lead's own replies never count. See wakesLeadReply for which wake it.
      // A quiet reply (nothing open, nothing new) never wakes it. A reply that doesn't wake leaves a held one's stall
      // watch on, told or not; the wait starts again from it.
      if (desk.paused || reply.paneId === desk.paneId || isQuietReply(reply) || !wakesLeadReply(reply, answersLead)) {
        if (held.has(reply.agentName)) stillSince.delete(reply.agentName)
        continue
      }
      // A waking reply drops a held one, so a nudge never shows "still running" next to the finished reply.
      if (held.delete(reply.agentName)) stillSince.delete(reply.agentName)
      // Marked "still running" and nothing waits on the owner: kept for the next nudge, its stall watch starts again.
      const blocked = snapshot.agents.find((agent) => agent.paneId === reply.paneId)?.status === "blocked"
      if (holdsReply(reply.text) && !blocked) {
        held.set(reply.agentName, { id: reply.id, told: false })
        stillSince.delete(reply.agentName)
        continue
      }
      if (!names.includes(reply.agentName)) names.push(reply.agentName)
      latest.set(reply.agentName, reply.id)
    }
    // Saved when something was seen, or when the since mark is due to move on (it moves on in save).
    const due = new Date(deps.now() - SEEN_WINDOW_MS - MARK_STEP_MS).toISOString() > since
    if (seen.size !== before || due) save()
  }

  // A held reply whose agent sat idle, with no background work, for HELD_STALL_MS wakes the lead as any reply does, so a
  // stalled agent is never hidden. One whose agent ended is dropped: an ended agent's reply is never delivered.
  const watchHeld = (snapshot: EngineSnapshot): void => {
    if (held.size === 0) return
    const byId = new Map(deps.messages().map((message) => [message.id, message]))
    const now = deps.now()
    let changed = false
    for (const [name, one] of [...held]) {
      const reply = byId.get(one.id)
      const agent = reply === undefined ? undefined : snapshot.agents.find((candidate) => candidate.paneId === reply.paneId)
      if (agent === undefined) {
        held.delete(name)
        stillSince.delete(name)
        changed = true
        continue
      }
      const still = takesMessage(agent) && deps.background?.(agent) !== true
      if (!still) {
        stillSince.delete(name)
        continue
      }
      const from = stillSince.get(name) ?? now
      stillSince.set(name, from)
      if (now - from < HELD_STALL_MS) continue
      held.delete(name)
      stillSince.delete(name)
      if (!names.includes(name)) names.push(name)
      latest.set(name, one.id)
      changed = true
    }
    if (changed) save()
  }

  // Once after start: a note for each agent whose last lead/owner task has no final reply. The task is never resent.
  // Made while the lead is paused too; it waits for the resume.
  const noteUnfinished = (snapshot: EngineSnapshot): void => {
    const desk = deps.lead()
    if (desk.paneId === null) return
    const agents = snapshot.agents.filter((agent) => agent.paneId !== desk.paneId && agent.workspaceId !== desk.workspaceId)
    const told = deps.cutOff?.() ?? new Set<string>()
    const names = new Map(agents.map((agent) => [agent.paneId, agent.name]))
    for (const task of unfinishedTasks(deps.messages(), new Set(names.keys()))) {
      if (noted.has(task.id)) continue
      noted.add(task.id)
      if (!told.has(task.paneId)) restartNotes.push(restartNoteText(names.get(task.paneId) ?? task.paneId, task))
    }
    save()
  }

  const leadIn = (snapshot: EngineSnapshot): SnapshotAgent | undefined => {
    const desk = deps.lead()
    if (desk.paused || desk.paneId === null) return undefined
    return snapshot.agents.find((agent) => agent.paneId === desk.paneId && agent.workspaceId === desk.workspaceId)
  }

  // Names whose reply's agent ended are dropped, so a restart never replays them.
  const dropEnded = (snapshot: EngineSnapshot): void => {
    const live = new Set(snapshot.agents.map((agent) => agent.paneId))
    const byId = new Map(deps.messages().map((message) => [message.id, message]))
    const ended = names.filter((name) => {
      const id = latest.get(name)
      const found = id === undefined ? undefined : byId.get(id)
      return found !== undefined && !live.has(found.paneId)
    })
    if (ended.length === 0) return
    for (const name of ended) {
      names.splice(names.indexOf(name), 1)
      latest.delete(name)
    }
    save()
  }

  const nudge = async (): Promise<void> => {
    await deps.run(async (fresh) => {
      const lead = leadIn(fresh)
      if (!lead || !deps.isIdle(lead)) return
      dropEnded(fresh)
      const nameCount = names.length
      const noticeCount = notices.length
      const restartCount = restartNotes.length
      const questions = (deps.questions?.waiting() ?? []).slice(0, QUESTIONS_PER_NOTE)
      if (nameCount === 0 && noticeCount === 0 && restartCount === 0 && questions.length === 0) return
      const ids = questions.map((question) => question.id)
      // Marked before typing, so a question is never typed twice.
      if (ids.length > 0) await deps.questions?.mark(ids, new Date(deps.now()).toISOString())
      const kind = ids.length > 0 ? "question" : nameCount > 0 ? "wake" : "notice"
      const byId = new Map(deps.messages().map((message) => [message.id, message]))
      const repliers = names.slice(0, nameCount).map((name): Replier => {
        const id = latest.get(name)
        const found = id === undefined ? undefined : byId.get(id)
        return { name, excerpt: found?.kind === "reply" ? replyExcerpt(found.text) : null }
      })
      // Held replies not named yet: one line each; the stall watch goes on.
      const untold = [...held].filter(([, one]) => !one.told)
      const heldLines = untold.flatMap(([name, one]) => {
        const found = byId.get(one.id)
        return found?.kind === "reply" ? [heldLine(name, found.text)] : []
      })
      const text = nudgeText(repliers, [...heldLines, ...restartNotes.slice(0, restartCount), ...notices.slice(0, noticeCount)], questions.map((question) => question.line))
      const heldNames = names.splice(0, nameCount)
      const heldNotices = notices.splice(0, noticeCount)
      const heldRestart = restartNotes.splice(0, restartCount)
      for (const [, one] of untold) one.told = true
      // Taken off and saved before typing, so a crash mid-send never types them twice.
      save()
      // Thrown or a 502: it may have reached the lead, so it is never typed again; any other failure surely didn't.
      const sending = await deps.send(lead, text, { kind })
      if (!sending.ok && sending.status !== 502) {
        if (ids.length > 0) await deps.questions?.mark(ids, null)
        names.unshift(...heldNames)
        notices.unshift(...heldNotices)
        restartNotes.unshift(...heldRestart)
        for (const [, one] of untold) one.told = false
        save()
        return
      }
      sent.push(deps.now())
      for (const name of heldNames) if (!names.includes(name)) latest.delete(name)
      save()
    })
  }

  return {
    tasked: (paneId, at) => {
      tasked.set(paneId, at)
    },
    notice: (text) => {
      if (deps.lead().paused) return
      notices.push(text)
      if (notices.length > MAX_NOTICES) notices.splice(0, notices.length - MAX_NOTICES)
      save()
    },
    check: async (snapshot) => {
      if (checking) return
      checking = true
      try {
        take(snapshot)
        if (!started) {
          started = true
          noteUnfinished(snapshot)
        }
        if (deps.lead().paused) {
          if (names.length > 0 || notices.length > 0 || held.size > 0) {
            names.length = 0
            notices.length = 0
            held.clear()
            save()
          }
          return
        }
        watchHeld(snapshot)
        dropEnded(snapshot)
        if (names.length === 0 && notices.length === 0 && restartNotes.length === 0 && (deps.questions?.waiting().length ?? 0) === 0) return
        const now = deps.now()
        while (sent[0] !== undefined && now - sent[0] >= HOUR_MS) sent.shift()
        if (!nudgeAllowed(sent, now, ownerLastAt(deps.messages(), deps.lead().paneId))) return
        // Busy or not running: the nudge waits for the next idle poll.
        const lead = leadIn(snapshot)
        if (!lead || !deps.isIdle(lead)) return
        await nudge()
      } finally {
        checking = false
      }
    },
  }
}
