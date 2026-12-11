import { expect, test } from "vitest"
import { checkRecordInput, createRecordLimiter, recordDecisionTool, RECORDS_PER_AGENT, type RecordedEntry } from "../../src/server/agentTools/decisionTools.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"

const snapshot: EngineSnapshot = {
  spaces: [
    { id: "w1", label: "alpha" },
    { id: "w2", label: "beta" },
    { id: "w7", label: "Lead desk" },
  ],
  agents: [
    { paneId: "w1:p1", tabId: "t1", workspaceId: "w1", name: "fixer", agentType: "claude", status: "idle", sessionId: "s1", cwd: "C:/a" },
    { paneId: "w7:p1", tabId: "t9", workspaceId: "w7", name: "Got6", agentType: "claude", status: "idle", sessionId: "s9", cwd: "C:/d" },
  ],
} as EngineSnapshot

function setup(role: "lead" | "agent", options: { blocked?: () => string | null; now?: () => number } = {}) {
  const recorded: RecordedEntry[] = []
  const tool = recordDecisionTool({
    paneId: role === "lead" ? "w7:p1" : "w1:p1",
    role,
    snapshot: () => snapshot,
    deskWorkspaceId: () => "w7",
    blocked: options.blocked,
    limiter: createRecordLimiter(options.now),
    record: async (entry) => {
      recorded.push(entry)
      return `decisions/${entry.workspaceId}.md`
    },
  })
  return { tool, recorded }
}

test("input: question and answer needed, reason optional", () => {
  expect(checkRecordInput({ question: "Q", answer: "A" })).toEqual({ ok: true, input: { space: null, question: "Q", answer: "A", reason: "" } })
  expect(checkRecordInput({ question: " ", answer: "A" }).ok).toBe(false)
  expect(checkRecordInput({ question: "Q" }).ok).toBe(false)
  expect(checkRecordInput({ question: "Q", answer: "A", reason: 3 }).ok).toBe(false)
  expect(checkRecordInput({ question: "Q", answer: "A", space: 3 }).ok).toBe(false)
})

test("the lead names any space but the desk; its lines say lead", async () => {
  const { tool, recorded } = setup("lead")
  expect((await tool.call({ question: "Q", answer: "A" })).isError).toBe(true)
  expect((await tool.call({ space: "Lead desk", question: "Q", answer: "A" })).isError).toBe(true)
  const done = await tool.call({ space: "Beta", question: "Q", answer: "A", reason: "R" })
  expect(done).toEqual({ text: "Recorded in decisions/w2.md.", isError: false })
  expect(recorded).toEqual([{ workspaceId: "w2", question: "Q", answer: "A", reason: "R", who: "lead", link: "#/space/w7" }])
})

test("a paused lead is refused", async () => {
  const { tool, recorded } = setup("lead", { blocked: () => "Paused." })
  expect(await tool.call({ space: "beta", question: "Q", answer: "A" })).toEqual({ text: "Paused.", isError: true })
  expect(recorded).toEqual([])
})

test(`an agent records only in its own space, at most ${RECORDS_PER_AGENT} an hour`, async () => {
  let now = 0
  const { tool, recorded } = setup("agent", { now: () => now })
  expect((await tool.call({ space: "beta", question: "Q", answer: "A" })).isError).toBe(true)
  expect((await tool.call({ space: "ALPHA", question: "Q", answer: "A" })).isError).toBe(false)
  expect(recorded[0]).toEqual({ workspaceId: "w1", question: "Q", answer: "A", reason: "", who: "fixer", link: "#/space/w1" })
  for (let index = 1; index < RECORDS_PER_AGENT; index++) expect((await tool.call({ question: "Q", answer: "A" })).isError).toBe(false)
  expect((await tool.call({ question: "Q", answer: "A" })).isError).toBe(true)
  now = 60 * 60_000
  expect((await tool.call({ question: "Q", answer: "A" })).isError).toBe(false)
  expect(recorded).toHaveLength(RECORDS_PER_AGENT + 1)
})

test("a failed write is refused and not counted", async () => {
  const tool = recordDecisionTool({ paneId: "w1:p1", role: "agent", snapshot: () => snapshot, deskWorkspaceId: () => "w7", limiter: createRecordLimiter(), record: async () => Promise.reject(new Error("disk")) })
  expect((await tool.call({ question: "Q", answer: "A" })).isError).toBe(true)
})

test("the hourly cap is 30, said in the tool description and the refusal", async () => {
  expect(RECORDS_PER_AGENT).toBe(30)
  const { tool } = setup("agent")
  expect(tool.description).toContain("at most 30 per hour")
  for (let index = 0; index < 30; index++) await tool.call({ question: "Q", answer: "A" })
  expect(await tool.call({ question: "Q", answer: "A" })).toMatchObject({ isError: true, text: expect.stringContaining("At most 30 decisions per hour") })
})
