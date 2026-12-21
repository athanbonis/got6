import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { fastifyStatic } from "@fastify/static"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { isRecord } from "../../shared/guards.js"
import { SIGNED_OUT_TEXT } from "../../shared/signedOut.js"
import { GUARD_HOOK_ROUTE, WORKTREE_HOOK_ROUTE } from "../engine/claude/worktreeHookRoutes.js"
import { QUEUE_HOOK_ROUTE } from "../engine/claude/queueHookRoutes.js"
import { COMPACT_HOOK_ROUTE } from "../engine/claude/compactHookRoutes.js"
import { DENIED_HOOK_ROUTE } from "../engine/claude/deniedHookRoutes.js"
import type { OpenLinks } from "../core/openLinks.js"
import { deniedBy, DESKTOP_ONLY_ACCOUNT_ROUTES, DESKTOP_ONLY_FOLDER_ROUTES, DESKTOP_ONLY_PHONE_ROUTES, type DeniedRoute, type DeviceGate } from "../phone/deviceGate.js"
import { pageCsp } from "../core/pageCsp.js"
import { PERMISSION_MCP_ROUTE } from "../permissions/permissionMcp.js"
import { isPublicRoute, registerPublicFiles } from "../core/publicFiles.js"
import { isSameOrigin } from "../core/sameOrigin.js"
import { EVENTS_ROUTE } from "./stateEvents.js"
import { hasHookToken, safeEqual } from "../core/tokens.js"
import { RESTART_REQUEST_ROUTE } from "../updates/updateRoutes.js"

export const COOKIE_NAME = "hc_key"
const APP_HEADER = "x-standup"
const STATIC_ROUTE = "/*"
const LOCAL_HOST = /^(127\.0\.0\.1|localhost)(:\d+)?$/
// Hook-token route: `got6 open` asks the server to open a one-time sign-in link in the browser.
// It never returns or prints a key: the hook token sits in server.json, which agents can read.
export const OPEN_REQUEST_ROUTE = "/api/open-request"
// Routes that check their own token (the hook token, or a run's permission token) instead of the session.
export const TOKEN_ROUTES: readonly string[] = [OPEN_REQUEST_ROUTE, RESTART_REQUEST_ROUTE, PERMISSION_MCP_ROUTE, GUARD_HOOK_ROUTE, WORKTREE_HOOK_ROUTE, QUEUE_HOOK_ROUTE, COMPACT_HOOK_ROUTE, DENIED_HOOK_ROUTE]
// The Setup page's removal of old entries from the Claude Code settings.
export const SETUP_HOOKS_ROUTE = "/api/setup/hooks"
// What a Full access device may never reach: the token routes (for agents on this machine), the desktop-only
// phone and account calls, and the Claude Code settings clean-up. These are named so the test can tell them from a
// route nobody has sorted yet; a route on no list is refused too (phone/fullAccess.ts).
export const FULL_DENIED_ROUTES: readonly DeniedRoute[] = [
  ...TOKEN_ROUTES.map((route) => ({ method: "*", route })),
  ...DESKTOP_ONLY_PHONE_ROUTES,
  ...DESKTOP_ONLY_ACCOUNT_ROUTES,
  ...DESKTOP_ONLY_FOLDER_ROUTES,
  { method: "POST", route: SETUP_HOOKS_ROUTE },
  // What runs the lead (and so where its messages go) is changed on this computer only.
  { method: "PUT", route: "/api/lead-desk/engine" },
]

export function fullDenied(method: string, route: string): boolean {
  return deniedBy(FULL_DENIED_ROUTES, method, route)
}
// One browser tab per this many ms, so a caller can't flood the owner with tabs.
export const OPEN_REQUEST_GAP_MS = 3000
// Also what the installed app shows after a restart, when its old cookie no longer matches.
const SIGNED_OUT_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Got6</title><link rel="icon" type="image/svg+xml" href="/favicon.svg?v=5"><style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 16px}h1{font-size:1.25rem}</style></head><body><h1>Not signed in</h1><p>${SIGNED_OUT_TEXT}</p><p><a href="/">Reload</a></p></body></html>`
const PLACEHOLDER_PAGE = "<!doctype html><html><head><meta charset=\"utf-8\"><title>Got6</title></head><body><p>Got6 is running.</p></body></html>"

function headerValue(request: FastifyRequest, name: string): string | undefined {
  const value = request.headers[name]
  return Array.isArray(value) ? value.join(", ") : value
}

function cookieValue(header: string | undefined, name: string): string | null {
  for (const part of (header ?? "").split(";")) {
    const index = part.indexOf("=")
    if (index === -1 || part.slice(0, index).trim() !== name) continue
    try {
      return decodeURIComponent(part.slice(index + 1).trim())
    } catch {
      return null
    }
  }
  return null
}

export interface SessionGateDeps {
  sessionKey: string
  hookToken: string
  webRoot: string | null
  openLinks: OpenLinks
  // Browsers share cookies across ports, so two instances need different names (see cookieNameFor).
  cookieName?: string
  // Where a one-time link for `got6 open` goes: the owner's browser, never the caller or a console.
  // Without it the open request route is not there.
  signIn?: SignIn
  now?: () => number
  // The speech runtime is on (voice input, or Kokoro reading replies): the page then gets the looser policy it needs.
  voiceOn?: () => boolean
  // Phone access: requests on the phone listener follow its rules only; without it there is no such listener.
  device?: DeviceGate
}

// The page on the phone listener: the same app, told to show the phone view. It holds nothing private.
export function phonePage(html: string): string {
  return html.replace(/<html(\s|>)/i, '<html data-got6-mode="phone"$1')
}

export interface SignIn {
  deliver(key: string): void
  // A one-time key was used. For the log; it never gets the key.
  used(): void
}

// One cookie name per data folder: a second instance on another port no longer signs the first one out.
export function cookieNameFor(dataDir: string): string {
  return `${COOKIE_NAME}_${createHash("sha256").update(path.resolve(dataDir).toLowerCase()).digest("hex").slice(0, 10)}`
}

// Sign-in and the request check every route goes through; register before any other route.
export function registerSessionGate(app: FastifyInstance, deps: SessionGateDeps): void {
  const { sessionKey, hookToken, webRoot, openLinks } = deps
  const cookieName = deps.cookieName ?? COOKIE_NAME

  const device = deps.device
  app.addHook("onRequest", async (request, reply) => {
    // Decided by the socket the request came in on, never by Host or remote address.
    if (device?.isDevice(request.raw) === true) return device.onRequest(request, reply)
    const host = request.headers.host ?? ""
    if (!LOCAL_HOST.test(host)) return reply.code(403).send({ error: "forbidden" })
    // Decide on the matched route: the raw URL can be percent-encoded past a prefix check.
    const route = request.routeOptions.url
    // These check their own token: the hook token, or a run's permission token.
    if (route !== undefined && TOKEN_ROUTES.includes(route)) return
    if (isPublicRoute(route, request.method)) return
    const page = route === "/" || route === STATIC_ROUTE
    if (page) reply.headers({ "x-frame-options": "DENY", "content-security-policy": pageCsp(deps.voiceOn?.() === true) })
    const refuse = () => (page ? reply.code(403).type("text/html; charset=utf-8").send(SIGNED_OUT_PAGE) : reply.code(403).send({ error: "forbidden" }))
    // The cookie reaches every 127.0.0.1 port, so only this server's own page may use it.
    const origin = { method: request.method, host, origin: headerValue(request, "origin"), fetchSite: headerValue(request, "sec-fetch-site"), fetchMode: headerValue(request, "sec-fetch-mode") }
    if (!isSameOrigin(origin, page)) return refuse()
    if (route === undefined || route === "/") return
    // A custom header needs a CORS preflight, which this server never answers.
    // EventSource cannot send the app header; for this read-only GET the browser's own Sec-Fetch-Site: same-origin stands in for it.
    const liveStream = route === EVENTS_ROUTE && request.method === "GET" && origin.fetchSite === "same-origin"
    if (route.startsWith("/api/") && headerValue(request, APP_HEADER) !== "1" && !liveStream) return refuse()
    const key = cookieValue(request.headers.cookie, cookieName)
    if (key === null || !safeEqual(key, sessionKey)) return refuse()
  })

  const sendPhonePage = async (reply: FastifyReply) => reply.type("text/html; charset=utf-8").send(phonePage(webRoot ? await readFile(path.join(webRoot, "index.html"), "utf8") : PLACEHOLDER_PAGE))

  app.get("/", async (request, reply) => {
    // The phone listener never reads ?key= or the desktop cookie, and never sets it.
    if (device?.isDevice(request.raw) === true) return sendPhonePage(reply)
    const query = request.query
    const key = isRecord(query) && typeof query.key === "string" ? query.key : ""
    // A one-time key is spent here, so check it only when the long-lived key does not match.
    const oneTime = key !== "" && !safeEqual(key, sessionKey) && openLinks.redeem(key)
    if (oneTime) deps.signIn?.used()
    const keyValid = oneTime || (key !== "" && safeEqual(key, sessionKey))
    const cookie = cookieValue(request.headers.cookie, cookieName)
    // The page drops ?key= after loading, so a reload arrives with only the cookie.
    if (!keyValid && (cookie === null || !safeEqual(cookie, sessionKey))) return reply.code(403).type("text/html; charset=utf-8").send(SIGNED_OUT_PAGE)
    const page = webRoot ? await readFile(path.join(webRoot, "index.html"), "utf8") : PLACEHOLDER_PAGE
    if (keyValid) {
      reply.header("set-cookie", `${cookieName}=${encodeURIComponent(sessionKey)}; HttpOnly; SameSite=Strict; Path=/`)
    }
    return reply.type("text/html; charset=utf-8").send(page)
  })

  // A pairing link ("/pair#CODE") opens the phone page; the code after # never reaches the server.
  if (device) {
    app.get("/pair", async (request, reply) => (device.isDevice(request.raw) ? sendPhonePage(reply) : reply.code(404).send({ error: "not_found" })))
  }

  // Registers GET /*, which the onRequest hook above keeps behind the session cookie.
  if (webRoot) {
    app.register(fastifyStatic, { root: path.resolve(webRoot), wildcard: true, index: false })
    registerPublicFiles(app)
  }

  const signIn = deps.signIn
  if (!signIn) return
  const now = deps.now ?? Date.now
  let lastTab = -Infinity
  // Custom header, so a browser page cannot send it without a preflight this server never answers.
  app.post(OPEN_REQUEST_ROUTE, async (request, reply) => {
    if (!hasHookToken(request, hookToken)) return reply.code(403).send({ error: "forbidden" })
    if (now() - lastTab < OPEN_REQUEST_GAP_MS) return reply.code(429).send({ error: "too_soon" })
    lastTab = now()
    signIn.deliver(openLinks.issue())
    return { ok: true }
  })
}
