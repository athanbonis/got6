import { expect, test } from "vitest"
import { createCodexSession } from "../../src/server/engine/codex/codexAppServer.js"
import type { ActivityStep } from "../../src/shared/activity.js"

// A Codex web search in "What it did": its query is only known when it is done, so it is one step then.
function stepsOf(items: { method: string; item: Record<string, unknown>; threadId?: string }[]): ActivityStep[] {
  const codex = createCodexSession({ resumeId: null, cwd: "/work", mode: "auto", readOnly: false }, { write: () => true, ask: async () => ({ allow: false, reason: "" }), emit: () => undefined, stop: () => undefined })
  return items.flatMap(({ method, item, threadId }) => codex.readLine(JSON.stringify({ method, params: { item, ...(threadId === undefined ? {} : { threadId }) } })).steps)
}
const started = { method: "item/started", item: { type: "webSearch", id: "ws1", query: "", action: null } }
const ended = (more: Record<string, unknown>) => ({ method: "item/completed", item: { type: "webSearch", id: "ws1", query: "", action: null, ...more } })

test("a search is one step with its query and the pages it found", () => {
  const results = [{ title: "Tides", url: "https://example.com/tides", snippet: "s", domain: "example.com" }, { title: 3 }]
  expect(stepsOf([started, ended({ query: "tides today", action: { type: "search", query: "tides today", queries: ["tides today"] }, results })])).toEqual([
    { kind: "tool", toolUseId: "ws1", name: "Web search", category: "web", input: "tides today", helper: null },
    { kind: "result", toolUseId: "ws1", output: "Tides\nhttps://example.com/tides", error: false, helper: null },
  ])
})

test("several queries in one search are all shown", () => {
  expect(stepsOf([started, ended({ query: "a ...", action: { type: "search", query: null, queries: ["a", "b"] } })])[0]).toMatchObject({ input: "a\nb" })
})

test("an opened page shows its address, also one it looked for text in", () => {
  expect(stepsOf([started, ended({ action: { type: "openPage", url: "https://example.com/x" } })])[0]).toMatchObject({ name: "Open web page", category: "web", input: "https://example.com/x" })
  expect(stepsOf([started, ended({ action: { type: "findInPage", url: "https://example.com/x", pattern: "tide" } })])[0]).toMatchObject({ name: "Open web page", input: "https://example.com/x\nLooked for: tide" })
})

test("a search with no details still shows once", () => {
  expect(stepsOf([started, ended({})]).filter((step) => step.kind === "tool")).toHaveLength(1)
})
