import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { createAgentPrs, readOriginUrl } from "../../src/server/prs/agentPrs.js"
import type { GhResult } from "../../src/server/core/gh.js"

let root: string

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "got6-agent-prs-"))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const ORIGIN = '[remote "origin"]\n\turl = https://github.com/acme/shop.git\n'
const LIST = JSON.stringify([{ number: 12, title: "Fix cart", url: "x", state: "OPEN", isDraft: false, headRepositoryOwner: { login: "acme" } }])

test("readOriginUrl: a normal checkout and a worktree both read the main config", async () => {
  const main = path.join(root, "shop")
  await mkdir(path.join(main, ".git", "worktrees", "a1"), { recursive: true })
  await writeFile(path.join(main, ".git", "config"), ORIGIN)
  await writeFile(path.join(main, ".git", "worktrees", "a1", "commondir"), "../..\n")
  const wt = path.join(main, ".claude", "worktrees", "a1")
  await mkdir(wt, { recursive: true })
  await writeFile(path.join(wt, ".git"), `gitdir: ${path.join(main, ".git", "worktrees", "a1")}\n`)
  expect(await readOriginUrl(main)).toBe("https://github.com/acme/shop.git")
  expect(await readOriginUrl(wt)).toBe("https://github.com/acme/shop.git")
  expect(await readOriginUrl(path.join(root, "missing"))).toBeNull()
  expect(await readOriginUrl("relative/path")).toBeNull()
  expect(await readOriginUrl("\\\\server\\share\\repo")).toBeNull()
})

function fakeGh(answer: (args: string[]) => GhResult) {
  const calls: string[][] = []
  const run = async (args: string[]): Promise<GhResult> => {
    calls.push(args)
    return answer(args)
  }
  return { calls, run }
}

const ok = (stdout: string): GhResult => ({ code: 0, stdout, stderr: "", missing: false })

test("looks up in the background, caches per repo and branch, and asks again after the ttl", async () => {
  let clock = 0
  const gh = fakeGh(() => ok(LIST))
  const prs = createAgentPrs({ run: gh.run, readOrigin: async () => "https://github.com/acme/shop.git", now: () => clock, ttlMs: 1000 })
  const checkouts = [
    { cwd: "C:/a", branch: "feat/cart" },
    { cwd: "C:/b", branch: "feat/cart" },
    { cwd: "C:/c", branch: null },
  ]
  prs.refresh(checkouts)
  expect(prs.get("C:/a")).toBeUndefined()
  await prs.idle()
  expect(gh.calls).toHaveLength(1)
  expect(gh.calls[0]).toContain("acme/shop")
  expect(prs.get("C:/a")).toEqual({ number: 12, title: "Fix cart", url: "https://github.com/acme/shop/pull/12", isDraft: false })
  expect(prs.get("C:/b")?.number).toBe(12)
  expect(prs.get("C:/c")).toBeUndefined()
  prs.refresh(checkouts)
  await prs.idle()
  expect(gh.calls).toHaveLength(1)
  clock = 1000
  prs.refresh(checkouts)
  await prs.idle()
  expect(gh.calls).toHaveLength(2)
})

test("no PR is null; a failed lookup keeps what was known", async () => {
  let clock = 0
  let answer = ok("[]")
  const prs = createAgentPrs({ run: async () => answer, readOrigin: async () => "git@github.com:acme/shop.git", now: () => clock, ttlMs: 1000 })
  prs.refresh([{ cwd: "C:/a", branch: "fix" }])
  await prs.idle()
  expect(prs.get("C:/a")).toBeNull()
  answer = ok(LIST)
  clock = 1000
  prs.refresh([{ cwd: "C:/a", branch: "fix" }])
  await prs.idle()
  expect(prs.get("C:/a")?.number).toBe(12)
  answer = { code: 1, stdout: "", stderr: "HTTP 502", missing: false }
  clock = 2000
  prs.refresh([{ cwd: "C:/a", branch: "fix" }])
  await prs.idle()
  expect(prs.get("C:/a")?.number).toBe(12)
  expect(prs.needsSignIn()).toBe(false)
})

test("a checkout that is not on GitHub never runs gh", async () => {
  const gh = fakeGh(() => ok(LIST))
  const prs = createAgentPrs({ run: gh.run, readOrigin: async () => "https://gitlab.example/acme/shop.git" })
  prs.refresh([{ cwd: "C:/a", branch: "fix" }, { cwd: "C:/b", branch: "-bad" }])
  await prs.idle()
  expect(gh.calls).toEqual([])
  expect(prs.get("C:/a")).toBeUndefined()
})

test("gh missing or signed out: shows nothing, asks to sign in and stops asking for the ttl", async () => {
  let clock = 0
  let answer: GhResult = { code: 1, stdout: "", stderr: "", missing: true }
  const gh = fakeGh(() => answer)
  const prs = createAgentPrs({ run: gh.run, readOrigin: async () => "https://github.com/acme/shop", now: () => clock, ttlMs: 1000 })
  prs.refresh([{ cwd: "C:/a", branch: "fix" }, { cwd: "C:/b", branch: "other" }])
  await prs.idle()
  expect(prs.needsSignIn()).toBe(true)
  expect(prs.get("C:/a")).toBeUndefined()
  const asked = gh.calls.length
  clock = 500
  prs.refresh([{ cwd: "C:/a", branch: "fix" }, { cwd: "C:/b", branch: "other" }])
  await prs.idle()
  expect(gh.calls.length).toBe(asked)
  answer = ok("[]")
  clock = 1000
  prs.refresh([{ cwd: "C:/a", branch: "fix" }])
  await prs.idle()
  expect(prs.needsSignIn()).toBe(false)
  expect(prs.get("C:/a")).toBeNull()
})

test("runs at most maxRunning gh calls at once", async () => {
  let running = 0
  let most = 0
  const release: (() => void)[] = []
  const run = async (): Promise<GhResult> => {
    running++
    most = Math.max(most, running)
    await new Promise<void>((resolve) => release.push(resolve))
    running--
    return ok("[]")
  }
  const prs = createAgentPrs({ run, readOrigin: async () => "https://github.com/acme/shop", maxRunning: 2 })
  prs.refresh(["a", "b", "c", "d", "e"].map((branch) => ({ cwd: `C:/${branch}`, branch })))
  let finished = false
  const done = prs.idle().then(() => {
    finished = true
  })
  while (!finished) {
    await new Promise((resolve) => setTimeout(resolve, 0))
    release.shift()?.()
  }
  await done
  expect(most).toBe(2)
  expect(prs.get("C:/e")).toBeNull()
})

test("never throws, even when reading the remote or gh itself throws", async () => {
  const prs = createAgentPrs({
    run: async () => {
      throw new Error("boom")
    },
    readOrigin: async (cwd) => {
      if (cwd === "C:/x") throw new Error("boom")
      return "https://github.com/acme/shop"
    },
  })
  expect(() => prs.refresh([{ cwd: "C:/x", branch: "a" }, { cwd: "C:/y", branch: "b" }])).not.toThrow()
  await prs.idle()
  expect(prs.get("C:/x")).toBeUndefined()
  expect(prs.get("C:/y")).toBeUndefined()
})
