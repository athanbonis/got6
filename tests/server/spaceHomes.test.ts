import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { createHomeResolver, homeFolderOf, MAX_SPACE_HOMES, MODES_AUTO_NOTE, modesToAuto, openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { hasWorkflowFolder } from "../../src/server/spaces/workflowPack.js"
import { tempDir } from "./tempDir.js"

let root: string
let dataDir: string

beforeEach(async () => {
  root = await tempDir("got6-homes-")
  dataDir = path.join(root, "data")
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function folder(name: string): Promise<string> {
  const dir = path.join(root, name)
  await mkdir(dir, { recursive: true })
  return dir
}

// Label defaults to the id, so tests that do not care about labels stay short.
function sp(id: string, label = id) {
  return { id, label }
}

function agent(workspaceId: string, cwd: string) {
  return { workspaceId, cwd }
}

test("a stored home folder is read back, also after reopening", async () => {
  const homes = await openSpaceHomes(dataDir)
  expect(homes.get(sp("w1"))).toBeNull()
  await homes.set(sp("w1"), "C:/work/garden")
  expect(homes.get(sp("w1"))).toBe("C:/work/garden")
  expect((await openSpaceHomes(dataDir)).get(sp("w1"))).toBe("C:/work/garden")
})

test("a corrupt or odd file reads as empty", async () => {
  await mkdir(dataDir, { recursive: true })
  for (const text of ["{not json", "null", "\"x\"", "{\"w1\":\"C:/a\"}", "[{\"workspaceId\":5,\"label\":\"w1\",\"path\":\"C:/a\"}]"]) {
    await writeFile(path.join(dataDir, "spaces.json"), text)
    expect((await openSpaceHomes(dataDir)).get(sp("w1"))).toBeNull()
  }
})

test("at most 200 entries are kept, dropping the oldest; setting again makes an entry newest", async () => {
  const homes = await openSpaceHomes(dataDir)
  for (let i = 0; i < MAX_SPACE_HOMES; i++) await homes.set(sp(`w${i}`), `C:/f${i}`)
  await homes.set(sp("w0"), "C:/again")
  await homes.set(sp("extra"), "C:/extra")
  expect(homes.get(sp("w0"))).toBe("C:/again")
  expect(homes.get(sp("w1"))).toBeNull()
  expect(homes.get(sp("extra"))).toBe("C:/extra")
  const reopened = await openSpaceHomes(dataDir)
  expect(reopened.get(sp("w1"))).toBeNull()
  expect(reopened.get(sp("w2"))).toBe("C:/f2")
  const saved: unknown = JSON.parse(await readFile(path.join(dataDir, "spaces.json"), "utf8"))
  expect(Array.isArray(saved) && saved.length).toBe(MAX_SPACE_HOMES)
}, 20_000) // 200 file writes; slow on Windows under the full suite.

test("the atomic write leaves no temp file behind", async () => {
  const homes = await openSpaceHomes(dataDir)
  await Promise.all([homes.set(sp("w1"), "C:/a"), homes.set(sp("w2"), "C:/b")])
  expect(await readdir(dataDir)).toEqual(["spaces.json"])
  expect((await openSpaceHomes(dataDir)).get(sp("w2"))).toBe("C:/b")
})

test("a rename moves the entry to the new label, only when it matched the old one", async () => {
  const homes = await openSpaceHomes(dataDir)
  await homes.set(sp("w1", "garden"), "C:/a")
  await homes.set(sp("w2", "old"), "C:/b")
  await homes.relabel(sp("w1", "Garden "), "shed")
  await homes.relabel(sp("w2", "someone else"), "yard")
  await homes.relabel(sp("w9", "none"), "x")
  expect(homes.get(sp("w1", "shed"))).toBe("C:/a")
  expect(homes.get(sp("w1", "garden"))).toBeNull()
  expect(homes.get(sp("w2", "old"))).toBe("C:/b")
  expect(homes.get(sp("w2", "yard"))).toBeNull()
  expect((await openSpaceHomes(dataDir)).get(sp("w1", "shed"))).toBe("C:/a")
})

test("removing drops the entry for that space id only", async () => {
  const homes = await openSpaceHomes(dataDir)
  await homes.set(sp("w1"), "C:/a")
  await homes.set(sp("w2"), "C:/b")
  await homes.remove("w1")
  await homes.remove("w9")
  expect(homes.get(sp("w1"))).toBeNull()
  expect(homes.get(sp("w2"))).toBe("C:/b")
  expect((await openSpaceHomes(dataDir)).get(sp("w1"))).toBeNull()
})

test("homeFolderOf: the stored folder while it exists as a directory", async () => {
  const garden = await folder("garden")
  const agents = [agent("w1", "C:/elsewhere")]
  expect(await homeFolderOf("w1", garden, agents)).toBe(garden)
})

test("homeFolderOf: a missing stored folder falls back to the agents' most common folder", async () => {
  const agents = [agent("w1", "C:/a"), agent("w1", "C:/b"), agent("w1", "C:/b"), agent("w2", "C:/a"), agent("w2", "C:/a")]
  expect(await homeFolderOf("w1", path.join(root, "gone"), agents)).toBe("C:/b")
  expect(await homeFolderOf("w1", null, agents)).toBe("C:/b")
})

test("homeFolderOf: a tie goes to the first in snapshot order, and empty folders do not count", async () => {
  expect(await homeFolderOf("w1", null, [agent("w1", "C:/b"), agent("w1", "C:/a"), agent("w1", "C:/a"), agent("w1", "C:/b")])).toBe("C:/b")
  expect(await homeFolderOf("w1", null, [agent("w1", ""), agent("w1", ""), agent("w1", "C:/a")])).toBe("C:/a")
})

test("homeFolderOf: null with no stored folder and no agent folder", async () => {
  expect(await homeFolderOf("w1", null, [])).toBeNull()
  expect(await homeFolderOf("w1", null, [agent("w1", ""), agent("w2", "C:/a")])).toBeNull()
})

test("the resolver fills homeFolder and a repo · branch label, caching per path", async () => {
  const garden = await folder("garden")
  const homes = await openSpaceHomes(dataDir)
  await homes.set(sp("w1"), garden)
  let described = 0
  let clock = 0
  const resolver = createHomeResolver(homes, {
    now: () => clock,
    describe: async (folderPath) => {
      described++
      return { path: folderPath, repo: path.basename(folderPath), branch: folderPath === garden ? "main" : null, isRepo: true }
    },
  })
  const snapshot = {
    spaces: [{ id: "w1", label: "w1" }, { id: "w2", label: "shed" }, { id: "w3", label: "empty" }],
    agents: [agent("w2", "C:/work/shed")],
  }
  const expected = [
    { id: "w1", label: "w1", homeFolder: garden, homeLabel: "garden · main", topic: "", links: [] },
    { id: "w2", label: "shed", homeFolder: "C:/work/shed", homeLabel: "shed", topic: "", links: [] },
    { id: "w3", label: "empty", homeFolder: null, homeLabel: null, topic: "", links: [] },
  ]
  expect(await resolver.spaces(snapshot)).toEqual(expected)
  expect(await resolver.spaces(snapshot)).toEqual(expected)
  expect(described).toBe(2)
  clock += 60_000
  await resolver.spaces(snapshot)
  expect(described).toBe(4)
  expect(await resolver.homeFolder(sp("w1"), snapshot.agents)).toBe(garden)
})

test("the resolver drops a stored folder once it is deleted, after the cache expires", async () => {
  const garden = await folder("garden")
  const homes = await openSpaceHomes(dataDir)
  await homes.set(sp("w1"), garden)
  let clock = 0
  const resolver = createHomeResolver(homes, { now: () => clock })
  expect(await resolver.homeFolder(sp("w1"), [])).toBe(garden)
  await rm(garden, { recursive: true })
  clock += 60_000
  expect(await resolver.homeFolder(sp("w1"), [])).toBeNull()
})

test("a stored folder belongs to the space only while its label still matches, ignoring case", async () => {
  const homes = await openSpaceHomes(dataDir)
  await homes.set(sp("w7", "Garden"), "C:/work/garden")
  expect(homes.get(sp("w7", "garden"))).toBe("C:/work/garden")
  expect(homes.get(sp("w7", "billing"))).toBeNull()
  expect((await openSpaceHomes(dataDir)).get(sp("w7", "GARDEN"))).toBe("C:/work/garden")
})

test("a reused id with another label falls back to the agents' folder", async () => {
  const garden = await folder("garden")
  const homes = await openSpaceHomes(dataDir)
  await homes.set(sp("w7", "garden"), garden)
  const resolver = createHomeResolver(homes)
  const agents = [agent("w7", "C:/work/billing")]
  expect(await resolver.homeFolder(sp("w7", "billing"), agents)).toBe("C:/work/billing")
  expect(await resolver.homeFolder(sp("w7", "garden"), agents)).toBe(garden)
})

test("an old-format entry without a label is ignored", async () => {
  await mkdir(dataDir, { recursive: true })
  await writeFile(path.join(dataDir, "spaces.json"), JSON.stringify([{ workspaceId: "w1", path: "C:/a" }]))
  expect((await openSpaceHomes(dataDir)).get(sp("w1"))).toBeNull()
})

test("the current home skips the cache, so a just deleted folder falls back to the agents' folder", async () => {
  const garden = await folder("garden")
  const homes = await openSpaceHomes(dataDir)
  await homes.set(sp("w1"), garden)
  const resolver = createHomeResolver(homes, { now: () => 0 })
  const agents = [agent("w1", "C:/work/other")]
  expect(await resolver.homeFolder(sp("w1"), agents)).toBe(garden)
  await rm(garden, { recursive: true })
  expect(await resolver.homeFolder(sp("w1"), agents)).toBe(garden)
  expect(await resolver.currentHomeFolder(sp("w1"), agents)).toBe("C:/work/other")
  expect(await resolver.currentHomeFolder(sp("w1"), [])).toBeNull()
})

const ABOUT = { topic: "Billing rewrite", links: [{ label: "Repo", url: "https://example.com/repo" }] }
const NONE = { topic: "", links: [] }

async function savedEntries(): Promise<unknown> {
  return JSON.parse(await readFile(path.join(dataDir, "spaces.json"), "utf8"))
}

test("a topic and links are kept per space, survive a rename and a reopen, and go with the space", async () => {
  const homes = await openSpaceHomes(dataDir)
  expect(homes.about(sp("w1", "garden"))).toEqual(NONE)
  await homes.set(sp("w1", "garden"), "C:/a")
  await homes.setAbout(sp("w1", "garden"), ABOUT)
  expect(homes.about(sp("w1", "garden"))).toEqual(ABOUT)
  expect(homes.get(sp("w1", "garden"))).toBe("C:/a")
  await homes.relabel(sp("w1", "garden"), "shed")
  const reopened = await openSpaceHomes(dataDir)
  expect(reopened.about(sp("w1", "shed"))).toEqual(ABOUT)
  expect(reopened.about(sp("w1", "garden"))).toEqual(NONE)
  await reopened.remove("w1")
  expect(reopened.about(sp("w1", "shed"))).toEqual(NONE)
})

test("a space with no home folder can still hold a topic; clearing it keeps only its history", async () => {
  const homes = await openSpaceHomes(dataDir)
  await homes.setAbout(sp("w2", "yard"), ABOUT)
  expect(homes.get(sp("w2", "yard"))).toBeNull()
  expect((await openSpaceHomes(dataDir)).about(sp("w2", "yard"))).toEqual(ABOUT)
  await homes.setAbout(sp("w2", "yard"), NONE)
  expect(await savedEntries()).toEqual([expect.objectContaining({ workspaceId: "w2", path: null, topicHistory: [expect.objectContaining({ text: ABOUT.topic })] })])
  await homes.setAbout(sp("w3", "empty"), NONE)
  expect(JSON.stringify(await savedEntries())).not.toContain("w3")
})

test("clearing the topic keeps the home folder; setting the home keeps the topic", async () => {
  const homes = await openSpaceHomes(dataDir)
  await homes.setAbout(sp("w1", "garden"), ABOUT)
  await homes.set(sp("w1", "garden"), "C:/a")
  expect(homes.about(sp("w1", "garden"))).toEqual(ABOUT)
  await homes.setAbout(sp("w1", "garden"), NONE)
  expect(homes.get(sp("w1", "garden"))).toBe("C:/a")
  expect(await savedEntries()).toEqual([expect.objectContaining({ workspaceId: "w1", label: "garden", path: "C:/a" })])
  expect(homes.about(sp("w1", "garden"))).toEqual(NONE)
})

test("a reused id under a new label starts with no topic, and a bad stored link list is dropped", async () => {
  const homes = await openSpaceHomes(dataDir)
  await homes.setAbout(sp("w1", "old"), ABOUT)
  expect(homes.about(sp("w1", "new"))).toEqual(NONE)
  await homes.setAbout(sp("w1", "new"), { topic: "fresh", links: [] })
  expect(homes.about(sp("w1", "old"))).toEqual(NONE)
  const stored = [{ workspaceId: "w3", label: "x", path: "C:/x", topic: "t", links: [{ label: "a", url: "javascript:alert(1)" }] }]
  await writeFile(path.join(dataDir, "spaces.json"), JSON.stringify(stored))
  const reopened = await openSpaceHomes(dataDir)
  expect(reopened.get(sp("w3", "x"))).toBe("C:/x")
  expect(reopened.about(sp("w3", "x"))).toEqual(NONE)
})

test("a space emoji is kept per space, survives a rename and a reopen, and goes with the space", async () => {
  const homes = await openSpaceHomes(dataDir)
  expect(homes.emoji(sp("w1", "garden"))).toBe("")
  await homes.set(sp("w1", "garden"), "C:/a")
  await homes.setEmoji(sp("w1", "garden"), "🌱")
  await homes.setAbout(sp("w1", "garden"), ABOUT)
  await homes.set(sp("w1", "garden"), "C:/b")
  expect(homes.emoji(sp("w1", "garden"))).toBe("🌱")
  await homes.relabel(sp("w1", "garden"), "shed")
  const reopened = await openSpaceHomes(dataDir)
  expect(reopened.emoji(sp("w1", "shed"))).toBe("🌱")
  expect(reopened.emoji(sp("w1", "garden"))).toBe("")
  await reopened.remove("w1")
  expect(reopened.emoji(sp("w1", "shed"))).toBe("")
})

test("an emoji alone keeps an entry; clearing it drops the bare entry; a bad stored one is dropped", async () => {
  const homes = await openSpaceHomes(dataDir)
  await homes.setEmoji(sp("w2", "yard"), "🚜")
  await homes.setAbout(sp("w2", "yard"), NONE)
  expect(await savedEntries()).toEqual([{ workspaceId: "w2", label: "yard", path: null, emoji: "🚜" }])
  await homes.setEmoji(sp("w2", "yard"), "")
  expect(await savedEntries()).toEqual([])
  await writeFile(path.join(dataDir, "spaces.json"), JSON.stringify([{ workspaceId: "w3", label: "x", path: "C:/x", emoji: "xx" }]))
  const reopened = await openSpaceHomes(dataDir)
  expect(reopened.get(sp("w3", "x"))).toBe("C:/x")
  expect(reopened.emoji(sp("w3", "x"))).toBe("")
})

test("a setup command is kept across a new home, a topic, a rename and a reopen; a bad stored one is dropped", async () => {
  const homes = await openSpaceHomes(dataDir)
  await homes.setSetupCommand(sp("w1", "garden"), "pnpm install")
  await homes.set(sp("w1", "garden"), "C:/a")
  await homes.setAbout(sp("w1", "garden"), ABOUT)
  await homes.setEmoji(sp("w1", "garden"), "🌱")
  await homes.relabel(sp("w1", "garden"), "shed")
  const reopened = await openSpaceHomes(dataDir)
  expect(reopened.setupCommand(sp("w1", "shed"))).toBe("pnpm install")
  await reopened.setSetupCommand(sp("w2", "yard"), "make")
  await reopened.setSetupCommand(sp("w2", "yard"), "")
  expect(JSON.stringify(await savedEntries())).not.toContain("w2")
  await writeFile(path.join(dataDir, "spaces.json"), JSON.stringify([{ workspaceId: "w3", label: "x", path: "C:/x", setup: "a\nb" }]))
  expect((await openSpaceHomes(dataDir)).setupCommand(sp("w3", "x"))).toBe("")
})

test("the resolver adds the emoji only to spaces that have one", async () => {
  const homes = await openSpaceHomes(dataDir)
  await homes.setEmoji(sp("w1", "yard"), "🚜")
  const spaces = await createHomeResolver(homes).spaces({ spaces: [sp("w1", "yard"), sp("w2", "shed")], agents: [] })
  expect(spaces.map((space) => space.emoji)).toEqual(["🚜", undefined])
  expect("emoji" in spaces[1]).toBe(false)
})

test("the resolver marks only spaces whose auto handover is off", async () => {
  const homes = await openSpaceHomes(dataDir)
  await homes.setAutoHandover(sp("w1", "yard"), false)
  const spaces = await createHomeResolver(homes).spaces({ spaces: [sp("w1", "yard"), sp("w2", "shed")], agents: [] })
  expect(spaces.map((space) => space.autoHandoverOff)).toEqual([true, undefined])
  expect("autoHandoverOff" in spaces[1]).toBe(false)
})

test("the resolver marks a space whose home is in the managed folder", async () => {
  const managedRoot = path.join(root, "Got6")
  const shop = path.join(managedRoot, "acme", "shop")
  await mkdir(shop, { recursive: true })
  const homes = await openSpaceHomes(dataDir)
  await homes.set(sp("w1"), shop)
  const describe = async (folderPath: string) => ({ path: folderPath, repo: "shop", branch: null, isRepo: true })
  const snapshot = { spaces: [sp("w1"), sp("w2", "shed")], agents: [agent("w2", "C:/work/shed")] }
  const spaces = await createHomeResolver(homes, { describe, managedRoot }).spaces(snapshot)
  expect(spaces.map((space) => space.managed)).toEqual([true, undefined])
  const plain = await createHomeResolver(homes, { describe }).spaces(snapshot)
  expect(plain.map((space) => space.managed)).toEqual([undefined, undefined])
})

test("a permission mode is auto until set, kept across a new home, a topic and a rename; auto and bad ones are not stored", async () => {
  const homes = await openSpaceHomes(dataDir)
  expect(homes.permissionMode(sp("w1", "garden"))).toBe("auto")
  await homes.setPermissionMode(sp("w1", "garden"), "ask")
  await homes.set(sp("w1", "garden"), "C:/a")
  await homes.setAbout(sp("w1", "garden"), ABOUT)
  await homes.setSetupCommand(sp("w1", "garden"), "make")
  await homes.relabel(sp("w1", "garden"), "shed")
  const reopened = await openSpaceHomes(dataDir)
  expect(reopened.permissionMode(sp("w1", "shed"))).toBe("ask")
  await reopened.setPermissionMode(sp("w2", "yard"), "edits")
  await reopened.setPermissionMode(sp("w2", "yard"), "auto")
  expect(JSON.stringify(await savedEntries())).not.toContain("w2")
  await writeFile(path.join(dataDir, "spaces.json"), JSON.stringify([{ workspaceId: "w3", label: "x", path: "C:/x", mode: "bypassPermissions" }]))
  expect((await openSpaceHomes(dataDir)).permissionMode(sp("w3", "x"))).toBe("auto")
})

test("start in main checkout is off until set, kept across a new home and a rename; off and bad values are not stored", async () => {
  const homes = await openSpaceHomes(dataDir)
  expect(homes.startInMain(sp("w1", "garden"))).toBe(false)
  await homes.setStartInMain(sp("w1", "garden"), true)
  await homes.set(sp("w1", "garden"), "C:/a")
  await homes.relabel(sp("w1", "garden"), "shed")
  const reopened = await openSpaceHomes(dataDir)
  expect(reopened.startInMain(sp("w1", "shed"))).toBe(true)
  await reopened.setStartInMain(sp("w2", "yard"), true)
  await reopened.setStartInMain(sp("w2", "yard"), false)
  expect(JSON.stringify(await savedEntries())).not.toContain("w2")
  await writeFile(path.join(dataDir, "spaces.json"), JSON.stringify([{ workspaceId: "w3", label: "x", path: "C:/x", main: "yes" }]))
  expect((await openSpaceHomes(dataDir)).startInMain(sp("w3", "x"))).toBe(false)
})

test("let the lead message agents here is on until set, kept across a new home and a rename; bad values are not stored", async () => {
  const homes = await openSpaceHomes(dataDir)
  expect(homes.leadMessages(sp("w1", "garden"))).toBe(true)
  await homes.setLeadMessages(sp("w1", "garden"), true)
  await homes.set(sp("w1", "garden"), "C:/a")
  await homes.relabel(sp("w1", "garden"), "shed")
  const reopened = await openSpaceHomes(dataDir)
  expect(reopened.leadMessages(sp("w1", "shed"))).toBe(true)
  await reopened.setLeadMessages(sp("w2", "yard"), true)
  await reopened.setLeadMessages(sp("w2", "yard"), false)
  expect(await savedEntries()).toContainEqual({ workspaceId: "w2", label: "yard", path: null, lead: false })
  await writeFile(path.join(dataDir, "spaces.json"), JSON.stringify([{ workspaceId: "w3", label: "x", path: "C:/x", lead: "yes" }]))
  expect((await openSpaceHomes(dataDir)).leadMessages(sp("w3", "x"))).toBe(true)
})

test("a space Got6 creates has the lead switch on; an existing unset one is on too; off on a new one stays off after a restart", async () => {
  await openSpaceHomes(dataDir)
  await writeFile(path.join(dataDir, "spaces.json"), JSON.stringify([{ workspaceId: "w1", label: "old", path: "C:/old" }]))
  const homes = await openSpaceHomes(dataDir)
  await homes.set(sp("w2", "new"), "C:/new", true)
  await homes.set(sp("w1", "old"), "C:/elsewhere")
  expect(homes.leadMessages(sp("w2", "new"))).toBe(true)
  expect(homes.leadMessages(sp("w1", "old"))).toBe(true)
  await homes.setLeadMessages(sp("w2", "new"), false)
  await homes.set(sp("w2", "new"), "C:/moved")
  const reopened = await openSpaceHomes(dataDir)
  expect(reopened.leadMessages(sp("w2", "new"))).toBe(false)
  expect(reopened.leadMessages(sp("w1", "old"))).toBe(true)
})

test("extra repos are kept across a new home and a rename; an empty list or a bad saved one is not stored", async () => {
  const homes = await openSpaceHomes(dataDir)
  expect(homes.extraRepos(sp("w1", "garden"))).toEqual([])
  await homes.setExtraRepos(sp("w1", "garden"), ["C:/api", "C:/web"])
  await homes.set(sp("w1", "garden"), "C:/a")
  await homes.relabel(sp("w1", "garden"), "shed")
  const reopened = await openSpaceHomes(dataDir)
  expect(reopened.extraRepos(sp("w1", "shed"))).toEqual(["C:/api", "C:/web"])
  await reopened.setExtraRepos(sp("w2", "yard"), ["C:/x"])
  await reopened.setExtraRepos(sp("w2", "yard"), [])
  expect(JSON.stringify(await savedEntries())).not.toContain("w2")
  await writeFile(path.join(dataDir, "spaces.json"), JSON.stringify([{ workspaceId: "w3", label: "x", path: "C:/x", repos: ["relative/path"] }]))
  expect((await openSpaceHomes(dataDir)).extraRepos(sp("w3", "x"))).toEqual([])
})

test("every space goes to Auto once, with a note in each changed one; a mode set later is kept", async () => {
  const homes = await openSpaceHomes(dataDir)
  await homes.setPermissionMode(sp("w1", "garden"), "ask")
  await homes.setPermissionMode(sp("w2", "shed"), "edits")
  await homes.set(sp("w3", "yard"), "C:/y")
  const notes: { workspaceId: string; text: string }[] = []
  const store = { addNote: async (note: { workspaceId: string; text: string }) => notes.push(note) }
  await modesToAuto(homes, store)
  expect(homes.permissionMode(sp("w1", "garden"))).toBe("auto")
  expect(homes.permissionMode(sp("w2", "shed"))).toBe("auto")
  expect(notes).toEqual([expect.objectContaining({ workspaceId: "w1", text: MODES_AUTO_NOTE }), expect.objectContaining({ workspaceId: "w2", text: MODES_AUTO_NOTE })])
  await homes.setPermissionMode(sp("w1", "garden"), "ask")
  const reopened = await openSpaceHomes(dataDir)
  await modesToAuto(reopened, store)
  expect(reopened.permissionMode(sp("w1", "garden"))).toBe("ask")
  expect(reopened.get(sp("w3", "yard"))).toBe("C:/y")
  expect(notes).toHaveLength(2)
  // Still a plain list.
  expect(Array.isArray(await savedEntries())).toBe(true)
})

test("Got6's commit links leave Links once; the owner's own commit link and both markers stay", async () => {
  const homes = await openSpaceHomes(dataDir)
  const space = sp("w1", "garden")
  const commit = "https://github.com/acme/widgets/commit/abcdef1"
  const pr = "https://github.com/acme/widgets/pull/1"
  const by = { paneId: "p1", agentName: "Ada", messageId: "m1", at: "2026-12-01T10:00:00.000Z" }
  await homes.setAbout(space, { topic: "", links: [{ label: "Mine", url: "https://github.com/acme/widgets/commit/1234567" }] })
  await homes.editAutoLinks(space, () => ({ auto: { shown: [{ label: "PR", url: pr, auto: by }, { label: "C", url: commit, auto: by }], more: [{ label: "C2", url: `${commit}0`, auto: by }], removed: [] } }))
  await modesToAuto(homes, { addNote: async () => undefined })
  expect(await homes.dropAutoCommits()).toBe(2)
  expect(homes.autoLinks(space)).toEqual({ shown: [{ label: "PR", url: pr, auto: by }], more: [], removed: [] })
  expect(homes.about(space).links.map((link) => link.label)).toEqual(["Mine"])
  // Runs once: a commit link added by hand later (as an auto link here) stays.
  await homes.editAutoLinks(space, (current) => ({ auto: { ...current.auto, shown: [...current.auto.shown, { label: "C", url: commit, auto: by }] } }))
  const reopened = await openSpaceHomes(dataDir)
  expect(await reopened.dropAutoCommits()).toBe(0)
  expect(reopened.autoLinks(space).shown).toHaveLength(2)
  const saved = JSON.stringify(await savedEntries())
  expect(saved).toContain('"modesAuto":true')
  expect(saved).toContain('"commitsDropped":true')
})

test("two stray auto PRs leave Links once; owner links and other auto links stay", async () => {
  const homes = await openSpaceHomes(dataDir)
  const space = sp("w1", "garden")
  const at = "2026-12-01T10:00:00.000Z"
  const stray = { paneId: "p1", agentName: "Ada", messageId: "87754a2c-2cf4-4beb-a74e-8223949000d5", at }
  const other = { ...stray, messageId: "m2" }
  const url = (n: number) => `https://github.com/acme/web/pull/${n}`
  const state = { shown: [{ label: "A", url: url(189), auto: stray }, { label: "B", url: url(7), auto: stray }, { label: "C", url: url(189), auto: other }], more: [{ label: "D", url: url(14270), auto: stray }], removed: ["k"] }
  await homes.setAbout(space, { topic: "", links: [{ label: "Mine", url: url(189) }] })
  await homes.editAutoLinks(space, () => ({ auto: state }))
  expect(await homes.dropStrayPrs()).toBe(2)
  expect(homes.autoLinks(space)).toEqual({ shown: [state.shown[1], state.shown[2]], more: [], removed: ["k"] })
  expect(homes.about(space).links.map((link) => link.label)).toEqual(["Mine"])
  await homes.editAutoLinks(space, (current) => ({ auto: { ...current.auto, shown: [...current.auto.shown, state.shown[0]] } }))
  const reopened = await openSpaceHomes(dataDir)
  expect(await reopened.dropStrayPrs()).toBe(0)
  expect(reopened.autoLinks(space).shown).toHaveLength(3)
  expect(JSON.stringify(await savedEntries())).toContain('"strayPrsDropped":true')
})

test("a space spending override is stored, shown in the snapshot, and cleared with null", async () => {
  const homes = await openSpaceHomes(dataDir)
  expect(homes.spendLimit(sp("w1", "yard"))).toBeNull()
  await homes.setSpendLimit(sp("w1", "yard"), 750_000)
  expect((await openSpaceHomes(dataDir)).spendLimit(sp("w1", "yard"))).toBe(750_000)
  const spaces = await createHomeResolver(homes).spaces({ spaces: [sp("w1", "yard"), sp("w2", "shed")], agents: [] })
  expect(spaces.map((space) => space.spendLimit)).toEqual([750_000, undefined])
  await homes.setSpendLimit(sp("w1", "yard"), null)
  expect(homes.spendLimit(sp("w1", "yard"))).toBeNull()
})

test("space spend caps are off by default, stored, kept across a reopen and cleared when both are null", async () => {
  const homes = await openSpaceHomes(dataDir)
  expect(homes.spendCap(sp("w1", "yard"))).toEqual({ agent: null, space: null })
  await homes.setSpendCap(sp("w1", "yard"), { agent: 200_000, space: null })
  expect((await openSpaceHomes(dataDir)).spendCap(sp("w1", "yard"))).toEqual({ agent: 200_000, space: null })
  await homes.setSpendCap(sp("w1", "yard"), { agent: null, space: null })
  expect(homes.spendCap(sp("w1", "yard"))).toEqual({ agent: null, space: null })
})

test("workflow: off by default, an owner's choice round-trips and survives a re-set of the folder", async () => {
  const home = await folder("plain")
  const homes = await openSpaceHomes(dataDir)
  await homes.set(sp("w1"), home)
  expect(homes.workflow(sp("w1"))).toBe("off")
  expect(homes.workflowSource(sp("w1"))).toBe("default")
  await homes.setWorkflow(sp("w1"), "owner")
  await homes.set(sp("w1"), home)
  const reopened = await openSpaceHomes(dataDir)
  expect(reopened.workflow(sp("w1"))).toBe("owner")
  expect(reopened.workflowSource(sp("w1"))).toBe("set")
  await reopened.setWorkflow(sp("w1"), "off")
  expect((await openSpaceHomes(dataDir)).workflow(sp("w1"))).toBe("off")
  // A hand-edited value that is not known is dropped.
  await writeFile(path.join(dataDir, "spaces.json"), JSON.stringify([{ workspaceId: "w2", label: "w2", path: home, workflow: "yes" }]))
  expect((await openSpaceHomes(dataDir)).workflowSource(sp("w2"))).toBe("default")
})

test("workflow: detected only when Got6 makes the space, from .superpowers/sdd or design/reports", async () => {
  const a = await folder("a")
  const b = await folder("b")
  const c = await folder("c")
  await folder("a/.superpowers/sdd")
  await folder("b/.superpowers/design/reports")
  await folder("c/.superpowers/other")
  const homes = await openSpaceHomes(dataDir)
  await homes.set(sp("w1"), a, true)
  await homes.set(sp("w2"), b, true)
  await homes.set(sp("w3"), c, true)
  // Not made by Got6: the folder is not looked at.
  await homes.set(sp("w4"), a)
  expect(["w1", "w2", "w3", "w4"].map((id) => homes.workflow(sp(id)))).toEqual(["owner", "owner", "off", "off"])
  expect(homes.workflowSource(sp("w1"))).toBe("detected")
  // The owner's choice wins over a later look.
  await homes.setWorkflow(sp("w1"), "off")
  await homes.set(sp("w1"), a, true)
  expect(homes.workflow(sp("w1"))).toBe("off")
})

test("workflow seed: once, only spaces with a .superpowers folder (home, repo or agent folder) go to owner", async () => {
  const marked = await folder("marked")
  const plain = await folder("plain")
  const repo = await folder("repo")
  const agentDir = await folder("agent")
  for (const name of ["marked", "repo", "agent"]) await folder(`${name}/.superpowers`)
  const homes = await openSpaceHomes(dataDir)
  await homes.set(sp("w1"), marked)
  await homes.set(sp("w2"), plain)
  await homes.set(sp("w3"), plain)
  await homes.set(sp("w4"), marked)
  await homes.setWorkflow(sp("w4"), "off")
  const more = (space: { id: string }): string[] => (space.id === "w3" ? [repo] : space.id === "w5" ? [agentDir] : [])
  const changed = await homes.seedWorkflow(hasWorkflowFolder, more, [sp("w5"), sp("w6")])
  expect(changed.map((space) => space.id).sort()).toEqual(["w1", "w3", "w5"])
  expect(["w1", "w2", "w3", "w4", "w5", "w6"].map((id) => homes.workflow(sp(id)))).toEqual(["owner", "off", "owner", "off", "owner", "off"])
  // Marked: a later start changes nothing, even for a new .superpowers folder.
  await folder("plain/.superpowers")
  const reopened = await openSpaceHomes(dataDir)
  expect(await reopened.seedWorkflow(hasWorkflowFolder, more)).toEqual([])
  expect(reopened.workflow(sp("w2"))).toBe("off")
  expect(reopened.workflow(sp("w1"))).toBe("owner")
  expect(reopened.workflowSource(sp("w1"))).toBe("detected")
})

test("a space gets github from its folder's origin only when that is a GitHub remote", async () => {
  const gh = await folder("gh")
  const other = await folder("other")
  const plain = await folder("plain")
  for (const [dir, url] of [[gh, "git@github.com:Acme/Thing.git"], [other, "https://gitlab.com/acme/thing.git"]] as const) {
    await mkdir(path.join(dir, ".git"), { recursive: true })
    await writeFile(path.join(dir, ".git", "config"), `[remote "origin"]\n\turl = ${url}\n`)
  }
  const homes = await openSpaceHomes(dataDir)
  await homes.set(sp("w1"), gh)
  await homes.set(sp("w2"), other)
  await homes.set(sp("w3"), plain)
  const resolver = createHomeResolver(homes, { describe: async (folderPath) => ({ path: folderPath, repo: path.basename(folderPath), branch: "main", isRepo: folderPath !== plain }) })
  const spaces = await resolver.spaces({ spaces: [sp("w1"), sp("w2"), sp("w3")], agents: [] })
  expect(spaces.map((space) => space.github)).toEqual(["Acme/Thing", undefined, undefined])
  expect("github" in spaces[1]).toBe(false)
})

test("the owner's Finished or Keep is kept over a restart, reaches the page and can be taken off", async () => {
  const homes = await openSpaceHomes(dataDir)
  const finish = { said: "finished" as const, seen: ["https://github.com/acme/widgets/pull/1"] }
  await homes.setFinish(sp("w1", "yard"), finish)
  const again = await openSpaceHomes(dataDir)
  expect(again.finish(sp("w1", "yard"))).toEqual(finish)
  await again.setFinish(sp("w1", "yard"), null)
  expect((await openSpaceHomes(dataDir)).finish(sp("w1", "yard"))).toBeNull()
})
