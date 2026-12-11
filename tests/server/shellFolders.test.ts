import { mkdir, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { createShellFolders, onlyWorktree, realDirectory } from "../../src/server/shell/shellFolders.js"
import { makeTempDir } from "./tempDir.js"

let dir: string
beforeEach(async () => {
  dir = await makeTempDir("got6-shellfolders-")
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const SPACE = { id: "w1", label: "alpha" }
const agent = (cwd: string): EngineSnapshot["agents"][number] => ({ paneId: "p1", tabId: "t1", workspaceId: "w1", name: "ada", agentType: "claude", status: "idle", sessionId: null, cwd })

test("only an existing absolute directory, by its real path", async () => {
  await mkdir(path.join(dir, "real"))
  await writeFile(path.join(dir, "file.txt"), "x")
  expect(await realDirectory(path.join(dir, "real", "..", "real"))).toBe(path.join(dir, "real"))
  expect(await realDirectory(path.join(dir, "file.txt"))).toBeNull()
  expect(await realDirectory(path.join(dir, "missing"))).toBeNull()
  expect(await realDirectory("relative")).toBeNull()
  expect(await realDirectory("")).toBeNull()
})

test("an agent's own worktree first, then its folder; the space's folder without an agent", async () => {
  const worktree = path.join(dir, "wt")
  const home = path.join(dir, "home")
  const cwd = path.join(dir, "cwd")
  await Promise.all([mkdir(worktree), mkdir(home), mkdir(cwd)])
  let own: string | null = worktree
  const folderOf = createShellFolders({ homeFolder: async () => home, ownWorktree: async () => own })
  const snapshot: EngineSnapshot = { spaces: [SPACE], agents: [agent(cwd)] }
  expect(await folderOf(SPACE, agent(cwd), snapshot)).toBe(worktree)
  own = null
  expect(await folderOf(SPACE, agent(cwd), snapshot)).toBe(cwd)
  expect(await folderOf(SPACE, null, snapshot)).toBe(home)
})

test("no folder when the one found is gone or a lookup fails", async () => {
  const folderOf = createShellFolders({
    homeFolder: async () => {
      throw new Error("no")
    },
    ownWorktree: async () => path.join(dir, "gone"),
  })
  const snapshot: EngineSnapshot = { spaces: [SPACE], agents: [] }
  expect(await folderOf(SPACE, null, snapshot)).toBeNull()
  expect(await folderOf(SPACE, agent(path.join(dir, "also-gone")), snapshot)).toBeNull()
})

test("a plain-folder agent's worktree counts only when it has exactly one", () => {
  expect(onlyWorktree(null)).toBeNull()
  expect(onlyWorktree({ worktrees: [{ folder: "/a" }] })).toBe("/a")
  expect(onlyWorktree({ worktrees: [{ folder: "/a" }, { folder: "/b" }] })).toBeNull()
})
