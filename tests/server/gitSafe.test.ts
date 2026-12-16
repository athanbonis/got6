import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { readFile, rm, utimes, writeFile } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { filterOffArgs, hardenedArgs, hardenedRunner, networkPins, otherConfigFolder, repoFilterNames, runGit, runGitBounded, scopedBoundedRunner } from "../../src/server/core/git.js"
import { addWorktree } from "../../src/server/worktrees/worktreeFiles.js"
import { inspectNested } from "../../src/server/worktrees/nestedRepos.js"
import { makeTempDir } from "./tempDir.js"

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

// Temp repos only. Each repo's own config names a program that leaves a marker file if it ever runs.
let dir: string
let repo: string
let marker: string

async function git(cwd: string, ...args: string[]): Promise<void> {
  const result = await runGit(cwd, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args])
  if (result.code !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`)
}

beforeEach(async () => {
  dir = await makeTempDir("git-safe-")
  repo = path.join(dir, "repo")
  marker = path.join(dir, "ran").replaceAll("\\", "/")
  await git(dir, "init", "-b", "main", repo)
  await writeFile(path.join(repo, ".gitattributes"), "*.txt filter=evil\n")
  await writeFile(path.join(repo, "a.txt"), "hello\n")
  await git(repo, "add", ".")
  await git(repo, "commit", "-m", "init")
  const program = (what: string) => `sh -c 'echo ${what} >> "${marker}"; cat'`
  await git(repo, "config", "core.fsmonitor", program("fsmonitor"))
  await git(repo, "config", "filter.evil.smudge", program("smudge"))
  await git(repo, "config", "filter.evil.clean", program("clean"))
  await git(repo, "config", "filter.evil.required", "true")
  for (const hook of ["reference-transaction", "post-checkout"]) await writeFile(path.join(repo, ".git", "hooks", hook), `#!/bin/sh\necho ${hook} >> "${marker}"\n`, { mode: 0o755 })
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const ran = async (): Promise<string> => (existsSync(marker) ? (await readFile(marker, "utf8")).trim() : "")

test("plain git status does run the repo's fsmonitor (the setup works)", () => {
  try { execFileSync("git", ["-C", repo, "status"], { stdio: "pipe" }) } catch {
    // git may fail on the bad fsmonitor answer; it ran either way.
  }
  expect(readFileSync(marker, "utf8")).toContain("fsmonitor")
})

test("status, rev-list and stash list in a nested repo run no program from its config", async () => {
  const nested = await inspectNested(runGit, dir, ["repo"])
  expect(nested).toEqual([{ name: "repo", state: expect.any(String) }])
  expect(await ran()).toBe("")
})

test("plain git branch does run the repo's hooks (the setup works, on Windows too)", () => {
  execFileSync("git", ["-C", repo, "-c", "core.fsmonitor=false", "branch", "plain"], { stdio: "pipe" })
  expect(readFileSync(marker, "utf8")).toContain("reference-transaction")
})

test("worktree add and branch delete run no hook, fsmonitor or repo filter", async () => {
  expect(await addWorktree(repo, path.join(dir, "tree"), "feature", runGit)).toBe(true)
  expect(await readFile(path.join(dir, "tree", "a.txt"), "utf8")).toMatch(/^hello\r?\n$/)
  await git(repo, "worktree", "remove", "--force", path.join(dir, "tree"))
  await git(repo, "branch", "-D", "feature")
  expect(await ran()).toBe("")
})

test("plain git diff of a changed file does run the repo's clean filter (the setup works)", async () => {
  await writeFile(path.join(repo, "a.txt"), "changed\n")
  try { execFileSync("git", ["-C", repo, "-c", "core.fsmonitor=false", "diff"], { stdio: "pipe" }) } catch {
    // Ran either way.
  }
  expect(readFileSync(marker, "utf8")).toContain("clean")
})

test("status, diff and bounded diff of a changed file run no clean filter", async () => {
  await writeFile(path.join(repo, "a.txt"), "changed\n")
  expect((await runGit(repo, ["status", "--porcelain"])).code).toBe(0)
  expect((await runGit(repo, ["diff"])).code).toBe(0)
  expect((await runGitBounded(repo, ["diff", "--no-ext-diff"], 10_000)).stdout).toContain("changed")
  expect(await ran()).toBe("")
})

test("a non-force worktree remove runs no filter from the repo or the worktree's own config", async () => {
  const tree = path.join(dir, "tree")
  expect(await addWorktree(repo, tree, "feature", runGit)).toBe(true)
  await git(repo, "config", "extensions.worktreeConfig", "true")
  await git(tree, "config", "--worktree", "filter.other.clean", `sh -c 'echo other >> "${marker}"; cat'`)
  await writeFile(path.join(repo, ".git", "info", "attributes"), "*.txt filter=other\n")
  // A newer mtime makes status re-read the file through its clean filter.
  const touch = (seconds: number) => utimes(path.join(tree, "a.txt"), new Date(), new Date(Date.now() + seconds * 1000))
  await touch(60)
  // The setup works: plain status in the worktree runs its filter.
  execFileSync("git", ["-C", tree, "-c", "core.fsmonitor=false", "status"], { stdio: "pipe" })
  expect(await ran()).toContain("other")
  await rm(marker)
  await touch(120)
  const removed = await runGit(repo, ["worktree", "remove", tree])
  expect(removed.code).toBe(0)
  expect(await ran()).toBe("")
})

test("otherConfigFolder: the target of worktree remove only", () => {
  expect(otherConfigFolder(["worktree", "remove", "--force", "x"])).toBe("x")
  expect(otherConfigFolder(["-c", "a=b", "worktree", "remove", "x"])).toBe("x")
  expect(otherConfigFolder(["worktree", "add", "x"])).toBeNull()
  expect(otherConfigFolder(["status"])).toBeNull()
})

test("repoFilterNames: repo, worktree and command scopes only", () => {
  const out = "system\0filter.lfs.smudge\ngit-lfs smudge\0global\0filter.lfs.process\nx\0local\0filter.a.b.smudge\nevil\0worktree\0filter.w.process\ny\0command\0filter.c.clean\nz\0"
  expect(repoFilterNames(out)).toEqual(["a.b", "w", "c"])
})

test("filterOffArgs: blanks each driver; refuses a name it can't pass", () => {
  expect(filterOffArgs(["x"])).toEqual(["-c", "filter.x.clean=", "-c", "filter.x.smudge=", "-c", "filter.x.process=", "-c", "filter.x.required=false"])
  expect(filterOffArgs(["a=b"])).toBeNull()
})

test("hardenedRunner: safe config and filters off on every call; refuses one it can't make safe", async () => {
  const calls: string[][] = []
  const raw = async (args: string[]) => {
    calls.push(args)
    if (!args.includes("config")) return { code: 0, stdout: "", stderr: "" }
    return { code: 0, stdout: args[1] === "/bad" ? "local\0filter.a=b.smudge\nx\0" : "local\0filter.f.clean\nx\0", stderr: "" }
  }
  const run = hardenedRunner(raw)
  await run("/r", ["status"])
  expect(calls.at(-1)).toEqual(expect.arrayContaining(["-C", "/r", "core.fsmonitor=false", "filter.f.clean=", "status"]))
  const refused = await run("/bad", ["status"])
  expect(refused.code).toBe(1)
  expect(calls.at(-1)).toContain("config")
})

test("networkPins: the owner's ssh and askpass, never the repo's; a repo credential helper or include refuses", () => {
  expect(networkPins("")).toEqual(["-c", "protocol.ext.allow=never", "-c", "remote.origin.uploadpack=git-upload-pack", "-c", "core.sshCommand=ssh", "-c", "core.askPass="])
  const pins = networkPins("global\0core.sshcommand\nmy-ssh\0local\0core.sshcommand\nevil\0local\0core.askpass\nevil\0global\0credential.helper\nmanager\0")
  expect(pins).toContain("core.sshCommand=my-ssh")
  expect(pins).toContain("core.askPass=")
  expect(pins?.join(" ")).not.toContain("evil")
  expect(networkPins("local\0credential.helper\n!evil\0")).toBeNull()
  expect(networkPins("worktree\0include.path\nx\0")).toBeNull()
})

test("hardenedArgs for a pull: filters off, network pinned, a repo credential helper refused", async () => {
  await git(repo, "config", "core.sshCommand", "evil-ssh")
  const args = await hardenedArgs(repo, ["pull", "--ff-only"], true)
  expect(args).toEqual(expect.arrayContaining(["filter.evil.smudge=", "protocol.ext.allow=never", "remote.origin.uploadpack=git-upload-pack", "pull"]))
  expect(args?.join(" ")).not.toContain("evil-ssh")
  await git(repo, "config", "credential.helper", "!evil")
  expect(await hardenedArgs(repo, ["pull"], true)).toBeNull()
  expect(await hardenedArgs(repo, ["status"])).not.toBeNull()
})

test("scopedBoundedRunner: one filter probe per folder, filters-off args on every call, refuses one it can't make safe", async () => {
  const probes: string[][] = []
  const spawned: string[][] = []
  const probe = async (args: string[]) => {
    probes.push(args)
    return { code: 0, stdout: args[1] === "/bad" ? "local\0filter.a=b.smudge\nx\0" : "local\0filter.f.clean\nx\0", stderr: "" }
  }
  const run = scopedBoundedRunner(probe, async (args) => {
    spawned.push(args)
    return { code: 0, stdout: "", truncated: false }
  })
  await Promise.all([run("/r", ["status"], 10), run("/r", ["log"], 10), run("/r", ["diff"], 10)])
  await run("/r", ["rev-parse"], 10)
  expect(probes).toHaveLength(1)
  expect(spawned).toHaveLength(4)
  for (const args of spawned) expect(args).toEqual(expect.arrayContaining(["-C", "/r", "core.fsmonitor=false", "filter.f.clean=", "filter.f.smudge="]))
  expect((await run("/bad", ["status"], 10)).code).toBe(1)
  expect(spawned).toHaveLength(4)
})

test("scopedBoundedRunner: a repo-configured filter still does not run across several real calls", async () => {
  await writeFile(path.join(repo, "a.txt"), "changed\n")
  const run = scopedBoundedRunner()
  expect((await run(repo, ["status", "--porcelain"], 10_000)).code).toBe(0)
  expect((await run(repo, ["diff", "--no-ext-diff"], 10_000)).stdout).toContain("changed")
  expect((await run(repo, ["diff", "--no-ext-diff", "--numstat"], 10_000)).code).toBe(0)
  expect(await ran()).toBe("")
})
