import { expect, test } from "vitest"
import type { Decision } from "../../src/shared/leadDesk.js"
import type { Agent, FinishedJob, PendingPermission } from "../../src/shared/types.js"
import { clock, doneRows, doneText, followUpRows, linkParts, planErrorText, planSummary, queuedRows, spaceRepo, stepRows, waitingRows, whyText, withoutWho } from "../../web/src/progressView.js"

type Item = { text: string; state: "open" | "done" | "failed" | "skipped"; at: string; [more: string]: unknown }
const plan = (states: Item["state"][], pr = false) => ({
  updatedAt: "2026-12-17T10:00:00Z",
  items: states.map((state, i) => ({ text: `s${i}`, state, at: "2026-12-17T09:00:00Z", ...(pr && i === 0 ? { pr: { repo: "example/app", number: 179 } } : {}) })),
})
const rich = (items: Partial<Item>[]) => ({ updatedAt: "t", items: items.map((item, i) => ({ text: `s${i}`, state: "open" as const, at: "t", ...item })) })

test("planSummary is the compact line for the space list; skipped steps do not count", () => {
  expect(planSummary(undefined)).toBeNull()
  expect(planSummary({ items: [], updatedAt: "t" })).toBeNull()
  expect(planSummary(rich([{ state: "done" }, { state: "done" }, { text: "CI" }, { state: "skipped" }, { text: "merge" }]))?.line).toBe("2/4 · now: CI")
  expect(planSummary(rich([{ state: "done" }, { text: "merge", gate: true, after: ["s0"] }]))?.line).toBe("1/2 · now: merge (your OK)")
  expect(planSummary(rich([{ state: "done" }, { text: "b", after: ["c"] }, { text: "c", after: ["b"] }]))?.line).toBe("1/3 · now: b")
  expect(planSummary(rich([{ state: "done" }, { state: "skipped" }]))?.line).toBe("1/1 · done")
})

test("spaceRepo reads the plan, attached repos, then links", () => {
  expect(spaceRepo({ plan: plan(["open"], true), links: [] })).toBe("example/app")
  expect(spaceRepo({ attachedRepos: [{ id: "1", name: "x", path: "/x", github: "example/x" }], links: [] })).toBe("example/x")
  expect(spaceRepo({ links: [{ label: "PR", url: "https://github.com/example/y/pull/3" }] })).toBe("example/y")
  expect(spaceRepo({ links: [] })).toBeNull()
})

test("plan action errors and the Ask why words are short and plain", () => {
  expect(planErrorText("no_step")).toBe("The lead changed the plan. It shows again now.")
  expect(planErrorText("not_open")).toBe("That step already changed.")
  expect(planErrorText("network")).toBe("No answer from Got6.")
  expect(planErrorText("weird")).toBe("Could not do that.")
  expect(whyText("CI")).toBe("Why CI?")
})

test("stepRows marks the first open step and links a PR step", () => {
  const rows = stepRows(plan(["done", "failed", "open", "open"], true))
  expect(rows.map((s) => [s.state, s.current])).toEqual([["done", false], ["failed", false], ["open", true], ["open", false]])
  expect(rows[0]?.href).toBe("https://github.com/example/app/pull/179")
  expect(rows[1]?.href).toBeNull()
  expect(stepRows(undefined)).toEqual([])
  expect(stepRows(plan(["done"])).some((s) => s.current)).toBe(false)
})

test("stepRows: waiting-on comes from after, a skipped step does not hold anyone, a gate needs the OK", () => {
  const rows = stepRows(rich([{ state: "done" }, { text: "CI", after: ["s0"], est: "~6 min" }, { text: "merge", gate: true, after: ["CI"] }, { text: "restart", after: ["merge"] }]))
  expect(rows.map((r) => [r.current, r.waitingOn, r.needsOk])).toEqual([[false, null, false], [true, null, false], [false, "CI", false], [false, "merge", false]])
  expect(rows[1]?.est).toBe("~6 min")
  const freed = stepRows(rich([{ state: "skipped" }, { text: "merge", gate: true, after: ["s0"], why: "It changes main." }]))
  expect(freed[1]).toMatchObject({ waitingOn: null, needsOk: true, current: true, why: "It changes main." })
  expect(freed[0]).toMatchObject({ current: false, needsOk: false })
  const done = stepRows(rich([{ state: "done", gate: true, result: { label: "Merged", url: "https://x.y" } }]))
  expect(done[0]).toMatchObject({ needsOk: false, result: { label: "Merged", url: "https://x.y" } })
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

const job = (id: string, at: number, extra: Partial<FinishedJob> = {}): FinishedJob => ({ id, paneId: id, name: `${id}-agent`, at: new Date(at).toISOString(), said: "Added the index. It takes 12 s.", ...extra })

test("doneRows: this day's jobs with a clock time, what was done and who", () => {
  const a = new Date(2026, 11, 17, 14, 20).getTime()
  const b = new Date(2026, 11, 17, 0, 5).getTime()
  const yesterday = new Date(2026, 11, 16, 23, 55).getTime()
  const rows = doneRows({ finished: [job("a", a), job("b", b, { said: "" }), job("c", yesterday)] }, new Date(2026, 11, 17, 15, 0).getTime())
  expect(rows).toEqual([
    { key: "a", time: clock(a), text: "Added the index", who: "a-agent" },
    { key: "b", time: clock(b), text: "finished", who: "b-agent" },
  ])
})

test("doneRows: a done plan step names the first job after it began", () => {
  const at = (hour: number): number => new Date(2026, 11, 17, hour, 0).getTime()
  const jobs = [job("r3", at(13), { paneId: "p" }), job("r2", at(12), { paneId: "p" }), job("r1", at(9), { paneId: "p" })]
  const plan = { updatedAt: "", items: [{ text: "Speed up orders", state: "done" as const, agent: "p", at: new Date(at(10)).toISOString() }, { text: "Later", state: "open" as const, agent: "p", at: new Date(at(8)).toISOString() }] }
  expect(doneRows({ finished: jobs, plan }, at(15)).map((row) => row.text)).toEqual(["Added the index", "Speed up orders", "Added the index"])
})

test("doneText: the first sentence, plain and short", () => {
  expect(doneText("**Fixed** the `date` picker. More to say.")).toBe("Fixed the date picker")
  expect(doneText("Done. The old endpoint now redirects. Bye.")).toBe("Done. The old endpoint now redirects")
  expect(doneText("## Done\nThe menu opens in v1.2.3 again.")).toBe("Done: The menu opens in v1.2.3 again")
  expect(doneText("The usage report is ready:")).toBe("The usage report is ready")
  expect(doneText("")).toBe("")
  const long = doneText("word ".repeat(60))
  expect(long.length).toBeLessThanOrEqual(90)
  expect(long.endsWith("word…")).toBe(true)
})

test("a card's title drops the asker the row already names", () => {
  expect(withoutWho("search-index asks: keep it?", "search-index")).toBe("keep it?")
  expect(withoutWho("Keep it?", "search-index")).toBe("Keep it?")
})
