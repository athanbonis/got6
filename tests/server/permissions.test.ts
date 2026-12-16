import { expect, test } from "vitest"
import { createPermissionRequests, DENIED_BY_OWNER, DENIED_STOPPED, DENIED_TIMEOUT, DENIED_TOO_MANY, MAX_PENDING_PER_PANE, parseDecision, type StartTimer } from "../../src/server/permissions/permissions.js"

function fakeTimers() {
  const timers: { run: () => void; ms: number; live: boolean }[] = []
  const start: StartTimer = (run, ms) => {
    const timer = { run, ms, live: true }
    timers.push(timer)
    return () => {
      timer.live = false
    }
  }
  const fire = (): void => {
    for (const timer of timers) if (timer.live) timer.run()
  }
  return { start, timers, fire }
}

function setup() {
  const timers = fakeTimers()
  let id = 0
  const requests = createPermissionRequests({ startTimer: timers.start, now: () => 1000, newId: () => `${++id}`.padStart(32, "0"), timeoutMs: 5000 })
  const changes: [string, number][] = []
  requests.onChange((paneId, waiting) => {
    changes.push([paneId, waiting])
  })
  return { requests, timers, changes }
}

const ASK = { toolName: "Bash", description: "npm test" }

test("a request waits, shows in the list, and the owner's answer settles it once", async () => {
  const { requests, changes } = setup()
  const outcome = requests.ask("p1", ASK)
  const [pending] = requests.pending()
  expect(pending).toEqual({ id: "1".padStart(32, "0"), paneId: "p1", toolName: "Bash", description: "npm test", at: 1000 })
  expect(requests.answer(pending.id, "allow")).toBe(true)
  expect(requests.answer(pending.id, "deny")).toBe(false)
  expect(await outcome).toEqual({ allow: true, reason: "" })
  expect(requests.pending()).toEqual([])
  expect(changes).toEqual([
    ["p1", 1],
    ["p1", 0],
  ])
})

test("deny gives the agent a reason; an unknown id is refused", async () => {
  const { requests } = setup()
  const outcome = requests.ask("p1", ASK)
  expect(requests.answer("nope", "allow")).toBe(false)
  requests.answer(requests.pending()[0].id, "deny")
  expect(await outcome).toEqual({ allow: false, reason: DENIED_BY_OWNER, by: "owner" })
})

test("no answer in time is a deny, and a late answer is refused", async () => {
  const { requests, timers, changes } = setup()
  const outcome = requests.ask("p1", ASK)
  const { id } = requests.pending()[0]
  expect(timers.timers[0].ms).toBe(5000)
  timers.fire()
  expect(await outcome).toEqual({ allow: false, reason: DENIED_TIMEOUT, by: "timeout" })
  expect(requests.answer(id, "allow")).toBe(false)
  expect(changes.at(-1)).toEqual(["p1", 0])
})

test("a stopped agent's requests are denied quietly; other agents' stay", async () => {
  const { requests, changes } = setup()
  const first = requests.ask("p1", ASK)
  const other = requests.ask("p2", ASK)
  const before = changes.length
  requests.cancel("p1")
  expect(await first).toEqual({ allow: false, reason: DENIED_STOPPED, by: "got6" })
  expect(requests.pending().map((request) => request.paneId)).toEqual(["p2"])
  expect(changes).toHaveLength(before)
  requests.cancelAll()
  expect(await other).toEqual({ allow: false, reason: DENIED_STOPPED, by: "got6" })
})

test("too many waiting for one agent: the next is denied at once", async () => {
  const { requests } = setup()
  for (let i = 0; i < MAX_PENDING_PER_PANE; i++) void requests.ask("p1", ASK)
  expect(await requests.ask("p1", ASK)).toEqual({ allow: false, reason: DENIED_TOO_MANY, by: "got6" })
  expect(requests.pending()).toHaveLength(MAX_PENDING_PER_PANE)
  requests.cancelAll()
})

test("only allow and deny are answers", () => {
  expect(parseDecision({ decision: "allow" })).toBe("allow")
  expect(parseDecision({ decision: "deny" })).toBe("deny")
  for (const bad of [null, "allow", {}, { decision: "yes" }, { decision: true }]) expect(parseDecision(bad)).toBeNull()
})
