import type { PresenceView } from "../../shared/presence.js"

// Pages in use now, in memory only: one entry per page (its owner, a device id or "desk", and its tab id).
// Each says which device it is on, when it was last used, and the agent it types to, if any. The Talk owner is here too:
// Talk runs on one page at a time.

export const TYPING_MS = 6000
export const ACTIVE_MS = 120_000
const MAX_CLIENTS = 200

export interface PresenceClient {
  owner: string
  tab: string
  device: string
}

interface Entry extends PresenceClient {
  lastSeen: number
  typing: { paneId: string; until: number } | null
}

export type TalkClaim = { ok: true; n: number } | { ok: false; device: string }

export interface Presence {
  // A page made a call: it is in use now.
  touch(client: PresenceClient): void
  // The page types to this agent now, or stopped (null).
  typing(client: PresenceClient, paneId: string | null): void
  view(client: PresenceClient | null): PresenceView
  // Talk: start on this page unless another page in use holds it.
  claimTalk(client: PresenceClient): TalkClaim
  // Take Talk from whichever page holds it; its new n.
  takeTalk(client: PresenceClient): number
  // Ends Talk only when this page holds it.
  releaseTalk(client: PresenceClient): void
  // A removed device, or one lowered to Lead only: its pages go, and Talk with them.
  dropOwner(owner: string): void
  // Changes only when what pages show changes (typing, devices, Talk); never on a plain touch.
  key(): string
}

export const clientId = (client: Pick<PresenceClient, "owner" | "tab">): string => `${client.owner}:${client.tab}`

export function createPresence(now: () => number, changed: () => void = () => undefined): Presence {
  const clients = new Map<string, Entry>()
  let talk: { id: string; device: string; n: number } | null = null
  let moves = 0
  let lastKey = ""
  const active = (entry: Entry, at: number): boolean => at - entry.lastSeen < ACTIVE_MS
  const typingNow = (entry: Entry, at: number): string | null => (entry.typing !== null && entry.typing.until > at && active(entry, at) ? entry.typing.paneId : null)
  const talkHolder = (at: number): { id: string; device: string; n: number } | null => {
    if (talk === null) return null
    const entry = clients.get(talk.id)
    return entry !== undefined && active(entry, at) ? talk : null
  }
  const key = (): string => {
    const at = now()
    const rows = [...clients.entries()].filter(([, entry]) => active(entry, at))
    const devices = [...new Set(rows.map(([, entry]) => `${entry.owner}=${entry.device}`))].sort()
    const typing = rows.flatMap(([id, entry]) => {
      const pane = typingNow(entry, at)
      return pane === null ? [] : [`${id}>${pane}`]
    })
    return JSON.stringify([devices, typing.sort(), talkHolder(at)?.id ?? null])
  }
  const check = (): void => {
    const next = key()
    if (next === lastKey) return
    lastKey = next
    changed()
  }
  const entryOf = (client: PresenceClient): Entry => {
    const id = clientId(client)
    const found = clients.get(id)
    if (found !== undefined) {
      found.device = client.device
      found.lastSeen = now()
      return found
    }
    if (clients.size >= MAX_CLIENTS) {
      const at = now()
      for (const [old, entry] of clients) if (!active(entry, at)) clients.delete(old)
      if (clients.size >= MAX_CLIENTS) clients.delete(clients.keys().next().value as string)
    }
    const entry: Entry = { ...client, lastSeen: now(), typing: null }
    clients.set(id, entry)
    return entry
  }
  return {
    touch(client) {
      entryOf(client)
      check()
    },
    typing(client, paneId) {
      const entry = entryOf(client)
      entry.typing = paneId === null ? null : { paneId, until: now() + TYPING_MS }
      check()
      // Typing ends on its own: other pages hear of it once it has.
      if (paneId !== null) setTimeout(check, TYPING_MS + 20).unref?.()
    },
    view(client) {
      const at = now()
      const own = client === null ? null : clientId(client)
      const rows = [...clients.entries()].filter(([, entry]) => active(entry, at))
      const typing = rows.flatMap(([id, entry]) => {
        const pane = typingNow(entry, at)
        return pane === null || id === own ? [] : [{ paneId: pane, device: entry.device }]
      })
      const devices = [...new Map(rows.map(([, entry]) => [entry.owner, entry.device])).values()]
      const holder = talkHolder(at)
      return { typing, devices, talk: holder === null ? null : { device: holder.device, mine: holder.id === own, n: holder.n } }
    },
    claimTalk(client) {
      entryOf(client)
      const holder = talkHolder(now())
      if (holder !== null && holder.id !== clientId(client)) return { ok: false, device: holder.device }
      if (holder === null) talk = { id: clientId(client), device: client.device, n: ++moves }
      check()
      return { ok: true, n: talk?.n ?? moves }
    },
    takeTalk(client) {
      entryOf(client)
      const holder = talkHolder(now())
      if (holder === null || holder.id !== clientId(client)) talk = { id: clientId(client), device: client.device, n: ++moves }
      check()
      return talk?.n ?? moves
    },
    releaseTalk(client) {
      if (talk?.id === clientId(client)) talk = null
      check()
    },
    dropOwner(owner) {
      for (const [id, entry] of clients) if (entry.owner === owner) clients.delete(id)
      if (talk !== null && !clients.has(talk.id)) talk = null
      check()
    },
    key,
  }
}
