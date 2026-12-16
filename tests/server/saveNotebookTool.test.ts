import { expect, test } from "vitest"
import { NOTEBOOK_EMPTY_TEXT, NOTEBOOK_GONE_TEXT, NOTEBOOK_SAVED_CUT_TEXT, NOTEBOOK_SAVED_TEXT, saveNotebookTool } from "../../src/server/agentTools/saveNotebookTool.js"
import { MAX_NOTEBOOK_LENGTH } from "../../src/shared/notebook.js"
import { AGENT_TOOL_NAMES, HELD_LEAD_TOOL_NAMES, PRE_ALLOWED_AGENT_TOOLS, SAVE_NOTEBOOK_TOOL } from "../../src/server/engine/toolNames.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"

const snapshot = (sessionId: string | null = "s1"): EngineSnapshot => ({ spaces: [], agents: [{ paneId: "p1", tabId: "t1", workspaceId: "w1", name: "fixer", agentType: "codex", status: "working", sessionId, cwd: "/x" }] })
const signal = new AbortController().signal

function setup(over: { snap?: EngineSnapshot | null; written?: boolean } = {}) {
  const saved: { pane: string; session: string; text: string }[] = []
  const tool = saveNotebookTool({
    paneId: "p1",
    snapshot: () => (over.snap === undefined ? snapshot() : over.snap),
    save: async (pane, session, text) => (saved.push({ pane, session, text }), over.written !== false),
  })
  return { tool, saved }
}

test("it saves the caller's own notebook for the session running now", async () => {
  const { tool, saved } = setup()
  expect(await tool.call({ text: "# Goal\nShip it" }, { signal })).toEqual({ text: NOTEBOOK_SAVED_TEXT, isError: false })
  expect(saved).toEqual([{ pane: "p1", session: "s1", text: "# Goal\nShip it" }])
})

test("an empty text is refused and nothing is written", async () => {
  const { tool, saved } = setup()
  for (const args of [{ text: "  " }, { text: 5 }, {}, null]) expect(await tool.call(args, { signal })).toEqual({ text: NOTEBOOK_EMPTY_TEXT, isError: true })
  expect(saved).toEqual([])
})

test("a notebook that is too long is cut to fit, and the agent is told", async () => {
  const { tool, saved } = setup()
  const long = `# Goal\n${"x".repeat(MAX_NOTEBOOK_LENGTH * 2)}`
  expect(await tool.call({ text: long }, { signal })).toEqual({ text: NOTEBOOK_SAVED_CUT_TEXT, isError: false })
  expect(saved[0].text.length).toBeLessThanOrEqual(MAX_NOTEBOOK_LENGTH)
})

test("nothing is written for a run that is no longer the agent's, an agent Got6 cannot see or a failed write", async () => {
  const { tool, saved } = setup()
  expect(await tool.call({ text: "# Goal\nA" }, { signal, sameRun: () => false })).toEqual({ text: NOTEBOOK_GONE_TEXT, isError: true })
  expect(saved).toEqual([])
  expect((await setup({ snap: null }).tool.call({ text: "# Goal\nA" }, { signal })).isError).toBe(true)
  expect((await setup({ snap: snapshot(null) }).tool.call({ text: "# Goal\nA" }, { signal })).isError).toBe(true)
  expect((await setup({ written: false }).tool.call({ text: "# Goal\nA" }, { signal })).isError).toBe(true)
})

test("only the held lead's list and the kinds that ask for it have it; the shared agent lists do not", () => {
  expect(HELD_LEAD_TOOL_NAMES).toContain(SAVE_NOTEBOOK_TOOL)
  expect(AGENT_TOOL_NAMES).not.toContain(SAVE_NOTEBOOK_TOOL)
  expect(PRE_ALLOWED_AGENT_TOOLS).not.toContain(SAVE_NOTEBOOK_TOOL)
})
