import { expect, test } from "vitest"
import { cloneUrl, parseRepoSpec, remoteRepoSpec, sameRepo } from "../../src/shared/repoSpec.js"

test("parseRepoSpec: org/repo and GitHub HTTPS URLs, with or without .git", () => {
  const spec = { org: "acme", repo: "shop" }
  for (const input of ["acme/shop", " acme/shop ", "acme/shop.git", "https://github.com/acme/shop", "https://github.com/acme/shop.git", "https://github.com/acme/shop/", "HTTPS://GitHub.com/acme/shop"]) {
    expect(parseRepoSpec(input)).toEqual(spec)
  }
  expect(parseRepoSpec("my-org/.github")).toEqual({ org: "my-org", repo: ".github" })
  expect(parseRepoSpec("a1/x_y.z-w")).toEqual({ org: "a1", repo: "x_y.z-w" })
})

test("parseRepoSpec: refuses anything that could leave the folder, run a command or reach another host", () => {
  const bad = [
    "../x",
    "acme/..",
    "acme/.",
    "../../etc",
    "acme/shop;rm -rf ~",
    "org/repo;rm",
    "acme/shop && calc",
    "acme/$(whoami)",
    "acme/sh op",
    "acme/-shop",
    "-acme/shop",
    "acme-/shop",
    "ac--me/shop",
    "acme/shop/extra",
    "acme",
    "/shop",
    "acme/",
    "",
    "https://gitlab.com/acme/shop",
    "https://github.com.evil.io/acme/shop",
    "https://evil.io/github.com/acme/shop",
    "http://github.com/acme/shop",
    "https://user:pw@github.com/acme/shop",
    "https://github.com/acme/shop?x=1",
    "https://github.com/acme/shop/tree/main",
    "git@github.com:acme/shop.git",
    "file:///C:/acme/shop",
    "C:\\acme\\shop",
    "acme\\shop",
    `acme/${"a".repeat(101)}`,
    `${"a".repeat(40)}/shop`,
  ]
  for (const input of bad) expect(parseRepoSpec(input), input).toBeNull()
  for (const input of [null, undefined, 42, { org: "acme" }]) expect(parseRepoSpec(input)).toBeNull()
})

test("remoteRepoSpec reads HTTPS and SSH GitHub remotes only", () => {
  const spec = { org: "acme", repo: "shop" }
  for (const url of ["https://github.com/acme/shop.git", "git@github.com:acme/shop.git", "ssh://git@github.com/acme/shop", "https://github.com/acme/shop\n"]) {
    expect(remoteRepoSpec(url)).toEqual(spec)
  }
  for (const url of ["https://gitlab.com/acme/shop.git", "C:/repos/shop", ""]) expect(remoteRepoSpec(url)).toBeNull()
})

test("sameRepo ignores case; cloneUrl is always GitHub HTTPS", () => {
  expect(sameRepo({ org: "Acme", repo: "Shop" }, { org: "acme", repo: "shop" })).toBe(true)
  expect(sameRepo({ org: "acme", repo: "shop" }, { org: "acme", repo: "shed" })).toBe(false)
  expect(cloneUrl({ org: "acme", repo: "shop" })).toBe("https://github.com/acme/shop.git")
})

test("a repo name ending in a dot is refused, since Windows drops trailing dots", () => {
  expect(parseRepoSpec("org/...")).toBeNull()
  expect(parseRepoSpec("org/repo.")).toBeNull()
  expect(parseRepoSpec("org/my.repo")).toEqual({ org: "org", repo: "my.repo" })
})
