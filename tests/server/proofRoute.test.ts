import { mkdir, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import type { ActivityEntry } from "../../src/shared/activity.js"
import type { Decision } from "../../src/shared/leadDesk.js"
import type { Message } from "../../src/shared/types.js"
import { registerProofRoute, type ProofDeps } from "../../src/server/lead/proofRoute.js"
import { REPORTS_DIR } from "../../src/shared/visualGate.js"
import { tempDir } from "./tempDir.js"

let dir: string
let app: FastifyInstance
let ghCalls: string[][]
let clock: number

const GH = JSON.stringify({ changedFiles: 6, additions: 49, deletions: 43, statusCheckRollup: [{ __typename: "CheckRun", name: "a", status: "COMPLETED", conclusion: "SUCCESS" }, { __typename: "CheckRun", name: "b", status: "COMPLETED", conclusion: "SKIPPED" }] })
const about = { workspaceId: "w1", space: "payments", paneId: "p1", agent: "pr-slicer", sessionId: null, pr: "#190" }
const card = (extra: Partial<Decision> = {}): Decision => ({ id: "card1", title: "Merge?", options: ["Merge", "Open"], pick: 0, why: "w", assumed: [], priority: "today", about, at: "2026-12-01T10:00:00.000Z", answer: null, ...extra })
const reply = (id: string, at: string, activity: string): Message => ({ id, kind: "reply", workspaceId: "w0", paneId: "lead", agentName: "lead", agentType: "claude", at, text: "ok", transcriptPath: "", activity })
const step = (output: string): ActivityEntry => ({ at: "2026-12-01T10:00:01.000Z", step: { kind: "result", toolUseId: "t", output, error: false, helper: null } })

async function start(over: Partial<ProofDeps> & { cards?: Decision[] }): Promise<void> {
  const cards = over.cards ?? [card()]
  const deps: ProofDeps = {
    card: (id) => cards.find((one) => one.id === id),
    agent: () => ({ cwd: dir, branch: "feat/x" }),
    leadPaneId: () => "lead",
    messages: () => [],
    log: { read: async () => null },
    gh: async (args) => {
      ghCalls.push(args)
      return { code: 0, stdout: GH, stderr: "", missing: false }
    },
    now: () => clock,
    readOrigin: async () => "https://github.com/acme/shop.git",
    ...over,
  }
  app = Fastify()
  registerProofRoute(app, deps)
  await app.ready()
}

const get = async (id = "card1"): Promise<{ status: number; body: Record<string, unknown> }> => {
  const response = await app.inject({ method: "GET", url: `/api/lead-desk/decisions/${id}/proof` })
  return { status: response.statusCode, body: response.json() as Record<string, unknown> }
}

beforeEach(async () => {
  dir = await tempDir("got6-proof-route-")
  ghCalls = []
  clock = 1000
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

test("files and CI come from gh for the repo the agent's checkout names", async () => {
  await start({})
  const { status, body } = await get()
  expect(status).toBe(200)
  expect(body).toEqual({ files: { count: 6, additions: 49, deletions: 43 }, ci: { passed: 1, failed: 0, skipped: 1, running: 0 } })
  expect(ghCalls[0]?.slice(0, 5)).toEqual(["pr", "view", "190", "--repo", "acme/shop"])
})

test("a PR URL names its own repo; a second look inside a minute is not asked of gh again", async () => {
  await start({ cards: [card({ about: { ...about, pr: "https://github.com/o/r/pull/7" } })], agent: () => null })
  await get()
  await get()
  expect(ghCalls).toHaveLength(1)
  expect(ghCalls[0]?.slice(2, 5)).toEqual(["7", "--repo", "o/r"])
  clock += 61_000
  await get()
  expect(ghCalls).toHaveLength(2)
})

test("no gh, a failing gh or no PR: no facts, and a failed look is asked again", async () => {
  await start({ gh: null })
  expect((await get()).body).toEqual({})
  await app.close()
  await start({ gh: async (args) => (ghCalls.push(args), { code: 1, stdout: "", stderr: "no", missing: false }) })
  expect((await get()).body).toEqual({})
  await get()
  expect(ghCalls).toHaveLength(2)
  await app.close()
  await start({ cards: [card({ about: { ...about, pr: null } })] })
  expect((await get()).body).toEqual({})
})

test("an unknown card is 404", async () => {
  await start({})
  expect((await get("nope")).status).toBe(404)
})

test("shots: before and after in the PR's report folder, both or none", async () => {
  const folder = path.join(dir, REPORTS_DIR, "190")
  await mkdir(folder, { recursive: true })
  await writeFile(path.join(folder, "before.png"), "x")
  await start({})
  expect((await get()).body.shots).toBeUndefined()
  await writeFile(path.join(folder, "after.png"), "x")
  expect((await get()).body.shots).toEqual({ before: path.join(folder, "before.png"), after: path.join(folder, "after.png") })
})

test("shots also found under the branch's folder; other folders are never read", async () => {
  const folder = path.join(dir, REPORTS_DIR, "feat", "x")
  await mkdir(folder, { recursive: true })
  await writeFile(path.join(folder, "before.webp"), "x")
  await writeFile(path.join(folder, "after.webp"), "x")
  const other = path.join(dir, REPORTS_DIR, "other")
  await mkdir(other, { recursive: true })
  await writeFile(path.join(other, "before.png"), "x")
  await writeFile(path.join(other, "after.png"), "x")
  await start({})
  expect((await get()).body.shots).toEqual({ before: path.join(folder, "before.webp"), after: path.join(folder, "after.webp") })
})

test("the reply that raised a lead card is the first later lead reply whose log says so", async () => {
  const logs: Record<string, ActivityEntry[]> = { t1: [step("Card other added.")], t2: [step("Card card1 added. The owner answers")] }
  await start({
    messages: () => [reply("early", "2026-12-01T09:00:00.000Z", "t0"), reply("r1", "2026-12-01T10:01:00.000Z", "t1"), reply("r2", "2026-12-01T10:02:00.000Z", "t2")],
    log: { read: async (_pane, turn) => ({ entries: logs[turn] ?? [], next: null }) },
  })
  expect((await get()).body.replyId).toBe("r2")
})

test("no reply is named when none shows the card; an agent's card keeps its own source", async () => {
  await start({ messages: () => [reply("r1", "2026-12-01T10:01:00.000Z", "t1")], log: { read: async () => ({ entries: [step("Card x added.")], next: null }) } })
  expect((await get()).body.replyId).toBeUndefined()
  await app.close()
  await start({ cards: [card({ sourceId: "m9", raisedBy: { paneId: "p1", name: "pr-slicer" } })] })
  expect((await get()).body.replyId).toBe("m9")
})
