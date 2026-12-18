import { expect, test } from "vitest"
import { addRefLinks, commitCandidates, type RefTarget } from "../../web/src/refLinks.js"
import { looksLikeCommit } from "../../src/shared/commitRefs.js"
import { parseRichText, type Inline } from "../../web/src/richText.js"

const target = (commits: string[] = []): RefTarget => ({ repo: "o/r", commits: new Set(commits) })
const urls = (text: string, t: RefTarget | null = target(["abc1234", "1a2b3c4d5e6f"])): string[] => {
  const out: string[] = []
  const walk = (content: Inline[]): void => {
    for (const node of content) {
      if (node.kind === "url") out.push(node.url.replace("https://github.com/o/r/", ""))
      else if ("children" in node && node.children) walk(node.children)
    }
  }
  for (const block of addRefLinks(parseRichText(text), t)) {
    if ("content" in block) walk(block.content)
    else if (block.kind === "table") for (const cell of [...block.header, ...block.rows.flat()]) walk(cell)
  }
  return out
}

test("#123 links to the pull request, in lists, bold and tables", () => {
  expect(urls("Merged #123.")).toEqual(["pull/123"])
  expect(urls("(#7) and #8, #9")).toEqual(["pull/7", "pull/8", "pull/9"])
  expect(urls("- fixed in **#42**")).toEqual(["pull/42"])
  expect(urls("| PR |\n|---|\n| #5 |")).toEqual(["pull/5"])
})

test("a verified commit hash links; an unverified one does not", () => {
  expect(urls("see abc1234 now")).toEqual(["commit/abc1234"])
  expect(urls("see abc1234 and 1a2b3c4d5e6f.")).toEqual(["commit/abc1234", "commit/1a2b3c4d5e6f"])
  expect(urls("see fedcba9")).toEqual([])
})

test("no repo, no links", () => {
  expect(urls("#12 abc1234", null)).toEqual([])
})

test("false positives stay text", () => {
  for (const text of ["colour #fff and #a1b2c3 and #123abc", "the #1st", "abc#12", "#0 and #", "&#39;", "version 1234567", "deadbeef and cafe", "12345678", "path/abc1234/x", "foo.abc1234", "fix-abc1234", "word#12", "#12.5", "#12abc"]) {
    expect(urls(text), text).toEqual([])
  }
})

test("a URL is not scanned again", () => {
  expect(urls("https://x.dev/abc1234 https://x.dev/p#12")).toEqual(["https://x.dev/abc1234", "https://x.dev/p#12"].map((u) => u))
})

test("code, code blocks, paths and existing links are left alone", () => {
  expect(urls("`#12` and `abc1234`")).toEqual([])
  expect(urls("```\n#12 abc1234\n```")).toEqual([])
  expect(urls("[#12](https://example.com/x)")).toEqual([])
  expect(urls("https://github.com/z/q/pull/12 and /home/me/#12/abc1234")).toEqual(["https://github.com/z/q/pull/12"])
})

test("hash-like words are the candidates, once each, sorted", () => {
  expect(commitCandidates(parseRichText("abc1234 and abc1234, deadbeef, 1234567, `fff1234`, 9f8e7d6"))).toEqual(["9f8e7d6", "abc1234"])
  expect(looksLikeCommit("abc1234")).toBe(true)
  expect(looksLikeCommit("ABC1234")).toBe(false)
  expect(looksLikeCommit("abc123")).toBe(false)
})

test("the repo for links is the home folder's, else the header's first", async () => {
  const { refRepoOf } = await import("../../web/src/commitCheck.js")
  const links = [{ label: "PR", url: "https://github.com/acme/api" }]
  expect(refRepoOf({ github: "acme/home", links, autoLinks: [] })).toBe("acme/home")
  expect(refRepoOf({ links, autoLinks: [] })).toBe("acme/api")
  expect(refRepoOf({ links: [] })).toBeNull()
  const { headerRepoLinks } = await import("../../web/src/repoLinks.js")
  expect(headerRepoLinks({ github: "acme/api", links: [{ label: "Our API", url: "https://github.com/acme/api" }] })).toEqual([{ label: "Our API", url: "https://github.com/acme/api" }])
  expect(headerRepoLinks({ github: "acme/home", links: [] })).toEqual([{ label: "acme/home", url: "https://github.com/acme/home" }])
})
