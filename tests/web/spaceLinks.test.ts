import { expect, test } from "vitest"
import { aboutSaveErrorFrom } from "../../web/src/api.js"
import { aboutSaveText, chipsShown, linkChip, linkEditProblem, movedLink, topicProblem, withLink, withoutLink } from "../../web/src/spaceLinks.js"

test("a chip shows the owner's label, else the known kind's label, else the host", () => {
  expect(linkChip({ label: "Repo", url: "https://github.com/acme/shop" })).toEqual({
    href: "https://github.com/acme/shop",
    text: "Repo",
    name: "Repo, github.com, opens in a new tab",
    mark: "↗",
    brand: "github",
  })
  expect(linkChip({ label: "", url: "https://github.com/acme/shop/pull/7" })).toMatchObject({ text: "PR #7 · acme/shop", mark: "⇄", brand: "github" })
  expect(linkChip({ label: "", url: "https://acme.atlassian.net/browse/SHOP-1" })).toMatchObject({ text: "SHOP-1", mark: "◆", brand: "ticket" })
  expect(linkChip({ label: "Team", url: "https://acme.slack.com/archives/C1" })).toMatchObject({ brand: "slack" })
  expect(linkChip({ label: "", url: "https://status.example.com/x" })).toMatchObject({ text: "status.example.com", brand: null })
})

test("a chip is never made for a non-web address", () => {
  for (const url of ["javascript:alert(1)", "file:///C:/x", "not a url"]) expect(linkChip({ label: "x", url })).toBeNull()
})

test("save errors map to known codes with the link index", () => {
  expect(aboutSaveErrorFrom({ error: "bad_url", index: 2 })).toEqual({ error: "bad_url", index: 2 })
  expect(aboutSaveErrorFrom({ error: "busy", reason: "standup" })).toEqual({ error: "standup" })
  expect(aboutSaveErrorFrom({ error: "boom" })).toEqual({ error: "unknown" })
  expect(aboutSaveErrorFrom(null)).toEqual({ error: "unknown" })
})

test("link edits replace, add, remove and move saved links", () => {
  const a = { label: "a", url: "https://a.example/" }
  const b = { label: "b", url: "https://b.example/" }
  const c = { label: "c", url: "https://c.example/" }
  expect(withLink([a, b], 1, c)).toEqual([a, c])
  expect(withLink([a, b], null, c)).toEqual([a, b, c])
  expect(withoutLink([a, b, c], 1)).toEqual([a, c])
  expect(movedLink([a, b, c], 0, 1)).toEqual([b, a, c])
  expect(movedLink([a, b, c], 0, -1)).toEqual([a, b, c])
})

test("a topic or link edit is checked as the whole saved about", () => {
  const links = [{ label: "a", url: "https://a.example/" }]
  expect(topicProblem("x".repeat(201))).toBe("The topic can be at most 200 characters.")
  expect(topicProblem("fine")).toBeNull()
  expect(linkEditProblem(links, 0, { label: "a", url: "ftp://x" })).toBe("Link 1: the address must be http(s) or a design page (.html) in a .superpowers\\design folder.")
  expect(linkEditProblem(links, null, { label: "", url: "" })).toBe("Link 2: the address must be http(s) or a design page (.html) in a .superpowers\\design folder.")
  expect(linkEditProblem(links, null, { label: "x".repeat(41), url: "https://b.example" })).toBe("Link 2: the label can be at most 40 characters.")
  expect(linkEditProblem(links, null, { label: "b", url: "https://b.example" })).toBeNull()
  const full = Array.from({ length: 12 }, () => links[0])
  expect(linkEditProblem(full, null, { label: "b", url: "https://b.example" })).toBe("At most 12 links.")
})

test("save failures read as plain text", () => {
  expect(aboutSaveText({ ok: false, error: "bad_url", index: 1 })).toBe("Link 2: the address must be http(s) or a design page (.html) in a .superpowers\\design folder.")
  expect(aboutSaveText({ ok: false, error: "not_found" })).toBe("This space is closed.")
  expect(aboutSaveText({ ok: false, error: "standup" })).toBe("A stand-up is in progress. Try again in a moment.")
  expect(aboutSaveText({ ok: true })).toBeNull()
})

test("only the first few chips show under the name; the rest are counted", () => {
  expect(chipsShown([1, 2, 3], 4)).toEqual({ shown: [1, 2, 3], more: 0 })
  expect(chipsShown([1, 2, 3, 4, 5, 6], 4)).toEqual({ shown: [1, 2, 3, 4], more: 2 })
})
