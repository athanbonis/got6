import { randomUUID } from "node:crypto"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import { readOptional, writeAtomically } from "../core/folders.js"
import type { EngineSnapshot, PromptResult } from "../engine/engine.js"
import type { RunFresh } from "../engine/freshGuard.js"
import type { NewMessage } from "../messages/store.js"

// Every prompt on its way to an agent, saved before the engine gets it and marked typed just before the engine writes it.
// What is left at start was cut off by a stop: not typed surely never arrived and goes again; typed may have arrived, so
// it is only flagged. Agent-neutral.

export interface OutboxEntry {
  id: string
  paneId: string
  name: string
  // The text exactly as the engine gets it, and pictures that go apart from it.
  text: string
  images?: string[]
  // What the store keeps once it went (without pickup, which only the engine's answer gives).
  message: NewMessage
  typed: boolean
  at: string
}

export interface Outbox {
  // Entries the last run left, as read at open; this run's own never show here.
  left(): OutboxEntry[]
  put(entry: Omit<OutboxEntry, "id" | "typed">): Promise<string>
  typed(id: string): Promise<void>
  // Gone from the file: it went, was refused, or was dealt with at start.
  done(id: string): Promise<void>
}

const FILE = "outbox.json"

function isEntry(value: unknown): value is OutboxEntry {
  return isRecord(value) && typeof value.id === "string" && typeof value.paneId === "string" && typeof value.name === "string" && typeof value.text === "string" && typeof value.typed === "boolean" && typeof value.at === "string" && isRecord(value.message) && (value.images === undefined || (Array.isArray(value.images) && value.images.every((file) => typeof file === "string")))
}

export function parseOutbox(raw: string | null): OutboxEntry[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? "[]")
    return Array.isArray(parsed) ? parsed.filter(isEntry) : []
  } catch {
    return []
  }
}

export function createOutbox(persist: (text: string) => Promise<void>, initial: OutboxEntry[] = []): Outbox {
  const left = [...initial]
  let entries = [...initial]
  let queue: Promise<unknown> = Promise.resolve()
  // Saved before it counts, one change at a time, so a mark is on disk before the text goes.
  const change = (next: (current: OutboxEntry[]) => OutboxEntry[]): Promise<void> => {
    const run = async (): Promise<void> => {
      const list = next(entries)
      if (list === entries) return
      await persist(JSON.stringify(list))
      entries = list
    }
    const done = queue.then(run)
    queue = done.catch(() => undefined)
    return done
  }
  return {
    left: () => left.filter((entry) => entries.some((still) => still.id === entry.id)),
    put: async (entry) => {
      const id = randomUUID()
      await change((current) => [...current, { ...entry, id, typed: false }])
      return id
    },
    typed: (id) => change((current) => (current.some((entry) => entry.id === id && !entry.typed) ? current.map((entry) => (entry.id === id ? { ...entry, typed: true } : entry)) : current)),
    done: (id) => change((current) => (current.some((entry) => entry.id === id) ? current.filter((entry) => entry.id !== id) : current)),
  }
}

export async function openOutbox(dir: string): Promise<Outbox> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, FILE)
  return createOutbox((text) => writeAtomically(file, text, { mode: 0o600 }), parseOutbox(await readOptional(file)))
}

// The short line that names a message in a note: its start, on one line.
export function messageGist(text: string, max = 60): string {
  const line = text.replace(/\s+/g, " ").trim()
  return line.length <= max ? line : `${line.slice(0, max - 1)}…`
}

export function unsureText(entry: Pick<OutboxEntry, "name" | "text">): string {
  return `A message to @${entry.name} may or may not have arrived when Got6 stopped, so it was not sent again: "${messageGist(entry.text)}". Check with @${entry.name}.`
}

// An entry whose agent is not seen this long after start is dropped: it ended while Got6 was down.
export const OUTBOX_GONE_MS = 5 * 60_000

type SnapshotAgent = EngineSnapshot["agents"][number]

export interface SettleDeps {
  outbox: Outbox
  run: RunFresh
  takesMessage: (agent: SnapshotAgent) => boolean
  prompt: (paneId: string, text: string, images: readonly string[] | undefined, beforeSend: () => Promise<void>) => Promise<PromptResult>
  // Kept in the chat as it would have been after a normal send.
  keep: (message: NewMessage) => Promise<void>
  // Told to the lead and the owner.
  flag: (text: string) => void
  log: (line: string) => void
  startedAt: number
  now: () => number
}

// What the last run left: one typed may have arrived, so it is kept in the chat and flagged, never sent again. One not
// typed surely never arrived and goes now, on a fresh snapshot under the shared guard, to the same agent, once.
export async function settleOutbox(deps: SettleDeps): Promise<void> {
  const { outbox } = deps
  for (const entry of outbox.left().filter((one) => one.typed)) {
    await deps.keep(entry.message).catch(() => undefined)
    deps.flag(unsureText(entry))
    await outbox.done(entry.id)
  }
  if (outbox.left().length === 0) return
  await deps.run(async (fresh) => {
    for (const entry of outbox.left()) {
      const agent = fresh.agents.find((candidate) => candidate.paneId === entry.paneId)
      const gone = agent === undefined ? deps.now() - deps.startedAt >= OUTBOX_GONE_MS : agent.name !== entry.name
      if (gone) {
        deps.log(`A message to ${entry.name} was not sent: the agent is gone.`)
        await outbox.done(entry.id)
        continue
      }
      if (agent === undefined || !deps.takesMessage(agent)) continue
      let typed = false
      const result = await deps.prompt(entry.paneId, entry.text, entry.images, async () => {
        await outbox.typed(entry.id)
        typed = true
      })
      // Refused before typing: it waits for a later poll.
      if (!result.ok && result.error === "agent_blocked") continue
      if (result.ok) await deps.keep({ ...entry.message, queued: false } as NewMessage).catch(() => undefined)
      else if (typed) {
        await deps.keep(entry.message).catch(() => undefined)
        deps.flag(unsureText(entry))
      } else deps.log(`A message to ${entry.name} was not sent: ${result.detail}`)
      await outbox.done(entry.id)
    }
  })
}
