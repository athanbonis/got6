import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { createChangesReader } from "../../src/server/worktrees/changesReader.js"
import type { BoundedGitRunner } from "../../src/server/core/git.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { createMemoryWorktreeRecords, type WorktreeRecords } from "../../src/server/worktrees/worktreeRecords.js"
import { fakeEngine, sampleSnapshot } from "./fakes.js"
import { pageHeaders, sessionHeaders } from "./session.js"

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
// Absolute on every platform: "C:/..." is not absolute on Mac or Linux.
const ALPHA = path.resolve("/work/alpha")
const BETA = path.resolve("/work/beta")
const WORKTREE = path.join(ALPHA, ".claude", "worktrees", "alpha")

let dir: string
let app: FastifyInstance
let records: WorktreeRecords
let calls: { cwd: string; args: string[] }[]
let reads: string[]

// Answers like git would for one worktree with a change, a rename and an untracked file.
const fakeGit: BoundedGitRunner = async (cwd, args) => {
  calls.push({ cwd, args })
  const ok = (stdout: string) => ({ code: 0, stdout, truncated: false })
  if (args.includes("worktree")) return ok(`worktree ${ALPHA}\nHEAD 1\nbranch refs/heads/main\n\nworktree ${WORKTREE}\nHEAD 2\nbranch refs/heads/worktree-alpha\n`)
  if (args.includes("--show-toplevel")) return ok(`${cwd}\n`)
  if (args.includes("--short")) return ok("worktree-alpha\n")
  if (args.includes("symbolic-ref")) return ok("refs/remotes/origin/main\n")
  if (args.includes("merge-base")) return args.includes("refs/heads/main") ? ok("base123\n") : { code: 128, stdout: "", truncated: false }
  if (args.includes("--name-status")) return ok("M\0src/a.ts\0R090\0old.ts\0new.ts\0")
  if (args.includes("--numstat")) return ok("3\t1\tsrc/a.ts\0" + "1\t1\t\0old.ts\0new.ts\0")
  if (args.includes("status")) return ok("?? notes.md\0")
  if (args.includes("log")) return ok("abc1234\x1f1700000000\x1fFirst step\0")
  if (args.includes("diff")) return ok("diff --git a/src/a.ts b/src/a.ts\n@@ -1 +1 @@\n-x\n+y\n")
  return { code: 1, stdout: "", truncated: false }
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-changes-routes-"))
  const store = await openStore(dir)
  const snap = sampleSnapshot()
  snap.agents = snap.agents.map((agent) => ({ ...agent, cwd: agent.cwd === "C:/work/beta" ? BETA : ALPHA }))
  const engine = fakeEngine(snap)
  const poller = createPoller(engine, store)
  await poller.tick()
  records = createMemoryWorktreeRecords()
  calls = []
  reads = []
  app = buildApp({
    engine,
    store,
    poller,
    spaceHomes: await openSpaceHomes(dir),
    profile: await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" }),
    sessionKey: KEY,
    hookToken: "hook",
    webRoot: null,
    worktrees: records,
    changes: createChangesReader({
      git: fakeGit,
      readHead: async (file) => {
        reads.push(file)
        return { bytes: Buffer.from("hello\n"), size: 6 }
      },
    }),
  })
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

test("lists an agent's changes from its own worktree", async () => {
  await records.started("w1:p1", { paneId: "w1:p1", name: "alpha", repo: ALPHA, branch: "worktree-alpha", base: "main" })
  const res = await app.inject({ method: "GET", url: "/api/agents/w1:p1/changes", headers: COOKIE })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({
    branch: "worktree-alpha",
    base: { ref: "main", sha: "base123" },
    files: [
      { path: "new.ts", oldPath: "old.ts", status: "renamed", added: 1, removed: 1, binary: false, untracked: false },
      { path: "notes.md", oldPath: null, status: "added", added: 1, removed: 0, binary: false, untracked: true },
      { path: "src/a.ts", oldPath: null, status: "modified", added: 3, removed: 1, binary: false, untracked: false },
    ],
    commits: [{ sha: "abc1234", subject: "First step", at: 1_700_000_000_000 }],
    truncated: false,
  })
  // Every read ran in the worktree git listed, not a folder from the request.
  expect(calls.filter((call) => !call.args.includes("worktree")).every((call) => path.resolve(call.cwd) === path.resolve(WORKTREE))).toBe(true)
  expect(reads).toEqual([path.resolve(WORKTREE, "notes.md")])
})

test("an agent without a worktree record is read in its own folder", async () => {
  const res = await app.inject({ method: "GET", url: "/api/agents/w1:p2/changes", headers: COOKIE })
  expect(res.statusCode).toBe(200)
  expect(calls[0]).toMatchObject({ cwd: BETA })
})

test("unknown agents and gone worktrees answer 404", async () => {
  expect((await app.inject({ method: "GET", url: "/api/agents/w9:p9/changes", headers: COOKIE })).json()).toEqual({ error: "not_found" })
  await records.started("w1:p1", { paneId: "w1:p1", name: "alpha", repo: ALPHA, branch: "worktree-gone", base: "main" })
  const gone = await app.inject({ method: "GET", url: "/api/agents/w1:p1/changes", headers: COOKIE })
  expect(gone.statusCode).toBe(404)
  expect(gone.json()).toEqual({ error: "no_checkout" })
})

test("a file's diff only for a path git listed", async () => {
  const one = await app.inject({ method: "GET", url: "/api/agents/w1:p1/changes/file?path=src%2Fa.ts", headers: COOKIE })
  expect(one.statusCode).toBe(200)
  expect(one.json()).toEqual({ path: "src/a.ts", binary: false, cut: false, text: "diff --git a/src/a.ts b/src/a.ts\n@@ -1 +1 @@\n-x\n+y\n" })
  const fileDiff = calls.find((call) => call.args.includes("diff") && call.args.at(-1) === "src/a.ts")
  expect(fileDiff?.args.slice(-3)).toEqual(["base123", "--", "src/a.ts"])

  const renamed = await app.inject({ method: "GET", url: "/api/agents/w1:p1/changes/file?path=new.ts", headers: COOKIE })
  expect(renamed.statusCode).toBe(200)
  expect(calls.at(-1)?.args.slice(-3)).toEqual(["--", "old.ts", "new.ts"])

  const untracked = await app.inject({ method: "GET", url: "/api/agents/w1:p1/changes/file?path=notes.md", headers: COOKIE })
  expect(untracked.json()).toEqual({ path: "notes.md", binary: false, cut: false, text: "--- /dev/null\n+++ b/notes.md\n@@ -0,0 +1 @@\n+hello\n" })

  const before = calls.length
  for (const bad of ["..%2F..%2Fetc%2Fpasswd", "C%3A%2FWindows%2Fwin.ini", "README.md", "--output%3Dx"]) {
    const res = await app.inject({ method: "GET", url: `/api/agents/w1:p1/changes/file?path=${bad}`, headers: COOKIE })
    expect(res.statusCode).toBe(404)
    expect(res.json()).toEqual({ error: "not_changed" })
  }
  // The list is read again each time, but no diff ran for those paths.
  expect(calls.slice(before).some((call) => call.args.includes("--") && call.args.at(-2) === "--")).toBe(false)
  expect((await app.inject({ method: "GET", url: "/api/agents/w1:p1/changes/file", headers: COOKIE })).statusCode).toBe(400)
})

test("both routes sit behind the session gate", async () => {
  for (const url of ["/api/agents/w1:p1/changes", "/api/agents/w1:p1/changes/file?path=src%2Fa.ts"]) {
    const res = await app.inject({ method: "GET", url, headers: pageHeaders() })
    expect(res.statusCode).toBe(403)
  }
  expect(calls).toEqual([])
})
