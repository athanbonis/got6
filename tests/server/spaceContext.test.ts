import { expect, test } from "vitest"
import { createStartContext, decisionsContextText, folderSpaceText, RECORD_DECISION_LINE, spaceContextText } from "../../src/server/spaces/spaceContext.js"

test("decisions: the recent list, and how to add one for kinds with Got6's tools", () => {
  expect(decisionsContextText(null, false)).toBeNull()
  expect(decisionsContextText(null, true)).toBe(RECORD_DECISION_LINE)
  expect(decisionsContextText("Recent", true)).toBe(`Recent\n${RECORD_DECISION_LINE}`)
  expect(decisionsContextText("Recent", false)).toBe("Recent")
})

const agent = { paneId: "w1:p9", workspaceId: "w1" }

test("a folder agent is told its repos, how to get a worktree and to work from inside it", () => {
  const repos = [{ name: "api", path: "C:/repos/api" }]
  const text = folderSpaceText(repos, "Use the worktree tool.")
  expect(text).toContain("- api: C:/repos/api")
  expect(text).toContain("Use the worktree tool.")
  expect(text).toContain("run repo commands (git, tests, builds, code reviews) from inside it, e.g. `cd <worktree>`")
  expect(text).toContain("ask the owner or review the diff by hand")
  expect(folderSpaceText(repos, null)).not.toContain("cd <worktree>")
  expect(folderSpaceText([], "Use the worktree tool.")).toContain("No repos are attached to this space yet.")
})

test("the context names the space, its topic and each link", () => {
  const text = spaceContextText("garden", { topic: "Billing rewrite", links: [{ label: "Repo", url: "https://example.com/r" }, { label: "", url: "https://example.com/b" }] })
  expect(text).toBe("About this space (garden): Billing rewrite\nLinks:\n- Repo: https://example.com/r\n- https://example.com/b")
})

test("links alone or a topic alone; nothing when both are empty", () => {
  expect(spaceContextText("g", { topic: "", links: [{ label: "A", url: "https://example.com/" }] })).toBe("About this space (g):\nLinks:\n- A: https://example.com/")
  expect(spaceContextText("g", { topic: "T", links: [] })).toBe("About this space (g): T")
  expect(spaceContextText("g", { topic: "", links: [] })).toBeNull()
})

test("an agent the app started is taken once", () => {
  const context = createStartContext()
  expect(context.take(agent)).toBe(false)
  context.started(agent)
  expect(context.take({ ...agent, workspaceId: "w2" })).toBe(false)
  expect(context.take(agent)).toBe(true)
  expect(context.take(agent)).toBe(false)
})

test("a refused send gives it back for the next one", () => {
  const context = createStartContext()
  context.started(agent)
  expect(context.take(agent)).toBe(true)
  context.giveBack(agent)
  expect(context.take(agent)).toBe(true)
})

test("an entry older than a day is dropped, and at most 100 are kept", () => {
  let clock = 0
  const context = createStartContext(() => clock)
  context.started(agent)
  clock = 24 * 60 * 60_000 + 1
  expect(context.take(agent)).toBe(false)
  for (let i = 0; i <= 100; i++) context.started({ paneId: `p${i}`, workspaceId: "w1" })
  expect(context.take({ paneId: "p0", workspaceId: "w1" })).toBe(false)
  expect(context.take({ paneId: "p100", workspaceId: "w1" })).toBe(true)
})
