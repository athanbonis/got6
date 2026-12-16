import Fastify from "fastify"
import { expect, test } from "vitest"
import type { DeviceGate } from "../../src/server/phone/deviceGate.js"
import type { ListenTarget } from "../../src/server/phone/deviceHost.js"
import { deviceOrigin } from "../../src/server/phone/deviceHost.js"
import type { DeviceListener } from "../../src/server/phone/deviceListener.js"
import { createPhoneStore } from "../../src/server/phone/deviceStore.js"
import { createPairing } from "../../src/server/phone/pairing.js"
import { registerPhoneRoutes } from "../../src/server/phone/phoneRoutes.js"

// Starts and stops that take a while, so a desktop read can land in the middle of a change. No sockets.

const NAME = "studio-pc.tail4c2e.ts.net"
const OTHER = "other-pc.tail4c2e.ts.net"
const device = { id: "d1", name: "Pixel", tokenHash: "a".repeat(64), pairedAt: 1, lastSeen: 1, lastIp: "127.0.0.1", scope: "lead" }

function slowListener(): DeviceListener {
  let asked: ListenTarget | null = null
  const later = () => new Promise((resolve) => setTimeout(resolve, 20))
  return {
    isDevice: () => false,
    expected: () => (asked === null ? null : deviceOrigin(asked, asked.port)),
    host: () => null,
    listening: () => (asked === null ? null : { address: "127.0.0.1", port: asked.port }),
    target: () => asked,
    async start(target) {
      asked = null
      await later()
      asked = { ...target }
      return { ok: true }
    },
    async stop() {
      asked = null
      await later()
    },
  }
}

async function setup() {
  const store = createPhoneStore({ file: null, now: () => 1000, initial: JSON.stringify({ on: true, mode: "tailscale-serve", hostName: NAME, port: 4590, devices: [device] }) })
  const listener = slowListener()
  const gate = { isDevice: () => false, deviceOf: () => null, ipOf: () => "127.0.0.1", listenerName: () => "", cookieName: "c", secure: () => true } as unknown as DeviceGate
  const app = Fastify()
  const phone = registerPhoneRoutes(app, { store, pairing: createPairing(() => 1000), listener, gate, interfaces: () => ({}), port: () => 4517, lead: () => ({}) as never, now: () => 1000 })
  await phone.restore()
  expect(listener.target()?.mode).toBe("tailscale-serve")
  return { app, listener, store }
}

const read = (app: ReturnType<typeof Fastify>) => app.inject({ method: "GET", url: "/api/phone" })

test("a desktop read during turning off never starts the listener again", async () => {
  const { app, listener, store } = await setup()
  const put = app.inject({ method: "PUT", url: "/api/phone", payload: { on: false } })
  await new Promise((resolve) => setTimeout(resolve, 5))
  await Promise.all([put, read(app)])
  expect(store.config().on).toBe(false)
  expect(listener.target()).toBeNull()
})

test("a desktop read during a name change never puts the old name back", async () => {
  const { app, listener, store } = await setup()
  const put = app.inject({ method: "PUT", url: "/api/phone", payload: { on: true, mode: "tailscale-serve", hostName: OTHER } })
  await new Promise((resolve) => setTimeout(resolve, 5))
  await Promise.all([put, read(app)])
  expect(store.config().hostName).toBe(OTHER)
  expect(listener.target()).toMatchObject({ hostName: OTHER })
})
