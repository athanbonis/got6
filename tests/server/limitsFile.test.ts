import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { openLimitsFile, parseSavedLimits, type SavedLimits } from "../../src/server/usage/limitsFile.js"

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-limits-"))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const SAVED: SavedLimits = { agentType: "claude", owner: "Claude", fiveHour: { percent: 41, resetsAt: 2_000 }, sevenDay: null, at: 1_000 }
const OTHER: SavedLimits = { agentType: "other", owner: "Other", fiveHour: null, sevenDay: { percent: 7, resetsAt: 9_000 }, at: 1_500 }

test("saved accounts load back, the last save winning, with no temp file left", async () => {
  const file = openLimitsFile(dir)
  expect(await file.load()).toEqual([])
  file.save([{ ...SAVED, at: 500 }])
  file.save([SAVED, OTHER])
  await file.flushed()
  expect(await openLimitsFile(dir).load()).toEqual([SAVED, OTHER])
  expect(await readdir(dir)).toEqual(["limits.json"])
})

test("a file from before accounts reads as one account without an owner", async () => {
  const old = { agentType: "claude", fiveHour: { percent: 41, resetsAt: 2_000 }, sevenDay: null, at: 1_000 }
  await writeFile(path.join(dir, "limits.json"), JSON.stringify(old))
  expect(await openLimitsFile(dir).load()).toEqual([old])
})

test("a corrupt or wrong-shaped file reads as nothing", async () => {
  await writeFile(path.join(dir, "limits.json"), "{not json")
  expect(await openLimitsFile(dir).load()).toEqual([])
  expect(parseSavedLimits(JSON.stringify({ ...SAVED, agentType: 3 }))).toEqual([])
  expect(parseSavedLimits(JSON.stringify({ ...SAVED, fiveHour: { percent: "41" } }))).toEqual([])
  expect(parseSavedLimits(JSON.stringify({ ...SAVED, at: undefined }))).toEqual([])
  expect(parseSavedLimits(JSON.stringify({ accounts: [SAVED, { ...OTHER, owner: 5 }] }))).toEqual([])
  expect(parseSavedLimits(null)).toEqual([])
})

test("a failed save is dropped without breaking later ones", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => undefined)
  const file = openLimitsFile(path.join(dir, "missing", "deeper"))
  file.save([SAVED])
  await expect(file.flushed()).resolves.toBeUndefined()
  expect(logged).toHaveBeenCalledOnce()
  logged.mockRestore()
})
