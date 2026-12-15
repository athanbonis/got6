import { expect, test } from "vitest"
import { createRefetcher, FAST_POLL_MS, pollDelay, SLOW_POLL_MS } from "../../web/src/liveSync.js"

function deferredFetch() {
  const pending: (() => void)[] = []
  let inFlight = 0
  let most = 0
  const fetch = (): Promise<void> => {
    inFlight += 1
    most = Math.max(most, inFlight)
    return new Promise((resolve) => pending.push(() => {
      inFlight -= 1
      resolve()
    }))
  }
  return { fetch, pending, calls: () => pending.length, most: () => most }
}

const flush = () => new Promise((done) => setTimeout(done, 0))

test("the poll is slow while the stream is healthy and fast otherwise", () => {
  expect(pollDelay(true)).toBe(SLOW_POLL_MS)
  expect(pollDelay(false)).toBe(FAST_POLL_MS)
  expect(SLOW_POLL_MS).toBeGreaterThan(FAST_POLL_MS)
})

test("a burst during a fetch costs one more fetch, never two at once", async () => {
  const fake = deferredFetch()
  const refetch = createRefetcher(fake.fetch)
  const first = refetch()
  const burst = [refetch(), refetch(), refetch()]
  expect(fake.calls()).toBe(1)
  fake.pending[0]()
  await first
  await flush()
  expect(fake.calls()).toBe(2)
  expect(burst[0]).toBe(burst[2])
  fake.pending[1]()
  await Promise.all(burst)
  expect(fake.most()).toBe(1)
})

test("a caller during a fetch waits for one that started after it", async () => {
  const fake = deferredFetch()
  const refetch = createRefetcher(fake.fetch)
  void refetch()
  let done = false
  const later = refetch().then(() => {
    done = true
  })
  fake.pending[0]()
  await flush()
  expect(done).toBe(false)
  fake.pending[1]()
  await later
  expect(done).toBe(true)
})

test("a failed fetch does not stop the next one", async () => {
  let calls = 0
  const refetch = createRefetcher(async () => {
    calls += 1
    if (calls === 1) throw new Error("down")
  })
  const first = refetch()
  const second = refetch()
  await expect(first).rejects.toThrow("down")
  await second
  expect(calls).toBe(2)
  await refetch()
  expect(calls).toBe(3)
})
