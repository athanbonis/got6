import Fastify from "fastify"
import { expect, test } from "vitest"
import { registerConnectionsRoutes } from "../../src/server/settings/connectionsRoutes.js"
import { createConnectionsStore } from "../../src/server/settings/connectionsStore.js"
import type { GhRunner } from "../../src/server/core/gh.js"
import type { ConnectionsFacts, Matrix } from "../../src/shared/connections.js"

const reporter: ConnectionsFacts = { label: "Rep", learns: "reported", enable: (source) => `enable ${source}`, startHint: "start", viaProvider: { enable: () => "p" } }
const adapters = () => [{ kind: "rep", facts: reporter, canProvider: true }, { kind: "quiet", facts: { label: "Quiet", learns: "none" as const }, canProvider: false }]

async function get(gh: GhRunner | null, store = createConnectionsStore()): Promise<Matrix> {
  const app = Fastify()
  registerConnectionsRoutes(app, { store, gh, adapters })
  const response = await app.inject({ method: "GET", url: "/api/connections" })
  await app.close()
  return (response.json() as { matrix: Matrix }).matrix
}

// gh auth status --json hosts: the active account's state, and its error when there is one.
const hosts = (state: string, error?: string) => JSON.stringify({ hosts: { "github.com": [{ state, error, active: true }] } })
const result = (code: number, missing = false, stdout = code === 0 ? hosts("success") : ""): GhRunner => async () => ({ code, stdout, stderr: "", missing })

test("GitHub follows gh auth status; no runner is unknown", async () => {
  expect((await get(result(0)))[0]?.cells.github.state).toBe("available")
  expect((await get(result(0, false, hosts("error", "HTTP 401: Bad credentials"))))[0]?.cells.github.state).toBe("needs_sign_in")
  // A rate limit is not a sign-out.
  expect((await get(result(0, false, hosts("error", "HTTP 403: API rate limit exceeded"))))[0]?.cells.github.state).toBe("unknown")
  expect((await get(result(1, true)))[0]?.cells.github.state).toBe("not_available")
  expect((await get(null))[0]?.cells.github.state).toBe("unknown")
})

test("rows come from the adapters, with a provider row; reports show as sources only", async () => {
  const store = createConnectionsStore()
  store.set("p1", "rep", false, { all: [{ source: "slack", state: "connected" }], own: [] })
  const matrix = await get(result(0), store)
  expect(matrix.map((row) => row.id)).toEqual(["rep", "rep:provider", "quiet"])
  expect(matrix[0]?.cells.slack.state).toBe("available")
  expect(matrix[0]?.cells.jira.state).toBe("not_available")
  expect(matrix[1]?.cells.slack.state).toBe("not_available")
  expect(matrix[2]?.cells.slack.state).toBe("not_available")
})
