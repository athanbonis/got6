import { expect, test } from "vitest"
import { findMadeLinks } from "../../src/shared/replyLinks.js"
import { linkInfo, linkKey } from "../../src/shared/linkKinds.js"

const PR = "https://github.com/acme/widgets/pull/83"
const labels = (text: string, shownPrs: string[] = []): string[] => findMadeLinks(text, { shownPrs }).map((link) => link.label)

test("a made verb on the same line adds the link", () => {
  expect(labels(`Opened ${PR}`)).toEqual(["PR #83 · widgets"])
  expect(labels(`I pushed the fix and updated ${PR}.`)).toEqual(["PR #83 · widgets"])
  expect(labels(`- Created [the PR](${PR})`)).toEqual(["PR #83 · widgets"])
  expect(labels(`PR is up: ${PR} (opened just now)`)).toEqual(["PR #83 · widgets"])
  expect(labels(`**Raised** <${PR}>`)).toEqual(["PR #83 · widgets"])
})

test("each made verb counts", () => {
  for (const verb of ["opened", "created", "pushed", "committed", "posted", "sent", "drafted", "filed", "raised", "updated", "merged", "wrote", "published"]) {
    expect(labels(`${verb} ${PR}`)).toEqual(["PR #83 · widgets"])
  }
})

test("no verb, no link", () => {
  expect(labels(`Here is the PR: ${PR}`)).toEqual([])
  expect(labels(`Opened the PR.\n${PR}`)).toEqual([])
  expect(labels(`Should I open ${PR}?`)).toEqual([])
  expect(labels(`I'll open a PR like ${PR}`)).toEqual([])
})

test("a negated verb does not count", () => {
  expect(labels(`I have not pushed ${PR} yet`)).toEqual([])
  expect(labels(`Haven't opened ${PR}`)).toEqual([])
  expect(labels(`I never merged ${PR}`)).toEqual([])
})

test("references are never added", () => {
  expect(labels(`Updated the code, see ${PR}`)).toEqual([])
  expect(labels(`Pushed per https://acme.atlassian.net/browse/ABC-1`)).toEqual([])
  expect(labels(`Created the doc from https://docs.google.com/document/d/abcdefghijkl/edit`)).toEqual([])
  expect(labels(`Filed it as in ${PR}`)).toEqual([])
  expect(labels(`Opened the PR (see: ${PR})`)).toEqual([])
  expect(labels(`Updated the PR; see the old one ${PR}`)).toEqual([])
})

test("quoted links are never added", () => {
  expect(labels(`> Opened ${PR}`)).toEqual([])
  expect(labels(`  > I pushed ${PR}`)).toEqual([])
  expect(labels(`The ticket says "opened ${PR} last week"`)).toEqual([])
  expect(labels(`You wrote “please look at ${PR}”`)).toEqual([])
})

test("links in code are never added", () => {
  expect(labels(`\`\`\`\nOpened ${PR}\n\`\`\``)).toEqual([])
  expect(labels(`~~~\npushed ${PR}\n~~~`)).toEqual([])
  expect(labels(`Ran \`gh pr create\` and opened \`${PR}\``)).toEqual([])
  expect(labels(`Steps:\n\n    git push # pushed ${PR}`)).toEqual([])
  expect(labels(`\`\`\`\nunclosed fence, opened ${PR}`)).toEqual([])
})

test("a fence only closes on its own marker", () => {
  expect(labels(`\`\`\`\n~~~\nOpened ${PR}\n\`\`\`\nOpened https://github.com/acme/widgets/pull/84`)).toEqual(["PR #84 · widgets"])
})

test("links in tables are never added", () => {
  expect(labels(`| PR | state |\n|---|---|\n| opened ${PR} | open |`)).toEqual([])
  expect(labels(`opened ${PR} | open | today`)).toEqual([])
})

test("nested bullets still count", () => {
  expect(labels(`- Work\n    - Opened ${PR}`)).toEqual(["PR #83 · widgets"])
})

test("unknown shapes are never added", () => {
  expect(labels("Opened https://example.com/acme/widgets/pull/1")).toEqual([])
  expect(labels("Created https://github.com/acme/widgets")).toEqual([])
  expect(labels("Posted https://app.slack.com/client/T1/D2")).toEqual([])
  expect(labels("Wrote https://acme.atlassian.net/wiki/x/AbC")).toEqual([])
  expect(labels("Opened https://docs.google.com/forms/d/abcdefghijkl")).toEqual([])
  expect(labels("Opened https://github.com.evil.example/acme/widgets/pull/1")).toEqual([])
  expect(labels("Opened javascript://github.com/acme/widgets/pull/1")).toEqual([])
})

test("every kind gets a short label", () => {
  expect(labels("Committed https://github.com/acme/widgets/commit/A1B2C3D4E5F6")).toEqual(["Commit a1b2c3d · widgets"])
  expect(labels("Filed https://github.com/acme/widgets/issues/9")).toEqual(["Issue #9 · widgets"])
  expect(labels("Created https://acme.atlassian.net/browse/abc-123")).toEqual(["ABC-123"])
  expect(labels("Created https://linear.app/acme/issue/ENG-42/fix-login")).toEqual(["ENG-42"])
  expect(labels("Posted in #team-news: https://acme.slack.com/archives/C0123/p1700000000123456")).toEqual(["Slack #team-news"])
  expect(labels("Drafted [#general](https://acme.slack.com/archives/C0123/p1700000000123456)")).toEqual(["Slack #general"])
  expect(labels("Sent https://acme.slack.com/archives/C0123/p1700000000123456")).toEqual(["Slack message"])
  expect(labels("Wrote https://docs.google.com/document/d/abcdefghijkl/edit")).toEqual(["Google doc"])
  expect(labels("Wrote [Launch plan](https://docs.google.com/document/d/abcdefghijkl/edit)")).toEqual(["Doc: Launch plan"])
  expect(labels("Published https://acme.atlassian.net/wiki/spaces/ENG/pages/123/Plan")).toEqual(["Confluence page"])
  expect(labels("Created [Notes](https://claude.ai/artifact/abc123def)")).toEqual(["Doc: Notes"])
  expect(labels("Created [here](https://claude.ai/artifact/abc123def)")).toEqual(["Claude doc"])
})

test("labels stay within 40 characters", () => {
  const long = labels("Opened https://github.com/acme/a-very-long-repository-name-for-widgets/pull/12345")
  expect(long[0].length).toBeLessThanOrEqual(40)
  expect(long[0].startsWith("PR #12345 · ")).toBe(true)
  const title = labels(`Wrote [${"A long title ".repeat(10)}](https://docs.google.com/document/d/abcdefghijkl/edit)`)
  expect(title[0].length).toBeLessThanOrEqual(40)
})

test("the same link written twice is added once", () => {
  const found = findMadeLinks(`Opened ${PR}\nPushed to ${PR}/files and https://GitHub.com/ACME/widgets/pull/83`)
  expect(found.map((link) => link.key)).toEqual(["pr:github.com/acme/widgets#83"])
})

test("trailing punctuation is not part of the link", () => {
  expect(findMadeLinks(`Opened ${PR}.`)[0]?.url).toBe(PR)
  expect(findMadeLinks(`Opened ${PR}, then rested`)[0]?.url).toBe(PR)
})

test("several links on made lines keep their order", () => {
  const text = `- Opened ${PR}\n- Created https://acme.atlassian.net/browse/ABC-1\n- Read https://acme.atlassian.net/browse/ABC-2`
  expect(labels(text)).toEqual(["PR #83 · widgets", "ABC-1"])
})

test("the agent's own PR chip counts without a verb", () => {
  expect(labels(`Ready for review: ${PR}`, [PR])).toEqual(["PR #83 · widgets"])
  expect(labels(`Ready: https://github.com/acme/widgets/pull/84`, [PR])).toEqual([])
  expect(labels(`> ${PR}`, [PR])).toEqual([])
  expect(labels(`see ${PR}`, [PR])).toEqual([])
})

test("made links carry their repo", () => {
  expect(findMadeLinks(`Pushed https://github.com/Acme/Widgets/commit/abcdef1`)[0]?.repo).toBe("acme/widgets")
})

test("keys are shared by every way of writing a link", () => {
  expect(linkKey("https://github.com/acme/widgets/pull/83/files")).toBe(linkKey("https://github.com/ACME/Widgets/pull/083"))
  expect(linkKey("https://github.com/acme/widgets/commit/abcdef1234")).toBe(linkKey("https://github.com/acme/widgets/commit/ABCDEF1"))
  expect(linkKey("https://acme.atlassian.net/browse/abc-1")).toBe(linkKey("https://acme.atlassian.net/browse/ABC-1?focus=1"))
  expect(linkKey("https://docs.google.com/document/d/abcdefghijkl/edit")).toBe(linkKey("https://docs.google.com/document/d/abcdefghijkl/view#h"))
  expect(linkKey("https://example.com/x")).toBeNull()
  expect(linkInfo("https://linear.app/acme/issue/eng-1")?.kind).toBe("linear")
  expect(linkInfo("https://claude.ai/artifact/abc123def")?.kind).toBe("claude-doc")
  expect(linkInfo("https://github.com/acme/widgets/commit/abc")).toBeNull()
})
