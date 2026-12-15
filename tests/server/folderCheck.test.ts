import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { isDirectory } from "../../src/server/core/folders.js"
import type { GitRunner } from "../../src/server/core/git.js"
import { checkTypedFolder, type FolderCheckDeps } from "../../src/server/repos/folderCheck.js"

let dir: string
let home: string
let work: string
beforeEach(async () => {
  dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "got6-fcheck-")))
  home = path.join(dir, "home")
  work = path.join(home, "Work")
  await mkdir(work, { recursive: true })
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

// Every folder with a .git is its own checkout, with a GitHub origin named after it.
const git: GitRunner = async (cwd, args) => {
  if (args[0] === "rev-parse") return { code: 0, stdout: `${cwd}\n${path.join(cwd, ".git")}\n`, stderr: "" }
  if (args[0] === "remote") return { code: 0, stdout: `https://github.com/acme/${path.basename(cwd)}\n`, stderr: "" }
  if (args[0] === "worktree") return { code: 0, stdout: `worktree ${cwd}\n`, stderr: "" }
  throw new Error(`unexpected git ${args.join(" ")}`)
}

function deps(history: { folder: string; agent: string; lastUsed: number; session?: { kind: string; id: string } }[] = []): FolderCheckDeps {
  return {
    rules: { home, managedRoot: path.join(home, "Got6"), dataDir: path.join(home, ".got6") },
    find: { git, isDirectory, isFile: async () => false, managedRoot: path.join(home, "Got6"), homedir: home },
    history: async () => history,
    now: () => 5,
  }
}

const repo = async (name: string): Promise<string> => {
  const folder = path.join(work, name)
  await mkdir(path.join(folder, ".git"), { recursive: true })
  return folder
}

test("a git folder, typed with ~, becomes a row with its newest Claude session; nothing is made", async () => {
  const folder = await repo("shop")
  const checked = await checkTypedFolder("~/Work/shop", [], deps([{ folder, agent: "Claude Code", lastUsed: 3, session: { kind: "claude", id: "abc-1" } }, { folder: path.join(work, "other"), agent: "Claude Code", lastUsed: 4, session: { kind: "claude", id: "zzz" } }]))
  expect(checked).toEqual({ ok: true, project: expect.objectContaining({ folder, repo: "acme/shop", session: { kind: "claude", id: "abc-1" }, state: "new", name: "shop", chips: ["added by hand"] }) })
})

test("with no history it is still a row, without a session; a folder that has a space says so", async () => {
  const folder = await repo("shop")
  const plain = await checkTypedFolder(folder, [], deps())
  expect(plain.ok && plain.project.session).toBeUndefined()
  const taken = await checkTypedFolder(folder, [path.join(home, "Got6", "acme", "shop")], deps())
  expect(taken.ok && taken.project.state).toBe("has_space")
})

test("a missing path, a file-less non-git folder, the home folder and Got6's folder are refused", async () => {
  await mkdir(path.join(work, "notes"))
  await mkdir(path.join(home, "Got6", "acme"), { recursive: true })
  expect(await checkTypedFolder(path.join(work, "nope"), [], deps())).toEqual({ ok: false, error: "bad_folder" })
  expect(await checkTypedFolder(42, [], deps())).toEqual({ ok: false, error: "bad_folder" })
  expect(await checkTypedFolder(path.join(work, "notes"), [], deps())).toEqual({ ok: false, error: "not_a_repo" })
  expect(await checkTypedFolder("~", [], deps())).toEqual({ ok: false, error: "folder_refused" })
  expect(await checkTypedFolder(path.join(home, "Got6", "acme"), [], deps())).toEqual({ ok: false, error: "folder_refused" })
})

test("a link into a refused folder is judged by its real path", async () => {
  await mkdir(path.join(home, "Got6", "acme", ".git"), { recursive: true })
  await symlink(path.join(home, "Got6", "acme"), path.join(work, "sneaky"))
  expect(await checkTypedFolder(path.join(work, "sneaky"), [], deps())).toEqual({ ok: false, error: "folder_refused" })
})
