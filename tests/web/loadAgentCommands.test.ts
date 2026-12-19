import { afterEach, expect, test, vi } from "vitest"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

const CLEAR = { name: "clear", description: "End this conversation; Got6 starts the agent fresh", source: "built-in", warning: "Starts fresh: the agent forgets this conversation.", got6: "fresh" }
const AGENT = { paneId: "w9:p1", agentType: "claude", model: null }

test("a /clear sent before the list loaded still finds Got6's start fresh: the list is loaded first, then kept", async () => {
  const asked: string[] = []
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url)
    return new Response(JSON.stringify([CLEAR]), { status: 200, headers: { "content-type": "application/json" } })
  })
  const { loadAgentCommands } = await import("../../web/src/useAgentCommands.js")
  const { got6Action } = await import("../../web/src/slashMenu.js")
  const list = await loadAgentCommands(AGENT)
  expect(got6Action("/clear", list)).toMatchObject({ action: "fresh" })
  expect(await loadAgentCommands(AGENT)).toEqual(list)
  expect(asked).toEqual(["/api/agents/w9%3Ap1/commands"])
})
