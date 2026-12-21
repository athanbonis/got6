import { expect, test } from "vitest"
import { isInAgentWorktree, startsInText, worktreeHint, worktreeMode } from "../../web/src/worktree.js"

test("worktreeHint: built from the trimmed name", () => {
  expect(worktreeHint(" fresh ")).toBe("New branch worktree-fresh in .claude/worktrees. Tracked files only.")
  expect(worktreeHint("   ")).toBe("A new branch in .claude/worktrees. Tracked files only.")
  for (const name of ["a..b", "fix.", "fix.lock"]) expect(worktreeHint(name)).toBe("This name can't be used for a branch.")
})

test("worktreeMode: always in a Got6 project, optional elsewhere, none for a kind without worktrees", () => {
  expect(worktreeMode({ managed: true }, "claude", ["claude"])).toBe("always")
  expect(worktreeMode({}, "claude", ["claude"])).toBe("optional")
  expect(worktreeMode({ managed: true }, "codex", ["claude"])).toBe("none")
  expect(worktreeMode({}, "codex", ["claude"])).toBe("none")
})

test("worktreeMode: none in a plain-folder project, which has no repo", () => {
  expect(worktreeMode({ folderSpace: true }, "claude", ["claude"])).toBe("none")
})

test("startsInText: the home folder, its worktree in a Got6 project, or the agents' folder without a home", () => {
  expect(startsInText("shop · main", "optional")).toBe("Starts in shop · main.")
  expect(startsInText("shop · main", "none")).toBe("Starts in shop · main.")
  expect(startsInText("shop · main", "always")).toBe("Starts in its own worktree of shop · main.")
  expect(startsInText(null, "optional")).toBe("Starts where this project's agents work.")
})

test("isInAgentWorktree: a .claude/worktrees/ segment in either slash direction", () => {
  expect(isInAgentWorktree("C:\\work\\shop\\.claude\\worktrees\\fresh")).toBe(true)
  expect(isInAgentWorktree("/work/shop/.claude/worktrees/fresh/src")).toBe(true)
  expect(isInAgentWorktree("C:/work/shop\\.claude/worktrees\\fresh")).toBe(true)
  expect(isInAgentWorktree("C:/work/shop/.claude/worktrees")).toBe(false)
  expect(isInAgentWorktree("C:/work/shop/.claude/worktreesx/a")).toBe(false)
  expect(isInAgentWorktree("C:/work/shop/x.claude/worktrees/a")).toBe(false)
  expect(isInAgentWorktree("")).toBe(false)
})
