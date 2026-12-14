import { expect, test } from "vitest"
import { FULL_DENIED_ROUTES, fullDenied } from "../../src/server/http/sessionGate.js"
import { deviceAccess } from "../../src/server/phone/deviceGate.js"

test("the Full access deny-list holds the hook routes and the desktop-only phone and setup calls", () => {
  for (const route of ["/api/open-request", "/api/engine/permission-mcp", "/api/hook/guard", "/api/hook/worktree", "/api/hook/queue", "/api/hook/compact"]) {
    for (const method of ["GET", "HEAD", "POST", "PUT", "DELETE"]) expect(fullDenied(method, route), `${method} ${route}`).toBe(true)
  }
  expect(fullDenied("PUT", "/api/phone")).toBe(true)
  expect(fullDenied("POST", "/api/phone/pairing")).toBe(true)
  expect(fullDenied("DELETE", "/api/phone/pairing")).toBe(true)
  expect(fullDenied("PATCH", "/api/phone/devices/:id")).toBe(true)
  expect(fullDenied("GET", "/api/phone/tailscale")).toBe(true)
  expect(fullDenied("GET", "/api/phone/health")).toBe(true)
  expect(fullDenied("POST", "/api/setup/hooks")).toBe(true)
  expect(FULL_DENIED_ROUTES).toHaveLength(13)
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
