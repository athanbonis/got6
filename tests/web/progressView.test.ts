import { expect, test } from "vitest"
import type { Decision } from "../../src/shared/leadDesk.js"
import type { Agent, PendingPermission } from "../../src/shared/types.js"
import type { ProgressJob } from "../../web/src/progress.js"
import { chainOf, clock, doneRows, followUpRows, jobMeta, linkParts, queuedRows, spaceRepo, waitingRows, withoutWho } from "../../web/src/progressView.js"

const plan = (states: ("open" | "done" | "failed")[], pr = false) => ({
  updatedAt: "2026-12-17T10:00:00Z",
  items: states.map((state, i) => ({ text: `s${i}`, state, at: "2026-12-17T09:00:00Z", ...(pr && i === 0 ? { pr: { repo: "example/app", number: 179 } } : {}) })),
})

test("chainOf marks the first open step and links a PR step", () => {
  const chain = chainOf(plan(["done", "failed", "open", "open"], true))
  expect(chain.map((s) => [s.state, s.current])).toEqual([["done", false], ["failed", false], ["open", true], ["open", false]])
  expect(chain[0]?.href).toBe("https://github.com/example/app/pull/179")
  expect(chain[1]?.href).toBeNull()
  expect(chainOf(undefined)).toEqual([])
  expect(chainOf(plan(["done"])).some((s) => s.current)).toBe(false)
})

test("linkParts links #n and run n, and nothing without a repo", () => {
  expect(linkParts("rebase after #179 and run 5521 again", "example/app")).toEqual([
    { text: "rebase after " },
    { text: "#179", href: "https://github.com/example/app/pull/179" },
    { text: " and " },
    { text: "run 5521", href: "https://github.com/example/app/actions/runs/5521" },
    { text: " again" },
  ])
  expect(linkParts("see #12", null)).toEqual([{ text: "see #12" }])
  expect(linkParts("plain", "example/app")).toEqual([{ text: "plain" }])
})

test("spaceRepo reads the plan, attached repos, then links", () => {
  expect(spaceRepo({ plan: plan(["open"], true), links: [] })).toBe("example/app")
  expect(spaceRepo({ attachedRepos: [{ id: "1", name: "x", path: "/x", github: "example/x" }], links: [] })).toBe("example/x")
  expect(spaceRepo({ links: [{ label: "PR", url: "https://github.com/example/y/pull/3" }] })).toBe("example/y")
  expect(spaceRepo({ links: [] })).toBeNull()
})

test("queued messages and follow-ups become rows", () => {
  const ana = { paneId: "a", name: "Ana", gone: false, leadQueue: [{ text: "rebase", at: "t1" }] } as unknown as Agent
  const bob = { paneId: "b", name: "Bob", gone: true, leadQueue: [{ text: "x", at: "t2" }] } as unknown as Agent
  expect(queuedRows([ana, bob]).map((r) => [r.to, r.text])).toEqual([["Ana", "rebase"]])
  expect(followUpRows([{ id: "f", line: "After Ana", message: "m", held: true }])).toEqual([{ key: "f", line: "After Ana", held: true }])
  expect(followUpRows(undefined)).toEqual([])
})

const card = (over: Partial<Decision>): Decision =>
  ({ id: "c", title: "Keep it?", options: ["Yes", "No"], pick: null, why: "", assumed: [], priority: "today", about: { workspaceId: "s1", space: null, paneId: null, agent: "Ana", sessionId: null, pr: null }, at: "2026-12-17T10:00:00Z", answer: null, ...over }) as Decision

test("waitingRows: this space's open cards and asks, oldest first, Review for actions and asks", () => {
  const ask = { id: "p", paneId: "a", toolName: "Bash", description: "git push", at: Date.parse("2026-12-17T09:00:00Z") } as PendingPermission
  const rows = waitingRows({
    spaceId: "s1",
    agents: [{ paneId: "a", name: "Ana" }],
    asks: [ask, { ...ask, id: "q", paneId: "other" }],
    decisions: [card({}), card({ id: "d", actions: [{ kind: "merge" } as never], at: "2026-12-17T11:00:00Z" }), card({ id: "e", answer: { option: "Yes" } as never }), card({ id: "f", options: [] }), card({ id: "g", about: { workspaceId: "s2" } as never })],
  })
  expect(rows.map((r) => [r.key, r.kind, r.action])).toEqual([["ask-p", "ask", "Review"], ["card-c", "card", "Answer"], ["card-d", "card", "Review"]])
})

test("doneRows: finished jobs newest first with a clock time; jobMeta says helpers working", () => {
  const job = (paneId: string, finishedAt: number): ProgressJob => ({ paneId, workspaceId: "s1", name: paneId, kind: "Claude", state: "done", startedAt: finishedAt - 41 * 60_000, helperWorking: false, finishedAt, steps: { done: 6, total: 6 }, helpers: [] })
  const a = new Date(2026, 11, 17, 13, 5).getTime()
  const b = new Date(2026, 11, 17, 14, 20).getTime()
  const rows = doneRows({ recent: [job("a", a)], today: [job("b", b)] })
  expect(rows.map((r) => r.time)).toEqual([clock(b), clock(a)])
  expect(rows[0]?.text).toBe("b finished · 6 steps · 41 min")
  expect(jobMeta({ ...job("x", a), state: "running", helperWorking: true, steps: { done: 1, total: 3 } })).toBe("Claude · 1 of 3 · helpers working")
})

test("a card's title drops the asker the row already names", () => {
  expect(withoutWho("search-index asks: keep it?", "search-index")).toBe("keep it?")
  expect(withoutWho("Keep it?", "search-index")).toBe("Keep it?")
})
