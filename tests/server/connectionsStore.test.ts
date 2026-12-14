import { expect, test } from "vitest"
import { bestOf, createConnectionsStore } from "../../src/server/settings/connectionsStore.js"

test("nothing is known before a run reports", () => {
  const store = createConnectionsStore()
  expect(store.get("any", false)).toBeNull()
  expect(store.of("p1")).toBeNull()
  expect(store.leadOff()).toBeNull()
})

test("reports are kept per agent; a kind shows each source at its best over its agents; a provider run is apart", () => {
  const store = createConnectionsStore()
  const all = [{ source: "slack" as const, state: "connected" as const }]
  const own = [{ source: "jira" as const, state: "connected" as const }]
  store.set("p1", "a", false, { all, own })
  // An agent started without connectors (an untrusted space, a lead with them off) hides nothing another has.
  store.set("p2", "a", false, { all: [], own: [] })
  expect(store.get("a", false)).toEqual(all)
  expect(store.of("p1")).toEqual(all)
  expect(store.of("p2")).toEqual([])
  expect(store.get("a", true)).toBeNull()
  store.set("p3", "a", true, { all, own })
  expect(store.get("a", true)).toEqual(own)
  expect(store.of("p3")).toEqual(own)
  expect(store.get("b", false)).toBeNull()
  // The same agent's newer report replaces its older one.
  store.set("p1", "a", false, { all: [{ source: "slack", state: "needs_auth" }], own: [] })
  expect(store.get("a", false)).toEqual([{ source: "slack", state: "needs_auth" }])
})

test("best state: connected over connecting over needs sign-in", () => {
  expect(bestOf([[{ source: "slack", state: "needs_auth" }], [{ source: "slack", state: "connecting" }]])).toEqual([{ source: "slack", state: "connecting" }])
  expect(bestOf([[{ source: "slack", state: "connected" }], [{ source: "slack", state: "connecting" }]])).toEqual([{ source: "slack", state: "connected" }])
})

test("the lead's connectors off is remembered from its latest run", () => {
  const store = createConnectionsStore()
  store.setLeadOff(true)
  expect(store.leadOff()).toBe(true)
  store.setLeadOff(false)
  expect(store.leadOff()).toBe(false)
})
