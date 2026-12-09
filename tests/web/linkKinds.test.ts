import { expect, test } from "vitest"
import { linkify } from "../../web/src/linkify.js"
import { classifyLink, linkAccessibleName } from "../../src/shared/linkKinds.js"
import { linkButtons, visibleLinkButtons, MAX_LINK_BUTTONS, type LinkButton } from "../../web/src/linkKinds.js"
import { parseRichText } from "../../web/src/richText.js"

const label = (url: string): string | null => classifyLink(url)?.label ?? null

test("GitHub commits, Linear issues and Claude docs", () => {
  expect(classifyLink("https://github.com/acme/widgets/commit/abcdef1234")).toEqual({ kind: "commit", label: "Commit abcdef1 · acme/widgets", host: "github.com" })
  expect(classifyLink("https://linear.app/acme/issue/eng-42/fix")).toEqual({ kind: "linear", label: "ENG-42", host: "linear.app" })
  expect(classifyLink("https://claude.ai/artifact/abc123def")).toEqual({ kind: "claude-doc", label: "Open doc", host: "claude.ai" })
  expect(label("https://linear.app/acme/team/ENG")).toBeNull()
  expect(label("https://claude.ai/chat/abc123def")).toBeNull()
})

test("GitHub pull requests and issues", () => {
  expect(classifyLink("https://github.com/acme/widgets/pull/42")).toEqual({ kind: "pr", label: "PR #42 · acme/widgets", host: "github.com" })
  expect(label("https://github.com/acme/my.repo/pull/7/files")).toBe("PR #7 · acme/my.repo")
  expect(label("https://github.com/acme/widgets/pull/42?w=1#top")).toBe("PR #42 · acme/widgets")
  expect(classifyLink("https://github.com/acme/widgets/issues/9")).toEqual({ kind: "issue", label: "Issue #9 · acme/widgets", host: "github.com" })
  expect(label("https://github.com/acme/widgets")).toBeNull()
  expect(label("https://github.com/acme/widgets/pull/")).toBeNull()
  expect(label("https://github.com/acme/widgets/pull/12abc")).toBeNull()
  expect(label("https://github.com/acme/pull/42")).toBeNull()
})

test("Slack on slack.com or a subdomain", () => {
  expect(classifyLink("https://slack.com/archives/C1/p2")).toEqual({ kind: "slack", label: "Open in Slack", host: "slack.com" })
  expect(label("https://acme.slack.com/archives/C1/p2")).toBe("Open in Slack")
  expect(label("https://app.slack.com/client/T1/D2")).toBe("Open in Slack")
})

test("Jira issues and Confluence pages on atlassian.net", () => {
  expect(classifyLink("https://acme.atlassian.net/browse/ABC-123")).toEqual({ kind: "jira", label: "ABC-123", host: "acme.atlassian.net" })
  expect(label("https://acme.atlassian.net/browse/abc-7")).toBe("ABC-7")
  expect(label("https://acme.atlassian.net/browse/ABC")).toBeNull()
  expect(classifyLink("https://acme.atlassian.net/wiki/spaces/X/pages/1/Plan")).toEqual({ kind: "confluence", label: "Open page", host: "acme.atlassian.net" })
  expect(label("https://acme.atlassian.net/jira/software")).toBeNull()
  expect(label("https://atlassian.net/browse/ABC-1")).toBeNull()
})

test("Google Docs, Sheets and Slides", () => {
  expect(classifyLink("https://docs.google.com/document/d/abc/edit")).toEqual({ kind: "doc", label: "Open doc", host: "docs.google.com" })
  expect(classifyLink("https://docs.google.com/spreadsheets/d/abc/edit")).toEqual({ kind: "sheet", label: "Open sheet", host: "docs.google.com" })
  expect(classifyLink("https://docs.google.com/presentation/d/abc/edit")).toEqual({ kind: "slides", label: "Open slides", host: "docs.google.com" })
  expect(label("https://docs.google.com/forms/d/abc")).toBeNull()
  expect(label("https://drive.google.com/document/d/abc")).toBeNull()
})

test("anything else is nothing", () => {
  expect(label("https://example.com/acme/widgets/pull/1")).toBeNull()
  expect(label("https://example.com")).toBeNull()
  expect(label("not a url")).toBeNull()
  expect(label("")).toBeNull()
})

test("look-alike hosts are nothing", () => {
  expect(label("https://slack.com.evil.example/archives/C1")).toBeNull()
  expect(label("https://evilslack.com/archives/C1")).toBeNull()
  expect(label("https://github.com.evil.example/acme/widgets/pull/1")).toBeNull()
  expect(label("https://notgithub.com/acme/widgets/pull/1")).toBeNull()
  expect(label("https://api.github.com/acme/widgets/pull/1")).toBeNull()
  expect(label("https://acme.atlassian.net.evil.example/browse/ABC-1")).toBeNull()
  expect(label("https://evilatlassian.net/browse/ABC-1")).toBeNull()
  expect(label("https://docs.google.com.evil.example/document/d/x")).toBeNull()
  expect(label("https://evil.example/https://github.com/acme/widgets/pull/1")).toBeNull()
})

test("http and https both count, other schemes never", () => {
  expect(label("http://github.com/acme/widgets/pull/42")).toBe("PR #42 · acme/widgets")
  expect(label("http://acme.slack.com/x")).toBe("Open in Slack")
  expect(label("ftp://github.com/acme/widgets/pull/42")).toBeNull()
  expect(label("javascript://github.com/acme/widgets/pull/42")).toBeNull()
  expect(label("slack://open")).toBeNull()
  expect(label("//github.com/acme/widgets/pull/42")).toBeNull()
})

test("URLs as linkify cuts them from trailing punctuation", () => {
  const urls = (text: string): string[] => linkify(text).flatMap((piece) => (piece.kind === "link" ? [piece.url] : []))
  const [first, second, third] = urls(
    "See https://github.com/acme/widgets/pull/42. And (https://acme.atlassian.net/browse/ABC-1), also https://acme.slack.com/archives/C1!",
  )
  expect(label(first)).toBe("PR #42 · acme/widgets")
  expect(label(second)).toBe("ABC-1")
  expect(label(third)).toBe("Open in Slack")
})

test("userinfo tricks are nothing", () => {
  expect(label("https://github.com@evil.example/acme/widgets/pull/1")).toBeNull()
  expect(label("https://github.com:x@evil.example/acme/widgets/pull/1")).toBeNull()
  expect(label("https://someone@github.com/acme/widgets/pull/1")).toBeNull()
})

test("hosts match case-insensitively", () => {
  expect(label("HTTPS://GitHub.COM/acme/widgets/pull/5")).toBe("PR #5 · acme/widgets")
  expect(label("https://Acme.SLACK.com/x")).toBe("Open in Slack")
  expect(label("https://DOCS.google.com/document/d/x")).toBe("Open doc")
})

test("very long input is handled quickly", () => {
  const long = `https://github.com/acme/widgets/pull/1/${"a/".repeat(200_000)}`
  const started = performance.now()
  expect(label(long)).toBeNull()
  expect(label(`https://github.com/acme/widgets/pull/${"9".repeat(400_000)}`)).toBeNull()
  expect(label(`https://evil.example/${"x".repeat(400_000)}`)).toBeNull()
  expect(label("https://github.com/" + "/".repeat(200_000) + "pull/1")).toBeNull()
  expect(performance.now() - started).toBeLessThan(1000)
})

test("labels stay short", () => {
  const max = 2048
  const base = "https://github.com/acme/widgets/pull/"
  expect(label(base + "1".repeat(max - base.length))).toBeNull()
  expect(label(`https://acme.slack.com/${"x".repeat(max)}`)).toBeNull()
  expect(label(`https://acme.slack.com/${"x".repeat(max - "https://acme.slack.com/".length)}`)).toBe("Open in Slack")
  expect(label(`${base}123456789`)).toBe("PR #123456789 · acme/widgets")
  expect(label(`${base}1234567890`)).toBeNull()
  expect(label(`${base}0012`)).toBe("PR #12 · acme/widgets")
  expect(label(`${base}0`)).toBe("PR #0 · acme/widgets")
  expect(label("https://github.com/acme/widgets/issues/0000000001")).toBeNull()
  expect(label("https://acme.atlassian.net/browse/ABCDEFGHIJKLMNO-1234")).toBe("ABCDEFGHIJKLMNO-1234")
  expect(label("https://acme.atlassian.net/browse/ABCDEFGHIJKLMNO-12345")).toBeNull()
})

test("a long owner/repo is cut in the middle to 40 characters", () => {
  const repo = `${"o".repeat(30)}/${"r".repeat(30)}`
  const shown = label(`https://github.com/${repo}/pull/3`)?.split(" · ")[1] ?? ""
  expect(shown).toHaveLength(40)
  expect(shown.startsWith("ooo")).toBe(true)
  expect(shown.endsWith("rrr")).toBe(true)
  expect(shown).toContain("…")
  expect(label("https://github.com/a/b/pull/3")).toBe("PR #3 · a/b")
})

test("an explicit port other than the default is nothing", () => {
  expect(label("https://github.com:8443/acme/widgets/pull/1")).toBeNull()
  expect(label("https://acme.slack.com:8080/x")).toBeNull()
  expect(label("https://github.com:443/acme/widgets/pull/1")).toBe("PR #1 · acme/widgets")
  expect(label("http://github.com:80/acme/widgets/pull/1")).toBe("PR #1 · acme/widgets")
})

test("the accessible name tells same-label buttons apart by host", () => {
  const one = classifyLink("https://acme.slack.com/x")
  const two = classifyLink("https://other.slack.com/x")
  if (one === null || two === null) throw new Error("expected Slack links")
  expect(linkAccessibleName(one)).toBe("Open in Slack, acme.slack.com, opens in a new tab")
  expect(linkAccessibleName(one)).not.toBe(linkAccessibleName(two))
  const pr = classifyLink("https://github.com/acme/widgets/pull/4")
  if (pr === null) throw new Error("expected a PR")
  expect(linkAccessibleName(pr)).toBe("PR #4 · acme/widgets, github.com, opens in a new tab")
})

const urlsOf = (buttons: LinkButton[]): string[] => buttons.map((button) => button.url)

test("buttons follow the order of the links in the message", () => {
  const blocks = parseRichText(
    "Opened https://github.com/acme/widgets/pull/2 for [ABC-9](https://acme.atlassian.net/browse/ABC-9).\n- notes in https://docs.google.com/document/d/x\n# **https://acme.slack.com/archives/C1**",
  )
  expect(linkButtons(blocks).map((button) => button.label)).toEqual(["PR #2 · acme/widgets", "ABC-9", "Open doc", "Open in Slack"])
})

test("buttons skip unclassified links and are de-duplicated by URL", () => {
  const pr = "https://github.com/acme/widgets/pull/2"
  const blocks = parseRichText(`See https://example.com and ${pr}, again ${pr} and [the PR](${pr}).\n> ${pr}`)
  expect(urlsOf(linkButtons(blocks))).toEqual([pr])
})

test("links in code spans and code blocks give no button", () => {
  const blocks = parseRichText(
    "Run `curl https://github.com/acme/widgets/pull/1`\n```\nhttps://acme.slack.com/archives/C1\n```\nthen https://github.com/acme/widgets/issues/3",
  )
  expect(linkButtons(blocks).map((button) => button.label)).toEqual(["Issue #3 · acme/widgets"])
})

test("at most four buttons, the rest behind +N more", () => {
  const prs = [1, 2, 3, 4, 5, 6].map((n) => `https://github.com/acme/widgets/pull/${n}`)
  const buttons = linkButtons(parseRichText(prs.join(" ")))
  expect(MAX_LINK_BUTTONS).toBe(4)
  expect(visibleLinkButtons(buttons, false)).toEqual({ shown: buttons.slice(0, 4), hidden: 2 })
  expect(visibleLinkButtons(buttons, true)).toEqual({ shown: buttons, hidden: 0 })
  expect(visibleLinkButtons(buttons.slice(0, 4), false)).toEqual({ shown: buttons.slice(0, 4), hidden: 0 })
  expect(visibleLinkButtons([], false)).toEqual({ shown: [], hidden: 0 })
})
