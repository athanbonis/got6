import { afterReload, beginPending, confirmPending, dismissPending, editPending, expireRestored, failPending, RESTORED_GRACE_MS, retryPending, type BeginInput, type PendingSend } from "./pendingSend.js"

// The sends not yet in the feed, shared by every channel box and outliving them. Kept in this tab's sessionStorage,
// so a reload finds them: the feed then decides which reached the server.
const STORAGE_KEY = "got6.pendingSends"
const MAX_ALIASES = 200
// A cut request lands as the new page commits, and the old page stops at once; one still running after this stayed.
const STILL_HERE_MS = 3000

// The box puts the text of an edited "Not sent" bubble back.
export type PendingEvent = { kind: "edit"; entry: PendingSend }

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
  // The page is going away: a reload cuts the request, and that failure is no answer from the server. The send stays "going",
  // so the next load treats it as restored and the feed decides (see afterReload).
  private leaving = false

  constructor(private readonly disk: Storage | null = storage()) {
    this.list = afterReload(parsePending(disk?.getItem(STORAGE_KEY) ?? null))
    if (this.list.some((entry) => entry.restored && entry.status === "pending")) setTimeout(() => this.set(expireRestored(this.list)), RESTORED_GRACE_MS)
    if (typeof window !== "undefined") {
      // beforeunload comes first: the request is cut when the new page commits, and its failure can land before pagehide.
      window.addEventListener("beforeunload", () => this.markLeaving(true))
      window.addEventListener("pagehide", () => this.markLeaving(true))
      // Back from the back/forward cache: the page lives on.
      window.addEventListener("pageshow", () => this.markLeaving(false))
    }
  }

  markLeaving(leaving: boolean): void {
    this.leaving = leaving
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

  // Listen to a box's edits (it puts the text back).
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
    if (this.leaving) {
      // A leave can be cancelled (a download link, a prompt): if the page is still here a little later, the failure counts.
      setTimeout(() => this.set(failPending(this.list, key, error)), STILL_HERE_MS)
      return
    }
    this.set(failPending(this.list, key, error))
  }

  // Edit: the bubble goes and the box gets its text back; null if it is not "Not sent".
  edit(key: string): PendingSend | null {
    const next = editPending(this.list, key)
    if (next.entry === null) return null
    this.set(next.list)
    this.emit({ kind: "edit", entry: next.entry })
    return next.entry
  }

  // Dismiss: the "Not sent" bubble goes from the list and from storage, so a reload does not bring it back.
  dismiss(key: string): boolean {
    const next = dismissPending(this.list, key)
    if (next.entry === null) return false
    this.set(next.list)
    return true
  }

  // The entry to send again, or null if it is not "Not sent" (so a double press sends nothing).
  retry(key: string): PendingSend | null {
    const next = retryPending(this.list, key)
    if (next.entry === null) return null
    this.set(next.list)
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
