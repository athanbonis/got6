import { existsSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { CLAUDE_HEADLESS } from "../../src/server/engine/claude/claudeHeadless.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { createMemoryFolderAgents, type FolderAgents } from "../../src/server/worktrees/folderAgents.js"
import { runGit } from "../../src/server/core/git.js"
import { createPermissionHost, type PrivateFiles } from "../../src/server/permissions/permissionHost.js"
import { PERMISSION_MCP_ROUTE } from "../../src/server/permissions/permissionMcp.js"
import { createPermissionRequests, type PermissionRequests } from "../../src/server/permissions/permissions.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { createMemoryRepoRecords, type RepoRecords } from "../../src/server/repos/repoRecords.js"
import { openSpaceHomes, type SpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { createMemoryWorktreeRecords } from "../../src/server/worktrees/worktreeRecords.js"
import { fakeEngine, type FakeEngine } from "./fakes.js"
import { sessionHeaders, TEST_HOST } from "./session.js"
import { makeTempDir } from "./tempDir.js"

// Spaces as folders, through the app: attach and detach, the agent's start, guard, worktree tool and cleanup.
// A fake engine and temp git repos only; no real agent is started.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
const HOOK = { host: TEST_HOST, "x-hook-token": "hook" }
const SPACE = { id: "w1", label: "shop" }
const NO_FILES: PrivateFiles = { write: () => undefined, remove: () => undefined, clear: () => undefined }

let dir: string
let root: string
let folder: string
let outside: string
let managedRepo: string
let app: FastifyInstance
let engine: FakeEngine
let store: Store
let spaceHomes: SpaceHomes
let repos: RepoRecords
let agents: FolderAgents
let requests: PermissionRequests
let host: ReturnType<typeof createPermissionHost>
let poller: ReturnType<typeof createPoller>

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runGit(cwd, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args])
  if (result.code !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`)
  return result.stdout
}

async function newRepo(folderPath: string): Promise<string> {
  await mkdir(path.dirname(folderPath), { recursive: true })
  await git(path.dirname(folderPath), "init", "-b", "main", folderPath)
  await writeFile(path.join(folderPath, ".gitignore"), ".env\n.claude/\n")
  await writeFile(path.join(folderPath, ".env"), "SECRET=1")
  await git(folderPath, "add", ".gitignore")
  await git(folderPath, "commit", "-m", "start")
  return folderPath
}

const snapshot = (agentList: EngineSnapshot["agents"]): EngineSnapshot => ({ spaces: [SPACE], agents: agentList })
const fixer = (): EngineSnapshot["agents"][number] => ({ paneId: "w1:p9", tabId: "w1:t9", workspaceId: "w1", name: "fixer", agentType: "claude", status: "idle", sessionId: "s9", cwd: folder })

async function build(): Promise<void> {
  poller = createPoller(engine, store)
  await poller.tick()
  app = buildApp({
    engine,
    store,
    poller,
    spaceHomes,
    profile: await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" }),
    sessionKey: KEY,
    hookToken: "hook",
    webRoot: null,
    worktrees: createMemoryWorktreeRecords(),
    managed: { root, git: runGit },
    repoRecords: repos,
    folderAgents: agents,
    permissions: { endpoint: host, requests },
    runSetup: async () => ({ code: 0, timedOut: false, ms: 10, tail: "" }),
  })
}

beforeEach(async () => {
  dir = await makeTempDir("got6-folder-repos-")
  root = path.join(dir, "Got6")
  folder = path.join(root, "spaces", "shop")
  await mkdir(folder, { recursive: true })
  await writeFile(path.join(folder, "SPACE.md"), "# shop\n")
  managedRepo = await newRepo(path.join(root, "acme", "api"))
  outside = await newRepo(path.join(dir, "elsewhere", "web"))
  store = await openStore(dir)
  spaceHomes = await openSpaceHomes(dir)
  await spaceHomes.set(SPACE, folder)
  repos = createMemoryRepoRecords()
  agents = createMemoryFolderAgents()
  requests = createPermissionRequests()
  let token = 0
  host = createPermissionHost({ requests, dir, url: () => `http://${TEST_HOST}${PERMISSION_MCP_ROUTE}`, files: NO_FILES, newToken: () => `run-token-${++token}` })
  engine = fakeEngine(snapshot([]))
  await build()
})
afterEach(async () => {
  requests.cancelAll()
  await app.close()
})

const attach = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: "/api/spaces/w1/repos", headers: COOKIE, payload })

test("attach a clone in Got6's folder, again as a no-op; one outside needs a confirm", async () => {
  const first = await attach({ repo: managedRepo })
  expect(first.statusCode).toBe(201)
  expect(first.json()).toMatchObject({ name: "api", path: managedRepo, setup: "" })
  expect((await attach({ repo: managedRepo })).statusCode).toBe(200)
  const asked = await attach({ repo: outside })
  expect(asked.statusCode).toBe(409)
  expect(asked.json()).toEqual({ error: "confirm_outside", path: outside })
  expect((await attach({ repo: outside, confirm: true })).statusCode).toBe(201)
  const listed = (await app.inject({ method: "GET", url: "/api/spaces/w1/repos", headers: COOKIE })).json()
  expect(listed.repos.map((repo: { path: string }) => repo.path)).toEqual([managedRepo, outside])
  const state = (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json()
  expect(state.spaces[0].attachedRepos.map((repo: { name: string }) => repo.name)).toEqual(["api", "web"])
})

test("attach refuses for a repo space, a subfolder or no repo, and bad input", async () => {
  expect((await attach({ repo: path.join(managedRepo, "src") })).json()).toEqual({ error: "missing" })
  await mkdir(path.join(managedRepo, "src"))
  expect((await attach({ repo: path.join(managedRepo, "src") })).json()).toEqual({ error: "not_repo_top" })
  expect((await attach({ repo: "--upload-pack=x" })).json()).toEqual({ error: "bad_repo" })
  expect((await attach({ repo: "relative/../path/x" })).statusCode).not.toBe(201)
  await spaceHomes.set(SPACE, managedRepo)
  expect((await attach({ repo: outside, confirm: true })).json()).toEqual({ error: "not_folder_space" })
})

const createRepo = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: "/api/spaces/w1/repos/new", headers: COOKIE, payload })

test("New repo: git init and an empty commit in Got6's folder, attached like any repo; a second time offers to attach", async () => {
  const made = await createRepo({ name: "Billing API" })
  expect(made.statusCode).toBe(201)
  const target = path.join(root, "repos", "billing-api")
  expect(made.json()).toMatchObject({ name: "billing-api", path: target })
  expect((await git(target, "rev-list", "--count", "HEAD")).trim()).toBe("1")
  const listed = (await app.inject({ method: "GET", url: "/api/spaces/w1/repos", headers: COOKIE })).json()
  expect(listed.repos.map((repo: { path: string }) => repo.path)).toEqual([target])
  const again = await createRepo({ name: "billing-api" })
  expect(again.statusCode).toBe(409)
  expect(again.json()).toEqual({ error: "exists_repo", path: target })
  // The offered attach is the plain attach: inside Got6's folder, so no confirm.
  expect((await attach({ repo: target })).statusCode).toBe(200)
  await spaceHomes.set(SPACE, managedRepo)
  expect((await createRepo({ name: "other" })).json()).toEqual({ error: "not_folder_space" })
  expect(existsSync(path.join(root, "repos", "other"))).toBe(false)
})

test("New repo with git missing from PATH: a plain no_git, nothing made, the space's repos still work", async () => {
  vi.stubEnv("PATH", path.join(dir, "empty-bin"))
  try {
    const made = await createRepo({ name: "web" })
    expect(made.statusCode).toBe(400)
    expect(made.json()).toEqual({ error: "no_git" })
    expect(existsSync(path.join(root, "repos"))).toBe(false)
    const listed = await app.inject({ method: "GET", url: "/api/spaces/w1/repos", headers: COOKIE })
    expect(listed.statusCode).toBe(200)
    expect(listed.json().repos).toEqual([])
  } finally {
    vi.unstubAllEnvs()
  }
})

test("an agent started in the folder space is recorded and its first message lists the repos and the tool", async () => {
  await attach({ repo: managedRepo })
  const res = await app.inject({ method: "POST", url: "/api/spaces/w1/agents", headers: COOKIE, payload: { name: "fixer", kind: "claude" } })
  expect(res.statusCode).toBe(201)
  expect(engine.starts).toEqual([["fixer", "claude", "w1:p9"]])
  expect(agents.find({ paneId: "w1:p9", name: "fixer" })).toEqual({ paneId: "w1:p9", name: "fixer", workspaceId: "w1", folder, worktrees: [] })
  engine.snap = snapshot([fixer()])
  await poller.tick()
  expect((await app.inject({ method: "POST", url: "/api/messages", headers: COOKIE, payload: { paneId: "w1:p9", text: "hello" } })).statusCode).toBe(200)
  const sent = engine.prompts.find(([paneId]) => paneId === "w1:p9")?.[1] ?? ""
  expect(sent).toContain(`- api: ${managedRepo}`)
  expect(sent).toContain("mcp__got6__worktree")
  expect(sent).toContain("SPACE.md")
})

async function startedFixer(): Promise<void> {
  await attach({ repo: managedRepo })
  await agents.started("w1:p9", { paneId: "w1:p9", name: "fixer", workspaceId: "w1", folder, worktrees: [] })
  engine.snap = snapshot([fixer()])
  // Closing the tab ends the agent, as the real engine does.
  const close = engine.closeTab.bind(engine)
  engine.closeTab = async (tabId) => {
    if (engine.snap) engine.snap.agents = engine.snap.agents.filter((agent) => agent.tabId !== tabId)
    return close(tabId)
  }
  await app.close()
  await build()
}

const guard = (action: Record<string, unknown>, cwd = folder) => app.inject({ method: "POST", url: "/api/hook/guard", headers: HOOK, payload: { paneId: "w1:p9", cwd, action } })

test("a run that calls before the poll lists its agent is still guarded", async () => {
  await attach({ repo: managedRepo })
  await agents.started("w1:p9", { paneId: "w1:p9", name: "fixer", workspaceId: "w1", folder, worktrees: [] })
  expect((await guard({ kind: "edit", path: path.join(managedRepo, "a.ts") })).json().deny).toContain("api")
})

test("the guard denies writes in an attached repo and SPACE.md, and allows the space folder", async () => {
  await startedFixer()
  const denied = await guard({ kind: "edit", path: path.join(managedRepo, "a.ts") })
  expect(denied.json().deny).toContain('call mcp__got6__worktree with repo "api"')
  expect((await guard({ kind: "edit", path: "SPACE.md" })).json().deny).toContain("owner")
  expect((await guard({ kind: "edit", path: "notes.md" })).statusCode).toBe(204)
  expect((await guard({ kind: "command", shell: "bash", command: `rm -rf ${managedRepo.replace(/\\/g, "/")}` })).json().deny).toBeDefined()
  expect((await guard({ kind: "command", shell: "bash", command: "npm init -y" })).statusCode).toBe(204)
})

function mcp(payload: unknown) {
  return app.inject({ method: "POST", url: PERMISSION_MCP_ROUTE, headers: { host: TEST_HOST, "content-type": "application/json", authorization: "Bearer run-token-1" }, payload: JSON.stringify(payload) })
}

test("the worktree tool: listed only for a folder-space agent, makes the worktree, and the guard then allows it", async () => {
  await startedFixer()
  const other = host.open("w1:p1", CLAUDE_HEADLESS.permissions!, () => undefined)
  expect(other).not.toBeNull()
  // Token 1 belongs to a pane that is not a folder-space agent.
  expect((await mcp({ jsonrpc: "2.0", id: 1, method: "tools/list" })).json().result.tools.map((tool: { name: string }) => tool.name)).toEqual(["approve", "record_decision", "show_artifact", "report_steps"])
  other?.close()
  host.open("w1:p9", CLAUDE_HEADLESS.permissions!, () => undefined)
  const list = await app.inject({ method: "POST", url: PERMISSION_MCP_ROUTE, headers: { host: TEST_HOST, "content-type": "application/json", authorization: "Bearer run-token-2" }, payload: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) })
  expect(list.json().result.tools.map((tool: { name: string }) => tool.name)).toEqual(["approve", "worktree", "record_decision", "show_artifact", "report_steps"])
  const call = await app.inject({
    method: "POST",
    url: PERMISSION_MCP_ROUTE,
    headers: { host: TEST_HOST, "content-type": "application/json", authorization: "Bearer run-token-2" },
    payload: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "worktree", arguments: { repo: "api", type: "fix", shortName: "ABC-12-login" } } }),
  })
  const own = path.join(managedRepo, ".claude", "worktrees", "fixer")
  expect(call.json().result.isError).toBeUndefined()
  expect(call.json().result.content[0].text).toContain(own)
  expect((await git(own, "symbolic-ref", "--short", "HEAD")).trim()).toBe("fix/ABC-12-login")
  expect((await guard({ kind: "edit", path: path.join(own, "a.ts") })).statusCode).toBe(204)
  expect((await guard({ kind: "edit", path: path.join(managedRepo, "a.ts") })).json().deny).toContain(own)
  const state = (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json()
  expect(state.agents.find((agent: { paneId: string }) => agent.paneId === "w1:p9").extraWorktrees).toEqual([{ repo: managedRepo, folder: own, branch: "fix/ABC-12-login", reused: false }])
})

test("detach with a live worktree needs a confirm; ending the agent removes its clean worktree", async () => {
  await startedFixer()
  const record = repos.attached("w1")[0]
  if (record === undefined) throw new Error("not attached")
  const own = path.join(managedRepo, ".claude", "worktrees", "fixer")
  await git(managedRepo, "worktree", "add", "-b", "feat/x", own)
  await agents.addWorktree({ paneId: "w1:p9", name: "fixer" }, { repoId: record.id, repo: managedRepo, folder: own, branch: "feat/x", base: "main" })
  const refused = await app.inject({ method: "DELETE", url: `/api/spaces/w1/repos/${record.id}`, headers: COOKIE, payload: {} })
  expect(refused.statusCode).toBe(409)
  expect(refused.json()).toEqual({ error: "in_use", agents: ["fixer"] })
  expect((await app.inject({ method: "DELETE", url: `/api/spaces/w1/repos/${record.id}`, headers: COOKIE, payload: { confirm: true } })).statusCode).toBe(204)
  expect(repos.attached("w1")).toEqual([])
  // Detached, the guard still knows the repo for the agent that has a worktree there.
  expect((await guard({ kind: "edit", path: path.join(managedRepo, "a.ts") })).json().deny).toBeDefined()
  expect((await app.inject({ method: "DELETE", url: "/api/agents/w1:p9", headers: COOKIE, payload: {} })).statusCode).toBe(204)
  expect(existsSync(own)).toBe(false)
  expect(agents.find({ paneId: "w1:p9", name: "fixer" })).toBeNull()
  expect(store.notes().some((note) => note.text.includes("Saved its worktree to refs/got6/kept/fixer-"))).toBe(true)
})

test("a rename whose record write fails is said in chat, and the agent stays guarded", async () => {
  await startedFixer()
  agents.renamed = async () => {
    throw new Error("disk full")
  }
  expect((await app.inject({ method: "PATCH", url: "/api/agents/w1:p9", headers: COOKIE, payload: { name: "mender" } })).statusCode).toBe(204)
  expect(store.notes().some((note) => note.text.includes("Could not save the new name"))).toBe(true)
  expect((await guard({ kind: "edit", path: path.join(managedRepo, "a.ts") })).json().deny).toBeDefined()
})

test("a dirty worktree is saved to a kept ref and removed at the end, with a note", async () => {
  await startedFixer()
  const record = repos.attached("w1")[0]
  if (record === undefined) throw new Error("not attached")
  const own = path.join(managedRepo, ".claude", "worktrees", "fixer")
  await git(managedRepo, "worktree", "add", "-b", "feat/y", own)
  await writeFile(path.join(own, "work.txt"), "unsaved")
  await agents.addWorktree({ paneId: "w1:p9", name: "fixer" }, { repoId: record.id, repo: managedRepo, folder: own, branch: "feat/y", base: "main" })
  expect((await app.inject({ method: "DELETE", url: "/api/agents/w1:p9", headers: COOKIE, payload: {} })).statusCode).toBe(204)
  expect(existsSync(own)).toBe(false)
  const kept = store.notes().find((note) => note.text.includes("Saved its worktree to refs/got6/kept/fixer-"))
  expect(kept).toBeDefined()
  const ref = /refs\/got6\/kept\/[^ ]+/.exec(kept?.text ?? "")?.[0] ?? ""
  expect(await git(managedRepo, "show", `${ref}:work.txt`)).toBe("unsaved")
  // The branch stays.
  expect((await git(managedRepo, "rev-parse", "--verify", "refs/heads/feat/y")).trim()).not.toBe("")
})

test("per-repo settings: setup command and files to copy, kept in the repo record and its .worktreeinclude", async () => {
  const id = (await attach({ repo: managedRepo })).json().id
  const view = (await app.inject({ method: "GET", url: `/api/repos/${id}/settings`, headers: COOKIE })).json()
  expect(view).toMatchObject({ available: true, files: [], command: "", candidates: [".env"] })
  expect((await app.inject({ method: "PUT", url: `/api/repos/${id}/settings`, headers: COOKIE, payload: { files: [".env"], command: "pnpm install" } })).statusCode).toBe(204)
  expect(repos.get(id)?.setup).toBe("pnpm install")
  expect(await readFile(path.join(managedRepo, ".worktreeinclude"), "utf8")).toContain(".env")
  expect((await app.inject({ method: "PUT", url: `/api/repos/${id}/settings`, headers: COOKIE, payload: { files: [".gitignore"], command: "" } })).json()).toEqual({ error: "bad_file", index: 0 })
  expect((await app.inject({ method: "GET", url: "/api/repos/r-nope/settings", headers: COOKIE })).statusCode).toBe(404)
})
