import Fastify from "fastify"
import { expect, test } from "vitest"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"
import { createSelfUpdate } from "../../src/server/updates/selfUpdate.js"
import { registerUpdateRoutes } from "../../src/server/updates/updateRoutes.js"
import type { UpdateMode } from "../../src/shared/update.js"

async function build(mode: UpdateMode = "app", available = true) {
  const updates = createSelfUpdate({
    mode,
    buildId: "abc-1",
    channel: () => "stable",
    autoUpdate: () => false,
    check: async () => ({ ok: true, found: { channel: "stable", available, current: "v1.0.0", next: "v1.1.0" } }),
    apply: async () => ({ ok: true, changed: true }),
    restart: () => undefined,
    heldCount: () => 0,
    allIdle: () => false,
    deliver: async () => undefined,
    log: () => undefined,
  })
  await updates.checkNow()
  const app = Fastify()
  registerUpdateRoutes(app, updates)
  await app.ready()
  return app
}

test("the owner schedules and cancels an update; the lead may not", async () => {
  const app = await build()
  try {
    expect((await app.inject({ method: "POST", url: "/api/update", headers: { [LEAD_HEADER]: "1" } })).statusCode).toBe(403)
    expect((await app.inject({ method: "POST", url: "/api/update/cancel", headers: { [LEAD_HEADER]: "1" } })).statusCode).toBe(403)
    const scheduled = await app.inject({ method: "POST", url: "/api/update" })
    expect(scheduled.statusCode).toBe(200)
    expect(scheduled.json()).toMatchObject({ phase: "waiting", next: "v1.1.0" })
    const cancelled = await app.inject({ method: "POST", url: "/api/update/cancel" })
    expect(cancelled.json()).toMatchObject({ phase: "idle" })
    expect((await app.inject({ method: "POST", url: "/api/update/cancel" })).statusCode).toBe(409)
    expect((await app.inject({ method: "GET", url: "/api/update" })).json()).toMatchObject({ available: true, buildId: "abc-1" })
  } finally {
    await app.close()
  }
})

test("refused when there is nothing to update or Got6 cannot restart itself", async () => {
  const none = await build("app", false)
  const manual = await build("manual")
  try {
    expect((await none.inject({ method: "POST", url: "/api/update" })).json()).toEqual({ error: "none" })
    const refused = await manual.inject({ method: "POST", url: "/api/update" })
    expect(refused.statusCode).toBe(409)
    expect(refused.json()).toEqual({ error: "not_supported" })
  } finally {
    await none.close()
    await manual.close()
  }
})
