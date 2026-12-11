import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { beforeEach, expect, test, vi } from "vitest"
import { runGit } from "../../src/server/core/git.js"
import { createImageStore } from "../../src/server/messages/images.js"
import { excludeLocally } from "../../src/server/core/localExclude.js"
import { makeTempDir } from "./tempDir.js"

vi.setConfig({ testTimeout: 60_000 })

let dir: string
let repo: string

const page = Buffer.from("<!doctype html><title>x</title><p>hi</p>")

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runGit(cwd, args)
  if (result.code !== 0) throw new Error(result.stderr)
  return result.stdout
}

beforeEach(async () => {
  dir = await makeTempDir("got6-exclude-")
  repo = path.join(dir, "repo")
  await git(dir, "init", "-b", "main", repo)
})

const excludeOf = (top: string) => readFile(path.join(top, ".git", "info", "exclude"), "utf8")

test("an HTML copy into a repo adds .superpowers/ to the clone's local exclude, once, and git then ignores it", async () => {
  const images = createImageStore(path.join(dir, "images"), { git: runGit })
  const saved = await images.save(page, "html")
  if (!saved.ok) throw new Error("save")
  expect(await images.forAgent(saved.id, "w1:p1", repo)).not.toBeNull()
  expect(await images.forAgent(saved.id, "w1:p1", repo)).not.toBeNull()
  expect((await excludeOf(repo)).match(/^\/\.superpowers\/$/gm)).toHaveLength(1)
  expect(await git(repo, "status", "--porcelain", "--untracked-files=all")).toBe("")
})

test("a folder the repo already ignores is left alone", async () => {
  await writeFile(path.join(repo, ".gitignore"), ".superpowers/\n")
  await mkdir(path.join(repo, ".superpowers"))
  const before = await excludeOf(repo).catch(() => "")
  expect(await excludeLocally(repo, ".superpowers", runGit)).toBe(false)
  expect(await excludeOf(repo).catch(() => "")).toBe(before)
})

test("a worktree writes to the main clone's exclude", async () => {
  await git(repo, "-c", "user.name=T", "-c", "user.email=t@example.invalid", "commit", "--allow-empty", "-m", "start")
  const tree = path.join(dir, "tree")
  await git(repo, "worktree", "add", "-b", "w", tree)
  expect(await excludeLocally(tree, ".superpowers", runGit)).toBe(true)
  expect(await excludeOf(repo)).toContain("/.superpowers/")
})

test("not a repo: nothing written, no error", async () => {
  const plain = path.join(dir, "plain")
  await mkdir(plain)
  expect(await excludeLocally(plain, ".superpowers", runGit)).toBe(false)
})
