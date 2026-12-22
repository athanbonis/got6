import { readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { createMemoryAgentSettings, MAX_AGENT_SETTINGS, openAgentSettings } from "../../src/server/engine/agentSettings.js"
import { tempDir } from "./tempDir.js"

let dir: string
const ALPHA = { paneId: "w1:p1", name: "alpha" }

beforeEach(async () => {
  dir = await tempDir("got6-settings-")
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

test("delegate is off by default and survives a reopen", async () => {
  const settings = await openAgentSettings(dir)
  expect(settings.delegate(ALPHA)).toBe(false)
  await settings.setDelegate(ALPHA, true)
  expect(settings.delegate(ALPHA)).toBe(true)
  const reopened = await openAgentSettings(dir)
  expect(reopened.delegate(ALPHA)).toBe(true)
  expect(JSON.parse(await readFile(path.join(dir, "agents.json"), "utf8"))).toEqual([{ paneId: "w1:p1", name: "alpha", delegate: true }])
})

test("a reused pane id under another name does not inherit the setting", async () => {
  const settings = await openAgentSettings(dir)
  await settings.setDelegate(ALPHA, true)
  expect(settings.delegate({ paneId: "w1:p1", name: "beta" })).toBe(false)
  expect(settings.delegate({ paneId: "w1:p2", name: "alpha" })).toBe(false)
  expect(settings.delegate({ paneId: "w1:p1", name: "ALPHA" })).toBe(true)
})

test("turning it off removes the entry", async () => {
  const settings = await openAgentSettings(dir)
  await settings.setDelegate(ALPHA, true)
  await settings.setDelegate(ALPHA, false)
  expect(settings.delegate(ALPHA)).toBe(false)
  expect(JSON.parse(await readFile(path.join(dir, "agents.json"), "utf8"))).toEqual([])
})

test("a rename keeps the setting", async () => {
  const settings = await openAgentSettings(dir)
  await settings.setDelegate(ALPHA, true)
  await settings.renamed({ paneId: "w1:p1", name: "fixer" }, "alpha")
  expect(settings.delegate({ paneId: "w1:p1", name: "fixer" })).toBe(true)
  expect(settings.delegate(ALPHA)).toBe(false)
})

test("a corrupt or odd file reads as empty", async () => {
  for (const raw of ["{not json", "{}", "null", '[{"paneId":1}]', '"x"']) {
    await writeFile(path.join(dir, "agents.json"), raw)
    const settings = await openAgentSettings(dir)
    expect(settings.delegate(ALPHA)).toBe(false)
  }
  await writeFile(path.join(dir, "agents.json"), JSON.stringify([{ paneId: "w1:p1", name: "alpha", delegate: "yes" }, { paneId: "w1:p2", name: "beta", delegate: true }]))
  const settings = await openAgentSettings(dir)
  expect(settings.delegate(ALPHA)).toBe(false)
  expect(settings.delegate({ paneId: "w1:p2", name: "beta" })).toBe(true)
})

test("the list is bounded, dropping the oldest", async () => {
  const settings = createMemoryAgentSettings()
  for (let i = 0; i <= MAX_AGENT_SETTINGS; i++) await settings.setDelegate({ paneId: `w1:p${i}`, name: `a${i}` }, true)
  expect(settings.delegate({ paneId: "w1:p0", name: "a0" })).toBe(false)
  expect(settings.delegate({ paneId: "w1:p1", name: "a1" })).toBe(true)
  expect(settings.delegate({ paneId: `w1:p${MAX_AGENT_SETTINGS}`, name: `a${MAX_AGENT_SETTINGS}` })).toBe(true)
})

test("a failed write keeps the previous value", async () => {
  const settings = createMemoryAgentSettings(async () => {
    throw new Error("disk full")
  })
  await expect(settings.setDelegate(ALPHA, true)).rejects.toThrow("disk full")
  expect(settings.delegate(ALPHA)).toBe(false)
})

test("a start replaces the pane's entry: the start choices are kept", async () => {
  const settings = await openAgentSettings(dir)
  await settings.setDelegate(ALPHA, true)
  await settings.started(ALPHA, "sonnet", false)
  expect(settings.delegate(ALPHA)).toBe(false)
  expect(settings.model(ALPHA)).toBe("sonnet")
  await settings.setDelegate(ALPHA, true)
  await settings.setDelegate(ALPHA, false)
  const reopened = await openAgentSettings(dir)
  expect(reopened.model(ALPHA)).toBe("sonnet")
  expect(reopened.model({ paneId: "w1:p1", name: "beta" })).toBeNull()
  await reopened.renamed({ paneId: "w1:p1", name: "fixer" }, "alpha")
  expect(reopened.model({ paneId: "w1:p1", name: "fixer" })).toBe("sonnet")
  await reopened.started({ paneId: "w1:p1", name: "fixer" }, null, false)
  expect(reopened.model({ paneId: "w1:p1", name: "fixer" })).toBeNull()
  expect(JSON.parse(await readFile(path.join(dir, "agents.json"), "utf8"))).toEqual([])
})

test("a start can turn delegate on, and it survives a reopen", async () => {
  const settings = await openAgentSettings(dir)
  await settings.started(ALPHA, null, true)
  expect(settings.delegate(ALPHA)).toBe(true)
  expect((await openAgentSettings(dir)).delegate(ALPHA)).toBe(true)
})

test("an agent with no stored setting stays off", async () => {
  const settings = await openAgentSettings(dir)
  expect(settings.delegate(ALPHA)).toBe(false)
})

test("forget clears the given panes only", async () => {
  const settings = createMemoryAgentSettings()
  await settings.setDelegate(ALPHA, true)
  await settings.started({ paneId: "w1:p2", name: "beta" }, "opus", false)
  await settings.setDelegate({ paneId: "w1:p3", name: "gamma" }, true)
  await settings.forget(["w1:p1", "w1:p2"])
  expect(settings.delegate(ALPHA)).toBe(false)
  expect(settings.model({ paneId: "w1:p2", name: "beta" })).toBeNull()
  expect(settings.delegate({ paneId: "w1:p3", name: "gamma" })).toBe(true)
})

test("an avatar choice survives a reopen and a rename, and null puts the default back", async () => {
  const settings = await openAgentSettings(dir)
  expect(settings.avatar(ALPHA)).toBeNull()
  await settings.setAvatar(ALPHA, "owl")
  expect((await openAgentSettings(dir)).avatar(ALPHA)).toBe("owl")
  await settings.renamed({ paneId: "w1:p1", name: "fixer" }, "alpha")
  expect(settings.avatar({ paneId: "w1:p1", name: "fixer" })).toBe("owl")
  await settings.setAvatar({ paneId: "w1:p1", name: "fixer" }, "initials")
  expect(settings.avatar({ paneId: "w1:p1", name: "fixer" })).toBe("initials")
  await settings.setAvatar({ paneId: "w1:p1", name: "fixer" }, null)
  expect(settings.avatar({ paneId: "w1:p1", name: "fixer" })).toBeNull()
  expect(JSON.parse(await readFile(path.join(dir, "agents.json"), "utf8"))).toEqual([])
})

test("an avatar keeps the other settings and a new agent in the pane starts without it", async () => {
  const settings = await openAgentSettings(dir)
  await settings.setDelegate(ALPHA, true)
  await settings.setAvatar(ALPHA, "cat")
  expect(settings.delegate(ALPHA)).toBe(true)
  await settings.started({ paneId: "w1:p1", name: "beta" }, null, false)
  expect(settings.avatar({ paneId: "w1:p1", name: "beta" })).toBeNull()
})

test("an unknown avatar id in the file reads as the default", async () => {
  await writeFile(path.join(dir, "agents.json"), JSON.stringify([{ paneId: "w1:p1", name: "alpha", delegate: true, avatar: "dragon" }]))
  const settings = await openAgentSettings(dir)
  expect(settings.avatar(ALPHA)).toBeNull()
  expect(settings.delegate(ALPHA)).toBe(true)
})

test("mine survives a reopen and a rename; a new agent in the pane or a reused pane is not mine", async () => {
  const settings = await openAgentSettings(dir)
  expect(settings.mine(ALPHA)).toBe(false)
  await settings.setMine(ALPHA, true)
  expect((await openAgentSettings(dir)).mine(ALPHA)).toBe(true)
  expect(settings.mine({ paneId: "w1:p1", name: "other" })).toBe(false)
  await settings.renamed({ paneId: "w1:p1", name: "fixer" }, "alpha")
  expect(settings.mine({ paneId: "w1:p1", name: "fixer" })).toBe(true)
  await settings.setMine({ paneId: "w1:p1", name: "fixer" }, false)
  expect(JSON.parse(await readFile(path.join(dir, "agents.json"), "utf8"))).toEqual([])
  await settings.setMine(ALPHA, true)
  await settings.started({ paneId: "w1:p1", name: "beta" }, null, false)
  expect(settings.mine({ paneId: "w1:p1", name: "beta" })).toBe(false)
})

test("the role an agent started in survives a reopen and is not inherited by a reused pane id", async () => {
  const settings = await openAgentSettings(dir)
  expect(settings.role({ paneId: "w1:p1", name: "ada" })).toBeNull()
  await settings.setRole({ paneId: "w1:p1", name: "ada" }, "reviewer")
  const reopened = await openAgentSettings(dir)
  expect(reopened.role({ paneId: "w1:p1", name: "ada" })).toBe("reviewer")
  expect(reopened.role({ paneId: "w1:p1", name: "bo" })).toBeNull()
})
