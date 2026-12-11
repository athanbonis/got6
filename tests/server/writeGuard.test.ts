import { describe, expect, test } from "vitest"
import { guardDecision, isInsideFolder, isReadOnlyCommand, type GuardPlace } from "../../src/server/worktrees/writeGuard.js"

const OWN = { top: "C:\\work\\app", own: "C:\\work\\app\\.claude\\worktrees\\fixer" }
const EXTRA = { top: "C:\\work\\lib", own: "C:\\work\\lib\\.claude\\worktrees\\fixer" }
const main: GuardPlace = { cwd: "C:\\work\\app", checkouts: [OWN, EXTRA], windows: true }
const entered: GuardPlace = { ...main, cwd: "c:/Work/App/.claude/worktrees/fixer" }
const DENY_FIRST = { allow: false, why: "enter_first" }

describe("guardDecision", () => {
  test("in the main checkout, edits are denied until the agent enters its worktree", () => {
    expect(guardDecision({ kind: "edit", path: "src/a.ts" }, main)).toEqual(DENY_FIRST)
    expect(guardDecision({ kind: "edit", path: "C:\\tmp\\x.txt" }, main)).toEqual(DENY_FIRST)
  })

  test("other tools are always allowed", () => {
    expect(guardDecision({ kind: "other" }, main)).toEqual({ allow: true })
  })

  test("only this agent's own worktree counts as entered: not the worktrees folder, not another agent's", () => {
    expect(guardDecision({ kind: "edit", path: "a.ts" }, { ...main, cwd: "C:\\work\\app\\.claude\\worktrees" })).toEqual(DENY_FIRST)
    const other = { ...main, cwd: "C:\\work\\app\\.claude\\worktrees\\someone" }
    expect(guardDecision({ kind: "edit", path: "a.ts" }, other)).toEqual(DENY_FIRST)
    expect(guardDecision({ kind: "command", shell: "bash", command: "rm -rf src" }, other)).toEqual(DENY_FIRST)
    expect(guardDecision({ kind: "edit", path: "C:\\work\\app\\.claude\\worktrees\\fixer-2\\a.ts" }, { ...main, cwd: "C:\\work\\app\\.claude\\worktrees\\fixer-2" })).toEqual(DENY_FIRST)
  })

  test("from its own worktree, another agent's worktree is off limits too", () => {
    expect(guardDecision({ kind: "edit", path: "C:\\work\\app\\.claude\\worktrees\\someone\\a.ts" }, entered)).toEqual({ allow: false, why: "main_checkout" })
  })

  test("a call too long to check: denied before entering; after, a command runs but an edit is still denied", () => {
    expect(guardDecision({ kind: "oversized", tool: "command" }, main)).toEqual(DENY_FIRST)
    expect(guardDecision({ kind: "oversized", tool: "command" }, entered)).toEqual({ allow: true })
    expect(guardDecision({ kind: "oversized", tool: "edit" }, entered)).toEqual({ allow: false, why: "too_long" })
  })

  test("in the worktree, edits there are allowed, whatever the case and slashes", () => {
    expect(guardDecision({ kind: "edit", path: "src/a.ts" }, entered)).toEqual({ allow: true })
    expect(guardDecision({ kind: "edit", path: "C:\\WORK\\app\\.claude\\worktrees\\fixer\\b.ts" }, entered)).toEqual({ allow: true })
  })

  test("main checkouts stay off limits after entering, the extra repos' included", () => {
    expect(guardDecision({ kind: "edit", path: "C:\\work\\app\\src\\a.ts" }, entered)).toEqual({ allow: false, why: "main_checkout" })
    expect(guardDecision({ kind: "edit", path: "..\\..\\..\\src\\a.ts" }, entered)).toEqual({ allow: false, why: "main_checkout" })
    expect(guardDecision({ kind: "edit", path: "C:/work/lib/index.ts" }, entered)).toEqual({ allow: false, why: "main_checkout" })
    expect(guardDecision({ kind: "edit", path: "C:/work/lib/.claude/worktrees/fixer/index.ts" }, entered)).toEqual({ allow: true })
  })

  test("commands: read-only ones run in the main checkout, the rest wait for the worktree", () => {
    expect(guardDecision({ kind: "command", shell: "bash", command: "git status" }, main)).toEqual({ allow: true })
    expect(guardDecision({ kind: "command", shell: "bash", command: "npm install" }, main)).toEqual(DENY_FIRST)
    expect(guardDecision({ kind: "command", shell: "bash", command: "npm install" }, entered)).toEqual({ allow: true })
  })

  test("posix paths are case sensitive", () => {
    const place: GuardPlace = { cwd: "/w/app/.claude/worktrees/x", checkouts: [{ top: "/w/app", own: "/w/app/.claude/worktrees/x" }], windows: false }
    expect(guardDecision({ kind: "edit", path: "/w/App/a.ts" }, place)).toEqual({ allow: true })
    expect(guardDecision({ kind: "edit", path: "/w/app/a.ts" }, place)).toEqual({ allow: false, why: "main_checkout" })
  })
})

test("isInsideFolder", () => {
  expect(isInsideFolder("C:\\a\\b", "c:/A", true)).toBe(true)
  expect(isInsideFolder("C:\\ab", "C:\\a", true)).toBe(false)
  expect(isInsideFolder("/a/b/", "/a/b", false)).toBe(true)
})

describe("isReadOnlyCommand", () => {
  test.each([
    "git status",
    "git log --oneline -5",
    "git diff HEAD~1",
    "git -C ../lib show HEAD",
    "git branch",
    "git branch --list -a",
    "git rev-parse --show-toplevel",
    "git worktree list",
    "ls -la && cat README.md",
    "rg foo src | head -20",
    "grep -rn bar . 2>/dev/null",
    "find . -name '*.ts'",
    "pwd; echo done",
    "git status 2>&1",
  ])("bash reads: %s", (command) => {
    expect(isReadOnlyCommand(command, "bash")).toBe(true)
  })

  test.each([
    "npm install",
    "rm -rf node_modules",
    "echo hi > file.txt",
    "cat a >> b",
    "git checkout -b x",
    "git branch new-branch",
    "git commit -m x",
    "git -c alias.st=!rm status",
    "git diff --output=x.patch",
    "git worktree add ../x",
    "find . -delete",
    "find . -exec rm {} ;",
    "echo $(touch x)",
    "echo `touch x`",
    "ls & touch x",
    "FOO=1 ls",
    "ls | xargs rm",
    "sed -i s/a/b/ file",
    // rg running another program or a decompressor.
    "rg --pre ./x foo",
    "rg --pre=./x foo",
    "rg --search-zip foo",
    "rg -z foo",
    "rg -iz foo",
    "rg --hostname-bin=./x foo",
    // git grep opening a pager, reflog that writes.
    "git grep -Ovim foo",
    "git grep --open-files-in-pager=vim foo",
    "git reflog expire --all",
    "git reflog delete HEAD@{1}",
    // Quotes and escapes hiding a flag.
    "find . -ex''ec rm -rf src \\;",
    "find . -del\\ete",
    'find . -"delete"x',
    "git diff --out''put=x",
    'git diff --out"put"=x',
    // tree -o and file -C write files.
    "tree -o out.txt",
    "file -C -m magic",
  ])("bash may write: %s", (command) => {
    expect(isReadOnlyCommand(command, "bash")).toBe(false)
  })

  test.each(["Get-ChildItem -Recurse", "Get-Content a.txt | Select-String foo", "get-location", "git status; Test-Path x", "Get-Content x 2>$null"])("powershell reads: %s", (command) => {
    expect(isReadOnlyCommand(command, "powershell")).toBe(true)
  })

  test.each(["git reflog", "git reflog show HEAD", "git grep -n foo", "rg -i foo"])("bash still reads: %s", (command) => {
    expect(isReadOnlyCommand(command, "bash")).toBe(true)
  })

  test.each(["Get-Content C:\\work\\a.txt", "Get-ChildItem 'C:\\work'"])("powershell paths with backslashes read: %s", (command) => {
    expect(isReadOnlyCommand(command, "powershell")).toBe(true)
  })

  test.each([
    "Set-Content a.txt hi",
    "Get-Content a | Out-File b",
    "Remove-Item x",
    "Get-ChildItem | Where-Object { Remove-Item $_ }",
    "& ./build.ps1",
    ". ./profile.ps1",
    "New-Item x",
    "Get-Content (Remove-Item x)",
    "Write-Output @(Remove-Item x)",
    "rg --pre ./x foo",
  ])(
    "powershell may write: %s",
    (command) => {
      expect(isReadOnlyCommand(command, "powershell")).toBe(false)
    },
  )
})
