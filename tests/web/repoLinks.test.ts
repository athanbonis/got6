import { expect, test } from "vitest"
import { attachedRepoLinks, githubRepoOf, headerRepoLinks } from "../../web/src/repoLinks.js"

const repo = (github?: string) => ({ id: "r", name: "x", path: "C:/x", ...(github === undefined ? {} : { github }) })

test("a GitHub repo link reads as org/repo; PRs, commits, other hosts and odd paths do not", () => {
  expect(githubRepoOf("https://github.com/acme/widgets")).toBe("acme/widgets")
  expect(githubRepoOf("https://github.com/acme/widgets/")).toBe("acme/widgets")
  expect(githubRepoOf("https://github.com/acme/widgets.git")).toBe("acme/widgets")
  expect(githubRepoOf("https://github.com/acme/widgets/pull/1")).toBeNull()
  expect(githubRepoOf("https://github.com/acme/widgets/commit/abcdef1")).toBeNull()
  expect(githubRepoOf("https://gitlab.com/acme/widgets")).toBeNull()
  expect(githubRepoOf("http://github.com/acme/widgets")).toBeNull()
  expect(githubRepoOf("https://github.com/acme")).toBeNull()
  expect(githubRepoOf("https://github.com/acme/..")).toBeNull()
  expect(githubRepoOf("not a url")).toBeNull()
})

test("attached repos show at the top of Links as org/repo, once, unless the owner already has that repo", () => {
  const space = { links: [{ label: "Ours", url: "https://github.com/ACME/api" }], attachedRepos: [repo("acme/web"), repo("acme/api"), repo(), repo("acme/web")] }
  expect(attachedRepoLinks(space)).toEqual([{ label: "acme/web", url: "https://github.com/acme/web" }])
  expect(attachedRepoLinks({ links: [] })).toEqual([])
})

test("the header shows only GitHub repos: attached, then owner and auto repo links, deduped; PRs and others stay off", () => {
  const auto = (url: string) => ({ id: url, label: "", url, by: "Ada", paneId: "p1", messageId: "m1", at: "2026-12-01T10:00:00.000Z" })
  const space = {
    attachedRepos: [repo("acme/web")],
    links: [{ label: "Docs", url: "https://docs.example.com" }, { label: "Web repo", url: "https://github.com/ACME/web/" }, { label: "API", url: "https://github.com/acme/api" }],
    autoLinks: [auto("https://github.com/acme/api/pull/3"), auto("https://github.com/acme/tools")],
  }
  expect(headerRepoLinks(space)).toEqual([
    { label: "acme/web", url: "https://github.com/acme/web" },
    { label: "API", url: "https://github.com/acme/api" },
    { label: "acme/tools", url: "https://github.com/acme/tools" },
  ])
  expect(headerRepoLinks({ links: [{ label: "PR", url: "https://github.com/acme/api/pull/1" }] })).toEqual([])
})
