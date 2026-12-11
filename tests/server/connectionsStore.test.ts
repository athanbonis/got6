import { expect, test } from "vitest"
import { createConnectionsStore } from "../../src/server/settings/connectionsStore.js"

test("nothing is known before a run reports", () => {
  expect(createConnectionsStore().get("any", false)).toBeNull()
})

test("the latest report is kept per agent kind; a provider run keeps its own servers apart", () => {
  const store = createConnectionsStore()
  const all = [{ source: "slack" as const, state: "connected" as const }]
  const own = [{ source: "jira" as const, state: "connected" as const }]
  store.set("a", false, { all, own })
  expect(store.get("a", false)).toEqual(all)
  expect(store.get("a", true)).toBeNull()
  store.set("a", true, { all, own })
  expect(store.get("a", true)).toEqual(own)
  expect(store.get("a", false)).toEqual(all)
  expect(store.get("b", false)).toBeNull()
})
