import { readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { createMemoryFirstRun, openFirstRun, type FirstRunStore } from "../../src/server/settings/firstRunStore.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { createChoices } from "../../src/server/settings/agentChoices.js"
import { EMPTY_PROVIDER } from "../../src/server/engine/claude/claudeProviders.js"
import { setupCheck } from "../../src/shared/firstRun.js"
import { fakeEngine } from "./fakes.js"
import { pageHeaders, sessionHeaders } from "./session.js"
import { SIGNED_OUT_STATUS } from "../../src/shared/signedOut.js"
import type { SetupKind } from "../../src/server/engine/adapters.js"
import { tempDir } from "./tempDir.js"

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
const LEAD = { ...COOKIE, [LEAD_HEADER]: "1" }
const HOST: SetupKind = { kind: "claude", label: "Claude Code", beta: false, hasGot6Tools: true, leadHeld: false, readOnly: false, honours: [], command: "claude", checkId: "claude", describe: null }
const CODEX: SetupKind = { ...HOST, kind: "codex", label: "Codex", beta: true, command: "codex", checkId: "codex" }

let dir: string
let app: FastifyInstance
let firstRun: FirstRunStore
let asked: string[]
// How long the fake file write takes.
let writeMs: number

beforeEach(async () => {
  dir = await tempDir("got6-choices-routes-")
  writeMs = 0
  firstRun = createMemoryFirstRun(() => (writeMs === 0 ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, writeMs))))
  asked = []
  const engine = fakeEngine({ spaces: [{ id: "pw-1", label: "Known" }], agents: [] })
  const store = await openStore(dir)
  const poller = createPoller(engine, store)
  await poller.tick()
  const choices = createChoices({
    platform: "linux",
    env: () => ({}),
    kinds: () => [HOST, CODEX],
    providerHost: () => HOST,
    providers: () => [{ id: "openrouter", label: "OpenRouter", shown: "OpenRouter", type: "openrouter", config: EMPTY_PROVIDER, keyPresent: false, keySet: false, keyEnding: null, usedBy: { spaces: 0, agents: 0, lead: false } }, { id: "custom", label: "Your own API", shown: "Your own API", type: "anthropic-compatible", config: EMPTY_PROVIDER, keyPresent: false, keySet: false, keyEnding: null, usedBy: { spaces: 0, agents: 0, lead: false } }],
    kindCheck: async (kind) => (asked.push(kind.kind), { state: "ready", text: "found.", fix: null, command: null, link: null }),
    program: () => "found",
    install: () => ({ command: null, link: null }),
    lead: async () => [{ kind: "claude", provider: null, canLead: true, login: true }, { kind: "codex", provider: null, canLead: false, login: null }, { kind: "claude", provider: "openrouter", canLead: true }],
    signedIn: async () => null,
  })
  app = buildApp({
    engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile: await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" }), sessionKey: KEY, hookToken: "hook", webRoot: null,
    setup: { firstRun, choices, check: async (id) => setupCheck(id, "ready", "ok", { account: { name: "ada@example.com", plan: null } }) },
  })
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

const get = (url: string, headers = COOKIE) => app.inject({ method: "GET", url, headers })
const put = (url: string, payload: Record<string, unknown>, headers = COOKIE) => app.inject({ method: "PUT", url, headers, payload })

test("the choices route needs the session", async () => {
  for (const url of ["/api/setup/choices", "/api/setup/choices/codex"]) expect((await get(url, pageHeaders())).statusCode).toBe(SIGNED_OUT_STATUS)
  expect((await put("/api/setup/picks", { picks: ["codex"] }, pageHeaders())).statusCode).toBe(SIGNED_OUT_STATUS)
  expect(firstRun.progress().picks).toBeUndefined()
})

test("all choices come with their picks; one choice by id; an unknown id is 404", async () => {
  const all = (await get("/api/setup/choices")).json()
  expect(all.picks).toEqual([])
  expect(all.choices.map((choice: { id: string }) => choice.id)).toEqual(["claude", "codex", "openrouter", "custom"])
  expect(all.choices[1]).toMatchObject({ id: "codex", kind: "agent", state: "ready", facts: { canLead: false, beta: true }, limits: expect.any(Array) })
  expect(all.choices[2]).toMatchObject({ id: "openrouter", kind: "provider", state: "needs-config", login: null, facts: { canLead: true } })
  expect((await get("/api/setup/choices/codex")).json()).toMatchObject({ id: "codex" })
  expect((await get("/api/setup/choices/kimi")).statusCode).toBe(404)
})

test("saving picks keeps ids only, changes nothing else, and later progress keeps them", async () => {
  const saved = await put("/api/setup/picks", { picks: ["codex", "openrouter"] })
  expect(saved.json()).toEqual({ picks: ["codex", "openrouter"] })
  expect(asked).toEqual([])
  await put("/api/setup/progress", { step: "checks", outcome: "done" })
  await put("/api/setup/progress", { finished: true })
  expect(firstRun.progress()).toMatchObject({ picks: ["codex", "openrouter"], finished: true })
  expect((await get("/api/setup/choices")).json().picks).toEqual(["codex", "openrouter"])
  expect((await put("/api/setup/picks", { picks: [] })).json()).toEqual({ picks: [] })
  expect(firstRun.progress().picks).toBeUndefined()
})

test("bad picks are refused and nothing is saved", async () => {
  for (const picks of [["kimi"], ["bedrock"], "codex", [5], ["codex", "codex", "codex", "codex", "codex"]]) {
    expect((await put("/api/setup/picks", { picks } as never)).statusCode).toBe(400)
  }
  expect((await put("/api/setup/picks", {})).statusCode).toBe(400)
  expect(firstRun.progress().picks).toBeUndefined()
})

test("the lead can read the choices, never change the picks, and no account name is anywhere", async () => {
  const read = await get("/api/setup/choices", LEAD)
  expect(read.statusCode).toBe(200)
  expect(read.body).not.toContain("ada@example.com")
  expect((await get("/api/setup/choices")).body).not.toContain("ada@example.com")
  expect((await put("/api/setup/picks", { picks: ["codex"] }, LEAD)).statusCode).toBe(403)
  expect(firstRun.progress().picks).toBeUndefined()
})

test("a saved pick the server no longer offers is dropped when the file is read", async () => {
  const file = path.join(dir, "first-run.json")
  await writeFile(file, JSON.stringify({ steps: {}, finished: false, picks: ["codex", "gone"] }))
  const store = await openFirstRun(dir, () => ["claude", "codex"])
  expect(store.progress().picks).toEqual(["codex"])
  await writeFile(file, JSON.stringify({ steps: { checks: "done" }, finished: true }))
  expect((await openFirstRun(dir, () => ["codex"])).progress()).toEqual({ steps: { checks: "done" }, finished: true })
  await store.save({ steps: {}, finished: false, picks: ["codex"] })
  expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({ picks: ["codex"] })
})

test("picks and a skip saved at the same moment are both kept, in either order", async () => {
  writeMs = 50
  for (const picksFirst of [true, false]) {
    await firstRun.save({ steps: {}, finished: false })
    const picks = () => put("/api/setup/picks", { picks: ["codex"] })
    const skip = () => put("/api/setup/progress", { skipAll: true, shown: ["checks"] })
    await Promise.all(picksFirst ? [picks(), skip()] : [skip(), picks()])
    expect(firstRun.progress()).toMatchObject({ picks: ["codex"], finished: true, skippedAll: true })
  }
})
