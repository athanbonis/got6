import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { agentAccount, shortFolder, USUAL_LOGIN } from "../../src/server/usage/agentAccounts.js"
import { openAccountsStore } from "../../src/server/usage/accountsStore.js"
import { removeTempDir, tempDir } from "./tempDir.js"

let dir: string
let on = true
let n = 0
let opened: ReturnType<typeof openAccountsStore>[] = []
const open = () => {
  const store = openAccountsStore({ dir, enabled: () => on, newId: () => `acc${String(++n).padStart(4, "0")}` })
  opened.push(store)
  return store
}
const HOME = "/home/me"
const USUAL = "/home/me/.claude"
const SPACE = { id: "w1", label: "Garden" }
const AGENT = { paneId: "p1", name: "fixer" }
const view = (store: ReturnType<typeof open>, lead = false) => agentAccount({ kind: "claude", agent: AGENT, space: SPACE, lead }, store, USUAL, HOME)

beforeEach(async () => {
  dir = await tempDir("got6-agent-accounts-")
  on = true
  n = 0
})
afterEach(async () => {
  const waiting = opened.map((store) => store.settled())
  opened = []
  await removeTempDir(dir, waiting)
})

test("folders under home start with ~; others stay whole", () => {
  expect(shortFolder("/home/me/.claude-work", HOME)).toBe("~/.claude-work")
  expect(shortFolder("/home/me", HOME)).toBe("/home/me")
  expect(shortFolder("/srv/login", HOME)).toBe("/srv/login")
})

test("an agent that has not run, or accounts off, shows nothing", async () => {
  const store = open()
  expect(view(store)).toBeNull()
  store.folderFor({ kind: "claude", agent: AGENT, space: SPACE, lead: false, fresh: true })
  await store.settled()
  on = false
  expect(view(store)).toBeNull()
})

test("an agent on the usual login shows its name and folder, and is marked default when nothing else is", async () => {
  const store = open()
  store.folderFor({ kind: "claude", agent: AGENT, space: SPACE, lead: false, fresh: true })
  await store.settled()
  expect(view(store)).toEqual({ label: USUAL_LOGIN, folder: "~/.claude", isDefault: true, differs: false, expected: null })
})

test("the account comes from what the agent started with, with its folder, and the default is marked", async () => {
  const store = open()
  const work = await store.add("claude", "orderify")
  await store.setDefault("claude", work!.id)
  store.folderFor({ kind: "claude", agent: AGENT, space: SPACE, lead: false, fresh: true })
  await store.settled()
  const v = view(store)
  expect(v).toMatchObject({ label: "orderify", isDefault: true, differs: false })
  expect(v?.folder).toContain(work!.id)
})

test("an agent whose real account differs from its space's setting is flagged with the expected name", async () => {
  const store = open()
  const work = await store.add("claude", "orderify")
  store.folderFor({ kind: "claude", agent: AGENT, space: SPACE, lead: false, fresh: true })
  await store.settled()
  // The agent ran on the usual login; the space was set to orderify afterwards.
  await store.setSpace(SPACE, "claude", work!.id)
  expect(view(store)).toMatchObject({ label: USUAL_LOGIN, isDefault: true, differs: true, expected: "orderify" })
})

test("the lead ignores its space's setting and follows the default", async () => {
  const store = open()
  const work = await store.add("claude", "orderify")
  await store.setSpace(SPACE, "claude", work!.id)
  store.folderFor({ kind: "claude", agent: AGENT, space: SPACE, lead: true, fresh: true })
  await store.settled()
  expect(view(store, true)).toMatchObject({ label: USUAL_LOGIN, differs: false })
})

test("the lead's own pick from the model picker is what it should run on, not the default", async () => {
  const store = open()
  const studio = await store.add("claude", "studio")
  store.folderFor({ kind: "claude", agent: AGENT, space: SPACE, lead: true, fresh: true })
  await store.setPick(AGENT, "claude", studio!.id)
  await store.settled()
  // Still on the usual login until its next new session; that one starts on studio.
  expect(view(store, true)).toMatchObject({ label: USUAL_LOGIN, differs: true, expected: "studio" })
  store.folderFor({ kind: "claude", agent: AGENT, space: SPACE, lead: true, fresh: true })
  await store.settled()
  expect(view(store, true)).toMatchObject({ label: "studio", differs: false })
})

test("an added existing folder shows its own path", async () => {
  const store = openAccountsStore({ dir, enabled: () => true, newId: () => "accfold1", isFolder: async () => true, homedir: HOME, platform: "linux" })
  opened.push(store)
  const added = await store.addFolder("claude", "Other", "/home/me/.claude-other")
  expect("id" in added).toBe(true)
  await store.setDefault("claude", "accfold1")
  store.folderFor({ kind: "claude", agent: AGENT, space: SPACE, lead: false, fresh: true })
  await store.settled()
  expect(agentAccount({ kind: "claude", agent: AGENT, space: SPACE, lead: false }, store, USUAL, HOME)).toEqual({ label: "Other", folder: "~/.claude-other", isDefault: true, differs: false, expected: null })
})
