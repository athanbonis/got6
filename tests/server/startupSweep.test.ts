import { expect, test } from "vitest"
import { createMemoryFolderAgents } from "../../src/server/worktrees/folderAgents.js"
import { sweepWorktrees } from "../../src/server/worktrees/startupSweep.js"
import type { Retired, WorktreeCleaner } from "../../src/server/worktrees/worktreeCleanup.js"
import { createMemoryWorktreeRecords, type WorktreeRecord } from "../../src/server/worktrees/worktreeRecords.js"

const record = (paneId: string, name: string): WorktreeRecord => ({ paneId, name, repo: `/r/${name}`, branch: `worktree-${name}`, base: "main" })

function setup(answer: (record: WorktreeRecord) => Retired = () => ({ kept: false, note: "saved" })) {
  const retired: { name: string; extra: string | undefined }[] = []
  const notes: string[] = []
  const cleaner: WorktreeCleaner = {
    prepare: async () => null,
    inspect: async () => {
      throw new Error("unused")
    },
    cleanUp: async () => {
      throw new Error("unused")
    },
    retire: async (rec, _live, extra) => {
      retired.push({ name: rec.name, extra })
      return answer(rec)
    },
  }
  return { cleaner, retired, notes }
}

test("worktrees no live agent owns are retired and forgotten; a live agent's stay", async () => {
  const records = createMemoryWorktreeRecords(undefined, [record("p1", "alive"), record("p2", "gone"), record("p3", "renamed-away")])
  const { cleaner, retired, notes } = setup()
  const count = await sweepWorktrees({
    records,
    cleaner,
    // p3 is reused by another agent: the record's name no longer matches.
    live: () => [
      { paneId: "p1", name: "Alive", cwd: "/x" },
      { paneId: "p3", name: "other", cwd: "/y" },
    ],
    note: async (_source, text) => void notes.push(text),
  })
  expect(retired.map((entry) => entry.name)).toEqual(["gone", "renamed-away"])
  expect(count).toBe(2)
  expect(records.all().map((entry) => entry.name)).toEqual(["alive"])
  expect(notes).toEqual(["saved", "saved"])
})

test("a folder that could not be saved keeps its record for the next start", async () => {
  const records = createMemoryWorktreeRecords(undefined, [record("p2", "stuck"), record("p3", "fine")])
  const { cleaner } = setup((rec) => (rec.name === "stuck" ? { kept: true, note: "Could not save its worktree, so it was kept." } : { kept: false, note: "saved" }))
  await sweepWorktrees({ records, cleaner, live: () => [], note: async () => undefined })
  expect(records.all().map((entry) => entry.name)).toEqual(["stuck"])
})

test("nothing is swept before the agents are listed", async () => {
  const records = createMemoryWorktreeRecords(undefined, [record("p2", "gone")])
  const { cleaner, retired } = setup()
  expect(await sweepWorktrees({ records, cleaner, live: () => null, note: async () => undefined })).toBe(0)
  expect(retired).toEqual([])
  expect(records.all()).toHaveLength(1)
})

test("extra worktrees and folder-space worktrees are swept too, with the space known for folder agents", async () => {
  const extra = { ...record("p2", "gone"), extras: [{ repo: "/r/api", folder: "/r/api/wt", base: null }] }
  const records = createMemoryWorktreeRecords(undefined, [extra])
  const folders = createMemoryFolderAgents(undefined, [{ paneId: "p5", name: "f", workspaceId: "w9", folder: "/space", worktrees: [{ repoId: "x", repo: "/r/shop", folder: "/r/shop/wt", branch: "b", base: null }] }])
  const { cleaner, retired } = setup((rec) => (rec.repo === "/r/api" ? { kept: false, gone: true, note: "already gone" } : { kept: false, note: "saved" }))
  const sources: (string | null)[] = []
  const count = await sweepWorktrees({ records, folders, cleaner, live: () => [], note: async (source) => void sources.push(source.workspaceId) })
  expect(retired).toEqual([
    { name: "gone", extra: undefined },
    { name: "gone", extra: "api" },
    { name: "f", extra: "shop" },
  ])
  // The one that was already gone is neither counted nor noted.
  expect(count).toBe(2)
  expect(sources).toEqual([null, "w9"])
  expect(records.all()).toEqual([])
  expect(folders.all()).toEqual([])
})
