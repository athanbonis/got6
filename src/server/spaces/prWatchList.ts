import { mkdir } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import { linkInfo } from "../../shared/linkKinds.js"
import { readOptional, writeAtomically } from "../core/folders.js"
import { canonicalPrUrl } from "../prs/prStatus.js"

// The PRs the PR watch looks at for an agent without them being in the space's Links: the ones a lead task names and
// the one an agent's branch has. pr-watch.json in the data folder, per space. Agent-neutral.

export const PR_WATCH_FILE = "pr-watch.json"
const PR_WATCH_VERSION = 1
export const MAX_WATCHED = 10
const MAX_FIELD = 200

export interface WatchEntry {
  url: string
  key: string
  paneId: string
  agentName: string
  // ISO time it was added or last moved.
  at: string
  // ISO time Got6 first saw it merged or closed.
  doneAt?: string
}

// At most `max`: merged or closed ones drop first (the oldest done first), then the oldest open ones. Order kept.
export function capWatchEntries(entries: readonly WatchEntry[], max = MAX_WATCHED): WatchEntry[] {
  if (entries.length <= max) return [...entries]
  const drop = new Set<WatchEntry>()
  const byAge = (a: string, b: string): number => Date.parse(a) - Date.parse(b)
  const done = entries.filter((entry) => entry.doneAt !== undefined).sort((a, b) => byAge(a.doneAt ?? "", b.doneAt ?? ""))
  const open = entries.filter((entry) => entry.doneAt === undefined).sort((a, b) => byAge(a.at, b.at))
  for (const entry of [...done, ...open]) {
    if (entries.length - drop.size <= max) break
    drop.add(entry)
  }
  return entries.filter((entry) => !drop.has(entry))
}

const text = (value: unknown): string | null => (typeof value === "string" && value.length <= MAX_FIELD ? value : null)
const isoTime = (value: unknown): string | null => {
  const at = text(value)
  return at !== null && Number.isFinite(Date.parse(at)) ? at : null
}

function toEntry(value: unknown): WatchEntry | null {
  if (!isRecord(value)) return null
  const raw = text(value.url)
  const url = raw === null ? null : canonicalPrUrl(raw)
  const info = url === null ? null : linkInfo(url)
  const paneId = text(value.paneId)
  const agentName = text(value.agentName)
  const at = isoTime(value.at)
  if (url === null || info === null || info.kind !== "pr" || info.key === null || paneId === null || agentName === null || at === null) return null
  const doneAt = isoTime(value.doneAt)
  return { url, key: info.key, paneId, agentName, at, ...(doneAt === null ? {} : { doneAt }) }
}

export function parseWatchFile(raw: string | null): Map<string, WatchEntry[]> {
  const found = new Map<string, WatchEntry[]>()
  try {
    const parsed: unknown = JSON.parse(raw ?? "")
    if (!isRecord(parsed) || parsed.version !== PR_WATCH_VERSION || !isRecord(parsed.spaces)) return found
    for (const [id, list] of Object.entries(parsed.spaces)) {
      if (!Array.isArray(list)) continue
      const entries: WatchEntry[] = []
      for (const item of list) {
        const entry = toEntry(item)
        if (entry !== null && !entries.some((one) => one.key === entry.key)) entries.push(entry)
      }
      if (entries.length > 0) found.set(id, capWatchEntries(entries))
    }
  } catch {
    // Broken file: starts empty.
  }
  return found
}

export interface PrWatchList {
  of(spaceId: string): readonly WatchEntry[]
  // Adds the PRs not there yet; one already there moves to `agent` when `move` says so. Returns the keys newly added.
  claim(spaceId: string, prs: readonly { url: string; key: string }[], agent: { paneId: string; name: string }, at: string, move: (entry: WatchEntry) => boolean): string[]
  // Notes merged or closed PRs (done) and reopened ones (open).
  mark(spaceId: string, states: ReadonlyMap<string, "open" | "done">, at: string): void
  forget(spaceId: string): void
}

// In memory; saved after each change when `save` is given.
export function createPrWatchList(initial: ReadonlyMap<string, readonly WatchEntry[]> = new Map(), save?: (all: ReadonlyMap<string, readonly WatchEntry[]>) => void): PrWatchList {
  const spaces = new Map<string, WatchEntry[]>([...initial].map(([id, list]) => [id, [...list]]))
  const set = (id: string, list: WatchEntry[]): void => {
    if (list.length === 0) spaces.delete(id)
    else spaces.set(id, list)
    save?.(spaces)
  }
  return {
    of: (spaceId) => spaces.get(spaceId) ?? [],
    claim(spaceId, prs, agent, at, move) {
      const list = [...(spaces.get(spaceId) ?? [])]
      const added: string[] = []
      let changed = false
      for (const pr of prs) {
        const at0 = list.findIndex((entry) => entry.key === pr.key)
        const existing = list[at0]
        if (existing === undefined) {
          list.push({ url: pr.url, key: pr.key, paneId: agent.paneId, agentName: agent.name, at })
          added.push(pr.key)
          changed = true
        } else if (existing.paneId !== agent.paneId && move(existing)) {
          list[at0] = { ...existing, paneId: agent.paneId, agentName: agent.name, at }
          changed = true
        }
      }
      if (changed) set(spaceId, capWatchEntries(list))
      return added
    },
    mark(spaceId, states, at) {
      const list = spaces.get(spaceId)
      if (list === undefined) return
      let changed = false
      const next = list.map((entry) => {
        const state = states.get(entry.key)
        if (state === "done" && entry.doneAt === undefined) {
          changed = true
          return { ...entry, doneAt: at }
        }
        if (state === "open" && entry.doneAt !== undefined) {
          changed = true
          const { doneAt: _done, ...rest } = entry
          return rest
        }
        return entry
      })
      if (changed) set(spaceId, next)
    },
    forget(spaceId) {
      if (spaces.delete(spaceId)) save?.(spaces)
    },
  }
}

export async function openPrWatchList(dir: string): Promise<PrWatchList> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, PR_WATCH_FILE)
  let queue: Promise<unknown> = Promise.resolve()
  // In order, one at a time; a failed write is dropped (the next change carries everything).
  return createPrWatchList(parseWatchFile(await readOptional(file)), (all) => {
    const body = JSON.stringify({ version: PR_WATCH_VERSION, spaces: Object.fromEntries(all) })
    queue = queue.then(() => writeAtomically(file, body)).catch(() => undefined)
  })
}
