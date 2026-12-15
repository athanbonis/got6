import { expect, test } from "vitest"
import type { FoundProject } from "../../src/shared/foundProjects.js"
import { importRows } from "../../web/src/projectImport.js"
import { leadImportText, liveSources, MAKE_HELP, MORE_TEXT, nameProblem, projectsView, rowNote, withTyped } from "../../web/src/projectsView.js"

const DAY = 24 * 60 * 60_000
const NOW = 1_000 * DAY
const project = (over: Partial<FoundProject>): FoundProject => ({ name: "shop", repo: "acme/shop", folder: "/w/shop", lastUsed: NOW, seen: [], notes: [], state: "new", source: "history", place: null, chips: [], fold: null, ...over })

test("rows sit under their source in a fixed order; the last 14 days first, the rest behind More", () => {
  const found = [
    project({ name: "h", repo: null, folder: "/w/h", source: "history" }),
    project({ name: "ws", repo: null, folder: "/w/ws", source: "herdr" }),
    project({ name: "old", repo: "a/old", lastUsed: NOW - 20 * DAY, source: "git", place: "~/Work" }),
    project({ name: "g", repo: "a/g", lastUsed: NOW - 2 * DAY, source: "git", place: "~/Work" }),
    project({ name: "old2", repo: "a/old2", lastUsed: NOW - 30 * DAY }),
  ]
  const first = projectsView(found, false, NOW)
  expect(first.groups.map((g) => [g.title, g.projects.map((p) => p.name)])).toEqual([
    ["From herdr · 1 workspace", ["ws"]],
    ["Git repos in ~/Work · 1 repo", ["g"]],
    ["From Claude and Codex history · 1 project", ["h"]],
  ])
  expect(first.hidden).toBe(2)
  expect(MORE_TEXT(first.hidden)).toBe("More · 2 older than 14 days")
  const all = projectsView(found, true, NOW)
  expect(all.hidden).toBe(0)
  expect(all.groups.flatMap((g) => g.projects).map((p) => p.name).sort()).toEqual(["g", "h", "old", "old2", "ws"])
})

test("herdr or tmux finds mean live tools; history alone does not", () => {
  expect(liveSources([project({ source: "tmux" })])).toBe(true)
  expect(liveSources([project({})])).toBe(false)
})

test("a typed space name is checked like the server will", () => {
  expect(nameProblem("acme web")).toBeNull()
  expect(nameProblem("  ")).not.toBeNull()
  expect(nameProblem("-x")).not.toBeNull()
  expect(nameProblem("x".repeat(41))).not.toBeNull()
})

test("the lead's job lists each herdr workspace with the name to use, and nothing that has a space", () => {
  const found = [
    project({ name: "acme-web", source: "herdr", fold: { kind: "worktrees", count: 13 } }),
    project({ name: "infra", repo: null, folder: "/w/infra", source: "herdr" }),
    project({ name: "taken", repo: "a/t", folder: "/w/t", source: "herdr", state: "has_space" }),
    project({ name: "git-only", repo: "a/g", folder: "/w/g", source: "git" }),
  ]
  const text = leadImportText(found, new Map([["acme/shop", "web"]]))
  expect(text.split("\n")).toEqual([
    "Set me up from herdr. Make a space for each of these 2 herdr workspaces, named as shown. Ask me only about the ones that are unclear.",
    "- web: /w/shop (GitHub repo acme/shop, +13 worktrees)",
    "- infra: /w/infra (no GitHub repo)",
  ])
})

test("a typed name is what the space is made with", () => {
  const rows = importRows([project({}), project({ repo: null, folder: "/w/n", name: "notes" })], { names: new Map([["acme/shop", " web "]]) })
  expect(rows.map((r) => r.name)).toEqual(["web", "notes"])
  expect(rows.every((r) => r.outside === null)).toBe(true)
})

test("a typed folder is added once; a repeat of a listed one only reports it", () => {
  const typed = project({ repo: null, folder: "/w/n", name: "notes" })
  const first = withTyped([project({})], [], typed)
  expect([first.key, first.repeat, first.typed.length]).toEqual(["/w/n", false, 1])
  expect(withTyped([project({})], first.typed, typed)).toMatchObject({ repeat: true, typed: first.typed })
  expect(withTyped([project({})], [], project({})).repeat).toBe(true)
})

test("a row on its own folder says so; the notes are short and plain", () => {
  expect(rowNote(project({}), true)).toBe("your folder, used in place · new space")
  expect(rowNote(project({}), false)).toBe("clone · new space")
  expect(rowNote(project({ state: "has_space" }), true)).toBe("has a space already")
  expect(MAKE_HELP).toBe("Ticked sessions resume in their new space (if available). The rest start empty.")
})
