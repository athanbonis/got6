import { mkdir, mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import type { GitRunner } from "../../src/server/core/git.js"
import { ensureRepo, repoPresent, repoTarget } from "../../src/server/repos/managedRepo.js"

const SPEC = { org: "acme", repo: "shop" }
let root: string

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "got6-present-"))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

// Never runs git.
function fakeGit(origin: string | null, cloneStderr = ""): GitRunner {
  return async (_cwd, args) => {
    if (args[0] === "remote") return origin === null ? { code: 2, stdout: "", stderr: "no remote" } : { code: 0, stdout: `${origin}\n`, stderr: "" }
    if (args[0] === "clone") return { code: 128, stdout: "", stderr: cloneStderr }
    return { code: 0, stdout: "", stderr: "" }
  }
}

test("a failed clone returns git's stderr", async () => {
  const failed = await ensureRepo(root, SPEC, fakeGit(null, "fatal: Filename too long"), () => undefined)
  expect(failed).toEqual({ ok: false, error: "clone_failed", stderr: "fatal: Filename too long" })
})

test("repoPresent is true only for a reusable checkout of the same repo", async () => {
  expect(await repoPresent(root, SPEC, fakeGit(null))).toBe(false)
  await mkdir(path.join(repoTarget(root, SPEC), ".git"), { recursive: true })
  expect(await repoPresent(root, SPEC, fakeGit("https://github.com/acme/shop.git"))).toBe(true)
  expect(await repoPresent(root, SPEC, fakeGit("https://github.com/other/shop.git"))).toBe(false)
})
