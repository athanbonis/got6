import { cp, mkdir, readFile, rm } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { checkActionFolder, parseActionAnswer, prepareAction } from "../../src/server/extensions/extensionActions.js"
import { runCommand } from "../../src/server/extensions/extensionRunner.js"
import { openExtensions, type Extensions } from "../../src/server/extensions/extensions.js"
import type { GitResult, GitRunner } from "../../src/server/core/git.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes, type SpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { fakeEngine, type FakeEngine } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { makeTempDir } from "./tempDir.js"

const FIXTURE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../fixtures/sample-extension")
const LIMITS = ["--setting-sources", "user", "--disallowedTools", "Bash(git push:*)"]

// Answers like git for a checkout of example/<repo> at its top folder; never runs git.
function fakeGit(origin = "https://github.com/example/api.git"): GitRunner {
  return async (cwd, args): Promise<GitResult> => {
    if (args[0] === "rev-parse") return { code: 0, stdout: `${cwd.replace(/\\/g, "/")}\n`, stderr: "" }
    if (args[0] === "remote") return { code: 0, stdout: `${origin}\n`, stderr: "" }
    return { code: 1, stdout: "", stderr: "unexpected" }
  }
}

describe("parseActionAnswer", () => {
  const folder = path.resolve("/clones/api/pr-1")
  const good = { api: 1, folder, space: "api PR 1", prompt: "Fix it.", notes: ["Reused.\nOld.", 7, ""], origin: "example/api", agents: { claude: { args: LIMITS }, codex: { args: ["x"] } } }

  test("takes the contract, with the start options for the kind asked about only", () => {
    expect(parseActionAnswer(good, "claude")).toEqual({ ok: true, value: { folder, space: "api PR 1", prompt: "Fix it.", notes: ["Reused. Old."], args: LIMITS, origin: { org: "example", repo: "api" }, skill: null, skillMissing: null } })
    expect(parseActionAnswer({ ...good, agents: undefined, origin: undefined }, "claude")).toMatchObject({ ok: true, value: { args: [], origin: null } })
    expect(parseActionAnswer(good, "other")).toMatchObject({ ok: true, value: { args: [] } })
  })

  test("a skill may stand in for the prompt, with a line for when it is missing", () => {
    const skilled = { api: 1, folder, space: "brief", skill: "daily-note", skillMissing: "Install\nit." }
    expect(parseActionAnswer(skilled, "claude")).toMatchObject({ ok: true, value: { prompt: "", skill: "daily-note", skillMissing: "Install it." } })
    for (const bad of [{ ...skilled, skill: "/x" }, { ...skilled, skill: "a b" }, { ...skilled, skill: 3 }, { ...skilled, skill: undefined }]) {
      expect(parseActionAnswer(bad, "claude")).toMatchObject({ ok: false, error: "failed" })
    }
  })

  test("errors pass through as one short line; bad shapes fail", () => {
    expect(parseActionAnswer({ error: "setup", message: "Run setup\nfirst." }, "claude")).toEqual({ ok: false, error: "setup", message: "Run setup first." })
    for (const bad of [
      null,
      { ...good, api: 2 },
      { ...good, folder: "relative/x" },
      { ...good, space: "#bad" },
      { ...good, space: "-x" },
      { ...good, prompt: "" },
      { ...good, prompt: "x".repeat(17 * 1024) },
      { ...good, origin: "https://evil.example/a/b" },
      { ...good, agents: { claude: { args: "--x" } } },
      { ...good, agents: { claude: { args: [1] } } },
    ]) {
      expect(parseActionAnswer(bad, "claude")).toMatchObject({ ok: false, error: "failed" })
    }
  })
})

describe("checkActionFolder", () => {
  let dir = ""
  beforeEach(async () => {
    dir = await makeTempDir("got6-action-folder-")
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  test("only the top of a checkout inside the roots, of origin when given", async () => {
    const clones = path.join(dir, "clones")
    const worktree = path.join(clones, "api", "pr-1")
    const elsewhere = path.join(dir, "elsewhere", "pr-1")
    await mkdir(worktree, { recursive: true })
    await mkdir(elsewhere, { recursive: true })
    const origin = { org: "Example", repo: "API" }
    const check = { roots: [clones], origin, git: fakeGit() }
    expect(await checkActionFolder(worktree, check)).toEqual({ ok: true, folder: worktree })
    expect(await checkActionFolder(elsewhere, check)).toMatchObject({ ok: false, error: "outside_roots" })
    expect(await checkActionFolder(elsewhere, { ...check, roots: [path.join(dir, "elsewhere")] })).toMatchObject({ ok: true })
    expect(await checkActionFolder(worktree, { ...check, roots: ["relative"] })).toMatchObject({ ok: false, error: "outside_roots" })
    expect(await checkActionFolder(path.join(clones, "missing"), check)).toMatchObject({ ok: false, error: "failed" })
    expect(await checkActionFolder(worktree, { ...check, git: fakeGit("https://github.com/example/other.git") })).toMatchObject({ ok: false, error: "failed" })
    expect(await checkActionFolder(worktree, { ...check, git: fakeGit("https://evil.example/example/api.git") })).toMatchObject({ ok: false, error: "failed" })
    expect(await checkActionFolder(worktree, { ...check, origin: null, git: fakeGit("https://evil.example/x.git") })).toMatchObject({ ok: true })
    const below: GitRunner = async (cwd, args) => (args[0] === "rev-parse" ? { code: 0, stdout: clones, stderr: "" } : fakeGit()(cwd, args))
    expect(await checkActionFolder(worktree, { ...check, git: below })).toMatchObject({ ok: false, error: "failed" })
  })

  test("a plain folder inside the extension's own data folder needs no checkout, unless an origin is named", async () => {
    const own = path.join(dir, "extension-data", "sample")
    const work = path.join(own, "brief")
    await mkdir(work, { recursive: true })
    const noGit: GitRunner = async () => ({ code: 128, stdout: "", stderr: "not a repo" })
    expect(await checkActionFolder(work, { roots: [], origin: null, git: noGit, ownFolder: own })).toEqual({ ok: true, folder: work })
    expect(await checkActionFolder(work, { roots: [], origin: null, git: noGit })).toMatchObject({ ok: false, error: "outside_roots" })
    expect(await checkActionFolder(work, { roots: [], origin: { org: "example", repo: "api" }, git: noGit, ownFolder: own })).toMatchObject({ ok: false })
    expect(await checkActionFolder(work, { roots: [], origin: null, git: noGit, ownFolder: path.join(dir, "extension-data", "other") })).toMatchObject({ ok: false })
  })
})

test("prepareAction sends a skill's own command for that kind, and says plainly when it is not installed", async () => {
  const dir = await makeTempDir("got6-action-")
  try {
    const issued: unknown[] = []
    const grants = { issue: (grant: unknown) => (issued.push(grant), "t"), find: async () => null, revoke: () => undefined, revokeWhere: () => undefined }
    const value = { api: 1, folder: dir, space: "brief", skill: "daily-note", skillMissing: "Install daily-note first." }
    const extensions = { runAction: async () => ({ ok: true as const, value, roots: [], dataFolder: dir }), active: () => true }
    const noGit: GitRunner = async () => ({ code: 128, stdout: "", stderr: "" })
    const asked: string[][] = []
    const skillCommand = async (kind: string, name: string) => (asked.push([kind, name]), kind === "claude" ? `/tools:${name}` : null)
    const deps = { extensions, grants, git: noGit, acceptArgs: () => undefined, skillCommand }
    expect(await prepareAction(deps, "sample", "brief", {}, "claude")).toEqual({ ok: true, grant: "t", folder: dir, space: "brief", prompt: "/tools:daily-note", notes: [], kind: "claude" })
    expect(await prepareAction(deps, "sample", "brief", {}, "other")).toEqual({ ok: false, error: "setup", message: "Install daily-note first." })
    expect(asked).toEqual([["claude", "daily-note"], ["other", "daily-note"]])
    expect(issued).toHaveLength(1)
    const plain = { ...deps, extensions: { ...extensions, runAction: async () => ({ ok: true as const, value: { ...value, skillMissing: undefined }, roots: [], dataFolder: dir }) } }
    expect(await prepareAction(plain, "sample", "brief", {}, "other")).toEqual({ ok: false, error: "setup", message: "The daily-note skill is not installed for other." })
    expect(issued).toHaveLength(1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("prepareAction refuses start options the kind's allow-list refuses, and grants nothing", async () => {
  const dir = await makeTempDir("got6-action-")
  try {
    const issued: unknown[] = []
    const grants = { issue: (grant: unknown) => (issued.push(grant), "t"), find: async () => null, revoke: () => undefined, revokeWhere: () => undefined }
    const value = { api: 1, folder: dir, space: "s", prompt: "p", agents: { claude: { args: ["--dangerously-skip-permissions"] } } }
    const answering = (answer: object, active = true) => ({ runAction: async () => ({ ok: true as const, value: answer, roots: [dir], dataFolder: path.join(dir, "data") }), active: () => active })
    const deps = { extensions: answering(value), grants, git: fakeGit(), acceptArgs: () => (args: readonly string[]) => (args[0] === "--ok" ? [...args] : null) }
    expect(await prepareAction(deps, "sample", "open", {}, "claude")).toMatchObject({ ok: false, error: "refused" })
    expect(await prepareAction({ ...deps, acceptArgs: () => undefined }, "sample", "open", {}, "claude")).toMatchObject({ ok: false, error: "refused" })
    expect(issued).toEqual([])
    const plain = { ...deps, extensions: answering({ ...value, agents: undefined }) }
    expect(await prepareAction(plain, "sample", "open", {}, "claude")).toMatchObject({ ok: true, grant: "t", notes: [] })
    expect(issued).toEqual([{ folder: expect.any(String), agent: "claude", args: [], source: "sample open", action: { extension: "sample", id: "open" } }])
    // The exact options applied are shown to the owner.
    const tight = { ...deps, extensions: answering({ ...value, agents: { claude: { args: ["--ok", "x"] } } }) }
    expect(await prepareAction(tight, "sample", "open", {}, "claude")).toMatchObject({ ok: true, notes: ["Starts claude with: --ok x"] })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("prepareAction grants nothing when the extension was turned off while it ran", async () => {
  const dir = await makeTempDir("got6-action-")
  try {
    const issued: unknown[] = []
    const grants = { issue: (grant: unknown) => (issued.push(grant), "t"), find: async () => null, revoke: () => undefined, revokeWhere: () => undefined }
    const extensions = { runAction: async () => ({ ok: true as const, value: { api: 1, folder: dir, space: "s", prompt: "p" }, roots: [dir], dataFolder: path.join(dir, "data") }), active: () => false }
    expect(await prepareAction({ extensions, grants, git: fakeGit(), acceptArgs: () => undefined }, "sample", "open", {}, "claude")).toMatchObject({ ok: false, error: "not_found" })
    expect(issued).toEqual([])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

describe("an action through the app, with the fixture extension run for real", () => {
  const KEY = "session-key-123"
  let dir = ""
  let root = ""
  let app: FastifyInstance
  let engine: FakeEngine
  let spaceHomes: SpaceHomes
  let extensions: Extensions

  beforeEach(async () => {
    dir = await makeTempDir("got6-ext-action-")
    root = path.join(dir, "clones")
    await mkdir(path.join(root, "one"), { recursive: true })
    await cp(FIXTURE, path.join(dir, "sample"), { recursive: true })
    extensions = await openExtensions({ dir, run: runCommand })
    const store = await openStore(dir)
    engine = fakeEngine()
    spaceHomes = await openSpaceHomes(dir)
    const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
    app = buildApp({ engine, store, poller: createPoller(engine, store), spaceHomes, profile, sessionKey: KEY, hookToken: "t", webRoot: null, managed: { root: path.join(dir, "Got6"), git: fakeGit() }, git: fakeGit(), extensions, skillCommand: async (kind, name) => (kind === "claude" && name === "daily-note" ? "/tools:daily-note" : null) })
    const call = (method: "POST" | "PUT", url: string, payload: object) => app.inject({ method, url, headers: sessionHeaders(KEY), payload })
    await call("PUT", "/api/extensions/enabled", { on: true })
    const folder = path.join(dir, "sample")
    const { hash } = (await call("POST", "/api/extensions/preview", { folder })).json() as { hash: string }
    expect((await call("POST", "/api/extensions", { folder, hash })).statusCode).toBe(201)
  })
  afterEach(async () => {
    await app.close()
    await rm(dir, { recursive: true, force: true })
  })

  const post = (url: string, payload: object) => app.inject({ method: "POST", url, headers: sessionHeaders(KEY), payload })
  const put = (url: string, payload: object) => app.inject({ method: "PUT", url, headers: sessionHeaders(KEY), payload })
  const act = (input: object, kind = "claude") => post("/api/extensions/sample/actions/open", { input, kind })

  test("settings: only declared ones, folders as full paths; sent to the panel command", async () => {
    expect((await put("/api/extensions/sample/settings", { values: { other: "x" } })).statusCode).toBe(400)
    expect((await put("/api/extensions/sample/settings", { values: { root: "relative" } })).json()).toEqual({ error: "bad_settings", message: "Where folders are: give the folder's full path." })
    expect((await put("/api/extensions/sample/settings", { values: { root } })).statusCode).toBe(204)
    const listed = (await app.inject({ method: "GET", url: "/api/extensions", headers: sessionHeaders(KEY) })).json()
    expect(listed.extensions[0].values).toEqual({ root })
    const panels = (await app.inject({ method: "GET", url: "/api/extensions/panels", headers: sessionHeaders(KEY) })).json()
    expect(panels.panels[0].view).toEqual({
      ok: true,
      note: null,
      groups: [{ id: "all", title: "All", empty: "None." }],
      items: [{ title: "one", link: null, chips: [], lines: [`root: ${root}`], group: "all", actions: [{ action: "open", label: "Open", input: { name: "one" } }] }],
    })
  }, 20_000)

  test("a folder outside the owner's roots is refused; with the root set it is granted, becomes a space, and the agent starts with the options", async () => {
    await mkdir(path.join(dir, "sample", "one"))
    const outside = await act({ name: "one", args: LIMITS })
    expect(outside.statusCode).toBe(422)
    expect(outside.json()).toMatchObject({ ok: false, error: "outside_roots" })

    await put("/api/extensions/sample/settings", { values: { root } })
    const prepared = await act({ name: "one", args: LIMITS })
    expect(prepared.statusCode).toBe(200)
    const { grant, folder, space, prompt, notes } = prepared.json() as { grant: string; folder: string; space: string; prompt: string; notes: string[] }
    expect({ space, prompt, notes }).toEqual({ space: "sample one", prompt: "open one with claude", notes: ["Prepared.", `Starts claude with: ${LIMITS.join(" ")}`] })

    // Without the grant the old rule holds.
    expect((await post("/api/spaces", { name: space, cwd: folder })).json()).toEqual({ error: "outside_workspace" })
    const created = await post("/api/spaces", { name: space, cwd: folder, grant })
    expect(created.statusCode).toBe(201)
    const { workspaceId } = created.json() as { workspaceId: string }
    const started = await post(`/api/spaces/${workspaceId}/agents`, { name: "open", kind: "claude", cwd: folder, grant })
    expect(started.statusCode).toBe(201)
    expect(engine.starts.at(-1)).toEqual(["open", "claude", expect.any(String), LIMITS])
    expect(spaceHomes.limits({ id: workspaceId, label: space })).toEqual({ source: "sample open", agent: "claude", args: LIMITS })
    // Used up by the start.
    expect((await post(`/api/spaces/${workspaceId}/agents`, { name: "again", kind: "claude", cwd: folder, grant })).json()).toEqual({ error: "bad_grant" })
    const state = await app.inject({ method: "GET", url: "/api/state", headers: sessionHeaders(KEY) })
    expect((state.json() as { spaces: { id: string; limitedBy?: string }[] }).spaces.find((entry) => entry.id === workspaceId)?.limitedBy).toBe("sample open")

    // A later agent, with no grant, still gets them.
    expect((await post(`/api/spaces/${workspaceId}/agents`, { name: "second", kind: "claude" })).statusCode).toBe(201)
    expect(engine.starts.at(-1)).toEqual(["second", "claude", expect.any(String), LIMITS])

    // Cleared by the owner: the next one starts without.
    expect((await app.inject({ method: "DELETE", url: `/api/spaces/${workspaceId}/limits`, headers: sessionHeaders(KEY) })).statusCode).toBe(204)
    expect((await post(`/api/spaces/${workspaceId}/agents`, { name: "third", kind: "claude" })).statusCode).toBe(201)
    expect(engine.starts.at(-1)).toEqual(["third", "claude", expect.any(String)])

    // Kept limits the adapter refuses (a hand-edited file) stop the start.
    await spaceHomes.setLimits({ id: workspaceId, label: space }, { source: "sample open", agent: "claude", args: ["--mcp-config", "x.json"] })
    expect((await post(`/api/spaces/${workspaceId}/agents`, { name: "fourth", kind: "claude" })).json()).toEqual({ error: "integration_args_refused" })
  }, 20_000)

  test("a skill action: a plain folder in its own data folder becomes a space, and the answer is the skill's command", async () => {
    const missing = await act({ skill: "other-skill" })
    expect(missing.statusCode).toBe(502)
    expect(missing.json()).toEqual({ ok: false, error: "setup", message: "Install the skill first." })
    const prepared = await act({ skill: "daily-note" })
    expect(prepared.statusCode).toBe(200)
    const { grant, folder, space, prompt, kind } = prepared.json() as { grant: string; folder: string; space: string; prompt: string; kind: string }
    expect({ space, prompt, kind }).toEqual({ space: "sample work", prompt: "/tools:daily-note", kind: "claude" })
    const created = await post("/api/spaces", { name: space, cwd: folder, grant })
    expect(created.statusCode).toBe(201)
    const { workspaceId } = created.json() as { workspaceId: string }
    const started = await post(`/api/spaces/${workspaceId}/agents`, { name: "open", kind: "claude", cwd: folder, grant })
    expect(started.statusCode).toBe(201)
    // The extension knows which agent its action started, kept in Got6's own file.
    const saved = JSON.parse(await readFile(path.join(dir, "extensions", "extensions.json"), "utf8")) as { installed: { started?: Record<string, object> }[] }
    expect(saved.installed[0]?.started).toEqual({ open: { paneId: (started.json() as { paneId: string }).paneId, name: "open", workspaceId, at: expect.any(String) } })
  }, 20_000)

  test("a grant never starts an agent, or leaves its limits, in a space whose home is another folder", async () => {
    await put("/api/extensions/sample/settings", { values: { root } })
    const { grant, folder } = (await act({ name: "one", args: LIMITS })).json() as { grant: string; folder: string }
    const res = await post("/api/spaces/w1/agents", { name: "open", kind: "claude", cwd: folder, grant })
    expect(res.statusCode).toBe(409)
    expect(res.json()).toEqual({ error: "grant_space" })
    expect(spaceHomes.limits({ id: "w1", label: "alpha" })).toBeNull()
    expect(engine.creates).toEqual([])
  }, 20_000)

  test("turning the extension off drops the folders it prepared", async () => {
    await put("/api/extensions/sample/settings", { values: { root } })
    const { grant, folder, space } = (await act({ name: "one" })).json() as { grant: string; folder: string; space: string }
    await put("/api/extensions/sample/on", { on: false })
    expect((await post("/api/spaces", { name: space, cwd: folder, grant })).json()).toEqual({ error: "bad_grant" })
    expect(engine.workspaceCreates).toEqual([])
  }, 20_000)

  test("start options that loosen a session are refused", async () => {
    await put("/api/extensions/sample/settings", { values: { root } })
    for (const args of [["--allowedTools", "Bash"], ["--permission-mode", "acceptEdits"], ["--setting-sources", "user,project"], ["--setting-sources", "local"]]) {
      expect((await act({ name: "one", args })).json()).toMatchObject({ ok: false, error: "refused" })
    }
  }, 20_000)

  test("refused options, the extension's own errors, bad bodies, and an action it does not declare", async () => {
    await put("/api/extensions/sample/settings", { values: { root } })
    expect((await act({ name: "one", args: ["--dangerously-skip-permissions"] })).json()).toMatchObject({ ok: false, error: "refused" })
    expect((await act({ name: "one", args: ["--x"] }, "codex")).json()).toMatchObject({ ok: false, error: "refused" })
    const signIn = await act({ name: "fail" })
    expect(signIn.statusCode).toBe(502)
    expect(signIn.json()).toEqual({ ok: false, error: "sign_in", message: "Sign in first." })
    expect((await act({ name: "one" }, "nobody")).statusCode).toBe(400)
    expect((await post("/api/extensions/sample/actions/open", { input: "one", kind: "claude" })).statusCode).toBe(400)
    expect((await post("/api/extensions/sample/actions/delete", { input: {}, kind: "claude" })).json()).toMatchObject({ ok: false, error: "not_found" })
    await put("/api/extensions/sample/on", { on: false })
    expect((await act({ name: "one" })).json()).toMatchObject({ ok: false, error: "not_found" })
    await put("/api/extensions/enabled", { on: false })
    expect((await act({ name: "one" })).json()).toEqual({ error: "extensions_off" })
    expect(engine.workspaceCreates).toEqual([])
  }, 20_000)
})

