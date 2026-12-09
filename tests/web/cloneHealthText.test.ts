import { expect, test } from "vitest"
import { cloneHealthLines, removeCloneText, removeRefusedText } from "../../web/src/cloneHealthText.js"

const healthy = { folderExists: true, isRepo: true, origin: "acme/api", originMatches: true, fetchedAt: 0, uncommitted: 0, unpushed: 0, stashes: 0, worktrees: 0, readFailed: false }

test("health lines: a healthy clone", () => {
  expect(cloneHealthLines(healthy, "acme/api", 5 * 60_000)).toEqual({ ok: true, lines: ["Folder found", "Git repo", "Origin is acme/api", "fetched 5 min ago", "No uncommitted or unpushed work"] })
})

test("health lines: problems are named", () => {
  expect(cloneHealthLines({ ...healthy, folderExists: false, isRepo: false, origin: null, originMatches: null, fetchedAt: null }, "acme/api", 0)).toEqual({ ok: false, lines: ["Folder is missing"] })
  expect(cloneHealthLines({ ...healthy, isRepo: false, origin: null, originMatches: null, fetchedAt: null }, "acme/api", 0)).toEqual({ ok: false, lines: ["Folder found", "Not a git repo"] })
  const bad = cloneHealthLines({ ...healthy, origin: "other/thing", originMatches: false, fetchedAt: null, uncommitted: 2, unpushed: 1, stashes: 1 }, "acme/api", 0)
  expect(bad.ok).toBe(false)
  expect(bad.lines).toContain("Origin is other/thing, not acme/api")
  expect(bad.lines).toContain("not fetched yet")
  expect(bad.lines).toContain("2 uncommitted changes, 1 unpushed commit, 1 stash")
})

test("health lines: no origin at all", () => {
  expect(cloneHealthLines({ ...healthy, origin: null, originMatches: false }, "acme/api", 0).lines).toContain("No origin, expected acme/api")
})

test("remove confirm lists the path and says the folder is deleted", () => {
  const text = removeCloneText("/g/acme/api")
  expect(text).toContain("/g/acme/api")
  expect(text).toMatch(/delete/i)
})

test("a refused removal says why", () => {
  expect(removeRefusedText({ error: "in_use", why: ["1 space uses it"] })).toBe("Not removed: 1 space uses it.")
  expect(removeRefusedText({ error: "has_work", why: ["2 unpushed commits", "1 stash"] })).toBe("Not removed: 2 unpushed commits, 1 stash.")
  expect(removeRefusedText({ error: "outside", why: [] })).toBe("Not removed: it is outside the clones folder.")
  expect(removeRefusedText(null)).toBe("Could not remove the clone.")
})
