import type { Got6Tag } from "../../shared/got6Notes.js"
import { digestText } from "../../shared/digest.js"
import { leadQuestionsText } from "../../shared/leadDesk.js"
import { QUIET_MARKER } from "../../shared/quietReply.js"
import type { Message } from "../../shared/types.js"
import { wakesLeadReply } from "../../shared/wakeDecision.js"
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
  since: string
  seen: string[]
  names: string[]
  notices: string[]
  sent: number[]
  // Task message ids already noted after a restart, so a second restart doesn't repeat the note.
  noted?: string[]
  // The latest waking reply of each held name, by message id, for the inline excerpt.
  replies?: Record<string, string>
}

const MAX_SEEN = 1000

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
  return { since: value.since, seen: strings(value.seen), names: strings(value.names), notices: strings(value.notices), sent, ...(Array.isArray(value.noted) ? { noted: strings(value.noted) } : {}), ...(Object.keys(replies).length > 0 ? { replies } : {}) }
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
  const since = loaded?.since ?? new Date(deps.now()).toISOString()
  const seen = new Set<string>(loaded?.seen ?? [])
  const noted = new Set<string>(loaded?.noted ?? [])
  const latest = new Map<string, string>(Object.entries(loaded?.replies ?? {}))
  let started = false
  let checking = false

  const save = (): void => {
    const kept = [...seen].slice(-MAX_SEEN)
    deps.state?.save({ since, seen: kept, names: [...names], notices: [...notices], sent: [...sent], noted: [...noted].slice(-MAX_SEEN), replies: Object.fromEntries(latest) })
  }

  const take = (): void => {
    const before = seen.size
    const desk = deps.lead()
    for (const { reply, answersLead } of leadReplies(deps.messages(), since, tasked, deps.answered?.() ?? [])) {
      if (seen.has(reply.id)) continue
      seen.add(reply.id)
      // Paused, the reply is not held for later; the lead's own replies never count. See wakesLeadReply for which wake it.
      if (desk.paused || reply.paneId === desk.paneId || !wakesLeadReply(reply, answersLead)) continue
      if (!names.includes(reply.agentName)) names.push(reply.agentName)
      latest.set(reply.agentName, reply.id)
    }
    if (seen.size !== before) save()
  }

  // Once after start: a note for each agent whose last lead/owner task has no final reply. The task is never resent.
  const noteUnfinished = (snapshot: EngineSnapshot): void => {
    const desk = deps.lead()
    if (desk.paused || desk.paneId === null) return
    const agents = snapshot.agents.filter((agent) => agent.paneId !== desk.paneId && agent.workspaceId !== desk.workspaceId)
    const names = new Map(agents.map((agent) => [agent.paneId, agent.name]))
    for (const task of unfinishedTasks(deps.messages(), new Set(names.keys()))) {
      if (noted.has(task.id)) continue
      noted.add(task.id)
      notices.push(restartNoteText(names.get(task.paneId) ?? task.paneId, task))
    }
    if (notices.length > MAX_NOTICES) notices.splice(0, notices.length - MAX_NOTICES)
    save()
  }

  const leadIn = (snapshot: EngineSnapshot): SnapshotAgent | undefined => {
    const desk = deps.lead()
    if (desk.paused || desk.paneId === null) return undefined
    return snapshot.agents.find((agent) => agent.paneId === desk.paneId && agent.workspaceId === desk.workspaceId)
  }

  const nudge = async (): Promise<void> => {
    await deps.run(async (fresh) => {
      const lead = leadIn(fresh)
      if (!lead || !deps.isIdle(lead)) return
      const nameCount = names.length
      const noticeCount = notices.length
      const questions = (deps.questions?.waiting() ?? []).slice(0, QUESTIONS_PER_NOTE)
      if (nameCount === 0 && noticeCount === 0 && questions.length === 0) return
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
      const text = nudgeText(repliers, notices.slice(0, noticeCount), questions.map((question) => question.line))
      const heldNames = names.splice(0, nameCount)
      const heldNotices = notices.splice(0, noticeCount)
      // Taken off and saved before typing, so a crash mid-send never types them twice.
      save()
      // Thrown or a 502: it may have reached the lead, so it is never typed again; any other failure surely didn't.
      const sending = await deps.send(lead, text, { kind })
      if (!sending.ok && sending.status !== 502) {
        if (ids.length > 0) await deps.questions?.mark(ids, null)
        names.unshift(...heldNames)
        notices.unshift(...heldNotices)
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
        take()
        if (!started) {
          started = true
          noteUnfinished(snapshot)
        }
        if (deps.lead().paused) {
          if (names.length > 0 || notices.length > 0) {
            names.length = 0
            notices.length = 0
            save()
          }
          return
        }
        if (names.length === 0 && notices.length === 0 && (deps.questions?.waiting().length ?? 0) === 0) return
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
