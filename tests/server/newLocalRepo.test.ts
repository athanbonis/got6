import { existsSync } from "node:fs"
import { mkdir, readdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { beforeEach, expect, test, vi } from "vitest"
import { runGit, type GitRunner } from "../../src/server/core/git.js"
import { createLocalRepo, newRepoTarget } from "../../src/server/repos/newLocalRepo.js"
import { makeTempDir } from "./tempDir.js"

// A new local repo for a space: git init and one empty commit, never over an existing folder, and a plain no_git without git.
vi.setConfig({ testTimeout: 30_000 })

let root: string
const found = async () => true

beforeEach(async () => {
  root = path.join(await makeTempDir("got6-new-repo-"), "Got6")
})

test("makes <root>/repos/<slug> with one empty commit and a clean tree", async () => {
  const made = await createLocalRepo({ root, git: runGit, gitFound: found }, "Billing API")
  const target = path.join(root, "repos", "billing-api")
  expect(made).toEqual({ ok: true, path: target })
  const log = await runGit(target, ["log", "--format=%s"])
  expect(log.stdout.trim().split("\n")).toEqual(["First commit"])
  expect((await runGit(target, ["status", "--porcelain"])).stdout).toBe("")
  expect(await readdir(target)).toEqual([".git"])
})

test("a folder that is already a repo is offered to attach, and left as it was", async () => {
  const first = await createLocalRepo({ root, git: runGit, gitFound: found }, "web")
  expect(first.ok).toBe(true)
  const again = await createLocalRepo({ root, git: runGit, gitFound: found }, "web")
  expect(again).toEqual({ ok: false, error: "exists_repo", path: newRepoTarget(root, "web") })
  expect((await runGit(newRepoTarget(root, "web"), ["rev-list", "--count", "HEAD"])).stdout.trim()).toBe("1")
})

test("an existing folder without .git is refused and never written to", async () => {
  const target = newRepoTarget(root, "notes")
  await mkdir(target, { recursive: true })
  await writeFile(path.join(target, "todo.txt"), "keep me")
  expect(await createLocalRepo({ root, git: runGit, gitFound: found }, "notes")).toEqual({ ok: false, error: "exists" })
  expect(await readdir(target)).toEqual(["todo.txt"])
})

test("without git it says no_git and makes nothing", async () => {
  const git = vi.fn<GitRunner>()
  expect(await createLocalRepo({ root, git, gitFound: async () => false }, "web")).toEqual({ ok: false, error: "no_git" })
  expect(git).not.toHaveBeenCalled()
  expect(existsSync(path.join(root, "repos"))).toBe(false)
})

test("a bad name is refused before anything; a failed git removes the folder it made", async () => {
  expect(await createLocalRepo({ root, git: runGit, gitFound: found }, "  ")).toEqual({ ok: false, error: "bad_name" })
  expect(await createLocalRepo({ root, git: runGit, gitFound: found }, 42)).toEqual({ ok: false, error: "bad_name" })
  const failing: GitRunner = async () => ({ code: 1, stdout: "", stderr: "boom" })
  expect(await createLocalRepo({ root, git: failing, gitFound: found }, "web")).toEqual({ ok: false, error: "init_failed" })
  expect(existsSync(newRepoTarget(root, "web"))).toBe(false)
})
