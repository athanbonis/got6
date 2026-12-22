import { rm } from "node:fs/promises"
import path from "node:path"
import { writeFile } from "node:fs/promises"
import { afterEach, beforeEach, expect, test } from "vitest"
import type { GhResult } from "../../src/server/core/gh.js"
import { canonicalPrUrl, prWords, statusLine, viewOf, type PrView } from "../../src/server/prs/prStatus.js"
import { openSpaceHomes, type SpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openPrSnapshots, parseSnapshotFile, PR_SNAPSHOT_VERSION, PR_SNAPSHOTS_FILE, serializeSnapshots } from "../../src/server/prs/prSnapshotStore.js"
import { createSpaceStatus, pagePr, prLinksOf } from "../../src/server/spaces/spaceStatus.js"
import { DONE_FOLD_MS } from "../../src/shared/autoLinks.js"
import { MAX_TOPIC } from "../../src/shared/spaceAbout.js"
import { tempDir } from "./tempDir.js"

const SPACE = { id: "w1", label: "garden" }
const PR1 = "https://github.com/acme/widgets/pull/1"
const PR2 = "https://github.com/acme/widgets/pull/2"
const SOURCE = { paneId: "p1", agentName: "Ada", messageId: "m1", at: "2026-12-01T10:00:00.000Z" }
const HEAD = "abc1234def5678abc1234def5678abc1234def56"
const ok = (body: unknown): GhResult => ({ code: 0, stdout: JSON.stringify(body), stderr: "", missing: false })
const open = (extra: Record<string, unknown> = {}) => ({ state: "OPEN", reviewDecision: "", mergeStateStatus: "CLEAN", headRefOid: HEAD, ...extra })
const approval = (login: string, at = "2026-12-01T10:00:00Z") => ({ author: { login }, state: "APPROVED", submittedAt: at, commit: { oid: HEAD } })
const reviews = (...nodes: unknown[]) => ({ latestReviews: { nodes } })
const failing = (name: string) => ({ commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [{ __typename: "CheckRun", name, status: "COMPLETED", conclusion: "FAILURE" }] } } } }] } })
// The aliased answer: p0 is the first PR asked about (newest auto PR first); null is a PR GitHub could not give.
const answer = (...prs: (Record<string, unknown> | null)[]): GhResult => ok({ data: Object.fromEntries(prs.map((pr, n) => [`p${n}`, { pullRequest: pr }])) })

let dir: string
let homes: SpaceHomes
let clock: number
let calls: string[][]
let reply: GhResult
let notes: string[]
// The answer to `gh api user`; by default gh cannot say.
let user: GhResult

beforeEach(async () => {
  dir = await tempDir("got6-space-status-")
  clock = Date.parse("2026-12-01T10:00:00.000Z")
  homes = await openSpaceHomes(dir, () => clock)
  calls = []
  notes = []
  user = { code: 1, stdout: "", stderr: "no", missing: false }
  reply = { code: 1, stdout: "", stderr: "no", missing: false }
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

function status(isLeadDesk: (id: string) => boolean = () => false) {
  return createSpaceStatus({
    run: async (args) => {
      if (args[1] === "user") return user
      calls.push(args)
      return reply
    },
    spaceHomes: homes,
    isLeadDesk,
    now: () => clock,
    notify: (text) => notes.push(text),
  })
}

async function withAutoPrs(...urls: string[]): Promise<void> {
  await homes.editAutoLinks(SPACE, (current) => ({ auto: { ...current.auto, shown: urls.map((url, n) => ({ label: `PR #${n + 1} · widgets`, url, auto: SOURCE })) } }))
}

async function look(runtime: ReturnType<typeof status>): Promise<void> {
  clock += 5 * 60_000
  runtime.check([SPACE])
  await runtime.idle()
}

test("gh only gets a plain PR address", () => {
  expect(canonicalPrUrl("https://github.com/Acme/Widgets/pull/083/files?x=1")).toBe("https://github.com/acme/widgets/pull/83")
  expect(canonicalPrUrl("https://github.com/acme/widgets/issues/1")).toBeNull()
})

test("the status words follow a fixed template", () => {
  const view = (extra: Partial<PrView>): PrView => ({ state: "open", review: "", merge: "CLEAN", checks: "none", ...extra })
  expect(prWords(view({ review: "APPROVED", checks: "pass" }))).toBe("open, approved, checks pass")
  expect(prWords(view({ review: "CHANGES_REQUESTED", checks: "fail", merge: "DIRTY" }))).toBe("open, changes requested, checks failing, conflicts")
  expect(prWords(view({ merge: "DRAFT", checks: "running" }))).toBe("draft, checks running")
  expect(prWords(view({ state: "merged" }))).toBe("merged")
})

test("with no review decision the words come from the latest reviews", () => {
  const base = { state: "open" as const, review: "", merge: "CLEAN", checks: "fail" as const, head: HEAD, red: 1 }
  expect(prWords({ ...base, approvedBy: ["alice", "bob"], changesBy: [] })).toBe("open, approved by alice, bob on abc1234, 1 check red")
  expect(prWords({ ...base, approvedBy: ["alice"], changesBy: ["carol"] })).toBe("open, changes requested by carol, 1 check red")
  expect(prWords({ ...base, approvedBy: ["alice"], changesBy: [], approvedStale: true })).toBe("open, approved by alice (older commit), 1 check red")
  expect(prWords({ ...base, red: 3, approvedBy: [], changesBy: [] })).toBe("open, 3 checks red")
})

test("viewOf reads two approvals on the head commit when reviewDecision is empty", () => {
  const view = viewOf({ state: "open", draft: false, merge: "CLEAN", review: "", head: HEAD, comments: 0, inline: 0, checks: [{ name: "build", result: "fail" }], reviews: [{ author: "alice", state: "APPROVED", commit: HEAD, at: "t1" }, { author: "bob", state: "APPROVED", commit: HEAD, at: "t2" }] })
  expect(prWords(view)).toBe("open, approved by alice, bob on abc1234, 1 check red")
})

test("the status line puts open PRs first, at most 3, within the topic limit", () => {
  const item = (label: string, state: PrView["state"]) => ({ label, view: { state, review: "", merge: "", checks: "none" as const } })
  expect(statusLine([item("PR #1", "merged"), item("PR #2", "open"), item("PR #3", "open"), item("PR #4", "open")])).toBe("PR #2: open; PR #3: open; PR #4: open")
  expect(statusLine([item("x".repeat(150), "open"), item("y".repeat(150), "open")]).length).toBeLessThanOrEqual(MAX_TOPIC)
})

test("PR links: newest auto first, then the owner's, each once", () => {
  const auto = [{ label: "a", url: PR1, auto: SOURCE }, { label: "b", url: PR2, auto: SOURCE }]
  expect(prLinksOf([{ label: "o", url: `${PR1}/files` }, { label: "x", url: "https://example.com" }], auto).map((pr) => pr.url)).toEqual([PR2, PR1])
})

test("PR links: past 10, the oldest merged or closed PRs drop out first; open ones in More are still watched", () => {
  const pr = (n: number) => `https://github.com/acme/widgets/pull/${n}`
  const day = (d: number) => `2026-12-${String(d).padStart(2, "0")}T10:00:00.000Z`
  // Shown, oldest first: 1 and 2 merged long ago, 3 merged recently, 4..8 open.
  const shown = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ label: `#${n}`, url: pr(n), auto: SOURCE, ...(n <= 3 ? { doneAt: day(n === 3 ? 20 : n) } : {}) }))
  // More: 9 open (overflowed), 10 folded after merging, which is not watched.
  const more = [{ label: "#9", url: pr(9), auto: SOURCE }, { label: "#10", url: pr(10), auto: SOURCE, doneAt: day(1) }]
  // The owner's: 11 and 13 open, 12 seen closed.
  const owner = [{ label: "o", url: pr(11) }, { label: "c", url: pr(12) }, { label: "p", url: pr(13) }]
  const state = (key: string) => (key.endsWith("#12") ? ("closed" as const) : undefined)
  const watched = prLinksOf(owner, shown, more, state)
  expect(watched).toHaveLength(10)
  // 12 (closed, time not known) and 1 (merged first) drop out; the recently merged 3 stays.
  expect(watched.map((one) => Number(one.url.split("/").pop()))).toEqual([8, 7, 6, 5, 4, 3, 2, 9, 11, 13])
  expect(watched.find((one) => one.key.endsWith("#4"))?.agent).toEqual({ paneId: "p1", name: "Ada" })
})

test("a refresh writes PR states into the topic and keeps the owner's in history", async () => {
  await homes.setAbout(SPACE, { topic: "Grow tomatoes", links: [] })
  await withAutoPrs(PR1)
  reply = answer(open({ ...reviews(approval("alice"), approval("bob")), ...failing("build") }))
  const runtime = status()
  runtime.check([SPACE])
  await runtime.idle()
  expect(homes.about(SPACE).topic).toBe("PR #1 · widgets: open, approved by alice, bob on abc1234, 1 check red")
  expect(homes.topicInfo(SPACE).history[0]).toMatchObject({ text: "Grow tomatoes", by: "owner" })
  expect(homes.promptAbout(SPACE).topic).toBe("Grow tomatoes")
})

test("one gh call covers all PRs of the space, with variables", async () => {
  await withAutoPrs(PR1, PR2)
  reply = answer(open(), open())
  const runtime = status()
  runtime.check([SPACE])
  await runtime.idle()
  expect(calls).toHaveLength(1)
  expect(calls[0]?.slice(0, 2)).toEqual(["api", "graphql"])
  expect(calls[0]).toContain("o1=acme")
})

test("a space refreshes at most once per 5 minutes", async () => {
  await withAutoPrs(PR1)
  reply = answer(open())
  const runtime = status()
  runtime.check([SPACE])
  await runtime.idle()
  runtime.check([SPACE])
  runtime.soon(SPACE)
  await runtime.idle()
  expect(calls).toHaveLength(1)
  clock += 5 * 60_000
  runtime.check([SPACE])
  await runtime.idle()
  expect(calls).toHaveLength(2)
})

test("the lead desk and spaces without PRs are never looked up", async () => {
  await homes.setAbout(SPACE, { topic: "t", links: [{ label: "doc", url: "https://example.com" }] })
  const runtime = status((id) => id === "desk")
  await homes.editAutoLinks({ id: "desk", label: "Lead desk" }, (current) => ({ auto: { ...current.auto, shown: [{ label: "PR", url: PR1, auto: SOURCE }] } }))
  runtime.check([SPACE, { id: "desk", label: "Lead desk" }])
  await runtime.idle()
  expect(calls).toEqual([])
  expect(homes.about(SPACE).topic).toBe("t")
})

test("gh missing or failing leaves the topic alone", async () => {
  await homes.setAbout(SPACE, { topic: "t", links: [] })
  await withAutoPrs(PR1)
  reply = { code: 0, stdout: "", stderr: "", missing: true }
  const runtime = status()
  runtime.check([SPACE])
  await runtime.idle()
  expect(homes.about(SPACE).topic).toBe("t")
  expect(notes).toEqual([])
})

test("a merged PR is marked, and folds into More after 7 days", async () => {
  await withAutoPrs(PR1, PR2)
  // PR #2 is asked about first (newest first).
  reply = answer(open(), { state: "MERGED" })
  const runtime = status()
  runtime.check([SPACE])
  await runtime.idle()
  expect(homes.autoLinks(SPACE).shown[0]?.doneAt).toBe(new Date(clock).toISOString())
  clock += DONE_FOLD_MS
  runtime.check([SPACE])
  await runtime.idle()
  expect(homes.autoLinks(SPACE).shown.map((link) => link.url)).toEqual([PR2])
  expect(homes.autoLinks(SPACE).more.map((link) => link.url)).toEqual([PR1])
})

test("a merged PR is told to the plan, with its repo and number in lower case", async () => {
  await withAutoPrs(PR1, PR2)
  reply = answer(open(), { state: "MERGED" })
  const told: string[][] = []
  const runtime = createSpaceStatus({ run: async (args) => (args[1] === "user" ? user : reply), spaceHomes: homes, isLeadDesk: () => false, now: () => clock, onMerged: (merged) => told.push([...merged]) })
  runtime.check([SPACE])
  await runtime.idle()
  expect(told).toEqual([["acme/widgets#1"]])
})

test("one note with all events of the space; none when nothing changed or on first sight", async () => {
  await withAutoPrs(PR1, PR2)
  reply = answer(open(), open())
  const runtime = status()
  await look(runtime)
  expect(notes).toEqual([])
  await look(runtime)
  expect(notes).toEqual([])
  reply = answer(open({ ...reviews(approval("alice")), ...failing("build"), comments: { totalCount: 2 } }), { state: "MERGED" })
  await look(runtime)
  expect(notes).toEqual(["GitHub, garden:\nPR #2 \u00b7 widgets: alice approved on abc1234; new 2 comments; check build red\nPR #1 \u00b7 widgets: merged"])
  await look(runtime)
  expect(notes).toHaveLength(1)
})

test("a PR GitHub could not give keeps the rest and its old look", async () => {
  await withAutoPrs(PR1, PR2)
  reply = answer(open(), open())
  const runtime = status()
  await look(runtime)
  reply = { code: 1, stdout: JSON.stringify({ data: { p0: { pullRequest: null }, p1: { pullRequest: { ...open(), ...reviews(approval("bob")) } } } }), stderr: "Could not resolve", missing: false }
  await look(runtime)
  expect(notes).toHaveLength(1)
  expect(notes[0]).toContain("PR #1 \u00b7 widgets: bob approved")
  expect(homes.about(SPACE).topic).toContain("PR #2")
})


test("a change made while Got6 was down is told once after a restart", async () => {
  await withAutoPrs(PR1)
  reply = answer(open())
  let saved = serializeSnapshots(new Map())
  const build = () =>
    createSpaceStatus({ run: async (args) => (calls.push(args), reply), spaceHomes: homes, isLeadDesk: () => false, now: () => clock, notify: (text) => notes.push(text), snapshots: { initial: parseSnapshotFile(saved), save: (all) => void (saved = serializeSnapshots(all)) } })
  await look(build())
  expect(notes).toEqual([])
  // Restart: a new approval arrived meanwhile.
  reply = answer(open(reviews(approval("alice"))))
  const again = build()
  await look(again)
  expect(notes).toHaveLength(1)
  expect(notes[0]).toContain("alice approved on abc1234")
  await look(again)
  expect(notes).toHaveLength(1)
})

test("a missing or broken snapshot file means no events and no crash", async () => {
  expect(parseSnapshotFile(null).size).toBe(0)
  expect(parseSnapshotFile("{not json").size).toBe(0)
  expect(parseSnapshotFile(JSON.stringify({ version: PR_SNAPSHOT_VERSION, prs: { "pr:x": { state: "weird" }, "pr:y": 5 } })).size).toBe(0)
  expect((await openPrSnapshots(dir)).initial.size).toBe(0)
  await writeFile(path.join(dir, PR_SNAPSHOTS_FILE), "garbage")
  const store = await openPrSnapshots(dir)
  expect(store.initial.size).toBe(0)
  await withAutoPrs(PR1)
  reply = answer(open(reviews(approval("alice"))))
  const runtime = createSpaceStatus({ run: async () => reply, spaceHomes: homes, isLeadDesk: () => false, now: () => clock, notify: (text) => notes.push(text), snapshots: store })
  await look(runtime)
  expect(notes).toEqual([])
})

const thread = (...logins: string[]) => ({ comments: { totalCount: logins.length, nodes: logins.map((login) => ({ author: { login } })) } })
const inlineBy = (...threads: ReturnType<typeof thread>[]) => ({ reviewThreads: { nodes: threads } })
const OWNER = "jane-doe_acme"

test("EMU logins with an underscore are read: two approvals show in the words", async () => {
  await withAutoPrs(PR1)
  reply = answer(open({ ...reviews(approval(OWNER), approval("sam-lee_acme")), ...failing("build") }))
  const runtime = status()
  await look(runtime)
  expect(runtime.known(SPACE)).toEqual([`PR #1 \u00b7 widgets: open, approved by ${OWNER}, sam-lee_acme on abc1234, 1 check red`])
})

const said = (inline: boolean, ...items: [string, number, number?][]) => {
  const nodes = items.map(([login, id, review]) => ({ databaseId: id, author: { login }, ...(review === undefined ? {} : { pullRequestReview: { databaseId: review } }) }))
  return inline ? { reviewThreads: { nodes: [{ comments: { totalCount: nodes.length, nodes } }] } } : { comments: { totalCount: nodes.length, nodes } }
}

function statusWith(posted: Set<string>, told: { agent: string; text: string }[] = []) {
  return createSpaceStatus({
    run: async (args) => (args[1] === "user" ? user : (calls.push(args), reply)),
    spaceHomes: homes,
    isLeadDesk: () => false,
    now: () => clock,
    notify: (text) => notes.push(text),
    posted: (ref) => posted.has(ref),
    tellAgent: (agent, text) => told.push({ agent: `${agent.paneId}/${agent.name}`, text }),
  })
}

test("the owner replying from the same gh login is told; only what Got6 posted stays quiet", async () => {
  await withAutoPrs(PR1)
  user = { code: 0, stdout: `${OWNER}\n`, stderr: "", missing: false }
  const posted = new Set(["discussion_r11", "issuecomment-21"])
  reply = answer(open(said(true, ["alice", 10])))
  const runtime = statusWith(posted)
  await look(runtime)
  // Got6's own inline reply: quiet.
  reply = answer(open(said(true, ["alice", 10], [OWNER, 11])))
  await look(runtime)
  expect(notes).toEqual([])
  // The owner, same login, replies in the thread: told.
  reply = answer(open(said(true, ["alice", 10], [OWNER, 11], [OWNER, 12])))
  await look(runtime)
  expect(notes).toEqual(["GitHub, garden:\nPR #1 \u00b7 widgets: new 1 inline"])
  notes.length = 0
  // A top-level comment Got6 posted is quiet; one more from the owner is told.
  reply = answer(open({ ...said(true, ["alice", 10], [OWNER, 11], [OWNER, 12]), ...said(false, [OWNER, 21]) }))
  await look(runtime)
  expect(notes).toEqual([])
  reply = answer(open({ ...said(true, ["alice", 10], [OWNER, 11], [OWNER, 12]), ...said(false, [OWNER, 21], [OWNER, 22]) }))
  await look(runtime)
  expect(notes).toEqual(["GitHub, garden:\nPR #1 \u00b7 widgets: new 1 comment"])
})

test("inline comments of a review Got6 posted stay quiet", async () => {
  await withAutoPrs(PR1)
  reply = answer(open(said(true, ["alice", 10])))
  const runtime = statusWith(new Set(["pullrequestreview-90"]))
  await look(runtime)
  reply = answer(open(said(true, ["alice", 10], [OWNER, 11, 90], [OWNER, 12, 90])))
  await look(runtime)
  expect(notes).toEqual([])
  reply = answer(open(said(true, ["alice", 10], [OWNER, 11, 90], [OWNER, 12, 90], [OWNER, 13, 91])))
  await look(runtime)
  expect(notes).toEqual(["GitHub, garden:\nPR #1 \u00b7 widgets: new 1 inline"])
})

test("the owner's own review makes no event, but a check going red after their push does", async () => {
  await withAutoPrs(PR1)
  user = { code: 0, stdout: OWNER, stderr: "", missing: false }
  reply = answer(open())
  const runtime = status()
  await look(runtime)
  reply = answer(open({ ...reviews(approval(OWNER)), headRefOid: "f".repeat(40) }))
  await look(runtime)
  expect(notes).toEqual([])
  reply = answer(open({ ...reviews(approval(OWNER)), ...failing("build"), headRefOid: "f".repeat(40) }))
  await look(runtime)
  expect(notes).toEqual(["GitHub, garden:\nPR #1 \u00b7 widgets: check build red"])
})

test("an event on a PR an agent owns goes to that agent too, with a pr_brief hint", async () => {
  await withAutoPrs(PR1)
  const told: { agent: string; text: string }[] = []
  reply = answer(open(said(true, ["alice", 10])))
  const runtime = statusWith(new Set(), told)
  await look(runtime)
  expect(told).toEqual([])
  reply = answer(open(said(true, ["alice", 10], [OWNER, 12])))
  await look(runtime)
  expect(notes).toEqual(["GitHub, garden:\nPR #1 \u00b7 widgets: new 1 inline"])
  expect(told).toEqual([{ agent: "p1/Ada", text: "GitHub, garden:\nPR #1 \u00b7 widgets: new 1 inline\nRead them with pr_brief; answer on GitHub if they ask you something." }])
})

test("an older snapshot loads without its quiet counts: no false burst of comments", async () => {
  await withAutoPrs(PR1)
  // A saved look from 0.17 counted the gh login's comments as quiet.
  const old = parseSnapshotFile(JSON.stringify({ version: 2, prs: { "pr:github.com/acme/widgets#1": { state: "open", draft: false, merge: "CLEAN", review: "", head: HEAD, reviews: [], comments: 6, inline: 4, quietComments: 2, quietInline: 3, checks: [] } } }))
  expect(old.size).toBe(1)
  expect(old.get("pr:github.com/acme/widgets#1")).not.toHaveProperty("quietComments")
  const again = createSpaceStatus({ run: async (args) => (args[1] === "user" ? user : reply), spaceHomes: homes, isLeadDesk: () => false, now: () => clock, notify: (text) => notes.push(text), snapshots: { initial: old, save: () => undefined } })
  reply = answer(open({ comments: { totalCount: 6, nodes: ["a", "b", "c", "d", OWNER, OWNER].map((login) => ({ author: { login } })) }, ...inlineBy(thread(OWNER, OWNER, OWNER, "x")) }))
  await look(again)
  expect(notes).toEqual([])
})

test("bot comments make no event, with or without the owner's login; a red check still does", async () => {
  await withAutoPrs(PR1)
  const by = (...authors: { __typename: string; login: string }[]) => ({ comments: { totalCount: authors.length, nodes: authors.map((author) => ({ author })) } })
  const bob = { __typename: "User", login: "bob" }
  const actions = { __typename: "Bot", login: "github-actions" }
  const dependabot = { __typename: "User", login: "dependabot[bot]" }
  reply = answer(open(by(bob)))
  const runtime = status()
  await look(runtime)
  reply = answer(open({ ...by(bob, actions, dependabot), ...inlineBy({ comments: { totalCount: 1, nodes: [{ author: actions }] } }) }))
  await look(runtime)
  expect(notes).toEqual([])
  reply = answer(open({ ...by(bob, actions, dependabot, bob), ...inlineBy({ comments: { totalCount: 1, nodes: [{ author: actions }] } }), ...failing("coverage") }))
  await look(runtime)
  expect(notes).toEqual(["GitHub, garden:\nPR #1 · widgets: new 1 comment; check coverage red"])
})

test("a snapshot file with no version or another one is dropped: the first poll only saves a baseline, then changes are told", async () => {
  const entry = { state: "open", draft: false, merge: "CLEAN", review: "", head: HEAD, reviews: [], comments: 0, inline: 0, checks: [] }
  const key = "pr:github.com/acme/widgets#1"
  expect(parseSnapshotFile(JSON.stringify({ [key]: entry })).size).toBe(0)
  expect(parseSnapshotFile(JSON.stringify({ version: 1, prs: { [key]: entry } })).size).toBe(0)
  expect(parseSnapshotFile(JSON.stringify({ version: PR_SNAPSHOT_VERSION, prs: { [key]: entry } })).size).toBe(1)
  await withAutoPrs(PR1)
  await writeFile(path.join(dir, PR_SNAPSHOTS_FILE), JSON.stringify({ [key]: entry }))
  const store = await openPrSnapshots(dir)
  reply = answer(open(reviews(approval("jane-doe_acme"))))
  const runtime = createSpaceStatus({ run: async () => reply, spaceHomes: homes, isLeadDesk: () => false, now: () => clock, notify: (text) => notes.push(text), snapshots: store })
  await look(runtime)
  expect(notes).toEqual([])
  reply = answer(open(reviews(approval("jane-doe_acme"), approval("sam-lee_acme"))))
  await look(runtime)
  expect(notes).toHaveLength(1)
})

test("two spaces listing one PR: only the main-repo space announces it, once; the other stays silent", async () => {
  const second = { id: "w2", label: "shop" }
  await homes.set(second, path.join(dir, "shop"), false, false, "acme/widgets")
  const both = (extra: Record<string, unknown>) => async () => {
    for (const one of [SPACE, second]) await homes.editAutoLinks(one, (current) => ({ auto: { ...current.auto, shown: [{ label: "PR #1 · widgets", url: PR1, auto: SOURCE }] } }))
    reply = answer(open(extra))
  }
  await both({})()
  const runtime = status()
  const round = async () => {
    clock += 5 * 60_000
    runtime.check([SPACE, second])
    await runtime.idle()
  }
  await round()
  await both(reviews(approval("jane-doe_acme")))()
  await round()
  expect(notes).toEqual(["GitHub, shop:\nPR #1 · widgets: jane-doe_acme approved on abc1234"])
  await round()
  expect(notes).toHaveLength(1)
})

test("the page gets every PR with its title and state, not checked ones too, closed ones left out", async () => {
  await withAutoPrs(PR1, PR2)
  const runtime = status()
  expect(runtime.prs(SPACE).map((pr) => pr.state)).toEqual(["unknown", "unknown"])
  // Newest first: p0 is PR 2.
  reply = answer(open({ title: "Fix the\nmenu", isDraft: true }), { ...open({ title: "Old idea" }), state: "CLOSED" })
  await look(runtime)
  expect(runtime.prs(SPACE)).toEqual([{ label: expect.any(String), url: PR2, title: "Fix the menu", state: "draft" }])
})

test("a PR reads as merged, draft, approved or to review", () => {
  const seen = (extra: object) => pagePr({ label: "#1", url: PR1 }, { state: "open", draft: false, review: "", ...extra } as never)?.state
  expect(seen({})).toBe("review")
  expect(seen({ review: "APPROVED" })).toBe("approved")
  expect(seen({ review: "APPROVED", draft: true })).toBe("draft")
  expect(seen({ state: "merged", draft: true })).toBe("merged")
  expect(seen({ state: "closed" })).toBeUndefined()
})
