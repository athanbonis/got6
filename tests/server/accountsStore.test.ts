import { readFileSync } from "node:fs"
import { existsSync } from "node:fs"
import { readdir, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { openAccountsStore, parseAccountsFile } from "../../src/server/usage/accountsStore.js"
import { removeTempDir, tempDir } from "./tempDir.js"

let dir: string
let on = true
let n = 0
// Every store a test opens; afterEach waits for its queued writes, so the folder is not removed while a write is in it.
let opened: ReturnType<typeof openAccountsStore>[] = []
const track = <T extends ReturnType<typeof openAccountsStore>>(store: T): T => {
  opened.push(store)
  return store
}
const open = () => track(openAccountsStore({ dir, enabled: () => on, newId: () => `acc${String(++n).padStart(4, "0")}` }))
const SPACE = { id: "w1", label: "Garden" }
const agent = (paneId = "m1") => ({ paneId, name: "fixer" })

beforeEach(async () => {
  dir = await tempDir("got6-accounts-")
  on = true
  n = 0
})
afterEach(async () => {
  const waiting = opened.map((store) => store.settled())
  opened = []
  await removeTempDir(dir, waiting)
})

test("off: nothing is read or written, and every change is refused", async () => {
  on = false
  await writeFile(path.join(dir, "accounts.json"), "{broken")
  const store = open()
  expect(await store.add("claude", "Work")).toBeNull()
  expect(store.kind("claude")).toEqual({ accounts: [], kept: [], fallback: true, defaultId: null })
  expect(store.folderFor({ kind: "claude", agent: agent(), space: SPACE, lead: false, fresh: false }).folder).toBeNull()
  await store.setFallback("claude", false)
  expect(await readdir(dir)).toEqual(["accounts.json"])
})

test("add makes a folder under the data folder, never twice the same label, and persists", async () => {
  const store = open()
  const work = await store.add("claude", " Work ")
  expect(work).toEqual({ id: "acc0001", label: "Work" })
  expect(existsSync(path.join(dir, "accounts", "claude", "acc0001"))).toBe(true)
  expect(await store.add("claude", "work")).toBeNull()
  expect(await store.add("claude", "default")).toBeNull()
  expect(open().kind("claude").accounts).toEqual([work])
})

test("folderPreview gives the folder a new session would get and pins nothing", async () => {
  const store = open()
  const work = (await store.add("claude", "Work"))!
  expect(store.folderPreview({ kind: "claude", agent: agent("a"), space: SPACE })).toBeNull()
  await store.setSpace(SPACE, "claude", work.id)
  expect(store.folderPreview({ kind: "claude", agent: agent("a"), space: SPACE })).toBe(path.join(dir, "accounts", "claude", work.id))
  expect(store.hasStarted(agent("a"), "claude")).toBe(false)
})

test("the account is the agent's choice, else the space's, else the default; the lead ignores the space", async () => {
  const store = open()
  const work = (await store.add("claude", "Work"))!
  const home = (await store.add("claude", "Home"))!
  expect(store.folderFor({ kind: "claude", agent: agent("a"), space: SPACE, lead: false, fresh: false }).folder).toBeNull()
  await store.setSpace(SPACE, "claude", work.id)
  expect(store.folderFor({ kind: "claude", agent: agent("b"), space: SPACE, lead: false, fresh: false }).folder).toBe(path.join(dir, "accounts", "claude", work.id))
  expect(store.folderFor({ kind: "claude", agent: agent("l"), space: SPACE, lead: true, fresh: false }).folder).toBeNull()
  await store.setAgent(agent("c"), "claude", home.id)
  expect(store.folderFor({ kind: "claude", agent: agent("c"), space: SPACE, lead: false, fresh: false }).folder).toBe(path.join(dir, "accounts", "claude", home.id))
})

test("an agent keeps the account it started on, even when the space changes", async () => {
  const store = open()
  const work = (await store.add("claude", "Work"))!
  await store.setSpace(SPACE, "claude", work.id)
  const first = store.folderFor({ kind: "claude", agent: agent(), space: SPACE, lead: false, fresh: false }).folder
  await store.setSpace(SPACE, "claude", null)
  expect(store.folderFor({ kind: "claude", agent: agent(), space: SPACE, lead: false, fresh: false }).folder).toBe(first)
  expect(store.hasStarted(agent(), "claude")).toBe(true)
  await store.setAgent(agent(), "claude", null)
  expect(store.folderFor({ kind: "claude", agent: agent(), space: SPACE, lead: false, fresh: false }).folder).toBe(first)
})

test("remove keeps the login folder and the agent can still resume; delete login data needs a removed account", async () => {
  const store = open()
  const work = (await store.add("claude", "Work"))!
  const folder = path.join(dir, "accounts", "claude", work.id)
  await store.setSpace(SPACE, "claude", work.id)
  expect(store.folderFor({ kind: "claude", agent: agent(), space: SPACE, lead: false, fresh: false }).folder).toBe(folder)
  expect(await store.deleteLoginData("claude", work.id)).toBe(false)
  expect(existsSync(folder)).toBe(true)
  expect(await store.remove("claude", work.id)).toBe(true)
  expect(existsSync(folder)).toBe(true)
  expect(store.kind("claude").accounts).toEqual([])
  // A resume still uses it; a new agent in the space no longer does.
  expect(store.folderFor({ kind: "claude", agent: agent(), space: SPACE, lead: false, fresh: false }).folder).toBe(folder)
  expect(store.folderFor({ kind: "claude", agent: agent("new"), space: SPACE, lead: false, fresh: false }).folder).toBeNull()
  expect(await store.deleteLoginData("claude", work.id)).toBe(true)
  expect(existsSync(folder)).toBe(false)
  expect(store.kind("claude").kept).toEqual([])
  expect(store.folderFor({ kind: "claude", agent: agent(), space: SPACE, lead: false, fresh: false }).folder).toBeNull()
})

test("a broken or hostile file gives an empty store; ids that are paths are dropped", () => {
  expect(parseAccountsFile("nope").kinds).toEqual({})
  const parsed = parseAccountsFile(JSON.stringify({ kinds: { claude: { accounts: [{ id: "../..", label: "x" }, { id: "abcdef", label: "ok" }], kept: [], fallback: false } } }))
  expect(parsed.kinds.claude).toEqual({ accounts: [{ id: "abcdef", label: "ok" }], kept: [], fallback: false, defaultId: null })
})

const readingsFull = (full: (string | null)[]) => (_kind: string, list: readonly { id: string | null }[]) =>
  list.map((a) => ({ id: a.id, windows: [full.includes(a.id) ? { percent: 100, resetsAt: 5_000_000 } : { percent: 10, resetsAt: 5_000_000 }, null] }))

test("fallback: a new session moves to the next account when the chosen one is full, with one note; a resume and the lead stay", async () => {
  let full: (string | null)[] = []
  const store = track(openAccountsStore({ dir, enabled: () => on, newId: () => `acc${String(++n).padStart(4, "0")}`, readings: (k, l) => readingsFull(full)(k, l), now: () => 1_000_000 }))
  const work = (await store.add("claude", "Work"))!
  await store.setSpace(SPACE, "claude", work.id)
  full = [work.id]
  const moved = store.folderFor({ kind: "claude", agent: agent("a"), space: SPACE, lead: false, fresh: true })
  expect(moved.folder).toBeNull()
  expect(moved.note).toMatch(/^Started on Default\. Work hit its 5h limit \(resets \d\d:\d\d\)\.$/)
  // Resume: same account, no second note.
  expect(store.folderFor({ kind: "claude", agent: agent("a"), space: SPACE, lead: false, fresh: false })).toEqual({ folder: null })
  // The lead is not moved.
  expect(store.folderFor({ kind: "claude", agent: agent("l"), space: SPACE, lead: true, fresh: true })).toEqual({ folder: null })
  // After the reset (not full) the chosen account is back for new sessions.
  full = []
  expect(store.folderFor({ kind: "claude", agent: agent("b"), space: SPACE, lead: false, fresh: true }).folder).toBe(path.join(dir, "accounts", "claude", work.id))
  // Fallback off: stays on the chosen one even when full.
  full = [work.id]
  await store.setFallback("claude", false)
  expect(store.folderFor({ kind: "claude", agent: agent("c"), space: SPACE, lead: false, fresh: true })).toEqual({ folder: path.join(dir, "accounts", "claude", work.id) })
  // All full: the chosen one.
  await store.setFallback("claude", true)
  full = [work.id, null]
  expect(store.folderFor({ kind: "claude", agent: agent("d"), space: SPACE, lead: false, fresh: true }).folder).toBe(path.join(dir, "accounts", "claude", work.id))
})

test("settled waits for the pin a run writes in the background", async () => {
  const store = open()
  await store.add("claude", "Work")
  store.folderFor({ kind: "claude", agent: agent("p"), space: SPACE, lead: false, fresh: true })
  await store.settled()
  expect(JSON.parse(readFileSync(path.join(dir, "accounts.json"), "utf8")).agents).toContainEqual(expect.objectContaining({ paneId: "p", started: true }))
})

test("a fresh session decides the account again; started account and users are reported", async () => {
  const store = open()
  const work = (await store.add("claude", "Work"))!
  await store.setSpace(SPACE, "claude", work.id)
  store.folderFor({ kind: "claude", agent: agent(), space: SPACE, lead: false, fresh: true })
  expect(store.startedAccount(agent(), "claude")).toEqual(work)
  expect(store.users("claude", work.id)).toEqual(["fixer"])
  await store.setSpace(SPACE, "claude", null)
  expect(store.folderFor({ kind: "claude", agent: agent(), space: SPACE, lead: false, fresh: true }).folder).toBeNull()
  expect(store.startedAccount(agent(), "claude")).toBeNull()
})

test("an existing login folder: checked to be a folder, used as is, never deleted, only forgotten", async () => {
  const own = await tempDir("got6-own-login-")
  try {
    await writeFile(path.join(own, "marker"), "mine")
    const store = track(openAccountsStore({ dir, enabled: () => on, newId: () => `acc${String(++n).padStart(4, "0")}`, defaultFolder: () => path.join(os.homedir(), ".claude") }))
    expect(await store.addFolder("claude", "Side", "relative/path")).toEqual({ error: "bad_folder" })
    expect(await store.addFolder("claude", "Side", path.join(own, "missing"))).toEqual({ error: "no_folder" })
    expect(await store.addFolder("claude", "Side", path.join(own, "marker"))).toEqual({ error: "no_folder" })
    expect(await store.addFolder("claude", "Side", path.join(os.homedir(), ".claude"))).toEqual({ error: "default_folder" })
    expect(await store.addFolder("claude", "", own)).toEqual({ error: "bad_label" })
    const side = await store.addFolder("claude", "Side", own)
    expect(side).toEqual({ id: "acc0001", label: "Side", folder: path.resolve(own) })
    if ("error" in side) throw new Error("not added")
    expect(await store.addFolder("claude", "Again", own)).toEqual({ error: "folder_taken" })
    // Nothing was made under the data folder for it.
    expect(existsSync(path.join(dir, "accounts", "claude", side.id))).toBe(false)
    expect(store.folderOf("claude", side.id)).toBe(path.resolve(own))
    await store.setSpace(SPACE, "claude", side.id)
    expect(store.folderFor({ kind: "claude", agent: agent(), space: SPACE, lead: false, fresh: false }).folder).toBe(path.resolve(own))
    // It survives a reload.
    await store.settled()
    expect(open().folderOf("claude", side.id)).toBe(path.resolve(own))
    expect(await store.remove("claude", side.id)).toBe(true)
    expect(await store.deleteLoginData("claude", side.id)).toBe(true)
    expect(store.kind("claude").kept).toEqual([])
    expect(readFileSync(path.join(own, "marker"), "utf8")).toBe("mine")
  } finally {
    await removeTempDir(own, [])
  }
})

test("old records without a folder keep working; a bad folder drops only that account", () => {
  const parsed = parseAccountsFile(JSON.stringify({ kinds: { claude: { accounts: [{ id: "abcdef", label: "old" }, { id: "bcdefa", label: "rel", folder: "relative" }, { id: "cdefab", label: "mine", folder: "/home/me/.claude-smt", extra: 1 }], kept: [] } } }))
  expect(parsed.kinds.claude?.accounts).toEqual([{ id: "abcdef", label: "old" }, { id: "cdefab", label: "mine", folder: "/home/me/.claude-smt" }])
})

test("the default: new starts use it when neither agent nor space picks one; the lead follows it; removing it goes back to the usual login", async () => {
  const store = open()
  const work = await store.add("claude", "Work")
  const side = await store.add("claude", "Side")
  if (!work || !side) throw new Error("not added")
  expect(await store.setDefault("claude", "abcdef")).toBe(false)
  expect(await store.setDefault("claude", work.id)).toBe(true)
  expect(store.kind("claude").defaultId).toBe(work.id)
  expect(store.folderFor({ kind: "claude", agent: agent("m1"), space: SPACE, lead: false, fresh: true }).folder).toBe(store.folderOf("claude", work.id))
  expect(store.folderFor({ kind: "claude", agent: agent("lead"), space: SPACE, lead: true, fresh: true }).folder).toBe(store.folderOf("claude", work.id))
  await store.setSpace(SPACE, "claude", side.id)
  expect(store.folderFor({ kind: "claude", agent: agent("m2"), space: SPACE, lead: false, fresh: true }).folder).toBe(store.folderOf("claude", side.id))
  expect(store.folderFor({ kind: "claude", agent: agent("lead2"), space: SPACE, lead: true, fresh: true }).folder).toBe(store.folderOf("claude", work.id))
  await store.remove("claude", work.id)
  expect(store.kind("claude").defaultId).toBeNull()
  await store.settled()
  expect(parseAccountsFile(readFileSync(path.join(dir, "accounts.json"), "utf8")).kinds.claude.defaultId).toBeNull()
})

test("a renamed space keeps its account", async () => {
  const store = open()
  const work = await store.add("claude", "Work")
  if (!work) throw new Error("not added")
  await store.setSpace(SPACE, "claude", work.id)
  await store.relabelSpace(SPACE, "Orchard")
  expect(store.spaceChoice({ id: "w1", label: "Orchard" }, "claude")).toBe(work.id)
  expect(store.spaceChoice(SPACE, "claude")).toBeNull()
})

// A kind whose resumes follow their account (Codex): a resume never starts on, or loses its chat to, another login.
const openFollowing = () => track(openAccountsStore({ dir, enabled: () => on, newId: () => `acc${String(++n).padStart(4, "0")}`, followsSession: (kind) => kind === "codex" }))
const run = (extra: { fresh: boolean; lead?: boolean; paneId?: string; kind?: string }) => ({ kind: extra.kind ?? "codex", agent: agent(extra.paneId), space: SPACE, lead: extra.lead ?? false, fresh: extra.fresh })

test("following kind: a resume stays on the account the agent started on, through a changed space, default and fallback", async () => {
  const store = openFollowing()
  const work = (await store.add("codex", "Work"))!
  const side = (await store.add("codex", "Side"))!
  await store.setAgent(agent(), "codex", work.id)
  expect(store.folderFor(run({ fresh: true })).folder).toBe(path.join(dir, "accounts", "codex", work.id))
  await store.setSpace(SPACE, "codex", side.id)
  await store.setDefault("codex", side.id)
  expect(store.folderFor(run({ fresh: false })).folder).toBe(path.join(dir, "accounts", "codex", work.id))
  // Also after a restart of Got6.
  await store.settled()
  expect(openFollowing().folderFor(run({ fresh: false })).folder).toBe(path.join(dir, "accounts", "codex", work.id))
})

test("following kind: an agent that started before accounts, or on the usual login, resumes on the usual login", async () => {
  const store = openFollowing()
  const work = (await store.add("codex", "Work"))!
  await store.setSpace(SPACE, "codex", work.id)
  await store.setDefault("codex", work.id)
  // No pin: the space and the default must not move a resume.
  expect(store.folderFor(run({ fresh: false })).folder).toBeNull()
  expect(store.startedAccount(agent(), "codex")).toBeNull()
  // No pin is written: no pin already means the usual login.
  expect(store.hasStarted(agent(), "codex")).toBe(false)
  // A choice made later for the agent does not move its resume either.
  await store.setAgent(agent(), "codex", work.id)
  expect(store.folderFor(run({ fresh: false })).folder).toBeNull()
  expect(store.startedAccount(agent(), "codex")).toBeNull()
  // A fresh session (handover) decides again.
  expect(store.folderFor(run({ fresh: true })).folder).toBe(path.join(dir, "accounts", "codex", work.id))
})

test("following kind: the lead resumes on its pinned account while the default moves on; a fresh lead follows the default", async () => {
  const store = openFollowing()
  const work = (await store.add("codex", "Work"))!
  const side = (await store.add("codex", "Side"))!
  await store.setDefault("codex", work.id)
  await store.setSpace(SPACE, "codex", side.id)
  expect(store.folderFor(run({ fresh: true, lead: true, paneId: "lead" })).folder).toBe(path.join(dir, "accounts", "codex", work.id))
  await store.setDefault("codex", side.id)
  expect(store.folderFor(run({ fresh: false, lead: true, paneId: "lead" })).folder).toBe(path.join(dir, "accounts", "codex", work.id))
  expect(store.folderFor(run({ fresh: true, lead: true, paneId: "lead" })).folder).toBe(path.join(dir, "accounts", "codex", side.id))
})

test("following kind: a removed account still resumes; deleted login data refuses the resume, never the usual login", async () => {
  const store = openFollowing()
  const work = (await store.add("codex", "Work"))!
  await store.setAgent(agent(), "codex", work.id)
  store.folderFor(run({ fresh: true }))
  await store.remove("codex", work.id)
  expect(store.folderFor(run({ fresh: false })).folder).toBe(path.join(dir, "accounts", "codex", work.id))
  expect(await store.deleteLoginData("codex", work.id)).toBe(true)
  expect(store.folderFor(run({ fresh: false }))).toEqual({ folder: null, refuse: "gone" })
  // A fresh session is not refused: it takes the usual login.
  expect(store.folderFor(run({ fresh: true })).folder).toBeNull()
  expect(store.folderFor(run({ fresh: true })).refuse).toBeUndefined()
})

test("following kind: with the setting off, a resume of an agent on an account is refused, not moved to the usual login", async () => {
  const store = openFollowing()
  const work = (await store.add("codex", "Work"))!
  await store.setAgent(agent(), "codex", work.id)
  store.folderFor(run({ fresh: true }))
  on = false
  expect(store.folderFor(run({ fresh: false }))).toEqual({ folder: null, refuse: "off" })
  // An agent on the usual login is not held up.
  expect(store.folderFor(run({ fresh: false, paneId: "other" }))).toEqual({ folder: null })
  expect(store.folderFor(run({ fresh: true })).folder).toBeNull()
})

test("following kind: a fresh start with the setting off replaces the old account pin, so later resumes find the thread", async () => {
  const store = openFollowing()
  const work = (await store.add("codex", "Work"))!
  await store.setAgent(agent(), "codex", work.id)
  store.folderFor(run({ fresh: true }))
  expect(store.startedAccount(agent(), "codex")?.id).toBe(work.id)
  on = false
  // The fresh session runs on the usual login; the resume while off is not refused.
  expect(store.folderFor(run({ fresh: true }))).toEqual({ folder: null })
  expect(store.folderFor(run({ fresh: false }))).toEqual({ folder: null })
  on = true
  // Back on: still the usual login, never the old account's folder, where the thread is not.
  expect(store.folderFor(run({ fresh: false }))).toEqual({ folder: null })
  expect(store.startedAccount(agent(), "codex")).toBeNull()
  // Nobody without a pin gets a file.
  await store.settled()
  on = false
  const before = readFileSync(path.join(dir, "accounts.json"), "utf8")
  store.folderFor(run({ fresh: true, paneId: "other" }))
  await store.settled()
  expect(readFileSync(path.join(dir, "accounts.json"), "utf8")).toBe(before)
})

test("following kind: past the pin limit, pins on the usual login go first, so an agent on an account keeps its pin", async () => {
  const store = openFollowing()
  const work = (await store.add("codex", "Work"))!
  await store.setAgent(agent("keep"), "codex", work.id)
  store.folderFor(run({ fresh: true, paneId: "keep" }))
  for (let i = 0; i < 520; i++) store.folderFor(run({ fresh: true, paneId: `p${i}` }))
  await store.settled()
  expect(store.folderFor(run({ fresh: false, paneId: "keep" })).folder).toBe(path.join(dir, "accounts", "codex", work.id))
  // Claude keeps its old behaviour: the oldest pin is dropped.
  const claude = open()
  const acc = (await claude.add("claude", "Work"))!
  await claude.setAgent(agent("old"), "claude", acc.id)
  claude.folderFor({ kind: "claude", agent: agent("old"), space: SPACE, lead: false, fresh: true })
  for (let i = 0; i < 520; i++) claude.folderFor({ kind: "claude", agent: agent(`c${i}`), space: SPACE, lead: false, fresh: true })
  await claude.settled()
  expect(claude.startedAccount(agent("old"), "claude")).toBeNull()
})

test("a kind that does not follow keeps today's behaviour: login data deleted drops the pins", async () => {
  const store = openFollowing()
  const work = (await store.add("claude", "Work"))!
  await store.setAgent(agent(), "claude", work.id)
  store.folderFor(run({ fresh: true, kind: "claude" }))
  await store.remove("claude", work.id)
  await store.deleteLoginData("claude", work.id)
  expect(store.folderFor(run({ fresh: false, kind: "claude" }))).toEqual({ folder: null })
})

test("switchPlan: another account with room for an agent whose own is full; a move starts the next new session there, once", async () => {
  let full: (string | null)[] = []
  const store = track(openAccountsStore({ dir, enabled: () => on, newId: () => `acc${String(++n).padStart(4, "0")}`, readings: (k, l) => readingsFull(full)(k, l), now: () => 1_000_000 }))
  const work = (await store.add("claude", "Work"))!
  // Own account not full: it waits.
  expect(store.switchPlan(agent("a"), "claude")).toBeNull()
  full = [null]
  expect(store.switchPlan(agent("a"), "claude")).toMatchObject({ id: work.id, label: "Work", from: "Usual login" })
  full = [null, work.id]
  expect(store.switchPlan(agent("a"), "claude")).toBeNull()
  full = [null]
  await store.setFallback("claude", false)
  expect(store.switchPlan(agent("a"), "claude")).toBeNull()
  await store.setFallback("claude", true)
  // The lead may be moved too: the plan is the same for it.
  expect(store.switchPlan(agent("l"), "claude")?.id).toBe(work.id)
  store.moveTo(agent("a"), "claude", work.id)
  expect(store.folderFor({ kind: "claude", agent: agent("a"), space: SPACE, lead: false, fresh: true }).folder).toBe(path.join(dir, "accounts", "claude", work.id))
  full = []
  // Taken once: the next new session decides as usual again.
  expect(store.folderFor({ kind: "claude", agent: agent("a"), space: SPACE, lead: false, fresh: true }).folder).toBeNull()
  // A move that did not start is forgotten, and the lead's new session takes it too.
  store.moveTo(agent("b"), "claude", work.id)
  store.clearMove(agent("b"))
  expect(store.folderFor({ kind: "claude", agent: agent("b"), space: SPACE, lead: false, fresh: true }).folder).toBeNull()
  store.moveTo(agent("l"), "claude", work.id)
  expect(store.folderFor({ kind: "claude", agent: agent("l"), space: SPACE, lead: true, fresh: true }).folder).toBe(path.join(dir, "accounts", "claude", work.id))
  // Setting off: no plan.
  full = [null]
  on = false
  expect(store.switchPlan(agent("a"), "claude")).toBeNull()
})
