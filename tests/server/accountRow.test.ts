import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import type { GitRunner } from "../../src/server/core/git.js"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"
import { createMemoryAgentSettings, type AgentSettings } from "../../src/server/engine/agentSettings.js"
import { createPoller, type Poller } from "../../src/server/engine/poller.js"
import { TAKEOVER_LINE } from "../../src/server/handover/handoverText.js"
import { memoryNotebooks } from "../../src/server/handover/notebooks.js"
import { buildApp } from "../../src/server/http/app.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openAccountsStore } from "../../src/server/usage/accountsStore.js"
import { fakeEngine, fakeEvents, sampleSnapshot, withStatus, type FakeEngine } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { removeTempDir, tempDir } from "./tempDir.js"

// The model picker's account row, through the app with the fake engine: what the sheet reads, and a switch to another
// account (a fresh session with a handover note, only that agent, the pick kept for its next sessions).

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
const ALPHA = { paneId: "w1:p1", name: "alpha" }
const BETA = { paneId: "w1:p2", name: "beta" }
const SPACE = { id: "w1", label: "alpha" }

let dir: string
let store: Store
let engine: FakeEngine
let poller: Poller
let settings: AgentSettings
let accounts: ReturnType<typeof openAccountsStore>
let studio: string
let app: FastifyInstance

const git: GitRunner = async (_cwd, args) => {
  const out: Record<string, string> = { "rev-parse": "fix/parser\n", log: "abc1234 Fix the parser\n", status: "", "rev-list": "0\n" }
  const stdout = out[args[0] as string]
  return stdout === undefined ? { code: 1, stdout: "", stderr: "" } : { code: 0, stdout, stderr: "" }
}

beforeEach(async () => {
  dir = await tempDir("got6-account-row-")
  store = await openStore(dir)
  accounts = openAccountsStore({ dir, enabled: () => true })
  studio = (await accounts.add("claude", "studio"))!.id
  await accounts.setSpace(SPACE, "claude", studio)
  // Both agents have run on the space's account.
  accounts.folderFor({ kind: "claude", agent: ALPHA, space: SPACE, lead: false, fresh: true })
  accounts.folderFor({ kind: "claude", agent: BETA, space: SPACE, lead: false, fresh: true })
  engine = fakeEngine(sampleSnapshot())
  poller = createPoller(engine, store)
  await poller.tick()
  settings = createMemoryAgentSettings()
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  app = buildApp({ engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile, sessionKey: KEY, hookToken: "t", webRoot: null, agentSettings: settings, replies: { events: fakeEvents() }, notebooks: memoryNotebooks(), git, accounts, placeKinds: () => ["claude", "codex"] })
})
afterEach(async () => {
  await app.close()
  await removeTempDir(dir, [accounts.settled()])
})

const put = (who: { paneId: string; name: string }, body: Record<string, unknown>, headers: Record<string, string> = COOKIE) =>
  app.inject({ method: "PUT", url: `/api/agents/${encodeURIComponent(who.paneId)}/place`, headers: { ...headers, "content-type": "application/json" }, payload: JSON.stringify({ expectName: who.name, kind: "claude", provider: null, model: null, effort: null, ...body }) })
const place = async (who: { paneId: string }) => (await app.inject({ method: "GET", url: `/api/agents/${encodeURIComponent(who.paneId)}/place`, headers: COOKIE })).json()
const notes = () => store.notes().map((note) => note.text)

async function settle(): Promise<void> {
  for (let tries = 0; tries < 50 && engine.fresh.length === 0; tries++) {
    await poller.tick()
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  await poller.tick()
}

test("the sheet reads the accounts: the usual login first, the default and the space's marked, the one it runs on", async () => {
  expect((await place(ALPHA)).accounts).toEqual({
    list: [
      { id: "usual", label: "Usual login" },
      { id: studio, label: "studio" },
    ],
    defaultId: "usual",
    current: studio,
    inherited: studio,
    space: { name: "alpha", accountId: studio },
  })
})

test("one account (the usual login only): no row, the sheet is as before", async () => {
  await accounts.remove("claude", studio)
  expect((await place(ALPHA)).accounts).toBeNull()
})

test("another account: a fresh session with a handover note, only that agent moves, and its pick is kept", async () => {
  const res = await put(ALPHA, { account: "usual" })
  expect([res.statusCode, res.json()]).toEqual([200, { done: "fresh" }])
  await settle()
  expect(engine.fresh).toEqual([["w1:p1", null]])
  expect(engine.freshTo).toEqual([{ kind: "claude", resumeId: null, provider: null }])
  expect(engine.prompts.map(([, text]) => text)[0]?.startsWith(TAKEOVER_LINE)).toBe(true)
  expect(notes()).toContain("alpha moved from studio to Usual login: a fresh session with a handover note, same folder and branch. The old session is kept.")
  expect(accounts.pickOf(ALPHA, "claude")).toBe("usual")
  expect(accounts.pickOf(BETA, "claude")).toBeNull()
  expect(accounts.spaceChoice(SPACE, "claude")).toBe(studio)
  // Its next new session starts on the usual login; beta's stays on the space's account.
  expect(accounts.folderFor({ kind: "claude", agent: ALPHA, space: SPACE, lead: false, fresh: true }).folder).toBeNull()
  expect(accounts.folderFor({ kind: "claude", agent: BETA, space: SPACE, lead: false, fresh: true }).folder).toBe(accounts.folderOf("claude", studio))
})

test("back to the space's account clears the agent's own pick, so it follows its space again", async () => {
  await accounts.setPick(ALPHA, "claude", "usual")
  accounts.folderFor({ kind: "claude", agent: ALPHA, space: SPACE, lead: false, fresh: true })
  expect((await place(ALPHA)).accounts).toMatchObject({ current: "usual", inherited: studio })
  expect((await put(ALPHA, { account: studio })).json()).toEqual({ done: "fresh" })
  await settle()
  expect(accounts.pickOf(ALPHA, "claude")).toBeNull()
  expect(notes()).toContain("alpha moved from Usual login to studio: a fresh session with a handover note, same folder and branch. The old session is kept.")
})

test("the account it runs on now is no switch; a bad account or another place with an account is refused", async () => {
  expect((await put(ALPHA, { account: studio })).json()).toEqual({ done: "none" })
  expect((await put(ALPHA, { account: "nope000000" })).json()).toEqual({ error: "bad_account" })
  expect((await put(ALPHA, { kind: "codex", account: "usual" })).json()).toEqual({ error: "bad_account" })
  expect((await put(ALPHA, { account: 7 })).statusCode).toBe(400)
  expect(engine.fresh).toEqual([])
})

test("the lead cannot pick an agent's account", async () => {
  expect((await put(ALPHA, { account: "usual" }, { ...COOKIE, [LEAD_HEADER]: "1" })).statusCode).toBe(403)
  expect(accounts.pickOf(ALPHA, "claude")).toBeNull()
  expect(engine.fresh).toEqual([])
})

test("mid-turn: the account switch waits for the turn, then goes as a fresh session", async () => {
  expect((await put(BETA, { account: "usual" })).json()).toEqual({ error: "agent_busy" })
  expect((await put(BETA, { account: "usual", when: "after-turn" })).json()).toEqual({ done: "queued" })
  expect(notes()).toEqual(["beta switches to Usual login after this turn."])
  expect(await place(BETA)).toMatchObject({ queuedAccount: "usual", busy: true })
  engine.snap = withStatus(sampleSnapshot(), "w1:p2", "idle")
  await poller.tick()
  await settle()
  expect(engine.fresh).toEqual([["w1:p2", null]])
  expect(accounts.pickOf(BETA, "claude")).toBe("usual")
})

test("a failed start puts the agent's pick back and says so", async () => {
  engine.freshResult = { ok: false, error: "failed", detail: "no start" }
  expect((await put(ALPHA, { account: "usual" })).json()).toEqual({ done: "fresh" })
  await settle()
  expect(accounts.pickOf(ALPHA, "claude")).toBeNull()
  expect(notes()).toContain("alpha could not start on Usual login, so it stays on studio. Nothing was lost.")
})
