import { expect, test } from "vitest"
import { planAccounts } from "../../src/server/engine/adapters.js"
import { createPlanUsagePoller, nextPollDelay, POLL_EVERY_MS, RECHECK_MS, type PlanReading, type PlanUpdate, type PlanUsageDeps } from "../../src/server/engine/planUsage.js"

const DEPS: PlanUsageDeps = {
  fetch: async () => {
    throw new Error("no network in tests")
  },
  env: {},
  homedir: "/nowhere",
  platform: "linux",
  now: () => 1_000,
  readFile: async () => null,
}

const WINDOWS = { fiveHour: { percent: 10, resetsAt: 9_000 }, sevenDay: null }

function harness(readings: PlanReading[], read?: () => Promise<PlanReading>) {
  const updates: PlanUpdate[] = []
  const delays: number[] = []
  let pending: (() => void) | null = null
  let cancelled = 0
  const poller = createPlanUsagePoller({
    accounts: [{ accountLabel: "Claude", kind: "claude", source: { signInNote: "Sign in again", read: read ?? (async () => readings.shift() ?? { status: "failed" }) } }],
    deps: DEPS,
    onUpdate: (update) => updates.push(update),
    schedule: (run, ms) => {
      delays.push(ms)
      pending = run
      return () => {
        cancelled++
        pending = null
      }
    },
  })
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
  const fire = async () => {
    const run = pending
    pending = null
    run?.()
    await settle()
  }
  return { poller, updates, delays, fire, settle, cancelled: () => cancelled }
}

test("backoff doubles from the normal interval and stops at an hour", () => {
  expect(nextPollDelay(0)).toBe(POLL_EVERY_MS)
  expect(nextPollDelay(1)).toBe(2 * POLL_EVERY_MS)
  expect(nextPollDelay(2)).toBe(4 * POLL_EVERY_MS)
  expect(nextPollDelay(4)).toBe(60 * 60_000)
  expect(nextPollDelay(500)).toBe(60 * 60_000)
})

test("reads once at start, then every few minutes while it works", async () => {
  const h = harness([{ status: "ok", windows: WINDOWS }, { status: "ok", windows: WINDOWS }])
  h.poller.start()
  await h.settle()
  await h.fire()
  expect(h.updates).toEqual([
    { accountLabel: "Claude", kind: "claude", windows: WINDOWS, at: 1_000 },
    { accountLabel: "Claude", kind: "claude", windows: WINDOWS, at: 1_000 },
  ])
  expect(h.delays).toEqual([POLL_EVERY_MS, POLL_EVERY_MS])
})

test("a missing login reports the sign-in note and backs off instead of retrying fast; success resets the pace", async () => {
  const h = harness([{ status: "signedOut" }, { status: "signedOut" }, { status: "failed" }, { status: "ok", windows: WINDOWS }])
  h.poller.start()
  await h.settle()
  await h.fire()
  await h.fire()
  await h.fire()
  expect(h.updates.slice(0, 2)).toEqual([
    { accountLabel: "Claude", kind: "claude", problem: "Sign in again", at: 1_000 },
    { accountLabel: "Claude", kind: "claude", problem: "Sign in again", at: 1_000 },
  ])
  expect(h.updates).toHaveLength(3)
  expect(h.delays).toEqual([2 * POLL_EVERY_MS, 4 * POLL_EVERY_MS, 8 * POLL_EVERY_MS, POLL_EVERY_MS])
})

test("an unavailable login is not read again, and a throwing source counts as a failure", async () => {
  const quiet = harness([{ status: "unavailable" }])
  quiet.poller.start()
  await quiet.settle()
  expect(quiet.updates).toEqual([])
  expect(quiet.delays).toEqual([])

  const thrower = harness([], async () => {
    throw new Error("secret-ish detail")
  })
  thrower.poller.start()
  await thrower.settle()
  expect(thrower.updates).toEqual([])
  expect(thrower.delays).toEqual([2 * POLL_EVERY_MS])
})

test("stop cancels the next read and drops a reading still in flight", async () => {
  const h = harness([{ status: "ok", windows: WINDOWS }])
  h.poller.start()
  await h.settle()
  h.poller.stop()
  expect(h.cancelled()).toBe(1)
  await h.fire()
  expect(h.updates).toHaveLength(1)

  let resolve: (reading: PlanReading) => void = () => undefined
  const slow = harness([], () => new Promise((done) => (resolve = done)))
  slow.poller.start()
  slow.poller.stop()
  resolve({ status: "ok", windows: WINDOWS })
  await slow.settle()
  expect(slow.updates).toEqual([])
})

test("each installed agent kind with a usage source gives its default account, labelled like its status line", () => {
  expect(planAccounts().map(({ accountLabel, kind }) => ({ accountLabel, kind }))).toEqual([{ accountLabel: "Claude", kind: "claude" }, { accountLabel: "Codex", kind: "codex" }])
})

// A poller with a clock and a "used now" switch, to see what is read and when.
function gated(readings: PlanReading[], used: { value: boolean | "throws" }) {
  const clock = { now: 1_000 }
  const reads: number[] = []
  const delays: number[] = []
  let pending: (() => void) | null = null
  const poller = createPlanUsagePoller({
    accounts: [{ accountLabel: "Claude", kind: "claude", source: { signInNote: "Sign in again", read: async () => (reads.push(clock.now), readings.shift() ?? { status: "failed" }) } }],
    deps: { ...DEPS, now: () => clock.now },
    onUpdate: () => undefined,
    shouldRead: async () => {
      if (used.value === "throws") throw new Error("facts failed")
      return used.value
    },
    schedule: (run, ms) => {
      delays.push(ms)
      pending = run
      return () => {
        pending = null
      }
    },
  })
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
  const fire = async (advance: number) => {
    clock.now += advance
    const run = pending
    pending = null
    run?.()
    await settle()
  }
  return { poller, reads, delays, fire, settle }
}

test("a login that is not used is not read; it is looked at again soon, and read at once when it is used", async () => {
  const used = { value: false as boolean | "throws" }
  const h = gated([{ status: "ok", windows: WINDOWS }], used)
  h.poller.start()
  await h.settle()
  expect(h.reads).toEqual([])
  expect(h.delays).toEqual([RECHECK_MS])
  await h.fire(RECHECK_MS)
  expect(h.reads).toEqual([])
  used.value = true
  await h.fire(RECHECK_MS)
  expect(h.reads).toHaveLength(1)
  expect(h.delays.at(-1)).toBe(POLL_EVERY_MS)
})

test("a back-off survives a pause: a login used again early waits for what was due, never reads sooner", async () => {
  const used = { value: true as boolean | "throws" }
  const h = gated([{ status: "failed" }, { status: "ok", windows: WINDOWS }], used)
  h.poller.start()
  await h.settle()
  expect(h.reads).toHaveLength(1)
  expect(h.delays.at(-1)).toBe(nextPollDelay(1))
  used.value = false
  await h.fire(nextPollDelay(1) - 3 * RECHECK_MS)
  used.value = true
  await h.fire(RECHECK_MS)
  expect(h.reads).toHaveLength(1)
  expect(h.delays.at(-1)).toBeLessThanOrEqual(2 * RECHECK_MS)
  await h.fire(2 * RECHECK_MS)
  expect(h.reads).toHaveLength(2)
})

test("when the facts cannot be read, the login is read as before", async () => {
  const h = gated([{ status: "ok", windows: WINDOWS }], { value: "throws" })
  h.poller.start()
  await h.settle()
  expect(h.reads).toHaveLength(1)
})
