import { expect, test } from "vitest"
import { linkKind } from "../../web/src/linkBrand.js"

test("GitHub and Slack hosts, and their subdomains, get their mark", () => {
  expect(linkKind("https://github.com/acme/shop/pull/12")).toBe("github")
  expect(linkKind("https://gist.github.com/ada/1")).toBe("github")
  expect(linkKind("HTTPS://GitHub.COM/acme")).toBe("github")
  expect(linkKind("https://acme.slack.com/archives/C1/p2")).toBe("slack")
  expect(linkKind("https://slack.com/app")).toBe("slack")
  expect(linkKind("slack://channel?team=T1&id=C1")).toBe("slack")
  expect(linkKind("SLACK://open")).toBe("slack")
})

test("only the parsed host counts", () => {
  expect(linkKind("https://github.com.evil.example/acme")).toBeNull()
  expect(linkKind("https://evilgithub.com/acme")).toBeNull()
  expect(linkKind("https://github.com@evil.example/acme")).toBeNull()
  expect(linkKind("https://evil.example/github.com")).toBeNull()
  expect(linkKind("https://evil.example/?u=https://slack.com")).toBeNull()
  expect(linkKind("https://notslack.com")).toBeNull()
})

test("anything else, or not a URL, gets none", () => {
  expect(linkKind("https://example.com")).toBeNull()
  expect(linkKind("ftp://github.com/acme")).toBeNull()
  expect(linkKind("javascript:alert(1)//github.com")).toBeNull()
  expect(linkKind("github.com/acme")).toBeNull()
  expect(linkKind("")).toBeNull()
})

test("Jira and Linear tickets get the ticket mark; look-alike hosts do not", () => {
  expect(linkKind("https://acme.atlassian.net/browse/ABC-7492")).toBe("ticket")
  expect(linkKind("https://linear.app/acme/issue/ENG-12")).toBe("ticket")
  expect(linkKind("https://atlassian.net.evil.example/browse/ABC-1")).toBeNull()
  expect(linkKind("https://acme.atlassian.net/wiki/spaces/X/pages/1")).toBeNull()
})
