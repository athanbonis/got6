import { expect, test } from "vitest"
import { checkPrEvents, checkPrRef, ciLine, ciState, prBriefLine, prVerdict, quoteOf, timeoutLine, type PrFacts } from "../../src/shared/prWatch.js"
import { parseInline, parsePrFacts, prInlineArgs, prViewArgs } from "../../src/server/prs/prFacts.js"
import { createSeenBook } from "../../src/server/prs/prSeen.js"
import { pollDelay, waitForPr, waitTimer, type ReadPr } from "../../src/server/prs/prWait.js"
import { ghReadsOnly } from "../../src/server/lead/ghReads.js"
import { ciStatusTool, prBriefTool, prTools, waitForTool } from "../../src/server/agentTools/prTools.js"
import type { GhRunner } from "../../src/server/core/gh.js"
import { AGENT_TOOL_NAMES, HELD_LEAD_TOOL_NAMES, PRE_ALLOWED_AGENT_TOOLS } from "../../src/server/engine/toolNames.js"

const facts = (change: Partial<PrFacts> = {}, results: ("pass" | "fail" | "running")[] = ["pass", "pass", "running"]): PrFacts => ({
  number: 212,
  state: "open",
  draft: false,
  mergeable: "mergeable",
  review: "approved",
  checks: results.map((result, index) => ({ name: `job${index}`, result })),
  notes: [],
  reviews: [],
  requested: [],
  ...change,
})

test("a PR is given as a URL, owner/name#number, or a number with repo", () => {
  expect(checkPrRef("https://github.com/own/repo/pull/212", undefined)).toEqual({ repo: "own/repo", number: 212 })
  expect(checkPrRef("https://github.com/own/repo/pull/212/files", undefined)).toEqual({ repo: "own/repo", number: 212 })
  expect(checkPrRef("own/repo#212", undefined)).toEqual({ repo: "own/repo", number: 212 })
  expect(checkPrRef("#212", "own/repo")).toEqual({ repo: "own/repo", number: 212 })
  expect(checkPrRef(212, "own/repo")).toEqual({ repo: "own/repo", number: 212 })
  expect(checkPrRef(212, undefined)).toBeNull()
  expect(checkPrRef("212", "bad")).toBeNull()
  expect(checkPrRef("0", "own/repo")).toBeNull()
  expect(checkPrRef("https://evil.example/own/repo/pull/1", undefined)).toBeNull()
  expect(checkPrRef("--repo", "own/repo")).toBeNull()
})

test("the events: one word or a list, default green and red", () => {
  expect(checkPrEvents(undefined)).toEqual(["green", "red"])
  expect(checkPrEvents("merged")).toEqual(["merged"])
  expect(checkPrEvents(["green", "green", "conflicting", "comments", "review"])).toEqual(["green", "conflicting", "comments", "review"])
  expect(checkPrEvents("later")).toBeNull()
  expect(checkPrEvents([])).toBeNull()
})

test("ci states and lines", () => {
  expect(ciState(facts({}, ["pass", "pass", "pass"]))).toBe("green")
  expect(ciState(facts({}, ["pass", "fail", "running"]))).toBe("red")
  expect(ciState(facts({}, ["pass", "running"]))).toBe("pending")
  expect(ciState(facts({}, []))).toBe("none")
  expect(ciLine(facts({}, ["pass", "pass", "pass"]))).toBe("ci: green #212 (3/3 checks)")
  expect(ciLine(facts({}, ["pass", "fail", "fail"]))).toBe("ci: red #212 (1/3 checks; failing: job1, job2)")
  expect(ciLine(facts({}, ["pass", "pass", "running"]))).toBe("ci: pending #212 (2/3 checks)")
  expect(ciLine(facts({}, []))).toBe("ci: none #212 (no checks)")
})

test("failing names are capped at three, one line, no commas inside a name", () => {
  const many = { ...facts({}, []), checks: ["a", "b,x", "c\nd", "e", "f"].map((name) => ({ name, result: "fail" as const })) }
  expect(ciLine(many)).toBe("ci: red #212 (0/5 checks; failing: a, b x, c d +2)")
})

test("pr_brief line, with unseen comments and reviews", () => {
  expect(prBriefLine(facts({}, ["pass", "pass", "pass"]))).toBe("pr: open #212, mergeable, review approved, ci green 3/3")
  expect(prBriefLine(facts({ mergeable: "conflicting", review: "", draft: true }, ["pass", "fail"]))).toBe("pr: draft #212, conflicting, review none, ci red 1/2 (failing: job1)")
  expect(prBriefLine(facts({ state: "merged" }))).toBe("pr: merged #212")
  expect(prBriefLine(facts({ state: "closed" }))).toBe("pr: closed #212")
  const busy = facts({ notes: [{ who: "g", text: "a", at: 10 }, { who: "g", text: "b", at: 20 }], reviews: [{ who: "g", state: "approved", at: 30 }] }, ["pass"])
  expect(prBriefLine(busy, 0)).toBe("pr: open #212, mergeable, review approved, ci green 1/1, unseen 2 comments 1 review")
  expect(prBriefLine(busy, 15)).toBe("pr: open #212, mergeable, review approved, ci green 1/1, unseen 1 comment 1 review")
  expect(prBriefLine(busy, 30)).toBe("pr: open #212, mergeable, review approved, ci green 1/1")
})

test("what ends a wait", () => {
  const green = facts({}, ["pass", "pass"])
  expect(prVerdict(green, ["green", "red"])).toBe("ci: green #212 (2/2 checks)")
  expect(prVerdict(green, ["merged"])).toBeNull()
  expect(prVerdict(facts({}, ["pass", "running"]), ["green", "red"])).toBeNull()
  expect(prVerdict(facts({}, ["fail", "running"]), ["green", "red"])).toBe("ci: red #212 (0/2 checks; failing: job0)")
  expect(prVerdict(facts({}, ["fail"]), ["green"])).toBeNull()
  expect(prVerdict(facts({ mergeable: "conflicting" }, ["pass", "running"]), ["conflicting", "green"])).toBe("pr: conflicting #212")
  expect(prVerdict(facts({ mergeable: "conflicting" }), ["green"])).toBeNull()
  expect(prVerdict(facts({ state: "merged" }), ["green"])).toBe("pr: merged #212")
  expect(prVerdict(facts({ state: "closed" }), ["merged"])).toBe("pr: closed #212")
  expect(timeoutLine(540_000, facts({}, ["pass", "pass", "running"]), ["green", "red"])).toBe("timeout: 9m, ci pending #212 (2/3 checks)")
  expect(timeoutLine(60_000, facts(), ["merged"])).toBe("timeout: 1m, pr open #212")
  expect(timeoutLine(30_000, null, [])).toBe("timeout: 30s")
})

test("new comments and reviews: counted after the baseline, who and the first line of the newest, capped", () => {
  const long = `${"x".repeat(100)}`
  const f = facts({
    notes: [
      { who: "ann", text: "old one", at: 5 },
      { who: "george", text: "first\nsecond", at: 20 },
      { who: "george", text: `Can we rename "this"?\nMore`, at: 30 },
    ],
  })
  expect(prVerdict(f, ["comments"], { since: 10, requested: [] })).toBe("pr: 2 new comments #212 (george: \"Can we rename 'this'?\")")
  expect(prVerdict(f, ["comments"], { since: 25, requested: [] })).toBe("pr: 1 new comment #212 (george: \"Can we rename 'this'?\")")
  expect(prVerdict(f, ["comments"], { since: 30, requested: [] })).toBeNull()
  expect(prVerdict(f, ["comments"])).toBeNull()
  expect(quoteOf(long)).toHaveLength(80)
  expect(quoteOf(long).endsWith("…")).toBe(true)
  expect(quoteOf("\n\n  hello  there \n")).toBe("hello there")
  // not asked for: no comment line
  expect(prVerdict(f, ["green"], { since: 0, requested: [] })).toBeNull()
})

test("review changes: approved, changes requested, a new request; old ones don't count", () => {
  const f = facts({ reviews: [{ who: "ann", state: "approved", at: 5 }, { who: "george", state: "changes_requested", at: 40 }], requested: ["bob", "carol"] })
  expect(prVerdict(f, ["review"], { since: 10, requested: ["bob", "carol"] })).toBe("pr: changes requested #212 by george")
  expect(prVerdict(f, ["review"], { since: 1, requested: ["bob", "carol"] })).toBe("pr: changes requested #212 by george")
  expect(prVerdict(facts({ reviews: [{ who: "ann", state: "approved", at: 50 }] }), ["review"], { since: 10, requested: [] })).toBe("pr: approved #212 by ann")
  expect(prVerdict(f, ["review"], { since: 40, requested: ["bob"] })).toBe("pr: review requested #212 from carol")
  expect(prVerdict(f, ["review"], { since: 40, requested: ["bob", "carol"] })).toBeNull()
  // before the first look there is no baseline for requests
  expect(prVerdict(f, ["review"], { since: 40, requested: null })).toBeNull()
  // a name can't smuggle text into the line
  expect(prVerdict(facts({ reviews: [{ who: "x\ny z", state: "approved", at: 50 }] }), ["review"], { since: 0, requested: [] })).toBe("pr: approved #212 by xyz")
})

test("gh's answer is read; anything else is null", () => {
  const rollup = [
    { __typename: "CheckRun", name: "build", status: "COMPLETED", conclusion: "SUCCESS" },
    { __typename: "CheckRun", name: "lint", status: "IN_PROGRESS", conclusion: "" },
    { __typename: "StatusContext", context: "ci/legacy", state: "FAILURE" },
  ]
  const got = parsePrFacts(JSON.stringify({ number: 5, state: "OPEN", isDraft: false, mergeable: "CONFLICTING", reviewDecision: "CHANGES_REQUESTED", statusCheckRollup: rollup }))
  expect(got).toEqual({ number: 5, state: "open", draft: false, mergeable: "conflicting", review: "changes_requested", checks: [{ name: "build", result: "pass" }, { name: "lint", result: "running" }, { name: "ci/legacy", result: "fail" }], notes: [], reviews: [], requested: [] })
  expect(parsePrFacts(JSON.stringify({ number: 5, state: "MERGED" }))).toMatchObject({ state: "merged", mergeable: "unknown", review: "", checks: [] })
  expect(parsePrFacts("not json")).toBeNull()
  expect(parsePrFacts(JSON.stringify({ number: 5, state: "WEIRD" }))).toBeNull()
  expect(parsePrFacts("[]")).toBeNull()
  expect(ghReadsOnly(prViewArgs({ repo: "own/repo", number: 5 }))).toBe(true)
  expect(ghReadsOnly(prInlineArgs({ repo: "own/repo", number: 5 }))).toBe(true)
})

test("comments, reviews and requests are read, inline comments too", () => {
  const view = {
    number: 188,
    state: "OPEN",
    comments: [{ author: { login: "george" }, body: "Looks odd", createdAt: "2026-12-10T10:00:00Z" }],
    reviews: [
      { author: { login: "george" }, state: "CHANGES_REQUESTED", body: "Please fix", submittedAt: "2026-12-10T11:00:00Z" },
      { author: { login: "ann" }, state: "APPROVED", body: "", submittedAt: "2026-12-10T12:00:00Z" },
      { author: { login: "bad" }, state: "COMMENTED", body: "no time", submittedAt: "" },
    ],
    reviewRequests: [{ __typename: "User", login: "bob" }, { __typename: "Team", slug: "core", name: "Core" }],
  }
  const inline = JSON.stringify([{ id: 1, user: { login: "george" }, body: "rename this", created_at: "2026-12-10T13:00:00Z" }, { id: 2, body: "no time" }])
  const got = parsePrFacts(JSON.stringify(view), inline)
  expect(got?.notes.map((note) => `${note.who}:${note.text}`)).toEqual(["george:Looks odd", "george:Please fix", "george:rename this"])
  expect(got?.reviews.map((review) => `${review.who}:${review.state}`)).toEqual(["george:changes_requested", "ann:approved"])
  expect(got?.requested).toEqual(["bob", "team:core"])
  expect(parsePrFacts(JSON.stringify(view))?.notes).toHaveLength(2)
  expect(parseInline("garbage")).toEqual([])
  expect(parseInline(null)).toEqual([])
})

test("the seen book only moves forward and is per caller and PR", () => {
  const book = createSeenBook()
  expect(book.get("a", "o/r", 1)).toBeUndefined()
  book.set("a", "o/r", 1, 50)
  book.set("a", "o/r", 1, 20)
  expect(book.get("a", "o/r", 1)).toBe(50)
  expect(book.get("b", "o/r", 1)).toBeUndefined()
  expect(book.get("a", "o/r", 2)).toBeUndefined()
})

function clock() {
  const t = { now: 0, slept: [] as number[] }
  const sleep = async (ms: number): Promise<void> => {
    t.slept.push(ms)
    t.now += ms
  }
  return { t, sleep, now: () => t.now }
}

const never = new AbortController().signal

test("waiting: pending polls, then green; the line is returned once, polls are spaced", async () => {
  const c = clock()
  let looks = 0
  const read: ReadPr = async () => ({ facts: ++looks <= 3 ? facts({}, ["pass", "running"]) : facts({}, ["pass", "pass"]) })
  const out = await waitForPr({ read, now: c.now, sleep: c.sleep, signal: never }, { repo: "own/repo", number: 212 }, ["green", "red"], 540_000)
  expect(out).toEqual({ done: true, line: "ci: green #212 (2/2 checks)" })
  expect(looks).toBe(4)
  expect(c.t.slept).toEqual([5_000, 5_000, 10_000])
})

test("waiting for a comment: a comment that came while waiting ends it once, and is marked seen", async () => {
  const c = clock()
  const marks: number[] = []
  let looks = 0
  const asked: boolean[] = []
  const read: ReadPr = async (ref) => {
    asked.push(ref.inline === true)
    looks++
    return { facts: facts({ notes: looks >= 3 ? [{ who: "george", text: "Rename?", at: 12_000 }, { who: "old", text: "before", at: -5 }] : [{ who: "old", text: "before", at: -5 }] }) }
  }
  const out = await waitForPr({ read, now: c.now, sleep: c.sleep, signal: never, seen: (at) => marks.push(at) }, { repo: "own/repo", number: 212 }, ["comments"], 540_000)
  expect(out.line).toBe('pr: 1 new comment #212 (george: "Rename?")')
  expect(asked.every(Boolean)).toBe(true)
  expect(marks).toEqual([12_000])
  // told again with that mark as the start: nothing new, so it times out
  const again = await waitForPr({ read, now: c.now, sleep: c.sleep, signal: never }, { repo: "own/repo", number: 212 }, ["comments"], 30_000, 12_000)
  expect(again.line).toBe("timeout: 30s, pr open #212")
})

test("waiting for a review: a request that appears after the first look ends it", async () => {
  const c = clock()
  let looks = 0
  const read: ReadPr = async () => ({ facts: facts({ requested: ++looks >= 2 ? ["bob", "george"] : ["bob"] }) })
  const out = await waitForPr({ read, now: c.now, sleep: c.sleep, signal: never }, { repo: "own/repo", number: 212 }, ["review"], 540_000)
  expect(out.line).toBe("pr: review requested #212 from george")
})

test("the delay grows to 30 s and stops there", () => {
  expect([0, 1, 2, 3, 4, 5, 50].map(pollDelay)).toEqual([5_000, 5_000, 10_000, 15_000, 30_000, 30_000, 30_000])
})

test("waiting times out with where it stands, never sleeping past the end", async () => {
  const c = clock()
  const read: ReadPr = async () => ({ facts: facts({}, ["pass", "running"]) })
  const out = await waitForPr({ read, now: c.now, sleep: c.sleep, signal: never }, { repo: "own/repo", number: 212 }, ["green", "red"], 60_000)
  expect(out).toEqual({ done: true, line: "timeout: 1m, ci pending #212 (1/2 checks)" })
  expect(c.t.now).toBe(60_000)
})

test("gh failing four times in a row ends the wait with an error; one failure does not", async () => {
  const c = clock()
  let looks = 0
  const flaky: ReadPr = async () => ({ facts: ++looks === 2 ? null : facts({}, ["pass"]) })
  expect((await waitForPr({ read: flaky, now: c.now, sleep: c.sleep, signal: never }, { repo: "own/repo", number: 1 }, ["green"], 60_000)).line).toBe("ci: green #212 (1/1 checks)")
  const down: ReadPr = async () => ({ facts: null })
  expect((await waitForPr({ read: down, now: c.now, sleep: c.sleep, signal: never }, { repo: "own/repo", number: 1 }, ["green"], 600_000)).line).toBe("error: gh could not read own/repo#1")
  expect((await waitForPr({ read: async () => ({ facts: null, missing: true }), now: c.now, sleep: c.sleep, signal: never }, { repo: "own/repo", number: 1 }, ["green"], 600_000)).line).toBe("error: gh is not installed")
  const throws: ReadPr = async () => {
    throw new Error("boom")
  }
  expect((await waitForPr({ read: throws, now: c.now, sleep: c.sleep, signal: never }, { repo: "own/repo", number: 1 }, ["green"], 600_000)).line).toContain("error:")
})

test("an abort ends the wait at once and reports nothing", async () => {
  const c = clock()
  const abort = new AbortController()
  const read: ReadPr = async () => {
    abort.abort()
    return { facts: facts({}, ["running"]) }
  }
  const out = await waitForPr({ read, now: c.now, sleep: c.sleep, signal: abort.signal }, { repo: "own/repo", number: 1 }, ["green"], 600_000)
  expect(out.done).toBe(false)
  expect((await waitTimer({ sleep: c.sleep, signal: abort.signal }, 1000)).done).toBe(false)
  expect(await waitTimer({ sleep: c.sleep, signal: never }, 120_000)).toEqual({ done: true, line: "timer: 2m" })
})

// A gh that answers pending for N reads, then green; `extra` is added to the view.
function fakeGh(pending: number, extra: Record<string, unknown> = {}, inline = "[]"): { gh: GhRunner; calls: string[][] } {
  const calls: string[][] = []
  let views = 0
  const gh: GhRunner = async (args) => {
    calls.push(args)
    if (args[0] === "api") return { code: 0, stdout: inline, stderr: "", missing: false }
    views++
    const rollup = views <= pending ? [{ __typename: "CheckRun", name: "build", status: "IN_PROGRESS", conclusion: "" }] : [{ __typename: "CheckRun", name: "build", status: "COMPLETED", conclusion: "SUCCESS" }]
    return { code: 0, stdout: JSON.stringify({ number: 1, state: "OPEN", isDraft: false, mergeable: "MERGEABLE", reviewDecision: "APPROVED", statusCheckRollup: rollup, ...extra }), stderr: "", missing: false }
  }
  return { gh, calls }
}

test("the tools: one coded line, inputs checked, a read of gh only", async () => {
  const g = fakeGh(0)
  const deps = { gh: g.gh, now: () => 0 }
  expect((await prBriefTool(deps).call({ pr: 1, repo: "own/repo" })).text).toBe("pr: open #1, mergeable, review approved, ci green 1/1")
  expect((await ciStatusTool(deps).call({ pr: "own/repo#1" })).text).toBe("ci: green #1 (1/1 checks)")
  expect(g.calls[0]).toEqual(prViewArgs({ repo: "own/repo", number: 1 }))
  const bad = await prBriefTool(deps).call({ pr: "x" })
  expect(bad.isError).toBe(true)
  const gone = await ciStatusTool({ gh: async () => ({ code: 1, stdout: "", stderr: "no", missing: false }), now: () => 0 }).call({ pr: "own/repo#1" })
  expect(gone).toEqual({ text: "error: gh could not read own/repo#1", isError: true })
  const missing = await ciStatusTool({ gh: async () => ({ code: 1, stdout: "", stderr: "", missing: true }), now: () => 0 }).call({ pr: "own/repo#1" })
  expect(missing.text).toBe("error: gh is not installed")
  for (const call of g.calls) expect(ghReadsOnly(call)).toBe(true)
})

test("pr_brief shows unseen comments once, inline ones included", async () => {
  const view = { comments: [{ author: { login: "ann" }, body: "hi", createdAt: "2026-12-10T10:00:00Z" }] }
  const inline = JSON.stringify([{ user: { login: "george" }, body: "inline", created_at: "2026-12-10T11:00:00Z" }])
  const g = fakeGh(0, view, inline)
  const seen = createSeenBook()
  const tool = prBriefTool({ gh: g.gh, now: () => 0, owner: "p1", seen })
  expect((await tool.call({ pr: "own/repo#1" })).text).toBe("pr: open #1, mergeable, review approved, ci green 1/1, unseen 2 comments")
  expect((await tool.call({ pr: "own/repo#1" })).text).toBe("pr: open #1, mergeable, review approved, ci green 1/1")
  // another caller still has them unseen
  expect((await prBriefTool({ gh: g.gh, now: () => 0, owner: "p2", seen }).call({ pr: "own/repo#1" })).text).toContain("unseen 2 comments")
})

test("wait_for: polls in code and answers once; checks its input", async () => {
  const g = fakeGh(6)
  const c = clock()
  const tool = waitForTool({ gh: g.gh, now: c.now, sleep: c.sleep })
  const out = await tool.call({ pr: "own/repo#1", minutes: 9 })
  expect(out).toEqual({ text: "ci: green #1 (1/1 checks)", isError: false })
  expect(g.calls).toHaveLength(7)
  expect((await tool.call({ pr: "own/repo#1", minutes: 10 })).isError).toBe(true)
  expect((await tool.call({ pr: "own/repo#1", minutes: 0 })).isError).toBe(true)
  expect((await tool.call({ pr: "own/repo#1", until: "never" })).isError).toBe(true)
  expect((await tool.call({ pr: "nope" })).isError).toBe(true)
  expect(g.calls).toHaveLength(7)
  const merged = waitForTool({ gh: async () => ({ code: 0, stdout: JSON.stringify({ number: 1, state: "MERGED" }), stderr: "", missing: false }), now: c.now, sleep: c.sleep })
  expect((await merged.call({ pr: "own/repo#1" })).text).toBe("pr: merged #1")
  expect(await tool.call({ minutes: 2 })).toEqual({ text: "timer: 2m", isError: false })
})

test("wait_for a comment: a later call does not hear the same comment twice", async () => {
  const c = clock()
  c.t.now = Date.parse("2026-12-10T09:00:00Z")
  const view = { comments: [{ author: { login: "george" }, body: "Rename this?", createdAt: "2026-12-10T09:00:20Z" }] }
  let first = true
  const base = fakeGh(0, view)
  const gh: GhRunner = async (args) => {
    // The comment is only there after the first look.
    if (args[0] === "pr" && first) {
      first = false
      const answer = await base.gh(args)
      return { ...answer, stdout: JSON.stringify({ ...JSON.parse(answer.stdout), comments: [] }) }
    }
    return base.gh(args)
  }
  const seen = createSeenBook()
  const tool = waitForTool({ gh, now: c.now, sleep: c.sleep, owner: "p1", seen })
  expect((await tool.call({ pr: "own/repo#1", until: ["comments"], minutes: 2 })).text).toBe('pr: 1 new comment #1 (george: "Rename this?")')
  expect((await tool.call({ pr: "own/repo#1", until: ["comments"], minutes: 1 })).text).toBe("timeout: 1m, pr open #1")
})

test("wait_for times out at the cap with the state, and stops on the caller's abort", async () => {
  const g = fakeGh(1000)
  const c = clock()
  const tool = waitForTool({ gh: g.gh, now: c.now, sleep: c.sleep })
  expect((await tool.call({ pr: "own/repo#1", minutes: 1 })).text).toBe("timeout: 1m, ci pending #1 (0/1 checks)")
  const abort = new AbortController()
  abort.abort()
  const stopped = await tool.call({ pr: "own/repo#1" }, { signal: abort.signal })
  expect(stopped.text).toBe("aborted")
})

test("who gets which tool", () => {
  const deps = { gh: fakeGh(0).gh, now: () => 0 }
  expect(prTools(deps, { wait: true }).map((tool) => tool.name)).toEqual(["pr_brief", "ci_status", "wait_for"])
  expect(prTools(deps, { wait: false }).map((tool) => tool.name)).toEqual(["pr_brief", "ci_status"])
  for (const name of ["pr_brief", "ci_status", "wait_for"]) {
    expect(AGENT_TOOL_NAMES).toContain(name)
    expect(PRE_ALLOWED_AGENT_TOOLS).toContain(name)
  }
  expect(HELD_LEAD_TOOL_NAMES).toContain("pr_brief")
  expect(HELD_LEAD_TOOL_NAMES).toContain("ci_status")
  expect(HELD_LEAD_TOOL_NAMES).not.toContain("wait_for")
})

test("the new tools stay short: description and schema size", () => {
  for (const tool of prTools({ gh: fakeGh(0).gh, now: () => 0 }, { wait: true })) {
    const size = JSON.stringify({ description: tool.description, inputSchema: tool.inputSchema }).length
    console.log(`${tool.name} tool size: ${size}`)
    expect(size).toBeLessThan(tool.name === "wait_for" ? 1000 : 400)
  }
})
