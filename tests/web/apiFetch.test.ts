import { afterEach, expect, test, vi } from "vitest"
import { apiFetch } from "../../web/src/apiFetch.js"

afterEach(() => {
  vi.unstubAllGlobals()
})

test("every api call carries the app header and keeps its own headers and options", async () => {
  const calls: { url: string; init: RequestInit | undefined }[] = []
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    return new Response(null, { status: 204 })
  })
  await apiFetch("/api/state", { cache: "no-store" })
  await apiFetch("/api/messages", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })
  await apiFetch("/api/agents/w1%3Ap1/focus")
  const headers = calls.map((call) => new Headers(call.init?.headers))
  expect(headers.map((given) => given.get("x-standup"))).toEqual(["1", "1", "1"])
  expect(headers[1].get("content-type")).toBe("application/json")
  expect(calls[0].init?.cache).toBe("no-store")
  expect(calls[1].init?.method).toBe("POST")
  expect(calls[1].init?.body).toBe("{}")
  expect(calls.map((call) => call.url)).toEqual(["/api/state", "/api/messages", "/api/agents/w1%3Ap1/focus"])
})
