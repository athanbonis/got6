import { expect, test } from "vitest"
import { agoText, defaultTicked, foundProjectsFrom, foundSince, mergeProjects, mergeSeen, nameTries, stateText, suggestedName, type FoundProject } from "../../src/shared/foundProjects.js"

const DAY = 24 * 60 * 60_000
const NOW = 1_000 * DAY

function project(over: Partial<FoundProject>): FoundProject {
  return { name: "shop", repo: "acme/shop", folder: "/work/shop", lastUsed: NOW, seen: [{ agent: "Claude Code", lastUsed: NOW }], notes: [], state: "new", ...over }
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

test("folders of one repo become one entry, any case; plain folders stay apart", () => {
  const merged = mergeProjects([
    project({ folder: "/work/shop/web", lastUsed: 5, seen: [{ agent: "Codex", lastUsed: 5 }] }),
    project({ repo: "Acme/Shop", lastUsed: 8, seen: [{ agent: "Claude Code", lastUsed: 8 }] }),
    project({ repo: null, folder: "/notes", name: "notes", lastUsed: 1 }),
    project({ repo: null, folder: "/notes-2", name: "notes-2", lastUsed: 2 }),
  ])
  expect(merged.map((p) => p.folder)).toEqual(["/work/shop", "/notes-2", "/notes"])
  expect(merged[0].seen).toEqual([{ agent: "Claude Code", lastUsed: 8 }, { agent: "Codex", lastUsed: 5 }])
})

test("ticked at first: recent GitHub repos with no space, up to six", () => {
  const list = [
    project({ repo: "a/one" }),
    project({ repo: "a/old", lastUsed: NOW - 40 * DAY }),
    project({ repo: "a/has", state: "has_space" }),
    project({ repo: null, folder: "/plain" }),
    ...["c", "d", "e", "f", "g", "h"].map((r) => project({ repo: `a/${r}` })),
  ]
  expect([...defaultTicked(list, NOW)]).toEqual(["a/one", "a/c", "a/d", "a/e", "a/f", "a/g"])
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
