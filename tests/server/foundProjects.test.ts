import path from "node:path"
import { expect, test } from "vitest"
import type { GitRunner } from "../../src/server/core/git.js"
import { findProjects, type FindProjectsDeps } from "../../src/server/repos/foundProjects.js"
import type { SeenFolder } from "../../src/shared/foundProjects.js"

const DAY = 24 * 60 * 60_000
const NOW = 1_000 * DAY
const ROOT = path.resolve("/home/ada/Got6")
const HOME = path.resolve("/home/ada")
const p = (...parts: string[]) => path.resolve("/", ...parts)

// Folders: shop is a GitHub repo (a subfolder was used too), api is cloned in Got6, notes has no git, local has a non-GitHub remote.
const TOPS: Record<string, string> = { [p("work/shop")]: p("work/shop"), [p("work/shop/web")]: p("work/shop"), [p("work/api")]: p("work/api"), [p("work/local")]: p("work/local"), [path.join(ROOT, "acme", "api", ".claude", "worktrees", "x")]: path.join(ROOT, "acme", "api") }
const REMOTES: Record<string, string> = { [p("work/shop")]: "git@github.com:acme/shop.git", [p("work/api")]: "https://github.com/acme/api", [p("work/local")]: "ssh://example.org/local.git" }
const DIRS = new Set([...Object.keys(TOPS), p("work/notes"), HOME, path.join(ROOT, "acme", "api")])
const FILES = new Set([path.join(p("work/shop"), "CLAUDE.md"), path.join(p("work/notes"), "AGENTS.md")])

const git: GitRunner = async (cwd, args) => {
  if (args[0] === "rev-parse") return TOPS[cwd] ? { code: 0, stdout: `${TOPS[cwd]}\n`, stderr: "" } : { code: 128, stdout: "", stderr: "not a git repository" }
  if (args[0] === "remote") return REMOTES[cwd] ? { code: 0, stdout: `${REMOTES[cwd]}\n`, stderr: "" } : { code: 2, stdout: "", stderr: "" }
  throw new Error(`unexpected git ${args.join(" ")}`)
}

function deps(seen: SeenFolder[], calls: number[] = []): FindProjectsDeps {
  return {
    seen: async (since) => (calls.push(since), seen),
    git,
    isDirectory: async (folder) => DIRS.has(folder),
    isFile: async (file) => FILES.has(file),
    managedRoot: ROOT,
    homedir: HOME,
    now: () => NOW,
  }
}

test("folders become projects: repo, notes and state; Got6's own, the home folder and missing folders are left out", async () => {
  const calls: number[] = []
  const found = await findProjects(
    deps(
      [
        { folder: p("work/shop/web"), agent: "Codex", lastUsed: NOW - 1 },
        { folder: p("work/shop"), agent: "Claude Code", lastUsed: NOW - 2 },
        { folder: p("work/api"), agent: "Claude Code", lastUsed: NOW - 3 },
        { folder: p("work/notes"), agent: "Claude Code", lastUsed: NOW - 4 },
        { folder: p("work/local"), agent: "Claude Code", lastUsed: NOW - 5 },
        { folder: path.join(ROOT, "acme", "api", ".claude", "worktrees", "x"), agent: "Claude Code", lastUsed: NOW },
        { folder: HOME, agent: "Claude Code", lastUsed: NOW },
        { folder: p("gone"), agent: "Claude Code", lastUsed: NOW },
      ],
      calls,
    ),
    [],
  )
  expect(calls).toEqual([NOW - 90 * DAY])
  expect(found).toEqual([
    { name: "shop", repo: "acme/shop", folder: p("work/shop"), lastUsed: NOW - 1, seen: [{ agent: "Codex", lastUsed: NOW - 1 }, { agent: "Claude Code", lastUsed: NOW - 2 }], notes: ["CLAUDE.md"], state: "new" },
    { name: "api", repo: "acme/api", folder: p("work/api"), lastUsed: NOW - 3, seen: [{ agent: "Claude Code", lastUsed: NOW - 3 }], notes: [], state: "cloned" },
    { name: "notes", repo: null, folder: p("work/notes"), lastUsed: NOW - 4, seen: [{ agent: "Claude Code", lastUsed: NOW - 4 }], notes: ["AGENTS.md"], state: "new" },
    { name: "local", repo: null, folder: p("work/local"), lastUsed: NOW - 5, seen: [{ agent: "Claude Code", lastUsed: NOW - 5 }], notes: [], state: "new" },
  ])
})

test("a repo or folder a space already uses is marked so", async () => {
  const found = await findProjects(
    deps([
      { folder: p("work/api"), agent: "Claude Code", lastUsed: NOW },
      { folder: p("work/notes"), agent: "Claude Code", lastUsed: NOW },
    ]),
    [path.join(ROOT, "acme", "api"), p("work/notes")],
  )
  expect(found.map((f) => f.state)).toEqual(["has_space", "has_space"])
})
