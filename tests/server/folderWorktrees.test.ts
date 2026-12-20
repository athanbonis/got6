import { existsSync } from "node:fs"
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { beforeEach, expect, test, vi } from "vitest"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { createMemoryFolderAgents, type FolderAgents } from "../../src/server/worktrees/folderAgents.js"
import { createFolderWorktrees, findRepo, type FolderWorktreeDeps } from "../../src/server/worktrees/folderWorktrees.js"
import type { OneAtATime } from "../../src/server/engine/freshGuard.js"
import { runGit, type GitRunner } from "../../src/server/core/git.js"
import { createMemoryRepoRecords, type RepoRecord, type RepoRecords } from "../../src/server/repos/repoRecords.js"
import { createSetupGate } from "../../src/server/worktrees/worktreeSetupRun.js"
import { makeTempDir } from "./tempDir.js"

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

type Agent = EngineSnapshot["agents"][number]

let dir: string
let space: string
let api: string
let agents: FolderAgents
let repos: RepoRecords
let apiRecord: RepoRecord
let notes: string[]
let ran: { command: string; cwd: string }[]
let gitArgs: string[][]
let busy: boolean
let agent: Agent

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

const recordingGit: GitRunner = async (cwd, args) => {
  gitArgs.push(args)
  return runGit(cwd, args)
}

function deps(overrides: Partial<FolderWorktreeDeps> = {}): FolderWorktreeDeps {
  const guard: OneAtATime = { busy: () => busy, hold: () => undefined, release: () => undefined }
  return {
    guard,
    tick: async () => ({ spaces: [{ id: "w1", label: "shop" }], agents: [agent] }),
    agents,
    repos,
    git: recordingGit,
    gate: createSetupGate(),
    run: async (command, cwd) => {
      ran.push({ command, cwd })
      return { code: 0, timedOut: false, ms: 900, tail: "" }
    },
    redact: (text) => text,
    addNote: async (_source, text) => {
      notes.push(text)
    },
    worktreeFolderOf: () => (top, name) => path.join(top, ".claude", "worktrees", name),
    includeFileOf: () => ".worktreeinclude",
    wait: async () => undefined,
    ...overrides,
  }
}

beforeEach(async () => {
  dir = await makeTempDir("got6-folder-wt-")
  space = path.join(dir, "spaces", "shop")
  await mkdir(space, { recursive: true })
  api = await newRepo("api")
  notes = []
  ran = []
  gitArgs = []
  busy = false
  agent = { paneId: "p1", tabId: "t1", workspaceId: "w1", name: "fixer", agentType: "claude", status: "working", sessionId: "s1", cwd: space }
  agents = createMemoryFolderAgents()
  await agents.started("p1", { paneId: "p1", name: "fixer", workspaceId: "w1", folder: space, worktrees: [] })
  repos = createMemoryRepoRecords()
  apiRecord = await repos.ensure(api)
  await repos.attach("w1", apiRecord.id)
  await repos.setSetup(apiRecord.id, "pnpm install")
})

test("makes the worktree on <type>/<name>, copies listed files, runs the repo's setup and records it", async () => {
  const answer = await createFolderWorktrees(deps()).make("p1", { repo: "api", type: "feat", shortName: "news-feed" })
  const folder = path.join(api, ".claude", "worktrees", "fixer")
  expect(answer).toMatchObject({ ok: true, folder, branch: "feat/news-feed" })
  expect((await git(folder, "symbolic-ref", "--short", "HEAD")).trim()).toBe("feat/news-feed")
  expect(await readFile(path.join(folder, ".env"), "utf8")).toBe("SECRET=api")
  expect(ran).toEqual([{ command: "pnpm install", cwd: folder }])
  expect(agents.find(agent)?.worktrees).toEqual([{ repoId: apiRecord.id, repo: api, folder, branch: "feat/news-feed", base: "main" }])
  expect(answer.text).toContain(folder)
  // Branch names reach git only after "-b", from the checked pattern; the folder only after "--".
  const add = gitArgs.find((args) => args[0] === "worktree" && args[1] === "add")
  expect(add).toEqual(["worktree", "add", "--no-track", "-b", "feat/news-feed", "--", folder, "HEAD"])
})

test("asking again returns the same worktree, also at once", async () => {
  const worktrees = createFolderWorktrees(deps())
  const [first, second] = await Promise.all([
    worktrees.make("p1", { repo: "api", type: "feat", shortName: "one" }),
    worktrees.make("p1", { repo: "API", type: "fix", shortName: "two" }),
  ])
  expect(first).toMatchObject({ ok: true, branch: "feat/one" })
  expect(second).toMatchObject({ ok: true, branch: "feat/one", folder: first.ok ? first.folder : "" })
  expect(agents.find(agent)?.worktrees).toHaveLength(1)
  expect(ran).toHaveLength(1)
})

test("a branch name taken in that repo gets -2", async () => {
  await git(api, "branch", "feat/news")
  const answer = await createFolderWorktrees(deps()).make("p1", { repo: apiRecord.id, type: "feat", shortName: "news" })
  expect(answer).toMatchObject({ ok: true, branch: "feat/news-2" })
})

test("a failed add stops at once, removes its own branch and gives git's reason", async () => {
  // As a timeout does: git makes the branch, then the add fails.
  const slowGit: GitRunner = async (cwd, args) => {
    gitArgs.push(args)
    const branch = args[args.indexOf("-b") + 1]
    await runGit(cwd, ["branch", branch])
    return { code: 1, stdout: "", stderr: "Preparing worktree\nfatal: killed after timeout" }
  }
  const answer = await createFolderWorktrees(deps({ slowGit })).make("p1", { repo: "api", type: "fix", shortName: "big" })
  expect(answer).toMatchObject({ ok: false, error: "git_failed" })
  expect(answer.text).toContain("fatal: killed after timeout")
  expect(gitArgs.filter((args) => args[0] === "worktree" && args[1] === "add")).toHaveLength(1)
  expect((await git(api, "branch", "--list", "fix/*")).trim()).toBe("")
  expect(agents.find(agent)?.worktrees).toEqual([])
})

test("the add runs on the slow runner, the checks on the quick one", async () => {
  const slow: string[][] = []
  const slowGit: GitRunner = async (cwd, args) => {
    slow.push(args)
    return runGit(cwd, args)
  }
  const answer = await createFolderWorktrees(deps({ slowGit })).make("p1", { repo: "api", type: "feat", shortName: "slow" })
  expect(answer).toMatchObject({ ok: true, branch: "feat/slow" })
  expect(slow.map((args) => args.slice(0, 2))).toEqual([["worktree", "add"]])
})

test("bad names, types and repos are refused before git runs", async () => {
  const worktrees = createFolderWorktrees(deps())
  for (const shortName of ["--upload-pack=x", "-x", "News", "a/b", "../x", "a..b"]) {
    expect(await worktrees.make("p1", { repo: "api", type: "feat", shortName })).toMatchObject({ ok: false, error: "bad_name" })
  }
  expect(await worktrees.make("p1", { repo: "api", type: "--exec", shortName: "x" })).toMatchObject({ ok: false, error: "bad_type" })
  expect(await worktrees.make("p1", { repo: "web", type: "feat", shortName: "x" })).toMatchObject({ ok: false, error: "repo_unknown" })
  expect(await worktrees.make("p1", { repo: 5, type: "feat", shortName: "x" })).toMatchObject({ ok: false, error: "bad_request" })
  expect(await worktrees.make("p2", { repo: "api", type: "feat", shortName: "x" })).toMatchObject({ ok: false, error: "not_found" })
  expect(gitArgs).toEqual([])
  expect(existsSync(path.join(api, ".claude"))).toBe(false)
})

test("a worktrees folder linked out of the repo is refused before git makes anything", async () => {
  const elsewhere = path.join(dir, "elsewhere")
  await mkdir(elsewhere)
  await mkdir(path.join(api, ".claude"))
  try {
    await symlink(elsewhere, path.join(api, ".claude", "worktrees"), "junction")
  } catch {
    return // No right to make links here.
  }
  expect(await createFolderWorktrees(deps()).make("p1", { repo: "api", type: "feat", shortName: "x" })).toMatchObject({ ok: false, error: "folder_outside" })
  expect(gitArgs.some((args) => args[0] === "worktree" && args[1] === "add")).toBe(false)
})

test("an agent ended during the call: the worktree and its branch go again and the agent is told", async () => {
  const ending: FolderAgents = { ...agents, addWorktree: async () => false }
  const answer = await createFolderWorktrees(deps({ agents: ending })).make("p1", { repo: "api", type: "feat", shortName: "gone" })
  expect(answer).toMatchObject({ ok: false, error: "save_failed" })
  expect(existsSync(path.join(api, ".claude", "worktrees", "fixer"))).toBe(false)
  expect((await runGit(api, ["rev-parse", "--verify", "--quiet", "refs/heads/feat/gone"])).code).not.toBe(0)
})

test("a read-only job gets no worktree", async () => {
  expect(await createFolderWorktrees(deps({ readOnly: () => true })).make("p1", { repo: "api", type: "feat", shortName: "x" })).toMatchObject({ ok: false, error: "read_only" })
  expect(gitArgs).toEqual([])
})

test("an agent not in a folder space gets nothing", async () => {
  await agents.started("p1", null)
  expect(await createFolderWorktrees(deps()).make("p1", { repo: "api", type: "feat", shortName: "x" })).toMatchObject({ ok: false, error: "not_folder_space" })
})

test("while Got6 stays busy the call is refused, never made", async () => {
  busy = true
  expect(await createFolderWorktrees(deps()).make("p1", { repo: "api", type: "feat", shortName: "x" })).toMatchObject({ ok: false, error: "busy" })
  expect(gitArgs).toEqual([])
})

test("a detached repo answers with the worktree already made, and makes no new one", async () => {
  const worktrees = createFolderWorktrees(deps())
  const made = await worktrees.make("p1", { repo: "api", type: "feat", shortName: "x" })
  await repos.detach("w1", apiRecord.id)
  expect(made.ok).toBe(true)
  expect(await worktrees.make("p1", { repo: "api", type: "feat", shortName: "y" })).toMatchObject({ ok: true, folder: made.ok ? made.folder : "", branch: "feat/x" })
  expect(ran).toHaveLength(1)
})

test("findRepo matches id, name or org/repo, and refuses two of the same name", () => {
  const a: RepoRecord = { id: "r-000000000001", path: path.resolve("/x/acme/api"), github: "acme/api" }
  const b: RepoRecord = { id: "r-000000000002", path: path.resolve("/y/api") }
  expect(findRepo([a], "ACME/api")).toEqual({ repo: a })
  expect(findRepo([a, b], "api")).toEqual({ error: "ambiguous" })
  expect(findRepo([a, b], b.id)).toEqual({ repo: b })
  expect(findRepo([a], "web")).toEqual({ error: "unknown" })
})

test("a kind with its own branch folder gets every branch under it, also a taken one", async () => {
  const prefixed = deps({ branchPrefixOf: () => "got6/fixer/" })
  const answer = await createFolderWorktrees(prefixed).make("p1", { repo: "api", type: "feat", shortName: "news" })
  expect(answer).toMatchObject({ ok: true, branch: "got6/fixer/feat/news" })
  expect(agents.find(agent)?.worktrees[0]?.branch).toBe("got6/fixer/feat/news")
  expect((await git(api, "rev-parse", "--verify", "--quiet", "refs/heads/feat/news").catch(() => "none")).trim()).toBe("none")
})
