import { existsSync, realpathSync } from "node:fs"
import { mkdir, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { CODEX_HEADLESS, CODEX_SIGN_IN_NOTE } from "../../src/server/engine/codex/codexAppServer.js"
import { CODEX_SEARCH_FILES_NOTE, onlyOwnerInstructions } from "../../src/server/engine/codex/codexSearchRun.js"
import type { HeadlessAgent } from "../../src/server/engine/headless.js"
import { createSearchRunner, type SearchRunner } from "../../src/server/lead/searchRunner.js"
import { tempDir } from "./tempDir.js"

// The search run of a Codex lead against a fake `codex app-server` (a node script, never the real CLI).
const FAKE_CODEX = fileURLToPath(new URL("../fixtures/fake-codex.mjs", import.meta.url))
const FAKE: HeadlessAgent = { ...CODEX_HEADLESS, launch: () => ({ file: process.execPath, prefix: [FAKE_CODEX] }) }

let dir: string
let tmp: string
let env: Record<string, string>
let runner: SearchRunner

beforeEach(async () => {
  dir = await realpath(await tempDir("got6-search-test-"))
  tmp = await tempDir("got6-search-tmp-")
  env = { PATH: path.dirname(process.execPath), GOT6_MCP_TOKEN: "tok", GOT6_PANE_ID: "p1", FAKE_CODEX_LOG: path.join(dir, "log.txt"), FAKE_CODEX_SEARCH_LOG: path.join(dir, "search.txt"), FAKE_CODEX_SERVERS: JSON.stringify({ mine: {}, "other-one": {} }), FAKE_CODEX_OWNER_RULES: "Owner rule." }
  runner = createSearchRunner({ headlessFor: (kind) => (kind === "codex" ? FAKE : null), env: () => env, tmp: () => tmp })
})
afterEach(async () => {
  runner.killAll()
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
})

const search = (more: { signal?: AbortSignal; timeoutMs?: number; args?: string[]; accountFolder?: string | null } = {}) => runner.run("codex", { query: "tides in Piraeus", signal: new AbortController().signal, timeoutMs: 15_000, args: [], accountFolder: null, ...more })
interface Seen { args: string[]; cwd: string; pid: number; files: string[]; got6: string[]; home: string | null; params: Record<string, unknown>; text: string }
const seen = async (): Promise<Seen | null> => JSON.parse((await readFile(env.FAKE_CODEX_SEARCH_LOG ?? "", "utf8").catch(() => "null")).split("\n")[0] ?? "null")
const methods = async (): Promise<string[]> => (await readFile(env.FAKE_CODEX_LOG ?? "", "utf8").catch(() => "")).split("\n").filter((line) => line !== "")
const gone = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return false
  } catch {
    return true
  }
}

test("only a kind that can search this way can", () => {
  expect(runner.can("codex")).toBe(true)
  expect(runner.can("claude")).toBe(false)
})

test("a search answers with its text and links, and gives the run nothing but the query", async () => {
  expect(await search()).toEqual({ ok: true, text: "found: tides in Piraeus", sources: [{ title: "Example page", url: "https://example.com/a" }], queries: ["tides in Piraeus"] })
  const run = await seen()
  expect(run?.text).toBe("tides in Piraeus")
  expect(run?.got6).toEqual([])
  expect(run?.args.join(" ")).not.toContain("mcp_servers")
  expect(run?.args.join(" ")).toContain("--disable shell_tool")
  expect(run?.args).toContain('web_search="indexed"')
  expect(run?.params).toMatchObject({ sandbox: "read-only", approvalPolicy: "on-request", ephemeral: true, config: { web_search: "indexed", "mcp_servers.mine.enabled": false, "mcp_servers.other-one.enabled": false } })
  expect(String(run?.params.developerInstructions)).not.toContain("Owner rule")
  await vi.waitFor(() => expect(gone(run?.pid ?? 0)).toBe(true), { timeout: 5000 })
}, 30_000)

test("it starts in a fresh empty folder Got6 makes and removes", async () => {
  await search()
  const first = await seen()
  expect(first?.files).toEqual([])
  // realpath.native: Windows may give the same folder by its short name (RUNNER~1).
  expect(realpathSync.native(path.dirname(first?.cwd ?? ""))).toBe(realpathSync.native(tmp))
  expect(first?.params.cwd).toBe(first?.cwd)
  await rm(env.FAKE_CODEX_SEARCH_LOG ?? "")
  await search()
  expect((await seen())?.cwd).not.toBe(first?.cwd)
  expect(existsSync(first?.cwd ?? "")).toBe(false)
  expect(await readdir(tmp)).toEqual([])
}, 30_000)

test.each([
  ["the shell is on", { FAKE_CODEX_SHELL: "on" }],
  ["the shell is not listed", { FAKE_CODEX_SHELL: "missing" }],
  ["the shell check is refused", { FAKE_CODEX_SHELL: "error" }],
  ["another feature is on", { FAKE_CODEX_ON: "apps" }],
  ["the owner's servers can't be read", { FAKE_CODEX_NO_CONFIG: "1" }],
  ["an MCP server stays on", { FAKE_CODEX_SEARCH: "server" }],
  ["the MCP servers can't be confirmed off", { FAKE_CODEX_SEARCH: "noservers" }],
  ["it may write files", { FAKE_CODEX_SEARCH: "loose" }],
  ["an instructions file from elsewhere would be read", { FAKE_CODEX_SOURCES: '["/srv/other/AGENTS.md"]' }],
  ["it doesn't say which instruction files it reads", { FAKE_CODEX_SEARCH: "nofiles" }],
  ["it is not signed in", { FAKE_CODEX_NOAUTH: "1" }],
])("when %s, the query is never sent", async (_name, more) => {
  Object.assign(env, more)
  const result = await search()
  expect(result.ok).toBe(false)
  expect(await methods()).not.toContain("turn/start")
  expect(await seen()).toBeNull()
  expect(await readdir(tmp)).toEqual([])
}, 30_000)

// A Codex folder with both global files, and one more below it.
async function codexFolder(): Promise<string> {
  const home = path.join(dir, "codex-home")
  await mkdir(path.join(home, "sub"), { recursive: true })
  for (const file of ["AGENTS.md", "AGENTS.override.md", "other.md", "sub/AGENTS.md"]) await writeFile(path.join(home, file), "Be kind.")
  env.CODEX_HOME = home
  return home
}

test.each(["AGENTS.md", "AGENTS.override.md"])("the owner's own %s in the Codex folder does not stop the search", async (name) => {
  env.FAKE_CODEX_SOURCES = JSON.stringify([path.join(await codexFolder(), name)])
  expect(await search()).toMatchObject({ ok: true, text: "found: tides in Piraeus" })
}, 30_000)

test("any other instructions file stops the search and is named as the reason, also next to the owner's own", async () => {
  const home = await codexFolder()
  await writeFile(path.join(dir, "AGENTS.md"), "Not yours.")
  env.FAKE_CODEX_SOURCES = JSON.stringify([path.join(home, "AGENTS.md"), path.join(dir, "AGENTS.md")])
  expect(await search()).toEqual({ ok: false, note: CODEX_SEARCH_FILES_NOTE })
  expect(await methods()).not.toContain("turn/start")
}, 30_000)

test("only the two global files directly in the Codex folder count as the owner's, by real path", async () => {
  const home = await codexFolder()
  const link = path.join(dir, "linked-home")
  await symlink(home, link, "junction")
  expect(onlyOwnerInstructions([], home)).toBe(true)
  expect(onlyOwnerInstructions([path.join(home, "AGENTS.md"), path.join(home, "AGENTS.override.md")], home)).toBe(true)
  // The folder is a link: either way round it is the same file.
  expect(onlyOwnerInstructions([path.join(home, "AGENTS.md")], link)).toBe(true)
  expect(onlyOwnerInstructions([path.join(link, "AGENTS.md")], home)).toBe(true)
  for (const source of [path.join(home, "other.md"), path.join(home, "sub", "AGENTS.md"), path.join(dir, "AGENTS.md"), "AGENTS.md", "", null, {}]) expect(onlyOwnerInstructions([source], home)).toBe(false)
  // A file that is not there can't be told, also when the Codex folder has none.
  expect(onlyOwnerInstructions([path.join(dir, "none", "AGENTS.md")], path.join(dir, "none"))).toBe(false)
})

test("no thread starts before the shell is known to be off", async () => {
  await search()
  const log = await methods()
  expect(log.indexOf("experimentalFeature/list")).toBeLessThan(log.indexOf("thread/start"))
  expect(log.indexOf("mcpServerStatus/list")).toBeLessThan(log.indexOf("turn/start"))
}, 30_000)

test.each(["command", "patch", "mcp", "ask"])("a run that tries something else (%s) is stopped", async (what) => {
  env.FAKE_CODEX_SEARCH = what
  const result = await search()
  expect(result).toMatchObject({ ok: false, note: expect.stringContaining("tried to do more than search") })
  const pid = (await seen())?.pid ?? 0
  await vi.waitFor(() => expect(gone(pid)).toBe(true), { timeout: 5000 })
}, 30_000)

test("an answer with no search behind it is not passed on", async () => {
  env.FAKE_CODEX_SEARCH = "none"
  expect(await search()).toMatchObject({ ok: false, note: expect.stringContaining("without searching") })
}, 30_000)

test.each(["crash", "fail"])("a run that ends badly (%s) is an error", async (what) => {
  env.FAKE_CODEX_SEARCH = what
  expect((await search()).ok).toBe(false)
}, 30_000)

test("a run past its time is ended", async () => {
  env.FAKE_CODEX_SEARCH = "hang"
  expect(await search({ timeoutMs: 1500 })).toMatchObject({ ok: false, note: expect.stringContaining("too long") })
  const pid = (await seen())?.pid ?? 0
  await vi.waitFor(() => expect(gone(pid)).toBe(true), { timeout: 5000 })
  expect(await readdir(tmp)).toEqual([])
}, 30_000)

test("a stop ends the run and its folder; one stopped before the start never starts", async () => {
  env.FAKE_CODEX_SEARCH = "hang"
  const stop = new AbortController()
  const result = search({ signal: stop.signal })
  await vi.waitFor(async () => expect(await seen()).not.toBeNull(), { timeout: 10_000 })
  stop.abort()
  expect((await result).ok).toBe(false)
  const pid = (await seen())?.pid ?? 0
  await vi.waitFor(() => expect(gone(pid)).toBe(true), { timeout: 5000 })
  await rm(env.FAKE_CODEX_LOG ?? "")
  expect((await search({ signal: AbortSignal.abort() })).ok).toBe(false)
  expect(await methods()).toEqual([])
}, 30_000)

test("when Got6 exits, killAll ends a running search and removes its folder", async () => {
  env.FAKE_CODEX_SEARCH = "hang"
  void search()
  await vi.waitFor(async () => expect(await seen()).not.toBeNull(), { timeout: 10_000 })
  runner.killAll()
  expect(await readdir(tmp)).toEqual([])
  const pid = (await seen())?.pid ?? 0
  await vi.waitFor(() => expect(gone(pid)).toBe(true), { timeout: 5000 })
}, 30_000)

test("the lead's model is used", async () => {
  await search({ args: ["-c", 'model="gpt-6-luna"'] })
  expect((await seen())?.args).toContain('model="gpt-6-luna"')
}, 30_000)

// Accounts: the search runs on the lead's own login folder, never on another login in its place.
test("a lead on an added account searches with that account's CODEX_HOME, not Got6's own", async () => {
  const usual = await tempDir("got6-search-usual-")
  const work = await tempDir("got6-search-work-")
  env.CODEX_HOME = usual
  expect(await search({ accountFolder: work })).toMatchObject({ ok: true })
  expect((await seen())?.home).toBe(work)
}, 30_000)

test("a lead on the usual login searches with the usual login's folder", async () => {
  const usual = await tempDir("got6-search-usual-")
  env.CODEX_HOME = usual
  expect(await search({ accountFolder: null })).toMatchObject({ ok: true })
  expect((await seen())?.home).toBe(usual)
}, 30_000)

test("an account folder that is gone: a plain note, and nothing starts", async () => {
  env.CODEX_HOME = await tempDir("got6-search-usual-")
  const found = await search({ accountFolder: path.join(dir, "deleted") })
  expect(found).toEqual({ ok: false, note: "The lead's account login folder is gone, so it can't search. Add the account again, or start the lead on another one." })
  expect(await methods()).toEqual([])
  expect(await readdir(tmp)).toEqual([])
}, 30_000)

test("an account that is signed out: the sign-in note, never the usual login that is signed in", async () => {
  const usual = await tempDir("got6-search-usual-")
  await writeFile(path.join(usual, "fake-auth"), "x")
  const work = await tempDir("got6-search-work-")
  env.CODEX_HOME = usual
  env.FAKE_CODEX_AUTH_FILE = "1"
  expect(await search({ accountFolder: work })).toEqual({ ok: false, note: CODEX_SIGN_IN_NOTE })
  expect(await seen()).toBeNull()
  // The same search on the usual login runs, so the refusal came from the account's own folder.
  expect(await search({ accountFolder: null })).toMatchObject({ ok: true })
}, 30_000)
