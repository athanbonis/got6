import type { NetworkInterfaceInfo } from "node:os"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { isRecord } from "../../shared/guards.js"
import type { DeviceScope, PhoneAccessView, PhoneLeadView } from "../../shared/phone.js"
import type { DeviceGate } from "./deviceGate.js"
import { deviceCookieValue, PAIR_ROUTE, PHONE_LEAD_ROUTE, PHONE_ME_ROUTE } from "./deviceGate.js"
import type { DeviceListener } from "./deviceListener.js"
import { scopeLabel, sessionEndsAt, sessionLimits, type PhoneStore } from "./deviceStore.js"
import { fromLead } from "../core/leadHeader.js"
import type { Pairing } from "./pairing.js"
import { CODE_WRONG_MAX } from "./pairing.js"
import { addressChoices, isAllowedAddress } from "./privateAddress.js"
import { stringParam } from "../core/requestParams.js"

const SMALL_BODY = 1024

export interface PhoneAccessDeps {
  store: PhoneStore
  pairing: Pairing
  listener: DeviceListener
  gate: DeviceGate
  // This machine's addresses; os.networkInterfaces in real use.
  interfaces: () => NodeJS.Dict<NetworkInterfaceInfo[]>
  // The desktop listener's port; the phone listener uses the same one.
  port: () => number | null
  // Tests only: a loopback address and another port, so two listeners fit on one machine.
  allowAddress?: (address: string) => boolean
  portFor?: (port: number) => number
  lead: () => PhoneLeadView
  now: () => number
  // A device was removed or lowered to Lead only: end its live streams and its pages' presence now.
  cut?: (deviceId: string) => void
}

function deviceCookie(name: string, token: string, maxAgeMs: number): string {
  return `${name}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(maxAgeMs / 1000)}`
}

// A scope from a request body; null when it is neither.
export function scopeOf(value: unknown): DeviceScope | null {
  return value === "lead" || value === "full" ? value : null
}

export interface PhoneAccess {
  // At start: listen again on the saved address if it is still on this machine; else turn off with a note.
  restore(): Promise<void>
}

// Settings > Phone (desktop only) and the phone's own few routes. The device gate decides which listener may reach which.
export function registerPhoneRoutes(app: FastifyInstance, deps: PhoneAccessDeps): PhoneAccess {
  const { store, pairing, listener, gate } = deps
  let note: string | null = null
  const allowed = deps.allowAddress ?? isAllowedAddress
  const onThisMachine = (address: string): boolean => addressChoices(deps.interfaces()).some((row) => row.address === address) || deps.allowAddress !== undefined
  // The adapter an address is on now, internal ones included; null when none.
  const adapterOf = (address: string): string | null => {
    for (const [name, infos] of Object.entries(deps.interfaces())) if ((infos ?? []).some((info) => (info.address.split("%")[0] ?? info.address) === address)) return name
    return null
  }
  const desktop = (request: FastifyRequest): boolean => !gate.isDevice(request.raw) && !fromLead(request)
  // The desktop or a Full access device: may see and remove devices, so a lost one can be removed from another.
  const owner = (request: FastifyRequest): boolean => desktop(request) || (gate.isDevice(request.raw) && gate.deviceOf(request)?.scope === "full" && !fromLead(request))
  const view = (): PhoneAccessView => {
    const config = store.config()
    const bound = listener.host()
    return {
      on: config.on,
      address: config.address,
      url: bound === null ? null : `http://${bound}`,
      note,
      addresses: addressChoices(deps.interfaces()).map(({ address, adapter, allowed: ok, why }) => ({ address, adapter, allowed: ok, why })),
      devices: store.devices().map((device) => ({ ...device, endsAt: sessionEndsAt(device) })),
      pairing: pairing.status(),
      pausedUntil: pairing.pausedUntil(),
      log: store.logs().slice(-20).reverse(),
    }
  }
  const listen = async (address: string): Promise<{ ok: true } | { ok: false; error: string }> => {
    const port = deps.port()
    if (port === null) return { ok: false, error: "not_ready" }
    if (!allowed(address)) return { ok: false, error: "bad_address" }
    if (!onThisMachine(address)) return { ok: false, error: "not_here" }
    return listener.start(address, deps.portFor ? deps.portFor(port) : port)
  }

  app.get("/api/phone", async (request, reply) => (owner(request) ? view() : reply.code(403).send({ error: "forbidden" })))

  app.put("/api/phone", { bodyLimit: SMALL_BODY }, async (request, reply) => {
    if (!desktop(request)) return reply.code(403).send({ error: "forbidden" })
    const body = isRecord(request.body) ? request.body : {}
    if (typeof body.on !== "boolean") return reply.code(400).send({ error: "bad_body" })
    if (!body.on) {
      await listener.stop()
      pairing.cancel()
      await store.setConfig({ ...store.config(), on: false })
      store.log("phone access turned off")
      note = null
      return view()
    }
    if (typeof body.address !== "string") return reply.code(400).send({ error: "bad_address" })
    const started = await listen(body.address)
    if (!started.ok) return reply.code(started.error === "bad_address" ? 400 : 409).send({ error: started.error })
    await store.setConfig({ on: true, address: body.address, adapter: adapterOf(body.address) })
    note = null
    store.log(`phone access on at ${listener.host() ?? body.address}`)
    return view()
  })

  app.post("/api/phone/pairing", { bodyLimit: SMALL_BODY }, async (request, reply) => {
    if (!desktop(request)) return reply.code(403).send({ error: "forbidden" })
    const body = isRecord(request.body) ? request.body : {}
    const scope = body.scope === undefined ? "lead" : scopeOf(body.scope)
    if (scope === null) return reply.code(400).send({ error: "bad_scope" })
    const bound = listener.host()
    if (bound === null) return reply.code(409).send({ error: "not_listening" })
    const started = pairing.start(scope)
    // The code rides after # in the link, so it is never in a request line or a log.
    // url: the older "/#pair=" form the current page reads; pairUrl: the "/pair#" page.
    return { code: started.code, expiresAt: started.expiresAt, scope: started.scope, pairUrl: `http://${bound}/pair#${started.code}`, url: `http://${bound}/#pair=${started.code}`, tries: CODE_WRONG_MAX }
  })

  app.delete("/api/phone/pairing", async (request, reply) => {
    if (!desktop(request)) return reply.code(403).send({ error: "forbidden" })
    pairing.cancel()
    return reply.code(204).send()
  })

  app.patch("/api/phone/devices/:id", { bodyLimit: SMALL_BODY }, async (request, reply) => {
    if (!desktop(request)) return reply.code(403).send({ error: "forbidden" })
    const scope = scopeOf(isRecord(request.body) ? request.body.scope : undefined)
    if (scope === null) return reply.code(400).send({ error: "bad_scope" })
    const device = await store.setScope(stringParam(request, "id"), scope)
    if (device === null) return reply.code(404).send({ error: "not_found" })
    if (device.scope === "lead") deps.cut?.(device.id)
    return { device }
  })

  app.delete("/api/phone/devices/:id", async (request, reply) => {
    if (!owner(request)) return reply.code(403).send({ error: "forbidden" })
    const removed = await store.remove(stringParam(request, "id"))
    if (removed === null) return reply.code(404).send({ error: "not_found" })
    deps.cut?.(removed.id)
    return view()
  })

  app.delete("/api/phone/devices", async (request, reply) => {
    if (!owner(request)) return reply.code(403).send({ error: "forbidden" })
    const ids = store.devices().map((device) => device.id)
    await store.removeAll()
    for (const id of ids) deps.cut?.(id)
    return view()
  })

  // The phone's side. Only on the phone listener; the gate has already checked Host, Origin and the app header.
  const onPhone = (request: FastifyRequest, reply: FastifyReply): boolean => {
    if (gate.isDevice(request.raw)) return true
    void reply.code(404).send({ error: "not_found" })
    return false
  }

  app.post(PAIR_ROUTE, { bodyLimit: SMALL_BODY }, async (request, reply) => {
    if (!onPhone(request, reply)) return reply
    const ip = gate.ipOf(request)
    const body = isRecord(request.body) ? request.body : {}
    const code = typeof body.code === "string" ? body.code.slice(0, 64) : ""
    const result = pairing.redeem(code, ip)
    if (!result.ok) {
      gate.limiter.hit(ip)
      if (result.error === "paused") return reply.code(429).send({ error: "paused", until: result.until })
      // Wrong, used up or no code: one reply, so a prober can't tell a code is live.
      store.log(`pairing refused from ${ip} on ${gate.listenerName()}`)
      if (result.pauses === "address") store.log(`paused pairing for ${ip} for an hour after failed codes`)
      if (result.pauses === "all") store.log(`paused pairing for everyone for an hour after failed codes from many addresses`)
      return reply.code(401).send({ error: "wrong_code" })
    }
    const { device, token } = await store.add(typeof body.name === "string" ? body.name : "", ip, result.scope)
    store.log(`paired "${device.name}" with ${scopeLabel(device.scope)} from ${ip} on ${gate.listenerName()}`)
    // Sessions are checked on the server; the cookie lasts only as long as the scope's longest session could.
    // A later scope change reaches the cookie at the device's next GET /api/phone/me.
    reply.header("set-cookie", deviceCookie(gate.cookieName, token, sessionLimits(device.scope).maxAgeMs))
    return { name: device.name, scope: device.scope }
  })

  app.get(PHONE_ME_ROUTE, async (request, reply) => {
    if (!onPhone(request, reply)) return reply
    const device = gate.deviceOf(request)
    if (device === null) return reply.code(401).send({ error: "signed_out" })
    // The same token, kept as long as this scope's session can last from pairing.
    const token = deviceCookieValue(request.headers.cookie, gate.cookieName)
    if (token !== null) reply.header("set-cookie", deviceCookie(gate.cookieName, token, Math.max(0, device.pairedAt + sessionLimits(device.scope).maxAgeMs - deps.now())))
    return { name: device.name, scope: device.scope, pairedAt: device.pairedAt, endsAt: sessionEndsAt({ ...device, lastSeen: deps.now() }) }
  })

  app.get(PHONE_LEAD_ROUTE, async () => deps.lead())

  // An allowed request moves the device's last-seen on; a refused one does not.
  app.addHook("onResponse", async (request, reply) => {
    const device = gate.deviceOf(request)
    if (device !== null && reply.statusCode < 400) store.touch(device.id, gate.ipOf(request))
  })

  app.addHook("onClose", async () => listener.stop())

  return {
    async restore() {
      const config = store.config()
      if (!config.on || config.address === null) return
      // The same address on another adapter is likely another network (a hotel, a phone hotspot): stay off.
      const now = adapterOf(config.address)
      if (config.adapter === null || now !== config.adapter) {
        await store.setConfig({ ...config, on: false })
        note = `Phone access is off: ${config.address} was on ${config.adapter ?? "an unknown adapter"}, now ${now ?? "on none"}. Turn it on again if this network is yours.`
        store.log(note)
        return
      }
      const started = await listen(config.address)
      if (started.ok) return
      await store.setConfig({ ...config, on: false })
      note = `Phone access is off: ${config.address} is not usable on this computer now (${started.error}).`
      store.log(note)
    },
  }
}
