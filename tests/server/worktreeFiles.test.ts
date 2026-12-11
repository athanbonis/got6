import { existsSync } from "node:fs"
import { mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { runGit } from "../../src/server/core/git.js"
import { BLOCK_END, BLOCK_START } from "../../src/server/worktrees/worktreeInclude.js"
import {
  addWorktree,
  copyableProblem,
  copyIntoWorktree,
  includedFiles,
  isRepoTop,
  mainCheckout,
  MAX_SETUP_FILE_BYTES,
  saveIncludeFiles,
  suggestFiles,
  unlistableFile,
} from "../../src/server/worktrees/worktreeFiles.js"
import { makeTempDir } from "./tempDir.js"

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

// Temp repos only.
const INCLUDE = ".worktreeinclude"
let dir: string
let repo: string

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runGit(cwd, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args])
  if (result.code !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`)
  return result.stdout
}

beforeEach(async () => {
  dir = await makeTempDir("got6-wtfiles-")
  repo = path.join(dir, "repo")
  await git(dir, "init", "-b", "main", repo)
  await writeFile(path.join(repo, ".gitignore"), ".env*\n.npmrc\nbig.bin\nsecrets/\nnode_modules/\n")
  await writeFile(path.join(repo, ".prettierrc"), "{}")
  await git(repo, "add", ".gitignore", ".prettierrc")
  await git(repo, "commit", "-m", "init")
  await writeFile(path.join(repo, ".env"), "A=1")
  await writeFile(path.join(repo, ".env.local"), "B=2")
  await writeFile(path.join(repo, ".npmrc"), "x")
  await writeFile(path.join(repo, ".untracked"), "not ignored")
  await mkdir(path.join(repo, "apps", "web"), { recursive: true })
  await writeFile(path.join(repo, "apps", "web", ".env"), "C=3")
  await mkdir(path.join(repo, "secrets"))
  await writeFile(path.join(repo, "secrets", "key"), "k")
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

test("suggests ignored dotfiles at the top and .env files in apps", async () => {
  expect(await suggestFiles(repo, INCLUDE, runGit)).toEqual([".env", ".env.local", ".npmrc", "apps/web/.env"])
})

test("only ignored regular files inside the home may be listed", async () => {
  expect(await unlistableFile(repo, [".env", "apps/web/.env", "secrets/key"], runGit)).toBeNull()
  expect(await unlistableFile(repo, [".env", ".prettierrc"], runGit)).toBe(".prettierrc")
  expect(await unlistableFile(repo, [".untracked"], runGit)).toBe(".untracked")
  expect(await unlistableFile(repo, ["secrets"], runGit)).toBe("secrets")
  expect(await unlistableFile(repo, [".env.missing"], runGit)).toBe(".env.missing")
  await writeFile(path.join(repo, "big.bin"), Buffer.alloc(MAX_SETUP_FILE_BYTES + 1))
  expect(await copyableProblem(repo, "big.bin")).toBe("too large")
})

test("a link out of the home is refused", async () => {
  const outside = path.join(dir, "outside")
  await mkdir(outside)
  await writeFile(path.join(outside, "key"), "x")
  try {
    await symlink(outside, path.join(repo, "node_modules"), "junction")
  } catch {
    return
  }
  expect(await copyableProblem(repo, "node_modules/key")).toBe("outside the home")
})

test("a new include file holds only Got6's block and is kept out of git status", async () => {
  await saveIncludeFiles(repo, INCLUDE, [".env", "apps/web/.env"], runGit)
  expect(await readFile(path.join(repo, INCLUDE), "utf8")).toBe(`${BLOCK_START}\n/.env\n/apps/web/.env\n${BLOCK_END}\n`)
  expect(await readFile(path.join(repo, ".git", "info", "exclude"), "utf8")).toContain(`/${INCLUDE}`)
  expect(await git(repo, "status", "--porcelain")).not.toContain(INCLUDE)
  expect(await includedFiles(repo, INCLUDE, runGit)).toEqual([".env", "apps/web/.env"])

  await saveIncludeFiles(repo, INCLUDE, [], runGit)
  expect(existsSync(path.join(repo, INCLUDE))).toBe(false)
})

test("the owner's include file keeps their lines", async () => {
  await writeFile(path.join(repo, INCLUDE), "secrets/\n")
  await git(repo, "add", INCLUDE)
  await git(repo, "commit", "-m", "include")
  await saveIncludeFiles(repo, INCLUDE, [".npmrc"], runGit)
  expect(await readFile(path.join(repo, INCLUDE), "utf8")).toBe(`secrets/\n\n${BLOCK_START}\n/.npmrc\n${BLOCK_END}\n`)
  expect((await includedFiles(repo, INCLUDE, runGit)).sort()).toEqual([".npmrc", "secrets/key"])
  await saveIncludeFiles(repo, INCLUDE, [], runGit)
  expect(await readFile(path.join(repo, INCLUDE), "utf8")).toBe("secrets/\n")
})

test("Got6 makes the worktree like the agent would and copies without overwriting", async () => {
  expect(await isRepoTop(repo, runGit)).toBe(true)
  expect(await isRepoTop(path.join(repo, "apps"), runGit)).toBe(false)
  const folder = path.join(repo, ".claude", "worktrees", "fixer")
  expect(await addWorktree(repo, folder, "worktree-fixer", runGit)).toBe(true)
  expect((await git(folder, "branch", "--show-current")).trim()).toBe("worktree-fixer")
  expect(path.resolve(await mainCheckout(folder, runGit) ?? "").toLowerCase()).toBe(path.resolve(repo).toLowerCase())
  await writeFile(path.join(folder, ".npmrc"), "theirs")
  const result = await copyIntoWorktree(repo, folder, [".env", "apps/web/.env", ".npmrc"])
  expect(result).toEqual({ copied: 2, skipped: [".npmrc"] })
  expect(await readFile(path.join(folder, "apps", "web", ".env"), "utf8")).toBe("C=3")
  expect(await readFile(path.join(folder, ".npmrc"), "utf8")).toBe("theirs")
  // The branch already exists: git refuses, nothing is changed.
  expect(await addWorktree(repo, path.join(repo, ".claude", "worktrees", "again"), "worktree-fixer", runGit)).toBe(false)

  // Copied files are ignored, so the usual cleanup removes the worktree with them, no force needed.
  await rm(path.join(folder, ".npmrc"))
  await git(repo, "worktree", "remove", folder)
  expect(existsSync(folder)).toBe(false)
})
