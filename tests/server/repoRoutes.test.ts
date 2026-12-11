import { mkdir, mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import type { GitResult, GitRunner } from "../../src/server/core/git.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { SIGNED_OUT_STATUS } from "../../src/shared/signedOut.js"
import { fakeEngine } from "./fakes.js"
import { pageHeaders, sessionHeaders } from "./session.js"

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)

let dir: string
let root: string
let app: FastifyInstance
let clones: string[][]
let cloneResult: GitResult
let release: (() => void) | null

// Never runs git or reaches GitHub.
const fakeGit: GitRunner = async (_cwd, args) => {
  if (args[0] === "remote") return { code: 0, stdout: "https://github.com/acme/shop.git\n", stderr: "" }
  if (args[0] !== "clone") return { code: 2, stdout: "", stderr: "" }
  clones.push(args)
  if (release !== null) await new Promise<void>((resolve) => (release = resolve))
  if (cloneResult.code === 0) await mkdir(path.join(args[args.length - 1] ?? "", ".git"), { recursive: true })
  return cloneResult
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-repo-routes-"))
  root = path.join(dir, "Got6")
  clones = []
  cloneResult = { code: 0, stdout: "", stderr: "" }
  release = null
  const store = await openStore(dir)
  const engine = fakeEngine()
  const poller = createPoller(engine, store)
  await poller.tick()
  app = buildApp({
    engine,
    store,
    poller,
    spaceHomes: await openSpaceHomes(dir),
    profile: await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" }),
    sessionKey: KEY,
    hookToken: "hook",
    webRoot: null,
    managed: { root, git: fakeGit },
  })
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

const clone = (repo: unknown, headers = COOKIE) => app.inject({ method: "POST", url: "/api/repos/clone", headers, payload: { repo } })

test("needs the session like every other /api route", async () => {
  expect((await clone("acme/shop", pageHeaders())).statusCode).toBe(SIGNED_OUT_STATUS)
  expect(clones).toEqual([])
})

test("clones a repo into the managed folder, then reuses it", async () => {
  const first = await clone("https://github.com/acme/shop.git")
  expect(first.statusCode).toBe(201)
  expect(first.json()).toEqual({ path: path.join(root, "acme", "shop"), cloned: true })
  expect(clones[0]?.slice(0, 5)).toEqual(["clone", "-c", "core.longpaths=true", "--", "https://github.com/acme/shop.git"])
  const again = await clone("acme/shop")
  expect(again.statusCode).toBe(200)
  expect(again.json()).toEqual({ path: path.join(root, "acme", "shop"), cloned: false })
  expect(clones).toHaveLength(1)
})

test("refuses a folder that holds another repo", async () => {
  await mkdir(path.join(root, "acme", "shed", ".git"), { recursive: true })
  const res = await clone("acme/shed")
  expect(res.statusCode).toBe(409)
  expect(res.json()).toEqual({ error: "other_remote" })
  expect(clones).toEqual([])
})

test("refuses bad specs before touching git", async () => {
  for (const repo of ["../x", "org/repo;rm", "https://gitlab.com/acme/shop", "git@github.com:acme/shop.git", "acme", "", 7, null]) {
    const res = await clone(repo)
    expect(res.statusCode, String(repo)).toBe(400)
    expect(res.json()).toEqual({ error: "bad_repo" })
  }
  expect(clones).toEqual([])
})

test("a sign-in failure says auth; another failure says clone_failed", async () => {
  cloneResult = { code: 128, stdout: "", stderr: "fatal: could not read Username for 'https://github.com': terminal prompts disabled" }
  expect((await clone("acme/secret")).json()).toEqual({ error: "auth" })
  cloneResult = { code: 128, stdout: "", stderr: "fatal: early EOF" }
  const res = await clone("acme/secret")
  expect(res.statusCode).toBe(502)
  expect(res.json()).toEqual({ error: "clone_failed" })
})

test("a second ask for a repo being cloned is refused", async () => {
  release = () => undefined
  const first = clone("acme/shop")
  // Wait until the first clone is really running, not a fixed time.
  while (clones.length === 0) await new Promise((resolve) => setTimeout(resolve, 5))
  const second = await clone("Acme/Shop")
  expect(second.statusCode).toBe(409)
  expect(second.json()).toEqual({ error: "cloning" })
  release?.()
  expect((await first).statusCode).toBe(201)
})

test("without a managed folder the route does not exist", async () => {
  await app.close()
  const store = await openStore(dir)
  const engine = fakeEngine()
  app = buildApp({
    engine,
    store,
    poller: createPoller(engine, store),
    spaceHomes: await openSpaceHomes(dir),
    profile: await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" }),
    sessionKey: KEY,
    hookToken: "hook",
    webRoot: null,
  })
  expect((await clone("acme/shop")).statusCode).toBe(404)
})
