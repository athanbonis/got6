import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import Fastify from "fastify"
import { afterAll, beforeAll, expect, test } from "vitest"
import { registerCommitCheckRoutes, existingCommits, foldersHolding } from "../../src/server/repos/commitCheckRoutes.js"
import type { GitRunner } from "../../src/server/core/git.js"

// A real throwaway repo under TMPDIR; git is run by an argument array, as the server does.
const git: GitRunner = async (cwd, args) => {
  try {
    return { code: 0, stdout: execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }), stderr: "" }
  } catch {
    return { code: 1, stdout: "", stderr: "" }
  }
}
let dir = ""
let head = ""
beforeAll(() => {
  dir = mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), "commit-check-"))
  const run = (...args: string[]): string => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8" })
  run("init", "-q")
  writeFileSync(path.join(dir, "a"), "a")
  run("add", "a")
  run("commit", "-q", "-m", "one")
  head = run("rev-parse", "HEAD").trim()
  run("remote", "add", "origin", "git@github.com:Acme/Thing.git")
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

test("only hashes that are commits in the folder are found, and answers are kept", async () => {
  const cache = new Map<string, number | true>()
  const short = head.slice(0, 7)
  expect(await existingCommits([dir], [short, "abc1234", head], git, cache, () => 0)).toEqual([short, head])
  const calls: string[][] = []
  const counting: GitRunner = (cwd, args) => (calls.push(args), git(cwd, args))
  expect(await existingCommits([dir], [short, "abc1234"], counting, cache, () => 1)).toEqual([short])
  expect(calls).toEqual([])
  expect(await existingCommits([dir], ["abc1234"], counting, cache, () => 31_000)).toEqual([])
  expect(calls).toHaveLength(1)
})

test("a folder holds a repo by its attached github name, or by its origin", async () => {
  expect(await foldersHolding("acme/thing", [{ path: "/x", github: "Acme/Thing" }, { path: "/y", github: "o/other" }], null, git)).toEqual(["/x"])
  expect(await foldersHolding("acme/thing", [], dir, git)).toEqual([dir])
  expect(await foldersHolding("acme/other", [], dir, git)).toEqual([])
  expect(await foldersHolding("acme/thing", [], null, git)).toEqual([])
})

test("the route answers found hashes, 400 for a bad query, 404 for an unknown space", async () => {
  const app = Fastify()
  registerCommitCheckRoutes(app, { poller: { current: () => ({ spaces: [{ id: "s1" }] }) as never }, git, foldersOf: async () => [dir] })
  const short = head.slice(0, 7)
  const ok = await app.inject({ url: `/api/spaces/s1/commits?repo=Acme/Thing&h=${short},abc1234` })
  expect(ok.json()).toEqual({ found: [short] })
  expect((await app.inject({ url: "/api/spaces/s1/commits?repo=Acme/Thing&h=--help" })).statusCode).toBe(400)
  expect((await app.inject({ url: "/api/spaces/s1/commits?repo=bad&h=abc1234" })).statusCode).toBe(400)
  expect((await app.inject({ url: "/api/spaces/s1/commits?repo=Acme/Thing" })).statusCode).toBe(400)
  expect((await app.inject({ url: "/api/spaces/nope/commits?repo=Acme/Thing&h=abc1234" })).statusCode).toBe(404)
  await app.close()
})
