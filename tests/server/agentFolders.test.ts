import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { createAgentFolders, describeAgentFolder, mainRepoOf } from "../../src/server/engine/agentFolders.js"
import type { AgentFolder } from "../../src/shared/types.js"

let root: string

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "standup-agent-folders-"))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function folder(name: string): Promise<string> {
  const dir = path.join(root, name)
  await mkdir(dir, { recursive: true })
  return dir
}

test("mainRepoOf: the main checkout of a worktree git dir, else null", () => {
  expect(mainRepoOf("C:\\work\\shop\\.git\\worktrees\\fix-cart")).toBe("shop")
  expect(mainRepoOf("/home/me/src/api/.git/worktrees/wt-1/")).toBe("api")
  expect(mainRepoOf("/home/me/src/api/.git/modules/lib")).toBeNull()
  expect(mainRepoOf("/home/me/src/api/.git")).toBeNull()
})

test("describeAgentFolder: a normal repo gives its name and branch", async () => {
  const dir = await folder("shop")
  await mkdir(path.join(dir, ".git"))
  await writeFile(path.join(dir, ".git", "HEAD"), "ref: refs/heads/feat/cart\n")
  expect(await describeAgentFolder(dir)).toEqual({ repo: "shop", branch: "feat/cart", isWorktree: false })
})

test("describeAgentFolder: a worktree is named after its main repo and marked", async () => {
  const gitDir = await folder("shop/.git/worktrees/agent-1")
  await writeFile(path.join(gitDir, "HEAD"), "0123456789abcdef0123456789abcdef01234567\n")
  const wt = await folder("shop/.claude/worktrees/agent-1")
  await writeFile(path.join(wt, ".git"), "gitdir: ../../../.git/worktrees/agent-1\n")
  expect(await describeAgentFolder(wt)).toEqual({ repo: "shop", branch: "0123456", isWorktree: true })
})

test("describeAgentFolder: no folder, a plain folder, a share or a missing folder is null", async () => {
  expect(await describeAgentFolder("")).toBeNull()
  expect(await describeAgentFolder(await folder("plain"))).toBeNull()
  expect(await describeAgentFolder("\\\\server\\share\\repo")).toBeNull()
  expect(await describeAgentFolder(path.join(root, "nowhere"))).toBeNull()
})

const SHOP: AgentFolder = { repo: "shop", branch: "main", isWorktree: false }

test("cache: describes each folder once per ttl and drops folders no longer in use", async () => {
  let now = 0
  const calls: string[] = []
  const folders = createAgentFolders({
    now: () => now,
    ttlMs: 10_000,
    describe: async (cwd) => {
      calls.push(cwd)
      return cwd === "/shop" ? SHOP : null
    },
  })
  expect(folders.get("/shop")).toBeUndefined()
  await folders.refresh(["/shop", "/plain", "/shop", ""])
  expect(folders.get("/shop")).toEqual(SHOP)
  expect(folders.get("/plain")).toBeNull()
  expect(folders.get("")).toBeNull()
  now = 9_999
  await folders.refresh(["/shop", "/plain"])
  expect(calls).toEqual(["/shop", "/plain"])
  now = 10_000
  await folders.refresh(["/shop"])
  expect(calls).toEqual(["/shop", "/plain", "/shop"])
  expect(folders.get("/plain")).toBeUndefined()
})

test("cache: a failing describe is null, and overlapping refreshes share one lookup", async () => {
  let calls = 0
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const folders = createAgentFolders({
    describe: async () => {
      calls++
      await gate
      throw new Error("boom")
    },
  })
  const first = folders.refresh(["/a"])
  const second = folders.refresh(["/a"])
  release()
  await Promise.all([first, second])
  expect(calls).toBe(1)
  expect(folders.get("/a")).toBeNull()
})
