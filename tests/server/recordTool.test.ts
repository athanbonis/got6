import { expect, test } from "vitest"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { HELD_LEAD_TOOL_NAMES, LEAD_SEARCH_RECORD_TOOL, LEAD_TOOL_NAMES } from "../../src/server/engine/toolNames.js"
import { createMemoryLeadDesk } from "../../src/server/lead/leadDesk.js"
import { LEAD_TOOL_TIERS } from "../../src/server/lead/leadStructural.js"
import { leadIntroText, leadMcpTools } from "../../src/server/lead/leadTools.js"
import { createTurnChecks } from "../../src/server/lead/turnChecks.js"
import { failedCheck } from "../../src/shared/recordCheck.js"

const SNAPSHOT: EngineSnapshot = { spaces: [{ id: "desk", label: "Lead desk" }], agents: [] }

function tools(searchRecord?: Parameters<typeof leadMcpTools>[0]["searchRecord"], active: "ok" | "paused" | "off" = "ok") {
  const desk = createMemoryLeadDesk()
  return leadMcpTools({
    active: () => active,
    snapshot: () => SNAPSHOT,
    messages: () => [],
    acknowledged: () => new Set(),
    waiting: () => new Map(),
    deskWorkspaceId: () => "desk",
    decisions: () => desk.data().decisions,
    addDecision: (decision) => desk.addDecision(decision),
    withdraw: (id, reason) => desk.close(id, { how: "withdrawn", at: "t", reason }),
    ...(searchRecord ? { searchRecord } : {}),
  })
}

test("search_record is in every lead's tools, read tier, and the intro tells the lead to use it", () => {
  expect(LEAD_TOOL_NAMES).toContain(LEAD_SEARCH_RECORD_TOOL)
  expect(HELD_LEAD_TOOL_NAMES).toContain(LEAD_SEARCH_RECORD_TOOL)
  expect(LEAD_TOOL_TIERS[LEAD_SEARCH_RECORD_TOOL]).toBe("read")
  const text = leadIntroText("Got6", "")
  expect(text).toContain(`call ${LEAD_SEARCH_RECORD_TOOL}`)
  expect(text).toContain("summaries, not the record")
  expect(text).toContain('say "not checked" in one clause')
})

test("offered only when wired; passes plain words, the space and the repo", async () => {
  expect(tools().some((tool) => tool.name === LEAD_SEARCH_RECORD_TOOL)).toBe(false)
  const seen: unknown[] = []
  const tool = tools(async (input) => (seen.push(input), { ok: true, text: "lines" })).find((candidate) => candidate.name === LEAD_SEARCH_RECORD_TOOL)
  expect(tool).toBeDefined()
  expect(await tool?.call({ query: "Provider KEYS", space: "Plans", repo: "got6:src" })).toEqual({ text: "lines", isError: false })
  expect(seen).toEqual([{ words: ["provider", "keys"], space: "Plans", repo: "got6:src" }])
})

test("refusals: bad query never reaches the search; a search error is refused; paused and off refuse", async () => {
  const seen: unknown[] = []
  const tool = tools(async (input) => (seen.push(input), { ok: false, error: "No space." })).find((candidate) => candidate.name === LEAD_SEARCH_RECORD_TOOL)
  for (const query of [undefined, "", "  ", "x".repeat(300), "a\nb", 7]) expect(await tool?.call({ query }), String(query)).toMatchObject({ isError: true })
  expect(await tool?.call("nope")).toMatchObject({ isError: true })
  expect(seen).toEqual([])
  expect(await tool?.call({ query: "keys", space: "x" })).toEqual({ text: "No space.", isError: true })
  for (const active of ["paused", "off"] as const) {
    const gated = tools(async () => ({ ok: true, text: "x" }), active).find((candidate) => candidate.name === LEAD_SEARCH_RECORD_TOOL)
    expect(await gated?.call({ query: "keys" })).toMatchObject({ isError: true })
  }
})

test("a turn's checks are kept per pane, merged on take, and cleared", () => {
  const checks = createTurnChecks()
  checks.add("p1", failedCheck())
  checks.add("p1", { searched: ["decisions"], found: true, failed: false })
  checks.add("p2", failedCheck())
  expect(checks.take("p1")).toEqual({ searched: ["decisions"], found: true, failed: false })
  expect(checks.take("p1")).toBeNull()
  expect(checks.take("p2")).toEqual(failedCheck())
})
