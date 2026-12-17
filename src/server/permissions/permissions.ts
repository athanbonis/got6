import { randomBytes } from "node:crypto"
import { isRecord } from "../../shared/guards.js"
import { visibleText } from "../../shared/hiddenText.js"
import type { PendingPermission } from "../../shared/types.js"
import type { PermissionAsk, PermissionOutcome } from "../engine/headless.js"

// Permission requests from agents Got6 runs itself, waiting for the owner's Allow or Deny.
// Each is answered once: by the owner, by a timeout (deny) or because its agent stopped (deny).

export const PERMISSION_TIMEOUT_MS = 10 * 60_000
// More than this waiting for one agent and the next is denied at once.
export const MAX_PENDING_PER_PANE = 20

export const DENIED_BY_OWNER = "The user denied this in Got6."
export const DENIED_TIMEOUT = "Nobody answered in time, so it was denied."
export const DENIED_STOPPED = "The agent was stopped, so it was denied."
export const DENIED_TOO_MANY = "Too many requests are waiting, so it was denied."

export type PermissionDecision = "allow" | "deny"

// Starts a timer; returns a function that cancels it.
export type StartTimer = (run: () => void, ms: number) => () => void

const realTimer: StartTimer = (run, ms) => {
  const handle = setTimeout(run, ms)
  return () => clearTimeout(handle)
}

export const DENIED_CANCELLED = "The agent gave up on this call, so it was denied."

export interface PermissionAskOptions {
  signal?: AbortSignal
  timeoutMs?: number
}

export interface PermissionRequests {
  // Resolves once with the answer; never rejects. signal: when it aborts, the card goes away and the answer is a deny (so a
  // late Allow finds nothing). timeoutMs: this card's wait, in place of the usual one.
  ask(paneId: string, ask: PermissionAsk, options?: PermissionAskOptions): Promise<PermissionOutcome>
  // True when the id was waiting and is now answered; false for an unknown, answered or expired id.
  answer(id: string, decision: PermissionDecision): boolean
  pending(): PendingPermission[]
  // Denies what the agent has waiting, without telling listeners: it is stopping.
  cancel(paneId: string): void
  cancelAll(): void
  // Called after a request arrives or is answered (by the owner or a timeout), with how many still wait for that agent.
  onChange(listener: (paneId: string, waiting: number) => void): () => void
}

interface Waiting {
  request: PendingPermission
  stopTimer: () => void
  settle: (outcome: PermissionOutcome) => void
}

export interface PermissionRequestOptions {
  timeoutMs?: number
  startTimer?: StartTimer
  now?: () => number
  newId?: () => string
}

export function createPermissionRequests(options: PermissionRequestOptions = {}): PermissionRequests {
  const timeoutMs = options.timeoutMs ?? PERMISSION_TIMEOUT_MS
  const startTimer = options.startTimer ?? realTimer
  const now = options.now ?? Date.now
  const newId = options.newId ?? (() => randomBytes(16).toString("hex"))
  const waiting = new Map<string, Waiting>()
  const listeners = new Set<(paneId: string, waiting: number) => void>()

  const countFor = (paneId: string): number => [...waiting.values()].filter((entry) => entry.request.paneId === paneId).length
  const notify = (paneId: string): void => {
    const count = countFor(paneId)
    for (const listener of listeners) {
      try {
        listener(paneId, count)
      } catch {
        // A listener's failure must not keep an answer from its agent.
      }
    }
  }

  // Removes the entry first, so a second answer for the same id finds nothing.
  const settle = (id: string, outcome: PermissionOutcome, tell: boolean): boolean => {
    const entry = waiting.get(id)
    if (!entry) return false
    waiting.delete(id)
    entry.stopTimer()
    entry.settle(outcome)
    if (tell) notify(entry.request.paneId)
    return true
  }

  return {
    ask(paneId, ask, askOptions = {}) {
      const { signal } = askOptions
      if (signal?.aborted === true) return Promise.resolve({ allow: false, reason: DENIED_CANCELLED, by: "got6" })
      if (countFor(paneId) >= MAX_PENDING_PER_PANE) return Promise.resolve({ allow: false, reason: DENIED_TOO_MANY, by: "got6" })
      const id = newId()
      return new Promise((resolve) => {
        const blocked = ask.blocked === undefined ? {} : { blocked: { by: visibleText(ask.blocked.by), reason: visibleText(ask.blocked.reason) } }
        const request: PendingPermission = { id, paneId, toolName: visibleText(ask.toolName), description: visibleText(ask.description), at: now(), ...blocked, ...(ask.rule === undefined ? {} : { rule: ask.rule }) }
        const onAbort = (): void => void settle(id, { allow: false, reason: DENIED_CANCELLED, by: "got6" }, true)
        const stopTimer = startTimer(() => settle(id, { allow: false, reason: DENIED_TIMEOUT, by: "timeout" }, true), askOptions.timeoutMs ?? timeoutMs)
        const stop = (): void => {
          stopTimer()
          signal?.removeEventListener("abort", onAbort)
        }
        waiting.set(id, { request, stopTimer: stop, settle: resolve })
        signal?.addEventListener("abort", onAbort, { once: true })
        notify(paneId)
      })
    },
    answer: (id, decision) => settle(id, decision === "allow" ? { allow: true, reason: "" } : { allow: false, reason: DENIED_BY_OWNER, by: "owner" }, true),
    pending: () => [...waiting.values()].map((entry) => entry.request),
    cancel(paneId) {
      for (const [id, entry] of [...waiting]) if (entry.request.paneId === paneId) settle(id, { allow: false, reason: DENIED_STOPPED, by: "got6" }, false)
    },
    cancelAll() {
      for (const id of [...waiting.keys()]) settle(id, { allow: false, reason: DENIED_STOPPED, by: "got6" }, false)
    },
    onChange(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

// "always": allow, and save the card's rule for the agent's space ("Don't ask again").
export type PermissionAnswer = PermissionDecision | "always"

export function parseDecision(body: unknown): PermissionAnswer | null {
  if (!isRecord(body)) return null
  return body.decision === "allow" || body.decision === "deny" || body.decision === "always" ? body.decision : null
}
