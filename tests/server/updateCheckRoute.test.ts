import Fastify from "fastify"
import { expect, test } from "vitest"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"
import { createSelfUpdate } from "../../src/server/updates/selfUpdate.js"
import { registerUpdateRoutes } from "../../src/server/updates/updateRoutes.js"

type Outcome = { ok: true; available: boolean } | { ok: false; error: string }

function build(results: Outcome[]) {
  let clock = 1_000_000
  let calls = 0
  const updates = createSelfUpdate({
    mode: "app",
    buildId: "abc-1",
    channel: () => "stable",
    autoUpdate: () => false,
    check: async () => {
      const result = results[Math.min(calls++, results.length - 1)]
      return result.ok ? { ok: true, found: { channel: "stable", available: result.available, current: "v0.1.0", next: result.available ? "v0.2.0" : "v0.1.0" } } : result
    },
    apply: async () => ({ ok: true, changed: true }),
    restart: () => undefined,
    heldCount: () => 0,
    allIdle: () => false,
    deliver: async () => undefined,
    log: () => undefined,
    now: () => clock,
  })
  const app = Fastify()
  registerUpdateRoutes(app, updates)
  return { app, calls: () => calls, advance: (ms: number) => (clock += ms) }
}

test("the lead gets 403 and no check runs", async () => {
  const { app, calls } = build([{ ok: true, available: false }])
  try {
    expect((await app.inject({ method: "POST", url: "/api/update/check", headers: { [LEAD_HEADER]: "1" } })).statusCode).toBe(403)
    expect(calls()).toBe(0)
  } finally {
    await app.close()
  }
})

test("up to date, then found after the minute; inside the minute the last result returns", async () => {
  const { app, calls, advance } = build([{ ok: true, available: false }, { ok: true, available: true }])
  try {
    const first = await app.inject({ method: "POST", url: "/api/update/check" })
    expect(first.json()).toMatchObject({ available: false, current: "v0.1.0" })
    advance(30_000)
    const again = await app.inject({ method: "POST", url: "/api/update/check" })
    expect(again.statusCode).toBe(200)
    expect(again.json()).toMatchObject({ available: false })
    expect(calls()).toBe(1)
    advance(31_000)
    const later = await app.inject({ method: "POST", url: "/api/update/check" })
    expect(later.json()).toMatchObject({ available: true, next: "v0.2.0" })
    expect(calls()).toBe(2)
  } finally {
    await app.close()
  }
})

test("a failed check answers 502 with a message", async () => {
  const { app } = build([{ ok: false, error: "offline" }])
  try {
    const failed = await app.inject({ method: "POST", url: "/api/update/check" })
    expect(failed.statusCode).toBe(502)
    expect(failed.json()).toEqual({ error: "check_failed", message: "offline" })
  } finally {
    await app.close()
  }
})
