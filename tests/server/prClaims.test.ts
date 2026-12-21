import { readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import type { GhResult } from "../../src/server/core/gh.js"
import { createPrClaims, prLinksInText } from "../../src/server/spaces/prClaims.js"
import { capWatchEntries, createPrWatchList, openPrWatchList, PR_WATCH_FILE, type PrWatchList, type WatchEntry } from "../../src/server/spaces/prWatchList.js"
import { openSpaceHomes, type SpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { createSpaceStatus } from "../../src/server/spaces/spaceStatus.js"
import { tempDir } from "./tempDir.js"

const SPACE = { id: "w1", label: "garden" }
const PR7 = "https://github.com/acme/widgets/pull/7"
const ADA = { paneId: "p1", workspaceId: "w1", name: "Ada" }
const BEN = { paneId: "p2", workspaceId: "w1", name: "Ben" }

let dir: string
let homes: SpaceHomes
let clock: number
let live: Set<string>
let watch: PrWatchList

beforeEach(async () => {
  dir = await tempDir("got6-pr-claims-")
  clock = Date.parse("2026-12-01T10:00:00.000Z")
  homes = await openSpaceHomes(dir, () => clock)
  live = new Set(["p1", "p2"])
  watch = createPrWatchList()
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

function claims() {
  return createPrClaims({
    watch,
    spaceOf: (id) => (id === SPACE.id ? SPACE : undefined),
    isLeadDesk: (id) => id === "lead",
    live: (paneId) => live.has(paneId),
    reposOf: async () => ["acme/widgets"],
    now: () => clock,
  })
}

const owners = () => watch.of(SPACE.id).map((entry) => `${entry.url} ${entry.agentName}`)
const linked = () => [...homes.autoLinks(SPACE).shown, ...homes.autoLinks(SPACE).more, ...homes.about(SPACE).links]

test("PR addresses in a task: each once, plain, at most 3", () => {
  const text = `Review ${PR7}/files and ${PR7}#discussion_r1, then https://github.com/acme/widgets/pull/8, /pull/9 and /pull/10 on github.com/acme/widgets: https://github.com/acme/widgets/pull/9 https://github.com/acme/widgets/pull/10`
  expect(prLinksInText(text).map((link) => link.url)).toEqual([PR7, "https://github.com/acme/widgets/pull/8", "https://github.com/acme/widgets/pull/9"])
})

test("a PR named in a lead task is watched, and its events reach that agent", async () => {
  await claims().taskSent(ADA, `Answer the review on ${PR7}`, "m1")
  expect(owners()).toEqual([`${PR7} Ada`])
  expect(linked()).toEqual([])
  const calls: string[][] = []
  const told: string[] = []
  let reply: GhResult = { code: 0, stdout: JSON.stringify({ data: { p0: { pullRequest: { state: "OPEN", reviewDecision: "", mergeStateStatus: "CLEAN", headRefOid: "a".repeat(40) } } } }), stderr: "", missing: false }
  const status = createSpaceStatus({
    run: async (args) => {
      calls.push(args)
      return args[1] === "user" ? { code: 1, stdout: "", stderr: "", missing: false } : reply
    },
    spaceHomes: homes,
    watch,
    isLeadDesk: () => false,
    now: () => clock,
    tellAgent: (agent, text) => told.push(`${agent.name}: ${text}`),
  })
  status.check([SPACE])
  await status.idle()
  expect(calls.some((args) => args[1] === "graphql" && args.includes("n0=7") && args.includes("o0=acme"))).toBe(true)
  const comment = { databaseId: 5, author: { login: "athanbonis" } }
  reply = { ...reply, stdout: JSON.stringify({ data: { p0: { pullRequest: { state: "OPEN", reviewDecision: "", mergeStateStatus: "CLEAN", headRefOid: "a".repeat(40), comments: { totalCount: 1, nodes: [comment] } } } } }) }
  clock += 5 * 60_000
  status.check([SPACE])
  await status.idle()
  expect(told).toHaveLength(1)
  expect(told[0]).toMatch(/^Ada: GitHub, garden:\n.*new 1 comment\nRead them with pr_brief/)
})

test("a later task moves the PR to the new agent; a push does not take it from a live one", async () => {
  const runtime = claims()
  await runtime.taskSent(ADA, `Fix ${PR7}`, "m1")
  await runtime.pushed(BEN, PR7)
  expect(owners()).toEqual([`${PR7} Ada`])
  await runtime.taskSent(BEN, `Take over ${PR7}`, "m2")
  expect(owners()).toEqual([`${PR7} Ben`])
  // Ben is gone: Ada's branch has the PR, so it is hers again.
  live.delete("p2")
  await runtime.pushed(ADA, PR7)
  expect(owners()).toEqual([`${PR7} Ada`])
})

test("other repos' PRs and the lead's own desk are left alone", async () => {
  const runtime = claims()
  await runtime.taskSent(ADA, "See https://github.com/other/thing/pull/3", "m1")
  await runtime.taskSent({ ...ADA, workspaceId: "lead" }, `Fix ${PR7}`, "m1")
  expect(owners()).toEqual([])
})

test("an owner-linked PR that is also tasked is still in Links, and its agent is told", async () => {
  await homes.setAbout(SPACE, { topic: "", links: [{ label: "mine", url: PR7 }] })
  await claims().taskSent(ADA, `Fix ${PR7}`, "m1")
  expect(linked().map((link) => link.url)).toEqual([PR7])
  expect(owners()).toEqual([`${PR7} Ada`])
  const told: string[] = []
  const status = createSpaceStatus({
    run: async (args) => (args[1] === "user" ? { code: 1, stdout: "", stderr: "", missing: false } : { code: 0, stdout: JSON.stringify({ data: { p0: { pullRequest: { state: "MERGED", reviewDecision: "", mergeStateStatus: "CLEAN", headRefOid: "a".repeat(40) } } } }), stderr: "", missing: false }),
    spaceHomes: homes,
    watch,
    isLeadDesk: () => false,
    now: () => clock,
    snapshots: { initial: new Map([["pr:github.com/acme/widgets#7", { state: "open", draft: false, merge: "CLEAN", review: "", head: "a".repeat(40), comments: 0, inline: 0, reviews: [], checks: [] }]]), save: () => undefined },
    tellAgent: (agent, text) => told.push(`${agent.name}: ${text}`),
  })
  status.check([SPACE])
  await status.idle()
  expect(told).toHaveLength(1)
  expect(told[0]).toMatch(/^Ada: /)
  // Seen merged: the watch entry is marked done.
  expect(watch.of(SPACE.id)[0]?.doneAt).toBeDefined()
})

function entry(n: number, extra: Partial<WatchEntry> = {}): WatchEntry {
  return { url: `https://github.com/acme/widgets/pull/${n}`, key: `pr:github.com/acme/widgets#${n}`, paneId: "p1", agentName: "Ada", at: new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString(), ...extra }
}

test("over 10, merged or closed entries drop first (oldest done first), then the oldest open ones", () => {
  const open = Array.from({ length: 9 }, (_, k) => entry(k + 1))
  const done = [entry(20, { doneAt: "2026-12-05T00:00:00.000Z" }), entry(21, { doneAt: "2026-12-03T00:00:00.000Z" }), entry(22, { doneAt: "2026-12-04T00:00:00.000Z" })]
  expect(capWatchEntries([...open, ...done]).map((one) => one.key.split("#")[1])).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "20"])
  const twelveOpen = Array.from({ length: 12 }, (_, k) => entry(k + 1))
  expect(capWatchEntries(twelveOpen).map((one) => one.key.split("#")[1])).toEqual(["3", "4", "5", "6", "7", "8", "9", "10", "11", "12"])
})

test("the list keeps at most 10 per space when claims add more", () => {
  const list = createPrWatchList()
  for (let n = 1; n <= 12; n++) list.claim("w1", [{ url: entry(n).url, key: entry(n).key }], { paneId: "p1", name: "Ada" }, entry(n).at, () => true)
  expect(list.of("w1")).toHaveLength(10)
  expect(list.of("w1")[0]?.key).toBe(entry(3).key)
  list.forget("w1")
  expect(list.of("w1")).toEqual([])
})

test("the list is saved and read again; a broken or other-version file starts empty", async () => {
  const first = await openPrWatchList(dir)
  first.claim("w1", [{ url: PR7, key: "pr:github.com/acme/widgets#7" }], { paneId: "p1", name: "Ada" }, "2026-12-01T10:00:00.000Z", () => true)
  first.mark("w1", new Map([["pr:github.com/acme/widgets#7", "done"]]), "2026-12-02T00:00:00.000Z")
  const file = path.join(dir, PR_WATCH_FILE)
  await vi.waitFor(async () => expect(JSON.parse(await readFile(file, "utf8")).spaces.w1[0].doneAt).toBe("2026-12-02T00:00:00.000Z"))
  expect((await openPrWatchList(dir)).of("w1")).toEqual([{ url: PR7, key: "pr:github.com/acme/widgets#7", paneId: "p1", agentName: "Ada", at: "2026-12-01T10:00:00.000Z", doneAt: "2026-12-02T00:00:00.000Z" }])
  await writeFile(file, "garbage")
  expect((await openPrWatchList(dir)).of("w1")).toEqual([])
  await writeFile(file, JSON.stringify({ version: 99, spaces: { w1: [entry(1)] } }))
  expect((await openPrWatchList(dir)).of("w1")).toEqual([])
})
