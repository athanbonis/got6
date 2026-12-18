import { kitTemplatesDir } from "../../src/server/kit/kitAssets.js"
import { rm } from "node:fs/promises"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes, type SpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { guidanceByKind } from "../../src/server/spaces/workflowRoutes.js"
import { agentGuidance } from "../../src/shared/agentGuidance.js"
import { fakeEngine } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { tempDir } from "./tempDir.js"

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
const json = { ...COOKIE, "content-type": "application/json" }
const TOOLS = ["report_steps", "attach_repo", "wait_for"]

let dir: string
let app: FastifyInstance
let homes: SpaceHomes
const sent = new Map<string, string>()

beforeEach(async () => {
  dir = await tempDir("got6-workflow-")
  const store = await openStore(dir)
  const engine = fakeEngine()
  const poller = createPoller(engine, store)
  await poller.tick()
  homes = await openSpaceHomes(dir)
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  sent.clear()
  app = buildApp({ engine, store, poller, spaceHomes: homes, profile, sessionKey: KEY, hookToken: "t", webRoot: null, guidanceSent: (paneId) => sent.get(paneId) ?? null })
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

const view = async (query = "") => (await app.inject({ method: "GET", url: `/api/spaces/w1/agent-guidance${query}`, headers: COOKIE })).json()
const put = (on: unknown, headers: Record<string, string> = {}) => app.inject({ method: "PUT", url: "/api/spaces/w1/workflow", headers: { ...json, ...headers }, payload: JSON.stringify({ on }) })

test("the view: off by default, Claude and Codex told the base text, the other kinds shown as not delivered", async () => {
  const body = await view()
  expect(body).toMatchObject({ pack: false, source: "default" })
  const claude = body.perEngine.find((entry: { kind: string }) => entry.kind === "claude")
  expect(claude).toEqual({ kind: "claude", delivered: true, text: agentGuidance({ lead: false, pack: false, tools: TOOLS, kitDir: kitTemplatesDir() }).text })
  const codex = body.perEngine.find((entry: { kind: string }) => entry.kind === "codex")
  expect(codex).toMatchObject({ delivered: true, text: expect.stringContaining("Digest:") })
  for (const kind of ["kimi", "grok", "antigravity"]) {
    const entry = body.perEngine.find((candidate: { kind: string }) => candidate.kind === kind)
    if (entry !== undefined) expect(entry.delivered).toBe(false)
  }
  expect(JSON.stringify(body)).not.toContain(".superpowers")
})

test("the switch: the owner turns it on, the view follows, the lead may not change it", async () => {
  expect((await put(true)).statusCode).toBe(204)
  const body = await view()
  expect(body).toMatchObject({ pack: true, source: "set" })
  expect(body.perEngine.find((entry: { kind: string }) => entry.kind === "claude").text).toBe(agentGuidance({ lead: false, pack: true, tools: TOOLS, kitDir: kitTemplatesDir() }).text)
  expect((await put(false, { [LEAD_HEADER]: "1" })).statusCode).toBe(403)
  expect(homes.workflow({ id: "w1", label: "alpha" })).toBe("owner")
  expect((await put("yes")).json()).toEqual({ error: "bad_value" })
  expect((await app.inject({ method: "PUT", url: "/api/spaces/nope/workflow", headers: json, payload: JSON.stringify({ on: true }) })).statusCode).toBe(404)
})

test("with ?paneId= the view adds what that agent's last start was told, only for an agent of this space", async () => {
  sent.set("w1:p1", "told this")
  expect((await view("?paneId=w1%3Ap1")).sent).toBe("told this")
  expect((await view("?paneId=w1%3Ap2")).sent).toBeNull()
  expect(await view("?paneId=other")).not.toHaveProperty("sent")
  expect(await view()).not.toHaveProperty("sent")
})

test("guidanceByKind: a protocol session gets the base text, a kind without Got6's tools no tool lines", () => {
  const [claude, codex] = guidanceByKind(true, [
    { kind: "claude", delivered: true, session: false, tools: true },
    { kind: "codex", delivered: false, session: true, tools: false },
  ])
  expect(claude?.text).toBe(agentGuidance({ lead: false, pack: true, tools: TOOLS, kitDir: kitTemplatesDir() }).text)
  expect(codex?.text).toBe(agentGuidance({ lead: false, pack: true, tools: [], kitDir: kitTemplatesDir() }).base)
  expect(codex?.text).not.toMatch(/report_steps|haiku/)
})
