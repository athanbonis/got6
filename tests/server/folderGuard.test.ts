import { mkdir, symlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { expect, test } from "vitest"
import { folderGuardDecision, realAction, realPlace, type FolderPlace } from "../../src/server/worktrees/folderGuard.js"
import type { GuardAction } from "../../src/server/worktrees/writeGuard.js"
import { makeTempDir } from "./tempDir.js"

// POSIX and Windows paths are both checked on any OS: the decision takes the platform as data.
const POSIX: FolderPlace = {
  cwd: "/f/spaces/shop",
  spaceFile: "/f/spaces/shop/SPACE.md",
  repos: [
    { top: "/f/acme/api", own: "/f/acme/api/.claude/worktrees/fixer" },
    { top: "/code/web", own: null },
  ],
  windows: false,
}
const WIN: FolderPlace = {
  cwd: "C:\\F\\spaces\\shop",
  spaceFile: "C:\\F\\spaces\\shop\\SPACE.md",
  repos: [{ top: "C:\\F\\acme\\api", own: "C:\\F\\acme\\api\\.claude\\worktrees\\fixer" }],
  windows: true,
}

const edit = (file: string): GuardAction => ({ kind: "edit", path: file })
const bash = (command: string): GuardAction => ({ kind: "command", shell: "bash", command })

test("edits in the space folder and in the agent's own worktree are allowed", () => {
  expect(folderGuardDecision(edit("notes.md"), POSIX)).toEqual({ allow: true })
  expect(folderGuardDecision(edit("/f/acme/api/.claude/worktrees/fixer/src/a.ts"), POSIX)).toEqual({ allow: true })
  expect(folderGuardDecision({ kind: "other" }, POSIX)).toEqual({ allow: true })
})

test("edits in a repo's main checkout or another agent's worktree are denied, naming the repo", () => {
  expect(folderGuardDecision(edit("/f/acme/api/src/a.ts"), POSIX)).toEqual({ allow: false, why: "main_checkout", repo: 0 })
  expect(folderGuardDecision(edit("/f/acme/api/.claude/worktrees/other/a.ts"), POSIX)).toEqual({ allow: false, why: "main_checkout", repo: 0 })
  expect(folderGuardDecision(edit("/code/web/index.html"), POSIX)).toEqual({ allow: false, why: "main_checkout", repo: 1 })
  // Climbing out of the own worktree is resolved first.
  expect(folderGuardDecision(edit("/f/acme/api/.claude/worktrees/fixer/../../../src/a.ts"), POSIX)).toEqual({ allow: false, why: "main_checkout", repo: 0 })
  expect(folderGuardDecision(edit("../../acme/api/x"), POSIX)).toEqual({ allow: false, why: "main_checkout", repo: 0 })
  // A sibling folder whose name starts the same is not the repo.
  expect(folderGuardDecision(edit("/code/web-docs/a.md"), POSIX)).toEqual({ allow: true })
})

test("SPACE.md is the owner's: edits and writing commands that name it are denied", () => {
  expect(folderGuardDecision(edit("SPACE.md"), POSIX)).toEqual({ allow: false, why: "space_file" })
  expect(folderGuardDecision(edit("c:\\f\\SPACES\\shop\\space.md"), WIN)).toEqual({ allow: false, why: "space_file" })
  expect(folderGuardDecision(bash("echo hi > SPACE.md"), POSIX)).toEqual({ allow: false, why: "space_file" })
  expect(folderGuardDecision(bash("sed -i s/a/b/ ./space.md"), POSIX)).toEqual({ allow: false, why: "space_file" })
  expect(folderGuardDecision(bash("cat SPACE.md"), POSIX)).toEqual({ allow: true })
  expect(folderGuardDecision(edit("MYSPACE.md"), POSIX)).toEqual({ allow: true })
})

test("windows paths compare without case and either slash", () => {
  expect(folderGuardDecision(edit("c:/f/ACME/api/x.ts"), WIN)).toEqual({ allow: false, why: "main_checkout", repo: 0 })
  expect(folderGuardDecision(edit("C:\\F\\acme\\api\\.claude\\worktrees\\FIXER\\x.ts"), WIN)).toEqual({ allow: true })
})

test("writing commands run inside a main checkout are denied; read-only ones are fine", () => {
  const inRepo = { ...POSIX, cwd: "/f/acme/api/src" }
  expect(folderGuardDecision(bash("npm install"), inRepo)).toEqual({ allow: false, why: "main_checkout", repo: 0 })
  expect(folderGuardDecision(bash("git status"), inRepo)).toEqual({ allow: true })
  const inOwn = { ...POSIX, cwd: "/f/acme/api/.claude/worktrees/fixer" }
  expect(folderGuardDecision(bash("npm install"), inOwn)).toEqual({ allow: true })
})

test("writing commands that name a main checkout by path are denied, also in Git Bash form", () => {
  expect(folderGuardDecision(bash("cd /f/acme/api && git commit -am x"), POSIX)).toEqual({ allow: false, why: "main_checkout", repo: 0 })
  expect(folderGuardDecision(bash("rm -rf /code/web"), POSIX)).toEqual({ allow: false, why: "main_checkout", repo: 1 })
  expect(folderGuardDecision(bash("git -C /f/acme/api/.claude/worktrees/fixer commit -m x"), POSIX)).toEqual({ allow: true })
  expect(folderGuardDecision(bash("cp a /f/acme/api/.claude/worktrees/fixer/../../../x"), POSIX)).toEqual({ allow: false, why: "main_checkout", repo: 0 })
  expect(folderGuardDecision(bash("touch /code/web-docs/x"), POSIX)).toEqual({ allow: true })
  expect(folderGuardDecision(bash("touch /c/f/acme/api/x"), WIN)).toEqual({ allow: false, why: "main_checkout", repo: 0 })
  expect(folderGuardDecision({ kind: "command", shell: "powershell", command: "Remove-Item C:\\F\\ACME\\API\\x" }, WIN)).toEqual({ allow: false, why: "main_checkout", repo: 0 })
  expect(folderGuardDecision(bash("npm test"), POSIX)).toEqual({ allow: true })
})

test("a mention of the own worktree with a .. anywhere after it, or doubled slashes, does not hide a main checkout", () => {
  expect(folderGuardDecision(bash("cp a /f/acme/api/.claude/worktrees/fixer/src/../../../../x"), POSIX)).toEqual({ allow: false, why: "main_checkout", repo: 0 })
  expect(folderGuardDecision(bash("rm -rf /f/acme//api/src"), POSIX)).toEqual({ allow: false, why: "main_checkout", repo: 0 })
  expect(folderGuardDecision({ kind: "command", shell: "powershell", command: "Remove-Item C:\\\\F\\\\acme\\\\api\\\\x" }, WIN)).toEqual({ allow: false, why: "main_checkout", repo: 0 })
  expect(folderGuardDecision(bash("touch /f/acme/api/.claude/worktrees/fixer/src/a..b.ts"), POSIX)).toEqual({ allow: true })
})

test("on Windows an edit path in Git Bash form (/c/...) is read as the drive path", () => {
  expect(folderGuardDecision(edit("/c/F/acme/api/x.ts"), WIN)).toEqual({ allow: false, why: "main_checkout", repo: 0 })
  expect(folderGuardDecision(edit("/c/F/acme/api/.claude/worktrees/fixer/x.ts"), WIN)).toEqual({ allow: true })
  // Not on POSIX, where /c is just a folder.
  expect(folderGuardDecision(edit("/c/F/acme/api/x.ts"), POSIX)).toEqual({ allow: true })
})

test("a call too long to check is denied unless it is a command run in the agent's own worktree", () => {
  expect(folderGuardDecision({ kind: "oversized", tool: "edit" }, POSIX)).toEqual({ allow: false, why: "too_long" })
  expect(folderGuardDecision({ kind: "oversized", tool: "command" }, POSIX)).toEqual({ allow: false, why: "too_long" })
  expect(folderGuardDecision({ kind: "oversized", tool: "command" }, { ...POSIX, cwd: "/f/acme/api/.claude/worktrees/fixer/src" })).toEqual({ allow: true })
})

test("a link in the space folder to a main checkout is followed before deciding", async () => {
  const dir = await makeTempDir("got6-folder-guard-")
  const space = path.join(dir, "space")
  const repo = path.join(dir, "repo")
  await mkdir(space)
  await mkdir(repo)
  await writeFile(path.join(space, "SPACE.md"), "x")
  const link = path.join(space, "sneaky")
  try {
    await symlink(repo, link, "junction")
  } catch {
    return // No right to make links here; the resolving is the same code the other guard uses.
  }
  const windows = process.platform === "win32"
  const place = await realPlace(space, path.join(space, "SPACE.md"), [{ top: repo, own: null }], windows)
  const action = await realAction(place.cwd, edit(path.join("sneaky", "new.ts")))
  expect(folderGuardDecision(action, place)).toEqual({ allow: false, why: "main_checkout", repo: 0 })
})
