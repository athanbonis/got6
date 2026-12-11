import { expect, test } from "vitest"
import { createSelfUpdate, type ApplyResult, type CheckResult, type SelfUpdateDeps } from "../../src/server/updates/selfUpdate.js"
import type { UpdateChannel, UpdateMode, UpdateSource } from "../../src/shared/update.js"
import { sampleSnapshot } from "./fakes.js"

const FOUND: CheckResult = { ok: true, found: { channel: "stable", available: true, current: "v1.0.0", next: "v1.1.0" } }

function harness(opts: { note?: string; source?: UpdateSource; mode?: UpdateMode; auto?: boolean; check?: CheckResult; apply?: ApplyResult } = {}) {
  let channel: UpdateChannel = "stable"
  let idle = false
  let held = 0
  const calls = { restart: 0, deliver: 0, apply: [] as UpdateChannel[], checks: [] as UpdateChannel[] }
  const logs: string[] = []
  let check = opts.check ?? FOUND
  const deps: SelfUpdateDeps = {
    mode: opts.mode ?? "app",
    buildId: "abc123-1",
    ...(opts.note === undefined ? {} : { note: opts.note }),
    ...(opts.source === undefined ? {} : { source: opts.source }),
    channel: () => channel,
    autoUpdate: () => opts.auto ?? false,
    check: async (asked) => {
      calls.checks.push(asked)
      return check
    },
    apply: async (asked) => {
      calls.apply.push(asked)
      return opts.apply ?? { ok: true, changed: true }
    },
    restart: () => void calls.restart++,
    heldCount: () => held,
    allIdle: () => idle,
    deliver: async () => void calls.deliver++,
    log: (line) => void logs.push(line),
  }
  const updates = createSelfUpdate(deps)
  return {
    updates,
    calls,
    logs,
    setIdle: (value: boolean) => (idle = value),
    setHeld: (value: number) => (held = value),
    setChannel: (value: UpdateChannel) => (channel = value),
    setCheck: (value: CheckResult) => (check = value),
  }
}

test("update when idle: waits while anything runs, holds prompts, then updates and restarts", async () => {
  const h = harness()
  await h.updates.checkNow()
  expect(h.updates.view()).toMatchObject({ available: true, current: "v1.0.0", next: "v1.1.0", phase: "idle", mode: "app" })
  expect(h.updates.schedule()).toBe("ok")
  expect(h.updates.holding()).toBe(true)
  h.setHeld(2)
  h.updates.tick(sampleSnapshot())
  expect(h.calls.apply).toEqual([])
  expect(h.calls.deliver).toBe(0)
  expect(h.updates.view()).toMatchObject({ phase: "waiting", held: 2 })
  h.setIdle(true)
  h.updates.tick(sampleSnapshot())
  expect(h.updates.view().phase).toBe("updating")
  await h.updates.settled()
  expect(h.calls.apply).toEqual(["stable"])
  expect(h.calls.restart).toBe(1)
  expect(h.updates.view().phase).toBe("restarting")
  // Held prompts stay on disk for the new version.
  h.updates.tick(sampleSnapshot())
  expect(h.calls.deliver).toBe(0)
})

test("a failed update stays on the old version, shows the error and lets held prompts go", async () => {
  const h = harness({ apply: { ok: false, error: "pnpm build failed" } })
  await h.updates.checkNow()
  h.updates.schedule()
  h.setHeld(1)
  h.setIdle(true)
  h.updates.tick(sampleSnapshot())
  await h.updates.settled()
  expect(h.calls.restart).toBe(0)
  expect(h.updates.view()).toMatchObject({ phase: "failed", error: "pnpm build failed" })
  expect(h.updates.holding()).toBe(false)
  h.updates.tick(sampleSnapshot())
  expect(h.calls.deliver).toBe(1)
  expect(h.updates.cancel()).toBe(true)
  expect(h.updates.view()).toMatchObject({ phase: "idle", error: null })
})

test("auto update starts by itself, but not again for a version that failed", async () => {
  const h = harness({ auto: true, apply: { ok: false, error: "no" } })
  await h.updates.checkNow()
  h.updates.tick(sampleSnapshot())
  expect(h.updates.view().phase).toBe("waiting")
  h.setIdle(true)
  h.updates.tick(sampleSnapshot())
  await h.updates.settled()
  h.updates.cancel()
  h.updates.tick(sampleSnapshot())
  expect(h.updates.view().phase).toBe("idle")
  expect(h.calls.apply).toHaveLength(1)
})

test("only a supervised terminal run updates itself", async () => {
  for (const mode of ["manual"] as const) {
    const h = harness({ mode, auto: true })
    await h.updates.checkNow()
    expect(h.updates.schedule()).toBe("not_supported")
    h.setIdle(true)
    h.updates.tick(sampleSnapshot())
    expect(h.updates.view()).toMatchObject({ phase: "idle", available: true, mode })
  }
})

test("nothing to update, cancel, and busy", async () => {
  const h = harness({ check: { ok: true, found: { channel: "stable", available: false, current: "v1.1.0", next: "v1.1.0" } } })
  expect(h.updates.schedule()).toBe("none")
  await h.updates.checkNow()
  expect(h.updates.schedule()).toBe("none")
  h.setCheck(FOUND)
  await h.updates.checkNow()
  expect(h.updates.schedule()).toBe("ok")
  expect(h.updates.cancel()).toBe(true)
  expect(h.updates.holding()).toBe(false)
  expect(h.updates.cancel()).toBe(false)
})

test("an already current checkout ends without a restart", async () => {
  const h = harness({ apply: { ok: true, changed: false } })
  await h.updates.checkNow()
  h.updates.schedule()
  h.setIdle(true)
  h.updates.tick(sampleSnapshot())
  await h.updates.settled()
  expect(h.calls.restart).toBe(0)
  expect(h.updates.view()).toMatchObject({ phase: "idle", available: false })
})

test("a failed check is quiet: keeps the last result and logs", async () => {
  const h = harness()
  await h.updates.checkNow()
  h.setCheck({ ok: false, error: "git fetch failed: offline" })
  await h.updates.checkNow()
  expect(h.updates.view().available).toBe(true)
  expect(h.logs).toEqual(["Update check failed: git fetch failed: offline"])
})

test("a channel change checks again; waiting ends when the new channel has nothing", async () => {
  const h = harness()
  await h.updates.checkNow()
  h.updates.schedule()
  h.setChannel("latest")
  h.setCheck({ ok: true, found: { channel: "latest", available: false, current: "abc", next: "abc" } })
  // The stable result says nothing about latest.
  expect(h.updates.view().available).toBe(false)
  h.updates.tick(sampleSnapshot())
  await Promise.resolve()
  await Promise.resolve()
  expect(h.calls.checks).toEqual(["stable", "latest"])
  h.updates.tick(sampleSnapshot())
  expect(h.updates.view().phase).toBe("idle")
})

test("held prompts are delivered one tick at a time when nothing holds them", async () => {
  const h = harness()
  h.updates.tick(sampleSnapshot())
  expect(h.calls.deliver).toBe(0)
  h.setHeld(1)
  h.updates.tick(sampleSnapshot())
  expect(h.calls.deliver).toBe(1)
})

test("the view carries the start note when there is one, and nothing when there is not", () => {
  expect(harness({ note: "Still using ~/.got6." }).updates.view().note).toBe("Still using ~/.got6.")
  expect("note" in harness().updates.view()).toBe(false)
})

test("the view says how Got6 was installed, and only when known", () => {
  expect(harness({ source: "npm", mode: "manual" }).updates.view()).toMatchObject({ source: "npm", mode: "manual" })
  expect(harness().updates.view()).not.toHaveProperty("source")
})
