import { expect, test } from "vitest"
import {
  addMadeLinks,
  autoLinkView,
  DONE_FOLD_MS,
  EMPTY_AUTO_LINKS,
  foldOld,
  markPrStates,
  MORE_KEEP_MS,
  madeForRepos,
  ownerSaved,
  parseAutoLinks,
  withoutCommitLinks,
  withoutStrayPrs,
  type AutoLink,
  type AutoLinkState,
  type AutoSource,
} from "../../src/shared/autoLinks.js"
import { findMadeLinks } from "../../src/shared/replyLinks.js"

const AT = "2026-12-01T10:00:00.000Z"
const NOW = Date.parse(AT)
const source: AutoSource = { paneId: "p1", agentName: "Ada", messageId: "m1", at: AT }
const pr = (n: number): string => `https://github.com/acme/widgets/pull/${n}`
const made = (text: string) => findMadeLinks(text)
const auto = (url: string, extra: Partial<AutoLink> = {}): AutoLink => ({ label: "x", url, auto: source, ...extra })

test("adds new made links with their source", () => {
  const { state, added } = addMadeLinks(EMPTY_AUTO_LINKS, [], made(`Opened ${pr(1)}`), source)
  expect(added).toEqual([{ label: "PR #1 · widgets", url: pr(1), auto: source }])
  expect(state.shown).toEqual(added)
})

test("skips links already in Links, auto or the owner's, or removed", () => {
  const owner = [{ label: "Mine", url: `${pr(1)}/files` }]
  const state: AutoLinkState = { shown: [auto(pr(2))], more: [auto(pr(3))], removed: ["pr:github.com/acme/widgets#4"] }
  const result = addMadeLinks(state, owner, made(`Opened ${pr(1)} ${pr(2)} ${pr(3)} ${pr(4)} ${pr(5)}`), source)
  expect(result.added.map((link) => link.url)).toEqual([pr(5)])
})

test("adds at most 3 per reply", () => {
  const text = [1, 2, 3, 4, 5].map((n) => `- Opened ${pr(n)}`).join("\n")
  expect(addMadeLinks(EMPTY_AUTO_LINKS, [], made(text), source).added).toHaveLength(3)
})

test("never adds commits; PRs in the same reply still go in", () => {
  const commit = "https://github.com/acme/widgets/commit/abcdef1"
  expect(addMadeLinks(EMPTY_AUTO_LINKS, [], made(`Pushed ${commit}`), source).added).toHaveLength(0)
  expect(addMadeLinks(EMPTY_AUTO_LINKS, [], made(`Opened ${pr(9)}, pushed ${commit}`), source).added.map((link) => link.url)).toEqual([pr(9)])
  expect(addMadeLinks(EMPTY_AUTO_LINKS, [{ label: "", url: "https://github.com/acme/other/pull/1" }], made(`Pushed ${commit}`), source).added).toHaveLength(0)
})

test("the cleanup drops Got6's commit links, shown and in More, and leaves removed keys alone", () => {
  const commit = "https://github.com/acme/widgets/commit/abcdef1"
  const state: AutoLinkState = { shown: [auto(pr(1)), auto(commit)], more: [auto(`${commit}0`), auto(pr(2))], removed: ["pr:github.com/acme/widgets#4"] }
  expect(withoutCommitLinks(state)).toEqual({ shown: [auto(pr(1))], more: [auto(pr(2))], removed: ["pr:github.com/acme/widgets#4"] })
})

test("past 8 the oldest shown fold into More", () => {
  const state: AutoLinkState = { shown: [1, 2, 3, 4, 5, 6, 7].map((n) => auto(pr(n))), more: [], removed: [] }
  const { state: next } = addMadeLinks(state, [], made(`Opened ${pr(8)} and ${pr(9)}`), source)
  expect(next.shown.map((link) => link.url)).toEqual([2, 3, 4, 5, 6, 7, 8, 9].map(pr))
  expect(next.more.map((link) => link.url)).toEqual([pr(1)])
})

test("More keeps at most 30", () => {
  const state: AutoLinkState = { shown: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => auto(pr(n))), more: Array.from({ length: 30 }, (_, n) => auto(pr(100 + n))), removed: [] }
  const { state: next } = addMadeLinks(state, [], made(`Opened ${pr(9)}`), source)
  expect(next.more).toHaveLength(30)
  expect(next.more.at(-1)?.url).toBe(pr(1))
  expect(next.more[0]?.url).toBe(pr(101))
})

test("merged or closed PRs over 7 days fold into More; More keeps 30 days", () => {
  const done = new Date(NOW - DONE_FOLD_MS).toISOString()
  const recent = new Date(NOW - 1000).toISOString()
  const old = { ...source, at: new Date(NOW - MORE_KEEP_MS).toISOString() }
  const state: AutoLinkState = { shown: [auto(pr(1), { doneAt: done }), auto(pr(2), { doneAt: recent }), auto(pr(3))], more: [{ label: "x", url: pr(4), auto: old }], removed: [] }
  const next = foldOld(state, NOW)
  expect(next.shown.map((link) => link.url)).toEqual([pr(2), pr(3)])
  expect(next.more.map((link) => link.url)).toEqual([pr(1)])
  expect(foldOld(next, NOW)).toBe(next)
})

test("PR states mark when a PR was first seen done", () => {
  const state: AutoLinkState = { shown: [auto(pr(1)), auto(pr(2), { doneAt: "2026-11-01T00:00:00.000Z" }), auto(pr(3), { doneAt: AT })], more: [], removed: [] }
  const states = new Map([
    ["pr:github.com/acme/widgets#1", "merged" as const],
    ["pr:github.com/acme/widgets#2", "closed" as const],
    ["pr:github.com/acme/widgets#3", "open" as const],
  ])
  const next = markPrStates(state, states, NOW)
  expect(next.shown.map((link) => link.doneAt)).toEqual([AT, "2026-11-01T00:00:00.000Z", undefined])
})

test("the owner's save drops only the auto links it saw and removed", () => {
  const state: AutoLinkState = { shown: [auto(pr(1)), auto(pr(2)), auto(pr(3))], more: [auto(pr(4))], removed: [] }
  const id = (n: number): string => `pr:github.com/acme/widgets#${n}`
  const next = ownerSaved(state, [], [], { seen: [id(1), id(2), id(4)], kept: [id(2)] })
  expect(next.shown.map((link) => link.url)).toEqual([pr(2), pr(3)])
  expect(next.more).toEqual([])
  expect(next.removed).toEqual([id(1), id(4)])
})

test("a save that sends no ids keeps every auto link", () => {
  const state: AutoLinkState = { shown: [auto(pr(1))], more: [], removed: [] }
  expect(ownerSaved(state, [], [], { seen: [], kept: [] })).toEqual(state)
})

test("an auto link the owner made its own leaves the auto list", () => {
  const state: AutoLinkState = { shown: [auto(pr(1))], more: [], removed: [] }
  const next = ownerSaved(state, [], [{ label: "Main PR", url: pr(1) }], { seen: ["pr:github.com/acme/widgets#1"], kept: [] })
  expect(next.shown).toEqual([])
})

test("an owner link removed is never auto-added again", () => {
  const next = ownerSaved(EMPTY_AUTO_LINKS, [{ label: "PR", url: pr(1) }], [], { seen: [], kept: [] })
  expect(next.removed).toEqual(["pr:github.com/acme/widgets#1"])
  expect(addMadeLinks(next, [], made(`Opened ${pr(1)}`), source).added).toEqual([])
})

test("tombstones keep the newest 200", () => {
  const removed = Array.from({ length: 200 }, (_, n) => `k${n}`)
  const next = ownerSaved({ shown: [auto(pr(1))], more: [], removed }, [], [], { seen: ["pr:github.com/acme/widgets#1"], kept: [] })
  expect(next.removed).toHaveLength(200)
  expect(next.removed.at(-1)).toBe("pr:github.com/acme/widgets#1")
})

test("stored auto links that fail a check are dropped", () => {
  const good = auto(pr(1))
  const parsed = parseAutoLinks(
    [good, { ...good, url: "javascript:alert(1)" }, { ...good, url: "https://example.com" }, { ...good, label: "x".repeat(41) }, { ...good, auto: { ...source, at: "soon" } }, "junk"],
    "junk",
    ["k1", 5],
  )
  expect(parsed).toEqual({ shown: [good], more: [], removed: ["k1"] })
})

test("the page sees an id, who added it and from which reply", () => {
  expect(autoLinkView(auto(pr(1)))).toEqual({ id: "pr:github.com/acme/widgets#1", label: "x", url: pr(1), by: "Ada", paneId: "p1", messageId: "m1", at: AT })
})

const other = "https://github.com/jane-doe-acme/other/pull/7"

test("made links: PRs of other repos drop; owner/name or URL, any case; issues and no repos untouched", () => {
  const text = `Opened ${pr(1)} and ${other}, filed https://github.com/jane-doe-acme/other/issues/3`
  const all = made(text)
  expect(madeForRepos(all, ["ACME/Widgets"]).map((link) => link.url)).toEqual([pr(1), "https://github.com/jane-doe-acme/other/issues/3"])
  expect(madeForRepos(all, ["https://github.com/acme/widgets.git", "git@github.com:Jane-Doe-Acme/Other.git"])).toHaveLength(3)
  expect(madeForRepos(all, [])).toHaveLength(3)
  expect(madeForRepos(all, ["not a repo"])).toHaveLength(3)
})

test("the stray cleanup drops only the two PRs of that reply; others stay", () => {
  const stray = { ...auto("https://github.com/acme/web/pull/189"), auto: { ...source, messageId: "87754a2c-2cf4-4beb-a74e-8223949000d5" } }
  const stray2 = { ...stray, url: "https://github.com/acme/web/pull/14270" }
  const sameReply = { ...stray, url: "https://github.com/acme/web/pull/5" }
  const otherReply = auto("https://github.com/acme/web/pull/189")
  const state: AutoLinkState = { shown: [stray, sameReply, otherReply], more: [stray2], removed: ["k"] }
  expect(withoutStrayPrs(state)).toEqual({ shown: [sameReply, otherReply], more: [], removed: ["k"] })
})
