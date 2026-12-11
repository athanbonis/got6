import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import type { GitResult, GitRunner } from "../../src/server/core/git.js"
import { cloneErrorOf, ensureRepo, isReallyInsideAnyRoot, repoTarget, resolveManagedRoot, reuseDecision, usesWorktree } from "../../src/server/repos/managedRepo.js"
import { isInsideRoot } from "../../src/server/core/folders.js"

const SPEC = { org: "acme", repo: "shop" }
const OK: GitResult = { code: 0, stdout: "", stderr: "" }

let root: string
let calls: { cwd: string; args: string[] }[]

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "got6-managed-"))
  calls = []
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

// Never runs git: a clone makes the folder with a .git inside, like the real one.
function fakeGit(options: { origin?: string; clone?: GitResult } = {}): GitRunner {
  return async (cwd, args) => {
    calls.push({ cwd, args })
    if (args[0] === "remote") return options.origin === undefined ? { code: 2, stdout: "", stderr: "error: No such remote 'origin'" } : { ...OK, stdout: `${options.origin}\n` }
    if (args[0] === "clone") {
      const result = options.clone ?? OK
      const target = args[args.length - 1] ?? ""
      await mkdir(path.join(target, ".git"), { recursive: true })
      return result
    }
    return OK
  }
}

test("resolveManagedRoot: ~/Got6 unless GOT6_WORKSPACE says otherwise", () => {
  expect(resolveManagedRoot({}, "C:/Users/ada")).toBe(path.join("C:/Users/ada", "Got6"))
  expect(resolveManagedRoot({ GOT6_WORKSPACE: "  " }, "C:/Users/ada")).toBe(path.join("C:/Users/ada", "Got6"))
  expect(resolveManagedRoot({ GOT6_WORKSPACE: "D:/code" }, "C:/Users/ada")).toBe(path.resolve("D:/code"))
})

test("usesWorktree: always inside Got6's folder when the kind supports it, else only when asked", () => {
  expect(usesWorktree(false, true, "C:/M/acme/shop", "C:/M")).toBe(true)
  expect(usesWorktree(false, true, "C:/M/projects/notes", "C:/M")).toBe(true)
  expect(usesWorktree(false, false, "C:/M/acme/shop", "C:/M")).toBe(false)
  expect(usesWorktree(false, true, "C:/work/shop", "C:/M")).toBe(false)
  expect(usesWorktree(false, true, "C:/M/acme/shop", undefined)).toBe(false)
  expect(usesWorktree(true, true, "C:/work/shop", "C:/M")).toBe(true)
})

test("repoTarget and isInsideRoot", () => {
  expect(repoTarget("C:/M", SPEC)).toBe(path.join("C:/M", "acme", "shop"))
  expect(isInsideRoot("C:/M", "C:/M/acme/shop")).toBe(true)
  expect(isInsideRoot("C:/M", "C:/M/acme/shop/.claude/worktrees/fixer")).toBe(true)
  expect(isInsideRoot("C:/M", "C:/M")).toBe(false)
  expect(isInsideRoot("C:/M", "C:/Got6x/acme")).toBe(false)
  expect(isInsideRoot("C:/M", "C:/M/../other")).toBe(false)
})

test("reuseDecision: clone when missing, reuse the same remote, refuse anything else", () => {
  expect(reuseDecision({ kind: "missing" }, SPEC)).toBe("clone")
  expect(reuseDecision({ kind: "repo", remote: "https://github.com/acme/shop.git" }, SPEC)).toBe("reuse")
  expect(reuseDecision({ kind: "repo", remote: "git@github.com:Acme/Shop.git" }, SPEC)).toBe("reuse")
  expect(reuseDecision({ kind: "repo", remote: "https://github.com/evil/shop.git" }, SPEC)).toBe("refuse")
  expect(reuseDecision({ kind: "repo", remote: "https://gitlab.com/acme/shop.git" }, SPEC)).toBe("refuse")
  expect(reuseDecision({ kind: "repo", remote: null }, SPEC)).toBe("refuse")
  expect(reuseDecision({ kind: "other" }, SPEC)).toBe("refuse")
})

test("cloneErrorOf: sign-in problems apart from other failures", () => {
  for (const stderr of [
    "fatal: Authentication failed for 'https://github.com/acme/shop.git/'",
    "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
    "remote: Repository not found.\nfatal: repository 'https://github.com/acme/shop.git/' not found",
    "git@github.com: Permission denied (publickey).",
    "fatal: unable to access '...': The requested URL returned error: 403",
  ]) {
    expect(cloneErrorOf(stderr)).toBe("auth")
  }
  expect(cloneErrorOf("fatal: unable to access '...': Could not resolve host: github.com")).toBe("clone_failed")
})

test("ensureRepo clones into <root>/<org>/<repo> with an argument list and no options from the input", async () => {
  const result = await ensureRepo(root, SPEC, fakeGit())
  const target = path.join(root, "acme", "shop")
  expect(result).toEqual({ ok: true, path: target, cloned: true })
  expect(calls).toEqual([{ cwd: path.join(root, "acme"), args: ["clone", "-c", "core.longpaths=true", "--", "https://github.com/acme/shop.git", path.join(root, "acme", ".shop~cloning")] }])
  expect(await readdir(path.join(root, "acme"))).toEqual(["shop"])
})

test("ensureRepo reuses an earlier clone of the same repo without cloning", async () => {
  await mkdir(path.join(root, "acme", "shop", ".git"), { recursive: true })
  const result = await ensureRepo(root, SPEC, fakeGit({ origin: "https://github.com/acme/shop.git" }))
  expect(result).toEqual({ ok: true, path: path.join(root, "acme", "shop"), cloned: false })
  expect(calls.map((call) => call.args[0])).toEqual(["remote"])
})

test("ensureRepo refuses a folder with another remote, no remote, or no repo, and leaves it alone", async () => {
  const target = path.join(root, "acme", "shop")
  await mkdir(path.join(target, ".git"), { recursive: true })
  await writeFile(path.join(target, "keep.txt"), "mine")
  expect(await ensureRepo(root, SPEC, fakeGit({ origin: "https://github.com/someone/else.git" }))).toEqual({ ok: false, error: "other_remote" })
  expect(await ensureRepo(root, SPEC, fakeGit())).toEqual({ ok: false, error: "other_remote" })
  await rm(path.join(target, ".git"), { recursive: true })
  expect(await ensureRepo(root, SPEC, fakeGit({ origin: "https://github.com/acme/shop.git" }))).toEqual({ ok: false, error: "other_remote" })
  expect(calls.some((call) => call.args[0] === "clone")).toBe(false)
  expect((await readdir(target)).sort()).toEqual(["keep.txt"])
})

test("ensureRepo clones into an empty folder left behind", async () => {
  await mkdir(path.join(root, "acme", "shop"), { recursive: true })
  const result = await ensureRepo(root, SPEC, fakeGit())
  expect(result).toMatchObject({ ok: true, cloned: true })
  expect(await readdir(path.join(root, "acme", "shop"))).toEqual([".git"])
})

test("a failed clone says why and leaves nothing behind", async () => {
  const logged: string[] = []
  const log = (line: string): void => void logged.push(line)
  const denied = await ensureRepo(root, SPEC, fakeGit({ clone: { code: 128, stdout: "", stderr: "fatal: Authentication failed" } }), log)
  expect(denied).toMatchObject({ ok: false, error: "auth" })
  const broken = await ensureRepo(root, SPEC, fakeGit({ clone: { code: 128, stdout: "", stderr: "error: unable to create file a/b.cs: Filename too long\nfatal: early EOF\n" } }), log)
  expect(broken).toMatchObject({ ok: false, error: "clone_failed" })
  expect(await readdir(path.join(root, "acme"))).toEqual([])
  expect(logged).toEqual(["Clone of acme/shop failed: fatal: Authentication failed", "Clone of acme/shop failed: error: unable to create file a/b.cs: Filename too long / fatal: early EOF"])
})

test("isReallyInsideAnyRoot checks every given root", async () => {
  const now = path.join(root, "Got6")
  const shop = path.join(now, "acme", "shop")
  await mkdir(shop, { recursive: true })
  expect(await isReallyInsideAnyRoot([now], shop)).toBe(true)
  expect(await isReallyInsideAnyRoot([undefined], shop)).toBe(false)
})
