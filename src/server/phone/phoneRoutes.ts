import type { NetworkInterfaceInfo } from "node:os"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { isRecord } from "../../shared/guards.js"
import type { DeviceScope, PhoneAccessView, PhoneLeadView } from "../../shared/phone.js"
import { type HostSetup, isServeHostName, SERVE_PORTS } from "../../shared/phoneServe.js"
import type { DeviceGate } from "./deviceGate.js"
import { deviceCookieValue, PAIR_ROUTE, PHONE_LEAD_ROUTE, PHONE_ME_ROUTE, PHONE_PING_ROUTE } from "./deviceGate.js"
import { pickServePort, type ListenTarget } from "./deviceHost.js"
import { loopbackPortFree, type DeviceListener } from "./deviceListener.js"
import { scopeLabel, sessionEndsAt, sessionLimits, type PhoneConfig, type PhoneStore } from "./deviceStore.js"
import { readHostSetup } from "./hostSetup.js"
import { detectTailscale, pingServe, runTailscaleStatus, type PingFetch, type TailscaleStatusRunner } from "./tailscale.js"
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
  // Tailscale Serve mode: ports tried the first time, how a port is checked, the status read and the ping.
  servePorts?: readonly number[]
  portFree?: (port: number) => Promise<boolean>
  tailscale?: TailscaleStatusRunner
  // This PC's OS family and firewall, for the commands the setup screen shows.
  hostSetup?: () => Promise<HostSetup>
  ping?: PingFetch
  // A device was removed or lowered to Lead only: end its live streams and its pages' presence now.
  cut?: (deviceId: string) => void
}

// A setup check keeps the listener up this long, so Tailscale Serve has something to reach before any device.
export const CHECK_HOLD_MS = 60_000

// Whether the listener should run: on, and a paired device, an open code or a recent setup check.
export function listenerNeeded(state: { on: boolean; devices: number; codeOpen: boolean; checkUntil: number; now: number }): boolean {
  return state.on && (state.devices > 0 || state.codeOpen || state.now < state.checkUntil)
}

function sameTarget(a: ListenTarget, b: ListenTarget): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

// Secure behind Tailscale Serve (HTTPS); plain HTTP on a private address can't carry it.
function deviceCookie(name: string, token: string, maxAgeMs: number, secure: boolean): string {
  return `${name}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(maxAgeMs / 1000)}${secure ? "; Secure" : ""}`
}

// A scope from a request body; null when it is neither.
export function scopeOf(value: unknown): DeviceScope | null {
  return value === "lead" || value === "full" ? value : null
}

export interface PhoneAccess {
  // At start: listen again on the saved address if it is still on this machine; else turn off with a note.
  restore(): Promise<void>
  // Start or stop the listener to match the setting, devices and codes. Run now and then, as codes and sessions end.
  settle(): Promise<void>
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
    return {
      on: config.on,
      mode: config.mode,
      address: config.address,
      hostName: config.hostName,
      port: config.port,
      url: listener.expected()?.origin ?? null,
      note,
      addresses: addressChoices(deps.interfaces()).map(({ address, adapter, allowed: ok, why }) => ({ address, adapter, allowed: ok, why })),
      devices: store.devices().map((device) => ({ ...device, endsAt: sessionEndsAt(device) })),
      pairing: pairing.status(),
      pausedUntil: pairing.pausedUntil(),
      log: store.logs().slice(-20).reverse(),
    }
  }
  const check = (address: string): { ok: true } | { ok: false; error: string } => {
    if (deps.port() === null) return { ok: false, error: "not_ready" }
    if (!allowed(address)) return { ok: false, error: "bad_address" }
    if (!onThisMachine(address)) return { ok: false, error: "not_here" }
    return { ok: true }
  }
  const targetOf = (config: PhoneConfig): ListenTarget | null => {
    if (config.mode === "tailscale-serve") return config.hostName === null || config.port === null ? null : { mode: "tailscale-serve", hostName: config.hostName, port: config.port }
    const port = deps.port()
    if (config.address === null || port === null) return null
    return { mode: "address", address: config.address, port: deps.portFor ? deps.portFor(port) : port }
  }
  let checkUntil = 0
  const needed = (config: PhoneConfig): boolean => listenerNeeded({ on: config.on, devices: store.devices().length, codeOpen: pairing.status() !== null, checkUntil, now: deps.now() })
  // One at a time, so two callers never start two servers.
  let queue: Promise<unknown> = Promise.resolve()
  const sync = (config: PhoneConfig = store.config()): Promise<{ ok: true } | { ok: false; error: string }> => {
    const run = async (): Promise<{ ok: true } | { ok: false; error: string }> => {
      const want = needed(config) ? targetOf(config) : null
      const have = listener.target()
      if (want === null) {
        if (have !== null) await listener.stop()
        return config.on && needed(config) ? { ok: false, error: "not_ready" } : { ok: true }
      }
      if (have !== null && sameTarget(have, want)) return { ok: true }
      if (want.mode === "address") {
        const checked = check(want.address)
        if (!checked.ok) return checked
      }
      return listener.start(want)
    }
    const next = queue.then(run, run)
    queue = next.catch(() => undefined)
    return next
  }
  const settle = async (): Promise<void> => {
    const result = await sync()
    if (result.ok) return
    const text = `Devices can't reach Got6 now (${result.error}).`
    if (note !== text) store.log(text)
    note = text
  }
  // Requests after which the listener may stop; run once the reply is out, since it may be on that listener.
  const settleAfter = new WeakSet<FastifyRequest>()

  app.get("/api/phone", async (request, reply) => {
    if (!owner(request)) return reply.code(403).send({ error: "forbidden" })
    // On the desktop, the read also starts or stops the listener as codes and sessions end.
    if (desktop(request)) await settle()
    return view()
  })

  app.put("/api/phone", { bodyLimit: SMALL_BODY }, async (request, reply) => {
    if (!desktop(request)) return reply.code(403).send({ error: "forbidden" })
    const body = isRecord(request.body) ? request.body : {}
    if (typeof body.on !== "boolean") return reply.code(400).send({ error: "bad_body" })
    // Saved first, then stopped in turn: a read in between never starts it again.
    if (!body.on) {
      pairing.cancel()
      await store.setConfig({ ...store.config(), on: false })
      await sync()
      store.log("phone access turned off")
      note = null
      return view()
    }
    const before = store.config()
    let next: PhoneConfig
    if (body.mode === "tailscale-serve") {
      if (!isServeHostName(body.hostName)) return reply.code(400).send({ error: "bad_host_name" })
      // The port is picked once and kept, since the owner's `tailscale serve` command points at it.
      const port = before.port ?? (await pickServePort(deps.servePorts ?? SERVE_PORTS, deps.portFree ?? loopbackPortFree))
      if (port === null) return reply.code(409).send({ error: "in_use" })
      next = { ...before, on: true, mode: "tailscale-serve", hostName: body.hostName, port }
    } else if (body.mode === undefined || body.mode === "address") {
      if (typeof body.address !== "string") return reply.code(400).send({ error: "bad_address" })
      const checked = check(body.address)
      if (!checked.ok) return reply.code(checked.error === "bad_address" ? 400 : 409).send({ error: checked.error })
      next = { ...before, on: true, mode: "address", address: body.address, adapter: adapterOf(body.address) }
    } else return reply.code(400).send({ error: "bad_mode" })
    const moved = before.mode !== next.mode || before.address !== next.address || before.hostName !== next.hostName
    // A code's link names the old place.
    if (moved) pairing.cancel()
    // Saved before the start, so a read during it never goes back to the old setting.
    await store.setConfig(next)
    const started = await sync()
    if (!started.ok) {
      await store.setConfig(before)
      await sync()
      return reply.code(started.error === "bad_address" ? 400 : 409).send({ error: started.error })
    }
    note = null
    store.log(next.mode === "tailscale-serve" ? `device access on for https://${next.hostName} (127.0.0.1:${next.port})` : `phone access on at ${next.address}`)
    return view()
  })

  app.post("/api/phone/pairing", { bodyLimit: SMALL_BODY }, async (request, reply) => {
    if (!desktop(request)) return reply.code(403).send({ error: "forbidden" })
    const body = isRecord(request.body) ? request.body : {}
    const scope = body.scope === undefined ? "lead" : scopeOf(body.scope)
    if (scope === null) return reply.code(400).send({ error: "bad_scope" })
    if (!store.config().on) return reply.code(409).send({ error: "not_listening" })
    const started = pairing.start(scope)
    // An open code is a reason to listen.
    const listening = await sync()
    const origin = listener.expected()?.origin
    if (!listening.ok || origin === undefined) {
      pairing.cancel()
      return reply.code(409).send({ error: listening.ok ? "not_listening" : listening.error })
    }
    // The code rides after # in the link, so it is never in a request line or a log.
    // url: the older "/#pair=" form the current page reads; pairUrl: the "/pair#" page.
    return { code: started.code, expiresAt: started.expiresAt, scope: started.scope, pairUrl: `${origin}/pair#${started.code}`, url: `${origin}/#pair=${started.code}`, tries: CODE_WRONG_MAX }
  })

  app.delete("/api/phone/pairing", async (request, reply) => {
    if (!desktop(request)) return reply.code(403).send({ error: "forbidden" })
    pairing.cancel()
    settleAfter.add(request)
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
    settleAfter.add(request)
    if (removed === null) return reply.code(404).send({ error: "not_found" })
    deps.cut?.(removed.id)
    return view()
  })

  app.delete("/api/phone/devices", async (request, reply) => {
    if (!owner(request)) return reply.code(403).send({ error: "forbidden" })
    const ids = store.devices().map((device) => device.id)
    await store.removeAll()
    for (const id of ids) deps.cut?.(id)
    settleAfter.add(request)
    return view()
  })

  // Read-only: `tailscale status --json`, to prefill the setup screen.
  app.get("/api/phone/tailscale", async (request, reply) => {
    if (!desktop(request)) return reply.code(403).send({ error: "forbidden" })
    const [info, host] = await Promise.all([detectTailscale(deps.tailscale ?? runTailscaleStatus), (deps.hostSetup ?? (() => readHostSetup(process.platform)))()])
    return { ...info, host }
  })

  // Does https://<name> reach this listener through Tailscale Serve? Holds the listener up for a minute.
  app.get("/api/phone/health", async (request, reply) => {
    if (!desktop(request)) return reply.code(403).send({ error: "forbidden" })
    const config = store.config()
    if (!config.on || config.mode !== "tailscale-serve" || config.hostName === null) return reply.code(409).send({ error: "not_serve" })
    const url = `https://${config.hostName}`
    checkUntil = deps.now() + CHECK_HOLD_MS
    const listening = await sync()
    if (!listening.ok) return { url, reachable: false, error: listening.error }
    return { url, reachable: await (deps.ping ?? pingServe)(`${url}${PHONE_PING_ROUTE}`) }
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
    // A used or ended code may leave nothing to listen for.
    settleAfter.add(request)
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
    reply.header("set-cookie", deviceCookie(gate.cookieName, token, sessionLimits(device.scope).maxAgeMs, gate.secure()))
    return { name: device.name, scope: device.scope }
  })

  app.get(PHONE_ME_ROUTE, async (request, reply) => {
    if (!onPhone(request, reply)) return reply
    const device = gate.deviceOf(request)
    if (device === null) return reply.code(401).send({ error: "signed_out" })
    // The same token, kept as long as this scope's session can last from pairing.
    const token = deviceCookieValue(request.headers.cookie, gate.cookieName)
    if (token !== null) reply.header("set-cookie", deviceCookie(gate.cookieName, token, Math.max(0, device.pairedAt + sessionLimits(device.scope).maxAgeMs - deps.now()), gate.secure()))
    return { name: device.name, scope: device.scope, pairedAt: device.pairedAt, endsAt: sessionEndsAt({ ...device, lastSeen: deps.now() }) }
  })

  app.get(PHONE_LEAD_ROUTE, async () => deps.lead())

  // Open, no data: the desktop's setup check reaches it through Tailscale Serve and the gate's Host rule.
  app.get(PHONE_PING_ROUTE, async (request, reply) => {
    if (!onPhone(request, reply)) return reply
    return { ok: true }
  })

  // An allowed request moves the device's last-seen on; a refused one does not.
  app.addHook("onResponse", async (request, reply) => {
    const device = gate.deviceOf(request)
    if (device !== null && reply.statusCode < 400) store.touch(device.id, gate.ipOf(request))
    if (settleAfter.has(request)) void settle()
  })

  app.addHook("onClose", async () => listener.stop())

  return {
    async restore() {
      const config = store.config()
      if (!config.on) return
      const off = async (text: string): Promise<void> => {
        await store.setConfig({ ...config, on: false })
        note = text
        store.log(note)
      }
      if (config.mode === "tailscale-serve") {
        if (config.hostName === null || config.port === null) return off("Device access is off: the Tailscale name or port is missing. Set it up again.")
      } else {
        if (config.address === null) return
        // The same address on another adapter is likely another network (a hotel, a phone hotspot): stay off.
        const now = adapterOf(config.address)
        if (config.adapter === null || now !== config.adapter) {
          return off(`Phone access is off: ${config.address} was on ${config.adapter ?? "an unknown adapter"}, now ${now ?? "on none"}. Turn it on again if this network is yours.`)
        }
      }
      const started = await sync()
      if (started.ok) return
      const place = config.mode === "tailscale-serve" ? `127.0.0.1:${config.port}` : config.address
      await off(`Phone access is off: ${place} is not usable on this computer now (${started.error}).`)
    },
    settle,
  }
}
