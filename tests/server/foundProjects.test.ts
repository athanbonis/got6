import path from "node:path"
import { expect, test } from "vitest"
import type { GitRunner } from "../../src/server/core/git.js"
import { findProjects, type FindProjectsDeps } from "../../src/server/repos/foundProjects.js"
import type { SourceItem } from "../../src/shared/foundProjects.js"

const DAY = 24 * 60 * 60_000
const NOW = 1_000 * DAY
const ROOT = path.resolve("/home/ada/Got6")
const HOME = path.resolve("/home/ada")
const p = (...parts: string[]) => path.resolve("/", ...parts)

// shop is a GitHub repo (a subfolder and a linked worktree were used too), shop2 is another clone of it, api is cloned in
// Got6, notes has no git, local has a non-GitHub remote.
const TOPS: Record<string, string> = {
  [p("work/shop")]: p("work/shop"),
  [p("work/shop/web")]: p("work/shop"),
  [p("work/shop-fix")]: p("work/shop-fix"),
  [p("work/shop2")]: p("work/shop2"),
  [p("work/api")]: p("work/api"),
  [p("work/local")]: p("work/local"),
  [path.join(ROOT, "acme", "api", ".claude", "worktrees", "x")]: path.join(ROOT, "acme", "api"),
}
const COMMON: Record<string, string> = { [p("work/shop-fix")]: p("work/shop/.git") }
const TREES: Record<string, string[]> = { [p("work/shop")]: [p("work/shop"), p("work/shop-fix"), p("work/shop-old")] }
const REMOTES: Record<string, string> = {
  [p("work/shop")]: "git@github.com:acme/shop.git",
  [p("work/shop2")]: "https://github.com/acme/shop",
  [p("work/api")]: "https://github.com/acme/api",
  [p("work/local")]: "ssh://example.org/local.git",
}
const DIRS = new Set([...Object.keys(TOPS), p("work/notes"), HOME, path.join(ROOT, "acme", "api")])
const FILES = new Set([path.join(p("work/shop"), "CLAUDE.md"), path.join(p("work/notes"), "AGENTS.md")])

const git: GitRunner = async (cwd, args) => {
  if (args[0] === "rev-parse") {
    const top = TOPS[cwd]
    return top ? { code: 0, stdout: `${top}\n${COMMON[cwd] ?? path.join(top, ".git")}\n`, stderr: "" } : { code: 128, stdout: "", stderr: "not a git repository" }
  }
  if (args[0] === "remote") return REMOTES[cwd] ? { code: 0, stdout: `${REMOTES[cwd]}\n`, stderr: "" } : { code: 2, stdout: "", stderr: "" }
  if (args[0] === "worktree") return { code: 0, stdout: (TREES[cwd] ?? [cwd]).map((tree) => `worktree ${tree}\nHEAD abc\n`).join("\n"), stderr: "" }
  throw new Error(`unexpected git ${args.join(" ")}`)
}

const item = (over: Partial<SourceItem>): SourceItem => ({ source: "history", folder: "", name: null, lastUsed: NOW, seen: [], chips: [], place: null, ...over })
const seen = (folder: string, agent: string, lastUsed: number): SourceItem => item({ folder, lastUsed, seen: [{ agent, lastUsed }] })

function deps(items: SourceItem[]): FindProjectsDeps {
  return { items: async () => items, git, isDirectory: async (folder) => DIRS.has(folder), isFile: async (file) => FILES.has(file), managedRoot: ROOT, homedir: HOME }
}

test("folders become projects: repo, notes and state; Got6's own, the home folder and missing folders are left out", async () => {
  const found = await findProjects(
    deps([
      seen(p("work/shop/web"), "Codex", NOW - 1),
      seen(p("work/shop"), "Claude Code", NOW - 2),
      seen(p("work/api"), "Claude Code", NOW - 3),
      seen(p("work/notes"), "Claude Code", NOW - 4),
      seen(p("work/local"), "Claude Code", NOW - 5),
      seen(path.join(ROOT, "acme", "api", ".claude", "worktrees", "x"), "Claude Code", NOW),
      seen(HOME, "Claude Code", NOW),
      seen(p("gone"), "Claude Code", NOW),
    ]),
    [],
  )
  const base = { source: "history", place: null, chips: [], fold: null }
  expect(found.filter((f) => f.fold === null)).toEqual([
    { name: "api", repo: "acme/api", folder: p("work/api"), lastUsed: NOW - 3, seen: [{ agent: "Claude Code", lastUsed: NOW - 3 }], notes: [], state: "cloned", ...base },
    { name: "notes", repo: null, folder: p("work/notes"), lastUsed: NOW - 4, seen: [{ agent: "Claude Code", lastUsed: NOW - 4 }], notes: ["AGENTS.md"], state: "new", ...base },
    { name: "local", repo: null, folder: p("work/local"), lastUsed: NOW - 5, seen: [{ agent: "Claude Code", lastUsed: NOW - 5 }], notes: [], state: "new", ...base },
  ])
  expect(found.map((f) => f.name)).toEqual(["shop", "api", "notes", "local"])
})

test("a worktree, listed worktrees and another clone fold into one row; a herdr workspace name is the space name", async () => {
  const found = await findProjects(
    deps([
      item({ source: "herdr", folder: p("work/shop-fix"), name: "storefront", chips: ["3 tabs · 5 panes"] }),
      seen(p("work/shop2"), "Codex", NOW - 9),
      item({ source: "git", folder: p("work/shop"), place: "~/work", lastUsed: NOW - 3 * DAY }),
    ]),
    [],
  )
  expect(found).toHaveLength(1)
  expect(found[0]).toMatchObject({ name: "storefront", repo: "acme/shop", folder: p("work/shop"), source: "herdr", chips: ["3 tabs · 5 panes"], notes: ["CLAUDE.md"], fold: { kind: "worktrees", count: 2 } })
})

test("two clones of one origin with no worktrees count as clones", async () => {
  const found = await findProjects(deps([seen(p("work/shop"), "Claude Code", NOW), seen(p("work/shop2"), "Claude Code", NOW - 1)]), [])
  expect(found[0].fold).toEqual({ kind: "worktrees", count: 2 })
  const two = await findProjects({ ...deps([seen(p("work/shop2"), "Claude Code", NOW), seen(p("work/shop"), "Claude Code", NOW - 1)]), git: async (cwd, args) => (args[0] === "worktree" ? { code: 0, stdout: `worktree ${cwd}\n`, stderr: "" } : git(cwd, args)) }, [])
  expect(two[0].fold).toEqual({ kind: "clones", count: 1 })
})

test("a source that fails adds nothing and git trouble leaves a plain folder", async () => {
  const none = await findProjects({ ...deps([]), items: async () => Promise.reject(new Error("boom")) }, [])
  expect(none).toEqual([])
  const found = await findProjects({ ...deps([seen(p("work/shop"), "Claude Code", NOW)]), git: async () => Promise.reject(new Error("no git")) }, [])
  expect(found[0]).toMatchObject({ repo: null, fold: null })
})

test("a repo or folder a space already uses is marked so", async () => {
  const found = await findProjects(deps([seen(p("work/api"), "Claude Code", NOW), seen(p("work/notes"), "Claude Code", NOW)]), [path.join(ROOT, "acme", "api"), p("work/notes")])
  expect(found.map((f) => f.state)).toEqual(["has_space", "has_space"])
})

test("a session is kept only when it ran in the project's own folder, not in a worktree or subfolder of it", async () => {
  const withSession = (folder: string, session: string): SourceItem => item({ folder, seen: [{ agent: "Claude Code", lastUsed: NOW, session: { kind: "claude", id: session } }] })
  const found = await findProjects(deps([withSession(p("work/shop"), "s-main"), withSession(p("work/api"), "s-api"), withSession(p("work/shop-fix"), "s-tree")]), [])
  expect(found.map((x) => [x.folder, x.session]).sort()).toEqual([[p("work/api"), { kind: "claude", id: "s-api" }], [p("work/shop"), { kind: "claude", id: "s-main" }]])
  const treeOnly = await findProjects(deps([withSession(p("work/shop-fix"), "s-tree")]), [])
  expect(treeOnly.map((x) => [x.folder, x.session])).toEqual([[p("work/shop"), undefined]])
})

// Only Windows compares paths without case (git prints C:/x, a space may hold c:\x), so only there can this differ.
test.runIf(process.platform === "win32")("a space home spelled with another case or slash still marks the folder as having a space", async () => {
  const found = await findProjects(deps([seen(p("work/notes"), "Claude Code", NOW)]), [p("work/notes").toLowerCase().replaceAll("\\", "/")])
  expect(found.map((f) => f.state)).toEqual(["has_space"])
})
