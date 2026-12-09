import type { Got6Tag } from "../shared/got6Notes.js"
import { leadQuestionsText } from "../shared/leadDesk.js"
import type { Message } from "../shared/types.js"
import { wakesLeadReply } from "../shared/wakeDecision.js"
import type { EngineSnapshot } from "./engine.js"
import type { RunFresh } from "./freshGuard.js"
import type { SendOutcome } from "./sendPath.js"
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

export function nudgeText(names: readonly string[], notices: readonly string[] = [], questions: readonly string[] = []): string {
  const lines: string[] = []
  if (questions.length > 0) lines.push(leadQuestionsText(questions))
  if (names.length > 0) lines.push(`${names.join(", ")} replied; read_reply to see it.`)
  lines.push(...notices)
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
}

const MAX_SEEN = 1000

export function parseWakeState(raw: unknown): WakeState | null {
  if (typeof raw !== "object" || raw === null) return null
  const value = raw as Record<string, unknown>
  const strings = (one: unknown): string[] => (Array.isArray(one) ? one.filter((item): item is string => typeof item === "string") : [])
  if (typeof value.since !== "string") return null
  const sent = Array.isArray(value.sent) ? value.sent.filter((item): item is number => typeof item === "number") : []
  return { since: value.since, seen: strings(value.seen), names: strings(value.names), notices: strings(value.notices), sent, ...(Array.isArray(value.noted) ? { noted: strings(value.noted) } : {}) }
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
  let started = false
  let checking = false

  const save = (): void => {
    const kept = [...seen].slice(-MAX_SEEN)
    deps.state?.save({ since, seen: kept, names: [...names], notices: [...notices], sent: [...sent], noted: [...noted].slice(-MAX_SEEN) })
  }

  const take = (): void => {
    const before = seen.size
    const desk = deps.lead()
    for (const { reply, answersLead } of leadReplies(deps.messages(), since, tasked, deps.answered?.() ?? [])) {
      if (seen.has(reply.id)) continue
      seen.add(reply.id)
      // Paused, the reply is not held for later; the lead's own replies never count. See wakesLeadReply for which wake it.
      if (!desk.paused && reply.paneId !== desk.paneId && wakesLeadReply(reply, answersLead) && !names.includes(reply.agentName)) names.push(reply.agentName)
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
      const text = nudgeText(names.slice(0, nameCount), notices.slice(0, noticeCount), questions.map((question) => question.line))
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
