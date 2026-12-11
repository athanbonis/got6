import { expect, test } from "vitest"
import { cleanupRecords, createMemoryFolderAgents, type FolderWorktree } from "../../src/server/worktrees/folderAgents.js"

const WT: FolderWorktree = { repoId: "r-000000000001", repo: "/f/acme/api", folder: "/f/acme/api/.claude/worktrees/fixer", branch: "feat/x", base: "main" }

test("one worktree per repo, told whether it was recorded; rename and forget", async () => {
  const saved: string[] = []
  const agents = createMemoryFolderAgents(async (text) => void saved.push(text))
  await agents.started("p1", { paneId: "p1", name: "fixer", workspaceId: "w1", folder: "/f/spaces/shop", worktrees: [] })
  expect(await agents.addWorktree({ paneId: "p1", name: "FIXER" }, WT)).toBe(true)
  expect(await agents.addWorktree({ paneId: "p1", name: "fixer" }, { ...WT, branch: "feat/y" })).toBe(false)
  expect(await agents.addWorktree({ paneId: "p2", name: "fixer" }, WT)).toBe(false)
  expect(agents.find({ paneId: "p1", name: "fixer" })?.worktrees).toEqual([WT])
  await agents.renamed({ paneId: "p1", name: "mender" }, "fixer")
  const record = agents.find({ paneId: "p1", name: "mender" })
  if (record === null) throw new Error("gone")
  expect(cleanupRecords(record)).toEqual([{ paneId: "p1", name: "mender", repo: WT.repo, branch: "feat/x", base: "main" }])
  await agents.forget(["p1"])
  expect(agents.find({ paneId: "p1", name: "mender" })).toBeNull()
  expect(saved).toHaveLength(4)
})

test("a rename whose write was lost still finds the pane's record, so the agent stays guarded", async () => {
  let failing = false
  const agents = createMemoryFolderAgents(async () => {
    if (failing) throw new Error("disk full")
  })
  await agents.started("p1", { paneId: "p1", name: "fixer", workspaceId: "w1", folder: "/f/spaces/shop", worktrees: [] })
  failing = true
  await expect(agents.renamed({ paneId: "p1", name: "mender" }, "fixer")).rejects.toThrow("disk full")
  expect(agents.find({ paneId: "p1", name: "mender" })?.name).toBe("fixer")
  // A new start in the pane replaces the record.
  failing = false
  await agents.started("p1", { paneId: "p1", name: "other", workspaceId: "w1", folder: "/f/spaces/shop", worktrees: [] })
  expect(agents.find({ paneId: "p1", name: "fixer" })?.name).toBe("other")
})
