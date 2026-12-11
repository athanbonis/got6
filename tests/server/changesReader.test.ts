import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { createChangesReader } from "../../src/server/worktrees/changesReader.js"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import type { BoundedGitRunner } from "../../src/server/core/git.js"

// Absolute on every platform: "C:/..." is not absolute on Mac or Linux.
const ALPHA = path.resolve("/work/alpha")
let dir: string

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-changes-"))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

// Real git on Windows is slow under parallel test load.
const REAL_GIT_MS = 30_000
const IDENTITY =["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false"]

// Plain git for building the fixture repos (no repo config to guard against; one spawn per call).
const execGit = promisify(execFile)
async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await execGit("git", ["-C", cwd, ...args], { windowsHide: true })
  return stdout.trim()
}

// A repo on main with two files, and a worktree on its own branch.
async function repoWithWorktree(): Promise<{ repo: string; worktree: string }> {
  const repo = path.join(dir, "shop")
  await mkdir(repo, { recursive: true })
  await git(repo, "init", "--quiet", "--initial-branch=main")
  await writeFile(path.join(repo, "keep.txt"), "one\ntwo\nthree\n")
  await writeFile(path.join(repo, "old.txt"), "alpha\nbeta\ngamma\ndelta\n")
  await writeFile(path.join(repo, "gone.txt"), "bye\n")
  await git(repo, "add", ".")
  await git(repo, ...IDENTITY, "commit", "--quiet", "-m", "first")
  const worktree = path.join(dir, "wt")
  await git(repo, "worktree", "add", "--quiet", "-b", "worktree-fixer", worktree)
  return { repo, worktree }
}

// A worktree branch with a commit, uncommitted and untracked changes, and main moved on after it.
async function changedWorktree(): Promise<{ repo: string; folder: string }> {
  const { repo, worktree } = await repoWithWorktree()
  await writeFile(path.join(worktree, "keep.txt"), "one\nTWO\nthree\nfour\n")
  await git(worktree, "mv", "old.txt", "new.txt")
  await git(worktree, ...IDENTITY, "commit", "--quiet", "-m", "Rename old to new")
  await git(worktree, "rm", "--quiet", "gone.txt")
  await mkdir(path.join(worktree, "notes"))
  await writeFile(path.join(worktree, "notes", "todo.md"), "a\nb")
  await writeFile(path.join(worktree, "pic.bin"), Buffer.from([1, 0, 2]))
  // main moves on; the base stays where the branch left it.
  await writeFile(path.join(repo, "later.txt"), "x\n")
  await git(repo, "add", "later.txt")
  await git(repo, ...IDENTITY, "commit", "--quiet", "-m", "later on main")
  const folder = await createChangesReader().locate({ paneId: "p", name: "fixer", repo, branch: "worktree-fixer", base: "main" }, repo)
  expect(folder).not.toBeNull()
  return { repo, folder: folder ?? "" }
}

// Split in two: each diff re-lists the repo, and every git call costs a process start on Windows.
test("lists committed, uncommitted and untracked changes against the merge-base with main", async () => {
  const { repo, folder } = await changedWorktree()
  const changes = await createChangesReader().list(folder, "main")
  expect(changes?.branch).toBe("worktree-fixer")
  expect(changes?.base.ref).toBe("main")
  expect(changes?.base.sha).toBe(await git(repo, "rev-parse", "HEAD~"))
  expect(changes?.commits.map((commit) => commit.subject)).toEqual(["Rename old to new"])
  expect(changes?.files).toEqual([
    { path: "gone.txt", oldPath: null, status: "deleted", added: 0, removed: 1, binary: false, untracked: false },
    { path: "keep.txt", oldPath: null, status: "modified", added: 2, removed: 1, binary: false, untracked: false },
    { path: "new.txt", oldPath: "old.txt", status: "renamed", added: 0, removed: 0, binary: false, untracked: false },
    { path: "notes/todo.md", oldPath: null, status: "added", added: 2, removed: 0, binary: false, untracked: true },
    { path: "pic.bin", oldPath: null, status: "added", added: null, removed: null, binary: true, untracked: true },
  ])
}, REAL_GIT_MS)

test("diffs only the files git listed: text, untracked, binary; anything else is not found", async () => {
  const { folder } = await changedWorktree()
  const reader = createChangesReader()
  const diff = await reader.diff(folder, "keep.txt", "main")
  expect(diff).toMatchObject({ path: "keep.txt", binary: false, cut: false })
  expect(diff !== "not_found" && diff?.text).toContain("-two\n+TWO\n")
  expect(await reader.diff(folder, "notes/todo.md", "main")).toEqual({ path: "notes/todo.md", binary: false, cut: false, text: "--- /dev/null\n+++ b/notes/todo.md\n@@ -0,0 +1,2 @@\n+a\n+b\n\\ No newline at end of file\n" })
  expect(await reader.diff(folder, "pic.bin", "main")).toEqual({ path: "pic.bin", binary: true, cut: false, text: "" })
  // Only paths git listed: anything else is refused before git runs.
  expect(await reader.diff(folder, "../shop/keep.txt", "main")).toBe("not_found")
  expect(await reader.diff(folder, "README.md", "main")).toBe("not_found")
}, REAL_GIT_MS)

test("a worktree that is gone, a folder outside git and a share have no checkout", async () => {
  const { repo } = await repoWithWorktree()
  const reader = createChangesReader()
  expect(await reader.locate({ paneId: "p", name: "x", repo, branch: "worktree-other", base: "main" }, repo)).toBeNull()
  expect(await reader.locate(null, "\\\\server\\share\\repo")).toBeNull()
  expect(await reader.locate(null, "relative/path")).toBeNull()
  const plain = path.join(dir, "plain")
  await mkdir(plain)
  expect(await reader.list(plain, null)).toBeNull()
}, REAL_GIT_MS)

test("with no default branch the base falls back to the commit before HEAD", async () => {
  const repo = path.join(dir, "solo")
  await mkdir(repo)
  await git(repo, "init", "--quiet", "--initial-branch=trunk")
  await writeFile(path.join(repo, "a.txt"), "1\n")
  await git(repo, "add", ".")
  await git(repo, ...IDENTITY, "commit", "--quiet", "-m", "one")
  await writeFile(path.join(repo, "a.txt"), "1\n2\n")
  await git(repo, ...IDENTITY, "commit", "--quiet", "-am", "two")
  const changes = await createChangesReader().list(repo, null)
  expect(changes?.base).toEqual({ ref: null, sha: await git(repo, "rev-parse", "HEAD~") })
  expect(changes?.commits.map((commit) => commit.subject)).toEqual(["two"])
  expect(changes?.files).toMatchObject([{ path: "a.txt", added: 1, removed: 0 }])
}, REAL_GIT_MS)

test("every git call is read-only and turns off what could run a program", async () => {
  const calls: string[][] = []
  const fake: BoundedGitRunner = async (_cwd, args) => {
    calls.push(args)
    const command = args.find((arg) => !arg.startsWith("-") && !arg.includes("="))
    if (command === "rev-parse") return { code: 0, stdout: `${ALPHA}\n`, truncated: false }
    if (command === "merge-base") return { code: 0, stdout: "abc\n", truncated: false }
    return { code: 0, stdout: "", truncated: false }
  }
  await createChangesReader({ git: fake }).list(ALPHA, "main")
  const commands = calls.map((args) => args.find((arg) => !arg.startsWith("-") && !arg.includes("=")))
  expect(new Set(commands)).toEqual(new Set(["rev-parse", "symbolic-ref", "merge-base", "diff", "status", "log"]))
  for (const args of calls) {
    expect(args.slice(0, 7)).toEqual(["-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", "-c", "core.quotePath=false", "--no-optional-locks"])
    if (args.includes("diff")) expect(args).toEqual(expect.arrayContaining(["--no-ext-diff", "--no-textconv", "--ignore-submodules=dirty"]))
    if (args.includes("status")) expect(args).toContain("--ignore-submodules=dirty")
    if (args.includes("log")) expect(args).toContain("--no-show-signature")
  }
})

test("a big diff is cut on a whole line and says so", async () => {
  const fake: BoundedGitRunner = async (_cwd, args, max) => {
    if (args.includes("rev-parse")) return { code: 0, stdout: `${ALPHA}\n`, truncated: false }
    if (args.includes("merge-base")) return { code: 0, stdout: "abc\n", truncated: false }
    if (args.includes("--name-status")) return { code: 0, stdout: "M\0big.txt\0", truncated: false }
    if (args.includes("--numstat")) return { code: 0, stdout: "9\t9\tbig.txt\0", truncated: false }
    if (args.includes("diff")) return { code: 0, stdout: "line\n".repeat(10).slice(0, Math.min(max, 23)), truncated: true }
    return { code: 0, stdout: "", truncated: false }
  }
  const diff = await createChangesReader({ git: fake }).diff(ALPHA, "big.txt", null)
  expect(diff).toEqual({ path: "big.txt", binary: false, cut: true, text: "line\n".repeat(4) })
})
