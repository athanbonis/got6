import { expect, test } from "vitest"
import { connectionAdapters } from "../../src/server/engine/adapters.js"
import { connectionMatrix } from "../../src/shared/connections.js"

const rows = () => connectionAdapters().map((adapter) => ({ id: adapter.kind, facts: adapter.facts, found: null, providerFound: null, canProvider: adapter.canProvider }))
const byKind = (kind: string) => connectionAdapters().find((adapter) => adapter.kind === kind)

test("each agent declares how it learns its connectors", () => {
  expect(byKind("claude")?.facts.learns).toBe("reported")
  expect(byKind("claude")?.canProvider).toBe(true)
  expect(byKind("codex")?.facts.learns).toBe("unknown")
  expect(byKind("kimi")?.facts.learns).toBe("none")
  expect(byKind("grok")?.facts.learns).toBe("none")
  expect(byKind("grok")?.facts.blocked?.sources).toEqual(["slack", "gmail"])
  expect(byKind("codex")?.canProvider).toBe(false)
})

test("the matrix has Claude, its provider row, and the others", () => {
  const matrix = connectionMatrix("ok", connectionAdapters().map((adapter) => ({ id: adapter.kind, facts: adapter.facts, found: null, providerFound: null, canProvider: adapter.canProvider })))
  const ids = matrix.map((row) => row.id)
  expect(ids).toContain("claude:provider")
  expect(ids).toEqual(expect.arrayContaining(["codex", "kimi", "grok"]))
  const claude = matrix.find((row) => row.id === "claude")
  expect(claude?.cells.slack.state).toBe("unknown")
  expect(matrix.find((row) => row.id === "claude:provider")?.cells.slack.hint).toMatch(/claude\.ai/)
  expect(matrix.find((row) => row.id === "grok")?.cells.slack.hint).toMatch(/Slack or Gmail/)
  expect(rows().length).toBe(connectionAdapters().length)
})
