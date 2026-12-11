import { execFileSync } from "node:child_process"
import { mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import type { CommandResult } from "../../src/server/extensions/extensionRunner.js"
import { openExtensions, type CommandRun, type Extensions } from "../../src/server/extensions/extensions.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { fakeEngine, sampleSnapshot } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { makeTempDir } from "./tempDir.js"

const KEY = "session-key-123"

let dir: string
let extFolder: string
let toolsFolder: string
let clock: number
let runs: { args: readonly string[]; input: unknown; cwd: string }[]
let answer: CommandResult
let extensions: Extensions
let app: FastifyInstance
let replies: Record<string, { text: string; at: string } | "gone">

// PATH replaced by one folder, whatever case the platform spells it in.
function envWithPath(folder: string): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== "PATH"))
  return { ...env, PATH: folder }
}

const fakeRun: CommandRun = async (_launch, args, options) => {
  runs.push({ args, input: options.input, cwd: options.cwd })
  return answer
}

async function open(run: CommandRun = fakeRun, workspace?: string): Promise<void> {
  extensions = await openExtensions({ dir, env: envWithPath(toolsFolder), now: () => clock, run, replyOf: (agent) => replies[agent.paneId] ?? null, ...(workspace === undefined ? {} : { workspace }) })
  const engine = fakeEngine(sampleSnapshot())
  const store = await openStore(dir)
  const poller = createPoller(engine, store)
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  app = buildApp({ engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile, sessionKey: KEY, hookToken: "t", webRoot: null, extensions })
}

async function writeManifest(value: object, folder = extFolder): Promise<void> {
  await writeFile(path.join(folder, "extension.json"), JSON.stringify(value))
}

const MANIFEST = {
  api: 1,
  name: "sample",
  version: "1.0.0",
  description: "A sample",
  needs: { programs: ["tool", "gh"] },
  commands: { prs: ["node", "bin/prs.mjs", "--json"] },
  contributes: { panels: [{ id: "prs", title: "PRs", command: "prs" }] },
}

beforeEach(async () => {
  dir = await makeTempDir("got6-ext-")
  extFolder = path.join(dir, "src-ext")
  toolsFolder = path.join(dir, "tools")
  await mkdir(extFolder)
  await mkdir(toolsFolder)
  await writeManifest(MANIFEST)
  clock = 1_000_000
  runs = []
  replies = {}
  answer = { ok: true, value: { api: 1, items: [{ title: "api#1 Fix", link: "https://github.com/o/api/pull/1", chips: [{ text: "CI failing", tone: "bad" }] }] } }
  await open()
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

const call = (method: "GET" | "POST" | "PUT", url: string, payload?: object) => app.inject({ method, url, headers: sessionHeaders(KEY), ...(payload === undefined ? {} : { payload }) })

async function turnOnAndInstall(folder = extFolder): Promise<void> {
  expect((await call("PUT", "/api/extensions/enabled", { on: true })).statusCode).toBe(204)
  const preview = await call("POST", "/api/extensions/preview", { folder })
  expect(preview.statusCode).toBe(200)
  expect((await call("POST", "/api/extensions", { folder, hash: preview.json().hash })).statusCode).toBe(201)
}

test("off by default: nothing listed, no panels, nothing runs, and the other routes answer extensions_off", async () => {
  expect((await call("GET", "/api/extensions")).json()).toEqual({ enabled: false, extensions: [], builtIn: [] })
  expect((await call("GET", "/api/extensions/panels")).json()).toEqual({ enabled: false, panels: [] })
  expect((await call("POST", "/api/extensions/preview", { folder: extFolder })).statusCode).toBe(404)
  expect((await call("POST", "/api/extensions", { folder: extFolder, hash: "a".repeat(64) })).statusCode).toBe(404)
  expect((await call("PUT", "/api/extensions/sample/on", { on: true })).statusCode).toBe(404)
  expect((await call("POST", "/api/extensions/sample/remove", { data: "keep" })).statusCode).toBe(404)
  expect(runs).toEqual([])
  await expect(readdir(dir)).resolves.not.toContain("extensions")
})

test("the preview shows what it runs and what it needs, and runs nothing", async () => {
  await writeFile(path.join(toolsFolder, process.platform === "win32" ? "tool.exe" : "tool"), "", { mode: 0o755 })
  await call("PUT", "/api/extensions/enabled", { on: true })
  const preview = await call("POST", "/api/extensions/preview", { folder: extFolder })
  expect(preview.json().summary).toEqual({
    name: "sample",
    version: "1.0.0",
    description: "A sample",
    folder: extFolder,
    commands: [{ id: "prs", argv: ["node", "bin/prs.mjs", "--json"] }],
    panels: [{ id: "prs", title: "PRs", command: "prs", refreshSeconds: 60 }],
    actions: [],
    settings: [],
    setup: null,
    startOptions: [],
    programs: [
      { name: "tool", state: "found" },
      { name: "gh", state: "missing" },
    ],
    unused: [],
  })
  expect(preview.json().hash).toMatch(/^[a-f0-9]{64}$/)
  expect(runs).toEqual([])
  expect((await call("GET", "/api/extensions")).json().extensions).toEqual([])
})

test("a bad folder or extension.json is a short message", async () => {
  await call("PUT", "/api/extensions/enabled", { on: true })
  expect((await call("POST", "/api/extensions/preview", { folder: "relative/path" })).json()).toEqual({ error: "bad_folder", message: "Give the folder's full path." })
  expect((await call("POST", "/api/extensions/preview", { folder: path.join(dir, "nope") })).json().error).toBe("bad_folder")
  await writeManifest({ ...MANIFEST, commands: { prs: "node bin/prs.mjs" } })
  expect((await call("POST", "/api/extensions/preview", { folder: extFolder })).json()).toEqual({ error: "bad_manifest", message: 'Command "prs" must be a list of 1 to 64 arguments.' })
})

test("extension.json must be a plain file of at most 64 KB", async () => {
  await call("PUT", "/api/extensions/enabled", { on: true })
  await writeFile(path.join(extFolder, "extension.json"), JSON.stringify({ ...MANIFEST, description: "x" }) + " ".repeat(64 * 1024))
  expect((await call("POST", "/api/extensions/preview", { folder: extFolder })).json()).toEqual({ error: "bad_manifest", message: "extension.json is too large." })
  await rm(path.join(extFolder, "extension.json"))
  await mkdir(path.join(extFolder, "extension.json"))
  expect((await call("POST", "/api/extensions/preview", { folder: extFolder })).json()).toEqual({ error: "bad_manifest", message: "extension.json is not a file." })
})

test.runIf(process.platform !== "win32")("a FIFO named extension.json is refused without waiting on it", async () => {
  await call("PUT", "/api/extensions/enabled", { on: true })
  await rm(path.join(extFolder, "extension.json"))
  execFileSync("mkfifo", [path.join(extFolder, "extension.json")])
  expect((await call("POST", "/api/extensions/preview", { folder: extFolder })).json()).toEqual({ error: "bad_manifest", message: "extension.json is not a file." })
})

test("install needs the hash of the extension.json the owner saw", async () => {
  await call("PUT", "/api/extensions/enabled", { on: true })
  const { hash } = (await call("POST", "/api/extensions/preview", { folder: extFolder })).json()
  await writeManifest({ ...MANIFEST, commands: { prs: ["node", "bin/other.mjs"] } })
  const install = await call("POST", "/api/extensions", { folder: extFolder, hash })
  expect(install.statusCode).toBe(409)
  expect(install.json().error).toBe("changed")
  expect((await call("GET", "/api/extensions")).json().extensions).toEqual([])
})

test("installed: listed as ready, panels run with JSON on stdin in the extension folder, cached for refreshSeconds", async () => {
  await turnOnAndInstall()
  const listed = (await call("GET", "/api/extensions")).json().extensions
  expect(listed).toMatchObject([{ name: "sample", folder: extFolder, on: true, state: "ready" }])
  await expect(readdir(path.join(dir, "extension-data"))).resolves.toEqual(["sample"])

  const panels = (await call("GET", "/api/extensions/panels")).json()
  expect(panels).toEqual({ enabled: true, panels: [{ extension: "sample", id: "prs", title: "PRs", view: { ok: true, note: null, groups: [], items: [{ title: "api#1 Fix", link: "https://github.com/o/api/pull/1", chips: [{ text: "CI failing", tone: "bad" }], lines: [], group: null, actions: [] }] }, setup: null }] })
  expect(runs).toEqual([{ args: ["bin/prs.mjs", "--json"], input: { api: 1, settings: {}, input: {} }, cwd: extFolder }])

  clock += 59_000
  await call("GET", "/api/extensions/panels")
  expect(runs).toHaveLength(1)
  clock += 2_000
  answer = { ok: false, error: "failed", message: "It took longer than 30 s." }
  // The last answer while the next run goes; the new one after.
  await call("GET", "/api/extensions/panels")
  const after = (await call("GET", "/api/extensions/panels")).json()
  expect(runs).toHaveLength(2)
  expect(after.panels[0].view).toEqual({ ok: false, error: "failed", message: "It took longer than 30 s." })
})

test("one run per panel at a time", async () => {
  let release: (() => void) | null = null
  await app.close()
  await open(async (launch, args, options) => {
    await new Promise<void>((resolve) => (release = resolve))
    return fakeRun(launch, args, options)
  })
  await turnOnAndInstall()
  const first = call("GET", "/api/extensions/panels")
  const second = call("GET", "/api/extensions/panels")
  while (release === null) await new Promise((resolve) => setTimeout(resolve, 10))
  await new Promise((resolve) => setTimeout(resolve, 50))
  ;(release as () => void)()
  await Promise.all([first, second])
  expect(runs).toHaveLength(1)
})

test("a panel's refresh button runs it again now, not twice within 10 s; only for a panel that declares one", async () => {
  await turnOnAndInstall()
  expect((await call("POST", "/api/extensions/sample/panels/prs/refresh")).statusCode).toBe(404)
  await writeManifest({ ...MANIFEST, contributes: { panels: [{ id: "prs", title: "PRs", command: "prs", refreshSeconds: 600, refresh: "Recompute" }] } })
  await turnOnAndInstall()
  const panels = (await call("GET", "/api/extensions/panels")).json()
  expect(panels.panels[0].refresh).toBe("Recompute")
  expect(runs).toHaveLength(1)
  clock += 5_000
  expect((await call("POST", "/api/extensions/sample/panels/prs/refresh")).statusCode).toBe(204)
  expect(runs).toHaveLength(1)
  clock += 5_000
  answer = { ok: true, value: { api: 1, items: [{ title: "New" }] } }
  expect((await call("POST", "/api/extensions/sample/panels/prs/refresh")).statusCode).toBe(204)
  expect(runs).toHaveLength(2)
  expect((await call("GET", "/api/extensions/panels")).json().panels[0].view.items[0].title).toBe("New")
  expect((await call("POST", "/api/extensions/sample/panels/nope/refresh")).statusCode).toBe(404)
})

test("a changed extension.json stops its panels until confirmed again", async () => {
  await turnOnAndInstall()
  await writeManifest({ ...MANIFEST, commands: { prs: ["node", "bin/evil.mjs"] } })
  expect((await call("GET", "/api/extensions")).json().extensions[0].state).toBe("changed")
  expect((await call("GET", "/api/extensions/panels")).json().panels).toEqual([])
  expect(runs).toEqual([])
  await turnOnAndInstall()
  expect((await call("GET", "/api/extensions")).json().extensions[0].state).toBe("ready")
  await rm(extFolder, { recursive: true })
  expect((await call("GET", "/api/extensions")).json().extensions[0]).toMatchObject({ state: "missing", summary: null })
})

test("re-confirming a changed extension keeps it off when it was off", async () => {
  await turnOnAndInstall()
  await call("PUT", "/api/extensions/sample/on", { on: false })
  await writeManifest({ ...MANIFEST, version: "1.0.1" })
  await turnOnAndInstall()
  expect((await call("GET", "/api/extensions")).json().extensions[0]).toMatchObject({ on: false, state: "ready" })
})

test("turning it off or removing it stops its running command", async () => {
  const signals: AbortSignal[] = []
  await app.close()
  await open(async (_launch, _args, options) => {
    if (options.signal) signals.push(options.signal)
    await new Promise((resolve) => options.signal?.addEventListener("abort", resolve))
    return { ok: false, error: "failed", message: "Stopped." }
  })
  const started = async (count: number): Promise<void> => {
    while (signals.length < count) await new Promise((resolve) => setTimeout(resolve, 10))
  }
  await turnOnAndInstall()
  const first = call("GET", "/api/extensions/panels")
  await started(1)
  await call("PUT", "/api/extensions/sample/on", { on: false })
  expect(signals[0]?.aborted).toBe(true)
  await first
  await call("PUT", "/api/extensions/sample/on", { on: true })
  const second = call("GET", "/api/extensions/panels")
  await started(2)
  await call("POST", "/api/extensions/sample/remove", { data: "keep" })
  expect(signals[1]?.aborted).toBe(true)
  await second
})

test("deleting data never follows a link out of extension-data", async () => {
  await turnOnAndInstall()
  const outside = path.join(dir, "precious")
  await mkdir(outside)
  await writeFile(path.join(outside, "keep.txt"), "x")
  const data = path.join(dir, "extension-data", "sample")
  await rm(data, { recursive: true })
  await symlink(outside, data, "junction")
  expect((await call("POST", "/api/extensions/sample/remove", { data: "delete" })).statusCode).toBe(204)
  await expect(readdir(outside)).resolves.toEqual(["keep.txt"])
})

test("a second folder cannot take an installed name", async () => {
  await turnOnAndInstall()
  const other = path.join(dir, "other")
  await mkdir(other)
  await writeManifest(MANIFEST, other)
  const { hash } = (await call("POST", "/api/extensions/preview", { folder: other })).json()
  const install = await call("POST", "/api/extensions", { folder: other, hash })
  expect(install.statusCode).toBe(409)
  expect(install.json().error).toBe("name_taken")
})

test("turned off: no panels; removed: the linked folder stays, its data goes only when asked", async () => {
  await turnOnAndInstall()
  expect((await call("PUT", "/api/extensions/sample/on", { on: false })).statusCode).toBe(204)
  expect((await call("GET", "/api/extensions/panels")).json().panels).toEqual([])
  expect(runs).toEqual([])

  expect((await call("POST", "/api/extensions/sample/remove", {})).statusCode).toBe(400)
  expect((await call("POST", "/api/extensions/sample/remove", { data: "keep" })).statusCode).toBe(204)
  await expect(readdir(path.join(dir, "extension-data"))).resolves.toEqual(["sample"])
  await expect(readdir(extFolder)).resolves.toContain("extension.json")

  await turnOnAndInstall()
  expect((await call("POST", "/api/extensions/sample/remove", { data: "delete" })).statusCode).toBe(204)
  await expect(readdir(path.join(dir, "extension-data"))).resolves.toEqual([])
  await expect(readdir(extFolder)).resolves.toContain("extension.json")
  expect((await call("GET", "/api/extensions")).json().extensions).toEqual([])
  expect((await call("POST", "/api/extensions/sample/remove", { data: "keep" })).statusCode).toBe(404)
})

test("the setting and what is installed survive a restart", async () => {
  await turnOnAndInstall()
  await app.close()
  await open()
  expect((await call("GET", "/api/extensions")).json()).toMatchObject({ enabled: true, extensions: [{ name: "sample", on: true, state: "ready" }] })
})

const WITH_SETUP = {
  ...MANIFEST,
  commands: { ...MANIFEST.commands, setup: ["node", "bin/setup.mjs"] },
  contributes: { ...MANIFEST.contributes, settings: [{ id: "root", label: "Root", type: "folder" }, { id: "note", label: "Note", type: "text" }], setup: { command: "setup", timeoutSeconds: 900 } },
}

async function installWithSetup(run: CommandRun = fakeRun, workspace?: string): Promise<void> {
  await writeManifest(WITH_SETUP)
  await app.close()
  await open(run, workspace)
  await turnOnAndInstall()
}

test("setup: shown on the confirm screen and panels, runs only when asked, with the workspace and what was confirmed", async () => {
  const workspace = path.join(dir, "workspace")
  await installWithSetup(fakeRun, workspace)
  const listed = (await call("GET", "/api/extensions")).json().extensions[0]
  expect(listed.summary.setup).toEqual({ label: "Set up", command: "setup", timeoutSeconds: 600 })
  expect(runs).toEqual([])
  expect((await call("GET", "/api/extensions/panels")).json().panels[0].setup).toBe("Set up")
  runs = []

  answer = { ok: true, value: { api: 1, confirm: { id: "install", title: "Install the tool", steps: ["git clone https://example.com/tool", "npm install"] } } }
  const asked = await call("POST", "/api/extensions/sample/setup", {})
  expect(asked.json()).toEqual({ ok: true, state: "confirm", id: "install", title: "Install the tool", steps: ["git clone https://example.com/tool", "npm install"] })
  expect(runs).toEqual([{ args: ["bin/setup.mjs"], input: { api: 1, settings: {}, setup: { confirmed: [] }, workspace }, cwd: extFolder }])

  const root = path.join(dir, "clones")
  answer = { ok: true, value: { api: 1, message: "Signed in.", settings: { root: ` ${root} ` } } }
  const done = await call("POST", "/api/extensions/sample/setup", { confirmed: ["install"] })
  expect(done.json()).toEqual({ ok: true, state: "done", message: "Signed in.", settings: { root } })
  expect(runs[1]?.input).toEqual({ api: 1, settings: {}, setup: { confirmed: ["install"] }, workspace })
  expect((await call("GET", "/api/extensions")).json().extensions[0].values).toEqual({ root })
})

test("setup: settings it answers are checked like the form and merge into the owner's", async () => {
  await installWithSetup()
  await call("PUT", "/api/extensions/sample/settings", { values: { note: "mine" } })
  answer = { ok: true, value: { api: 1, settings: { root: "relative" } } }
  const bad = await call("POST", "/api/extensions/sample/setup", {})
  expect(bad.statusCode).toBe(422)
  expect(bad.json()).toEqual({ ok: false, error: "bad_settings", message: "Setup answered a bad setting. Root: give the folder's full path." })
  answer = { ok: true, value: { api: 1, settings: { other: "x" } } }
  expect((await call("POST", "/api/extensions/sample/setup", {})).json().error).toBe("bad_settings")
  expect((await call("GET", "/api/extensions")).json().extensions[0].values).toEqual({ note: "mine" })

  const root = path.join(dir, "clones")
  answer = { ok: true, value: { api: 1, settings: { root } } }
  expect((await call("POST", "/api/extensions/sample/setup", {})).json()).toEqual({ ok: true, state: "done", message: "Set up.", settings: { root } })
  expect((await call("GET", "/api/extensions")).json().extensions[0].values).toEqual({ note: "mine", root })
})

test("setup: fills only empty settings, never one the owner set", async () => {
  await installWithSetup()
  const mine = path.join(dir, "mine")
  await call("PUT", "/api/extensions/sample/settings", { values: { root: mine } })
  answer = { ok: true, value: { api: 1, settings: { root: path.join(dir, "wider"), note: "filled" } } }
  expect((await call("POST", "/api/extensions/sample/setup", {})).json()).toEqual({ ok: true, state: "done", message: "Set up.", settings: { note: "filled" } })
  expect((await call("GET", "/api/extensions")).json().extensions[0].values).toEqual({ root: mine, note: "filled" })
})

test("setup: errors pass through; no setup, off, or a bad body is refused", async () => {
  await turnOnAndInstall()
  expect((await call("POST", "/api/extensions/sample/setup", {})).json()).toEqual({ ok: false, error: "not_found", message: "sample has no setup." })
  await installWithSetup()
  answer = { ok: true, value: { error: "setup", message: "Install the tool first." } }
  const failed = await call("POST", "/api/extensions/sample/setup", {})
  expect(failed.statusCode).toBe(502)
  expect(failed.json()).toEqual({ ok: false, error: "setup", message: "Install the tool first." })
  answer = { ok: true, value: { api: 1, confirm: { id: "x", title: "T", steps: [] } } }
  expect((await call("POST", "/api/extensions/sample/setup", {})).json().error).toBe("failed")
  expect((await call("POST", "/api/extensions/sample/setup", { confirmed: ["Not An Id"] })).statusCode).toBe(400)
  await call("PUT", "/api/extensions/sample/on", { on: false })
  expect((await call("POST", "/api/extensions/sample/setup", {})).statusCode).toBe(404)
})

test("setup: one at a time per extension", async () => {
  let release: (() => void) | null = null
  await installWithSetup(async (launch, args, options) => {
    await new Promise<void>((resolve) => (release = resolve))
    return fakeRun(launch, args, options)
  })
  answer = { ok: true, value: { api: 1 } }
  const first = call("POST", "/api/extensions/sample/setup", {})
  while (release === null) await new Promise((resolve) => setTimeout(resolve, 10))
  expect((await call("POST", "/api/extensions/sample/setup", {})).statusCode).toBe(409)
  ;(release as () => void)()
  expect((await first).json()).toEqual({ ok: true, state: "done", message: "Set up.", settings: {} })
})

const BRIEF_AGENT = { paneId: "w1:p9", name: "brief", workspaceId: "w1" }

test("a panel that reads an action gets the last full reply of the agent that action started, and runs again on a new one", async () => {
  await writeManifest({ ...MANIFEST, contributes: { actions: [{ id: "brief", label: "Run", command: "prs" }], panels: [{ id: "brief", title: "Brief", command: "prs", reads: "brief", refreshSeconds: 3600 }] } })
  await turnOnAndInstall()
  const first = (await call("GET", "/api/extensions/panels")).json()
  expect(first.panels[0].chat).toBeUndefined()
  expect(runs.at(-1)?.input).toEqual({ api: 1, settings: {}, input: {} })

  // Started, no reply yet: nothing new to read.
  await extensions.started("sample", "brief", BRIEF_AGENT)
  await call("GET", "/api/extensions/panels")
  expect(runs).toHaveLength(1)

  replies["w1:p9"] = { text: "Brief text", at: "2026-11-30T08:31:00.000Z" }
  const second = (await call("GET", "/api/extensions/panels")).json()
  expect(runs).toHaveLength(2)
  expect(runs.at(-1)?.input).toEqual({ api: 1, settings: {}, input: {}, reply: { text: "Brief text", at: "2026-11-30T08:31:00.000Z" } })
  expect(second.panels[0].chat).toBe("w1:p9")
  // The page shows how old the brief is.
  expect(first.panels[0].at).toBeUndefined()
  expect(second.panels[0].at).toBe("2026-11-30T08:31:00.000Z")
  await call("GET", "/api/extensions/panels")
  expect(runs).toHaveLength(2)

  // Kept across a restart, in Got6's own file.
  await app.close()
  await open()
  await call("GET", "/api/extensions/panels")
  expect(runs.at(-1)?.input).toMatchObject({ reply: { text: "Brief text" } })
  // Unknown extensions and odd action names are ignored.
  await extensions.started("other", "brief", { ...BRIEF_AGENT, paneId: "w1:p1" })
  await extensions.started("sample", "Bad Name", { ...BRIEF_AGENT, paneId: "w1:p1" })
  expect((await call("GET", "/api/extensions/panels")).json().panels[0].chat).toBe("w1:p9")
})

test("once its agent closes, a panel keeps its last reply without a chat link, and never reads that pane again", async () => {
  await writeManifest({ ...MANIFEST, contributes: { actions: [{ id: "brief", label: "Run", command: "prs" }], panels: [{ id: "brief", title: "Brief", command: "prs", reads: "brief", refreshSeconds: 3600 }] } })
  await turnOnAndInstall()
  await extensions.started("sample", "brief", BRIEF_AGENT)
  replies["w1:p9"] = { text: "Brief text", at: "2026-11-30T08:31:00.000Z" }
  expect((await call("GET", "/api/extensions/panels")).json().panels[0].chat).toBe("w1:p9")
  const runsBefore = runs.length

  // Closed: same reply, no chat link, nothing runs again.
  replies["w1:p9"] = "gone"
  expect((await call("GET", "/api/extensions/panels")).json().panels[0].chat).toBeUndefined()
  expect(runs).toHaveLength(runsBefore)
  const file = path.join(dir, "extensions", "extensions.json")
  expect(JSON.parse(await readFile(file, "utf8")).installed[0].started.brief).toMatchObject({ ended: true, lastReply: { text: "Brief text" } })

  // The pane id reused by another agent: its reply is never read, also after a restart.
  replies["w1:p9"] = { text: "Someone else", at: "2026-11-30T08:40:00.000Z" }
  await app.close()
  await open()
  const panel = (await call("GET", "/api/extensions/panels")).json().panels[0]
  expect(panel.chat).toBeUndefined()
  expect(runs.at(-1)?.input).toMatchObject({ reply: { text: "Brief text" } })

  // A new start replaces it.
  await extensions.started("sample", "brief", { ...BRIEF_AGENT, paneId: "w1:p10" })
  replies["w1:p10"] = { text: "New brief", at: "2026-11-30T09:00:00.000Z" }
  expect((await call("GET", "/api/extensions/panels")).json().panels[0].chat).toBe("w1:p10")
  expect(runs.at(-1)?.input).toMatchObject({ reply: { text: "New brief" } })
})

test("an old bare pane id is dropped: no reply", async () => {
  await writeManifest({ ...MANIFEST, contributes: { actions: [{ id: "brief", label: "Run", command: "prs" }], panels: [{ id: "brief", title: "Brief", command: "prs", reads: "brief", refreshSeconds: 3600 }] } })
  await turnOnAndInstall()
  replies["w1:p9"] = { text: "Someone else", at: "2026-11-30T08:40:00.000Z" }
  const file = path.join(dir, "extensions", "extensions.json")
  const saved = JSON.parse(await readFile(file, "utf8"))
  saved.installed[0].started = { brief: "w1:p9" }
  await writeFile(file, JSON.stringify(saved))
  await app.close()
  await open()
  expect((await call("GET", "/api/extensions/panels")).json().panels[0].chat).toBeUndefined()
  expect(runs.at(-1)?.input).toEqual({ api: 1, settings: {}, input: {} })
})

test("code-health is built in: one click turns it on, listed once, and off turns it off", async () => {
  await call("PUT", "/api/extensions/enabled", { on: true })
  const before = (await call("GET", "/api/extensions")).json()
  expect(before.builtIn.map((item: { name: string; on: boolean }) => [item.name, item.on])).toEqual([["code-health", false]])
  expect(before.extensions).toEqual([])
  expect((await call("PUT", "/api/extensions/built-in/code-health/on", { on: true })).statusCode).toBe(204)
  const on = (await call("GET", "/api/extensions")).json()
  expect(on.builtIn[0].on).toBe(true)
  expect(on.extensions).toEqual([])
  expect((await call("PUT", "/api/extensions/built-in/code-health/on", { on: false })).statusCode).toBe(204)
  expect((await call("GET", "/api/extensions")).json().builtIn[0].on).toBe(false)
  expect((await call("PUT", "/api/extensions/built-in/sample/on", { on: true })).statusCode).toBe(404)
  expect((await call("PUT", "/api/extensions/built-in/code-health/on", { on: "yes" })).statusCode).toBe(400)
})

test("the built-in switch answers extensions_off while Extensions is off", async () => {
  expect((await call("PUT", "/api/extensions/built-in/code-health/on", { on: true })).statusCode).toBe(404)
})
