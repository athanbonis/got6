import Fastify from "fastify"
import { expect, test } from "vitest"
import { registerGateRoutes, type GateRouteDeps } from "../../src/server/gates/gateRoutes.js"

// The per-slot defaults are the owner's: the lead's calls are refused.
function setup() {
  const saved: unknown[] = []
  const app = Fastify()
  const gate = { defaults: () => ({}), setDefaults: async (value: unknown) => void saved.push(value) } as unknown as GateRouteDeps["gate"]
  registerGateRoutes(app, { gate, cards: {} as GateRouteDeps["cards"], poller: { current: () => null }, withFreshSnapshot: (async () => undefined) as unknown as GateRouteDeps["withFreshSnapshot"], isIdle: () => false, hasPr: () => false })
  return { app, saved }
}

test("the owner sets the defaults; the lead is refused", async () => {
  const { app, saved } = setup()
  const body = { settings: { tests: "both" } }
  expect((await app.inject({ method: "PUT", url: "/api/gate/defaults", payload: body, headers: { "x-got6-lead": "1" } })).statusCode).toBe(403)
  expect(saved).toEqual([])
  expect((await app.inject({ method: "PUT", url: "/api/gate/defaults", payload: body })).statusCode).toBe(204)
  expect(saved).toHaveLength(1)
  await app.close()
})
