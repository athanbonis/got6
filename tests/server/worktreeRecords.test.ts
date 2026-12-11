import { mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { expect, test } from "vitest"
import { openWorktreeRecords } from "../../src/server/worktrees/worktreeRecords.js"

const RECORD = { paneId: "w1:p1", name: "fixer", repo: "C:/r", branch: "worktree-fixer", base: "main" }

test("a record counts only for its pane and name, follows a rename and survives a restart", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "standup-wt-records-"))
  try {
    const records = await openWorktreeRecords(dir)
    await records.started("w1:p1", RECORD)
    expect(records.find({ paneId: "w1:p1", name: "FIXER" })).toEqual(RECORD)
    expect(records.find({ paneId: "w1:p1", name: "other" })).toBeNull()
    await records.renamed({ paneId: "w1:p1", name: "mender" }, "fixer")
    expect((await openWorktreeRecords(dir)).find({ paneId: "w1:p1", name: "mender" })).toMatchObject({ branch: "worktree-fixer" })
    await records.started("w1:p1", null)
    expect(records.find({ paneId: "w1:p1", name: "mender" })).toBeNull()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("extra worktrees survive a restart and a rename; a bad saved list drops the record", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "standup-wt-records-"))
  try {
    const records = await openWorktreeRecords(dir)
    const extras = [{ repo: "C:/api", folder: "C:/api/.claude/worktrees/fixer", base: null }]
    await records.started("w1:p1", { ...RECORD, extras, skipped: [{ repo: "C:/web", reason: "no" }] })
    await records.renamed({ paneId: "w1:p1", name: "mender" }, "fixer")
    expect((await openWorktreeRecords(dir)).find({ paneId: "w1:p1", name: "mender" })).toMatchObject({ extras, skipped: [{ repo: "C:/web", reason: "no" }] })
    await writeFile(path.join(dir, "worktrees.json"), JSON.stringify([{ ...RECORD, extras: [{ repo: 1 }] }]))
    expect((await openWorktreeRecords(dir)).find({ paneId: "w1:p1", name: "fixer" })).toBeNull()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a deferred record and its entered time survive a restart; old records parse unchanged; bad fields drop it", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "standup-wt-records-"))
  try {
    const deferred = { ...RECORD, deferred: { addDirs: ["C:/api"] }, enteredAt: 1700 }
    await writeFile(path.join(dir, "worktrees.json"), JSON.stringify([RECORD, { ...deferred, paneId: "w1:p2" }, { ...RECORD, paneId: "w1:p3", deferred: { addDirs: [1] } }, { ...RECORD, paneId: "w1:p4", enteredAt: "now" }]))
    const records = await openWorktreeRecords(dir)
    expect(records.find({ paneId: "w1:p1", name: "fixer" })).toEqual(RECORD)
    expect(records.find({ paneId: "w1:p2", name: "fixer" })).toEqual({ ...deferred, paneId: "w1:p2" })
    expect(records.find({ paneId: "w1:p3", name: "fixer" })).toBeNull()
    expect(records.find({ paneId: "w1:p4", name: "fixer" })).toBeNull()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
