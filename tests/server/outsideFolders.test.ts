import { mkdir, readFile, writeFile, realpath, rename, rm, symlink } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { adapterFor } from "../../src/server/engine/adapters.js"
import { buildApp } from "../../src/server/http/app.js"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"
import type { GitRunner } from "../../src/server/core/git.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes, type SpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { APPROVED_FOLDERS_FILE, openApprovedFolders, parseApprovedFolders, type ApprovedFolders } from "../../src/server/repos/approvedFolders.js"
import { expandHome, isRefusedFolder } from "../../src/server/repos/outsideFolders.js"
import type { WorktreeCleaner } from "../../src/server/worktrees/worktreeCleanup.js"
import { createMemoryWorktreeRecords } from "../../src/server/worktrees/worktreeRecords.js"
import { SUPPORTED_AGENT_TYPES } from "../../src/shared/types.js"
import { claudeFolderNow } from "../../src/server/cli/claudeFolderNow.js"
import { claudeConfigDir } from "../../src/server/engine/claude/claudeCommands.js"
import { setClaudeFolderSource } from "../../src/server/engine/claude/claudeFolderSource.js"
import { openAccountsStore } from "../../src/server/usage/accountsStore.js"
import { USUAL_LOGIN } from "../../src/shared/accounts.js"
import { fakeEngine, type FakeEngine } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { tempDir } from "./tempDir.js"

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
const KIND = SUPPORTED_AGENT_TYPES[0]

describe("refused folders", () => {
  // Real paths as this system writes them: on Windows with a drive and backslashes.
  const real = (folder: string): string => path.resolve(folder)
  const rules = { home: real("/home/ada"), managedRoot: real("/home/ada/Got6"), dataDir: real("/home/ada/.got6"), keep: [real("/home/ada/.claude-work")] }
  test("the root, home, its parents, the managed root, the data folder and agent settings folders are refused", () => {
    for (const refused of ["/", "/home", "/home/ada", "/home/ada/Got6", "/home/ada/Got6/acme/shop", "/home/ada/.got6", "/home/ada/.got6/x", "/home/ada/.claude", "/home/ada/.claude/projects", "/home/ada/.claude-work", "/home"]) {
      expect(isRefusedFolder(real(refused), rules, false), refused).toBe(true)
    }
  })
  test("a folder beside them is fine; on Windows the case does not matter", () => {
    expect(isRefusedFolder(real("/home/ada/Work/shop"), rules, false)).toBe(false)
    expect(isRefusedFolder(real("/home/ada/Got6-old"), rules, false)).toBe(false)
    expect(isRefusedFolder(real("/HOME/ADA/got6"), rules, true)).toBe(true)
  })
  test("~ expands to the home folder", () => {
    expect(expandHome("~", "/h")).toBe("/h")
    expect(expandHome("~/Work/x", "/h")).toBe(path.join("/h", "Work/x"))
    expect(expandHome("/a/~b", "/h")).toBe("/a/~b")
  })
})

describe("the approved list", () => {
  let dir: string
  beforeEach(async () => {
    dir = await tempDir("got6-approved-")
  })
  afterEach(() => rm(dir, { recursive: true, force: true }))

  test("it is kept on disk, adds once, and a broken file holds nothing", async () => {
    const store = await openApprovedFolders(dir, () => new Date("2026-12-15T10:00:00Z"))
    expect(await store.add("/x/shop")).toBe("done")
    expect(await store.add("/x/shop")).toBe("already")
    expect((await openApprovedFolders(dir)).has("/x/shop")).toBe(true)
    expect(JSON.parse(await readFile(path.join(dir, APPROVED_FOLDERS_FILE), "utf8"))).toEqual({ version: 1, folders: [{ realPath: "/x/shop", approvedAt: "2026-12-15T10:00:00.000Z" }] })
    expect(parseApprovedFolders("not json")).toEqual([])
    expect(parseApprovedFolders(JSON.stringify({ folders: [{ realPath: "relative" }, { realPath: "/ok" }, { realPath: "/ok" }, 3] }))).toHaveLength(1)
  })
})

describe("a space on a folder outside the managed root", () => {
  let dir: string
  let root: string
  let work: string
  let app: FastifyInstance
  let engine: FakeEngine
  let spaceHomes: SpaceHomes
  let approved: ApprovedFolders
  let prepares: string[]
  let accounts: ReturnType<typeof openAccountsStore>
  const fakeGit: GitRunner = async () => ({ code: 0, stdout: "", stderr: "" })
  const cleaner: WorktreeCleaner = {
    async prepare(agent, repo, branch) {
      prepares.push(repo)
      return { paneId: agent.paneId, name: agent.name, repo, branch, base: "main" }
    },
    async inspect() {
      throw new Error("not used")
    },
    async cleanUp() {
      throw new Error("not used")
    },
    async retire() {
      throw new Error("not used")
    },
  }

  beforeEach(async () => {
    dir = await realpath(await tempDir("got6-outside-"))
    root = path.join(dir, "Got6")
    work = path.join(dir, "work")
    await mkdir(root, { recursive: true })
    prepares = []
    spaceHomes = await openSpaceHomes(dir)
    approved = await openApprovedFolders(dir)
    const store = await openStore(dir)
    engine = fakeEngine({ spaces: [], agents: [], tabs: [] } as never)
    const poller = createPoller(engine, store)
    await poller.tick()
    accounts = openAccountsStore({ dir, enabled: () => true })
    app = buildApp({
      accounts,
      engine,
      store,
      poller,
      spaceHomes,
      profile: await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" }),
      sessionKey: KEY,
      hookToken: "hook",
      webRoot: null,
      worktrees: createMemoryWorktreeRecords(),
      worktreeCleaner: cleaner,
      managed: { root, git: fakeGit },
      approvedFolders: { store: approved, dataDir: path.join(dir, "data") },
    })
  })
  afterEach(async () => {
    await app.close()
    await accounts.settled()
    await rm(dir, { recursive: true, force: true })
  })

  const repo = async (name: string): Promise<string> => {
    const folder = path.join(work, name)
    await mkdir(path.join(folder, ".git"), { recursive: true })
    return folder
  }
  const post = (url: string, payload: Record<string, unknown>, headers: Record<string, string> = {}) => app.inject({ method: "POST", url, headers: { ...COOKIE, ...headers }, payload })
  const make = async (name: string, folder: string) => {
    engine.workspaceResult = { ok: true, workspaceId: `w-${name}` }
    return post("/api/spaces", { name, cwd: folder, approve: true })
  }

  test("an unapproved folder needs the owner's approval; the lead cannot approve, even with the flag", async () => {
    const folder = await repo("shop")
    expect((await post("/api/spaces", { name: "shop", cwd: folder })).json()).toEqual({ error: "needs_approval" })
    const lead = await post("/api/spaces", { name: "shop", cwd: folder, approve: true }, { [LEAD_HEADER]: "1" })
    expect([lead.statusCode, lead.json()]).toEqual([403, { error: "needs_approval" }])
    expect((await post("/api/folders/approve", { path: folder }, { [LEAD_HEADER]: "1" })).statusCode).toBe(403)
    expect(approved.list()).toEqual([])
    expect(engine.workspaceCreates).toEqual([])
  })

  test("approving and creating in one call stores the real path, marks the space outside and untrusted", async () => {
    const folder = await repo("shop")
    const link = path.join(dir, "link")
    await symlink(folder, link)
    const res = await make("shop", link)
    expect(res.statusCode).toBe(201)
    expect(approved.list().map((entry) => entry.realPath)).toEqual([folder])
    expect(engine.workspaceCreates).toEqual([["shop", folder]])
    const space = { id: "w-shop", label: "shop" }
    expect(spaceHomes.outside(space)).toBe(true)
    expect(spaceHomes.trusted(space)).toBe(false)
    expect(spaceHomes.source(space)).toBeNull()
    expect(spaceHomes.get(space)).toBe(folder)
  })

  test("an approved folder can be used again without the flag, by the lead too", async () => {
    const folder = await repo("shop")
    expect((await post("/api/folders/approve", { path: folder })).json()).toEqual({ path: folder })
    engine.workspaceResult = { ok: true, workspaceId: "w-a" }
    expect((await post("/api/spaces", { name: "a", cwd: folder }, { [LEAD_HEADER]: "1" })).statusCode).toBe(201)
  })

  test("non-git, missing, refused and root-managed paths are refused and nothing is made", async () => {
    await mkdir(path.join(work, "plain"), { recursive: true })
    await mkdir(path.join(dir, "data"), { recursive: true })
    const cases: [string, string, number][] = [
      [path.join(work, "plain"), "not_a_repo", 400],
      [path.join(work, "gone"), "bad_folder", 400],
      [os.homedir(), "folder_refused", 400],
      [path.join(dir, "data"), "folder_refused", 400],
    ]
    for (const [folder, error, status] of cases) {
      const res = await post("/api/folders/approve", { path: folder })
      expect([res.statusCode, res.json().error]).toEqual([status, error])
    }
    const inRoot = path.join(root, "acme", "shop")
    await mkdir(path.join(inRoot, ".git"), { recursive: true })
    expect((await post("/api/folders/approve", { path: inRoot })).json()).toEqual({ error: "folder_refused" })
    expect((await post("/api/folders/approve", { path: root })).json()).toEqual({ error: "folder_refused" })
    expect(approved.list()).toEqual([])
    expect(engine.workspaceCreates).toEqual([])
  })

  test("a folder inside the managed root keeps its old path, no approval", async () => {
    const inRoot = path.join(root, "acme", "shop")
    await mkdir(path.join(inRoot, ".git"), { recursive: true })
    engine.workspaceResult = { ok: true, workspaceId: "w-in" }
    expect((await post("/api/spaces", { name: "in", cwd: inRoot })).statusCode).toBe(201)
    expect(spaceHomes.outside({ id: "w-in", label: "in" })).toBe(false)
    expect(approved.list()).toEqual([])
  })

  test("every agent starts in a worktree of that repo, whatever the dialog asked", async () => {
    const folder = await repo("shop")
    await make("shop", folder)
    const res = await post("/api/spaces/w-shop/agents", { name: "fresh", kind: KIND, worktree: false })
    expect(res.statusCode).toBe(201)
    expect(prepares).toEqual([folder])
    expect(engine.starts.at(-1)).toEqual(["fresh", KIND, expect.any(String), adapterFor(KIND)?.worktreeArgs?.("fresh")])
  })

  test("a folder swapped for a link elsewhere, or no longer approved, refuses with folder_changed and starts nothing", async () => {
    const folder = await repo("shop")
    await make("shop", folder)
    const other = await repo("other")
    await rename(folder, `${folder}-moved`)
    await symlink(other, folder)
    const swapped = await post("/api/spaces/w-shop/agents", { name: "a", kind: KIND })
    expect([swapped.statusCode, swapped.json()]).toEqual([409, { error: "folder_changed" }])
    expect(engine.starts).toEqual([])
    expect(engine.creates).toEqual([])
  })

  test("a folder that is gone is bad_folder", async () => {
    const folder = await repo("shop")
    await make("shop", folder)
    await rm(folder, { recursive: true })
    expect((await post("/api/spaces/w-shop/agents", { name: "a", kind: KIND })).json()).toEqual({ error: "bad_folder" })
  })

  test("a different cwd in the body for an outside space is folder_changed", async () => {
    const folder = await repo("shop")
    await make("shop", folder)
    const other = await repo("other")
    expect((await post("/api/spaces/w-shop/agents", { name: "a", kind: KIND, cwd: other })).json()).toEqual({ error: "folder_changed" })
  })

  // Start on an existing session: only in an outside space; the id is checked, free and in the account's folder.
  const claudeHasSession = async (id: string): Promise<void> => {
    const folder = path.join(dir, "claude-home")
    await mkdir(path.join(folder, "projects", "-work-old"), { recursive: true })
    await writeFile(path.join(folder, "projects", "-work-old", `${id}.jsonl`), "{}\n")
    vi.stubEnv("CLAUDE_CONFIG_DIR", folder)
  }
  afterEach(() => vi.unstubAllEnvs())

  test("resume starts once on an outside space, in a worktree", async () => {
    await claudeHasSession("old-session-1")
    const folder = await repo("shop")
    await make("shop", folder)
    const res = await post("/api/spaces/w-shop/agents", { name: "main", kind: "claude", resume: { sessionId: "old-session-1" } })
    expect(res.statusCode).toBe(201)
    expect(engine.resumeStarts).toEqual(["old-session-1"])
    expect(prepares).toEqual([folder])
  })

  test("resume looks in the folder of the login the agent runs on: the usual login's own, or the added account's", async () => {
    await claudeHasSession("usual-1")
    const added = await accounts.add("claude", "Work")
    const workClaude = added === null ? null : accounts.folderOf("claude", added.id)
    if (added === null || workClaude === null) throw new Error("no account")
    await mkdir(path.join(workClaude, "projects", "-work-old"), { recursive: true })
    await writeFile(path.join(workClaude, "projects", "-work-old", "added-1.jsonl"), "{}\n")
    await accounts.setDefault("claude", added.id)
    await writeFile(path.join(dir, "settings.json"), JSON.stringify({ multiAccounts: true }))
    setClaudeFolderSource(() => claudeFolderNow(dir))
    try {
      await make("shop", await repo("shop"))
      const resume = async (name: string, sessionId: string) => (await post("/api/spaces/w-shop/agents", { name, kind: "claude", resume: { sessionId } })).statusCode
      await accounts.setSpace({ id: "w-shop", label: "shop" }, "claude", USUAL_LOGIN)
      expect(await resume("a", "added-1")).toBe(422)
      expect(await resume("b", "usual-1")).toBe(201)
      await accounts.setSpace({ id: "w-shop", label: "shop" }, "claude", added.id)
      expect(await resume("c", "usual-1")).toBe(422)
      expect(await resume("d", "added-1")).toBe(201)
      expect(engine.resumeStarts).toEqual(["usual-1", "added-1"])
    } finally {
      setClaudeFolderSource(() => claudeConfigDir(process.env, os.homedir()))
    }
  })

  test("resume: a bad id is 400, a missing id 422, and nothing starts; in a managed space it is resume_needs_folder", async () => {
    await claudeHasSession("old-session-1")
    const folder = await repo("shop")
    await make("shop", folder)
    for (const resume of [{ sessionId: "../x" }, { sessionId: 5 }, "old-session-1", {}]) {
      const res = await post("/api/spaces/w-shop/agents", { name: "main", kind: "claude", resume })
      expect([res.statusCode, res.json().error]).toEqual([400, "bad_resume"])
    }
    const missing = await post("/api/spaces/w-shop/agents", { name: "main", kind: "claude", resume: { sessionId: "nope-1" } })
    expect([missing.statusCode, missing.json().error]).toEqual([422, "session_not_found"])
    expect(engine.starts).toEqual([])
    // An agent already holds s-1: a second run on it is refused.
    await claudeHasSession("s-1")
    engine.snap?.agents.push({ paneId: "w-shop:p1", tabId: "w-shop:t1", workspaceId: "w-shop", name: "held", agentType: "claude", status: "idle", sessionId: "s-1", cwd: folder })
    const held = await post("/api/spaces/w-shop/agents", { name: "main", kind: "claude", resume: { sessionId: "s-1" } })
    expect([held.statusCode, held.json().error]).toEqual([409, "session_in_use"])
    expect(engine.starts).toEqual([])
    const inRoot = path.join(root, "acme", "plain")
    await mkdir(path.join(inRoot, ".git"), { recursive: true })
    engine.workspaceResult = { ok: true, workspaceId: "w-in" }
    await post("/api/spaces", { name: "in", cwd: inRoot })
    const refused = await post("/api/spaces/w-in/agents", { name: "main", kind: "claude", resume: { sessionId: "old-session-1" } })
    expect([refused.statusCode, refused.json().error]).toEqual([422, "resume_needs_folder"])
    expect(engine.starts).toEqual([])
  })
})
