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

const hosts = (account: Record<string, unknown>): string => JSON.stringify({ hosts: { "github.com": [{ active: true, host: "github.com", login: "octo", ...account }] } })
const result = (code: number, missing = false): GhRunner => async () => ({ code: 0, stdout: missing ? "" : hosts(code === 0 ? { state: "success" } : { state: "error", error: "HTTP 401: Bad credentials" }), stderr: "", missing })

test("GitHub follows gh auth status; no runner is unknown", async () => {
  expect((await get(result(0)))[0]?.cells.github.state).toBe("available")
  expect((await get(result(1)))[0]?.cells.github.state).toBe("needs_sign_in")
  expect((await get(result(1, true)))[0]?.cells.github.state).toBe("not_available")
  expect((await get(null))[0]?.cells.github.state).toBe("unknown")
})

test("a rate limit or a timeout is unknown, never a sign-out", async () => {
  const answer = (account: Record<string, unknown>): GhRunner => async () => ({ code: 0, stdout: hosts(account), stderr: "", missing: false })
  expect((await get(answer({ state: "error", error: "HTTP 403: API rate limit exceeded" })))[0]?.cells.github.state).toBe("unknown")
  expect((await get(answer({ state: "timeout" })))[0]?.cells.github.state).toBe("unknown")
  expect((await get(async () => ({ code: 1, stdout: "", stderr: "The token in keyring is invalid", missing: false })))[0]?.cells.github.state).toBe("unknown")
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
