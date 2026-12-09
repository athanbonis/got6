// The heavy-command queue: at most N heavy commands (test runs, builds, installs) run at once across agents. A command takes a
// slot (a lease) before it runs and gives it back when it ends. Agent-neutral: the hook that asks is the adapter's.
// A slot is also freed when its lease times out, when the agent stops, or when the hook that asked goes away.

export const QUEUE_WAIT_MS = 20 * 60_000
// A build or test run longer than this keeps running; it only stops counting against the limit.
export const LEASE_MS = 30 * 60_000

export const QUEUE_REFUSED = {
  timeout: "Got6 queue: waited 20 min for a slot; try again later or ask the owner.",
  cancelled: "Got6 queue: the owner cancelled this command. Ask the owner before trying again.",
} as const

export function defaultSlots(cores: number): number {
  return Math.max(2, Math.floor(cores / 4))
}

export type Acquired = { granted: true } | { granted: false; reason: "timeout" | "cancelled" }

export interface QueueCall {
  paneId: string
  // One per command (the agent's own call id); asking twice for the same call never takes two slots.
  callId: string
  label: string
}

export interface WaitView {
  label: string
  // Epoch ms the wait began.
  since: number
  // The agents holding slots now.
  holders: string[]
  busy: number
  slots: number
}

export interface CommandQueue {
  acquire(call: QueueCall): Promise<Acquired>
  release(paneId: string, callId: string): void
  // The agent stopped: its slots come back and its waits are dropped.
  releaseAll(paneId: string): void
  // The owner cancels the agent's waiting commands; false when it has none.
  cancel(paneId: string): boolean
  // Settings changed: let waiting commands in if there is room now.
  wake(): void
  waitingFor(paneId: string): WaitView | null
  snapshot(): { slots: number; running: number; waiting: number }
}

export interface CommandQueueDeps {
  slots: () => number
  now: () => number
  waitMs?: number
  leaseMs?: number
}

interface Lease {
  paneId: string
  timer: ReturnType<typeof setTimeout>
}

interface Waiter extends QueueCall {
  since: number
  timer: ReturnType<typeof setTimeout>
  promise: Promise<Acquired>
  settle: (result: Acquired) => void
}

const keyOf = (paneId: string, callId: string): string => `${paneId}\u0000${callId}`

export function createCommandQueue(deps: CommandQueueDeps): CommandQueue {
  const waitMs = deps.waitMs ?? QUEUE_WAIT_MS
  const leaseMs = deps.leaseMs ?? LEASE_MS
  const running = new Map<string, Lease>()
  const waiting = new Map<string, Waiter>()

  const grant = (call: QueueCall): void => {
    const timer = setTimeout(() => {
      running.delete(keyOf(call.paneId, call.callId))
      pump()
    }, leaseMs)
    timer.unref()
    running.set(keyOf(call.paneId, call.callId), { paneId: call.paneId, timer })
  }

  const pump = (): void => {
    for (const [key, waiter] of waiting) {
      if (running.size >= Math.max(1, deps.slots())) return
      waiting.delete(key)
      clearTimeout(waiter.timer)
      grant(waiter)
      waiter.settle({ granted: true })
    }
  }

  const drop = (key: string, reason: "timeout" | "cancelled"): void => {
    const waiter = waiting.get(key)
    if (waiter === undefined) return
    waiting.delete(key)
    clearTimeout(waiter.timer)
    waiter.settle({ granted: false, reason })
  }

  const free = (key: string): void => {
    const lease = running.get(key)
    if (lease === undefined) return
    clearTimeout(lease.timer)
    running.delete(key)
  }

  return {
    acquire(call) {
      const key = keyOf(call.paneId, call.callId)
      if (running.has(key)) return Promise.resolve({ granted: true })
      const queued = waiting.get(key)
      if (queued !== undefined) return queued.promise
      if (waiting.size === 0 && running.size < Math.max(1, deps.slots())) {
        grant(call)
        return Promise.resolve({ granted: true })
      }
      let settle: (result: Acquired) => void = () => {}
      const promise = new Promise<Acquired>((resolve) => (settle = resolve))
      const timer = setTimeout(() => drop(key, "timeout"), waitMs)
      timer.unref()
      waiting.set(key, { ...call, since: deps.now(), timer, promise, settle })
      return promise
    },
    release(paneId, callId) {
      const key = keyOf(paneId, callId)
      free(key)
      drop(key, "cancelled")
      pump()
    },
    releaseAll(paneId) {
      for (const [key, lease] of [...running]) if (lease.paneId === paneId) free(key)
      for (const [key, waiter] of [...waiting]) if (waiter.paneId === paneId) drop(key, "cancelled")
      pump()
    },
    cancel(paneId) {
      const mine = [...waiting].filter(([, waiter]) => waiter.paneId === paneId)
      for (const [key] of mine) drop(key, "cancelled")
      return mine.length > 0
    },
    wake: pump,
    waitingFor(paneId) {
      const first = [...waiting.values()].find((waiter) => waiter.paneId === paneId)
      if (first === undefined) return null
      return { label: first.label, since: first.since, holders: [...new Set([...running.values()].map((lease) => lease.paneId))], busy: running.size, slots: Math.max(1, deps.slots()) }
    },
    snapshot: () => ({ slots: Math.max(1, deps.slots()), running: running.size, waiting: waiting.size }),
  }
}
