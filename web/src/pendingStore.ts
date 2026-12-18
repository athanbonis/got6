import { afterReload, beginPending, confirmPending, failPending, retryPending, type BeginInput, type PendingSend } from "./pendingSend.js"

// The sends not yet in the feed, shared by every channel box and outliving them. Kept in this tab's sessionStorage,
// so a reload finds them: the feed then decides which reached the server.
const STORAGE_KEY = "got6.pendingSends"
const MAX_ALIASES = 200

export type PendingEvent = { kind: "failed" | "retry"; entry: PendingSend }

function storage(): Storage | null {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

export function parsePending(raw: string | null): PendingSend[] {
  if (raw === null) return []
  try {
    const value: unknown = JSON.parse(raw)
    if (!Array.isArray(value)) return []
    return value.filter((item): item is PendingSend => typeof item === "object" && item !== null && typeof item.key === "string" && typeof item.draftKey === "string" && typeof item.paneId === "string" && typeof item.text === "string" && typeof item.typed === "string")
  } catch {
    return []
  }
}

export class PendingStore {
  private list: PendingSend[]
  private readonly aliases = new Map<string, string>()
  private readonly listeners = new Set<() => void>()
  private readonly events = new Map<string, Set<(event: PendingEvent) => void>>()
  private counter = 0

  constructor(private readonly disk: Storage | null = storage()) {
    this.list = afterReload(parsePending(disk?.getItem(STORAGE_KEY) ?? null))
  }

  snapshot = (): readonly PendingSend[] => this.list

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  // Server message id → key of the bubble it replaced; kept so the row keeps its React key after the match.
  aliasMap = (): ReadonlyMap<string, string> => this.aliases

  find(key: string): PendingSend | undefined {
    return this.list.find((entry) => entry.key === key)
  }

  // Listen to a box's failures and retries (it puts the text back, or takes it out again).
  on(draftKey: string, listener: (event: PendingEvent) => void): () => void {
    const set = this.events.get(draftKey) ?? new Set()
    set.add(listener)
    this.events.set(draftKey, set)
    return () => void set.delete(listener)
  }

  begin(input: Omit<BeginInput, "key">): string {
    const key = `${Date.now().toString(36)}-${(this.counter += 1).toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    this.set(beginPending(this.list, { ...input, key }))
    return key
  }

  // id: the server's message id; null when it kept the message to type later.
  confirm(key: string, id: string | null): void {
    this.set(confirmPending(this.list, key, id, Date.now()))
  }

  fail(key: string, error: string): void {
    const before = this.find(key)
    this.set(failPending(this.list, key, error))
    const after = this.find(key)
    if (before !== undefined && after !== undefined && after.status === "failed") this.emit({ kind: "failed", entry: after })
  }

  // The entry to send again, or null if it is not "Not sent" (so a double press sends nothing).
  retry(key: string): PendingSend | null {
    const next = retryPending(this.list, key)
    if (next.entry === null) return null
    this.set(next.list)
    this.emit({ kind: "retry", entry: next.entry })
    return next.entry
  }

  // Sends the feed has now: their message ids keep the bubbles' keys.
  settle(keys: readonly string[], aliases: ReadonlyMap<string, string>): void {
    if (keys.length === 0) return
    for (const [id, key] of aliases) this.aliases.set(id, key)
    while (this.aliases.size > MAX_ALIASES) this.aliases.delete(this.aliases.keys().next().value as string)
    this.set(this.list.filter((entry) => !keys.includes(entry.key)))
  }

  private emit(event: PendingEvent): void {
    this.events.get(event.entry.draftKey)?.forEach((listener) => listener(event))
  }

  private set(next: PendingSend[]): void {
    this.list = next
    try {
      this.disk?.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Storage full or blocked: the bubbles still work for this page.
    }
    this.listeners.forEach((listener) => listener())
  }
}

export const pendingStore = new PendingStore()
