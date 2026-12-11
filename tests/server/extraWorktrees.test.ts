import { existsSync } from "node:fs"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import {
  agentRepos,
  extraChoice,
  extraFailureNote,
  extraFolders,
  extraRecords,
  extraRepoProblem,
  extraWorktreesText,
  makeExtraWorktrees,
  removeExtraWorktrees,
  type MakeExtrasDeps,
} from "../../src/server/worktrees/extraWorktrees.js"
import { runGit } from "../../src/server/core/git.js"
import { createWorktreeCleaner } from "../../src/server/worktrees/worktreeCleanup.js"
import { makeTempDir } from "./tempDir.js"

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

// Temp repos only; the temp folder is resolved to its long real path.
let dir: string
let home: string
let api: string

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runGit(cwd, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args])
  if (result.code !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`)
  return result.stdout
}

async function repo(name: string): Promise<string> {
  const folder = path.join(dir, name)
  await git(dir, "init", "-b", "main", folder)
  await writeFile(path.join(folder, ".gitignore"), ".env\n")
  await git(folder, "add", ".gitignore")
  await git(folder, "commit", "-m", "init")
  return folder
}

const cleaner = createWorktreeCleaner(runGit, async () => undefined)
const deps: MakeExtrasDeps = {
  git: runGit,
  prepare: (repoFolder, branch) => cleaner.prepare({ paneId: "", name: "fixer" }, repoFolder, branch),
  folderFor: (top, name) => path.join(top, ".claude", "worktrees", name),
  includeFile: ".worktreeinclude",
}

beforeEach(async () => {
  dir = await makeTempDir("got6-extras-")
  home = await repo("home")
  api = await repo("api")
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

test("an extra repo must exist, be a git repo, not be the space's own and be listed once", async () => {
  const plain = path.join(dir, "plain")
  await mkdir(plain)
  const homeTree = path.join(dir, "home-tree")
  await git(home, "worktree", "add", "-b", "other", homeTree)
  expect(await extraRepoProblem([api], home, runGit)).toBeNull()
  expect(await extraRepoProblem([api, path.join(dir, "nope")], home, runGit)).toEqual({ error: "missing", index: 1 })
  expect(await extraRepoProblem([plain], home, runGit)).toEqual({ error: "not_a_repo", index: 0 })
  expect(await extraRepoProblem([homeTree], home, runGit)).toEqual({ error: "same_repo", index: 0 })
  expect(await extraRepoProblem([api, path.join(api, ".")], null, runGit)).toEqual({ error: "duplicate", index: 1 })
})

test("makes a worktree on the branch in each repo, copies the repo's own listed files, and says which failed", async () => {
  await writeFile(path.join(api, ".env"), "A=1")
  await writeFile(path.join(api, ".worktreeinclude"), ".env\n")
  const web = await repo("web")
  await git(web, "worktree", "add", "-b", "worktree-fixer", path.join(dir, "web-elsewhere"))
  const result = await makeExtraWorktrees([api, web], "fixer", "worktree-fixer", deps)
  const folder = path.join(api, ".claude", "worktrees", "fixer")
  expect(result.made).toEqual([{ repo: api, folder, base: "main" }])
  expect(await readFile(path.join(folder, ".env"), "utf8")).toBe("A=1")
  expect((await git(folder, "branch", "--show-current")).trim()).toBe("worktree-fixer")
  expect(result.failed).toEqual([{ repo: web, reason: "branch worktree-fixer is already checked out in another worktree" }])
  expect(extraFailureNote(result.failed)).toBe(`Could not make a worktree in ${web}: branch worktree-fixer is already checked out in another worktree. The agent started without it.`)
  expect(extraFailureNote([])).toBeNull()

  await removeExtraWorktrees(result.made, "worktree-fixer", runGit)
  expect(existsSync(folder)).toBe(false)
  expect((await runGit(api, ["rev-parse", "--verify", "--quiet", "refs/heads/worktree-fixer"])).code).not.toBe(0)
})

test("a branch that already exists but is checked out nowhere is reused, and never deleted", async () => {
  await git(api, "branch", "worktree-fixer")
  const result = await makeExtraWorktrees([api], "fixer", "worktree-fixer", deps)
  const folder = path.join(api, ".claude", "worktrees", "fixer")
  expect(result).toEqual({ made: [{ repo: api, folder, base: null, reused: true }], failed: [] })
  expect((await git(folder, "branch", "--show-current")).trim()).toBe("worktree-fixer")

  await removeExtraWorktrees(result.made, "worktree-fixer", runGit)
  expect(existsSync(folder)).toBe(false)
  expect((await runGit(api, ["rev-parse", "--verify", "--quiet", "refs/heads/worktree-fixer"])).code).toBe(0)
})

test("cleanup removes a clean reused worktree but keeps its branch", async () => {
  await git(api, "branch", "worktree-fixer")
  const { made } = await makeExtraWorktrees([api], "fixer", "worktree-fixer", deps)
  const [extra] = extraRecords({ paneId: "p1", name: "fixer", repo: home, branch: "worktree-fixer", base: "main", extras: made })
  const folder = path.join(api, ".claude", "worktrees", "fixer")
  expect(await cleaner.cleanUp(extra, { remove: true, anyway: false }, [])).toBe(`Removed its worktree at ${folder}. Kept branch worktree-fixer: it existed before.`)
  expect(existsSync(folder)).toBe(false)
  expect((await runGit(api, ["rev-parse", "--verify", "--quiet", "refs/heads/worktree-fixer"])).code).toBe(0)
})

test("the agent's repos for the state: its extra worktrees and the repos skipped at start, left out when none", () => {
  const record = {
    paneId: "p1",
    name: "fixer",
    repo: "C:/home",
    branch: "worktree-fixer",
    base: "main",
    extras: [{ repo: "C:/api", folder: "C:/api/wt", base: "main" }, { repo: "C:/web", folder: "C:/web/wt", base: null, reused: true }],
    skipped: [{ repo: "C:/docs", reason: "git could not make the worktree" }],
  }
  expect(agentRepos(record)).toEqual({
    extraWorktrees: [
      { repo: "C:/api", folder: "C:/api/wt", branch: "worktree-fixer", reused: false },
      { repo: "C:/web", folder: "C:/web/wt", branch: "worktree-fixer", reused: true },
    ],
    skippedRepos: [{ repo: "C:/docs", reason: "git could not make the worktree" }],
  })
  expect(agentRepos({ ...record, extras: undefined, skipped: undefined })).toEqual({})
  expect(agentRepos(null)).toEqual({})
})

test("a branch checked out in the repo's main checkout is not reused", async () => {
  await git(api, "switch", "-c", "worktree-fixer")
  const result = await makeExtraWorktrees([api], "fixer", "worktree-fixer", deps)
  expect(result).toEqual({ made: [], failed: [{ repo: api, reason: "branch worktree-fixer is already checked out in another worktree" }] })
})

test("the record gives the first-message text, the folders still there, and one record per extra for cleanup", async () => {
  const kept = path.join(dir, "kept")
  await mkdir(kept)
  const record = { paneId: "p1", name: "fixer", repo: home, branch: "worktree-fixer", base: "main", extras: [{ repo: api, folder: kept, base: "main" }, { repo: "C:/web", folder: path.join(dir, "gone"), base: null, reused: true }] }
  expect(extraWorktreesText(record)).toBe(`Other repos for this task, each in its own worktree on branch worktree-fixer:\n- ${kept} (from ${api})\n- ${path.join(dir, "gone")} (from C:/web)`)
  expect(extraWorktreesText({ ...record, extras: [] })).toBeNull()
  expect(extraWorktreesText(null)).toBeNull()
  expect(extraFolders(record)).toEqual([kept])
  expect(extraRecords(record)).toEqual([
    { paneId: "p1", name: "fixer", repo: api, branch: "worktree-fixer", base: "main" },
    { paneId: "p1", name: "fixer", repo: "C:/web", branch: "worktree-fixer", base: null, keepBranch: true },
  ])
  expect(extraChoice({ remove: true, anyway: true })).toEqual({ remove: true, anyway: false })
})
