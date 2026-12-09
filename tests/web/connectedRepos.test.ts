import { expect, test } from "vitest"
import { extraWorktreeRows, repoName, reposBadge, skippedRepoRows, spaceRepoChips } from "../../web/src/connectedRepos.js"

test("a repo's name is its folder's last part, either slash, trailing ones ignored", () => {
  expect(repoName("C:\\code\\api\\")).toBe("api")
  expect(repoName("/home/ada/web")).toBe("web")
  expect(repoName("C:\\")).toBe("C:\\")
})

test("the space shows its own repo first, then each extra repo", () => {
  expect(spaceRepoChips({ homeFolder: "C:/code/app", extraRepos: ["C:/code/api"] })).toEqual([
    { name: "app", path: "C:/code/app", main: true },
    { name: "api", path: "C:/code/api", main: false },
  ])
  expect(spaceRepoChips({ homeFolder: null })).toEqual([])
})

test("a plain-folder space shows its attached repos, none of them main", () => {
  const attachedRepos = [{ id: "r-000000000001", name: "api", path: "C:/Got6/acme/api" }]
  expect(spaceRepoChips({ homeFolder: "C:/Got6/spaces/shop", folderSpace: true, attachedRepos })).toEqual([{ name: "api", path: "C:/Got6/acme/api", main: false }])
  expect(spaceRepoChips({ homeFolder: "C:/Got6/spaces/shop", folderSpace: true })).toEqual([])
})

test("the sidebar badge counts extra worktrees and lists them in its title", () => {
  const extraWorktrees = [
    { repo: "C:/code/api", folder: "C:/code/api/.claude/worktrees/fixer", branch: "worktree-fixer", reused: false },
    { repo: "C:/code/web", folder: "C:/code/web/.claude/worktrees/fixer", branch: "worktree-fixer", reused: true },
  ]
  expect(reposBadge({ extraWorktrees })).toEqual({ text: "+2 repos", title: "api: C:/code/api/.claude/worktrees/fixer\nweb: C:/code/web/.claude/worktrees/fixer" })
  expect(reposBadge({ extraWorktrees: extraWorktrees.slice(0, 1) })?.text).toBe("+1 repo")
  expect(reposBadge({})).toBeNull()
})

test("details rows name the repo, path and branch, and mark a reused branch; skipped repos keep their reason", () => {
  expect(extraWorktreeRows({ extraWorktrees: [{ repo: "C:/code/web", folder: "C:/w", branch: "worktree-fixer", reused: true }] })).toEqual([
    { name: "web", folder: "C:/w", branch: "worktree-fixer", note: "reused branch" },
  ])
  expect(extraWorktreeRows({ extraWorktrees: [{ repo: "C:/code/api", folder: "C:/a", branch: "b", reused: false }] })[0].note).toBeNull()
  expect(skippedRepoRows({ skippedRepos: [{ repo: "C:/code/docs", reason: "git could not make the worktree" }] })).toEqual([
    { name: "docs", repo: "C:/code/docs", reason: "git could not make the worktree" },
  ])
  expect(extraWorktreeRows({})).toEqual([])
  expect(skippedRepoRows({})).toEqual([])
})
