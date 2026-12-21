import { rm } from "node:fs/promises"
import { afterEach, beforeEach, expect, test } from "vitest"
import type { GhResult } from "../../src/server/core/gh.js"
import { createPrClaims, prLinksInText } from "../../src/server/spaces/prClaims.js"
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
let notes: string[]

beforeEach(async () => {
  dir = await tempDir("got6-pr-claims-")
  clock = Date.parse("2026-12-01T10:00:00.000Z")
  homes = await openSpaceHomes(dir, () => clock)
  live = new Set(["p1", "p2"])
  notes = []
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

function claims() {
  return createPrClaims({
    spaceHomes: homes,
    spaceOf: (id) => (id === SPACE.id ? SPACE : undefined),
    isLeadDesk: (id) => id === "lead",
    live: (paneId) => live.has(paneId),
    reposOf: async () => ["acme/widgets"],
    addNote: async (_source, text) => {
      notes.push(text)
    },
    now: () => clock,
  })
}

const owners = () => [...homes.autoLinks(SPACE).shown, ...homes.autoLinks(SPACE).more].map((link) => `${link.url} ${link.auto.agentName}`)

test("PR addresses in a task: each once, plain, at most 3", () => {
  const text = `Review ${PR7}/files and ${PR7}#discussion_r1, then https://github.com/acme/widgets/pull/8, /pull/9 and /pull/10 on github.com/acme/widgets: https://github.com/acme/widgets/pull/9 https://github.com/acme/widgets/pull/10`
  expect(prLinksInText(text).map((link) => link.url)).toEqual([PR7, "https://github.com/acme/widgets/pull/8", "https://github.com/acme/widgets/pull/9"])
})

test("a PR named in a lead task is watched, and its events reach that agent", async () => {
  await claims().taskSent(ADA, `Answer the review on ${PR7}`, "m1")
  expect(owners()).toEqual([`${PR7} Ada`])
  expect(notes).toHaveLength(1)
  const calls: string[][] = []
  const told: string[] = []
  let reply: GhResult = { code: 0, stdout: JSON.stringify({ data: { p0: { pullRequest: { state: "OPEN", reviewDecision: "", mergeStateStatus: "CLEAN", headRefOid: "a".repeat(40) } } } }), stderr: "", missing: false }
  const status = createSpaceStatus({
    run: async (args) => {
      calls.push(args)
      return args[1] === "user" ? { code: 1, stdout: "", stderr: "", missing: false } : reply
    },
    spaceHomes: homes,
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

test("other repos' PRs, the lead's own desk, removed and owner-linked PRs are left alone", async () => {
  const runtime = claims()
  await runtime.taskSent(ADA, "See https://github.com/other/thing/pull/3", "m1")
  await runtime.taskSent({ ...ADA, workspaceId: "lead" }, `Fix ${PR7}`, "m1")
  expect(owners()).toEqual([])
  await homes.editAutoLinks(SPACE, (current) => ({ auto: { ...current.auto, removed: ["pr:github.com/acme/widgets#7"] } }))
  await runtime.taskSent(ADA, `Fix ${PR7}`, "m1")
  await runtime.pushed(ADA, PR7)
  expect(owners()).toEqual([])
  const pr8 = "https://github.com/acme/widgets/pull/8"
  await homes.setAbout(SPACE, { topic: "", links: [{ label: "mine", url: pr8 }] })
  await runtime.taskSent(ADA, `Fix ${pr8}`, "m1")
  await runtime.pushed(ADA, pr8)
  expect(owners()).toEqual([])
  expect(notes).toEqual([])
})
