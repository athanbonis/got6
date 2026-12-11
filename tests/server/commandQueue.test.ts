import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { createCommandQueue, defaultSlots, LEASE_MS, QUEUE_REFUSED, QUEUE_WAIT_MS } from "../../src/server/gates/commandQueue.js"

beforeEach(() => vi.useFakeTimers({ now: 1_000_000 }))
afterEach(() => vi.useRealTimers())

function queue(slots = 2) {
  let n = slots
  const q = createCommandQueue({ slots: () => n, now: () => Date.now() })
  return { q, setSlots: (value: number) => void (n = value) }
}
const call = (paneId: string, callId: string, label = "pnpm test") => ({ paneId, callId, label })

test("default slots: a quarter of the cores, at least 2", () => {
  expect(defaultSlots(1)).toBe(2)
  expect(defaultSlots(8)).toBe(2)
  expect(defaultSlots(16)).toBe(4)
  expect(defaultSlots(24)).toBe(6)
})

test("at most N run at once; the rest wait their turn in order", async () => {
  const { q } = queue(2)
  expect(await q.acquire(call("a", "1"))).toEqual({ granted: true })
  expect(await q.acquire(call("b", "1"))).toEqual({ granted: true })
  const order: string[] = []
  const c = q.acquire(call("c", "1")).then((r) => (order.push("c"), r))
  const d = q.acquire(call("d", "1")).then((r) => (order.push("d"), r))
  await vi.advanceTimersByTimeAsync(1000)
  expect(order).toEqual([])
  q.release("a", "1")
  expect(await c).toEqual({ granted: true })
  expect(order).toEqual(["c"])
  q.release("b", "1")
  expect(await d).toEqual({ granted: true })
})

test("the same call asking twice holds one slot and waits once", async () => {
  const { q } = queue(1)
  await q.acquire(call("a", "1"))
  expect(await q.acquire(call("a", "1"))).toEqual({ granted: true })
  const first = q.acquire(call("b", "1"))
  const again = q.acquire(call("b", "1"))
  expect(q.snapshot()).toEqual({ slots: 1, running: 1, waiting: 1 })
  q.release("a", "1")
  expect(await first).toEqual({ granted: true })
  expect(await again).toEqual({ granted: true })
  expect(q.snapshot().running).toBe(1)
})

test("a waiting command is refused after 20 minutes, and takes no slot later", async () => {
  const { q } = queue(1)
  await q.acquire(call("a", "1"))
  const waiting = q.acquire(call("b", "1"))
  await vi.advanceTimersByTimeAsync(QUEUE_WAIT_MS - 1)
  expect(q.waitingFor("b")).not.toBeNull()
  await vi.advanceTimersByTimeAsync(2)
  expect(await waiting).toEqual({ granted: false, reason: "timeout" })
  expect(q.waitingFor("b")).toBeNull()
  expect(QUEUE_REFUSED.timeout).toBe("Got6 queue: waited 20 min for a slot; try again later or ask the owner.")
  q.release("a", "1")
  expect(q.snapshot()).toEqual({ slots: 1, running: 0, waiting: 0 })
})

test("a lease that is never released frees its slot after its timeout", async () => {
  const { q } = queue(1)
  await q.acquire(call("a", "1"))
  await vi.advanceTimersByTimeAsync(LEASE_MS - 1000)
  const next = q.acquire(call("b", "1"))
  await vi.advanceTimersByTimeAsync(2000)
  expect(await next).toEqual({ granted: true })
  expect(q.snapshot().running).toBe(1)
})

test("an agent that stops frees its slots and drops its waits", async () => {
  const { q } = queue(1)
  await q.acquire(call("a", "1"))
  const own = q.acquire(call("a", "2"))
  const other = q.acquire(call("b", "1"))
  q.releaseAll("a")
  expect(await own).toEqual({ granted: false, reason: "cancelled" })
  expect(await other).toEqual({ granted: true })
  expect(q.snapshot()).toEqual({ slots: 1, running: 1, waiting: 0 })
})

test("the owner can cancel what an agent waits for", async () => {
  const { q } = queue(1)
  await q.acquire(call("a", "1"))
  const waiting = q.acquire(call("b", "1"))
  expect(q.cancel("b")).toBe(true)
  expect(await waiting).toEqual({ granted: false, reason: "cancelled" })
  expect(q.cancel("b")).toBe(false)
})

test("a release that matches nothing does nothing", async () => {
  const { q } = queue(1)
  await q.acquire(call("a", "1"))
  q.release("a", "other")
  q.release("zzz", "1")
  expect(q.snapshot().running).toBe(1)
})

test("raising the slots lets waiting commands in; lowering stops new ones only", async () => {
  const { q, setSlots } = queue(1)
  await q.acquire(call("a", "1"))
  const b = q.acquire(call("b", "1"))
  setSlots(2)
  q.wake()
  expect(await b).toEqual({ granted: true })
  setSlots(1)
  const c = q.acquire(call("c", "1"))
  expect(q.snapshot()).toEqual({ slots: 1, running: 2, waiting: 1 })
  q.release("a", "1")
  await vi.advanceTimersByTimeAsync(10)
  expect(q.snapshot().waiting).toBe(1)
  q.release("b", "1")
  expect(await c).toEqual({ granted: true })
})

test("what a waiting agent sees: its command, how long, who holds the slots", async () => {
  const { q } = queue(2)
  await q.acquire(call("a", "1", "pnpm test"))
  await q.acquire(call("b", "1", "pnpm build"))
  void q.acquire(call("c", "1", "pnpm typecheck"))
  await vi.advanceTimersByTimeAsync(5000)
  expect(q.waitingFor("c")).toEqual({ label: "pnpm typecheck", since: 1_000_000, holders: ["a", "b"], busy: 2, slots: 2 })
  expect(q.waitingFor("a")).toBeNull()
})
