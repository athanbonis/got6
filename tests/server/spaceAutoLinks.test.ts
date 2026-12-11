import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { openSpaceHomes, type SpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { addedNote, createSpaceAutoLinks, type SpaceAutoLinksDeps } from "../../src/server/spaces/spaceAutoLinks.js"
import type { Message } from "../../src/shared/types.js"

const SPACE = { id: "w1", label: "garden" }
const DESK = { id: "desk", label: "Lead desk" }
const PR = "https://github.com/acme/widgets/pull/83"

let dir: string
let homes: SpaceHomes
let notes: string[]
let prAdded: string[]
let shown: string[]

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-space-autolinks-"))
  homes = await openSpaceHomes(dir)
  notes = []
  prAdded = []
  shown = []
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

function hook() {
  return createSpaceAutoLinks(hookDeps())
}

function hookDeps(): SpaceAutoLinksDeps {
  return {
    spaceHomes: homes,
    spaceOf: (id) => [SPACE, DESK].find((space) => space.id === id),
    isLeadDesk: (id) => id === DESK.id,
    shownPrs: () => shown,
    addNote: async (source, text) => {
      notes.push(`${source.paneId}: ${text}`)
    },
    prAdded: (space) => prAdded.push(space.id),
  }
}

function reply(text: string, extra: Partial<Extract<Message, { kind: "reply" }>> = {}): Message {
  return { id: "m1", workspaceId: "w1", paneId: "p1", agentName: "Ada", agentType: "claude", at: "2026-12-01T10:00:00.000Z", kind: "reply", text, transcriptPath: "", ...extra }
}

test("a reply that made a PR adds it to Links with a quiet note", async () => {
  await hook().replyStored(reply(`Opened ${PR}`))
  expect(homes.autoLinks(SPACE).shown).toEqual([{ label: "PR #83 · widgets", url: PR, auto: { paneId: "p1", agentName: "Ada", messageId: "m1", at: "2026-12-01T10:00:00.000Z" } }])
  expect(notes).toEqual(["p1: Added PR #83 · widgets to Links"])
  expect(prAdded).toEqual(["w1"])
})

test("the same link again adds nothing and says nothing", async () => {
  await hook().replyStored(reply(`Opened ${PR}`))
  await hook().replyStored(reply(`Updated ${PR}`, { id: "m2" }))
  expect(homes.autoLinks(SPACE).shown).toHaveLength(1)
  expect(notes).toHaveLength(1)
})

test("interim replies, prompts, the lead desk and unknown spaces add nothing", async () => {
  await hook().replyStored(reply(`Opened ${PR}`, { interim: true }))
  await hook().replyStored({ id: "q1", workspaceId: "w1", paneId: "p1", agentName: "Ada", agentType: "claude", at: "2026-12-01T10:00:00.000Z", kind: "prompt", text: `Opened ${PR}`, queued: false })
  await hook().replyStored(reply(`Opened ${PR}`, { workspaceId: "desk" }))
  await hook().replyStored(reply(`Opened ${PR}`, { workspaceId: "w9" }))
  expect(homes.autoLinks(SPACE).shown).toEqual([])
  expect(notes).toEqual([])
})

test("a quoted or referenced link adds nothing", async () => {
  await hook().replyStored(reply(`> Opened ${PR}\nI read it, see ${PR}`))
  expect(homes.autoLinks(SPACE).shown).toEqual([])
})

test("the agent's own PR chip counts without a verb", async () => {
  shown = [PR]
  await hook().replyStored(reply(`Ready for review: ${PR}`))
  expect(homes.autoLinks(SPACE).shown).toHaveLength(1)
})

test("a link the owner removed never comes back", async () => {
  await homes.setAbout(SPACE, { topic: "", links: [] })
  await hook().replyStored(reply(`Opened ${PR}`))
  await homes.setAbout(SPACE, { topic: "", links: [] }, { seen: ["pr:github.com/acme/widgets#83"], kept: [] })
  await hook().replyStored(reply(`Pushed to ${PR}`, { id: "m2" }))
  expect(homes.autoLinks(SPACE).shown).toEqual([])
})

test("a failing store loses only the link", async () => {
  const broken = createSpaceAutoLinks({
    spaceHomes: { editAutoLinks: () => Promise.reject(new Error("disk")) },
    spaceOf: () => SPACE,
    isLeadDesk: () => false,
    shownPrs: () => [],
    addNote: async (_source, text) => {
      notes.push(text)
    },
  })
  await expect(broken.replyStored(reply(`Opened ${PR}`))).resolves.toBeUndefined()
  expect(notes).toEqual([])
})

test("the note lists what was added", () => {
  const link = (label: string) => ({ label, url: PR, auto: { paneId: "p", agentName: "a", messageId: "m", at: "x" } })
  expect(addedNote([])).toBeNull()
  expect(addedNote([link("A"), link("B")])).toBe("Added A and B to Links")
  expect(addedNote([link("A"), link("B"), link("C")])).toBe("Added A, B and C to Links")
})

test("with the space's repos known, PR links of other repos are not added", async () => {
  const other = "https://github.com/jane-doe-acme/other/pull/7"
  const link = createSpaceAutoLinks({ ...hookDeps(), reposOf: async () => ["acme/widgets"] })
  await link.replyStored(reply(`Opened ${other}`))
  expect(homes.autoLinks(SPACE).shown).toEqual([])
  expect(notes).toEqual([])
  await link.replyStored(reply(`Opened ${other} and ${PR}`, { id: "m2" }))
  expect(homes.autoLinks(SPACE).shown.map((item) => item.url)).toEqual([PR])
})

test("repos unknown: every PR is added as before", async () => {
  const other = "https://github.com/jane-doe-acme/other/pull/7"
  await createSpaceAutoLinks({ ...hookDeps(), reposOf: async () => null }).replyStored(reply(`Opened ${other}`))
  expect(homes.autoLinks(SPACE).shown).toHaveLength(1)
})
