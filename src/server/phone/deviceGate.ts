import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import type { IncomingMessage } from "node:http"
import type { DeviceListener } from "./deviceListener.js"
import type { DeviceView, PhoneStore } from "./deviceStore.js"
import { pageCsp } from "../core/pageCsp.js"
import { KIT_CSS_PATH, KIT_TEMPLATE_ROUTE } from "../kit/kitAssets.js"
import { PUBLIC_FILES } from "../core/publicFiles.js"
import { isSameOrigin } from "../core/sameOrigin.js"
import { EVENTS_ROUTE } from "../../shared/liveEvents.js"
import { isFullRoute } from "./fullAccess.js"
import { isHostOnly } from "./hostOnly.js"

// The rules for requests that arrived on the phone listener. Desktop (loopback) rules are not touched here.

export const PAIR_ROUTE = "/api/phone/pair"
export const PHONE_ME_ROUTE = "/api/phone/me"
export const PHONE_LEAD_ROUTE = "/api/phone/lead"
// Answers { ok: true } and nothing else, so the desktop can check the HTTPS name reaches this listener.
export const PHONE_PING_ROUTE = "/api/phone/ping"
// A preview file on the phone listener (previews/devicePreviewRoute.ts).
export const PREVIEW_FILE_ROUTE = "/p/:token/*"
// The page a pairing link opens ("/pair#CODE"): the same phone page as "/".
export const PAIR_PAGE_ROUTE = "/pair"

interface DeviceRule {
  method: "GET" | "POST"
  route: string
  // Reachable before pairing: the page, its files and the pairing call.
  open: boolean
  // The page or a static file, which may be opened directly.
  page?: boolean
  // A preview file: the link's token is the key and a sandboxed page's requests arrive as cross-site, so no same-origin check.
  // The exact Host and the Funnel refusal still apply.
  capability?: boolean
}

// Everything a phone may reach. Any other route is 403 there, including routes added later.
export const DEVICE_ROUTES: readonly DeviceRule[] = [
  { method: "GET", route: "/", open: true, page: true },
  { method: "GET", route: PAIR_PAGE_ROUTE, open: true, page: true },
  { method: "GET", route: "/*", open: true, page: true },
  ...[...PUBLIC_FILES].map((file): DeviceRule => ({ method: "GET", route: `/${file}`, open: true, page: true })),
  // The artifact kit: nothing private, so a phone page or preview loads it before and after pairing.
  { method: "GET", route: KIT_CSS_PATH, open: true, page: true },
  { method: "GET", route: KIT_TEMPLATE_ROUTE, open: true, page: true },
  { method: "GET", route: PREVIEW_FILE_ROUTE, open: true, capability: true },
  { method: "POST", route: PAIR_ROUTE, open: true },
  { method: "GET", route: PHONE_PING_ROUTE, open: true },
  { method: "GET", route: PHONE_ME_ROUTE, open: false },
  { method: "GET", route: PHONE_LEAD_ROUTE, open: false },
  // To the lead only: the route refuses any other agent for a device.
  { method: "POST", route: "/api/messages", open: false },
  { method: "POST", route: "/api/lead-desk/job", open: false },
  { method: "POST", route: "/api/lead-desk/decisions/:id/answer", open: false },
  { method: "POST", route: "/api/lead-desk/decisions/:id/to-lead", open: false },
  { method: "POST", route: "/api/lead-desk/decisions/:id/dismiss", open: false },
  // The lead's own artifacts only: the route refuses every other one for a Lead-only device.
  { method: "GET", route: "/api/artifacts/:id", open: false },
]

export function deviceRule(method: string, route: string | undefined): DeviceRule | null {
  if (route === undefined) return null
  const asked = method === "HEAD" ? "GET" : method
  return DEVICE_ROUTES.find((rule) => rule.method === asked && rule.route === route) ?? null
}

// A route a Full access device may never reach. "*": any method.
export interface DeniedRoute {
  method: string
  route: string
}

// Phone routes that stay on the desktop, so a device can't raise itself or pair others.
// The full deny-list (with the hook and token routes) is FULL_DENIED_ROUTES in http/sessionGate.ts.
export const DESKTOP_ONLY_PHONE_ROUTES: readonly DeniedRoute[] = [
  { method: "PUT", route: "/api/phone" },
  { method: "POST", route: "/api/phone/pairing" },
  { method: "DELETE", route: "/api/phone/pairing" },
  { method: "PATCH", route: "/api/phone/devices/:id" },
  { method: "GET", route: "/api/phone/tailscale" },
  { method: "GET", route: "/api/phone/health" },
]

// Account sign-in and login folders on this computer (docs/invariants.md, 17): the owner's desktop page only.
// The terminal sign-in is in HOST_ONLY_ROUTES (hostOnly.ts).
export const DESKTOP_ONLY_ACCOUNT_ROUTES: readonly DeniedRoute[] = [
  { method: "GET", route: "/api/accounts/status" },
  { method: "GET", route: "/api/accounts/:kind/found" },
  { method: "POST", route: "/api/accounts/:kind/found-status" },
  { method: "POST", route: "/api/accounts/:kind/folder" },
  { method: "*", route: "/api/accounts/:kind/:id/browser-sign-in" },
  { method: "POST", route: "/api/accounts/:kind/:id/delete-login-data" },
]

// Folders on this computer: looking for projects in them, checking one and approving one (docs/invariants.md, 20).
export const DESKTOP_ONLY_FOLDER_ROUTES: readonly DeniedRoute[] = [
  { method: "GET", route: "/api/setup/projects" },
  { method: "POST", route: "/api/setup/folder-check" },
  { method: "POST", route: "/api/folders/approve" },
]

export function deniedBy(list: readonly DeniedRoute[], method: string, route: string): boolean {
  const asked = method === "HEAD" ? "GET" : method
  return list.some((rule) => rule.route === route && (rule.method === "*" || rule.method === asked))
}

// What a device may reach on a matched route: open (no sign-in), signed (any paired device),
// full (a Full access device only) or none. A route on no list is none.
export function deviceAccess(method: string, route: string | undefined, denied: readonly DeniedRoute[]): "open" | "signed" | "full" | "none" {
  if (route === undefined) return "none"
  const rule = deviceRule(method, route)
  if (rule !== null) return rule.open ? "open" : "signed"
  return isFullRoute(method, route) && !deniedBy(denied, method, route) ? "full" : "none"
}

// Pairing tries and failed sign-ins per IP in a minute; then 429 until the minute passes.
export const FAILS_PER_MINUTE = 30
const MINUTE = 60_000
const APP_HEADER = "x-standup"
// Tailscale sets this on requests that came through Funnel.
const FUNNEL_HEADER = "tailscale-funnel-request"

export function createFailLimiter(now: () => number) {
  const hits = new Map<string, number[]>()
  const recent = (ip: string): number[] => (hits.get(ip) ?? []).filter((at) => now() - at < MINUTE)
  return {
    over: (ip: string): boolean => recent(ip).length >= FAILS_PER_MINUTE,
    hit(ip: string): void {
      hits.set(ip, [...recent(ip), now()])
      if (hits.size > 1000) hits.clear()
    },
  }
}

export interface DeviceGateDeps {
  listener: DeviceListener
  store: PhoneStore
  cookieName: string
  now: () => number
  // What a Full access device may never reach.
  fullDenied: readonly DeniedRoute[]
  // More origins the device page may frame: the public preview origin, when set.
  frameSources?: () => string[]
}

export interface DeviceGate {
  isDevice(req: IncomingMessage): boolean
  // The paired device behind an allowed request on the phone listener.
  deviceOf(request: FastifyRequest): DeviceView | null
  // A device request that is held to the Lead: a Lead-only device, or one not signed in. False on the desktop.
  leadOnly(request: FastifyRequest): boolean
  ipOf(request: FastifyRequest): string
  onRequest(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | undefined>
  limiter: ReturnType<typeof createFailLimiter>
  // For the log: "192.168.1.5:4517".
  listenerName(): string
  cookieName: string
  // The device cookie gets Secure: devices reach this listener over HTTPS (Tailscale Serve).
  secure(): boolean
}

export function deviceCookieValue(header: string | undefined, name: string): string | null {
  for (const part of (header ?? "").split(";")) {
    const index = part.indexOf("=")
    if (index === -1 || part.slice(0, index).trim() !== name) continue
    return part.slice(index + 1).trim()
  }
  return null
}

function headerValue(request: FastifyRequest, name: string): string | undefined {
  const value = request.headers[name]
  return Array.isArray(value) ? value.join(", ") : value
}

export function createDeviceGate(deps: DeviceGateDeps): DeviceGate {
  const { listener, store, cookieName, now } = deps
  const devices = new WeakMap<FastifyRequest, DeviceView>()
  const limiter = createFailLimiter(now)
  // One log line per IP and kind a minute, so a busy client can't flood the log.
  const lastLogged = new Map<string, number>()
  const listenerName = (): string => listener.host() ?? "phone listener"
  const logOnce = (key: string, text: string): void => {
    const at = lastLogged.get(key)
    if (at !== undefined && now() - at < MINUTE) return
    if (lastLogged.size > 1000) lastLogged.clear()
    lastLogged.set(key, now())
    store.log(text)
  }
  const ipOf = (request: FastifyRequest): string => request.raw.socket.remoteAddress ?? "unknown"
  const forbid = (reply: FastifyReply) => reply.code(403).send({ error: "forbidden" })
  return {
    isDevice: (req) => listener.isDevice(req),
    deviceOf: (request) => devices.get(request) ?? null,
    leadOnly: (request) => listener.isDevice(request.raw) && devices.get(request)?.scope !== "full",
    ipOf,
    limiter,
    listenerName,
    cookieName,
    secure: () => listener.expected()?.secure === true,
    async onRequest(request, reply) {
      const ip = ipOf(request)
      const expected = listener.expected()
      const host = request.headers.host ?? ""
      // Exact Host only: a page on another name (DNS rebinding) never gets through.
      if (expected === null || !expected.hosts.includes(host)) {
        logOnce(`host:${ip}`, `refused Host "${host.slice(0, 80)}" from ${ip} on ${listenerName()}`)
        return forbid(reply)
      }
      // Tailscale Funnel would open the name to the whole internet; devices come over the tailnet only.
      if (expected.secure && request.headers[FUNNEL_HEADER] !== undefined) {
        logOnce("funnel", `refused a public request through Tailscale Funnel on ${listenerName()}; turn Funnel off`)
        return forbid(reply)
      }
      const route = request.routeOptions.url
      const access = deviceAccess(request.method, route, deps.fullDenied)
      const outside = (): FastifyReply => {
        logOnce(`scope:${ip}`, `refused ${request.method} outside the phone's scope from ${ip} on ${listenerName()}`)
        return forbid(reply)
      }
      // Opens something on the PC: refused for every device, but only a signed-in one is told why.
      const hostOnly = isHostOnly(request.method, route)
      if (access === "none" && !hostOnly) return outside()
      const rule = deviceRule(request.method, route)
      const page = rule?.page === true
      if (page) reply.headers({ "x-frame-options": "DENY", "content-security-policy": pageCsp(false, deps.frameSources?.() ?? []), "cache-control": "no-store" })
      const origin = { method: request.method, host, origin: headerValue(request, "origin"), fetchSite: headerValue(request, "sec-fetch-site"), fetchMode: headerValue(request, "sec-fetch-mode"), expectedOrigin: expected.origin }
      if (rule?.capability !== true && !isSameOrigin(origin, page)) return forbid(reply)
      // EventSource cannot send the app header; for this one read-only GET, Sec-Fetch-Site: same-origin stands in for it,
      // as on the desktop. It needs Full access (checked below): a Lead-only device keeps polling.
      const liveStream = route === EVENTS_ROUTE && request.method === "GET" && origin.fetchSite === "same-origin" && access === "full"
      if (route?.startsWith("/api/") && headerValue(request, APP_HEADER) !== "1" && !liveStream) return forbid(reply)
      if (access === "open") {
        if (request.method === "POST" && limiter.over(ip)) return reply.code(429).send({ error: "too_many" })
        return undefined
      }
      // Only the device cookie counts here; the desktop's session cookie and ?key= are never read.
      const token = deviceCookieValue(request.headers.cookie, cookieName)
      const device = token === null ? null : store.check(token)
      if (device === null) {
        // A valid sign-in comes first: many devices can share one address (a proxy, a router), and one that fails
        // must not lock the others out.
        if (limiter.over(ip)) return reply.code(429).send({ error: "too_many" })
        limiter.hit(ip)
        logOnce(`auth:${ip}`, `refused a request without a valid device sign-in from ${ip} on ${listenerName()}`)
        return reply.code(401).send({ error: "signed_out" })
      }
      if (hostOnly) return reply.code(403).send({ error: "host_only" })
      // A Lead-only device stays on its list; refused without moving its last-seen on.
      if (access === "full" && device.scope !== "full") return outside()
      devices.set(request, device)
      return undefined
    },
  }
}

// Every route the app has, for the scope check and its test.
const ROUTES = new WeakMap<FastifyInstance, { method: string; url: string }[]>()

export function trackRoutes(app: FastifyInstance): void {
  const list: { method: string; url: string }[] = []
  ROUTES.set(app, list)
  app.addHook("onRoute", (options) => {
    const methods = Array.isArray(options.method) ? options.method : [options.method]
    for (const method of methods) list.push({ method: String(method), url: options.url })
  })
}

export function routesOf(app: FastifyInstance): { method: string; url: string }[] {
  return [...(ROUTES.get(app) ?? [])]
}
