import { existsSync } from "node:fs"
import { rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { runGit, type GitRunner } from "../../src/server/core/git.js"
import { newestKeptRef } from "../../src/server/worktrees/keptRef.js"
import { createWorktreeCleaner, linkedWorktreePath } from "../../src/server/worktrees/worktreeCleanup.js"
import type { WorktreeRecord } from "../../src/server/worktrees/worktreeRecords.js"
import { makeTempDir } from "./tempDir.js"

// Real git on Windows is slow; each test makes a few repos.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

// Temp repos only: a bare "origin" and a clone, never anything on the real machine.
let dir: string
let repo: string
const AGENT = { paneId: "w1:p9", name: "fixer" }
const BRANCH = "worktree-fixer"
const cleaner = createWorktreeCleaner(runGit, async () => undefined)
const REMOVE = { remove: true, anyway: false }
const ANYWAY = { remove: true, anyway: true }

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runGit(cwd, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args])
  if (result.code !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`)
  return result.stdout
}

async function commit(cwd: string, file: string): Promise<void> {
  await writeFile(path.join(cwd, file), file)
  await git(cwd, "add", file)
  await git(cwd, "commit", "-m", file)
}

beforeEach(async () => {
  dir = await makeTempDir("standup-wt-")
  const origin = path.join(dir, "origin.git")
  repo = path.join(dir, "repo")
  await git(dir, "init", "--bare", "-b", "main", origin)
  await git(dir, "init", "-b", "main", repo)
  await commit(repo, "readme.txt")
  await git(repo, "remote", "add", "origin", origin)
  await git(repo, "push", "-u", "origin", "main")
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

// What the agent does after Got6 starts it: a new branch in its own worktree.
async function agentWorktree(): Promise<{ record: WorktreeRecord; worktree: string }> {
  const record = await cleaner.prepare(AGENT, repo, BRANCH)
  if (!record) throw new Error("expected a record")
  const worktree = path.join(repo, ".claude", "worktrees", "fixer")
  await git(repo, "worktree", "add", "-b", BRANCH, worktree, "main")
  return { record, worktree }
}

async function hasBranch(name: string): Promise<boolean> {
  return (await runGit(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`])).code === 0
}

test("prepare records the start folder, branch and base; an existing branch is not ours", async () => {
  expect(await cleaner.prepare(AGENT, repo, BRANCH)).toEqual({ ...AGENT, repo, branch: BRANCH, base: "main" })
  await git(repo, "branch", BRANCH)
  expect(await cleaner.prepare(AGENT, repo, BRANCH)).toBeNull()
  expect(await cleaner.prepare(AGENT, path.join(dir, "missing"), BRANCH)).toBeNull()
})

test("clean: the worktree and its branch are removed", async () => {
  const { record, worktree } = await agentWorktree()
  expect(await cleaner.inspect(record, [])).toMatchObject({ path: worktree, removable: true, reason: null, canForce: false })
  const note = await cleaner.cleanUp(record, REMOVE, [])
  expect(note).toBe(`Removed its worktree at ${worktree} and branch ${BRANCH}.`)
  expect(existsSync(worktree)).toBe(false)
  expect(await hasBranch(BRANCH)).toBe(false)
})

test("pushed work counts as clean", async () => {
  const { record, worktree } = await agentWorktree()
  await commit(worktree, "done.txt")
  await git(worktree, "push", "origin", BRANCH)
  expect((await cleaner.inspect(record, [])).removable).toBe(true)
  expect(await cleaner.cleanUp(record, REMOVE, [])).toContain("Removed its worktree")
  expect(existsSync(worktree)).toBe(false)
})

test("dirty: uncommitted or untracked files keep it", async () => {
  const { record, worktree } = await agentWorktree()
  await writeFile(path.join(worktree, "new.txt"), "untracked")
  expect(await cleaner.inspect(record, [])).toMatchObject({ removable: false, reason: "has uncommitted changes", canForce: true })
  expect(await cleaner.cleanUp(record, REMOVE, [])).toBe(`Kept its worktree at ${worktree}: it has uncommitted changes.`)
  expect(existsSync(path.join(worktree, "new.txt"))).toBe(true)

  await rm(path.join(worktree, "new.txt"))
  await writeFile(path.join(worktree, "readme.txt"), "edited")
  expect(await cleaner.cleanUp(record, REMOVE, [])).toContain("has uncommitted changes")
  expect(existsSync(worktree)).toBe(true)
})

test("unpushed: commits on no remote and not on the base keep it", async () => {
  const { record, worktree } = await agentWorktree()
  await commit(worktree, "a.txt")
  await commit(worktree, "b.txt")
  expect(await cleaner.inspect(record, [])).toMatchObject({ removable: false, reason: "has 2 commits not pushed", canForce: true })
  expect(await cleaner.cleanUp(record, REMOVE, [])).toBe(`Kept its worktree at ${worktree}: it has 2 commits not pushed.`)
  expect(existsSync(worktree)).toBe(true)
  expect(await hasBranch(BRANCH)).toBe(true)
})

test("commits merged into the base branch count as safe", async () => {
  const { record, worktree } = await agentWorktree()
  await commit(worktree, "a.txt")
  await git(repo, "merge", "--ff-only", BRANCH)
  expect(await cleaner.cleanUp(record, REMOVE, [])).toBe(`Removed its worktree at ${worktree} and branch ${BRANCH}.`)
})

test("remove anyway: dirty is forced; unpushed commits keep their branch", async () => {
  const { record, worktree } = await agentWorktree()
  await commit(worktree, "a.txt")
  await writeFile(path.join(worktree, "scratch.txt"), "untracked")
  expect(await cleaner.cleanUp(record, ANYWAY, [])).toBe(`Removed its worktree at ${worktree}. Kept branch ${BRANCH}: not fully merged.`)
  expect(existsSync(worktree)).toBe(false)
  expect(await hasBranch(BRANCH)).toBe(true)
})

// What an agent did by hand: another repo cloned inside its worktree.
async function nestedClone(worktree: string): Promise<string> {
  const other = path.join(dir, "other.git")
  await git(dir, "init", "--bare", "-b", "main", other)
  const seed = path.join(dir, "seed")
  await git(dir, "clone", other, seed)
  await commit(seed, "metrics.txt")
  await git(seed, "push", "origin", "HEAD:main")
  const clone = path.join(worktree, "TeamMetrics")
  await git(worktree, "clone", other, clone)
  return clone
}

test("a clean, pushed clone inside it does not keep it; it is removed with force", async () => {
  const { record, worktree } = await agentWorktree()
  await nestedClone(worktree)
  expect(await cleaner.inspect(record, [])).toMatchObject({ removable: true, reason: null })
  expect(await cleaner.cleanUp(record, REMOVE, [])).toBe(`Removed its worktree at ${worktree} and branch ${BRANCH}.`)
  expect(existsSync(worktree)).toBe(false)
})

test("a clone with changes, unpushed commits or stashes keeps it and is named", async () => {
  const { record, worktree } = await agentWorktree()
  const clone = await nestedClone(worktree)
  await writeFile(path.join(clone, "draft.txt"), "draft")
  expect(await cleaner.inspect(record, [])).toMatchObject({ removable: false, reason: "has uncommitted changes in TeamMetrics (a separate clone)", canForce: true })

  await git(clone, "add", "draft.txt")
  await git(clone, "stash")
  expect((await cleaner.inspect(record, [])).reason).toBe("has stashed changes in TeamMetrics (a separate clone)")
  await git(clone, "stash", "drop")

  await git(clone, "switch", "-c", "local-only")
  await commit(clone, "local.txt")
  expect(await cleaner.cleanUp(record, REMOVE, [])).toBe(`Kept its worktree at ${worktree}: it has commits not pushed in TeamMetrics (a separate clone).`)
  expect(existsSync(clone)).toBe(true)
})

test("in use by a live agent, or the agent's own pane still listed: kept, even with remove anyway", async () => {
  const { record, worktree } = await agentWorktree()
  expect(await cleaner.cleanUp(record, ANYWAY, [{ paneId: "w1:p2", cwd: path.join(worktree, "src") }])).toContain("it is still in use")
  expect(await cleaner.cleanUp(record, ANYWAY, [{ paneId: AGENT.paneId, cwd: repo }])).toContain("it is still in use")
  expect(existsSync(worktree)).toBe(true)
})

test("not chosen: kept as it is", async () => {
  const { record, worktree } = await agentWorktree()
  expect(await cleaner.cleanUp(record, { remove: false, anyway: false }, [])).toBe(`Kept its worktree at ${worktree}.`)
  expect(existsSync(worktree)).toBe(true)
})

test("gone already, or git failing: nothing is removed", async () => {
  const record: WorktreeRecord = { ...AGENT, repo, branch: BRANCH, base: "main" }
  expect(await cleaner.cleanUp(record, ANYWAY, [])).toBe(`Its worktree on ${BRANCH} was already gone.`)
  const calls: string[][] = []
  const failing: GitRunner = async (_cwd, args) => {
    calls.push(args)
    return { code: 128, stdout: "", stderr: "fatal" }
  }
  expect(await createWorktreeCleaner(failing, async () => undefined).cleanUp(record, ANYWAY, [])).toContain("Nothing was removed")
  expect(calls).toEqual([["worktree", "list", "--porcelain"]])
})

test("a failed remove is retried, then reported; the branch is left alone", async () => {
  const calls: string[][] = []
  const runner: GitRunner = async (_cwd, args) => {
    calls.push(args)
    if (args[0] === "worktree" && args[1] === "list") return { code: 0, stdout: `worktree /r\nHEAD 1\nbranch refs/heads/main\n\nworktree /r/wt\nHEAD 2\nbranch refs/heads/${BRANCH}\n`, stderr: "" }
    if (args[0] === "status") return { code: 0, stdout: "", stderr: "" }
    if (args[0] === "rev-list") return { code: 0, stdout: "0\n", stderr: "" }
    if (args[0] === "worktree") return { code: 1, stdout: "", stderr: "error: Permission denied\n" }
    return { code: 0, stdout: "", stderr: "" }
  }
  const note = await createWorktreeCleaner(runner, async () => undefined).cleanUp({ ...AGENT, repo: "/r", branch: BRANCH, base: null }, REMOVE, [])
  expect(note).toContain("Could not remove its worktree")
  expect(note).toContain("Permission denied")
  expect(calls.filter((args) => args[1] === "remove")).toHaveLength(3)
  expect(calls.some((args) => args[0] === "branch")).toBe(false)
})

test("only a linked worktree on the branch matches, never the main checkout", () => {
  const list = `worktree /r\nHEAD 1\nbranch refs/heads/${BRANCH}\n\nworktree /r/other\nHEAD 2\nbranch refs/heads/other\n`
  expect(linkedWorktreePath(list, BRANCH)).toBeNull()
  expect(linkedWorktreePath(`${list}\nworktree /r/wt\nHEAD 3\nbranch refs/heads/${BRANCH}\n`, BRANCH)).toBe("/r/wt")
})

// Retiring: save the full state to refs/got6/kept/<agent>, then always remove the folder; the branch stays.
const KEPT = "refs/got6/kept/fixer"

test("retire saves HEAD plus uncommitted and untracked work to the kept ref, removes the folder and keeps the branch", async () => {
  const { record, worktree } = await agentWorktree()
  await commit(worktree, "committed.txt")
  await writeFile(path.join(worktree, "readme.txt"), "edited")
  await writeFile(path.join(worktree, "new.txt"), "untracked")
  const head = (await git(worktree, "rev-parse", "HEAD")).trim()
  const stashBefore = await git(repo, "stash", "list")
  const result = await cleaner.retire(record, [])
  expect(result).toEqual({ kept: false, note: expect.stringContaining(`Saved its worktree to ${KEPT} and removed`) })
  expect(existsSync(worktree)).toBe(false)
  expect(await hasBranch(BRANCH)).toBe(true)
  // The branch itself is untouched; the kept commit sits on top of it.
  expect((await git(repo, "rev-parse", `refs/heads/${BRANCH}`)).trim()).toBe(head)
  expect((await git(repo, "rev-parse", `${KEPT}^`)).trim()).toBe(head)
  expect(await git(repo, "show", `${KEPT}:new.txt`)).toBe("untracked")
  expect(await git(repo, "show", `${KEPT}:readme.txt`)).toBe("edited")
  expect(await git(repo, "show", `${KEPT}:committed.txt`)).toBe("committed.txt")
  expect(await git(repo, "stash", "list")).toBe(stashBefore)
  // No stale worktree entry is left behind.
  expect(await git(repo, "worktree", "list", "--porcelain")).not.toContain("fixer")
})

test("retire of a clean worktree points the kept ref at HEAD itself", async () => {
  const { record, worktree } = await agentWorktree()
  await commit(worktree, "work.txt")
  const head = (await git(worktree, "rev-parse", "HEAD")).trim()
  expect((await cleaner.retire(record, [])).kept).toBe(false)
  expect((await git(repo, "rev-parse", KEPT)).trim()).toBe(head)
})

test("retire hands the folder to the dispose step and never waits for the delete", async () => {
  const folders: string[] = []
  const slow = createWorktreeCleaner(runGit, async () => undefined, async (folder) => void folders.push(folder))
  const { record, worktree } = await agentWorktree()
  await slow.retire(record, [])
  expect(folders).toEqual([path.resolve(worktree)])
})

test("retire: a failed save keeps the folder and says so, nothing is removed", async () => {
  const { record, worktree } = await agentWorktree()
  await writeFile(path.join(worktree, "new.txt"), "untracked")
  const failing: GitRunner = async (cwd, args) => (args[0] === "write-tree" ? { code: 128, stdout: "", stderr: "fatal: no space left on device" } : runGit(cwd, args))
  const disposed: string[] = []
  const result = await createWorktreeCleaner(failing, async () => undefined, async (folder) => void disposed.push(folder)).retire(record, [])
  expect(result.kept).toBe(true)
  expect(result.note).toContain("Could not save its worktree")
  expect(result.note).toContain("no space left on device")
  expect(existsSync(worktree)).toBe(true)
  expect(disposed).toEqual([])
  expect((await runGit(repo, ["rev-parse", "--verify", "--quiet", KEPT])).code).not.toBe(0)
})

test("retire: a failed update of the ref also keeps the folder", async () => {
  const { record, worktree } = await agentWorktree()
  const failing: GitRunner = async (cwd, args) => (args[0] === "update-ref" ? { code: 1, stdout: "", stderr: "cannot lock ref" } : runGit(cwd, args))
  const result = await createWorktreeCleaner(failing, async () => undefined).retire(record, [])
  expect(result.kept).toBe(true)
  expect(existsSync(worktree)).toBe(true)
})

test("retire keeps a worktree another agent is working in, and one that is already gone needs nothing", async () => {
  const { record, worktree } = await agentWorktree()
  const busy = await cleaner.retire(record, [{ paneId: "w1:p2", cwd: path.join(worktree, "sub") }])
  expect(busy).toEqual({ kept: true, note: expect.stringContaining("another agent is working in it") })
  expect(existsSync(worktree)).toBe(true)
  await cleaner.retire(record, [])
  expect(await cleaner.retire(record, [])).toMatchObject({ kept: false, gone: true })
})

test("a second worktree of the same agent saves under its own ref", async () => {
  const { record, worktree } = await agentWorktree()
  await cleaner.retire(record, [], "api")
  expect(existsSync(worktree)).toBe(false)
  expect((await runGit(repo, ["rev-parse", "--verify", "--quiet", "refs/got6/kept/fixer-api"])).code).toBe(0)
})

test("retire never overwrites an earlier kept ref: the next save of the same name goes to -2, then -3", async () => {
  const first = await agentWorktree()
  await commit(first.worktree, "one.txt")
  await cleaner.retire(first.record, [])
  const oneSha = (await git(repo, "rev-parse", KEPT)).trim()
  // Another agent with the same name, on a fresh branch.
  await git(repo, "branch", "-D", BRANCH).catch(() => undefined)
  const second = await agentWorktree()
  await commit(second.worktree, "two.txt")
  const result = await cleaner.retire(second.record, [])
  expect(result.note).toContain(`${KEPT}-2`)
  expect((await git(repo, "rev-parse", KEPT)).trim()).toBe(oneSha)
  expect(await git(repo, "show", `${KEPT}-2:two.txt`)).toBe("two.txt")
  await git(repo, "branch", "-D", BRANCH)
  const third = await agentWorktree()
  await commit(third.worktree, "three.txt")
  expect((await cleaner.retire(third.record, [])).note).toContain(`${KEPT}-3`)
})

test("a save that lands on the same commit as the existing kept ref reuses it", async () => {
  const first = await agentWorktree()
  await commit(first.worktree, "one.txt")
  await cleaner.retire(first.record, [])
  // The branch is at the same commit, nothing changed: the new save is that commit again.
  const again = await agentWorktree().catch(async () => {
    await git(repo, "worktree", "add", path.join(repo, ".claude", "worktrees", "fixer"), BRANCH)
    return { record: first.record, worktree: path.join(repo, ".claude", "worktrees", "fixer") }
  })
  const result = await cleaner.retire(again.record, [])
  expect(result.note).toContain(`${KEPT} `)
  expect((await runGit(repo, ["rev-parse", "--verify", "--quiet", `${KEPT}-2`])).code).not.toBe(0)
})

test("a bare name in from_kept takes the newest save (highest suffix); a suffixed name or full ref is exact", async () => {
  const head = (await git(repo, "rev-parse", "HEAD")).trim()
  for (const ref of ["refs/got6/kept/fixer", "refs/got6/kept/fixer-2", "refs/got6/kept/fixer-10", "refs/got6/kept/fixer-api", "refs/got6/kept/fixers-3"]) await git(repo, "update-ref", ref, head)
  expect(await newestKeptRef(runGit, repo, "fixer", "refs/got6/kept/fixer")).toBe("refs/got6/kept/fixer-10")
  expect(await newestKeptRef(runGit, repo, "fixer-2", "refs/got6/kept/fixer-2")).toBe("refs/got6/kept/fixer-2")
  expect(await newestKeptRef(runGit, repo, "refs/got6/kept/fixer", "refs/got6/kept/fixer")).toBe("refs/got6/kept/fixer")
  expect(await newestKeptRef(runGit, repo, "other", "refs/got6/kept/other")).toBe("refs/got6/kept/other")
})
