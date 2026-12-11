import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { createHomeResolver, openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"

let dataDir: string
let clock: number

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "got6-autolinks-"))
  clock = Date.parse("2026-12-01T10:00:00.000Z")
})
afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})

const open = () => openSpaceHomes(dataDir, () => clock)
const iso = (ms: number): string => new Date(ms).toISOString()
const sp = (id: string, label = id) => ({ id, label })
const ABOUT = { topic: "Grow tomatoes", links: [{ label: "Plan", url: "https://example.com/plan" }] }
const SOURCE = { paneId: "p1", agentName: "Ada", messageId: "m1", at: "2026-12-01T10:00:00.000Z" }
const autoPr = (n: number) => ({ label: `PR #${n} · widgets`, url: `https://github.com/acme/widgets/pull/${n}`, auto: SOURCE })
const prKey = (n: number): string => `pr:github.com/acme/widgets#${n}`

test("auto links survive a reopen and a new home", async () => {
  const homes = await open()
  await homes.setAbout(sp("w1", "garden"), ABOUT)
  await homes.editAutoLinks(sp("w1", "garden"), (current) => ({ auto: { ...current.auto, shown: [autoPr(1)] } }))
  const reopened = await open()
  expect(reopened.about(sp("w1", "garden"))).toEqual(ABOUT)
  expect(reopened.autoLinks(sp("w1", "garden")).shown).toEqual([autoPr(1)])
  await reopened.set(sp("w1", "garden"), "C:/a")
  expect(reopened.autoLinks(sp("w1", "garden")).shown).toEqual([autoPr(1)])
})

test("an auto edit sees the stored links and topic", async () => {
  const homes = await open()
  await homes.setAbout(sp("w1"), ABOUT)
  let seen: unknown = null
  await homes.editAutoLinks(sp("w1"), (current) => {
    seen = current
    return null
  })
  expect(seen).toMatchObject({ links: ABOUT.links, topic: ABOUT.topic })
})

test("an auto edit that changes nothing writes nothing", async () => {
  const homes = await open()
  await homes.editAutoLinks(sp("w1"), () => null)
  await homes.editAutoLinks(sp("w1"), (current) => ({ auto: current.auto }))
  await homes.editAutoLinks(sp("w1"), () => ({ topic: "" }))
  expect(await readdir(dataDir)).not.toContain("spaces.json")
})

test("status text overwrites the owner's topic and keeps it in history", async () => {
  const homes = await open()
  await homes.setAbout(sp("w1"), ABOUT)
  const ownerAt = clock
  clock += 1000
  await homes.editAutoLinks(sp("w1"), () => ({ topic: "PR #1 · widgets: open, approved" }))
  expect(homes.about(sp("w1"))).toEqual({ ...ABOUT, topic: "PR #1 · widgets: open, approved" })
  expect(homes.topicInfo(sp("w1"))).toEqual({ by: "auto", at: iso(clock), history: [{ text: ABOUT.topic, by: "owner", at: iso(ownerAt) }] })
  expect((await open()).topicInfo(sp("w1")).history).toHaveLength(1)
})

test("the same status text is not written twice, so a restored topic stays until the status changes", async () => {
  const homes = await open()
  await homes.setAbout(sp("w1"), ABOUT)
  await homes.editAutoLinks(sp("w1"), () => ({ topic: "PR #1: open" }))
  expect(await homes.restoreTopic(sp("w1"), 0)).toBe(true)
  expect(homes.about(sp("w1")).topic).toBe(ABOUT.topic)
  expect(homes.topicInfo(sp("w1"))).toMatchObject({ by: "owner", history: [{ text: "PR #1: open", by: "auto" }] })
  await homes.editAutoLinks(sp("w1"), () => ({ topic: "PR #1: open" }))
  expect(homes.about(sp("w1")).topic).toBe(ABOUT.topic)
  await homes.editAutoLinks(sp("w1"), () => ({ topic: "PR #1: merged" }))
  expect(homes.about(sp("w1")).topic).toBe("PR #1: merged")
  expect(homes.topicInfo(sp("w1")).history.map((version) => version.text)).toEqual([ABOUT.topic, "PR #1: open"])
})

test("an owner edit keeps the topic it replaces, auto or not", async () => {
  const homes = await open()
  await homes.setAbout(sp("w1"), { topic: "one", links: [] })
  await homes.setAbout(sp("w1"), { topic: "two", links: [] })
  await homes.editAutoLinks(sp("w1"), () => ({ topic: "PR #1: open" }))
  await homes.setAbout(sp("w1"), { topic: "three", links: [] })
  expect(homes.topicInfo(sp("w1")).history.map((version) => [version.text, version.by])).toEqual([
    ["PR #1: open", "auto"],
    ["two", "owner"],
    ["one", "owner"],
  ])
  expect(homes.topicInfo(sp("w1")).by).toBe("owner")
})

test("history keeps the last 10 versions", async () => {
  const homes = await open()
  for (let n = 0; n < 15; n++) await homes.setAbout(sp("w1"), { topic: `v${n}`, links: [] })
  const history = homes.topicInfo(sp("w1")).history
  expect(history).toHaveLength(10)
  expect(history[0]?.text).toBe("v13")
})

test("restoring a version that is not there changes nothing", async () => {
  const homes = await open()
  await homes.setAbout(sp("w1"), ABOUT)
  expect(await homes.restoreTopic(sp("w1"), 0)).toBe(false)
  expect(homes.about(sp("w1"))).toEqual(ABOUT)
})

test("a new agent's first prompt gets the owner's topic, never the status text", async () => {
  const homes = await open()
  await homes.setAbout(sp("w1"), ABOUT)
  await homes.editAutoLinks(sp("w1"), () => ({ topic: "PR #1: open" }))
  expect(homes.promptAbout(sp("w1"))).toEqual(ABOUT)
  await homes.editAutoLinks(sp("w2"), () => ({ topic: "PR #2: open" }))
  expect(homes.promptAbout(sp("w2")).topic).toBe("")
})

test("the owner's save removes only auto links it saw and dropped, and tombstones them", async () => {
  const homes = await open()
  await homes.editAutoLinks(sp("w1"), (current) => ({ auto: { ...current.auto, shown: [autoPr(1), autoPr(2)] } }))
  await homes.setAbout(sp("w1"), { topic: "t", links: [] }, { seen: [prKey(1)], kept: [] })
  expect(homes.autoLinks(sp("w1"))).toEqual({ shown: [autoPr(2)], more: [], removed: [prKey(1)] })
  await homes.setAbout(sp("w1"), { topic: "t2", links: [] })
  expect(homes.autoLinks(sp("w1")).shown).toEqual([autoPr(2)])
})

test("stored auto links and history that fail the checks are dropped on load", async () => {
  const history = [{ text: "old", by: "owner", at: SOURCE.at }, { text: "bad", by: "someone", at: SOURCE.at }]
  const stored = [{ workspaceId: "w1", label: "w1", path: null, autoLinks: [autoPr(1), { ...autoPr(2), url: "javascript:alert(1)" }], topicHistory: history }]
  await writeFile(path.join(dataDir, "spaces.json"), JSON.stringify(stored))
  const homes = await open()
  expect(homes.autoLinks(sp("w1")).shown).toEqual([autoPr(1)])
  expect(homes.topicInfo(sp("w1")).history).toEqual([history[0]])
})

test("spaces show auto links with who added them, when the topic was auto-written, and its history", async () => {
  const homes = await open()
  await homes.setAbout(sp("w1"), ABOUT)
  await homes.editAutoLinks(sp("w1"), (current) => ({ auto: { ...current.auto, shown: [autoPr(1)], more: [autoPr(2)] }, topic: "ok" }))
  const [space] = await createHomeResolver(homes).spaces({ spaces: [sp("w1")], agents: [] })
  expect(space.autoLinks).toEqual([{ id: prKey(1), label: "PR #1 · widgets", url: autoPr(1).url, by: "Ada", paneId: "p1", messageId: "m1", at: SOURCE.at }])
  expect(space.moreLinks?.map((link) => link.id)).toEqual([prKey(2)])
  expect(space.topic).toBe("ok")
  expect(space.topicAutoAt).toBe(iso(clock))
  expect(space.topicHistory?.map((version) => version.text)).toEqual([ABOUT.topic])
})
