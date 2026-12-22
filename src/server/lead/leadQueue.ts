import { isRecord } from "../../shared/guards.js"
import type { EngineSnapshot } from "../engine/engine.js"

// Lead desk: the lead's messages held for an agent that can't take them now, in order, each sent once.
// Saved in lead-queue.json, so a restart keeps them. Agent-neutral.

// Held at once per agent; more is refused.
export const MAX_QUEUED_PER_AGENT = 10

type SnapshotAgent = EngineSnapshot["agents"][number]

export interface QueuedTask {
  paneId: string
  workspaceId: string
  sessionId: string | null
  name: string
  space: string
  // The lead's text, without the "(lead)" mark.
  text: string
  at: string
  // The lead's pane when it was queued; another lead never sends it.
  leadPaneId: string
}

export interface LeadQueue {
  // Adds the task last; false when the agent already has the most held.
  put(task: QueuedTask): boolean
  // A send that surely did not arrive: first in line again.
  putBack(task: QueuedTask): void
  // The oldest held for the agent.
  get(paneId: string): QueuedTask | null
  // All held for the agent, oldest first.
  of(paneId: string): QueuedTask[]
  // One by its place (1 is the oldest), or all with null; what was taken off.
  remove(paneId: string, index: number | null): QueuedTask[]
  // Takes off exactly this task, before it is typed; false when it is not held any more.
  take(task: QueuedTask): boolean
  list(): QueuedTask[]
  // Resolves once the list as it is now is on disk.
  saved(): Promise<void>
}

export interface LeadQueueStore {
  initial: readonly QueuedTask[]
  save: (tasks: readonly QueuedTask[]) => Promise<void>
}

// Each bad entry is left out.
export function parseLeadQueue(value: unknown): QueuedTask[] {
  if (!isRecord(value) || !Array.isArray(value.tasks)) return []
  return value.tasks.flatMap((raw): QueuedTask[] => {
    if (!isRecord(raw)) return []
    const { paneId, workspaceId, sessionId, name, space, text, at, leadPaneId } = raw
    if (typeof paneId !== "string" || typeof workspaceId !== "string" || typeof name !== "string" || typeof space !== "string" || typeof text !== "string" || typeof at !== "string" || typeof leadPaneId !== "string") return []
    if (sessionId !== null && typeof sessionId !== "string") return []
    return [{ paneId, workspaceId, sessionId, name, space, text, at, leadPaneId }]
  })
}

// The lead's message waiting for the agent, shown in its chat until sent; only for the same session.
export function withLeadQueued<A extends { paneId: string; sessionId: string | null }>(agent: A, queued: { text: string; at: string; sessionId: string | null } | null): A & { leadQueued?: { text: string; at: string } } {
  return queued === null || queued.sessionId !== agent.sessionId ? agent : { ...agent, leadQueued: { text: queued.text, at: queued.at } }
}

export function createLeadQueue(store?: LeadQueueStore): LeadQueue {
  const tasks = new Map<string, QueuedTask[]>()
  for (const task of store?.initial ?? []) tasks.set(task.paneId, [...(tasks.get(task.paneId) ?? []), task])
  let writing: Promise<void> = Promise.resolve()
  const of = (paneId: string): QueuedTask[] => tasks.get(paneId) ?? []
  const set = (paneId: string, list: QueuedTask[]): void => {
    if (list.length === 0) tasks.delete(paneId)
    else tasks.set(paneId, list)
    if (store) writing = store.save([...tasks.values()].flat()).catch(() => undefined)
  }
  return {
    put: (task) => {
      const list = of(task.paneId)
      if (list.length >= MAX_QUEUED_PER_AGENT) return false
      set(task.paneId, [...list, task])
      return true
    },
    putBack: (task) => set(task.paneId, [task, ...of(task.paneId).filter((held) => held !== task)]),
    get: (paneId) => of(paneId)[0] ?? null,
    of: (paneId) => [...of(paneId)],
    remove: (paneId, index) => {
      const list = of(paneId)
      if (index === null) {
        set(paneId, [])
        return list
      }
      const gone = list[index - 1]
      if (gone === undefined) return []
      set(paneId, list.filter((held) => held !== gone))
      return [gone]
    },
    take: (task) => {
      const list = of(task.paneId)
      if (!list.includes(task)) return false
      set(task.paneId, list.filter((held) => held !== task))
      return true
    },
    list: () => [...tasks.values()].flat(),
    saved: () => writing,
  }
}

export type QueuedFate = { act: "send" } | { act: "wait" } | { act: "drop"; why: string }

// What to do with a queued task on a fresh snapshot: the same agent (a new session still gets it, in order), idle; else wait or drop.
export function queuedFate(task: QueuedTask, agent: SnapshotAgent | undefined, idle: boolean): QueuedFate {
  if (!agent) return { act: "drop", why: "it ended" }
  if (agent.workspaceId !== task.workspaceId || agent.name !== task.name) return { act: "drop", why: "it ended" }
  return idle ? { act: "send" } : { act: "wait" }
}

export function droppedText(name: string, why: string): string {
  return `Queued message to ${name} dropped: ${why}. Not sent.`
}

// place: its place in that agent's line, 1 the oldest (cancel_queued's index).
export function queuedLine(task: QueuedTask, place = 1): string {
  const first = task.text.split("\n")[0]?.trim() ?? ""
  const shown = first.length > 80 ? `${first.slice(0, 79)}…` : first
  return `- ${task.name} #${place} in ${task.space}, since ${task.at.slice(11, 16)}: "${shown}"`
}

// Every held message with its place in its agent's line.
export function queuedLines(tasks: readonly QueuedTask[]): string[] {
  const seen = new Map<string, number>()
  return tasks.map((task) => {
    const place = (seen.get(task.paneId) ?? 0) + 1
    seen.set(task.paneId, place)
    return queuedLine(task, place)
  })
}
