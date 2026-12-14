import { expect, test } from "vitest"
import { briefSkipNote, briefSources, CONNECTION_SOURCES, connectionMatrix, parseMatrix, sourcesFromServers, type ConnectionEntry, type ConnectionsFacts, type Found, type Gh, type Matrix } from "../../src/shared/connections.js"

// Neutral made-up agents; the real ones are declared in the adapters.
const enable = (source: string): string => `enable ${source}`
const reporter: ConnectionsFacts = { label: "Rep", learns: "reported", enable, startHint: "start it", viaProvider: { enable: (source) => `provider ${source}` } }
const quiet: ConnectionsFacts = { label: "Quiet", learns: "none", noneHint: "no connectors" }
const blocker: ConnectionsFacts = { label: "Block", learns: "none", noneHint: "no connectors", blocked: { sources: ["slack", "gmail"], hint: "blocked here" } }
const guesser: ConnectionsFacts = { label: "Guess", learns: "unknown", unknownHint: "cannot see. check again" }

function entries(found: readonly Found[] | null = null, providerFound: readonly Found[] | null = null): ConnectionEntry[] {
  return [
    { id: "rep", facts: reporter, found, providerFound },
    { id: "quiet", facts: quiet, found: null, providerFound: null },
    { id: "block", facts: blocker, found: null, providerFound: null },
    { id: "guess", facts: guesser, found: null, providerFound: null },
  ]
}
const build = (gh: Gh = "ok", found: readonly Found[] | null = null, providerFound: readonly Found[] | null = null): Matrix => connectionMatrix(gh, entries(found, providerFound))
const cell = (matrix: Matrix, id: string, source: (typeof CONNECTION_SOURCES)[number]) => matrix.find((row) => row.id === id)?.cells[source]

test("server names map to sources, status kept, raw names never returned", () => {
  const found = sourcesFromServers([
    { name: "claude.ai Slack", status: "connected" },
    { name: "claude.ai Atlassian", status: "needs-auth" },
    { name: "claude.ai Google Calendar", status: "connected" },
    { name: "corp-gmail-internal", status: "needs-auth" },
    { name: "got6", status: "connected" },
    { name: "acme-secret-tool", status: "connected" },
  ])
  expect(found).toEqual([
    { source: "jira", state: "needs_auth" },
    { source: "slack", state: "connected" },
    { source: "calendar", state: "connected" },
    { source: "gmail", state: "needs_auth" },
  ])
  expect(JSON.stringify(found)).not.toMatch(/acme|corp|internal|got6/i)
})

test("a server still connecting (pending) is connecting: below connected, above needs sign-in; the matrix says to check again", () => {
  expect(sourcesFromServers([{ name: "claude.ai Slack", status: "pending" }])).toEqual([{ source: "slack", state: "connecting" }])
  expect(sourcesFromServers([{ name: "slack-a", status: "pending" }, { name: "slack-b", status: "connected" }])).toEqual([{ source: "slack", state: "connected" }])
  expect(sourcesFromServers([{ name: "slack-a", status: "pending" }, { name: "slack-b", status: "needs-auth" }])).toEqual([{ source: "slack", state: "connecting" }])
  const facts: ConnectionsFacts = { label: "Claude Code", learns: "reported" }
  const matrix = connectionMatrix("ok", [{ id: "claude", facts, found: [{ source: "slack", state: "connecting" }], providerFound: null }])
  expect(cell(matrix, "claude", "slack")).toEqual({ state: "unknown", hint: "Still connecting when last checked. Check again." })
})

test("a warning about Got6's own environment explains a source that isn't there", () => {
  const facts: ConnectionsFacts = { label: "Claude Code", learns: "reported", enable: () => "Add it.", warning: () => "Turned off." }
  const matrix = connectionMatrix("ok", [{ id: "claude", facts, found: [{ source: "slack", state: "connected" }], providerFound: null }])
  expect(cell(matrix, "claude", "slack")).toEqual({ state: "available", hint: "Connected." })
  expect(cell(matrix, "claude", "gmail")).toEqual({ state: "not_available", hint: "Turned off." })
})

test("connected wins over needs sign-in; failed servers do not count", () => {
  expect(sourcesFromServers([{ name: "slack-a", status: "needs-auth" }, { name: "slack-b", status: "connected" }])).toEqual([{ source: "slack", state: "connected" }])
  expect(sourcesFromServers([{ name: "slack", status: "failed" }])).toEqual([])
  expect(sourcesFromServers([{ name: 5 }, null, "x"] as unknown[])).toEqual([])
})

test("a caller can leave out servers by name pattern", () => {
  const servers = [{ name: "hosted Slack", status: "connected" }, { name: "my-jira", status: "connected" }]
  expect(sourcesFromServers(servers, { exclude: /^hosted/ })).toEqual([{ source: "jira", state: "connected" }])
})

test("rows come from the entries, in order", () => {
  expect(build().map((row) => row.id)).toEqual(["rep", "quiet", "block", "guess"])
  expect(build().map((row) => row.label)).toEqual(["Rep", "Quiet", "Block", "Guess"])
  for (const row of build()) expect(Object.keys(row.cells)).toEqual([...CONNECTION_SOURCES])
})

test("github follows gh for every row", () => {
  for (const row of build("ok")) expect(row.cells.github.state).toBe("available")
  for (const row of build("signed_out")) expect(row.cells.github.state).toBe("needs_sign_in")
  for (const row of build("missing")) expect(row.cells.github.state).toBe("not_available")
  for (const row of build("unknown")) expect(row.cells.github.state).toBe("unknown")
})

test("a reporting agent is unknown before a report, then follows it", () => {
  expect(cell(build(), "rep", "slack")?.state).toBe("unknown")
  expect(cell(build(), "rep", "slack")?.hint).toBe("start it")
  const matrix = build("ok", [{ source: "slack", state: "connected" }, { source: "jira", state: "needs_auth" }])
  expect(cell(matrix, "rep", "slack")?.state).toBe("available")
  expect(cell(matrix, "rep", "jira")).toEqual({ state: "needs_sign_in", hint: "enable jira" })
  expect(cell(matrix, "rep", "gmail")).toEqual({ state: "not_available", hint: "enable gmail" })
})

test("the via-a-provider row exists for agents that can, and is not available until its own report", () => {
  expect(build().find((row) => row.id === "rep:provider")).toBeUndefined()
  const withProvider = (providerFound: readonly Found[] | null) => connectionMatrix("ok", [{ id: "rep", facts: reporter, found: [{ source: "slack", state: "connected" }], providerFound, canProvider: true }])
  const none = withProvider(null)
  expect(none.map((row) => [row.id, row.label])).toEqual([["rep", "Rep"], ["rep:provider", "Rep via a provider"]])
  expect(cell(none, "rep:provider", "slack")).toEqual({ state: "not_available", hint: "provider slack" })
  const own = withProvider([{ source: "jira", state: "connected" }])
  expect(cell(own, "rep:provider", "jira")?.state).toBe("available")
  expect(cell(own, "rep:provider", "slack")?.state).toBe("not_available")
})

test("no provider row for an agent that cannot use one or declares no provider text", () => {
  const rows = connectionMatrix("ok", [
    { id: "a", facts: reporter, found: null, providerFound: null, canProvider: false },
    { id: "b", facts: { ...reporter, viaProvider: undefined }, found: null, providerFound: null, canProvider: true },
  ])
  expect(rows.map((row) => row.id)).toEqual(["a", "b"])
})

test("none, blocked and unknown agents", () => {
  const matrix = build()
  for (const source of ["jira", "slack", "calendar", "gmail"] as const) {
    expect(cell(matrix, "quiet", source)).toEqual({ state: "not_available", hint: "no connectors" })
    expect(cell(matrix, "guess", source)?.state).toBe("unknown")
  }
  expect(cell(matrix, "block", "slack")).toEqual({ state: "not_available", hint: "blocked here" })
  expect(cell(matrix, "block", "gmail")?.hint).toBe("blocked here")
  expect(cell(matrix, "block", "jira")?.hint).toBe("no connectors")
  expect(cell(matrix, "guess", "jira")?.hint).toMatch(/check again/)
})

test("a blocked source stays blocked even when a report says connected", () => {
  const rows = connectionMatrix("ok", [{ id: "x", facts: { ...reporter, blocked: { sources: ["slack"], hint: "no" } }, found: [{ source: "slack", state: "connected" }], providerFound: null }])
  expect(cell(rows, "x", "slack")).toEqual({ state: "not_available", hint: "no" })
})

test("parseMatrix accepts a real matrix and refuses an odd one", () => {
  const matrix = build()
  expect(parseMatrix(JSON.parse(JSON.stringify(matrix)))).toEqual(matrix)
  expect(parseMatrix([])).toEqual([])
  expect(parseMatrix([{ ...matrix[0], id: 5 }])).toBeNull()
  expect(parseMatrix([{ id: "a", label: "A", cells: { github: { state: "available", hint: "x" } } }])).toBeNull()
  expect(parseMatrix([{ ...matrix[0], cells: { ...matrix[0]?.cells, jira: { state: "maybe", hint: "x" } } }])).toBeNull()
  expect(parseMatrix(null)).toBeNull()
})

test("brief uses only available sources and skips the rest quietly with a hint", () => {
  const matrix = build("ok", [{ source: "slack", state: "connected" }])
  expect(briefSources(matrix, "rep")).toEqual(["github", "slack"])
  expect(briefSources(matrix, "quiet")).toEqual(["github"])
  expect(briefSkipNote(matrix, "quiet")).toBe("Skipped, not connected: Jira, Slack, Calendar, Gmail.")
  const all = CONNECTION_SOURCES.filter((source) => source !== "github").map((source) => ({ source, state: "connected" as const }))
  expect(briefSkipNote(build("ok", all), "rep")).toBeNull()
  expect(briefSources(matrix, "nobody")).toEqual([])
})

test("an unknown cell is neither used nor named as missing", () => {
  const matrix = build()
  expect(briefSources(matrix, "guess")).toEqual(["github"])
  expect(briefSkipNote(matrix, "guess")).toBe("Skipped, not checked yet: Jira, Slack, Calendar, Gmail.")
})
