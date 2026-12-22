import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"
import { FULL_DENIED_ROUTES, fullDenied } from "../../src/server/http/sessionGate.js"
import { deviceAccess, deviceRule } from "../../src/server/phone/deviceGate.js"
import { isHostOnly } from "../../src/server/phone/hostOnly.js"
import { fullRoutes, isFullRoute } from "../../src/server/phone/fullAccess.js"

test("the Full access deny-list holds the hook routes and the desktop-only phone and setup calls", () => {
  for (const route of ["/api/open-request", "/api/restart-request", "/api/engine/permission-mcp", "/api/hook/guard", "/api/hook/worktree", "/api/hook/queue", "/api/hook/compact"]) {
    for (const method of ["GET", "HEAD", "POST", "PUT", "DELETE"]) expect(fullDenied(method, route), `${method} ${route}`).toBe(true)
  }
  expect(fullDenied("PUT", "/api/phone")).toBe(true)
  expect(fullDenied("POST", "/api/phone/pairing")).toBe(true)
  expect(fullDenied("DELETE", "/api/phone/pairing")).toBe(true)
  expect(fullDenied("PATCH", "/api/phone/devices/:id")).toBe(true)
  expect(fullDenied("GET", "/api/phone/tailscale")).toBe(true)
  expect(fullDenied("GET", "/api/phone/health")).toBe(true)
  expect(fullDenied("POST", "/api/setup/hooks")).toBe(true)
  expect(fullDenied("POST", "/api/hook/denied")).toBe(true)
  expect(FULL_DENIED_ROUTES).toHaveLength(25)
  expect(fullDenied("PUT", "/api/lead-desk/engine")).toBe(true)
  expect(fullDenied("GET", "/api/lead-desk/engine")).toBe(false)
  // Listing and removing devices, and reading the setup state, are not on it.
  for (const [method, route] of [["GET", "/api/phone"], ["DELETE", "/api/phone/devices/:id"], ["DELETE", "/api/phone/devices"], ["GET", "/api/setup/hooks"], ["GET", "/api/state"]] as const) expect(fullDenied(method, route), `${method} ${route}`).toBe(false)
})

const access = (method: string, route: string | undefined) => deviceAccess(method, route, FULL_DENIED_ROUTES)

test("device access by route: open, any signed device, full only, or none", () => {
  expect(access("GET", "/")).toBe("open")
  expect(access("GET", "/pair")).toBe("open")
  expect(access("POST", "/api/phone/pair")).toBe("open")
  expect(access("GET", "/api/phone/ping")).toBe("open")
  expect(access("GET", "/api/phone/me")).toBe("signed")
  expect(access("POST", "/api/messages")).toBe("signed")
  expect(access("GET", "/api/state")).toBe("full")
  expect(access("POST", "/api/hook/guard")).toBe("none")
  expect(access("GET", undefined)).toBe("none")
})

const METHOD_CALL = String.raw`\b\w+\.(get|post|put|patch|delete|head|options|all)(?:<.*?>)?\(\s*`

// Read from the source, so a route behind an option no test turns on counts too.
// Whatever the server is called there: a nested scope has its own name (images do). A comma after the address
// means a handler follows, which tells a route from a Map.get(KEY).
function routesIn(texts: readonly string[], constants: ReadonlyMap<string, string>): { method: string; route: string }[] {
  return texts.flatMap((text) => [
    ...[...text.matchAll(new RegExp(`${METHOD_CALL}(["'\`])(/api/.*?)\\2`, "g"))].map((match) => ({ method: (match[1] ?? "").toUpperCase(), route: match[3] ?? "" })),
    ...[...text.matchAll(new RegExp(`${METHOD_CALL}([A-Z][A-Z0-9_]+)\\s*,`, "g"))].map((match) => ({ method: (match[1] ?? "").toUpperCase(), route: constants.get(match[2] ?? "") ?? `no address found for ${match[2]}` })),
    // Not written this way today; it would need reading here first.
    ...[...text.matchAll(/\b\w+\.route\(\s*\{/g)].map(() => ({ method: "?", route: "app.route({…}) is not read by this test" })),
  ])
}

function sourceRoutes(): { method: string; route: string }[] {
  const root = path.join(import.meta.dirname, "../../src")
  const texts = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts")).map((file) => readFileSync(path.join(root, file), "utf8"))
  const constants = new Map<string, string>()
  for (const text of texts) {
    for (const match of text.matchAll(/\bconst (\w+) = "(\/[^"]*)"/g)) constants.set(match[1] ?? "", match[2] ?? "")
  }
  return routesIn(texts, constants)
}

test("the route scan sees any server name, and says so when it can't read one", () => {
  const text = 'scope.post("/api/a", go)\nnested.put<{ Body: X }>(`/api/b/:id`, go)\napp.get(KNOWN, go)\napp.post(LOST, go)\ncache.get(KNOWN)\napp.route({ url })'
  expect(routesIn([text], new Map([["KNOWN", "/api/c"]])).map(({ method, route }) => `${method} ${route}`)).toEqual(["POST /api/a", "PUT /api/b/:id", "GET /api/c", "POST no address found for LOST", "? app.route({…}) is not read by this test"])
})

test("every /api/ route is sorted: Lead only, Full access or this computer only", () => {
  const found = sourceRoutes()
  expect(found.length).toBeGreaterThan(150)
  expect(found).toContainEqual({ method: "GET", route: "/api/events" })
  // Registered in a scope of its own.
  expect(found).toContainEqual({ method: "POST", route: "/api/images" })
  expect(found).toContainEqual({ method: "POST", route: "/api/presence" })
  const unsorted = found.filter(({ method, route }) => deviceRule(method, route) === null && !isFullRoute(method, route) && !fullDenied(method, route) && !isHostOnly(method, route))
  expect(unsorted, "add it to FULL_ROUTES in src/server/phone/fullAccess.ts, or to the PC-only list if a device must not reach it").toEqual([])
  // On one list only, and nothing listed that is gone.
  expect(fullRoutes().filter(({ method, route }) => fullDenied(method, route) || isHostOnly(method, route) || deviceRule(method, route) !== null)).toEqual([])
  const known = new Set(found.map(({ method, route }) => `${method} ${route}`))
  expect(fullRoutes().map(({ method, route }) => `${method} ${route}`).filter((one) => !known.has(one) && one !== "GET /voice-models/*")).toEqual([])
})

test("looking for, checking and approving folders stay on this computer", () => {
  for (const [method, route] of [["GET", "/api/setup/projects"], ["POST", "/api/setup/folder-check"], ["POST", "/api/folders/approve"]] as const) expect(access(method, route), `${method} ${route}`).toBe("none")
})

test("a route on no list is closed to every device", () => {
  expect(access("POST", "/api/added-later")).toBe("none")
  expect(access("DELETE", "/api/state")).toBe("none")
  expect(access("GET", "constructor")).toBe("none")
})

test("account sign-in and login folders stay on this computer", () => {
  for (const [method, route] of [["GET", "/api/accounts/status"], ["GET", "/api/accounts/:kind/found"], ["POST", "/api/accounts/:kind/found-status"], ["POST", "/api/accounts/:kind/folder"], ["POST", "/api/accounts/:kind/:id/sign-in"], ["POST", "/api/accounts/:kind/:id/browser-sign-in"], ["GET", "/api/accounts/:kind/:id/browser-sign-in"], ["POST", "/api/accounts/:kind/:id/delete-login-data"]] as const) expect(access(method, route), `${method} ${route}`).toBe("none")
  expect(access("GET", "/api/accounts")).toBe("full")
})

test("Research first works on a lead-only phone; a new default needs Full access", () => {
  expect(access("GET", "/api/research")).toBe("signed")
  for (const route of ["arm", ":id/choice", ":id/stop", ":id/more"]) expect(access("POST", `/api/research/${route}`), route).toBe("signed")
  expect(access("PUT", "/api/research/default")).toBe("full")
})
