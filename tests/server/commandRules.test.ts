import { execFileSync } from "node:child_process"
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { commandMode, decide, freePlan, pathOutside, type RulesDeps } from "../../src/server/lead/commandRules.js"
import { resolveProgram } from "../../src/server/lead/commandProgram.js"
import { createCommandRunner } from "../../src/server/lead/commandRunner.js"
import { emptyGitConfig, fakeProgram, shScript } from "./gitFixtures.js"

// Real git in temp folders, never real gh (a fake script stands in). A planted program must not run for a command with no card.
const windows = process.platform === "win32"
const runner = createCommandRunner()
let dir: string
let repo: string
let tools: string
let gitDir: string
let globalConfig: string

const git = (cwd: string, ...args: string[]): string => execFileSync("git", args, { cwd, encoding: "utf8", env: gitEnv(), stdio: ["ignore", "pipe", "pipe"] })
const gitEnv = (): NodeJS.ProcessEnv => ({ PATH: process.env.PATH, HOME: dir, USERPROFILE: dir, GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_ALLOW_PROTOCOL: "file" })
const marker = (): string => path.join(dir, "ran.txt")
const ran = async (): Promise<boolean> => (await readFile(marker(), "utf8").catch(() => null)) !== null
// A program that records that it ran. Run by node, so it works everywhere; git is told to run it through this wrapper.
async function planted(): Promise<string> {
  const js = path.join(tools, "plant.js")
  await writeFile(js, `require("node:fs").appendFileSync(${JSON.stringify(marker())}, "x")\n`)
  return shScript(path.join(tools, "plant.sh"), js)
}

beforeEach(async () => {
  dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "got6-rules-")))
  globalConfig = await emptyGitConfig(dir)
  repo = path.join(dir, "work", "repo")
  tools = path.join(dir, "tools")
  await mkdir(repo, { recursive: true })
  await mkdir(tools)
  git(repo, "init", "-q", "-b", "main")
  await writeFile(path.join(repo, "a.txt"), "one\n")
  git(repo, "add", "a.txt")
  git(repo, "commit", "-q", "-m", "first")
  gitDir = path.dirname(execFileSync(windows ? "where" : "which", ["git"], { encoding: "utf8" }).split(/\r?\n/)[0] as string)
})
afterEach(async () => {
  runner.killAll()
  await rm(dir, { recursive: true, force: true })
})

function rules(more: Partial<RulesDeps> & { path?: string } = {}): RulesDeps {
  const pathValue = more.path ?? gitDir
  const { path: _unused, ...rest } = more
  return { roots: () => [path.join(dir, "work")], program: () => ({ env: { PATH: pathValue }, platform: process.platform, execPath: process.execPath }), runner, env: () => ({ PATH: pathValue, HOME: dir, USERPROFILE: dir, GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: "1" }), mode: () => "ask", ...rest }
}
const plan = async (deps: RulesDeps, program: string, args: string[], folder = repo) => freePlan({ program, args, folder, found: await resolveProgram(program, deps.program()) }, deps)

test("the mode: unknown or unreadable is Ask; only Auto has a second rule, and only for the listed forms", () => {
  expect(commandMode("auto")).toBe("auto")
  expect(commandMode("edits")).toBe("edits")
  for (const value of [undefined, null, "", "AUTO", "yolo", 3, {}]) expect(commandMode(value)).toBe("ask")
  for (const mode of ["ask", "edits", "auto"] as const) {
    expect(decide(mode, { reads: true, listed: false })).toBe("read")
    expect(decide(mode, { reads: false, listed: false })).toBe("card")
  }
  expect(decide("auto", { reads: false, listed: true })).toBe("auto")
  expect(decide("ask", { reads: false, listed: true })).toBe("card")
  expect(decide("edits", { reads: false, listed: true })).toBe("card")
})

test("a reading git command in a clean repo has no card, and runs with the safe environment", async () => {
  const result = await plan(rules(), "git", ["status", "--short"])
  expect(result).not.toBeNull()
  expect(result?.env.GIT_OPTIONAL_LOCKS).toBe("0")
  expect(await plan(rules(), "git", ["log", "--oneline", "-n", "3"])).not.toBeNull()
})

test("a command that writes, or is not git or gh, is a card; so is any mode's unknown value", async () => {
  expect(await plan(rules(), "git", ["commit", "-m", "x"])).toBeNull()
  expect(await plan(rules(), "git", ["branch", "x"])).toBeNull()
  expect(await plan(rules(), "node", ["-v"])).toBeNull()
})

test("every real git form that is free is really accepted by git, so the words mean what the check thinks", async () => {
  await writeFile(path.join(repo, "b.txt"), "two\n")
  git(repo, "add", "b.txt")
  git(repo, "commit", "-q", "-m", "second")
  git(repo, "tag", "v1")
  git(repo, "branch", "feat")
  const forms: string[][] = [
    ["status", "-s", "-b"], ["status", "--porcelain=v2", "--untracked-files=no"], ["log", "--oneline", "--graph", "--decorate", "-n", "2"], ["log", "-1"], ["log", "-S", "one", "--stat"], ["log", "--since=2.weeks.ago", "--author=t", "--grep=sec", "--max-count=5"], ["log", "main..feat"], ["log", "--format=%H %s"], ["log", "--name-only", "--diff-filter=A", "--", "a.txt"],
    ["show", "HEAD", "--stat"], ["show", "HEAD:a.txt"], ["diff", "HEAD~1", "--stat"], ["diff", "--cached", "--name-only"], ["diff", "main...feat"], ["rev-parse", "--show-toplevel"], ["rev-parse", "--abbrev-ref", "HEAD"],
    ["branch", "-a"], ["branch", "-vv"], ["branch", "--show-current"], ["branch", "--list", "fe*"], ["branch", "--contains", "HEAD"], ["branch", "--merged", "main"], ["tag", "--list", "v*"], ["tag", "--points-at", "HEAD"], ["tag", "-l", "--sort=-creatordate"],
    ["remote"], ["remote", "-v"], ["stash", "list"], ["ls-files"], ["ls-files", "--others", "--exclude-standard"], ["ls-tree", "-r", "--name-only", "HEAD"], ["cat-file", "-p", "HEAD"], ["cat-file", "-t", "HEAD"], ["blame", "-L", "1,1", "a.txt"], ["blame", "--porcelain", "HEAD", "--", "a.txt"],
    ["grep", "-n", "one"], ["grep", "-i", "-e", "one", "--", "a.txt"], ["grep", "--count", "one", "HEAD"], ["shortlog", "-s", "-n", "HEAD"], ["describe", "--tags", "--always"], ["merge-base", "HEAD", "main"], ["merge-base", "--is-ancestor", "HEAD~1", "HEAD"],
    ["for-each-ref", "--format=%(refname)", "refs/heads"], ["for-each-ref", "--sort=-committerdate", "--count=1"], ["show-ref", "--heads"], ["symbolic-ref", "--short", "HEAD"], ["reflog"], ["reflog", "show", "-n", "1"], ["worktree", "list"], ["worktree", "list", "--porcelain"], ["notes", "list"], ["--version"], ["version"],
  ]
  const { readsOnly } = await import("../../src/server/lead/commandReads.js")
  for (const form of forms) {
    expect(readsOnly("git", form), form.join(" ")).toBe(true)
    expect(() => git(repo, ...form), form.join(" ")).not.toThrow()
  }
})

// Each of these is planted in the repo's own config where an agent could write it. None may run, and none gets a no-card run.
async function plantedKeys(): Promise<Array<[string, string]>> {
  const program = await planted()
  return [
    ["core.fsmonitor", program],
    ["core.pager", program],
    ["core.sshCommand", program],
    ["core.editor", program],
    ["core.askPass", program],
    ["core.gitProxy", program],
    ["diff.external", program],
    ["diff.evil.command", program],
    ["diff.evil.textconv", program],
    ["filter.evil.clean", program],
    ["filter.evil.process", program],
    ["gpg.program", program],
    ["gpg.ssh.program", program],
    ["credential.helper", `!${program}`],
    ["alias.status", `!${program}`],
    ["include.path", path.join(tools, "inc")],
    ["remote.origin.uploadpack", program],
    ["remote.origin.vcs", "evil"],
    ["extensions.partialClone", "origin"],
    ["remote.origin.promisor", "true"],
    ["uploadpack.packObjectsHook", program],
  ]
}

test("a program planted in the repo's own config never runs and never gets a no-card run, for every key", async () => {
  await writeFile(path.join(tools, "inc"), "")
  for (const [key, value] of await plantedKeys()) {
    git(repo, "config", "--local", key, value)
    for (const [program, args] of [["git", ["status", "--short"]], ["git", ["diff"]], ["git", ["log", "-1", "-p"]]] as const) {
      expect(await plan(rules(), program, [...args]), `${key}: ${program} ${args.join(" ")}`).toBeNull()
    }
    git(repo, "config", "--local", "--unset-all", key)
  }
  expect(await ran()).toBe(false)
  // Back to clean: free again.
  expect(await plan(rules(), "git", ["status"])).not.toBeNull()
})

test("a hooks folder in the repo's own config (husky): a read runs with no card and no hook; another planted key is still a card", async () => {
  const program = await planted()
  await writeFile(path.join(tools, "post-index-change"), `#!/bin/sh\n"${program}"\n`)
  await chmod(path.join(tools, "post-index-change"), 0o755)
  git(repo, "config", "--local", "core.hooksPath", tools)
  await writeFile(path.join(repo, "a.txt"), "one\n")
  // Control: a plain git status refreshes the index and runs the hook.
  git(repo, "status")
  expect(await ran()).toBe(true)
  await rm(marker(), { force: true })
  for (const mode of ["ask", "auto"]) {
    for (const args of [["status"], ["status", "--short"], ["diff"], ["log", "-1"]]) {
      await writeFile(path.join(repo, "a.txt"), "one\n")
      const free = await plan(rules({ mode: () => mode }), "git", args)
      expect(free, `${mode}: ${args.join(" ")}`).not.toBeNull()
      execFileSync("git", free?.args ?? [], { cwd: repo, env: free?.env, stdio: "ignore" })
    }
  }
  expect(await ran()).toBe(false)
  git(repo, "config", "--local", "core.pager", program)
  expect(await plan(rules(), "git", ["status"])).toBeNull()
})

test("the worktree-scope config is read too", async () => {
  git(repo, "config", "extensions.worktreeConfig", "true")
  git(repo, "config", "--worktree", "core.fsmonitor", await planted())
  expect(await plan(rules(), "git", ["status"])).toBeNull()
})

test("fixed settings stop what they can even if the check were skipped: fsmonitor, a hook, a changed file", async () => {
  const program = await planted()
  git(repo, "config", "--local", "core.fsmonitor", program)
  git(repo, "config", "--local", "core.hooksPath", tools)
  await writeFile(path.join(tools, "post-index-change"), `#!/bin/sh\n"${program}"\n`)
  await chmod(path.join(tools, "post-index-change"), 0o755)
  await writeFile(path.join(repo, "a.txt"), "changed\n")
  // Control: without the fixed settings the planted program does run.
  execFileSync("git", ["status"], { cwd: repo, env: gitEnv(), stdio: "ignore" })
  expect(await ran()).toBe(true)
  await rm(marker(), { force: true })
  await writeFile(path.join(repo, "a.txt"), "changed again\n")
  const { readOnlyEnv } = await import("../../src/server/lead/readEnv.js")
  const env = readOnlyEnv({ PATH: gitDir, HOME: dir, USERPROFILE: dir, GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: "1" })
  for (const args of [["status"], ["diff"], ["log", "-1"]]) execFileSync("git", args, { cwd: repo, env, stdio: "ignore" })
  expect(await ran()).toBe(false)
})

test("a submodule's own config is not trusted: a repo with a submodule is a card", async () => {
  const sub = path.join(dir, "work", "sub")
  await mkdir(sub)
  git(sub, "init", "-q", "-b", "main")
  await writeFile(path.join(sub, "s.txt"), "s\n")
  git(sub, "add", "s.txt")
  git(sub, "commit", "-q", "-m", "s")
  git(repo, "-c", "protocol.file.allow=always", "submodule", "add", "-q", sub, "inner")
  git(repo, "commit", "-q", "-m", "add sub")
  git(path.join(repo, "inner"), "config", "core.fsmonitor", await planted())
  expect(await plan(rules(), "git", ["status"])).toBeNull()
  expect(await ran()).toBe(false)
})

test("a bare repo inside the folder is not used: a card", async () => {
  const folder = path.join(dir, "work", "bare")
  await mkdir(folder)
  git(folder, "init", "-q", "--bare")
  git(folder, "config", "core.fsmonitor", await planted())
  expect(await plan(rules(), "git", ["status"], folder)).toBeNull()
  expect(await plan(rules(), "git", ["log"], folder)).toBeNull()
  expect(await ran()).toBe(false)
})

test("git outside any repo is a card", async () => {
  const folder = path.join(dir, "work", "plain")
  await mkdir(folder)
  expect(await plan(rules(), "git", ["diff"], folder)).toBeNull()
})

test("a git or gh that an agent could have put in a folder it works in is a card", async () => {
  const fakeBin = path.join(dir, "work", "bin")
  await mkdir(fakeBin)
  const name = windows ? "git.exe" : "git"
  await writeFile(path.join(fakeBin, name), await readFile(path.join(gitDir, name)).catch(() => ""))
  if (!windows) await chmod(path.join(fakeBin, name), 0o755)
  expect(await plan(rules({ path: [fakeBin, gitDir].join(path.delimiter) }), "git", ["status"])).toBeNull()
  // Not first on the path: the real one wins, so it is free.
  expect(await plan(rules({ path: [gitDir, fakeBin].join(path.delimiter) }), "git", ["status"])).not.toBeNull()
  // An absolute path is never a no-card run.
  expect(await plan(rules(), path.join(gitDir, name), ["status"])).toBeNull()
})

test("gh: free only when the git it would find is a real one too; outside a repo is fine; a planted repo config is a card", async () => {
  const bin = path.join(dir, "tools", "ghbin")
  await fakeProgram(bin, "gh")
  const good = [bin, gitDir].join(path.delimiter)
  expect(await plan(rules({ path: good }), "gh", ["pr", "list"])).not.toBeNull()
  const plain = path.join(dir, "work", "plain")
  await mkdir(plain)
  expect(await plan(rules({ path: good }), "gh", ["api", "user"], plain)).not.toBeNull()
  // A git inside an approved folder, ahead of the real one.
  const evil = path.join(dir, "work", "evilbin")
  await fakeProgram(evil, "git")
  expect(await plan(rules({ path: [bin, evil, gitDir].join(path.delimiter) }), "gh", ["pr", "list"])).toBeNull()
  git(repo, "config", "--local", "core.fsmonitor", await planted())
  expect(await plan(rules({ path: good }), "gh", ["pr", "list"])).toBeNull()
  // A gh inside an approved folder.
  git(repo, "config", "--local", "--unset-all", "core.fsmonitor")
  await fakeProgram(path.join(dir, "work", "ghin"), "gh")
  expect(await plan(rules({ path: [path.join(dir, "work", "ghin"), gitDir].join(path.delimiter) }), "gh", ["pr", "list"])).toBeNull()
})

test("an unreadable or Auto-less mode never frees a command that is not a read", async () => {
  for (const mode of [undefined, "auto", "edits", 5]) expect(await plan(rules({ mode: () => mode }), "git", ["push"])).toBeNull()
})

test("PATH in an approved folder: on Windows a PATH name in any case counts", async () => {
  const roots = [path.join(dir, "work")]
  const inWork = path.join(dir, "work", "bin")
  expect(await pathOutside({ PATH: gitDir }, process.platform, roots)).toBe(true)
  expect(await pathOutside({ PATH: [gitDir, inWork].join(path.delimiter) }, process.platform, roots)).toBe(false)
  expect(await pathOutside({ PATH: gitDir, path: inWork }, "win32", roots)).toBe(false)
  expect(await pathOutside({ Path: inWork }, "win32", roots)).toBe(false)
  // Elsewhere only PATH is PATH.
  expect(await pathOutside({ PATH: gitDir, Path: inWork }, "linux", roots)).toBe(true)
})
