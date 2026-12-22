import { expect, test } from "vitest"
import type { FoundProject } from "../../src/shared/foundProjects.js"
import { importRows } from "../../web/src/projectImport.js"
import { approvalText, emptyTitle, leadImportText, makeLabel, moreLabel, nameProblem, resumeLine, rowBatches, rowFacts, ticksAfterLook, withTyped } from "../../web/src/projectsView.js"

const DAY = 24 * 60 * 60_000
const NOW = 1_000 * DAY
const project = (over: Partial<FoundProject>): FoundProject => ({ name: "shop", repo: "acme/shop", folder: "/w/shop", lastUsed: NOW, seen: [], notes: [], state: "new", source: "history", place: null, chips: [], fold: null, ...over })

const many = (count: number, over: (n: number) => Partial<FoundProject>): FoundProject[] => Array.from({ length: count }, (_, n) => project({ name: `p${n}`, repo: `a/p${n}`, ...over(n) }))
const names = (rows: readonly FoundProject[]): string[] => rows.map((row) => row.name)

test("five recent rows first, then the rest of the recent ones, then the older ones", () => {
  const found = [...many(7, () => ({})), project({ name: "old", repo: "a/old", lastUsed: NOW - 20 * DAY })]
  const batches = rowBatches([], found, NOW)
  expect(batches.map((batch) => names(batch.rows))).toEqual([["p0", "p1", "p2", "p3", "p4"], ["p5", "p6"], ["old"]])
  expect(batches.slice(1).map(moreLabel)).toEqual(["Show 2 more", "Show 1 older"])
})

test("rows with a project go last among the recent ones; folders the owner added go on top", () => {
  const found = many(6, (n) => (n === 0 ? { state: "has_space" } : {}))
  const added = project({ name: "mine", repo: null, folder: "/w/mine" })
  const batches = rowBatches([added, found[5]], found, NOW)
  expect(names(batches[0].rows)).toEqual(["mine", "p5", "p1", "p2", "p3", "p4", "p0"])
  expect(batches).toHaveLength(1)
})

test("with nothing recent the first older ones show, and an empty list has no batch", () => {
  const batches = rowBatches([], many(6, () => ({ lastUsed: NOW - 40 * DAY })), NOW)
  expect(batches.map((batch) => batch.rows.length)).toEqual([5, 1])
  expect(moreLabel(batches[1])).toBe("Show 1 older")
  expect(rowBatches([], [], NOW)).toEqual([])
})

test("the main button says what it makes", () => {
  expect([0, 1, 5].map((count) => makeLabel(count))).toEqual(["Finish", "Make 1 project", "Make 5 projects"])
  expect(makeLabel(0, true)).toBe("Looking…")
  expect(makeLabel(2, true)).toBe("Make 2 projects")
})

test("the line by the button names who resumes in the owner's own folders", () => {
  expect(resumeLine([])).toBeNull()
  expect(resumeLine(["a"])).toBe("a resumes its last session in your own folder.")
  expect(resumeLine(["a", "b"])).toBe("a and b resume their last sessions in your own folders.")
  expect(resumeLine(["a", "b", "c"])).toBe("a, b and c resume their last sessions in your own folders.")
  expect(resumeLine(["a", "b", "c", "d", "e"])).toBe("a, b, c and 2 more resume their last sessions in your own folders.")
})

test("an opened row says where it was found, its last sessions and what it makes", () => {
  const session = { kind: "claude", id: "s1" }
  const herdr = project({ source: "herdr", chips: ["3 tabs · 5 panes"], fold: { kind: "worktrees", count: 1 }, seen: [{ agent: "Claude Code", lastUsed: NOW, session }], session })
  expect(rowFacts(herdr, true, NOW)).toEqual({ source: "herdr", found: ["/w/shop", "3 tabs, 5 panes"], fold: { label: "Worktrees", count: 1 }, lastSession: "Claude Code, today", resume: "Resume it", makes: null })
  // With two agents seen, the box says whose session resumes.
  const both = project({ session, seen: [{ agent: "Codex", lastUsed: NOW }, { agent: "Claude Code", lastUsed: NOW - DAY, session }] })
  expect(rowFacts(both, true, NOW)).toMatchObject({ lastSession: "Codex, today · Claude Code, yesterday", resume: "Resume the Claude Code one" })
})

test("a folder with no GitHub repo says it makes an empty project; a taken row offers nothing", () => {
  const plain = project({ repo: null, source: "git", lastUsed: NOW - 6 * DAY })
  expect(rowFacts(plain, false, NOW)).toMatchObject({ source: "Git folder", found: ["last commit 6 days ago"], makes: "An empty project. No GitHub repo to clone; your folder stays as it is." })
  expect(rowFacts(project({ state: "cloned" }), false, NOW).makes).toBe("A project on the clone Got6 already has.")
  expect(rowFacts(project({ state: "has_space", session: { kind: "claude", id: "s" } }), false, NOW)).toMatchObject({ resume: null, makes: null })
})

test("the approval names the folder", () => {
  expect(approvalText(project({}))).toBe("Making this project approves using /w/shop where it is. Agents get their own worktrees, never your checkout.")
})

test("a typed project name is checked like the server will", () => {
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

test("a typed name is what the project is made with", () => {
  const rows = importRows([project({}), project({ repo: null, folder: "/w/n", name: "notes" })], { names: new Map([["acme/shop", " web "]]) })
  expect(rows.map((r) => r.name)).toEqual(["web", "notes"])
  expect(rows.every((r) => r.outside === null)).toBe(true)
})

test("a typed folder goes on top once; one already found keeps its row and only moves up", () => {
  const typed = project({ repo: null, folder: "/w/n", name: "notes" })
  const first = withTyped([project({})], [], typed)
  expect(first).toEqual({ added: [typed], key: "/w/n" })
  expect(withTyped([project({})], first.added, typed).added).toEqual([typed])
  const found = project({ source: "herdr" })
  expect(withTyped([found], [], project({ source: "git" }))).toEqual({ added: [found], key: "acme/shop" })
})

test("looking again keeps what the owner unticked or ticked, and only ticks rows they have not seen", () => {
  const found = many(7, () => ({}))
  const first = ticksAfterLook(new Set(["/w/typed"]), new Set(["/w/typed"]), found, NOW)
  expect([...first]).toEqual(["/w/typed", "a/p0", "a/p1", "a/p2", "a/p3", "a/p4"])
  // p1 unticked, p6 ticked after "Show more"; then a new project turns up.
  const chosen = new Set(["/w/typed", "a/p0", "a/p2", "a/p3", "a/p4", "a/p6"])
  const seen = new Set(["/w/typed", ...found.map((row) => row.repo ?? "")])
  const again = ticksAfterLook(chosen, seen, [project({ name: "new", repo: "a/new" }), ...found], NOW)
  expect([...again].sort()).toEqual([...chosen, "a/new"].sort())
  expect(again.has("a/p1")).toBe(false)
})

test("with nothing to import, a source's note stands alone", () => {
  expect(emptyTitle(false, [])).toBe("Nothing to import yet")
  expect(emptyTitle(false, ["Orca is installed but did not answer."])).toBeNull()
  expect(emptyTitle(true, [])).toBe("Could not look for your projects")
})
