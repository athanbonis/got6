import { rm } from "node:fs/promises"
import path from "node:path"
import { expect, test } from "vitest"
import type { AgentStatus } from "../../src/shared/types.js"
import { takesMessage } from "../../src/shared/agentIdle.js"
import type { AccountReading } from "../../src/shared/accounts.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import type { Guarded, RunFresh } from "../../src/server/engine/freshGuard.js"
import { RATE_REJECTED_NOTE } from "../../src/server/engine/headless.js"
import type { SendOutcome } from "../../src/server/engine/sendPath.js"
import { CARRY_ON_TEXT, createLimitWaits, dueAt, HELD_FIRST_MS, LIMIT_CANCELLED_NOTE, limitNote, LOOK_MS, MAX_LOOK_MS, RESET_GRACE_MS, RESUME_GAP_MS, type LimitWait, type LimitWaitsDeps } from "../../src/server/engine/limitWait.js"
import { openLimitWaits } from "../../src/server/engine/limitWaitStore.js"
import { tempDir } from "./tempDir.js"

const MINUTE = 60_000
const START = new Date(2026, 11, 16, 12, 0).getTime()
const RESET = START + 60 * MINUTE

const agent = (n: number) => ({ paneId: `w1:p${n}`, tabId: `t${n}`, workspaceId: "w1", name: `a${n}`, agentType: "claude", status: "idle" as AgentStatus, sessionId: `s${n}`, cwd: "/x" })

function world(initial: readonly LimitWait[] = [], at = START, change: Partial<LimitWaitsDeps> = {}) {
  const w = {
    now: at,
    snapshot: { spaces: [{ id: "w1", label: "api" }], agents: [agent(1), agent(2)] } as EngineSnapshot,
    on: true,
    paused: false,
    held: false,
    reading: undefined as AccountReading | undefined,
    outcome: { ok: true } as unknown as SendOutcome,
    sent: [] as { paneId: string; text: string; at: number }[],
    notes: [] as { text: string; limitId: string | undefined }[],
    saved: [...initial] as LimitWait[],
    savedAtSend: [] as string[],
  }
  const run: RunFresh = async <T,>(work: (fresh: EngineSnapshot) => Promise<T>): Promise<Guarded<T>> => ({ ok: true, value: await work(structuredClone(w.snapshot)) })
  const waits = createLimitWaits({
    run,
    store: { initial, save: async (list) => void (w.saved = structuredClone([...list])) },
    on: () => w.on,
    takes: (one) => takesMessage(one),
    held: () => w.held,
    paused: () => w.paused,
    accountOf: () => "Claude",
    reading: () => w.reading,
    send: async (one, text) => {
      w.savedAtSend.push(w.saved.find((wait) => wait.paneId === one.paneId)?.phase ?? "none")
      w.sent.push({ paneId: one.paneId, text, at: w.now })
      if (w.outcome.ok) status(one.paneId, "working")
      return w.outcome
    },
    note: async (_source, text, limitId) => void w.notes.push({ text, limitId }),
    now: () => w.now,
    ...change,
  })
  const status = (paneId: string, next: AgentStatus): void => {
    w.snapshot.agents.find((one) => one.paneId === paneId)!.status = next
    waits.event({ kind: "status", paneId, status: next } as never)
  }
  // As the engine does: the limit, then idle.
  const stop = (n: number, resetsAt: number | null = RESET): void => {
    waits.event({ kind: "limit", paneId: `w1:p${n}`, workspaceId: "w1", agentName: `a${n}`, sessionId: `s${n}`, resetsAt, window: "fiveHour" })
    status(`w1:p${n}`, "idle")
  }
  const at_ = async (time: number): Promise<void> => {
    w.now = time
    await waits.check(w.snapshot)
  }
  return { w, waits, status, stop, at: at_ }
}

const DUE = RESET + RESET_GRACE_MS

test("it goes on once, a minute after the reset, and the wait is saved before typing", async () => {
  const { w, waits, stop, status, at } = world()
  stop(1)
  expect(w.notes).toEqual([{ text: "Usage limit reached. Goes on by itself at 13:01.", limitId: w.saved[0]!.id }])
  expect(w.saved[0]).toMatchObject({ account: "Claude", window: "fiveHour", resetsAt: RESET, due: DUE, phase: "waiting" })
  expect(waits.view("w1:p1")?.at).toBe(new Date(DUE).toISOString())
  expect([waits.has("w1:p1"), waits.holds("w1:p1")]).toEqual([true, true])
  await at(DUE - 1)
  expect(w.sent).toEqual([])
  await at(DUE)
  await at(DUE + MINUTE)
  expect(w.sent).toEqual([{ paneId: "w1:p1", text: CARRY_ON_TEXT, at: DUE }])
  expect(w.savedAtSend).toEqual(["going"])
  expect(waits.view("w1:p1")).toBeNull()
  status("w1:p1", "idle")
  expect(w.saved).toEqual([])
})

test("after a restart the wait goes on, also when the reset passed while Got6 was closed", async () => {
  const before = world()
  before.stop(1)
  const after = world(before.w.saved, DUE + 5 * 60 * MINUTE)
  // Its process is not running yet.
  after.w.snapshot.agents[0]!.status = "unknown"
  await after.at(after.w.now)
  expect(after.w.sent).toHaveLength(1)
  // It stopped in the middle of typing: nothing is typed again.
  const dir = await tempDir("got6-limit-")
  try {
    const store = await openLimitWaits(dir)
    await store.save(before.w.saved)
    expect((await openLimitWaits(dir)).initial).toEqual(before.w.saved)
    await store.save(before.w.saved.map((wait) => ({ ...wait, phase: "going" as const })))
    expect((await openLimitWaits(dir)).initial).toEqual([])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("two refused turns in a row with the same reset: one wait, one note, and it still goes on once", async () => {
  const { w, waits, stop, status, at } = world()
  stop(1)
  const first = w.saved[0]!
  // The next queued turn starts and is refused a second later; then one that never showed as working.
  w.now = START + 1000
  status("w1:p1", "working")
  stop(1)
  stop(1)
  expect(w.notes).toHaveLength(1)
  expect(w.saved).toEqual([{ ...first, at: START + 1000 }])
  expect(waits.holds("w1:p1")).toBe(true)
  await at(DUE)
  await at(DUE + MINUTE)
  expect(w.sent).toHaveLength(1)
})

test("refused again with another reset, or after a cancel and a new message: a new wait and a new note", async () => {
  const { w, waits, stop, status } = world()
  stop(1)
  stop(1, RESET + 30 * MINUTE)
  expect(w.notes.map((note) => note.text)).toEqual(["Usage limit reached. Goes on by itself at 13:01.", "Usage limit reached. Goes on by itself at 13:31."])
  await waits.cancel(w.saved[0]!.id)
  status("w1:p1", "working")
  stop(1, RESET + 30 * MINUTE)
  expect(w.notes).toHaveLength(4)
  expect(w.saved[0]!.cancelled).toBeUndefined()
})

test("two agents do not go on in the same moment", async () => {
  const { w, stop, at } = world()
  stop(1)
  stop(2)
  await at(DUE)
  expect(w.sent).toHaveLength(1)
  await at(DUE + RESUME_GAP_MS - 1)
  expect(w.sent).toHaveLength(1)
  await at(DUE + RESUME_GAP_MS)
  expect(w.sent.map((one) => one.paneId)).toEqual(["w1:p1", "w1:p2"])
})

test("refused again: it waits for the new reset, and ever longer without one", async () => {
  const { w, stop, at } = world()
  stop(1)
  await at(DUE)
  const next = DUE + 300 * MINUTE
  stop(1, next)
  expect(w.saved[0]).toMatchObject({ tries: 1, due: next + RESET_GRACE_MS })
  await at(next)
  expect(w.sent).toHaveLength(1)
  await at(next + RESET_GRACE_MS)
  stop(1, null)
  expect(w.saved[0]).toMatchObject({ tries: 2, due: w.now + LOOK_MS * 4 })
  expect([0, 1, 2, 9].map((tries) => dueAt(null, tries, 0))).toEqual([LOOK_MS, LOOK_MS * 2, LOOK_MS * 4, MAX_LOOK_MS])
  // A reset that is always about to come is not a loop either.
  expect(dueAt(1, 3, 0)).toBe(LOOK_MS * 4)
})

test("no reset known: it looks slowly at the usage, and waits while a window is full", async () => {
  const { w, waits, stop, at } = world()
  stop(1, null)
  expect(w.notes[0]!.text).toBe("Usage limit reached. Goes on by itself once it resets.")
  expect(waits.view("w1:p1")?.at).toBeNull()
  const weekly = START + 500 * MINUTE
  w.reading = { id: null, windows: [{ percent: 100, resetsAt: START + 90 * MINUTE }, { percent: 100, resetsAt: weekly }] } as AccountReading
  await at(START + LOOK_MS)
  expect(w.sent).toEqual([])
  expect(w.saved[0]).toMatchObject({ due: weekly + RESET_GRACE_MS })
  await at(weekly + RESET_GRACE_MS)
  expect(w.sent).toHaveLength(1)
})

test("held messages go first and replace the carry-on message", async () => {
  const { w, waits, stop, status, at } = world()
  stop(1)
  w.held = true
  await at(DUE)
  expect([w.sent.length, waits.holds("w1:p1"), waits.has("w1:p1")]).toEqual([0, false, true])
  status("w1:p1", "working")
  await at(DUE + HELD_FIRST_MS)
  status("w1:p1", "idle")
  await at(DUE + 2 * HELD_FIRST_MS)
  expect(w.sent).toEqual([])
  expect(w.saved).toEqual([])
})

test("held messages that can't go do not leave it stopped", async () => {
  const { w, stop, at } = world()
  stop(1)
  w.held = true
  await at(DUE)
  await at(DUE + HELD_FIRST_MS)
  expect(w.sent).toHaveLength(1)
})

test("nothing is sent when it went on, ended, changed session or the switch went off", async () => {
  const cases: ((one: ReturnType<typeof world>) => void)[] = [
    ({ status }) => (status("w1:p1", "working"), status("w1:p1", "idle")),
    ({ w }) => void (w.snapshot.agents = [agent(2)]),
    ({ w }) => void (w.snapshot.agents[0]!.sessionId = "other"),
    ({ w }) => void (w.on = false),
  ]
  for (const change of cases) {
    const one = world()
    one.stop(1)
    change(one)
    await one.at(DUE)
    expect(one.w.sent).toEqual([])
    expect(one.w.saved).toEqual([])
  }
})

test("cancelled: no message, no nudge, until someone writes to it", async () => {
  const { w, waits, stop, status, at } = world()
  stop(1)
  const id = w.saved[0]!.id
  expect(await waits.cancel("nope")).toBe(false)
  expect(await waits.cancel(id)).toBe(true)
  expect(await waits.cancel(id)).toBe(false)
  expect(w.notes.at(-1)!.text).toBe(LIMIT_CANCELLED_NOTE)
  expect(waits.view("w1:p1")).toBeNull()
  await at(DUE)
  await at(DUE + HELD_FIRST_MS)
  expect([w.sent.length, waits.holds("w1:p1"), waits.has("w1:p1")]).toEqual([0, false, true])
  status("w1:p1", "working")
  status("w1:p1", "idle")
  expect(waits.has("w1:p1")).toBe(false)
})

test("a paused lead waits until resumed; with the switch off the note promises nothing", async () => {
  const one = world()
  one.stop(1)
  one.w.paused = true
  await one.at(DUE)
  expect(one.w.sent).toEqual([])
  one.w.paused = false
  await one.at(DUE + MINUTE)
  expect(one.w.sent).toHaveLength(1)
  const off = world()
  off.w.on = false
  off.stop(1)
  expect(off.w.notes).toEqual([{ text: RATE_REJECTED_NOTE, limitId: undefined }])
})

test("a send that failed is tried again later; one that may have arrived is not", async () => {
  const failed = world()
  failed.stop(1)
  failed.w.outcome = { ok: false, status: 409, error: "agent_blocked" } as SendOutcome
  await failed.at(DUE)
  await failed.at(DUE + LOOK_MS - 1)
  expect(failed.w.sent).toHaveLength(1)
  await failed.at(DUE + LOOK_MS)
  expect(failed.w.sent).toHaveLength(2)
  const unsure = world()
  unsure.stop(1)
  unsure.w.outcome = { ok: false, status: 502, error: "engine_failed" } as SendOutcome
  await unsure.at(DUE)
  await unsure.at(DUE + 300 * MINUTE)
  expect(unsure.w.sent).toHaveLength(1)
})

test("a carry-on its agent's account refuses ends the wait: it is not tried again", async () => {
  const refused = world()
  refused.stop(1)
  refused.w.outcome = { ok: false, status: 404, error: "start_refused", note: "Its login was deleted." } as SendOutcome
  await refused.at(DUE)
  expect(refused.waits.has("w1:p1")).toBe(false)
  await refused.at(DUE + 300 * MINUTE)
  expect(refused.w.sent).toHaveLength(1)
})

test("the note names the day when it is not today", () => {
  expect(limitNote(new Date(2026, 11, 18, 9, 5).getTime(), START)).toBe("Usage limit reached. Goes on by itself on Fri 18 Dec at 09:05.")
})

function moving(change: { plan?: boolean; go?: boolean } = {}) {
  const calls = { go: [] as string[] }
  const flags = { plan: change.plan ?? true, go: change.go ?? true }
  const move = { plan: () => flags.plan, go: async (one: { paneId: string }) => (calls.go.push(one.paneId), flags.go) }
  return { calls, flags, move }
}

test("at its limit it moves to another account at once: the wait is over, nothing carried on later", async () => {
  const m = moving()
  const { w, waits, stop, at } = world([], START, { move: m.move })
  stop(1)
  await at(START + MINUTE)
  expect(m.calls.go).toEqual(["w1:p1"])
  expect([waits.has("w1:p1"), w.saved]).toEqual([false, []])
  await at(DUE + MINUTE)
  expect(w.sent).toEqual([])
  expect(m.calls.go).toEqual(["w1:p1"])
})

test("no room, or the move was refused: it waits as before, and a refusal is not retried", async () => {
  const none = moving({ plan: false })
  const a = world([], START, { move: none.move })
  a.stop(1)
  await a.at(START + MINUTE)
  expect(none.calls.go).toEqual([])
  expect(a.waits.has("w1:p1")).toBe(true)
  await a.at(DUE)
  expect(a.w.sent.map((one) => one.text)).toEqual([CARRY_ON_TEXT])
  const refused = moving({ go: false })
  const b = world([], START, { move: refused.move })
  b.stop(1)
  await b.at(START + MINUTE)
  await b.at(START + 2 * MINUTE)
  expect(refused.calls.go).toEqual(["w1:p1"])
  expect(b.waits.has("w1:p1")).toBe(true)
})

test("setting off, cancelled, paused or no move at all: it only waits", async () => {
  const off = moving()
  const a = world([], START, { move: off.move })
  a.w.on = false
  a.stop(1)
  await a.at(START + MINUTE)
  const paused = moving()
  const b = world([], START, { move: paused.move })
  b.w.paused = true
  b.stop(1)
  await b.at(START + MINUTE)
  const cancelled = moving()
  const c = world([], START, { move: cancelled.move })
  c.stop(1)
  await c.waits.cancel(c.w.saved[0]!.id)
  await c.at(START + MINUTE)
  expect([off.calls.go, paused.calls.go, cancelled.calls.go]).toEqual([[], [], []])
  const d = world()
  d.stop(1)
  await d.at(START + MINUTE)
  expect(d.waits.has("w1:p1")).toBe(true)
})

test("two looks at once start one move", async () => {
  const m = moving()
  const { waits, stop, w } = world([], START, { move: m.move })
  stop(1)
  w.now = START + MINUTE
  await Promise.all([waits.check(w.snapshot), waits.check(w.snapshot)])
  await waits.check(w.snapshot)
  expect(m.calls.go).toEqual(["w1:p1"])
})
