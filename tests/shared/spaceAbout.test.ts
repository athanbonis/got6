import { expect, test } from "vitest"
import { checkLinkUrl, checkSpaceAbout, MAX_LINK_LABEL, MAX_LINK_URL, MAX_LINKS, MAX_TOPIC } from "../../src/shared/spaceAbout.js"

const link = (label: string, url: string) => ({ label, url })

test("a topic and links pass, trimmed to one line", () => {
  const result = checkSpaceAbout({ topic: "  Billing\nrewrite\t now ", links: [link(" Repo ", " https://example.com/repo ")] })
  expect(result).toEqual({ ok: true, about: { topic: "Billing rewrite now", links: [{ label: "Repo", url: "https://example.com/repo" }] } })
})

test("local design page paths pass as given; other targets still fail", () => {
  const page = "C:\\x\\proj\\.claude\\worktrees\\w\\.superpowers\\design\\reports\\a.html"
  const unix = "/home/u/p/.superpowers/design/b.htm"
  expect(checkSpaceAbout({ topic: "", links: [link("A", ` ${page} `), link("B", unix)] })).toEqual({ ok: true, about: { topic: "", links: [link("A", page), link("B", unix)] } })
  for (const url of ["\\\\server\\share\\a.html", "//server/share/a.html", "C:\\x\\a.txt", "C:\\x\\a.html:stream", "javascript:alert(1)", "file:///C:/x/a.html", "a.html"]) {
    expect(checkSpaceAbout({ topic: "", links: [link("A", url)] })).toEqual({ ok: false, error: "bad_url", index: 0 })
  }
})

test("an empty topic and no links are fine", () => {
  expect(checkSpaceAbout({ topic: "", links: [] })).toEqual({ ok: true, about: { topic: "", links: [] } })
})

test("the topic is at most 200 characters", () => {
  expect(checkSpaceAbout({ topic: "x".repeat(MAX_TOPIC), links: [] }).ok).toBe(true)
  expect(checkSpaceAbout({ topic: "x".repeat(MAX_TOPIC + 1), links: [] })).toEqual({ ok: false, error: "bad_topic" })
})

test("at most 12 links", () => {
  const many = Array.from({ length: MAX_LINKS + 1 }, (_, i) => link(`l${i}`, `https://example.com/${i}`))
  expect(checkSpaceAbout({ topic: "", links: many.slice(0, MAX_LINKS) }).ok).toBe(true)
  expect(checkSpaceAbout({ topic: "", links: many })).toEqual({ ok: false, error: "too_many_links" })
})

test("a label is at most 40 characters and may be empty", () => {
  expect(checkSpaceAbout({ topic: "", links: [link("", "https://example.com")] }).ok).toBe(true)
  expect(checkSpaceAbout({ topic: "", links: [link("x".repeat(MAX_LINK_LABEL + 1), "https://example.com")] })).toEqual({ ok: false, error: "bad_label", index: 0 })
})

test("only http and https URLs up to 2000 characters", () => {
  for (const bad of ["javascript:alert(1)", "file:///C:/x", "data:text/html,hi", "ftp://example.com", "example.com", "", "   ", `https://example.com/${"x".repeat(MAX_LINK_URL)}`]) {
    expect(checkLinkUrl(bad)).toBeNull()
  }
  expect(checkLinkUrl("http://localhost:3000/a")).toBe("http://localhost:3000/a")
  expect(checkLinkUrl("HTTPS://Example.com")).toBe("https://example.com/")
  expect(checkSpaceAbout({ topic: "", links: [link("a", "https://example.com"), link("b", "javascript:alert(1)")] })).toEqual({ ok: false, error: "bad_url", index: 1 })
})

test("odd bodies are refused", () => {
  for (const body of [null, "x", [], { topic: 5, links: [] }, { topic: "", links: "x" }, { links: [] }, { topic: "", links: [5] }, { topic: "", links: [{ label: "a" }] }]) {
    expect(checkSpaceAbout(body).ok).toBe(false)
  }
})
