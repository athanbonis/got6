import { readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"
import { readTool, type ToolReader } from "../../src/server/core/readTool.js"
import type { GitRunner } from "../../src/server/core/git.js"
import { herdrItems, parseHerdr } from "../../src/server/repos/importHerdr.js"
import { gitFolderItems, placeName, type GitFolderDeps } from "../../src/server/repos/importGitFolders.js"
import { orcaAnswer, orcaItems, parseOrca, ORCA_NOT_READY, ORCA_NO_COMMAND } from "../../src/server/repos/importOrca.js"
import type { OrcaIdentityDeps } from "../../src/server/repos/orcaIdentity.js"
import { gather, gatherItems } from "../../src/server/repos/importSources.js"
import { parseTmux, tmuxItems } from "../../src/server/repos/importTmux.js"

const fixture = (name: string): string => readFileSync(path.join(import.meta.dirname, "..", "fixtures", "import", name), "utf8")
const NOW = 1_800_000_000_000

test("herdr: a workspace is an item named after it, in the folder most of its panes use, with counts", () => {
  const items = parseHerdr(fixture("herdr-workspaces.json"), fixture("herdr-panes.json"), NOW)
  expect(items).toEqual([
    { source: "herdr", folder: "/home/ada/Work/acme-web", name: "acme-web", lastUsed: NOW, seen: [], chips: ["3 tabs · 5 panes", "Claude in 2 panes", "Codex in 1 pane"], place: null },
    { source: "herdr", folder: "/home/ada/Work/infra", name: "infra", lastUsed: NOW, seen: [], chips: ["1 tab · 1 pane"], place: null },
  ])
})

test("herdr: nothing, bad JSON or the wrong shape is an empty source", () => {
  expect(parseHerdr(null, null, NOW)).toEqual([])
  expect(parseHerdr("not json", "{", NOW)).toEqual([])
  expect(parseHerdr('{"result":{"workspaces":"x"}}', "[]", NOW)).toEqual([])
  expect(parseHerdr(fixture("herdr-workspaces.json"), "garbage", NOW)).toEqual([])
})

test("herdr: only the two list commands are run, and a missing herdr gives nothing", async () => {
  const calls: string[] = []
  const read: ToolReader = async (program, args) => {
    calls.push(`${program} ${args.join(" ")}`)
    return args[0] === "workspace" ? fixture("herdr-workspaces.json") : fixture("herdr-panes.json")
  }
  expect(await herdrItems(read, NOW)).toHaveLength(2)
  expect(calls).toEqual(["herdr workspace list", "herdr pane list"])
  expect(await herdrItems(async () => null, NOW)).toEqual([])
})

test("tmux: a session is an item in its busiest folder, dated by its activity; bad lines are skipped", () => {
  expect(parseTmux(fixture("tmux-panes.txt"))).toEqual([
    { source: "tmux", folder: "/home/ada/Work/docs-site", name: "work", lastUsed: 1_700_000_300_000, seen: [], chips: ["2 windows"], place: null },
    { source: "tmux", folder: "/home/ada/tmp/scratch", name: "scratch", lastUsed: 1_700_000_100_000, seen: [], chips: ["1 window"], place: null },
  ])
  expect(parseTmux(null)).toEqual([])
  expect(parseTmux("")).toEqual([])
})

test("tmux: one list-panes call, nothing when tmux is missing or has no server", async () => {
  const calls: string[][] = []
  const items = await tmuxItems(async (program, args) => (calls.push([program, ...args]), fixture("tmux-panes.txt")))
  expect(items).toHaveLength(2)
  expect(calls).toHaveLength(1)
  expect(calls[0].slice(0, 3)).toEqual(["tmux", "list-panes", "-a"])
  expect(await tmuxItems(async () => null)).toEqual([])
})

test("a program that is not installed reads as nothing, not as an error", async () => {
  expect(await readTool("got6-no-such-program-here", ["x"])).toBeNull()
  expect(await readTool(process.execPath, ["-e", "process.exit(3)"])).toBeNull()
  expect(await readTool(process.execPath, ["-e", "process.stdout.write('ok')"])).toBe("ok")
})

const HOME = path.resolve("/home/ada")
const COMMITS: Record<string, string> = { [path.join(HOME, "Work", "alpha")]: "1700000000", [path.join(HOME, "Work", "beta")]: "1700001000", [path.join(HOME, "code", "gamma")]: "oops" }
const gitFolderDeps = (over: Partial<GitFolderDeps> = {}): GitFolderDeps => ({
  homedir: HOME,
  subfolders: async (folder) => (folder === path.join(HOME, "Work") ? ["beta", "alpha", ".hidden", "node_modules", "plain"] : folder === path.join(HOME, "code") ? ["gamma"] : []),
  hasGit: async (folder) => !folder.endsWith("plain") && !folder.endsWith(".hidden"),
  git: (async (cwd) => (COMMITS[cwd] ? { code: 0, stdout: `${COMMITS[cwd]}\n`, stderr: "" } : { code: 128, stdout: "", stderr: "" })) satisfies GitRunner,
  ...over,
})

test("git folders: repos one level under the usual folders, dated by their last commit", async () => {
  expect(await gitFolderItems(gitFolderDeps())).toEqual([
    { source: "git", folder: path.join(HOME, "Work", "alpha"), name: null, lastUsed: 1_700_000_000_000, seen: [], chips: [], place: "~/Work" },
    { source: "git", folder: path.join(HOME, "Work", "beta"), name: null, lastUsed: 1_700_001_000_000, seen: [], chips: [], place: "~/Work" },
  ])
  expect(placeName(HOME, path.join(HOME, "Documents", "GitHub"))).toBe("~/Documents/GitHub")
})

test("git folders: a missing folder or a failing read is an empty source", async () => {
  expect(await gitFolderItems(gitFolderDeps({ subfolders: async () => [] }))).toEqual([])
  expect(await gitFolderItems(gitFolderDeps({ subfolders: async () => Promise.reject(new Error("denied")) }))).toEqual([])
  expect(await gitFolderItems(gitFolderDeps({ git: async () => Promise.reject(new Error("no git")) }))).toEqual([])
})

test("gathering: each source fails soft on its own; old history and git finds are dropped", async () => {
  const day = 24 * 60 * 60_000
  const read: ToolReader = async () => null
  const items = await gatherItems({
    read,
    gitFolders: gitFolderDeps({ git: async (cwd) => ({ code: 0, stdout: cwd.endsWith("alpha") ? `${(NOW - 100 * day) / 1000}\n` : `${(NOW - day) / 1000}\n`, stderr: "" }) }),
    history: async () => Promise.reject(new Error("unreadable")),
    now: () => NOW,
  })
  expect(items.map((item) => [item.source, path.basename(item.folder)])).toEqual([["git", "beta"], ["git", "gamma"]])
  const all = await gatherItems({ read: async () => null, gitFolders: gitFolderDeps({ subfolders: async () => [] }), history: async () => [{ folder: "/w/a", agent: "Claude Code", lastUsed: NOW }], now: () => NOW })
  expect(all).toEqual([{ source: "history", folder: "/w/a", name: null, lastUsed: NOW, seen: [{ agent: "Claude Code", lastUsed: NOW }], chips: [], place: null }])
})

// Fixtures follow the CLI's printed shape in github.com/stablyai/orca at commit 6466ef72a802a3c1856949bdb3c0a700eedb1ffa.
// Never tried against the real app, and no real orca is run here.
const LAUNCHER = "/opt/Orca/resources/bin/orca-ide"
const orcaDisk = (installed = true): OrcaIdentityDeps => ({
  platform: "linux",
  home: "/home/ada",
  env: { PATH: "/usr/bin" },
  realpath: async (file) => (file === "/home/ada/.local/bin/orca-ide" && installed ? LAUNCHER : null),
  head: async (file) => (file === LAUNCHER ? "#!/usr/bin/env bash\nCLI=app.asar.unpacked/out/cli/index.js\n" : null),
  exists: async () => false,
})

test("orca: a repo is an item, worktrees count under it; remote, hidden and non-absolute ones are left out", () => {
  expect(parseOrca(fixture("orca-repos.json"), fixture("orca-worktrees.json"))).toEqual([
    { source: "orca", folder: "/home/ada/Work/acme-web", name: "acme-web", lastUsed: 1_700_000_900_000, seen: [], chips: ["2 worktrees"], place: null },
    { source: "orca", folder: "/home/ada/notes", name: "notes", lastUsed: 1_700_000_500_000, seen: [], chips: [], place: null },
  ])
  expect(parseOrca(null, null)).toEqual([])
  expect(parseOrca("nope", "{")).toEqual([])
  expect(parseOrca('{"ok":false,"result":{"repos":[]}}', null)).toEqual([])
  expect(parseOrca(fixture("orca-repos.json"), null)).toHaveLength(2)
})

test("orca: only the two read commands run, through the proven launcher", async () => {
  const calls: string[] = []
  const read: ToolReader = async (program, args) => (calls.push([program, ...args].join(" ")), args[0] === "repo" ? fixture("orca-repos.json") : fixture("orca-worktrees.json"))
  const found = await orcaItems(read, orcaDisk())
  expect(found.items).toHaveLength(2)
  expect(found.note).toBeNull()
  expect(calls).toEqual([`${LAUNCHER} repo list --json`, `${LAUNCHER} worktree list --json --limit 1000`])
})

test("orca: the screen reader alone, an unknown binary or no Orca means the runner is never called and no line is shown", async () => {
  let called = 0
  const read: ToolReader = async () => (called++, null)
  const screenReader: OrcaIdentityDeps = { ...orcaDisk(false), realpath: async (file) => (file === "/usr/bin/orca" ? file : null), head: async () => "#!/bin/sh\n", exists: async (file) => file === "/usr/bin/orca" || file === "/home/ada/.local/share/orca" }
  expect(await orcaItems(read, screenReader)).toEqual({ items: [], note: null })
  expect(await orcaItems(read, { ...orcaDisk(), head: async () => "#!/bin/sh\necho hi\n" })).toEqual({ items: [], note: null })
  expect(called).toBe(0)
})

test("orca: both commands leave out our ORCA_ variables, which could point the launcher elsewhere", async () => {
  const without: (string | undefined)[] = []
  await orcaItems(async (_program, args, withoutEnv) => (without.push(withoutEnv), args[0] === "repo" ? fixture("orca-repos.json") : null), orcaDisk())
  expect(without).toEqual(["ORCA_", "ORCA_"])
})

test("orca: installed but its command is off, or it does not answer, gives one line and nothing else", async () => {
  let called = 0
  const off = await orcaItems(async () => (called++, null), { ...orcaDisk(false), exists: async (file) => file === "/home/ada/.config/orca" })
  expect(off).toEqual({ items: [], note: ORCA_NO_COMMAND })
  expect(called).toBe(0)
  expect(await orcaItems(async () => null, orcaDisk())).toEqual({ items: [], note: ORCA_NOT_READY })
  expect(await orcaItems(async () => "Orca is not running", orcaDisk())).toEqual({ items: [], note: ORCA_NOT_READY })
})

test("orca: Setup's check asks for the repos only and gives the import's own lines", async () => {
  const asked: string[] = []
  const answer = await orcaAnswer(async (_program, args) => (asked.push(args.join(" ")), fixture("orca-repos.json")), orcaDisk())
  expect(answer).toEqual({ state: "ready" })
  expect(asked).toEqual(["repo list --json"])
  expect(await orcaAnswer(async () => null, orcaDisk())).toEqual({ state: "no-answer", note: ORCA_NOT_READY })
  expect(await orcaAnswer(async () => null, { ...orcaDisk(false), exists: async (file) => file === "/home/ada/.config/orca" })).toEqual({ state: "no-answer", note: ORCA_NO_COMMAND })
})

test("gathering: Orca's finds and its note come with the rest; a throwing Orca read adds nothing", async () => {
  const base = { gitFolders: gitFolderDeps({ subfolders: async () => [] }), history: async () => [], now: () => NOW }
  const read: ToolReader = async (program, args) => (program === LAUNCHER ? (args[0] === "repo" ? fixture("orca-repos.json") : fixture("orca-worktrees.json")) : null)
  const both = await gather({ ...base, read, orca: orcaDisk() })
  expect(both.items.map((item) => item.source)).toEqual(["orca", "orca"])
  expect((await gather({ ...base, read: async () => null, orca: orcaDisk() })).notes).toEqual([ORCA_NOT_READY])
  expect(await gather({ ...base, read, orca: { ...orcaDisk(), realpath: async () => Promise.reject(new Error("x")) } })).toEqual({ items: [], notes: [] })
})
