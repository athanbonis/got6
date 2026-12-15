import { expect, test } from "vitest"
import { agoText, defaultTicked, foundNotesFrom, foundProjectsFrom, foldProjects, foundSince, groupTitle, itemsFromSeen, mergeItems, mergeSeen, rowChips, splitRecent, nameTries, stateText, suggestedName, type FoundProject, type ResolvedProject, type SourceItem } from "../../src/shared/foundProjects.js"

const DAY = 24 * 60 * 60_000
const NOW = 1_000 * DAY

function project(over: Partial<FoundProject>): FoundProject {
  return { name: "shop", repo: "acme/shop", folder: "/work/shop", lastUsed: NOW, seen: [{ agent: "Claude Code", lastUsed: NOW }], notes: [], state: "new", source: "history", place: null, chips: [], fold: null, ...over }
}

test("seen folders merge per folder and agent, newest first", () => {
  const merged = mergeSeen([
    { folder: "/a", agent: "Claude Code", lastUsed: 5 },
    { folder: "/b", agent: "Codex", lastUsed: 9 },
    { folder: "/a", agent: "Claude Code", lastUsed: 7 },
    { folder: "/a", agent: "Codex", lastUsed: 3 },
  ])
  expect(merged).toEqual([
    { folder: "/b", lastUsed: 9, seen: [{ agent: "Codex", lastUsed: 9 }] },
    { folder: "/a", lastUsed: 7, seen: [{ agent: "Claude Code", lastUsed: 7 }, { agent: "Codex", lastUsed: 3 }] },
  ])
})

const resolved = (over: Partial<ResolvedProject>): ResolvedProject => ({ ...project({}), worktrees: [], ...over })

test("worktrees fold into the repo's row with a count; clones of one origin too; plain folders stay apart", () => {
  const folded = foldProjects([
    resolved({ folder: "/work/shop", lastUsed: 5, source: "git", worktrees: ["/work/shop-a", "/work/shop-b"] }),
    resolved({ folder: "/work/shop", repo: "Acme/Shop", lastUsed: 8, source: "herdr", name: "storefront", worktrees: ["/work/shop-b", "/work/shop-c"] }),
    resolved({ folder: "/work/api", name: "api", repo: "acme/api", source: "git", lastUsed: 4 }),
    resolved({ folder: "/other/api", repo: "acme/api", source: "git", lastUsed: 3 }),
    resolved({ folder: "/other/api2", repo: "acme/api", source: "history", lastUsed: 9, seen: [{ agent: "Codex", lastUsed: 9 }] }),
    resolved({ repo: null, folder: "/notes", name: "notes", lastUsed: 1 }),
    resolved({ repo: null, folder: "/notes-2", name: "notes-2", lastUsed: 2 }),
  ])
  expect(folded.map((p) => [p.name, p.folder, p.source, p.fold])).toEqual([
    ["api", "/work/api", "git", { kind: "clones", count: 2 }],
    ["storefront", "/work/shop", "herdr", { kind: "worktrees", count: 3 }],
    ["notes-2", "/notes-2", "history", null],
    ["notes", "/notes", "history", null],
  ])
  expect(folded[0].seen).toEqual([{ agent: "Claude Code", lastUsed: NOW }, { agent: "Codex", lastUsed: 9 }])
  expect(folded[0].lastUsed).toBe(9)
})

test("items of one folder merge: best source and name win, dates and chips are kept", () => {
  const item = (over: Partial<SourceItem>): SourceItem => ({ source: "history", folder: "/w/a", name: null, lastUsed: 1, seen: [], chips: [], place: null, ...over })
  const merged = mergeItems([
    item({ lastUsed: 9, seen: [{ agent: "Claude Code", lastUsed: 9 }] }),
    item({ source: "herdr", name: "alpha", lastUsed: 5, chips: ["2 panes"] }),
    item({ source: "git", place: "~/Work", lastUsed: 7, chips: ["2 panes"] }),
    item({ folder: "/w/b", lastUsed: 20 }),
  ])
  expect(merged.map((m) => m.folder)).toEqual(["/w/b", "/w/a"])
  expect(merged[1]).toMatchObject({ source: "herdr", name: "alpha", lastUsed: 9, place: "~/Work", chips: ["2 panes"], seen: [{ agent: "Claude Code", lastUsed: 9 }] })
  expect(itemsFromSeen([{ folder: "/a", agent: "Codex", lastUsed: 3 }])).toEqual([{ source: "history", folder: "/a", name: null, lastUsed: 3, seen: [{ agent: "Codex", lastUsed: 3 }], chips: [], place: null }])
})

test("the last 14 days show first; the rest are counted for More", () => {
  const list = [project({ lastUsed: NOW }), project({ repo: "a/b", lastUsed: NOW - 14 * DAY }), project({ repo: "a/c", lastUsed: NOW - 14 * DAY - 1 })]
  const { recent, older } = splitRecent(list, NOW)
  expect(recent.map((p) => p.repo)).toEqual(["acme/shop", "a/b"])
  expect(older.map((p) => p.repo)).toEqual(["a/c"])
})

test("row chips and group titles", () => {
  const git = project({ source: "git", place: "~/Work", fold: { kind: "clones", count: 2 }, lastUsed: NOW - 6 * DAY, notes: ["CLAUDE.md"] })
  expect(rowChips(git, NOW).map((c) => c.text)).toEqual(["+2 clones", "last commit 6 days ago", "Claude Code · today", "CLAUDE.md"])
  expect(rowChips(project({ source: "herdr", chips: ["3 tabs · 5 panes"], fold: { kind: "worktrees", count: 1 } }), NOW)[0]).toEqual({ text: "+1 worktree", strong: true })
  expect(groupTitle("herdr", [project({}), project({})])).toBe("From herdr · 2 workspaces")
  expect(groupTitle("tmux", [project({})])).toBe("From tmux · 1 session")
  expect(groupTitle("git", [git])).toBe("Git repos in ~/Work · 1 repo")
  expect(groupTitle("history", [project({})])).toBe("From Claude and Codex history · 1 project")
})

test("ticked at first: recent finds with no space; herdr always, the rest need a GitHub repo", () => {
  const list = [
    project({ repo: "a/one" }),
    project({ repo: "a/old", lastUsed: NOW - 40 * DAY }),
    project({ repo: "a/has", state: "has_space" }),
    project({ repo: null, folder: "/plain" }),
    project({ repo: null, folder: "/ws", source: "herdr" }),
  ]
  expect([...defaultTicked(list, NOW)]).toEqual(["a/one", "/ws"])
})

test("dates, names and notes read plainly", () => {
  expect(agoText(NOW, NOW)).toBe("today")
  expect(agoText(NOW - DAY, NOW)).toBe("yesterday")
  expect(agoText(NOW - 4 * DAY, NOW)).toBe("4 days ago")
  expect(agoText(NOW - 21 * DAY, NOW)).toBe("3 weeks ago")
  expect(agoText(NOW - 75 * DAY, NOW)).toBe("2 months ago")
  expect(foundSince(NOW)).toBe(NOW - 90 * DAY)
  expect(suggestedName("my app (old)")).toBe("my app -old")
  expect(suggestedName(".hidden")).toBe("hidden")
  expect(suggestedName("…")).toBe("project")
  expect(suggestedName("x".repeat(60))).toHaveLength(40)
  expect(nameTries("shop")).toEqual(["shop", "shop-2", "shop-3", "shop-4", "shop-5"])
  expect(nameTries("x".repeat(40))[1]).toHaveLength(40)
  expect(stateText(project({}))).toBe("clone · new space")
  expect(stateText(project({ state: "cloned" }))).toBe("already in Got6 · reuses the clone")
  expect(stateText(project({ state: "has_space" }))).toBe("has a space already")
  expect(stateText(project({ repo: null }))).toBe("plain space · your folder stays where it is")
})

test("the route's answer: bad entries are dropped", () => {
  expect(foundProjectsFrom(null)).toBeNull()
  expect(foundProjectsFrom({ projects: [project({}), { name: 1 }, project({ state: "weird" as never })] })).toEqual([project({})])
})

const ses = (id: string) => ({ kind: "claude", id })

test("a session id travels with the newest entry per agent, and only a row's own folder keeps it", () => {
  const merged = mergeSeen([
    { folder: "/a", agent: "Claude Code", lastUsed: 5, session: ses("old") },
    { folder: "/a", agent: "Claude Code", lastUsed: 7, session: ses("new") },
    { folder: "/a", agent: "Claude Code", lastUsed: 6, session: ses("mid") },
  ])
  expect(merged[0].seen).toEqual([{ agent: "Claude Code", lastUsed: 7, session: ses("new") }])
  const folded = foldProjects([
    resolved({ folder: "/work/shop", repo: "acme/shop", source: "git", lastUsed: 8 }),
    resolved({ folder: "/work/shop-2", repo: "acme/shop", source: "history", lastUsed: 9, session: ses("other-folder") }),
    resolved({ folder: "/work/api", repo: "acme/api", source: "git", lastUsed: 5 }),
    resolved({ folder: "/work/api", repo: "acme/api", source: "history", lastUsed: 4, session: ses("api-1") }),
  ])
  expect(folded.map((p) => [p.folder, p.session])).toEqual([["/work/shop", undefined], ["/work/api", ses("api-1")]])
  expect(foundProjectsFrom({ projects: [{ ...project({}), session: ses("x") }, { ...project({}), session: "x" }] })?.length).toBe(1)
})

test("orca: its group title, and only plain short notes come through", () => {
  expect(groupTitle("orca", [project({}), project({})])).toBe("From Orca · 2 projects")
  expect(foundNotesFrom({ notes: ["Orca is installed.", 3, "", "x".repeat(300)] })).toEqual(["Orca is installed."])
  expect(foundNotesFrom({})).toEqual([])
  expect(foundNotesFrom(null)).toEqual([])
})
