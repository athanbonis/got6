import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { beforeEach, expect, test, vi } from "vitest"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { createMemoryFolderAgents, type FolderAgents } from "../../src/server/worktrees/folderAgents.js"
import { createFolderWorktrees, type FolderWorktreeDeps } from "../../src/server/worktrees/folderWorktrees.js"
import { runGit } from "../../src/server/core/git.js"
import { createMemoryRepoRecords, type RepoRecord, type RepoRecords } from "../../src/server/repos/repoRecords.js"
import { createSetupGate } from "../../src/server/worktrees/worktreeSetupRun.js"
import { makeTempDir } from "./tempDir.js"

// A clone shared by two spaces: prefixed branches and folders, no collisions. Temp repos and fakes only.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

type Agent = EngineSnapshot["agents"][number]

let dir: string
let api: string
let agents: FolderAgents
let repos: RepoRecords
let record: RepoRecord
let refreshed: string[]
let ada1: Agent
let ada2: Agent

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runGit(cwd, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args])
  if (result.code !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`)
  return result.stdout
}

function deps(): FolderWorktreeDeps {
  return {
    guard: { busy: () => false, hold: () => undefined, release: () => undefined },
    tick: async () => ({ spaces: [{ id: "w1", label: "Billing" }, { id: "w2", label: "Docs site" }], agents: [ada1, ada2] }),
    agents,
    repos,
    git: runGit,
    gate: createSetupGate(),
    run: async () => ({ code: 0, timedOut: false, ms: 1, tail: "" }),
    redact: (text) => text,
    addNote: async () => undefined,
    worktreeFolderOf: () => (top, name) => path.join(top, ".claude", "worktrees", name),
    includeFileOf: () => null,
    wait: async () => undefined,
    refresh: async (repo) => void refreshed.push(repo.id),
  }
}

beforeEach(async () => {
  dir = await makeTempDir("got6-shared-wt-")
  api = path.join(dir, "api")
  await mkdir(api, { recursive: true })
  await git(dir, "init", "-b", "main", api)
  await writeFile(path.join(api, "a.txt"), "a")
  await git(api, "add", "a.txt")
  await git(api, "commit", "-m", "start")
  refreshed = []
  ada1 = { paneId: "p1", tabId: "t1", workspaceId: "w1", name: "ada", agentType: "claude", status: "working", sessionId: "s1", cwd: dir }
  ada2 = { paneId: "p2", tabId: "t2", workspaceId: "w2", name: "ada", agentType: "claude", status: "working", sessionId: "s2", cwd: dir }
  agents = createMemoryFolderAgents()
  await agents.started("p1", { paneId: "p1", name: "ada", workspaceId: "w1", folder: dir, worktrees: [] })
  await agents.started("p2", { paneId: "p2", name: "ada", workspaceId: "w2", folder: dir, worktrees: [] })
  repos = createMemoryRepoRecords()
  record = await repos.ensure(api, "acme/api")
})

test("a repo used by one space keeps plain branches and folders", async () => {
  await repos.attach("w1", record.id)
  const answer = await createFolderWorktrees(deps()).make("p1", { repo: "api", type: "feat", shortName: "x" })
  expect(answer).toMatchObject({ ok: true, branch: "feat/x", folder: path.join(api, ".claude", "worktrees", "ada") })
  expect(repos.prefixOf("w1")).toBeNull()
  expect(refreshed).toEqual([])
})

test("two spaces on one clone, same agent name and branch: prefixed, no collision", async () => {
  await repos.attach("w1", record.id)
  await repos.attach("w2", record.id)
  const worktrees = createFolderWorktrees(deps())
  const first = await worktrees.make("p1", { repo: "api", type: "feat", shortName: "login" })
  const second = await worktrees.make("p2", { repo: "api", type: "feat", shortName: "login" })
  expect(first).toMatchObject({ ok: true, branch: "billing/feat/login", folder: path.join(api, ".claude", "worktrees", "billing-ada") })
  expect(second).toMatchObject({ ok: true, branch: "docs-site/feat/login", folder: path.join(api, ".claude", "worktrees", "docs-site-ada") })
  expect(repos.prefixes()).toEqual({ w1: "billing", w2: "docs-site" })
  expect(refreshed).toEqual([record.id, record.id])
})

test("a prefix the owner set is used, and a branch named like the prefix makes it join with a dash", async () => {
  await repos.attach("w1", record.id)
  await repos.attach("w2", record.id)
  await repos.setPrefix("w1", "bill")
  await git(api, "branch", "bill")
  const answer = await createFolderWorktrees(deps()).make("p1", { repo: "api", type: "fix", shortName: "tax" })
  expect(answer).toMatchObject({ ok: true, branch: "bill-fix/tax" })
})

test("a prefixed name that would pass 50 characters is refused with a reason", async () => {
  await repos.attach("w1", record.id)
  await repos.attach("w2", record.id)
  const answer = await createFolderWorktrees(deps()).make("p1", { repo: "api", type: "feat", shortName: "a".repeat(45) })
  expect(answer.ok).toBe(false)
  expect(answer.text).toContain("50")
})

test("a clash on the prefixed branch still gets -2", async () => {
  await repos.attach("w1", record.id)
  await repos.attach("w2", record.id)
  await git(api, "branch", "billing/feat/login")
  const answer = await createFolderWorktrees(deps()).make("p1", { repo: "api", type: "feat", shortName: "login" })
  expect(answer).toMatchObject({ ok: true, branch: "billing/feat/login-2" })
})
