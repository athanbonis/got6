import { describe, expect, test } from "vitest"
import { compactLabel, shortLink } from "../../web/src/shortLink.js"

const label = (url: string): string => shortLink(url).label

test("GitHub repos, PRs, issues and commits", () => {
  expect(shortLink("https://github.com/acme/tool")).toEqual({ label: "acme/tool", kind: "github" })
  expect(label("https://github.com/acme/tool/")).toBe("acme/tool")
  expect(label("https://github.com/acme/tool.git")).toBe("acme/tool")
  expect(label("https://github.com/acme/tool/pull/123")).toBe("acme/tool#123")
  expect(label("https://github.com/acme/tool/pull/123/files")).toBe("acme/tool#123")
  expect(label("https://github.com/acme/tool/issues/0042")).toBe("acme/tool#42")
  expect(shortLink("https://github.com/acme/tool/commit/4e6ddde")).toEqual({ label: "acme/tool@4e6ddde", kind: "github" })
  expect(label("https://github.com/acme/tool/commit/4E6DDDE1234567890abcdef")).toBe("acme/tool@4e6ddde")
  expect(label("https://www.github.com/acme/tool")).toBe("acme/tool")
})

test("GitHub files, folders and sections", () => {
  expect(label("https://github.com/acme/tool/blob/main/web/src/linkify.ts")).toBe("acme/tool › linkify.ts")
  expect(label("https://github.com/acme/tool/blob/main/web/src/linkify.ts#L42")).toBe("acme/tool › linkify.ts:42")
  expect(label("https://github.com/acme/tool/blob/main/a.ts#L42-L50")).toBe("acme/tool › a.ts:42")
  expect(label("https://github.com/acme/tool/tree/main/web/src")).toBe("acme/tool › src")
  expect(label("https://github.com/acme/tool/tree/main")).toBe("acme/tool")
  expect(label("https://github.com/acme/tool/actions/runs/1")).toBe("acme/tool · Actions")
  expect(label("https://github.com/acme/tool/releases")).toBe("acme/tool · Releases")
  expect(label("https://github.com/acme/tool/somethingnew")).toBe("acme/tool")
  expect(label("https://github.com/acme/tool/commit/zzz")).toBe("acme/tool")
  expect(label("https://github.com/acme")).toBe("acme")
  expect(label("https://github.com/")).toBe("GitHub")
  expect(label("https://github.com/orgs/acme/teams")).toBe("github.com/…/teams")
  expect(shortLink("https://gist.github.com/ada/1")).toEqual({ label: "gist.github.com/…/1", kind: "github" })
})

test("long GitHub names are cut", () => {
  const long = label(`https://github.com/${"o".repeat(30)}/${"r".repeat(30)}/pull/1`)
  expect(long.length).toBeLessThanOrEqual(36)
  expect(long).toContain("…")
  expect(long.endsWith("#1")).toBe(true)
})

test("Slack channels and messages", () => {
  expect(shortLink("https://acme.slack.com/archives/C0123ABCD/p1700000000")).toEqual({ label: "Slack message", kind: "slack" })
  expect(label("https://acme.slack.com/archives/C0123ABCD")).toBe("Slack")
  expect(label("https://acme.slack.com/messages/general")).toBe("Slack · #general")
  expect(label("https://acme.slack.com/channels/ai-tools-tips")).toBe("Slack · #ai-tools-tips")
  expect(label("https://app.slack.com/client/T01/C0123ABCD")).toBe("Slack")
  expect(label("https://app.slack.com/client/T01/C0123ABCD?thread_ts=1.2")).toBe("Slack message")
})

test("other links: host without www and a short path tail, cut to 40", () => {
  expect(shortLink("https://www.example.com/")).toEqual({ label: "example.com", kind: null })
  expect(label("https://docs.example.com/guide")).toBe("docs.example.com/guide")
  expect(label("https://docs.example.com/a/b/install?x=1#top")).toBe("docs.example.com/…/install")
  const long = label(`https://example.com/a/${"x".repeat(80)}`)
  expect(long).toHaveLength(40)
  expect(long.endsWith("…")).toBe(true)
  expect(label("https://example.com/caf%C3%A9")).toBe("example.com/café")
  expect(label("https://example.com/%E0%A4%A")).toBe("example.com/%E0%A4%A")
})

test("look-alike hosts get no brand and no GitHub label", () => {
  expect(shortLink("https://github.com.evil.example/acme/shop/pull/1")).toEqual({ label: "github.com.evil.example/…/1", kind: null })
  expect(shortLink("https://evilgithub.com/acme/shop")).toEqual({ label: "evilgithub.com/…/shop", kind: null })
  expect(shortLink("https://github.com@evil.example/acme")).toEqual({ label: "evil.example/acme", kind: null })
  expect(shortLink("https://evil.slack.com.example/messages/general").kind).toBeNull()
})

test("unparseable input stays as given, cut", () => {
  expect(shortLink("not a url")).toEqual({ label: "not a url", kind: null })
})

describe("compactLabel", () => {
  test("a GitHub or Slack chip keeps only the part that tells it apart; other sites keep their label", () => {
    const c = (url: string) => compactLabel(shortLink(url))
    expect(c("https://github.com/acme/tool/commit/4e6ddde1234")).toBe("4e6ddde")
    expect(c("https://github.com/acme/tool/pull/123")).toBe("#123")
    expect(c("https://github.com/acme/tool")).toBe("tool")
    expect(c("https://github.com/acme/tool/actions")).toBe("Actions")
    expect(c("https://acme.slack.com/archives/C0123ABCD/p1700000000")).not.toContain("Slack ·")
    expect(c("https://docs.example.com/guide/install")).toBe(shortLink("https://docs.example.com/guide/install").label)
  })
})

test("a Jira or Linear ticket is just its key, with the ticket mark", () => {
  expect(shortLink("https://acme.atlassian.net/browse/abc-7492")).toEqual({ label: "ABC-7492", kind: "ticket" })
  expect(shortLink("https://linear.app/acme/issue/ENG-12/fix-it")).toEqual({ label: "ENG-12", kind: "ticket" })
  expect(compactLabel(shortLink("https://acme.atlassian.net/browse/ABC-7492"))).toBe("ABC-7492")
  // A Confluence page on the same host is not a ticket.
  expect(shortLink("https://acme.atlassian.net/wiki/spaces/X/pages/1").kind).toBeNull()
})
