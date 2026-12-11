import { existsSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { beforeEach, expect, test, vi } from "vitest"
import { createMemoryFolderAgents, type FolderAgents } from "../../src/server/worktrees/folderAgents.js"
import { runGit } from "../../src/server/core/git.js"
import { applyMerge, chooseKeep, findClones, groupDuplicates, planMerge, reminderDue, REMIND_AFTER_MS, type DupFacts } from "../../src/server/repos/repoDuplicates.js"
import { createMemoryRepoRecords, parseRepoFile, type RepoRecords } from "../../src/server/repos/repoRecords.js"
import { makeTempDir } from "./tempDir.js"

// Duplicate clones of one repo, merged into one. Temp repos only; no network, no agent.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

const URL = "https://github.com/acme/api.git"
const KEEP_ID = "r-000000000001"
const DUP_ID = "r-000000000002"

let dir: string
let keep: string
let dup: string
let repos: RepoRecords
let agents: FolderAgents
let facts: DupFacts
let logs: string[]

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runGit(cwd, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args])
  if (result.code !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`)
  return result.stdout
}

function recordsOf(setupDup?: string, setupKeep?: string): RepoRecords {
  const file = { repos: [{ id: KEEP_ID, path: keep, github: "acme/api", ...(setupKeep ? { setup: setupKeep } : {}) }, { id: DUP_ID, path: dup, github: "acme/api", ...(setupDup ? { setup: setupDup } : {}) }], spaces: [{ space: "s1", repos: [DUP_ID] }, { space: "s2", repos: [KEEP_ID] }] }
  return createMemoryRepoRecords(undefined, parseRepoFile(JSON.stringify(file)))
}

beforeEach(async () => {
  dir = await makeTempDir("got6-dups-")
  keep = path.join(dir, "Got6", "acme", "api")
  dup = path.join(dir, "Got6", "projects", "api")
  await mkdir(keep, { recursive: true })
  await git(dir, "init", "-b", "main", keep)
  await writeFile(path.join(keep, "a.txt"), "a")
  await git(keep, "add", "a.txt")
  await git(keep, "commit", "-m", "start")
  await git(keep, "remote", "add", "origin", URL)
  await mkdir(path.dirname(dup), { recursive: true })
  await git(dir, "clone", keep, dup)
  await git(dup, "remote", "set-url", "origin", URL)
  repos = recordsOf()
  agents = createMemoryFolderAgents()
  logs = []
  facts = { git: runGit, win: process.platform === "win32", exists: existsSync, liveFolders: [], spaceFolders: [] }
})

const deps = (extra: Partial<Parameters<typeof applyMerge>[1]> = {}): Parameters<typeof applyMerge>[1] => ({
  git: runGit,
  fetch: async () => true,
  copyIncluded: async () => undefined,
  log: (line) => void logs.push(line),
  records: repos,
  agents,
  win: facts.win,
  now: () => 1000,
  ...extra,
})

test("groups clones by origin, case-insensitive, and keeps the one in Got6's folder", () => {
  const groups = groupDuplicates([
    { id: "a", path: "/g/acme/api", github: "acme/api", worktrees: 1 },
    { id: "b", path: "/g/projects/api", github: "ACME/Api", worktrees: 3 },
    { id: "c", path: "/g/acme/web", github: "acme/web", worktrees: 0 },
  ])
  expect(groups).toHaveLength(1)
  expect(chooseKeep(groups[0]!, "/g/acme/api", false).id).toBe("a")
  expect(chooseKeep(groups[0]!, "/g/elsewhere", false).id).toBe("b")
})

test("the reminder is due after 7 days", () => {
  expect(reminderDue(0, REMIND_AFTER_MS - 1)).toBe(false)
  expect(reminderDue(0, REMIND_AFTER_MS)).toBe(true)
})

test("findClones reads each record's origin and worktrees", async () => {
  await git(dup, "worktree", "add", "--detach", path.join(dup, ".claude", "worktrees", "ada"), "HEAD")
  const found = await findClones(repos.all(), facts)
  expect(found.map((clone) => [clone.id, clone.github, clone.worktrees])).toEqual([[KEEP_ID, "acme/api", 0], [DUP_ID, "acme/api", 1]])
  expect(groupDuplicates(found)).toHaveLength(1)
})

test("a clean duplicate can merge; its worktrees map into the kept clone", async () => {
  const worktree = path.join(dup, ".claude", "worktrees", "ada")
  await git(dup, "worktree", "add", "--detach", worktree, "HEAD")
  const plan = await planMerge({ id: KEEP_ID, path: keep, worktrees: 0 }, { id: DUP_ID, path: dup, worktrees: 1 }, repos, facts)
  expect(plan.ok).toBe(true)
  if (plan.ok) expect(plan.worktrees.map((entry) => entry.to)).toEqual([path.join(keep, ".claude", "worktrees", "ada")])
})

test("it is blocked by uncommitted work, a stash, a live agent, a space folder or a different setup", async () => {
  const from = { id: DUP_ID, path: dup, worktrees: 0 }
  const to = { id: KEEP_ID, path: keep, worktrees: 0 }
  expect(await planMerge(to, from, repos, { ...facts, liveFolders: [path.join(dup, ".claude", "worktrees", "ada")] })).toMatchObject({ ok: false, why: "an agent is running in it" })
  expect(await planMerge(to, from, repos, { ...facts, spaceFolders: [dup] })).toMatchObject({ ok: false, why: "a space's folder is inside it" })
  expect(await planMerge(to, from, recordsOf("pnpm i", "npm i"), facts)).toMatchObject({ ok: false, why: "the setup commands differ" })
  await writeFile(path.join(dup, "a.txt"), "changed")
  expect(await planMerge(to, from, repos, facts)).toMatchObject({ ok: false, why: expect.stringContaining("uncommitted") })
  await git(dup, "checkout", "--", "a.txt")
  await writeFile(path.join(dup, "b.txt"), "b")
  await git(dup, "add", "b.txt")
  await git(dup, "stash")
  expect(await planMerge(to, from, repos, facts)).toMatchObject({ ok: false, why: "it has a stash" })
})

test("merging remakes the worktree, repoints records and agents, keeps the old copy, and a second look finds nothing", async () => {
  const worktree = path.join(dup, ".claude", "worktrees", "ada")
  await git(dup, "worktree", "add", "--detach", worktree, "HEAD")
  await agents.started("p1", { paneId: "p1", name: "ada", workspaceId: "s1", folder: dir, worktrees: [{ repoId: DUP_ID, repo: dup, folder: worktree, branch: "feat/x", base: "main" }] })
  const plan = await planMerge({ id: KEEP_ID, path: keep, worktrees: 0 }, { id: DUP_ID, path: dup, worktrees: 1 }, repos, facts)
  if (!plan.ok) throw new Error(plan.why)
  const outcome = await applyMerge(plan, deps())
  const made = path.join(keep, ".claude", "worktrees", "ada")
  expect(outcome).toEqual({ moved: ["ada"], failed: [] })
  expect(existsSync(made)).toBe(true)
  expect(agents.find({ paneId: "p1", name: "ada" })?.worktrees).toEqual([{ repoId: KEEP_ID, repo: keep, folder: made, branch: "feat/x", base: "main" }])
  expect(repos.get(DUP_ID)).toBeNull()
  expect(repos.attached("s1").map((repo) => repo.id)).toEqual([KEEP_ID])
  expect(repos.users(KEEP_ID).sort()).toEqual(["s1", "s2"])
  // The old copy is kept on disk and remembered for the reminder.
  expect(existsSync(path.join(dup, ".git"))).toBe(true)
  expect(existsSync(worktree)).toBe(true)
  expect(repos.oldCopies()).toEqual([{ path: dup, at: 1000 }])
  expect(groupDuplicates(await findClones(repos.all(), facts))).toEqual([])
})

test("a worktree that cannot be remade keeps its old folder", async () => {
  const worktree = path.join(dup, ".claude", "worktrees", "bob")
  await git(dup, "worktree", "add", "-b", "feat/local", worktree, "HEAD")
  await agents.started("p2", { paneId: "p2", name: "bob", workspaceId: "s1", folder: dir, worktrees: [{ repoId: DUP_ID, repo: dup, folder: worktree, branch: "feat/local", base: "main" }] })
  const plan = await planMerge({ id: KEEP_ID, path: keep, worktrees: 0 }, { id: DUP_ID, path: dup, worktrees: 1 }, repos, facts)
  if (!plan.ok) throw new Error(plan.why)
  const outcome = await applyMerge(plan, deps())
  expect(outcome).toEqual({ moved: [], failed: ["bob"] })
  expect(agents.find({ paneId: "p2", name: "bob" })?.worktrees).toEqual([{ repoId: KEEP_ID, repo: dup, folder: worktree, branch: "feat/local", base: "main" }])
  expect(existsSync(worktree)).toBe(true)
})
