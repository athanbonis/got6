import { existsSync } from "node:fs"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { makeTempDir } from "./tempDir.js"
import path from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { createDeferredWorktrees, MAIN_CHECKOUT_DENIED, type DeferredWorktreeDeps } from "../../src/server/worktrees/deferredWorktree.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { runGit } from "../../src/server/core/git.js"
import { createWorktreeCleaner } from "../../src/server/worktrees/worktreeCleanup.js"
import { createMemoryWorktreeRecords, type WorktreeRecord, type WorktreeRecords } from "../../src/server/worktrees/worktreeRecords.js"
import { createSetupGate } from "../../src/server/worktrees/worktreeSetupRun.js"

// Real git on Windows is slow; each test makes a few repos.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

type Agent = EngineSnapshot["agents"][number]
const AGENT: Agent = { paneId: "w1:p9", tabId: "w1:t9", workspaceId: "w1", name: "fixer", agentType: "claude", status: "working", sessionId: "s1", cwd: "" }

let dir: string
let repo: string
let lib: string
let records: WorktreeRecords
let notes: string[]
let ran: { command: string; cwd: string }[]
let command: string

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runGit(cwd, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args])
  if (result.code !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`)
  return result.stdout
}

async function newRepo(name: string): Promise<string> {
  const folder = path.join(dir, name)
  await git(dir, "init", "-b", "main", folder)
  await writeFile(path.join(folder, ".gitignore"), ".env\n.claude/\n")
  await writeFile(path.join(folder, ".worktreeinclude"), ".env\n")
  await writeFile(path.join(folder, ".env"), `SECRET=${name}`)
  await git(folder, "add", ".gitignore", ".worktreeinclude")
  await git(folder, "commit", "-m", "start")
  return folder
}

function deps(): DeferredWorktreeDeps {
  return {
    findAgent: (paneId) => (paneId === AGENT.paneId ? AGENT : undefined),
    spaceOf: () => ({ id: "w1", label: "alpha" }),
    worktrees: records,
    worktreeCleaner: createWorktreeCleaner(runGit),
    git: runGit,
    gate: createSetupGate(),
    run: async (text, cwd) => {
      ran.push({ command: text, cwd })
      return { code: 0, timedOut: false, ms: 1200, tail: "" }
    },
    redact: (text) => text,
    addNote: async (_source, text) => {
      notes.push(text)
    },
    commandOf: () => command,
    extraReposOf: () => [lib],
    now: () => 4242,
  }
}

const deferredRecord = (): WorktreeRecord => ({ paneId: AGENT.paneId, name: "fixer", repo, branch: "worktree-fixer", base: "main", deferred: { addDirs: [lib] } })
const worktreeOf = (top: string) => path.join(top, ".claude", "worktrees", "fixer")

// What EnterWorktree does: a new branch in .claude/worktrees/<name>.
async function enterWorktree(): Promise<string> {
  const folder = worktreeOf(repo)
  await git(repo, "worktree", "add", "-b", "worktree-fixer", folder, "main")
  return folder
}

beforeEach(async () => {
  dir = await makeTempDir("got6-deferred-")
  repo = await newRepo("shop")
  lib = await newRepo("lib")
  records = createMemoryWorktreeRecords()
  notes = []
  ran = []
  command = ""
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

test("the guard leaves alone an agent that did not start in the main checkout", async () => {
  await records.started(AGENT.paneId, { ...deferredRecord(), deferred: undefined })
  const deferred = createDeferredWorktrees(deps())
  expect(await deferred.guard(AGENT.paneId, repo, { kind: "edit", path: "a.ts" })).toBeNull()
  expect(await deferred.guard("w9:p9", repo, { kind: "edit", path: "a.ts" })).toBeNull()
})

test("in the main checkout: reads run, writes are denied with how to enter; in the worktree they run, but main checkouts stay off limits", async () => {
  await records.started(AGENT.paneId, deferredRecord())
  const deferred = createDeferredWorktrees(deps())
  const denied = await deferred.guard(AGENT.paneId, repo, { kind: "edit", path: "src/new.ts" })
  expect(denied).toContain('call EnterWorktree with name "fixer"')
  expect(await deferred.guard(AGENT.paneId, repo, { kind: "command", shell: "bash", command: "git status && ls" })).toBeNull()
  expect(await deferred.guard(AGENT.paneId, repo, { kind: "command", shell: "bash", command: "npm install" })).toContain("EnterWorktree")

  const folder = await enterWorktree()
  expect(await deferred.guard(AGENT.paneId, folder, { kind: "edit", path: "src/new.ts" })).toBeNull()
  expect(await deferred.guard(AGENT.paneId, folder, { kind: "command", shell: "bash", command: "npm install" })).toBeNull()
  expect(await deferred.guard(AGENT.paneId, folder, { kind: "edit", path: path.join(repo, "readme.md") })).toBe(MAIN_CHECKOUT_DENIED)
  expect(await deferred.guard(AGENT.paneId, folder, { kind: "edit", path: path.join(lib, "index.ts") })).toBe(MAIN_CHECKOUT_DENIED)
  expect(await deferred.guard(AGENT.paneId, folder, { kind: "edit", path: path.join(worktreeOf(lib), "index.ts") })).toBeNull()
})

test("entering sets the worktree up once: copies, extra worktrees, the setup command, the record", async () => {
  command = "make setup"
  await records.started(AGENT.paneId, deferredRecord())
  const deferred = createDeferredWorktrees(deps())
  const folder = await enterWorktree()
  const [first, second] = await Promise.all([deferred.enter(AGENT.paneId, folder), deferred.enter(AGENT.paneId, folder)])
  expect(first).toBe(second)
  expect(first).toContain(`Got6 set up your worktree at ${folder}.`)
  expect(first).toContain("The space's setup command ran: Worktree set up in 1s.")
  expect(first).toContain(`- ${worktreeOf(lib)} (from ${lib})`)
  expect(ran).toEqual([{ command: "make setup", cwd: folder }])
  expect(await readFile(path.join(folder, ".env"), "utf8")).toBe("SECRET=shop")
  expect(existsSync(path.join(worktreeOf(lib), ".env"))).toBe(true)
  expect(records.find(AGENT)).toMatchObject({ enteredAt: 4242, extras: [{ repo: lib, folder: worktreeOf(lib), base: "main" }] })
  expect(notes).toEqual(["Setting up worktree…", "Worktree set up in 1s."])

  // Back again later (a resumed session): nothing is run twice, and the guard says how to get back in.
  expect(await deferred.enter(AGENT.paneId, folder)).toBe(`Back in your worktree at ${folder}.`)
  expect(ran).toHaveLength(1)
  expect(await deferred.guard(AGENT.paneId, repo, { kind: "edit", path: "a.ts" })).toContain(`call EnterWorktree with path "${folder}"`)
})

test("entering some other folder sets nothing up", async () => {
  await records.started(AGENT.paneId, deferredRecord())
  const deferred = createDeferredWorktrees(deps())
  expect(await deferred.enter(AGENT.paneId, lib)).toBe(`Got6 expected this agent's worktree at ${worktreeOf(repo)}, so it set nothing up here.`)
  expect(records.find(AGENT)?.enteredAt).toBeUndefined()
  expect(await deferred.enter("w9:p9", lib)).toBeNull()
})

test("another agent's worktree does not unlock anything", async () => {
  await records.started(AGENT.paneId, deferredRecord())
  const deferred = createDeferredWorktrees(deps())
  const other = path.join(repo, ".claude", "worktrees", "someone")
  await git(repo, "worktree", "add", "-b", "worktree-someone", other, "main")
  expect(await deferred.guard(AGENT.paneId, other, { kind: "command", shell: "bash", command: "rm -rf src" })).toContain("EnterWorktree")
  expect(await deferred.guard(AGENT.paneId, other, { kind: "edit", path: "a.ts" })).toContain("EnterWorktree")
})

test("a plain folder, or a worktree on another branch, at the expected place is not set up", async () => {
  command = "make setup"
  await records.started(AGENT.paneId, deferredRecord())
  const deferred = createDeferredWorktrees(deps())
  const folder = worktreeOf(repo)
  await mkdir(folder, { recursive: true })
  expect(await deferred.enter(AGENT.paneId, folder)).toContain("Got6 found no worktree on branch worktree-fixer")
  await rm(folder, { recursive: true, force: true })
  await git(repo, "worktree", "add", "-b", "other-branch", folder, "main")
  expect(await deferred.enter(AGENT.paneId, folder)).toContain("Got6 found no worktree on branch worktree-fixer")
  expect(ran).toEqual([])
  expect(existsSync(path.join(folder, ".env"))).toBe(false)
  expect(records.find(AGENT)?.enteredAt).toBeUndefined()
})
